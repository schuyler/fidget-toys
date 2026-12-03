// Curates unsymmetric maps (#185): grows maps without mirroring, plays each
// one in all six pairings on Hard and Easy (twelve cells), and keeps the
// ones that measure fair in every cell. DESIGN.md, Measurements 21, has
// why the bar is set per cell and what the CPUs add to a map's lean.
//
// Each map goes through two gates, cell by cell, and is dropped at the
// first cell it fails, so most maps cost little:
//   1. screen: `screen` games a cell (40); drop if side 0 won outside
//      screenBand..100-screenBand percent (30..70).
//   2. confirm: more games up to `confirm` a cell (200); keep only if
//      side 0 won keepBand..100-keepBand percent (40..60) in every cell.
// Cells go in the order they fail most often (the Terran mirror on Hard
// first), measured on 120 maps in Measurements 21. A pairing is played
// half each way round, so the factions' own balance cancels; a mirror
// match needs no swapping. Draws count half.
//
// Every map's result is appended to `out` (one JSON line a map) as it
// finishes. A rerun with the same `out` skips the seeds already there, so
// it can be stopped and picked up again at any time.
//
// With check=1 it plays the kept maps in `out` again on fresh games
// (numbered from 500, never used by the gates) and reports each cell
// against #185's acceptance: typical lean 7 points or less, and no map
// outside 35-65% with both levels' games together.
//
// Usage: node star-troopers/tools/curate.js [key=value ...]
//   out=file.jsonl   results file (default star-troopers/tools/pool.jsonl)
//   seed=N           first seed to try (default 100000)
//   maps=N           stop after trying N new maps (default: no limit)
//   keep=N           stop once the file holds N kept maps (default: no limit)
//   threads=N        worker threads (default: every core)
//   screen=N         games a cell in the screen gate (default 40; even)
//   confirm=N        games a cell once confirmed, counting the screen's (default 200; even)
//   screenBand=N     screen drops a cell outside N..100-N percent (default 30)
//   keepBand=N       confirm drops a cell outside N..100-N percent (default 40)
//   cells=h-tt,e-tt  only these cells (for trying it out), in this order. A cell is
//                    level h|e (Hard, Easy), a dash, and the two factions' initials t|o|v
//                    (Terrans, Orrin, Vell): h-tt, h-oo, e-vv mirror; h-to, e-tv, h-ov pair.
//                    Default: all twelve, from the one that fails most often.
//   forces=lighter|standard, terrain=open|some|dense   browser settings (default lighter, some)
//   swarms=off       turn Vell swarms off (default on)
//   p=key:v,...      sim parameters: DEFAULTS in sim.js (default mirror:0; e.g. p=mirror:0,mirrorHexes:0)
//   ai=opt:v,...     CPU options for both sides: createAI's in ai.js (e.g. ai=fly:0; ai=ties:1)
//   check=1          replay the kept maps on fresh games instead
//   checkGames=N     games a cell for check=1 (default 100; even)
// e.g. node star-troopers/tools/curate.js keep=40
//      node star-troopers/tools/curate.js check=1
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import { createGame, resolveTurn, DRAW } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { createRng } from '../src/rng.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';

/** The twelve cells, most often failed first: level initial, then the two factions' initials. */
const CELLS = ['h-tt', 'h-oo', 'e-tt', 'h-vv', 'h-to', 'h-tv', 'h-ov', 'e-to', 'e-oo', 'e-vv', 'e-tv', 'e-ov'];
const FACTION = { t: 'terrans', o: 'orrin', v: 'vell' };
/** First game number for check=1, past anything the gates play. */
const CHECK_FROM = 500;

/** "h-to" -> { cpu: 'hard', a: 'terrans', b: 'orrin', mirror: false } */
function cellOf(/** @type {string} */ name) {
  const [lvl, fs] = name.split('-');
  const a = FACTION[/** @type {'t'|'o'|'v'} */ (fs[0])], b = FACTION[/** @type {'t'|'o'|'v'} */ (fs[1])];
  return { cpu: lvl === 'e' ? 'easy' : 'hard', a, b, mirror: a === b };
}

/**
 * Plays games [from, to) of one cell on one map and adds them to `tally`
 * (side 0's wins, side 1's, draws, games). A pairing plays that many each
 * way round. Seeds follow fairness.js, so the same map and game number
 * give the same game in both tools.
 */
function play(/** @type {any} */ job, /** @type {string} */ name, /** @type {number} */ from, /** @type {number} */ to, /** @type {{w0: number, w1: number, draws: number, games: number}} */ tally) {
  const { settings, seed, ai, over } = job;
  const c = cellOf(name);
  const ways = c.mirror ? [[c.a, c.a]] : [[c.a, c.b], [c.b, c.a]];
  // A mirror match plays every game one way; a pairing splits them.
  const [lo, hi] = c.mirror ? [from, to] : [from / 2, to / 2];
  for (let o = 0; o < ways.length; o++) {
    for (let k = lo; k < hi; k++) {
      const kk = k + o * 1000;
      const game = createGame({ ...paramsFor({ ...settings, cpu: c.cpu, you: ways[o][0], enemy: ways[o][1] }, seed, { swarms: settings.swarms !== 'off' }), ...over });
      game.rng = createRng((seed * 7919 + kk * 104729 + 1) >>> 0);
      const ais = [0, 1].map((side) => createAI(side, (seed * 31 + kk * 977 + side * 7 + 1) >>> 0, { level: c.cpu, ...ai }));
      while (game.winner < 0) {
        const x = ais[0].plan(game), y = ais[1].plan(game);
        resolveTurn(game, game.troopers.map((t) => (t.side ? y : x)[t.id]));
      }
      if (game.winner === DRAW) tally.draws++; else if (game.winner === 0) tally.w0++; else tally.w1++;
      tally.games++;
    }
  }
  return tally;
}

const share = (/** @type {{w0: number, draws: number, games: number}} */ t) => (t.w0 + t.draws / 2) / t.games;

/** One map through both gates. */
function curateMap(/** @type {any} */ job) {
  const { cells, screen, confirm, screenBand, keepBand } = job;
  /** @type {Record<string, {w0: number, w1: number, draws: number, games: number}>} */
  const tallies = {};
  const res = (/** @type {string} */ stage, /** @type {string|null} */ failed) => ({
    seed: job.seed, kept: stage === 'kept', stage, failed, cells: tallies,
    games: Object.values(tallies).reduce((a, t) => a + t.games, 0),
  });
  for (const name of cells) {
    const r = share(play(job, name, 0, screen, (tallies[name] = { w0: 0, w1: 0, draws: 0, games: 0 })));
    if (r < screenBand / 100 || r > 1 - screenBand / 100) return res('screen', name);
  }
  for (const name of cells) {
    const r = share(play(job, name, screen, confirm, tallies[name]));
    if (r < keepBand / 100 || r > 1 - keepBand / 100) return res('confirm', name);
  }
  return res('kept', null);
}

/** One kept map on fresh games, every cell. */
function checkMap(/** @type {any} */ job) {
  /** @type {Record<string, {w0: number, w1: number, draws: number, games: number}>} */
  const cells = {};
  for (const name of job.cells) cells[name] = play(job, name, CHECK_FROM, CHECK_FROM + job.checkGames, { w0: 0, w1: 0, draws: 0, games: 0 });
  return { seed: job.seed, cells };
}

/** "a:1,b:x" -> { a: 1, b: 'x' } (0 and 1 as booleans when `bools`). */
function parse(/** @type {string} */ v, bools = false) {
  return Object.fromEntries(v.split(',').filter(Boolean).map((x) => {
    const [a, b] = x.split(':');
    if (bools && (b === '0' || b === '1')) return [a, b === '1'];
    return [a, Number.isNaN(Number(b)) ? b : Number(b)];
  }));
}

/** Typical lean in points: the spread of side 0's shares with chance taken out (fairness.js). */
function lean(/** @type {{w0: number, draws: number, games: number}[]} */ ts) {
  const rates = ts.map(share);
  const n = ts[0].games;
  const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
  const variance = rates.length > 1 ? rates.reduce((a, r) => a + (r - mean) ** 2, 0) / (rates.length - 1) : 0;
  return { mean, lean: 100 * Math.sqrt(Math.max(0, variance - (mean * (1 - mean)) / n)) };
}

if (!isMainThread) {
  // Work on whatever map the main thread hands over, until it says stop.
  parentPort?.on('message', (/** @type {any} */ job) => {
    if (!job) process.exit(0);
    parentPort?.postMessage(job.check ? checkMap({ ...workerData, ...job }) : curateMap({ ...workerData, ...job }));
  });
} else {
  /** @type {Record<string, any>} */
  const o = { out: fileURLToPath(new URL('./pool.jsonl', import.meta.url)), seed: 100000, maps: Infinity, keep: Infinity, threads: availableParallelism(),
    screen: 40, confirm: 200, screenBand: 30, keepBand: 40, check: 0, checkGames: 100 };
  const settings = { ...DEFAULT_SETTINGS };
  let ai = {}, over = { mirror: 0 }, cells = CELLS;
  for (const kv of process.argv.slice(2)) {
    const [k, v] = kv.split('=');
    if (k === 'ai') ai = parse(v, true);
    else if (k === 'p') over = { mirror: 0, ...parse(v) };
    else if (k === 'cells') cells = v.split(',');
    else if (k === 'out') o.out = v;
    else if (k in o) o[k] = Number(v);
    else /** @type {any} */ (settings)[k] = v;
  }
  for (const c of cells) if (!CELLS.includes(c)) throw new Error(`unknown cell ${c} (one of ${CELLS.join(', ')})`);
  for (const n of ['screen', 'confirm', 'checkGames']) if (o[n] % 2) throw new Error(`${n} must be even (a pairing plays half each way)`);

  /** @type {any[]} */
  const done = existsSync(o.out) ? readFileSync(o.out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const shared = { settings, ai, over, cells, screen: o.screen, confirm: o.confirm, screenBand: o.screenBand, keepBand: o.keepBand, checkGames: o.checkGames };
  console.log(`settings: ${JSON.stringify({ forces: settings.forces, terrain: settings.terrain, swarms: settings.swarms ?? 'on' })} p: ${JSON.stringify(over)}`
    + `${Object.keys(ai).length ? ` ai: ${JSON.stringify(ai)}` : ''}; cells: ${cells.join(' ')}`);

  /** Hands each worker the next job (`next` returns null when there are no more); `onResult` gets each result. */
  const run = (/** @type {() => any} */ next, /** @type {(r: any) => void} */ onResult) => Promise.all(Array.from({ length: o.threads }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: shared });
    const feed = () => { const job = next(); w.postMessage(job); if (!job) resolve(null); };
    w.on('message', (r) => { onResult(r); feed(); });
    w.on('error', reject);
    feed();
  })));

  if (o.check) {
    const kept = done.filter((m) => m.kept);
    if (!kept.length) { console.log(`No kept maps in ${o.out}.`); process.exit(1); }
    console.log(`Checking ${kept.length} kept maps on ${o.checkGames} fresh games a cell...`);
    let i = 0;
    /** @type {any[]} */
    const results = [];
    await run(() => (i < kept.length ? { check: true, seed: kept[i++].seed } : null), (r) => results.push(r));
    /** @type {Record<string, any>} */
    const rows = {};
    for (const name of cells) {
      const l = lean(results.map((r) => r.cells[name]));
      rows[name] = { 'side 0': `${Math.round(100 * l.mean)}%`, 'lean (points)': Math.round(l.lean), pass: l.lean <= 7 ? 'yes' : 'NO' };
    }
    console.table(rows);
    // Rule 2: each map's share over both levels together, per pairing.
    const bad = [];
    for (const r of results) {
      for (const pr of ['tt', 'oo', 'vv', 'to', 'tv', 'ov']) {
        const ts = ['h', 'e'].map((l) => r.cells[`${l}-${pr}`]).filter(Boolean);
        if (!ts.length) continue;
        const t = ts.reduce((a, x) => ({ w0: a.w0 + x.w0, draws: a.draws + x.draws, games: a.games + x.games }), { w0: 0, draws: 0, games: 0 });
        const s = share(t);
        if (s < 0.35 || s > 0.65) bad.push(`${r.seed} ${pr} ${Math.round(100 * s)}%`);
      }
    }
    console.log(bad.length ? `Outside 35-65% (both levels together): ${bad.join(', ')}` : 'No map outside 35-65% (both levels together).');
    console.log(`(Chance alone moves a ${o.checkGames}-game share by about ${Math.round(50 / Math.sqrt(o.checkGames))} points; the lean takes it out.)`);
  } else {
    const tried = new Set(done.map((m) => m.seed));
    let kept = done.filter((m) => m.kept).length, newMaps = 0, games = 0, next = o.seed;
    const start = Date.now();
    /** @type {Record<string, number>} */
    const failedAt = {};
    console.log(`${done.length} maps already in ${o.out} (${kept} kept).`);
    let stop = false;
    process.on('SIGINT', () => { stop = true; console.log('\nFinishing the maps in hand, then stopping (Ctrl-C again to quit now).'); process.on('SIGINT', () => process.exit(130)); });
    await run(() => {
      if (stop || newMaps >= o.maps || kept >= o.keep) return null;
      while (tried.has(next)) next++;
      tried.add(next);
      newMaps++;
      return { seed: next };
    }, (r) => {
      appendFileSync(o.out, `${JSON.stringify(r)}\n`);
      games += r.games;
      if (r.kept) kept++;
      else failedAt[`${r.stage} ${r.failed}`] = (failedAt[`${r.stage} ${r.failed}`] ?? 0) + 1;
      const secs = (Date.now() - start) / 1000;
      console.log(`${r.seed}: ${r.kept ? 'KEPT' : `dropped at ${r.stage} ${r.failed}`} after ${r.games} games`
        + ` | ${kept} kept in all | ${Math.round(games / secs)} games/s`);
    });
    const secs = (Date.now() - start) / 1000;
    console.log(`\nThis run: ${newMaps} maps tried, ${games} games in ${Math.round(secs / 60)} min. ${kept} kept in ${o.out}.`);
    const top = Object.entries(failedAt).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
    if (top) console.log(`Dropped at: ${top}`);
  }
}
