// @ts-check
// The night's plan (an experiment, off by default): a fixed-length shift that
// always contains a xenon pit at low power, at a time the seed picks, and
// then draws what happens at the end of the pit from a pool: nothing, an
// urgent rise, a turbine test (a pump coastdown), the test postponed (a
// longer stay at low power, then the test), or a bus lost in the pit. Some
// shifts announce a test that is then cancelled, so an announcement alone
// doesn't say what's coming. A postponement comes as news when the test was
// due (and a fresh order to hold the pit's target), never in the pit order.
//
// Pure and seed-only, like the dispatcher: the plan never depends on what the
// operator does (refusing an order changes the order in force, not the plan).
// It has its own RNG stream, and draws the same numbers whatever the trigger,
// so tuning one trigger doesn't move the others.

import { createRng, int, range } from './rng.js';
import { nextOrder, tolerance } from './orders.js';
import { xenonEquilibrium, xenonStep } from './sim.js';

/**
 * @typedef {typeof SCRIPT_DEFAULTS} ScriptParams
 * @typedef {import('./orders.js').Order} Order
 * @typedef {import('./orders.js').OrderParams} OrderParams
 * @typedef {import('./rng.js').Rng} Rng
 * @typedef {'none'|'urgent'|'test'|'postpone'|'bus'} Trigger
 * @typedef {{ kind: 'coast'|'bus', at: number, loss: number, hold: number, order: number }} ScriptedUpset
 *   order: the index of the order it belongs to (refusing that order cancels it), or -1
 * @typedef {{ at: number, what: 'scheduled'|'postponed'|'cancelled', test: number }} Note
 *   a teletype line from the plan: at game s; test: when the test is (now) due
 * @typedef {{ trigger: Trigger, orders: Order[], upsets: ScriptedUpset[], notes: Note[], pitStart: number, pitEnd: number, dayHours: number }} Plan
 *   dayHours: how long the day shift held half power, after full power, before handing over
 */

const MIN = 60;
const HOUR = 3600;

export const SCRIPT_DEFAULTS = {
  script: 0,              // 1: plan the night (the rest of these apply)
  shiftHours: 8,          // the shift ends at handover, 08:00
  startPower: 0.5,        // inherited from the day shift: half power...
  dayHours: [2, 10],      // ...for this many hours (whole), after full power, so iodine and xenon are high
                          // (1986: cut to half power at 13:05, held there until 23:10)
  pitFrom: 30,            // game minutes: the pit order is given between these...
  pitTo: 120,
  pitMWe: [100, 250],     // ...down to here (1986: meant to be 700–1000 MWt, ~220–310 MWe; it fell much lower)
  pitHold: [120, 180],    // minutes after the ramp
  // Weights of what comes at the end of the pit
  weights: [1, 1, 1, 1, 1], // none, urgent, test, postpone, bus
  testHold: [30, 60],     // minutes the test order lasts (at the pit's target)
  testDelay: [5, 20],     // minutes into the test order the coastdown starts
  coastLoss: [50, 65],    // % of flow: four of eight pumps on a coasting generator
  coastHold: [20, 40],    // physics s before flow comes back
  postpone: [45, 90],     // minutes the test is put off
  busLoss: [60, 70],
  busHold: [10, 30],
  announce: 0.5,          // chance a shift without a test still announces one (then cancels it)
  lastTrigger: 90,        // minutes before handover: the pit ends by then at the latest
  // Refusing an order (urgent rises and tests only)
  refuse: 0,              // 1: allowed
  refuseCost: 20,         // rating points
};

/** @type {Trigger[]} */
export const TRIGGERS = ['none', 'urgent', 'test', 'postpone', 'bus'];

/** @param {Rng} rng @param {number[]} mwe */
const pickTarget = (rng, [lo, hi]) => lo + 10 * int(rng, (hi - lo) / 10 + 1);

/** Ramp allowance for a change from `from` to `to` MWe (as nextOrder). @param {OrderParams} p @param {number} from @param {number} to */
const rampFor = (p, from, to) => p.rampBase + Math.round(p.rampPer100 * Math.abs(to - from) / 100 / MIN) * MIN;

/**
 * Plan a night. The orders before the pit and after the trigger are ordinary
 * load-follow orders from the dispatcher's own stream (`orderRng`), with no
 * low holds and no trap: the pit and the trigger are the plan's.
 * @param {number} seed @param {OrderParams} p @param {ScriptParams} sp @param {Rng} orderRng
 * @returns {Plan}
 */
export function planShift(seed, p, sp, orderRng) {
  const rng = createRng((seed ^ 0x2f6b9c31) >>> 0);
  // Every draw, whatever the trigger.
  const total = sp.weights.reduce((a, b) => a + b, 0);
  let roll = int(rng, total);
  let ti = 0;
  while (roll >= sp.weights[ti]) roll -= sp.weights[ti++];
  const trigger = TRIGGERS[ti];
  let pitStart = range(rng, sp.pitFrom, sp.pitTo) * MIN;
  const pitTarget = pickTarget(rng, sp.pitMWe);
  let pitHold = range(rng, sp.pitHold[0], sp.pitHold[1]) * MIN;
  const testHold = range(rng, sp.testHold[0], sp.testHold[1]) * MIN;
  const testDelay = range(rng, sp.testDelay[0], sp.testDelay[1]) * MIN;
  const coast = { loss: range(rng, sp.coastLoss[0], sp.coastLoss[1]) / 100, hold: range(rng, sp.coastHold[0], sp.coastHold[1]) };
  const postpone = range(rng, sp.postpone[0], sp.postpone[1]) * MIN;
  const bus = { loss: range(rng, sp.busLoss[0], sp.busLoss[1]) / 100, hold: range(rng, sp.busHold[0], sp.busHold[1]), frac: range(rng, 20, 80) };
  const announce = int(rng, 1000) < Math.round(1000 * sp.announce);
  const urgentTarget = pickTarget(rng, p.urgentMWe);
  const urgentHold = range(rng, p.urgentHold[0], p.urgentHold[1]) * MIN;
  const dayHours = range(rng, sp.dayHours[0], sp.dayHours[1]);

  const plain = { ...p, lowChance: 0, trapBase: 0, trapPerHour: 0 };
  /** @type {Order[]} */
  const orders = [];
  // Load following until the pit.
  let o = nextOrder(plain, orderRng, null);
  while (o.end < pitStart) { orders.push(o); o = nextOrder(plain, orderRng, o); }
  pitStart = Math.max(pitStart, o.deadline + 20 * MIN);
  o.end = pitStart;
  orders.push(o);

  // The pit: down to the target and hold, ending by lastTrigger before handover.
  const deadline = pitStart + rampFor(p, o.target, pitTarget);
  const latest = sp.shiftHours * HOUR - sp.lastTrigger * MIN - (trigger === 'postpone' ? postpone : 0);
  pitHold = Math.max(30 * MIN, Math.min(pitHold, latest - deadline));
  let pitEnd = deadline + pitHold;
  /** @type {Order} */
  const pit = { index: o.index + 1, kind: 'low', target: pitTarget, tol: tolerance(p, pitStart), start: pitStart, deadline, end: pitEnd };
  orders.push(pit);

  /** @type {ScriptedUpset[]} */
  const upsets = [];
  /** @type {Note[]} */
  const notes = [];
  const testAt = pitEnd;
  if (trigger === 'test' || trigger === 'postpone' || announce) notes.push({ at: pitStart, what: 'scheduled', test: testAt });
  let last = pit;
  if (trigger === 'postpone') {
    // The pit order ends when the test was due, so nothing gives the
    // postponement away beforehand. Then a fresh order holds the same target
    // until the new time.
    pitEnd += postpone;
    notes.push({ at: testAt, what: 'postponed', test: pitEnd });
    last = { index: pit.index + 1, kind: 'hold', target: pitTarget, tol: tolerance(p, testAt), start: testAt, deadline: testAt, end: pitEnd };
    orders.push(last);
  } else if (trigger !== 'test' && announce) notes.push({ at: testAt, what: 'cancelled', test: testAt });

  if (trigger === 'urgent') {
    last = { index: last.index + 1, kind: 'urgent', target: urgentTarget, tol: tolerance(p, pitEnd), start: pitEnd, deadline: pitEnd + p.urgentRamp, end: pitEnd + p.urgentRamp + urgentHold };
    orders.push(last);
  } else if (trigger === 'test' || trigger === 'postpone') {
    last = { index: last.index + 1, kind: 'test', target: pitTarget, tol: tolerance(p, pitEnd), start: pitEnd, deadline: pitEnd, end: pitEnd + testHold };
    orders.push(last);
    upsets.push({ kind: 'coast', at: pitEnd + testDelay, loss: coast.loss, hold: coast.hold, order: last.index });
  } else if (trigger === 'bus') {
    upsets.push({ kind: 'bus', at: deadline + Math.round(pitHold * bus.frac / 100 / MIN) * MIN, loss: bus.loss, hold: bus.hold, order: -1 });
  }
  // Load following to handover.
  o = last;
  while (o.end < sp.shiftHours * HOUR) { o = nextOrder(plain, orderRng, o); orders.push(o); }
  return { trigger, orders, upsets, notes, pitStart, pitEnd, dayHours };
}

/**
 * Iodine and xenon after the day shift: equilibrium at full power, then
 * `hours` at `power` (whole minutes of xenonStep, so it's exact).
 * @param {import('./sim.js').Params} rp @param {number} hours @param {number} power
 */
export function dayHistory(rp, hours, power) {
  let { I, X } = xenonEquilibrium(rp, 1);
  for (let m = 0; m < hours * 60; m++) ({ I, X } = xenonStep(rp, I, X, power, MIN));
  return { I, X };
}
