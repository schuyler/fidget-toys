// @ts-check
// The night's plan: a fixed-length shift that always contains a xenon pit at
// low power, and keeps what happens in and around it unpredictable
// (DESIGN.md, "The night: design intent").
//
// - The pit comes at a time the seed picks, anywhere from 00:30 to 05:00, and
//   lasts 1.5 to 3 hours.
// - What happens to it (the trigger) is drawn from a pool: nothing, an urgent
//   rise, a turbine test (a pump coastdown), the test postponed, or a 6 kV
//   bus lost. So is when: at the end of the pit, in the middle of it, or
//   after it, while the xenon burns off.
// - Red herrings: the same events, and a turbine trip, at harmless moments:
//   at high power with a healthy margin, well clear of the pit.
// - Some nights announce a test that is then cancelled. A postponement comes
//   as news when the test was due (and a fresh order to hold the target),
//   never in an earlier order.
//
// Pure and seed-only, like the dispatcher: the plan never depends on what the
// operator does (refusing an order changes the order in force, not the plan).
// It has its own RNG stream and makes the same draws whatever it draws, so
// tuning one part doesn't move the others.

import { createRng, int, range } from './rng.js';
import { nextOrder, tolerance } from './orders.js';
import { xenonEquilibrium, xenonStep } from './sim.js';

/**
 * @typedef {typeof SCRIPT_DEFAULTS} ScriptParams
 * @typedef {import('./orders.js').Order} Order
 * @typedef {import('./orders.js').OrderParams} OrderParams
 * @typedef {import('./rng.js').Rng} Rng
 * @typedef {'none'|'urgent'|'test'|'postpone'|'bus'|'turbine'} Trigger
 * @typedef {'end'|'mid'|'after'} Timing  where the trigger lands: at the pit's end, inside it, or after it
 * @typedef {'bus'|'test'|'urgent'|'turbine'} Herring
 * @typedef {{ kind: 'coast'|'bus'|'turbine', at: number, loss: number, hold: number, order: number, bar?: number }} ScriptedUpset
 *   order: the index of the order it belongs to (refusing that order cancels it), or -1;
 *   bar: a turbine trip's pressure rise
 * @typedef {{ at: number, what: 'scheduled'|'postponed'|'cancelled', test: number }} Note
 *   a teletype line from the plan: at game s; test: when the test is (now) due
 * @typedef {{ kind: string, at: number, role: 'trigger'|'herring' }} PlanEvent  what the plan put where (for the headless tool)
 * @typedef {{ trigger: Trigger, timing: Timing, orders: Order[], upsets: ScriptedUpset[], notes: Note[], events: PlanEvent[],
 *   pitStart: number, pitEnd: number, dayHours: number }} Plan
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
  // Some nights start already in the pit: the evening shift cut power before
  // handing over, so danger can come in the first hours too.
  startPit: 0.33,         // chance
  startPitMWe: [150, 300], // (100–250, cut up to 2 h before, sacked a rule-follower in up to 1 night in 6)
  startPitAgo: [30, 90],  // minutes before 00:00 that the cut came (later if the rods would be under...)
  startMinRods: 16,       // ...this: a night never starts below the rule
  startPitHold: [30, 90], // minutes the pit lasts when the night starts in it (the xenon is already climbing)
  pitFrom: 0,             // game minutes: the pit order is given between these (a pit takes ~3 h to
  pitTo: 330,             // dig deep enough to tempt anyone below the rule, so meltdowns still start ~03:00)...
  pitMWe: [100, 250],     // ...down to here (1986: meant to be 700–1000 MWt, ~220–310 MWe; it fell much lower)
  pitHold: [60, 150],     // minutes after the ramp
  // What happens to the pit, and when
  weights: [1, 1, 1, 1, 1, 1], // none, urgent, test, postpone, bus, turbine
  timing: [2, 1, 1],      // end of the pit, inside it, after it
  mid: [30, 70],          // % of the pit's hold, for a trigger inside it
  after: [20, 90],        // minutes after the pit, for a trigger after it
  testHold: [30, 60],     // minutes the test order lasts
  testDelay: [5, 20],     // minutes into the test order the coastdown starts
  coastLoss: [19, 26],    // % of flow: four of eight pumps on a coasting generator (50–65% before
                          // flow moved the steam directly; see upsets.js pumpLoss)
  coastHold: [20, 40],    // physics s before flow comes back
  postpone: [45, 90],     // minutes the test is put off
  nightBusLoss: [23, 28], // a bus lost as the trigger (60–70% before; see upsets.js pumpLoss) (named apart from upsets.js's busLoss)
  nightBusHold: [10, 30],
  announce: 0.5,          // chance a shift without a test still announces one (then cancels it)
  lastTrigger: 45,        // minutes before handover: the pit ends by then, if it can
  // Red herrings: the same events at harmless moments, clear of the pit
  herrings: [1, 3],       // how many
  herringWeights: [1, 1, 1, 1], // bus, test, urgent, turbine
  herringGap: 60,         // minutes clear of the pit and its trigger
  turbineBar: [6, 10],    // a turbine trip: pressure rise (bar)...
  turbineHold: [10, 20],  // ...for this many physics s
  // The rating, for an 8-hour night (orders.js keeps the open-ended shift's).
  // There, +20 an hour in band fading over 18 h left almost every surviving
  // night at the 100 cap, so the score couldn't tell good nights apart.
  nightStartRating: 60,
  nightHoldRate: 4,       // points per game hour in band, steady all night
  nightMissRate: 25,      // points per game hour out of band (orders.js: 40). At 40, with the
                          // smaller gain, the gentle rule-breaker matched cautious on Hard
  // Refusing an order (urgent rises and tests only)
  refuse: 0,              // 1: allowed
  refuseCost: 20,         // rating points
};

/** @type {Trigger[]} */
export const TRIGGERS = ['none', 'urgent', 'test', 'postpone', 'bus', 'turbine'];
/** @type {Timing[]} */
export const TIMINGS = ['end', 'mid', 'after'];
/** @type {Herring[]} */
export const HERRINGS = ['bus', 'test', 'urgent', 'turbine'];
/** The most red herrings a night can have (their draws are made whatever the count). */
const MAX_HERRINGS = 3;

/** @param {Rng} rng @param {number[]} mwe */
const pickTarget = (rng, [lo, hi]) => lo + 10 * int(rng, (hi - lo) / 10 + 1);

/** Ramp allowance for a change from `from` to `to` MWe (as nextOrder). @param {OrderParams} p @param {number} from @param {number} to */
const rampFor = (p, from, to) => p.rampBase + Math.round(p.rampPer100 * Math.abs(to - from) / 100 / MIN) * MIN;

/** @param {Rng} rng @param {number[]} weights */
function pick(rng, weights) {
  let roll = int(rng, weights.reduce((a, b) => a + b, 0));
  let i = 0;
  while (roll >= weights[i]) roll -= weights[i++];
  return i;
}

/** A whole game minute `pct` % of the way from `a` to `b`. @param {number} a @param {number} b @param {number} pct */
const between = (a, b, pct) => a + Math.round((b - a) * pct / 100 / MIN) * MIN;

/**
 * How the night starts: in the pit (the evening shift cut to `mwe` `ago`
 * game seconds before 00:00) or not. Seed-only, on its own stream, because
 * the dispatcher's first order needs it before the plan is made.
 * @param {number} seed @param {ScriptParams} sp
 * @returns {{ pit: boolean, mwe: number, ago: number }}
 */
export function nightStart(seed, sp) {
  const rng = createRng((seed ^ 0x6c8e9cf5) >>> 0);
  const roll = int(rng, 1000);
  const mwe = pickTarget(rng, sp.startPitMWe);
  const ago = range(rng, sp.startPitAgo[0], sp.startPitAgo[1]) * MIN;
  return { pit: roll < Math.round(1000 * sp.startPit), mwe, ago };
}

/**
 * Plan a night. Orders outside the pit and its trigger are ordinary
 * load-follow orders from the dispatcher's own stream (`orderRng`), with no
 * low holds and no trap: the pit, the trigger and the red herrings are the
 * plan's.
 * On a night that starts in the pit (`start.pit`), the pit is the first order,
 * already reached.
 * @param {number} seed @param {OrderParams} p @param {ScriptParams} sp @param {Rng} orderRng
 * @param {{ pit: boolean, mwe: number }} [start]
 * @returns {Plan}
 */
export function planShift(seed, p, sp, orderRng, start = { pit: false, mwe: 0 }) {
  const rng = createRng((seed ^ 0x2f6b9c31) >>> 0);
  const H = sp.shiftHours * HOUR;
  // Every draw, whatever is drawn.
  const trigger = TRIGGERS[pick(rng, sp.weights)];
  let pitStart = range(rng, sp.pitFrom, sp.pitTo) * MIN;
  let pitTarget = pickTarget(rng, sp.pitMWe);
  let pitHold = range(rng, sp.pitHold[0], sp.pitHold[1]) * MIN;
  const testHold = range(rng, sp.testHold[0], sp.testHold[1]) * MIN;
  const testDelay = range(rng, sp.testDelay[0], sp.testDelay[1]) * MIN;
  const coast = { loss: range(rng, sp.coastLoss[0], sp.coastLoss[1]) / 100, hold: range(rng, sp.coastHold[0], sp.coastHold[1]) };
  const postpone = range(rng, sp.postpone[0], sp.postpone[1]) * MIN;
  const bus = { loss: range(rng, sp.nightBusLoss[0], sp.nightBusLoss[1]) / 100, hold: range(rng, sp.nightBusHold[0], sp.nightBusHold[1]) };
  const turbine = { bar: range(rng, sp.turbineBar[0], sp.turbineBar[1]), hold: range(rng, sp.turbineHold[0], sp.turbineHold[1]) };
  const announce = int(rng, 1000) < Math.round(1000 * sp.announce);
  const urgentTarget = pickTarget(rng, p.urgentMWe);
  const urgentHold = range(rng, p.urgentHold[0], p.urgentHold[1]) * MIN;
  const dayHours = range(rng, sp.dayHours[0], sp.dayHours[1]);
  const timing = TIMINGS[pick(rng, sp.timing)];
  const midPct = range(rng, sp.mid[0], sp.mid[1]);
  const after = range(rng, sp.after[0], sp.after[1]) * MIN;
  const herringCount = range(rng, sp.herrings[0], sp.herrings[1]);
  const startHold = range(rng, sp.startPitHold[0], sp.startPitHold[1]) * MIN;
  const herrings = [];
  for (let i = 0; i < MAX_HERRINGS; i++) {
    herrings.push({
      kind: HERRINGS[pick(rng, sp.herringWeights)], slot: int(rng, 1000), pct: range(rng, 20, 80),
      bar: range(rng, sp.turbineBar[0], sp.turbineBar[1]), turbineHold: range(rng, sp.turbineHold[0], sp.turbineHold[1]),
      busLoss: range(rng, sp.nightBusLoss[0], sp.nightBusLoss[1]) / 100, busHold: range(rng, sp.nightBusHold[0], sp.nightBusHold[1]),
      urgentTarget: pickTarget(rng, p.urgentMWe), testDelay: range(rng, sp.testDelay[0], sp.testDelay[1]) * MIN,
      coastLoss: range(rng, sp.coastLoss[0], sp.coastLoss[1]) / 100, coastHold: range(rng, sp.coastHold[0], sp.coastHold[1]),
    });
  }

  const plain = { ...p, lowChance: 0, trapBase: 0, trapPerHour: 0 };
  /** @type {Order[]} */
  const orders = [];
  /** @type {ScriptedUpset[]} */
  const upsets = [];
  /** @type {Note[]} */
  const notes = [];
  /** @type {PlanEvent[]} */
  const events = [];
  /** The next load-follow order after `prev`, ending no earlier than `end` (if given). @param {Order} prev @param {number} [end] */
  const follow = (prev, end) => {
    const o = nextOrder(plain, orderRng, prev);
    if (end !== undefined) o.end = Math.max(o.deadline + 20 * MIN, end);
    orders.push(o);
    return o;
  };
  /** An order holding `target` from `start` (no ramp) to `end`. @param {Order} prev @param {Order['kind']} kind @param {number} target @param {number} start @param {number} end */
  const hold = (prev, kind, target, start, end) => {
    /** @type {Order} */
    const o = { index: prev.index + 1, kind, target, tol: tolerance(p, start), start, deadline: start, end };
    orders.push(o);
    return o;
  };

  // Load following until the pit (none if the night starts in it).
  /** @type {Order} */
  let o;
  let deadline;
  if (start.pit) {
    pitStart = 0;
    pitTarget = start.mwe;
    deadline = 0;
    pitHold = startHold;
    o = { index: -1, kind: 'follow', target: pitTarget, tol: 0, start: 0, deadline: 0, end: 0 }; // stands before the first order
  } else {
    o = nextOrder(plain, orderRng, null);
    while (o.end < pitStart) { orders.push(o); o = nextOrder(plain, orderRng, o); }
    pitStart = Math.max(pitStart, o.deadline + 20 * MIN);
    o.end = pitStart;
    orders.push(o);
    deadline = pitStart + rampFor(p, o.target, pitTarget);
  }

  // The pit: down to the target and hold, ending by lastTrigger before
  // handover if it can (with room for whatever comes after it).
  const extra = (trigger === 'postpone' ? postpone : 0) + (timing === 'after' && trigger !== 'none' ? after : 0);
  pitHold = Math.max(30 * MIN, Math.min(pitHold, H - sp.lastTrigger * MIN - extra - deadline));
  let pitEnd = deadline + pitHold;
  /** @type {Order} */
  const pit = { index: o.index + 1, kind: 'low', target: pitTarget, tol: tolerance(p, pitStart), start: pitStart, deadline, end: pitEnd };
  orders.push(pit);
  const midAt = between(deadline, pitEnd, midPct);
  let last = pit;

  /** A test order at `target` from `start`, with its coastdown. @param {Order} prev @param {number} target @param {number} start */
  const test = (prev, target, start) => {
    const t = hold(prev, 'test', target, start, start + testHold);
    upsets.push({ kind: 'coast', at: start + testDelay, loss: coast.loss, hold: coast.hold, order: t.index });
    events.push({ kind: 'coast', at: start + testDelay, role: 'trigger' });
    return t;
  };

  if (trigger === 'urgent') {
    // The trap at the pit's end; a pit cut short; or a rise out of the recovery.
    if (timing === 'mid') { pitEnd = midAt; pit.end = pitEnd; }
    if (timing === 'after') last = follow(pit, pitEnd + after);
    const at = last.end;
    last = { index: last.index + 1, kind: 'urgent', target: urgentTarget, tol: tolerance(p, at), start: at, deadline: at + p.urgentRamp, end: at + p.urgentRamp + urgentHold };
    orders.push(last);
    events.push({ kind: 'urgent', at, role: 'trigger' });
  } else if (trigger === 'test' || trigger === 'postpone') {
    // When the test is first announced for, and when it really comes.
    const due = timing === 'mid' ? midAt : pitEnd;
    notes.push({ at: pitStart, what: 'scheduled', test: due });
    if (timing === 'mid') {
      pit.end = due;
      if (trigger === 'postpone') {
        notes.push({ at: due, what: 'postponed', test: due + postpone });
        last = hold(pit, 'hold', pitTarget, due, due + postpone);
        last = test(last, pitTarget, last.end);
      } else last = test(pit, pitTarget, due);
      // The pit resumes after the test, if it had longer to run.
      if (last.end < pitEnd) last = hold(last, 'hold', pitTarget, last.end, pitEnd);
      pitEnd = last.end;
    } else if (timing === 'after') {
      // After the pit: the test comes at whatever power the next order sets.
      if (trigger === 'postpone') {
        notes.push({ at: due, what: 'postponed', test: due + postpone });
        last = follow(pit, due + postpone);
      } else {
        notes.push({ at: due, what: 'postponed', test: due + after });
        last = follow(pit, due + after);
      }
      last = test(last, last.target, last.end);
    } else {
      if (trigger === 'postpone') {
        pitEnd = due + postpone;
        notes.push({ at: due, what: 'postponed', test: pitEnd });
        last = hold(pit, 'hold', pitTarget, due, pitEnd);
      }
      last = test(last, pitTarget, pitEnd);
    }
  } else {
    if (announce) {
      notes.push({ at: pitStart, what: 'scheduled', test: pitEnd });
      notes.push({ at: pitEnd, what: 'cancelled', test: pitEnd });
    }
    if (trigger === 'bus' || trigger === 'turbine') {
      let at = timing === 'mid' ? midAt : pitEnd;
      if (timing === 'after') { last = follow(pit, pitEnd + after); at = pitEnd + after / 2 - (after / 2) % MIN; }
      if (trigger === 'bus') upsets.push({ kind: 'bus', at, loss: bus.loss, hold: bus.hold, order: -1 });
      else upsets.push({ kind: 'turbine', at, loss: 0, hold: turbine.hold, order: -1, bar: turbine.bar });
      events.push({ kind: trigger, at, role: 'trigger' });
    }
  }
  if (trigger === 'none') events.push({ kind: 'none', at: pitEnd, role: 'trigger' });
  // Load following to handover.
  const dangerEnd = Math.max(last.end, ...upsets.map((u) => u.at)) + sp.herringGap * MIN;
  o = last;
  while (o.end < H) o = follow(o);

  // Red herrings, in load following well clear of the pit and its trigger. A
  // bus loss or a turbine trip goes at a clear moment; an urgent rise or a
  // test needs a whole clear order (else it becomes a turbine trip). Herrings
  // keep herringGap from one another too: stacked, their effects add (two
  // turbine trips, twice the pressure), and the night shows fewer events.
  const gap = sp.herringGap * MIN;
  /** Spans taken by herrings placed so far, widened by the gap: [from, to] game s. @type {number[][]} */
  const taken = [];
  const free = (/** @type {number} */ a, /** @type {number} */ b) => taken.every(([from, to]) => b <= from || a >= to);
  const clearAt = (/** @type {number} */ t) => t >= HOUR && t <= H - 30 * MIN && (t <= pitStart - gap || t >= dangerEnd);
  const wholeClear = (/** @type {Order} */ x) => x.kind === 'follow' && x.end <= H && x.end - x.deadline >= 30 * MIN
    && clearAt(Math.max(HOUR, x.start)) && clearAt(x.end) && free(x.start, x.end);
  /** @type {number[]} */
  const used = [];
  for (const h of herrings.slice(0, herringCount)) {
    let kind = h.kind;
    const whole = orders.filter((x) => wholeClear(x) && !used.includes(x.index));
    if ((kind === 'urgent' || kind === 'test') && !whole.length) kind = 'turbine';
    if (kind === 'bus' || kind === 'turbine') {
      // Clear minutes in load-follow holds, on a 10-minute grid.
      /** @type {number[]} */
      const times = [];
      for (const x of orders) {
        if (x.kind !== 'follow' || used.includes(x.index)) continue;
        for (let t = x.deadline + 10 * MIN; t < x.end; t += 10 * MIN) if (clearAt(t) && free(t, t)) times.push(t);
      }
      if (!times.length) continue; // no room left: one herring fewer, rather than two at once
      const at = times[h.slot % times.length];
      taken.push([at - gap, at + gap]);
      if (kind === 'bus') upsets.push({ kind: 'bus', at, loss: h.busLoss, hold: h.busHold, order: -1 });
      else upsets.push({ kind: 'turbine', at, loss: 0, hold: h.turbineHold, order: -1, bar: h.bar });
      events.push({ kind, at, role: 'herring' });
      continue;
    }
    const x = whole[h.slot % whole.length];
    used.push(x.index);
    taken.push([x.start - gap, x.end + gap]);
    const i = orders.indexOf(x), next = orders[i + 1];
    const from = i > 0 ? orders[i - 1].target : p.startMWe;
    if (kind === 'urgent') {
      x.kind = 'urgent';
      x.target = h.urgentTarget;
      x.deadline = x.start + p.urgentRamp; // earlier than the follow order's: its hold only grows
    } else {
      // A turbine test at the power the unit is already at, announced an order ahead.
      x.kind = 'test';
      x.target = from;
      x.deadline = x.start;
      notes.push({ at: i > 0 ? orders[i - 1].start : 0, what: 'scheduled', test: x.start });
      upsets.push({ kind: 'coast', at: x.start + Math.min(h.testDelay, x.end - x.start - 5 * MIN), loss: h.coastLoss, hold: h.coastHold, order: x.index });
    }
    // The next order's ramp starts from the new target: give it the time, out of
    // its own hold (never moving anything later, so the pit stays where it is).
    if (next) next.deadline = Math.min(next.end - 20 * MIN, Math.max(next.deadline, x.end + rampFor(p, x.target, next.target)));
    events.push({ kind: kind === 'test' ? 'coast' : kind, at: kind === 'test' ? x.start + Math.min(h.testDelay, x.end - x.start - 5 * MIN) : x.start, role: 'herring' });
  }
  // Nothing past handover.
  while (orders.length > 1 && orders[orders.length - 2].end >= H) orders.pop();
  return {
    trigger, timing, orders, upsets: upsets.filter((u) => u.at < H), notes: notes.filter((n) => n.at < H),
    events: events.filter((e) => e.at < H).sort((a, b) => a.at - b.at), pitStart, pitEnd, dayHours,
  };
}

/**
 * Iodine and xenon after the day shift: equilibrium at full power, then
 * `hours` at `power`, then (if the evening shift cut power) `cutMinutes` at
 * `cutPower`. Whole minutes of xenonStep, so it's exact.
 * @param {import('./sim.js').Params} rp @param {number} hours @param {number} power
 * @param {number} [cutPower] @param {number} [cutMinutes]
 */
export function dayHistory(rp, hours, power, cutPower = 0, cutMinutes = 0) {
  let { I, X } = xenonEquilibrium(rp, 1);
  for (let m = 0; m < hours * 60; m++) ({ I, X } = xenonStep(rp, I, X, power, MIN));
  for (let m = 0; m < cutMinutes; m++) ({ I, X } = xenonStep(rp, I, X, cutPower, MIN));
  return { I, X };
}
