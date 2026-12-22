// Point-symmetric maps: how fair do maps measure when they're turned half
// a turn instead of mirrored? Makes each map the usual way, keeps the top
// half, and fills the bottom half with the top half rotated 180 degrees
// about the center cell. The victory hexes are the center cell and a
// rotated pair, and side 0's troopers start where side 1's would after the
// same rotation. Then it measures map fairness the way `fairness.js` does.
//
// This is a check on the measurement, not a map for the game (the owner
// doesn't want symmetric maps): such a map is fair by construction, so any
// lean a CPU shows on it is the CPU's, or the board edge's. The edge is the
// one thing that isn't symmetric: in this offset layout the last cell of
// each odd row has no partner under rotation, so those 12 cells are left
// clear. See DESIGN.md, Measurements 20.
//
// Nothing here changes the game: the map goes in through createGame's `layout`.
//
// Usage: node star-troopers/tools/rotate.js [maps] [gamesPerMap] [key=value ...]
//   cpu=, forces=, terrain=, seed=N  as for fairness.js
//   ai=opt:v,...   CPU options for both sides
//   p=key:v,...    sim parameters over the browser settings
//   out=file.json  save each map's result (for map-pairs.js)
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGame, resolveTurn, DRAW, CLEAR, URBAN } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { createRng } from '../src/rng.js';
import { rowOf, colOf, cellAt } from '../src/hex.js';
import { paramsFor, DEFAULT_SETTINGS, CHOICES } from '../src/settings.js';
function spread(maps, n) { const rates = maps.map((m) => (m.w0 + m.draws / 2) / n); const mean = rates.reduce((a, b) => a + b, 0) / rates.length; const variance = rates.reduce((a, r) => a + (r - mean) ** 2, 0) / (rates.length - 1); const chance = (mean * (1 - mean)) / n; return { mean, index: variance / chance, lean: 100 * Math.sqrt(Math.max(0, variance - chance)), lopsided: rates.filter((r) => r >= 0.8 || r <= 0.2).length / rates.length }; }

const FACTIONS = ['terrans', 'orrin', 'vell'];

/** The map for these settings, made point-symmetric. */
export function rotGame(/** @type {any} */ params) {
  const base = createGame(params);
  const g = base.grid, mid = (g.H - 1) >> 1;
  const rot = (c) => { const r = rowOf(g, c), col = colOf(g, c); const c2 = (r & 1) ? g.W - 2 - col : g.W - 1 - col; return c2 < 0 ? -1 : cellAt(g, c2, g.H - 1 - r); };
  const terrain = Uint8Array.from(base.terrain);
  const centre = cellAt(g, (g.W - 1) >> 1, mid);
  for (let c = 0; c < g.N; c++) {
    const r = rowOf(g, c);
    if (r > mid || (r === mid && colOf(g, c) > (g.W - 1) >> 1)) { const s = rot(c); terrain[c] = s < 0 ? CLEAR : base.terrain[s]; }
  }
  // odd-row last column has no partner: clear both ends so terrain is exactly symmetric
  for (let r = 1; r < g.H; r += 2) terrain[cellAt(g, g.W - 1, r)] = CLEAR;
  const vs = base.victory.map((v) => v.cell);
  let a = vs.find((c) => rowOf(g, c) < mid);
  if (a === undefined) a = vs.find((c) => rowOf(g, c) === mid && Math.abs(colOf(g, c) - ((g.W - 1) >> 1)) >= 3) ?? cellAt(g, 2, mid);
  const victory = [centre, a, rot(a)];
  for (const c of victory) terrain[c] = URBAN;
  const s1 = base.troopers.filter((t) => t.side === 1);
  const mk = (t, side, cell) => ({ side, faction: t.faction, cell, air: t.air, leader: t.leader, dugIn: t.dugIn, shock: t.shock });
  const troopers = [...s1.slice().reverse().map((t) => mk(t, 0, rot(t.cell))), ...s1.map((t) => mk(t, 1, t.cell))];
  // sanity: exact symmetry
  for (let c = 0; c < g.N; c++) { const s = rot(c); if (s >= 0 && terrain[s] !== terrain[c]) throw new Error('asym ' + c); }
  return createGame(params, { terrain: Array.from(terrain, (t, c) => [c, t]), troopers, victory: victory.map((cell) => ({ cell, owner: -1 })) });
}

function playMap(/** @type {any} */ { settings, seed, faction, games, ai, over }) {
  const params = { ...paramsFor({ ...settings, you: faction, enemy: faction }, seed), ...over };
  const out = { seed, faction, w0: 0, w1: 0, draws: 0, turns: 0 };
  for (let k = 0; k < games; k++) {
    const game = rotGame(params);
    game.rng = createRng((seed * 7919 + k * 104729 + 1) >>> 0);
    const ais = [0, 1].map((side) => createAI(side, (seed * 31 + k * 977 + side * 7 + 1) >>> 0, { level: settings.cpu, ...ai }));
    while (game.winner < 0) { const x = ais[0].plan(game), y = ais[1].plan(game); resolveTurn(game, game.troopers.map((t) => (t.side ? y : x)[t.id])); }
    if (game.winner === DRAW) out.draws++; else if (game.winner === 0) out.w0++; else out.w1++;
    out.turns += game.last?.turn ?? 0;
  }
  return out;
}

if (!isMainThread) parentPort?.postMessage(workerData.jobs.map(playMap));
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), n = Number(a[0] ?? 240), games = Number(a[1] ?? 20);
  /** @type {Record<string, any>} */
  let ai = {};
  /** @type {Record<string, any>} */
  let over = {};
  const settings = { ...DEFAULT_SETTINGS, cpu: 'hard' }; let first = 90000, out = '';
  for (const kv of a.slice(2)) { const [k, v] = kv.split('='); if (k === 'seed') first = +v; else if (k === 'out') out = v;
    else if (k === 'ai') ai = Object.fromEntries(v.split(',').map((x) => { const [p, q] = x.split(':'); return [p, Number(q)]; }));
    else if (k === 'p') over = Object.fromEntries(v.split(',').map((x) => { const [m, n] = x.split(':'); return [m, Number.isNaN(Number(n)) ? n : Number(n)]; }));
    else if (k in CHOICES) /** @type {any} */ (settings)[k] = v;
    else throw new Error(`unknown option: ${k}`); }
  const jobs = Array.from({ length: n }, (_, m) => ({ settings, seed: first + m, faction: FACTIONS[m % 3], games, ai, over }));
  const threads = Math.min(availableParallelism(), 8);
  const res = (await Promise.all(Array.from({ length: threads }, (_, i) => i).map((i) => new Promise((ok, no) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: jobs.filter((_, j) => j % threads === i) } }); w.on('message', ok); w.on('error', no); })))).flat();
  if (out) writeFileSync(out, JSON.stringify({ settings, ai, over, games, maps: res }));
  for (const f of [...FACTIONS, 'all']) { const r = res.filter((m) => f === 'all' || m.faction === f); const s = spread(r, games); console.log(f, r.length, 'side0', (100 * s.mean).toFixed(0), 'index', s.index.toFixed(2), 'lean', s.lean.toFixed(1), 'lopsided', (100 * s.lopsided).toFixed(0)); }
}
