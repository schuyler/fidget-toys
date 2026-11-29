// Handling with no CPU: one ship in steady 14 kt wind; top speed reaching and
// close-hauled, time to 90% speed, and a hard 90° turn, for each size and scaling rule.
// Usage: node probe.mjs
import { createGame, applyInput, step, SHIP_TYPES, deg, isin, icos, angleDiff, KTS } from './src/sim.js';
const f = SHIP_TYPES.frigate;
function typeFor(L, mode) {
  const sc = L / 40, t = { ...f, length: L, beam: Math.round(12 * sc) };
  if (!mode) return t;
  Object.assign(t, { lift: f.lift * sc * sc, drag: f.drag * sc * sc, mass: f.mass * sc ** 3,
    bowDrag: f.bowDrag * (mode === 'fast' ? sc : sc ** 3), keelDrag: f.keelDrag * sc * sc, windage: f.windage * sc * sc,
    turnRate: f.turnRate / sc, steerSpeed: f.steerSpeed * Math.sqrt(sc) });
  return t;
}
function run(t, off) {
  const g = createGame({ seed: 1, islands: 'none', wind: 'steady', windMin: 14, windMax: 14, shadow: false });
  const s = g.ships[0]; s.type = t; g.ships[1].x += 3000;
  const hd = (g.wind.dir + deg(off)) & 65535;
  s.heading = hd; s.vx = 0; s.vy = 0;
  const spd = () => Math.hypot(s.vx, s.vy);
  let t90 = -1, top = 0;
  const sp = [];
  for (let i = 0; i < 60 * 30; i++) { s.heading = hd; step(g); sp.push(spd()); }
  top = sp.at(-1);
  t90 = sp.findIndex((v) => v >= 0.9 * top) / 30;
  return { s, g, top, t90 };
}
const rows = [];
for (const mode of [null, 'fast', 'slow']) for (const L of [25, 32, 40, 48, 55]) {
  const t = typeFor(L, mode);
  const reach = run(t, 135), close = run(t, 60);
  // 90° turn from the broad reach toward the wind (hard rudder), from top speed
  const { s, g } = reach; const h0 = s.heading; const v0 = Math.hypot(s.vx, s.vy);
  applyInput(g, 0, { type: 'rudder', value: -100 });
  let n = 0; while (Math.abs(angleDiff(h0, s.heading)) < deg(90) && n < 30 * 60) { step(g); n++; }
  const v1 = Math.hypot(s.vx, s.vy);
  rows.push(`${(mode ?? 'size only').padEnd(9)} ${String(L).padStart(2)} m  reach ${(reach.top / KTS).toFixed(1).padStart(4)} kt  close-hauled ${(close.top / KTS).toFixed(1).padStart(4)} kt  to 90% ${reach.t90.toFixed(1).padStart(4)} s  90° turn ${(n / 30).toFixed(1).padStart(4)} s, keeps ${Math.round(100 * v1 / v0)}% of speed`);
}
console.log(rows.join('\n'));
