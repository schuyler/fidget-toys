// Map fairness: how much single maps lean towards one side. Plays mirror
// matches (the same faction and CPU on both sides) many times on each of
// many maps, and compares how far the maps' win rates spread with how far
// they would by chance alone. The method of RULES.md's "Why victory hexes
// are placed symmetrically": 1.0 is chance; the old unmirrored maps
// measured about 7.
//
// Each map is fixed by its seed; each game on it reseeds only the dice
// (game.rng, after the map is made) and the two CPUs.
//
// Usage: node star-troopers/tools/fairness.js [maps] [gamesPerMap] [key=value ...]
//   cpu=easy|hard, forces=lighter|standard, terrain=open|some|dense: browser settings; swarms=off: the feature flag
//   faction=terrans|orrin|vell   one faction for every map (default: the three in turn)
//   pairing=terrans,orrin        two factions instead of a mirror match: every map is played both
//                                ways round (gamesPerMap each way), so the factions' own balance
//                                cancels and what's left is how much the map favors side 0
//   ai=opt:v,...   CPU options for both sides, e.g. ai=fly:0
//   ai.terrans=opt:v,...   CPU options for a side only when it plays that faction, over ai=
//                  (e.g. ai.terrans=caution:0.6 in a pairing with the Terrans)
//   p=key:v,...    sim parameters, e.g. p=mirror:0 or p=mirror:0,mirrorHexes:0
//   seed=N         first map's seed (default 90000)
//   round=N        play games N*gamesPerMap onwards on each map: fresh games on the same maps
//   maps=file.json the maps (seeds and factions) from a saved results file, instead of a seed range
//   out=file.json  also save each map's result (seed, faction, wins, draws, turns)
// e.g. node star-troopers/tools/fairness.js 240 20 p=mirror:0 ai=fly:0
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createGame, resolveTurn, DRAW } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { createRng } from '../src/rng.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';

const FACTIONS = ['terrans', 'orrin', 'vell'];

/**
 * Every game on one map; returns side 0's wins, side 1's wins and draws.
 * With a pairing, the map is played both ways round and `aWins` counts the
 * first faction's wins (a draw is half).
 */
function playMap(/** @type {any} */ job) {
  const { settings, seed, faction, games, ai, byFaction = {}, over, round = 0, pairing } = job;
  const out = { seed, faction, w0: 0, w1: 0, draws: 0, turns: 0, aWins: 0 };
  const ways = pairing ? [pairing, [pairing[1], pairing[0]]] : [[faction, faction]];
  for (let o = 0; o < ways.length; o++) {
    for (let k = round * games; k < (round + 1) * games; k++) {
      const kk = k + o * 1000; // the second way round gets its own dice and CPUs
      const game = createGame({ ...paramsFor({ ...settings, you: ways[o][0], enemy: ways[o][1] }, seed, { swarms: settings.swarms !== 'off' }), ...over });
      game.rng = createRng((seed * 7919 + kk * 104729 + 1) >>> 0);
      const ais = [0, 1].map((side) => createAI(side, (seed * 31 + kk * 977 + side * 7 + 1) >>> 0, { level: settings.cpu, ...ai, ...(byFaction[ways[o][side]] ?? {}) }));
      while (game.winner < 0) {
        const x = ais[0].plan(game), y = ais[1].plan(game);
        resolveTurn(game, game.troopers.map((t) => (t.side ? y : x)[t.id]));
      }
      if (game.winner === DRAW) { out.draws++; out.aWins += 0.5; } else if (game.winner === 0) { out.w0++; if (o === 0) out.aWins++; } else { out.w1++; if (o === 1) out.aWins++; }
      out.turns += game.last?.turn ?? 0;
    }
  }
  return out;
}

/** "a:1,b:x" -> { a: 1, b: 'x' } (0 and 1 as booleans when `bools`). */
function parse(/** @type {string} */ v, bools = false) {
  return Object.fromEntries(v.split(',').filter(Boolean).map((x) => {
    const [a, b] = x.split(':');
    if (bools && (b === '0' || b === '1')) return [a, b === '1'];
    return [a, Number.isNaN(Number(b)) ? b : Number(b)];
  }));
}

/**
 * Spread of per-map win rates against chance. Draws count half.
 * @param {{w0: number, w1: number, draws: number}[]} maps @param {number} n games a map
 */
export function spread(maps, n) {
  const rates = maps.map((m) => (m.w0 + m.draws / 2) / n);
  const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
  const variance = rates.reduce((a, r) => a + (r - mean) ** 2, 0) / (rates.length - 1);
  const chance = (mean * (1 - mean)) / n;
  const index = variance / chance;
  // the spread left over once chance is taken out: a typical map's lean, in points
  const lean = 100 * Math.sqrt(Math.max(0, variance - chance));
  const lopsided = rates.filter((r) => r >= 0.8 || r <= 0.2).length / rates.length;
  return { mean, index, lean, lopsided };
}

if (!isMainThread) {
  parentPort?.postMessage(workerData.jobs.map(playMap));
} else {
  const args = process.argv.slice(2);
  const nMaps = Number(args[0] ?? 240), games = Number(args[1] ?? 20);
  let first = 90000, faction = '', out = '', round = 0, mapsFile = '';
  /** @type {Record<string, any>} */
  let ai = {}, over = {};
  /** @type {Record<string, Record<string, any>>} */
  const byFaction = {};
  /** @type {string[] | null} */
  let pairing = null;
  const settings = { ...DEFAULT_SETTINGS, cpu: 'hard' };
  for (const kv of args.slice(2)) {
    const [k, v] = kv.split('=');
    if (k === 'seed') first = Number(v);
    else if (k === 'faction') faction = v;
    else if (k === 'pairing') { pairing = v.split(','); faction = pairing.join('-'); }
    else if (k === 'out') out = v;
    else if (k === 'round') round = Number(v);
    else if (k === 'maps') mapsFile = v;
    else if (k === 'ai') ai = parse(v, true);
    else if (/^ai\.(terrans|orrin|vell)$/.test(k)) byFaction[k.slice(3)] = parse(v, true);
    else if (k === 'p') over = parse(v);
    else /** @type {any} */ (settings)[k] = v;
  }
  const picked = mapsFile ? JSON.parse((await import('node:fs')).readFileSync(mapsFile, 'utf8')).maps : null;
  const jobs = picked
    ? picked.map((/** @type {any} */ m) => ({ settings, seed: m.seed, faction: pairing ? faction : m.faction, games, ai, byFaction, over, round, pairing }))
    : Array.from({ length: nMaps }, (_, m) => ({ settings, seed: first + m, faction: faction || FACTIONS[m % 3], games, ai, byFaction, over, round, pairing }));
  const perMap = games * (pairing ? 2 : 1); // games on each map, both ways round with a pairing
  const threads = Math.min(availableParallelism(), 8);
  const chunks = Array.from({ length: threads }, (_, i) => jobs.filter((_, j) => j % threads === i));
  const results = (await Promise.all(chunks.map((c) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: c } });
    w.on('message', resolve);
    w.on('error', reject);
  })))).flat();

  if (out) (await import('node:fs')).writeFileSync(out, JSON.stringify({ settings, ai, byFaction, over, games: perMap, pairing, maps: results }));
  console.log(`settings: ${JSON.stringify({ cpu: settings.cpu, forces: settings.forces, swarms: settings.swarms ?? 'on', terrain: settings.terrain })}`
    + `${Object.keys(ai).length ? ` ai: ${JSON.stringify(ai)}` : ''}${Object.keys(byFaction).length ? ` by faction: ${JSON.stringify(byFaction)}` : ''}${Object.keys(over).length ? ` p: ${JSON.stringify(over)}` : ''}`);
  /** @type {Record<string, any>} */
  const rows = {};
  const groups = faction ? [faction] : FACTIONS;
  for (const f of [...groups, 'all']) {
    const r = results.filter((m) => f === 'all' || m.faction === f);
    if (!r.length || (f === 'all' && groups.length === 1)) continue;
    const s = spread(r, perMap);
    const draws = r.reduce((a, m) => a + m.draws, 0), turns = r.reduce((a, m) => a + m.turns, 0);
    rows[f] = { maps: r.length, 'side 0': `${Math.round(100 * s.mean)}%`, 'spread vs chance': +s.index.toFixed(2),
      'lean (points)': Math.round(s.lean), 'maps 80/20 or worse': `${Math.round(100 * s.lopsided)}%`,
      draws: `${Math.round((100 * draws) / (r.length * perMap))}%`, turns: +(turns / (r.length * perMap)).toFixed(1) };
    if (pairing) rows[f][`${pairing[0]} won`] = `${Math.round((100 * r.reduce((a, m) => a + m.aWins, 0)) / (r.length * perMap))}%`;
  }
  console.table(rows);
  console.log(`${jobs.length} maps, ${perMap} games each${pairing ? ` (${games} each way round)` : ''}. By chance alone the spread is 1.0, give or take about ${(Math.sqrt(2 / (jobs.length - 1))).toFixed(2)} (${(Math.sqrt(2 / (jobs.length / 3 - 1))).toFixed(2)} for a third of the maps).`);
}
