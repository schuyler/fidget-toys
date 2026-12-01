// What makes an unmirrored map lean? Takes the per-map results that
// `tools/fairness.js ... out=file.json` saves, rebuilds each map from its
// seed, measures features of it for each side, and checks how well each
// side-0-minus-side-1 difference predicts the map's side-0 win rate.
//
// Side 0 deploys along the bottom edge, side 1 along the top.
//
// The r² column is against the spread that's left once chance is taken out
// (the "lean"), so 100% would mean the feature explains all of it. The
// combined model is ordinary least squares on every feature, scored by
// leave-one-out cross-validation so it can't flatter itself by overfitting.
//
// With test=other.json, the combined model is also fitted on all of the
// first file's maps and scored on the other file's, a check on maps it
// never saw.
//
// Results from `jitter.js ... out=` work too: the maps are rebuilt jittered.
//
// Usage: node star-troopers/tools/map-features.js results.json [faction=...] [test=other.json]
import { readFileSync } from 'node:fs';
import { createGame, isCover, los, enterCost, TERRAIN_VALUE, MOUNTAIN, URBAN, FOREST, CLEAR } from '../src/sim.js';
import { rowOf, hexDist } from '../src/hex.js';
import { paramsFor } from '../src/settings.js';
import { jitteredGame } from './jitter.js';

const [file, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map((kv) => kv.split('=')));
const only = opt.faction ?? '';
const data = JSON.parse(readFileSync(file, 'utf8'));
const { settings, over, games } = data;

/** Cheapest walking cost from any of `starts` to every cell. */
function walk(/** @type {any} */ game, /** @type {number[]} */ starts) {
  const { grid } = game;
  const dist = new Array(grid.N).fill(Infinity);
  const queue = starts.map((c) => [0, c]);
  for (const c of starts) dist[c] = 0;
  while (queue.length) {
    queue.sort((a, b) => a[0] - b[0]);
    const [d, c] = /** @type {number[]} */ (queue.shift());
    if (d > dist[c]) continue;
    for (let k = 0; k < 6; k++) {
      const n = grid.nbr[c * 6 + k];
      if (n < 0) continue;
      const nd = d + enterCost(game, c, n);
      if (nd < dist[n]) { dist[n] = nd; queue.push([nd, n]); }
    }
  }
  return dist;
}

const blocks = (/** @type {any} */ game, /** @type {number} */ c) => [MOUNTAIN, URBAN, FOREST].includes(game.terrain[c]);

/** Features of one map for one side (0 = bottom, 1 = top). */
function features(/** @type {any} */ game, /** @type {number} */ side) {
  const { grid } = game;
  const H = grid.H, mid = (H - 1) >> 1;
  // rows from this side's own edge: 0 is the edge row
  const depth = (/** @type {number} */ c) => (side === 0 ? H - 1 - rowOf(grid, c) : rowOf(grid, c));
  const cells = Array.from({ length: grid.N }, (_, c) => c);
  const own = cells.filter((c) => depth(c) < mid);
  const start = cells.filter((c) => depth(c) === 1);
  const enemyStart = cells.filter((c) => depth(c) === H - 2);
  const hexes = game.victory.map((/** @type {any} */ v) => v.cell);
  const dist = walk(game, start);
  // within 2 of a victory hex, on this side's approach (nearer this side's edge than the hex)
  const approach = cells.filter((c) => hexes.some((/** @type {number} */ h) => hexDist(grid, c, h) <= 2 && depth(c) < depth(h)));
  const near = cells.filter((c) => hexes.some((/** @type {number} */ h) => hexDist(grid, c, h) <= 2) && !hexes.includes(c));
  // open ground in own half that the enemy's start row can see
  const seen = own.filter((c) => !isCover(game, c) && enemyStart.some((e) => los(game, e, c)));
  // cover just ahead of the deployment zone: rows 3-6 in
  const ahead = cells.filter((c) => depth(c) >= 3 && depth(c) <= 6);
  // nearest cover (walking cost) from the start row
  let toCover = Infinity;
  for (const c of cells) if (isCover(game, c) && game.terrain[c] !== 5 && depth(c) >= 2) toCover = Math.min(toCover, dist[c]);
  const sorted = hexes.map((/** @type {number} */ h) => dist[h]).sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
  return {
    'cover in own half': own.filter((c) => isCover(game, c)).length,
    'blockers in own half': own.filter((c) => blocks(game, c)).length,
    'cover just ahead (rows 3-6)': ahead.filter((c) => isCover(game, c)).length,
    'walk to nearest cover': toCover,
    'walk to hexes, total': sorted.reduce((a, b) => a + b, 0),
    'walk to nearest hex': sorted[0],
    'walk to 2nd hex': sorted[1],
    'hexes nearer own edge': hexes.filter((/** @type {number} */ h) => depth(h) < mid).length,
    'cover on approach to hexes': approach.filter((c) => isCover(game, c)).length,
    'own cover near hexes': near.filter((c) => isCover(game, c) && depth(c) < mid).length,
    'open own-half cells enemy start sees': seen.length,
  };
}

/** Least squares: coefficients for X (rows) against y, with an intercept. */
function ols(/** @type {number[][]} */ X, /** @type {number[]} */ y) {
  const A = X.map((r) => [1, ...r]);
  const k = A[0].length;
  const M = Array.from({ length: k }, (_, i) => Array.from({ length: k + 1 }, (_, j) => (j < k ? A.reduce((s, r) => s + r[i] * r[j], 0) : A.reduce((s, r, n) => s + r[i] * y[n], 0))));
  for (let i = 0; i < k; i++) M[i][i] += 1e-6; // ridge, a hair, for features that never vary
  for (let i = 0; i < k; i++) {
    let p = i;
    for (let r = i + 1; r < k; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < k; r++) {
      if (r === i) continue;
      const f = M[r][i] / M[i][i];
      for (let j = i; j <= k; j++) M[r][j] -= f * M[i][j];
    }
  }
  return M.map((r, i) => r[k] / r[i]);
}
const predict = (/** @type {number[]} */ b, /** @type {number[]} */ x) => b[0] + x.reduce((s, v, i) => s + v * b[i + 1], 0);

/** Each map's side-0 win rate and side-0-minus-side-1 features. */
function measure(/** @type {any} */ d) {
  return d.maps.filter((/** @type {any} */ m) => !only || m.faction === only).map((/** @type {any} */ m) => {
    const params = { ...paramsFor({ ...d.settings, you: m.faction, enemy: m.faction }, m.seed, { swarms: d.settings.swarms !== 'off' }), ...d.over };
    // results from jitter.js: rebuild the jittered map, not the plain one
    const game = d.jitter != null ? jitteredGame(params, d.jitter, m.seed, !!d.flip).game : createGame(params);
    const f0 = features(game, 0), f1 = features(game, 1);
    const diff = Object.fromEntries(Object.keys(f0).map((k) => [k, /** @type {any} */ (f0)[k] - /** @type {any} */ (f1)[k]]));
    return { rate: (m.w0 + m.draws / 2) / d.games, diff };
  });
}
const rows = measure(data);
const y = rows.map((/** @type {any} */ r) => r.rate);
const n = y.length;
const mean = y.reduce((a, b) => a + b, 0) / n;
const variance = y.reduce((a, r) => a + (r - mean) ** 2, 0) / (n - 1);
const chance = (mean * (1 - mean)) / games;
const excess = variance - chance;
if (excess <= 0) { console.log('No lean beyond chance in these results: nothing to explain.'); process.exit(0); }
const names = Object.keys(rows[0].diff);

console.log(`${n} maps${only ? ` (${only})` : ''}, ${games} games each, p: ${JSON.stringify(over)}`);
console.log(`side 0 wins ${(100 * mean).toFixed(0)}%; spread vs chance ${(variance / chance).toFixed(2)}; lean ${(100 * Math.sqrt(excess)).toFixed(0)} points\n`);
/** @type {Record<string, any>} */
const table = {};
for (const k of names) {
  const x = rows.map((/** @type {any} */ r) => r.diff[k]);
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const sx = Math.sqrt(x.reduce((a, v) => a + (v - mx) ** 2, 0) / (n - 1));
  if (!sx) { table[k] = { 'side 0 − side 1, typical': 0, r: '—', 'share of lean': '—' }; continue; }
  const r = x.reduce((a, v, i) => a + (v - mx) * (y[i] - mean), 0) / ((n - 1) * sx * Math.sqrt(variance));
  // r² is a share of all the variance; chance's part can't be explained, so rescale to the lean
  table[k] = { 'side 0 − side 1, typical': +sx.toFixed(1), r: +r.toFixed(2), 'share of lean': `${Math.round((100 * r * r * variance) / excess)}%` };
}
console.table(table);

const X = rows.map((/** @type {any} */ r) => names.map((k) => r.diff[k]));
let press = 0;
for (let i = 0; i < n; i++) {
  const b = ols(X.filter((_, j) => j !== i), y.filter((_, j) => j !== i));
  press += (y[i] - predict(b, X[i])) ** 2;
}
const cvExplained = (variance * (n - 1) - press) / (n - 1);
console.log(`\nAll features together (least squares, leave-one-out): ${Math.round((100 * cvExplained) / excess)}% of the lean explained`);

if (opt.test) {
  const other = JSON.parse(readFileSync(opt.test, 'utf8'));
  const t = measure(other);
  const ty = t.map((/** @type {any} */ r) => r.rate);
  const tm = ty.reduce((a, b) => a + b, 0) / ty.length;
  const tv = ty.reduce((a, r) => a + (r - tm) ** 2, 0) / (ty.length - 1);
  const tExcess = tv - (tm * (1 - tm)) / other.games;
  const b = ols(X, y);
  const sse = t.reduce((a, /** @type {any} */ r, i) => a + (ty[i] - predict(b, names.map((k) => r.diff[k]))) ** 2, 0) / (ty.length - 1);
  console.log(`Fitted on these maps, scored on ${t.length} others (${opt.test}): ${Math.round((100 * (tv - sse)) / tExcess)}% of their lean explained`);
}
