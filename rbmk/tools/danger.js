// The danger map: what each plant upset does from each steady state, and
// what saves it. For each power and xenon level (the rods follow: steady
// state, 70 bar), it starts an upset and tries, on copies of the game:
// hands off, steady insertion after a reaction delay, and AZ-5 after the
// same delay. Each cell is one letter:
//   .  routine: insertion saves it, and so does AZ-5
//   !  needs AZ-5: insertion after the delay melts, AZ-5 saves it
//   x  AZ-5 is fatal: insertion saves it, AZ-5 melts
//   #  lost: both melt
//   -  not a reachable state (no rods left to hold it critical)
// and a rods figure per row. Hands off almost always melts eventually, so
// it isn't shown; its time is (see headless.js probe=1).
//
// Usage: node rbmk/tools/danger.js [key=value ...]
//   delay=N (physics s, default 1.5), any DEFAULTS key (sim.js) for tuning,
//   bus=LOSS,HOLD coast=LOSS,HOLD pump=LOSS,HOLD (loss in %, hold in s).
import { createGame, tryResponse } from '../src/shift.js';
import { createReactor, xenonEquilibrium, margin, startUpset, DEFAULTS } from '../src/sim.js';

const args = Object.fromEntries(process.argv.slice(2).map((kv) => kv.split('=')));
let delay = 1.5, horizon = 60;
/** @type {Record<string, any>} */
const sim = {};
const kinds = { bus: [65, 20], coast: [60, 30], pump: [12, 10] };
for (const [k, v] of Object.entries(args)) {
  if (k === 'delay') delay = Number(v);
  else if (k === 'horizon') horizon = Number(v);
  else if (k in kinds) kinds[/** @type {keyof typeof kinds} */ (k)] = v.split(',').map(Number);
  else if (k in DEFAULTS) sim[k] = v.includes(',') ? v.split(',').map(Number) : Number(v);
  else throw new Error(`unknown ${k}`);
}

const POWERS = [0.04, 0.06, 0.1, 0.15, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0];
const XENON = [0.6, 1.0, 1.3, 1.6, 1.9, 2.2];
const quiet = { pumpGap: [1e6, 1e6], busGap: [1e6, 1e6] }; // no scheduled upsets during a probe

/** @param {number} n @param {number} X */
function state(n, X) {
  const g = createGame(1, { ...sim, ...quiet });
  const p = g.reactor.params;
  const s = createReactor(p, { power: n, X, I: xenonEquilibrium(p, n).I });
  g.reactor = s;
  g.book = { minRods: margin(s), maxP: s.P };
  return g;
}

console.log(`delay ${delay} s, horizon ${horizon} s, ${JSON.stringify(sim)}`);
console.log(`rows: xenon; columns: power %. Each cell: ${Object.keys(kinds).join(' ')}; rods in brackets.`);
console.log(`        ${POWERS.map((n) => `${String(Math.round(n * 100)).padStart(3)}%`.padEnd(13)).join('')}`);
/** @type {Record<string, number>} */
const tally = {};
for (const X of XENON) {
  const cells = POWERS.map((n) => {
    const g0 = state(n, X), rods = margin(g0.reactor);
    if (rods <= 0.01 || rods >= 59.99) return '-'.padEnd(13);
    const marks = Object.entries(kinds).map(([kind, [loss, hold]]) => {
      const g = state(n, X);
      startUpset(g.reactor, { kind: /** @type {any} */ (kind), loss: loss / 100, hold });
      const ins = tryResponse(g, 'insert', delay, horizon), az = tryResponse(g, 'scram', delay, horizon);
      const m = ins && az ? '#' : ins ? '!' : az ? 'x' : '.';
      const key = `${kind} ${m} ${rods >= 15 ? '≥15' : '<15'}`;
      tally[key] = (tally[key] ?? 0) + 1;
      return m;
    }).join('');
    return `${marks} (${rods.toFixed(0)})`.padEnd(13);
  });
  console.log(`Xe ${X.toFixed(1)}  ${cells.join('')}`);
}
console.log('\n' + Object.entries(tally).sort().map(([k, v]) => `${k}: ${v}`).join('   '));
