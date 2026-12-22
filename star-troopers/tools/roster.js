// Squad-point round-robin: plays every roster a budget can buy against every
// other, to see whether any roster is dominant (or hopeless). If the prices
// in src/costs.js were right, rosters of equal cost would play to about 50%.
//
// A roster is how many regulars, heavies and androids a squad holds
// (regulars include the leaders, which aren't priced). Each is fielded
// through the sim's squad, heavy and android parameters. Rosters are the ones
// within `slack` points of the budget, so a big unspent remainder doesn't
// handicap one of them. Every pair plays the same seeds, half from each side
// of the map, on the browser settings, over worker threads.
//
// Usage: node star-troopers/tools/roster.js [gamesPerPair] [key=value ...]
//   a=terrans            faction of the rows (default terrans)
//   b=orrin              faction of the columns (default: the same as a)
//   budget=60            squad points to spend (60 buys 6 Terrans, 100 buys 10)
//   slack=5              most points a roster may leave unspent
//   all=1                include roles the faction isn't offered (the Orrin's)
//   price=terrans.heavy:30,vell.android:9   change prices to try them
//   cpu=easy|hard, terrain=open|some|dense
//   p=key:v,...          sim parameters over the browser settings (not the squad, heavy
//                        and android counts, which the rosters set)
//   seed=N               first seed (default 150000)
// e.g. node star-troopers/tools/roster.js 60 budget=100
//      node star-troopers/tools/roster.js 60 a=terrans b=orrin budget=100
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createGame, resolveTurn, DRAW } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { paramsFor, DEFAULT_SETTINGS, CHOICES } from '../src/settings.js';
import { UNIT_COST, rosters, rosterCost, rosterLabel } from '../src/costs.js';

/** One game: roster `ra` of faction `fa` (on side `aSide`) against `rb` of `fb`. Returns who won, from A's side. */
function play(/** @type {any} */ job) {
  const { settings, seed, aSide, fa, fb, ra, rb, p } = job;
  const s = { ...settings, you: aSide === 0 ? fa : fb, enemy: aSide === 0 ? fb : fa };
  const over = { ...p };
  for (const [side, r] of [[aSide, ra], [1 - aSide, rb]]) {
    Object.assign(over, {
      [`squad${side}`]: r.regular + r.heavy + r.android,
      [`heavy${side}`]: r.heavy,
      [`android${side}`]: r.android,
    });
  }
  const game = createGame({ ...paramsFor(s, seed), ...over });
  const ais = [0, 1].map((side) => createAI(side, (seed * 31 + side * 7 + 1) >>> 0, { level: settings.cpu }));
  while (game.winner < 0) {
    const x = ais[0].plan(game), y = ais[1].plan(game);
    resolveTurn(game, game.troopers.map((t) => (t.side ? y : x)[t.id]));
  }
  return { winner: game.winner === DRAW ? 'draw' : game.winner === aSide ? 'a' : 'b', turns: game.last?.turn ?? 0 };
}

if (!isMainThread) {
  parentPort?.postMessage(workerData.jobs.map((/** @type {any} */ j) => ({ key: j.key, ...play(j) })));
} else {
  const args = process.argv.slice(2);
  const per = Number(args[0] ?? 40);
  let fa = 'terrans', fb = '', budget = 60, slack = 5, all = false, first = 150000, terrain = DEFAULT_SETTINGS.terrain;
  /** @type {Record<string, any>} */
  const settings = { ...DEFAULT_SETTINGS };
  const prices = /** @type {any} */ (structuredClone(UNIT_COST));
  /** @type {Record<string, any>} */
  let p = {};
  for (const kv of args.slice(1)) {
    const [k, v] = kv.split('=');
    if (k === 'a') fa = v;
    else if (k === 'b') fb = v;
    else if (k === 'budget') budget = Number(v);
    else if (k === 'slack') slack = Number(v);
    else if (k === 'all') all = v !== '0';
    else if (k === 'seed') first = Number(v);
    else if (k === 'terrain') terrain = v;
    else if (k === 'price') for (const x of v.split(',')) { const [path, n] = x.split(':'); const [f, role] = path.split('.'); prices[f][role] = Number(n); }
    else if (k === 'p') p = Object.fromEntries(v.split(',').map((x) => { const [m, n] = x.split(':'); return [m, Number.isNaN(Number(n)) ? n : Number(n)]; }));
    else if (k in CHOICES) settings[k] = v;
    else throw new Error(`unknown option: ${k}`);
  }
  const taken = Object.keys(p).filter((k) => /^(squad|heavy|android)[01]$/.test(k));
  if (taken.length) throw new Error(`p= can't set ${taken.join(', ')}: the rosters set them`);
  if (!fb) fb = fa;
  const same = fa === fb;
  const rowsOf = rosters(/** @type {any} */ (fa), budget, { slack, all, prices });
  const colsOf = same ? rowsOf : rosters(/** @type {any} */ (fb), budget, { slack, all, prices });
  if (rowsOf.length < 2 && same) throw new Error(`budget ${budget} buys only ${rowsOf.length} roster(s) within ${slack} points`);
  if (!rowsOf.length || !colsOf.length) throw new Error(`budget ${budget} buys no roster within ${slack} points`);

  // Same faction: each pair once (the other half of the matrix is 100 − it). Different: every row against every column.
  const jobs = [];
  for (let i = 0; i < rowsOf.length; i++) for (let j = same ? i + 1 : 0; j < colsOf.length; j++) {
    for (let g = 0; g < per; g++) {
      jobs.push({ key: `${i}|${j}`, settings: { ...settings, terrain }, seed: first + (g >> 1), aSide: g & 1, fa, fb, ra: rowsOf[i], rb: colsOf[j] , p });
    }
  }
  const threads = Math.min(availableParallelism(), 8);
  const chunks = Array.from({ length: threads }, (_, i) => jobs.filter((_, j) => j % threads === i));
  const results = (await Promise.all(chunks.map((c) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: c } });
    w.on('message', resolve);
    w.on('error', reject);
  })))).flat();
  /** @type {Map<string, any[]>} */
  const by = new Map();
  for (const r of /** @type {any[]} */ (results)) { if (!by.has(r.key)) by.set(r.key, []); by.get(r.key)?.push(r); }
  /** The row roster's share of games against the column roster, draws half, as a percentage. */
  const share = (/** @type {number} */ i, /** @type {number} */ j) => {
    if (same && i === j) return NaN;
    if (same && j < i) return 100 - share(j, i);
    const r = by.get(`${i}|${j}`) ?? [];
    return (100 * r.reduce((s, g) => s + (g.winner === 'a' ? 1 : g.winner === 'draw' ? 0.5 : 0), 0)) / r.length;
  };

  console.log(`${fa}${same ? '' : ` v ${fb}`}, budget ${budget} (within ${slack}), ${per} games a pair, ${JSON.stringify({ cpu: settings.cpu, terrain })}${Object.keys(p).length ? ` p: ${JSON.stringify(p)}` : ''}`);
  const labelOf = (/** @type {string} */ f, /** @type {any} */ r) => `${rosterLabel(r)} (${rosterCost(/** @type {any} */ (f), r, prices)})`;
  /** @type {Record<string, any>} */
  const matrix = {};
  rowsOf.forEach((r, i) => {
    /** @type {Record<string, any>} */
    const row = {};
    colsOf.forEach((c, j) => { const x = share(i, j); row[labelOf(fb, c)] = Number.isNaN(x) ? '·' : Math.round(x); });
    matrix[labelOf(fa, r)] = row;
  });
  console.log(`\nRow's share of games (draws half) against the column; the label is the roster and its cost`);
  console.table(matrix);

  // Each row's average against the whole field (the same faction: not itself).
  const se = 50 / Math.sqrt(per * Math.max(1, (same ? rowsOf.length - 1 : colsOf.length)));
  /** @type {Record<string, any>} */
  const summary = {};
  rowsOf.forEach((r, i) => {
    const xs = colsOf.map((_, j) => share(i, j)).filter((x) => !Number.isNaN(x));
    const avg = xs.reduce((s, x) => s + x, 0) / xs.length;
    summary[labelOf(fa, r)] = {
      size: r.regular + r.heavy + r.android,
      'avg share': Math.round(avg),
      best: Math.round(Math.max(...xs)),
      worst: Math.round(Math.min(...xs)),
      verdict: avg >= 50 + 3 * se ? 'DOMINANT?' : avg <= 50 - 3 * se ? 'weak' : '',
    };
  });
  console.log('\nEach roster against the whole field');
  console.table(summary);
  const turns = results.reduce((s, r) => s + r.turns, 0) / results.length;
  console.log(`Games average ${turns.toFixed(1)} turns. One standard error on a cell is about ${Math.round(50 / Math.sqrt(per))} points, on a row's average about ${Math.round(se)}.`);
  console.log('A verdict marks an average three standard errors from 50: prices that are right leave every roster unmarked.');
}
