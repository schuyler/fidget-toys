// The closed-form steady speed against the CPU's measured POLAR table, for the frigate.
// Usage: node polar.mjs
import { SHIP_TYPES, isin, icos, deg, KTS } from './src/sim.js';
const POLAR = [[45, 0], [50, 0.06], [55, 0.17], [60, 0.28], [65, 0.37], [70, 0.46], [80, 0.6], [90, 0.74], [110, 0.91], [135, 1], [180, 0.79]];
const t = SHIP_TYPES.frigate, W = 14 * KTS;
const v = (off) => { const D = W * (t.lift * isin(deg(off)) - t.drag * icos(deg(off))); return D <= 0 ? 0 : (-t.drag + Math.sqrt(t.drag ** 2 + 4 * t.bowDrag * D)) / (2 * t.bowDrag); };
let best = 0, bb = 0; for (let a = 40; a <= 90; a++) { const m = v(a) * icos(deg(a)); if (m > bb) { bb = m; best = a; } }
const top = Math.max(...Array.from({ length: 181 }, (_, a) => v(a)));
console.log('top', (top / KTS).toFixed(1), 'kt; best beat', best, '°');
for (const [a, p] of POLAR) console.log(a, 'measured', p, 'closed form', (v(a) / v(135)).toFixed(2));
