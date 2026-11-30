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

import { createReactor, advance, setControls, scram, startUpset, snapshot, readouts, margin, DEFAULTS } from './sim.js';
import { createShift, updateShift, snapshotShift, ORDER_DEFAULTS } from './orders.js';
import { createUpsets, dueUpsets, snapshotUpsets, UPSET_DEFAULTS } from './upsets.js';

/** Physics seconds per tick (30 a second, as Wooden Ships). */
export const TICK = 1 / 30;

/**
 * @typedef {import('./sim.js').State} Reactor
 * @typedef {import('./sim.js').SimEvent} SimEvent
 * @typedef {import('./orders.js').Shift} Shift
 * @typedef {import('./orders.js').ShiftEvent} ShiftEvent
 * @typedef {import('./upsets.js').Upsets} Upsets
 * @typedef {{ minRods: number, maxP: number }} Book  the lowest rod margin and highest pressure while running
 * @typedef {{ reactor: Reactor, shift: Shift, upsets: Upsets, ticks: number, book: Book }} Game
 * @typedef {{ rodsTarget?: number, pTarget?: number, scram?: boolean }} Input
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
  const reactor = createReactor(sim);
  return {
    reactor, shift: createShift(seed, orders), upsets: createUpsets(seed, upsets), ticks: 0,
    book: { minRods: margin(reactor), maxP: reactor.P },
  };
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
  if (s.status === 'running') {
    g.book.minRods = Math.min(g.book.minRods, margin(s));
    g.book.maxP = Math.max(g.book.maxP, s.P);
  }
  const shift = updateShift(g.shift, s);
  g.ticks++;
  return { sim, shift };
}

/** A copy of the game, for replay and what-ifs. @param {Game} g @returns {Game} */
export function snapshotGame(g) {
  return { reactor: snapshot(g.reactor), shift: snapshotShift(g.shift), upsets: snapshotUpsets(g.upsets), ticks: g.ticks, book: { ...g.book } };
}

/**
 * Whether the operator has kept to the operating rules all shift: never
 * fewer than the minimum rods in (`minRods`, 15) and never above the relief
 * pressure (`reliefP`, 78 bar).
 * @param {Game} g
 */
export const byTheBook = (g) => g.book.minRods >= g.shift.params.minRods && g.book.maxP <= g.reactor.params.reliefP;

/** How far ahead `wouldMelt` looks, in physics seconds (slow motion doesn't shorten it). */
export const SAVE_HORIZON = 60;

/**
 * Whether the reactor would melt down within `horizon` physics seconds if
 * nobody touched anything: no scram, controls left where they are, the
 * seed's upsets still arriving. Runs on a copy.
 * @param {Game} g @param {number} [horizon]
 */
export function wouldMelt(g, horizon = SAVE_HORIZON) {
  const c = snapshotGame(g), s = c.reactor;
  const until = s.clock + horizon * s.params.xenonScale; // the reactor's clock is game time
  while (s.clock < until && !isOver(c)) tick(c);
  return s.status === 'meltdown';
}

/** A doubling time under this many seconds counts as a warning (the amber Power surge lamp). */
export const WARN_DOUBLING = 30;

/** Whether any warning is showing: a lamp lit, or power rising fast. @param {Game} g */
export function warning(g) {
  const r = readouts(g.reactor);
  const surge = !Number.isFinite(r.growthRate) || r.growthRate > Math.LN2 / WARN_DOUBLING;
  return r.periodAlarm || surge || r.dryout || r.relief || r.damageLamp || r.pumpLamp;
}

/**
 * What the authorities make of an AZ-5 pressed now, worked out before it
 * lands. 'heroic': the operator kept to the rules all shift and a meltdown
 * was coming (whether the scram then saves the reactor is up to the rods; one
 * that goes prompt critical is a meltdown whatever this says). 'sacked': a
 * meltdown or a warning, but the rules were broken or the danger wasn't real.
 * 'sabotage': nothing was wrong at all.
 * @param {Game} g @returns {'heroic' | 'sacked' | 'sabotage'}
 */
export function scramVerdict(g) {
  const melting = wouldMelt(g);
  if (melting && byTheBook(g)) return 'heroic';
  return melting || warning(g) ? 'sacked' : 'sabotage';
}
