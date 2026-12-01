// Compares two sets of per-map results on the same maps (seeds), as saved
// by `fairness.js ... out=` or `jitter.js ... out=`: do the maps that lean
// one way in the first lean the same way (or the opposite way) in the second?
//
// Prints the correlation of side 0's win rates map by map, next to the
// correlation you'd see if every map's lean were exactly the same in both
// (or exactly reversed: a flipped map). Chance in each map's 20-odd games
// keeps even a perfect match below 1; the "if all of it carried over"
// figure allows for that.
//
// It also prints the lean the two sets have in common, in points: what a
// typical map leans the same way in both. Between two CPUs (Easy and Hard)
// on the same maps, that's the part of the lean that doesn't depend on which
// CPU played them.
//
// Usage: node star-troopers/tools/map-pairs.js a.json b.json
import { readFileSync } from 'node:fs';

const [fa, fb] = process.argv.slice(2);
const A = JSON.parse(readFileSync(fa, 'utf8')), B = JSON.parse(readFileSync(fb, 'utf8'));
const rate = (/** @type {any} */ m, /** @type {number} */ n) => (m.w0 + m.draws / 2) / n;
const bySeed = new Map(B.maps.map((/** @type {any} */ m) => [m.seed, m]));
const pairs = A.maps.filter((/** @type {any} */ m) => bySeed.has(m.seed)).map((/** @type {any} */ m) => [rate(m, A.games), rate(bySeed.get(m.seed), B.games)]);
const n = pairs.length;
if (n < 3) { console.log(`${n} maps in both files: they need results for the same seeds.`); process.exit(1); }
const stats = (/** @type {number[]} */ v, /** @type {number} */ games) => {
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const variance = v.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1);
  return { mean, variance, excess: Math.max(0, variance - (mean * (1 - mean)) / games) };
};
const a = stats(pairs.map((p) => p[0]), A.games), b = stats(pairs.map((p) => p[1]), B.games);
const cov = pairs.reduce((s, [x, y]) => s + (x - a.mean) * (y - b.mean), 0) / (n - 1);
const r = cov / Math.sqrt(a.variance * b.variance);
const full = Math.sqrt(a.excess * b.excess) / Math.sqrt(a.variance * b.variance);
console.log(`${n} maps in both. Correlation of side 0's win rate, map by map: ${r.toFixed(2)}`);
console.log(`If every map's lean carried over exactly: +${full.toFixed(2)} (the same way) or -${full.toFixed(2)} (reversed)`);
console.log(`So about ${Math.round((100 * Math.abs(r)) / full)}% of the lean carries over, ${r < 0 ? 'reversed' : 'the same way'}.`);

console.log(`Lean in common: ${Math.round(100 * Math.sqrt(Math.abs(cov)))} points${cov < 0 ? ' (reversed)' : ''} (first set ${Math.round(100 * Math.sqrt(a.excess))}, second ${Math.round(100 * Math.sqrt(b.excess))}).`);
