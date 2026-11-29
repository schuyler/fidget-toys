// @ts-check
// One shift: the reactor and the dispatcher, driven in fixed ticks. Pure, so
// the headless tool and the browser loop share it, and two devices stepping
// the same inputs (later co-op) stay in step.
//
// The interface changes the reactor only through `tick`'s input, which goes to
// setControls and scram. Plant upsets come from the seed's schedule
// (src/upsets.js), handed to the reactor at the start of the tick they fall in.
// Every tick is the same real time (TICK). Slow motion, which changes how much
// physics time that is, lives in sim.js (`advance`), worked out from the
// reactor's state, so two devices stepping the same ticks agree.

import { createReactor, advance, setControls, scram, startUpset, DEFAULTS } from './sim.js';
import { createShift, updateShift, ORDER_DEFAULTS } from './orders.js';
import { createUpsets, dueUpsets, UPSET_DEFAULTS } from './upsets.js';

/** Physics seconds per tick (30 a second, as Wooden Ships). */
export const TICK = 1 / 30;

/**
 * @typedef {import('./sim.js').State} Reactor
 * @typedef {import('./sim.js').SimEvent} SimEvent
 * @typedef {import('./orders.js').Shift} Shift
 * @typedef {import('./orders.js').ShiftEvent} ShiftEvent
 * @typedef {import('./upsets.js').Upsets} Upsets
 * @typedef {{ reactor: Reactor, shift: Shift, upsets: Upsets, ticks: number }} Game
 * @typedef {{ rodsTarget?: number, pTarget?: number, tripArmed?: boolean, scram?: boolean }} Input
 */

/**
 * A new shift. `params` may mix reactor (DEFAULTS), dispatcher
 * (ORDER_DEFAULTS) and upset (UPSET_DEFAULTS) keys; each side takes its own.
 * @param {number} seed @param {Record<string, any>} [params]
 * @returns {Game}
 */
export function createGame(seed, params = {}) {
  /** @type {Record<string, any>} */
  const sim = {};
  /** @type {Record<string, any>} */
  const orders = {};
  /** @type {Record<string, any>} */
  const upsets = {};
  for (const [k, v] of Object.entries(params)) {
    if (k in DEFAULTS) sim[k] = v;
    else if (k in ORDER_DEFAULTS) orders[k] = v;
    else if (k in UPSET_DEFAULTS) upsets[k] = v;
    else throw new Error(`unknown parameter ${k}`);
  }
  return { reactor: createReactor(sim), shift: createShift(seed, orders), upsets: createUpsets(seed, upsets), ticks: 0 };
}

/** Whether the shift is still going (not sacked, scrammed to shutdown, or melted). @param {Game} g */
export const isOver = (g) => g.shift.status === 'sacked' || g.reactor.status === 'shutdown' || g.reactor.status === 'meltdown';

/**
 * Apply the operator's input, then advance one tick.
 * @param {Game} g @param {Input} [input]
 * @returns {{ sim: SimEvent[], shift: ShiftEvent[] }}
 */
export function tick(g, input = {}) {
  const s = g.reactor;
  if (isOver(g)) return { sim: [], shift: [] };
  /** @type {SimEvent[]} */
  const sim = [];
  for (const u of dueUpsets(g.upsets, s.clock)) sim.push(...startUpset(s, u));
  setControls(s, input);
  if (input.scram) scram(s);
  sim.push(...advance(s, TICK));
  const shift = updateShift(g.shift, s);
  g.ticks++;
  return { sim, shift };
}
