// @ts-check
// Plant upsets: main circulation pumps tripping. Pure, seed-only, like the
// inspector: the schedule never depends on what the operator does, so the
// same seed gives every player the same upsets (and two co-op devices agree).
//
// Each kind has its own RNG stream, so tuning one doesn't move the other.
// Start times are whole game minutes; losses are drawn as whole percent and
// divided by 100, and holds as whole physics seconds, so nothing here is a
// float until it reaches the reactor.

import { createRng, range } from './rng.js';

/**
 * @typedef {typeof UPSET_DEFAULTS} UpsetParams
 * @typedef {import('./rng.js').Rng} Rng
 * @typedef {'pump'|'bus'} UpsetKind
 *
 * @typedef {Object} Upset
 * @property {UpsetKind} kind  'pump': one pump trips. 'bus': an electrical bus is lost with several pumps on it
 * @property {number} at       game s: when it starts
 * @property {number} loss     share of flow lost, 0..1
 * @property {number} hold     physics s the flow stays down before the pumps come back
 *
 * @typedef {{ params: UpsetParams, rngs: Record<UpsetKind, Rng>, next: Record<UpsetKind, Upset> }} Upsets
 */

const MIN = 60;

export const UPSET_DEFAULTS = {
  // One pump trips: a surge you catch with rods. Gaps in game minutes, uniform.
  pumpGap: [1, 8 * 60],   // one every ~4 game hours
  // One of six running pumps is ~17% of flow; with the standby already
  // spinning up it's less (10–15%). Losses here are game numbers, smaller
  // than the flow really lost: since flow moves the steam directly
  // (sim.js alphaPerFlow), these make the steam 10–15% made before, at ~30% power.
  pumpLoss: [4, 5],       // % of flow
  pumpHold: [5, 15],      // physics s until the standby pump is on line (10–30 game min)
  // A bus is lost with several pumps on it: a steam surge that a slow hand at
  // low power lets run into the period trip.
  busGap: [1, 48 * 60],   // one every ~24 game hours
  busLoss: [23, 28],      // was 60–70% (see pumpLoss)
  busHold: [10, 30],
};

/** @type {UpsetKind[]} */
export const KINDS = ['pump', 'bus'];

/** Seeds for each kind's stream: separate from the orders and the inspector. */
const SALT = { pump: 0x27d4eb2f, bus: 0x165667b1 };

/**
 * The upset of `kind` after one at `from` game seconds (0 for the first).
 * @param {UpsetParams} p @param {Rng} rng @param {UpsetKind} kind @param {number} from
 * @returns {Upset}
 */
export function nextUpset(p, rng, kind, from) {
  const gap = p[`${kind}Gap`], loss = p[`${kind}Loss`], hold = p[`${kind}Hold`];
  const at = from + range(rng, gap[0], gap[1]) * MIN;
  return { kind, at, loss: range(rng, loss[0], loss[1]) / 100, hold: range(rng, hold[0], hold[1]) };
}

/** @param {number} seed @param {Partial<UpsetParams>} [params] @returns {Upsets} */
export function createUpsets(seed, params = {}) {
  const p = { ...UPSET_DEFAULTS, ...params };
  const rngs = { pump: createRng((seed ^ SALT.pump) >>> 0), bus: createRng((seed ^ SALT.bus) >>> 0) };
  return { params: p, rngs, next: { pump: nextUpset(p, rngs.pump, 'pump', 0), bus: nextUpset(p, rngs.bus, 'bus', 0) } };
}

/**
 * The upsets due by `clock` game seconds, in start order, and the schedule
 * moved past them.
 * @param {Upsets} u @param {number} clock @returns {Upset[]}
 */
export function dueUpsets(u, clock) {
  /** @type {Upset[]} */
  const out = [];
  for (const kind of KINDS) {
    while (u.next[kind].at <= clock) {
      out.push(u.next[kind]);
      u.next[kind] = nextUpset(u.params, u.rngs[kind], kind, u.next[kind].at);
    }
  }
  return out.sort((a, b) => a.at - b.at || (a.kind < b.kind ? -1 : 1));
}

/**
 * Every upset a seed gives up to `until` game seconds, without a reactor.
 * @param {number} seed @param {number} until @param {Partial<UpsetParams>} [params]
 */
export function upsetSchedule(seed, until, params = {}) {
  return dueUpsets(createUpsets(seed, params), until);
}

/** A copy, for replay. @param {Upsets} u @returns {Upsets} */
export function snapshotUpsets(u) {
  return {
    params: u.params, rngs: { pump: { ...u.rngs.pump }, bus: { ...u.rngs.bus } },
    next: { pump: { ...u.next.pump }, bus: { ...u.next.bus } },
  };
}
