// CPU against CPU: one version of the CPU (A) against another (B), on the
// browser game's settings, to check a change to the CPU is an improvement
// before trusting what it does to balance. Every pairing of factions gets
// the same number of games: half with A on each side of the map, and half
// with A playing each of the two factions. Seeds are fresh (not the
// headless tool's), and the games are split over worker threads.
//
// Usage: node star-troopers/tools/versus.js [gamesPerPairing] [a=opt:v,opt:v] [b=...] [key=value ...]
//   a=, b=   CPU options (createAI's opts): e.g. b=fly:0 for a CPU that walks,
//            a=airDanger:0 for one that ignores halved dodge in its danger estimates
//   a.vell=, b.orrin=, ...   CPU options for that side only when it plays that faction, over a= or b=
//   cpu=easy|hard, forces=lighter|standard, terrain=open|some|dense: browser settings; swarms=off: the feature flag
//   seed=N   first seed (default 50000)
//   p=key:v,...   sim parameters over the browser settings (tuning, e.g. p=airHold:2)
//   squads=vell:8,...   squad sizes by faction, over the forces setting's (as measure.js)
// e.g. node star-troopers/tools/versus.js 200 b=fly:0 cpu=hard swarms=off
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createGame, resolveTurn, DRAW } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';


const PAIRS = [['terrans', 'terrans'], ['orrin', 'orrin'], ['vell', 'vell'], ['terrans', 'orrin'], ['terrans', 'vell'], ['orrin', 'vell']];

/** "fly:0,landOnHex:1" -> { fly: false, landOnHex: true } */
function parseOpts(/** @type {string} */ s) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const kv of s.split(',').filter(Boolean)) {
    const [k, v] = kv.split(':');
    out[k] = v === '0' || v === 'false' ? false : v === '1' || v === 'true' ? true : v;
  }
  return out;
}

/**
 * One game: A plays `fa` on side `aSide`, B plays `fb`.
 * @returns {{ winner: 'a'|'b'|'draw', turns: number }}
 */
function play(/** @type {any} */ job) {
  const { settings, seed, aSide, fa, fb, a, b, over, byA, byB, squads } = job;
  const s = { ...settings, you: aSide === 0 ? fa : fb, enemy: aSide === 0 ? fb : fa };
  const sizes = { ...(squads[s.you] ? { squad0: squads[s.you] } : {}), ...(squads[s.enemy] ? { squad1: squads[s.enemy] } : {}) };
  const game = createGame({ ...paramsFor(s, seed, { swarms: s.swarms !== 'off' }), ...sizes, ...over });
  const ais = [0, 1].map((side) => createAI(side, (seed * 31 + side * 7 + 1) >>> 0, { level: settings.cpu, ...(side === aSide ? { ...a, ...(byA[fa] ?? {}) } : { ...b, ...(byB[fb] ?? {}) }) }));
  while (game.winner < 0) {
    const x = ais[0].plan(game), y = ais[1].plan(game);
    resolveTurn(game, game.troopers.map((t) => (t.side ? y : x)[t.id]));
  }
  return { winner: game.winner === DRAW ? 'draw' : game.winner === aSide ? 'a' : 'b', turns: game.last?.turn ?? 0, pair: `${fa}/${fb}` };
}

if (!isMainThread) {
  const out = [];
  for (const job of workerData.jobs) out.push({ ...play(job), key: job.key });
  parentPort?.postMessage(out);
} else {
  const args = process.argv.slice(2);
  const per = Number(args[0] ?? 200);
  let a = {}, b = {}, first = 50000;
  /** @type {Record<string, any>} */
  let over = {};
  /** @type {Record<string, Record<string, any>>} */
  const byA = {}, byB = {};
  /** @type {Record<string, number>} */
  let squads = {};
  const settings = { ...DEFAULT_SETTINGS, cpu: 'hard' };
  for (const kv of args.slice(1)) {
    const [k, v] = kv.split('=');
    if (k === 'a') a = parseOpts(v);
    else if (k === 'b') b = parseOpts(v);
    else if (/^[ab]\.(terrans|orrin|vell)$/.test(k)) (k[0] === 'a' ? byA : byB)[k.slice(2)] = parseOpts(v);
    else if (k === 'seed') first = Number(v);
    else if (k === 'squads') squads = Object.fromEntries(v.split(',').map((x) => { const [m, n] = x.split(':'); return [m, Number(n)]; }));
    else if (k === 'p') over = Object.fromEntries(v.split(',').map((x) => { const [m, n] = x.split(':'); return [m, Number.isNaN(Number(n)) ? n : Number(n)]; }));
    else /** @type {any} */ (settings)[k] = v;
  }
  // Each pairing: per games, split four ways (A's side x which faction A plays).
  const jobs = [];
  for (const [x, y] of PAIRS) {
    for (let n = 0; n < per; n++) {
      const aSide = n % 2, swap = (n >> 1) % 2;
      jobs.push({ key: `${x}/${y}`, settings, seed: first + n, aSide, fa: swap ? y : x, fb: swap ? x : y, a, b, over, byA, byB, squads });
    }
  }
  const threads = Math.min(availableParallelism(), 8);
  const chunks = Array.from({ length: threads }, (_, i) => jobs.filter((_, j) => j % threads === i));
  const results = (await Promise.all(chunks.map((c) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: c } });
    w.on('message', resolve);
    w.on('error', reject);
  })))).flat();
  /** @type {Record<string, any>} */
  const rows = {};
  const total = { a: 0, b: 0, draw: 0 };
  for (const [x, y] of PAIRS) {
    const r = results.filter((g) => g.key === `${x}/${y}`);
    const t = { a: 0, b: 0, draw: 0, turns: 0 };
    for (const g of r) { t[/** @type {'a'|'b'|'draw'} */ (g.winner)]++; t.turns += g.turns; }
    total.a += t.a; total.b += t.b; total.draw += t.draw;
    rows[`${x} v ${y}`] = { 'A wins': t.a, 'B wins': t.b, draws: t.draw, turns: +(t.turns / r.length).toFixed(1) };
  }
  rows.all = { 'A wins': total.a, 'B wins': total.b, draws: total.draw, turns: '' };
  console.log(`A: ${JSON.stringify({ ...a, ...byA })}  B: ${JSON.stringify({ ...b, ...byB })}  settings: ${JSON.stringify({ ...settings, you: undefined, enemy: undefined, clock: undefined })}${Object.keys(squads).length ? `  squads: ${JSON.stringify(squads)}` : ''}${Object.keys(over).length ? `  p: ${JSON.stringify(over)}` : ''}`);
  console.table(rows);
  const n = total.a + total.b;
  const se = Math.sqrt(n) / 2;
  console.log(`${per} games a pairing. A's margin ${total.a - total.b} of ${n} decisive (one standard error is about ${Math.round(2 * se)} on the margin).`);
}

