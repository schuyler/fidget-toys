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
import { createShift, updateShift, snapshotShift, applyPlan, refuseOrder, dueScripted, ORDER_DEFAULTS } from './orders.js';
import { planShift, dayHistory, nightStart, SCRIPT_DEFAULTS } from './script.js';
import { createUpsets, dueUpsets, snapshotUpsets, UPSET_DEFAULTS } from './upsets.js';

/** Physics seconds per tick (30 a second, as Wooden Ships). */
export const TICK = 1 / 30;

/**
 * @typedef {import('./sim.js').State} Reactor
 * @typedef {import('./sim.js').SimEvent} SimEvent
 * @typedef {import('./orders.js').Shift} Shift
 * @typedef {import('./orders.js').ShiftEvent} ShiftEvent
 * @typedef {import('./upsets.js').Upsets} Upsets
 * @typedef {{ minRods: number, maxP: number }} Book  the lowest rod margin and highest pressure set while running
 *   (the pressure the operator asked for: a turbine trip pushing it higher isn't their doing)
 * @typedef {{ reactor: Reactor, shift: Shift, upsets: Upsets, ticks: number, dayHours: number, startPit: { mwe: number, since: number } | null,
 *   plan: import('./script.js').PlanEvent[], book: Book }} Game
 *   startPit: on a night that starts in the pit, the power the evening shift cut to and when (game s, the evening before)
 *   dayHours: on the night plan, how long the unit has held half power before the shift (0 otherwise);
 *   plan: what the night plan put where (empty otherwise), for the headless tool
 * @typedef {{ rodsTarget?: number, pTarget?: number, scram?: boolean, refuse?: boolean }} Input  refuse: turn down the order in force (night plan only)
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
  /** @type {Record<string, any>} */
  const script = {};
  for (const [k, v] of Object.entries(params)) {
    if (k in DEFAULTS) sim[k] = v;
    else if (k in ORDER_DEFAULTS) orders[k] = v;
    else if (k in UPSET_DEFAULTS) upsets[k] = v;
    else if (k in SCRIPT_DEFAULTS) script[k] = v;
    else throw new Error(`unknown parameter ${k}`);
  }
  const sp = { ...SCRIPT_DEFAULTS, ...script };
  const rp = { ...DEFAULTS, ...sim };
  // The night plan starts from the day shift's half power, or from the pit
  // the evening shift cut to.
  const ns = sp.script ? nightStart(seed, sp) : { pit: false, mwe: 0, ago: 0 };
  if (sp.script && !('startMWe' in orders)) orders.startMWe = ns.pit ? ns.mwe : 10 * Math.round(sp.startPower * 99);
  // ...and keeps its own rating (unless a parameter says otherwise).
  if (sp.script) {
    if (!('startRating' in orders)) orders.startRating = sp.nightStartRating;
    if (!('holdRate' in orders)) orders.holdRate = sp.nightHoldRate;
    if (!('holdFade' in orders)) orders.holdFade = 0;
    if (!('missRate' in orders)) orders.missRate = sp.nightMissRate;
  }
  const shift = createShift(seed, orders);
  let start = {};
  let dayHours = 0;
  /** @type {{ mwe: number, since: number } | null} */
  let startPit = null;
  /** @type {import('./script.js').PlanEvent[]} */
  let planEvents = [];
  if (sp.script) {
    const plan = planShift(seed, shift.params, sp, shift.orderRng, ns);
    applyPlan(shift, plan, sp);
    const cut = ns.pit ? ns.mwe / (rp.nominalMW * rp.efficiency) : 0;
    const startFor = (/** @type {number} */ ago) => ({
      power: ns.pit ? cut : sp.startPower, rodStep: 0.25, balance: ns.pit ? /** @type {const} */ ('pressure') : /** @type {const} */ ('power'),
      ...dayHistory(rp, plan.dayHours, sp.startPower, cut, ago / 60),
    });
    start = startFor(ns.pit ? ns.ago : 0);
    // A night never starts below the rule: if the pit has already pulled the
    // rods under it, the cut came later (less xenon), 15 minutes at a time.
    while (ns.pit && ns.ago > 0 && margin(createReactor(sim, start)) < sp.startMinRods) {
      ns.ago = Math.max(0, ns.ago - 15 * 60);
      start = startFor(ns.ago);
    }
    if (ns.pit) startPit = { mwe: ns.mwe, since: 24 * 3600 - ns.ago };
    dayHours = plan.dayHours;
    planEvents = plan.events;
  }
  const reactor = createReactor(sim, start);
  return {
    reactor, shift, upsets: createUpsets(seed, upsets), ticks: 0, dayHours, startPit, plan: planEvents,
    book: { minRods: margin(reactor), maxP: reactor.pTarget },
  };
}

/** Whether the shift is still going (not sacked, scrammed to shutdown, or melted). @param {Game} g */
export const isOver = (g) => g.shift.status === 'sacked' || g.shift.status === 'done' || g.reactor.status === 'shutdown' || g.reactor.status === 'meltdown';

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
  for (const u of dueScripted(g.shift, s.clock)) sim.push(...startUpset(s, u));
  /** @type {ShiftEvent[]} */
  const refused = input.refuse ? refuseOrder(g.shift) : [];
  setControls(s, input);
  if (input.scram) scram(s);
  sim.push(...advance(s, TICK));
  if (s.status === 'running') {
    g.book.minRods = Math.min(g.book.minRods, margin(s));
    g.book.maxP = Math.max(g.book.maxP, s.pTarget);
  }
  const shift = [...refused, ...updateShift(g.shift, s)];
  g.ticks++;
  return { sim, shift };
}

/** A copy of the game, for replay and what-ifs. @param {Game} g @returns {Game} */
export function snapshotGame(g) {
  return { reactor: snapshot(g.reactor), shift: snapshotShift(g.shift), upsets: snapshotUpsets(g.upsets), ticks: g.ticks, dayHours: g.dayHours, startPit: g.startPit, plan: g.plan, book: { ...g.book } };
}

/**
 * Whether the operator has kept to the operating rules all shift: never
 * fewer than the minimum rods in (`minRods`, 15) and never above the relief
 * pressure (`reliefP`, 78 bar).
 * @param {Game} g
 */
export const byTheBook = (g) => g.book.minRods >= g.shift.params.minRods && g.book.maxP <= g.reactor.params.reliefP;

/**
 * How far ahead `wouldMelt` looks, in physics seconds (slow motion doesn't
 * shorten it). Short on purpose: it's a game hour of xenon, and over two
 * (60 s) a night's xenon burning off ran almost any frozen reactor away, so
 * the headless quitter, scramming at the first warning, was "decorated" 75
 * times in 100. At 30 s it's 0; at 20 s the open-ended greedy bot's 15
 * heroic scrams go too (DESIGN.md, "Losing and ending").
 */
export const SAVE_HORIZON = 30;

/**
 * Whether the reactor would melt down within `horizon` physics seconds if
 * nobody touched anything: no scram, the rods stopped where they are (not
 * carried on to where they were going: a withdrawal the operator was making
 * would otherwise count as the danger), pressure held, the seed's upsets
 * still arriving. Runs on a copy.
 * @param {Game} g @param {number} [horizon]
 */
export function wouldMelt(g, horizon = SAVE_HORIZON) {
  const c = snapshotGame(g), s = c.reactor;
  s.rodsTarget = s.rods;
  s.pTarget = s.P;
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
 * @param {Game} g @param {number} [horizon] physics s to look ahead
 * @returns {'heroic' | 'sacked' | 'sabotage'}
 */
export function scramVerdict(g, horizon = SAVE_HORIZON) {
  const melting = wouldMelt(g, horizon);
  if (melting && byTheBook(g)) return 'heroic';
  return melting || warning(g) ? 'sacked' : 'sabotage';
}

/**
 * What a response would do, tried on a copy of the game: hands off for
 * `delay` physics seconds (the rods stopped where they are, pressure held),
 * then 'none' (still nothing), 'insert' (drive every rod in, one after
 * another, at the normal speed) or 'scram' (AZ-5). Plays on for `horizon`
 * physics seconds from now (upsets still arriving) and says whether the
 * reactor melted down. `out`, if given, gets how many physics seconds after
 * now it melted (`at`) and why (`cause`).
 * @param {Game} g @param {'none'|'insert'|'scram'} how @param {number} delay @param {number} horizon
 * @param {{ at?: number, cause?: string | null }} [out]
 */
export function tryResponse(g, how, delay, horizon, out) {
  const c = snapshotGame(g), s = c.reactor, xs = s.params.xenonScale;
  if (s.status === 'running') { s.rodsTarget = s.rods; s.pTarget = s.P; }
  const act = s.clock + delay * xs, until = s.clock + horizon * xs;
  let acted = false;
  while (s.clock < until && !isOver(c)) {
    /** @type {Input} */
    let input = {};
    if (!acted && s.clock >= act) {
      acted = true;
      if (how === 'insert') input = { rodsTarget: s.params.rodCount };
      else if (how === 'scram') input = { scram: true };
    }
    tick(c, input);
  }
  if (out && s.status === 'meltdown') { out.at = (s.clock - g.reactor.clock) / xs; out.cause = s.cause; }
  return s.status === 'meltdown';
}
