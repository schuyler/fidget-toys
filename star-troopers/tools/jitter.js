// Jittered symmetry: how fair are maps that are *nearly* mirror images?
// Makes each map the usual way (mirrored), then moves every clump of
// terrain in the bottom half (side 0's) by up to `j` cells in a random
// direction, keeping its shape. So each side still gets the same forests,
// broken patches, lakes and buildings, the same sizes, in roughly the same
// places, but not exactly mirrored. The victory hexes stay where they are
// (mirrored). Then it measures map fairness the way `fairness.js` does:
// mirror matches between Hard CPUs, many games on each map.
//
// Nothing here changes the game: the jittered terrain goes in through
// createGame's `layout`, which takes the troopers from the mirrored map.
// At j=0 it reproduces `fairness.js` on the mirrored maps exactly.
//
// A clump is a connected group of non-clear cells (so a broken patch and the
// mountains in it move together). One goes where it fits: below the centre
// row, out of the deployment rows, onto clear ground, and no building next
// to another. If it can't fit after 40 tries it stays put.
//
// Usage: node star-troopers/tools/jitter.js [maps] [gamesPerMap] j=0,1,2,4,8 [key=value ...]
//   cpu=, forces=, terrain=, seed=N  as for fairness.js
//   p=key:v,...  sim parameters over the browser settings
//   flip=1       then turn the whole map over top to bottom, so the sides swap
//                halves (the troopers stay put: side 0 still starts at the bottom).
//                If the lean is in the terrain, each map's result flips with it.
//   out=prefix   save each j's per-map results to prefix-j<j>.json (for map-features.js)
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGame, resolveTurn, DRAW, CLEAR, URBAN } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { createRng } from '../src/rng.js';
import { rowOf, hexDist, axialToIndex, reflect } from '../src/hex.js';
import { paramsFor, DEFAULT_SETTINGS, CHOICES } from '../src/settings.js';

const FACTIONS = ['terrans', 'orrin', 'vell'];

/**
 * The mirrored map for this seed, with side 0's half jittered by up to j.
 * Returns the game and how far, on average, its clumps moved.
 */
export function jitteredGame(/** @type {any} */ params, /** @type {number} */ j, /** @type {number} */ seed, flip = false) {
  const base = createGame(params);
  const { grid } = base;
  const mid = (grid.H - 1) >> 1;
  const terrain = Uint8Array.from(base.terrain);
  const fixed = new Set(base.victory.map((v) => v.cell));
  const inBottom = (/** @type {number} */ c) => { const r = rowOf(grid, c); return r > mid && r <= grid.H - 4; };
  // clumps: connected non-clear cells below the centre row, victory hexes left out
  const seen = new Uint8Array(grid.N);
  /** @type {number[][]} */
  const clumps = [];
  for (let c = 0; c < grid.N; c++) {
    if (seen[c] || !inBottom(c) || terrain[c] === CLEAR || fixed.has(c)) continue;
    const comp = [c];
    seen[c] = 1;
    for (let k = 0; k < comp.length; k++) {
      for (let d = 0; d < 6; d++) {
        const n = grid.nbr[comp[k] * 6 + d];
        if (n >= 0 && !seen[n] && inBottom(n) && terrain[n] !== CLEAR && !fixed.has(n)) { seen[n] = 1; comp.push(n); }
      }
    }
    clumps.push(comp);
  }
  const rng = createRng((seed * 13 + 5) >>> 0);
  const types = clumps.map((comp) => comp.map((c) => terrain[c]));
  for (const comp of clumps) for (const c of comp) terrain[c] = CLEAR;
  // biggest first, so the small ones fill in round them
  const order = clumps.map((_, i) => i).sort((a, b) => clumps[b].length - clumps[a].length);
  let moved = 0;
  const nearUrban = (/** @type {number} */ c, /** @type {Set<number>} */ mine) => {
    for (let d = 0; d < 6; d++) { const n = grid.nbr[c * 6 + d]; if (n >= 0 && !mine.has(n) && terrain[n] === URBAN) return true; }
    return false;
  };
  for (const i of order) {
    const comp = clumps[i], ty = types[i];
    /** @type {number[] | null} */
    let at = null;
    for (let tries = 0; tries < 40 && !at && j > 0; tries++) {
      const dq = rng.int(2 * j + 1) - j, dr = rng.int(2 * j + 1) - j;
      if (Math.abs(dq + dr) > j) continue;
      const to = comp.map((c) => axialToIndex(grid, grid.q[c] + dq, grid.r[c] + dr));
      const mine = new Set(to);
      if (to.every((c, k) => c >= 0 && inBottom(c) && terrain[c] === CLEAR && !fixed.has(c) && (ty[k] !== URBAN || !nearUrban(c, mine)))) at = to;
    }
    if (!at) at = comp; // stays put (the cells were cleared, so it always fits back)
    else moved += hexDist(grid, comp[0], at[0]);
    at.forEach((c, k) => { terrain[c] = ty[k]; });
  }
  const layout = {
    terrain: Array.from(terrain, (t, c) => /** @type {[number, number]} */ ([flip ? reflect(grid, c) : c, t])),
    troopers: base.troopers.map((t) => ({ side: t.side, faction: t.faction, cell: t.cell, air: t.air, leader: t.leader, dugIn: t.dugIn, shock: t.shock })),
    victory: base.victory.map((v) => ({ ...v, cell: flip ? reflect(grid, v.cell) : v.cell })),
  };
  return { game: createGame(params, layout), moved: clumps.length ? moved / clumps.length : 0 };
}

function playMap(/** @type {any} */ job) {
  const { settings, seed, faction, games, j, flip, over } = job;
  const params = { ...paramsFor({ ...settings, you: faction, enemy: faction }, seed), ...over };
  const out = { seed, faction, w0: 0, w1: 0, draws: 0, turns: 0, moved: 0 };
  for (let k = 0; k < games; k++) {
    const { game, moved } = jitteredGame(params, j, seed, flip);
    out.moved = moved;
    game.rng = createRng((seed * 7919 + k * 104729 + 1) >>> 0);
    const ais = [0, 1].map((side) => createAI(side, (seed * 31 + k * 977 + side * 7 + 1) >>> 0, { level: settings.cpu }));
    while (game.winner < 0) {
      const x = ais[0].plan(game), y = ais[1].plan(game);
      resolveTurn(game, game.troopers.map((t) => (t.side ? y : x)[t.id]));
    }
    if (game.winner === DRAW) out.draws++; else if (game.winner === 0) out.w0++; else out.w1++;
    out.turns += game.last?.turn ?? 0;
  }
  return out;
}

/** As fairness.js's: per-map win rates' spread against chance. */
function spread(/** @type {{w0: number, draws: number}[]} */ maps, /** @type {number} */ n) {
  const rates = maps.map((m) => (m.w0 + m.draws / 2) / n);
  const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
  const variance = rates.reduce((a, r) => a + (r - mean) ** 2, 0) / (rates.length - 1);
  const chance = (mean * (1 - mean)) / n;
  return { mean, index: variance / chance, lean: 100 * Math.sqrt(Math.max(0, variance - chance)), lopsided: rates.filter((r) => r >= 0.8 || r <= 0.2).length / rates.length };
}

if (!isMainThread) {
  parentPort?.postMessage(workerData.jobs.map(playMap));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const nMaps = Number(args[0] ?? 240), games = Number(args[1] ?? 20);
  let first = 90000, js = [0, 2], out = '', flip = false;
  /** @type {Record<string, any>} */
  let over = {};
  const settings = { ...DEFAULT_SETTINGS, cpu: 'hard' };
  for (const kv of args.slice(2)) {
    const [k, v] = kv.split('=');
    if (k === 'seed') first = Number(v);
    else if (k === 'j') js = v.split(',').map(Number);
    else if (k === 'out') out = v;
    else if (k === 'flip') flip = v === '1';
    else if (k === 'p') over = Object.fromEntries(v.split(',').map((x) => { const [m, n] = x.split(':'); return [m, Number.isNaN(Number(n)) ? n : Number(n)]; }));
    else if (k in CHOICES) /** @type {any} */ (settings)[k] = v;
    else throw new Error(`unknown option: ${k}`);
  }
  const threads = Math.min(availableParallelism(), 8);
  console.log(`settings: ${JSON.stringify({ cpu: settings.cpu, forces: settings.forces, terrain: settings.terrain })}${Object.keys(over).length ? ` p: ${JSON.stringify(over)}` : ''}`);
  /** @type {Record<string, any>} */
  const rows = {};
  for (const j of js) {
    const jobs = Array.from({ length: nMaps }, (_, m) => ({ settings, seed: first + m, faction: FACTIONS[m % 3], games, j, flip, over }));
    const chunks = Array.from({ length: threads }, (_, i) => jobs.filter((_, k) => k % threads === i));
    const results = (await Promise.all(chunks.map((c) => new Promise((resolve, reject) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: c } });
      w.on('message', resolve);
      w.on('error', reject);
    })))).flat();
    if (out) writeFileSync(`${out}-j${j}${flip ? '-flip' : ''}.json`, JSON.stringify({ settings, ai: {}, over, games, jitter: j, flip, maps: results }));
    const s = spread(results, games);
    const draws = results.reduce((a, m) => a + m.draws, 0), turns = results.reduce((a, m) => a + m.turns, 0);
    rows[`j=${j}${flip ? ' flipped' : ''}`] = { 'clumps moved (cells)': +(results.reduce((a, m) => a + m.moved, 0) / results.length).toFixed(1),
      'side 0': `${Math.round(100 * s.mean)}%`, 'spread vs chance': +s.index.toFixed(2), 'lean (points)': Math.round(s.lean),
      'maps 80/20 or worse': `${Math.round(100 * s.lopsided)}%`, draws: `${Math.round((100 * draws) / (results.length * games))}%`, turns: +(turns / (results.length * games)).toFixed(1) };
    console.log(`j=${j}${flip ? ' flipped' : ''}: ${JSON.stringify(rows[`j=${j}${flip ? ' flipped' : ''}`])}`);
  }
  console.table(rows);
  console.log(`${nMaps} maps, ${games} games each. By chance alone the spread is 1.0, give or take about ${(Math.sqrt(2 / (nMaps - 1))).toFixed(2)}.`);
}
