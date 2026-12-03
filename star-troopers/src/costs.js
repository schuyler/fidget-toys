// @ts-check
// Squad points: what a trooper would cost if a squad were bought from a
// budget, instead of fixed per faction by FORCES (settings.js). A proposal
// for now: nothing in the game reads it, only tools/roster.js. The prices
// are measured in DESIGN.md, Measurements 22, and explained in RULES.md
// (Squad points).
//
// The scale is the Terran regular = 10, because the Terran is the
// faction the others were measured against. A price is that role's worth
// in regular troopers of its own faction, times its faction's regular.

import { FACTIONS } from './sim.js';

/** @typedef {import('./sim.js').FactionKey} FactionKey */
/** @typedef {'regular' | 'android' | 'heavy'} Role */
/** @typedef {{ regular: number, android: number, heavy: number }} Roster  How many of each; regulars include the leaders. */

/**
 * Squad points per trooper, by faction and role. The Terran and Vell prices
 * come from roster round-robins (`tools/roster.js`): every roster a budget
 * buys, at equal cost, against every other, searching the prices until none
 * dominates (DESIGN.md, Measurements 22).
 *
 * - Regular: the measured even-matchup ratios (FORCES): one Orrin is about
 *   1.43 Terrans and one Vell about 1.25.
 * - Terran android 9, heavy 21: the heavy's price is the first one's. A
 *   squad past three heavies falls off (four of six lose), so heavies want
 *   a cap. The ruler (`heavy.js`) gave 0.87 and 2.6 for these, and is not
 *   to be trusted: a trooper's worth depends on the squad around it.
 * - Vell android 10: the break-even against an all-regular squad (at 11 the
 *   regulars win, at 12 by a lot). It can't swarm. The Vell have no heavy.
 * - Orrin android and heavy: from the ruler only, never round-robined, and
 *   not offered (see OFFERED).
 *
 * @type {Record<FactionKey, Partial<Record<Role, number>>>}
 */
export const UNIT_COST = {
  terrans: { regular: 10, android: 9, heavy: 21 },
  orrin: { regular: 14, android: 13, heavy: 24 },
  vell: { regular: 12, android: 10 },
};

/**
 * The roles a player may buy. The Orrin already carry both trades (a deep
 * pool, and little Recovery to lose), so they field regulars only, by
 * design; their other prices are kept for measuring.
 * @type {Record<FactionKey, Role[]>}
 */
export const OFFERED = {
  terrans: ['regular', 'android', 'heavy'],
  orrin: ['regular'],
  vell: ['regular', 'android'],
};

/** How many of a squad of this size are leaders: the sim's rule (`createGame`). */
export function leaderCount(/** @type {FactionKey} */ faction, /** @type {number} */ size) {
  const rate = FACTIONS[faction].leaders;
  return rate > 0 ? Math.max(1, Math.round(size * rate)) : 0;
}

export function rosterSize(/** @type {Roster} */ r) {
  return r.regular + r.android + r.heavy;
}

/** Squad points, or NaN if the roster has a role the faction has no price for. */
export function rosterCost(/** @type {FactionKey} */ faction, /** @type {Roster} */ r, /** @type {typeof UNIT_COST} */ prices = UNIT_COST) {
  const p = prices[faction];
  let sum = 0;
  for (const role of /** @type {Role[]} */ (['regular', 'android', 'heavy'])) {
    if (!r[role]) continue;
    const c = p[role];
    if (c === undefined) return NaN;
    sum += c * r[role];
  }
  return sum;
}

/** A short name for a roster: `6R`, `4R+1H+1A`. */
export function rosterLabel(/** @type {Roster} */ r) {
  return `${r.regular}R${r.heavy ? `+${r.heavy}H` : ''}${r.android ? `+${r.android}A` : ''}`;
}

/**
 * Can the sim field this roster? Leaders are picked first, and androids and
 * heavies only come from the rest, so there must be at least as many
 * regulars as leaders.
 */
export function validRoster(/** @type {FactionKey} */ faction, /** @type {Roster} */ r) {
  const n = rosterSize(r);
  return n >= 2 && r.regular >= leaderCount(faction, n);
}

/**
 * Every roster a budget can buy that leaves at most `slack` points unspent,
 * so no roster is handicapped by a big remainder. Leaders are regulars, and
 * their command is not priced.
 * @param {FactionKey} faction @param {number} budget
 * @param {{ slack?: number, all?: boolean, prices?: typeof UNIT_COST }} [opts]
 *   all: include the roles the faction isn't offered
 * @returns {Roster[]}
 */
export function rosters(faction, budget, { slack = 5, all = false, prices = UNIT_COST } = {}) {
  const roles = all ? /** @type {Role[]} */ (['regular', 'android', 'heavy']) : OFFERED[faction];
  const p = prices[faction];
  const cost = (/** @type {Role} */ role) => (roles.includes(role) ? p[role] : undefined);
  const cr = cost('regular') ?? NaN, ca = cost('android'), ch = cost('heavy');
  /** @type {Roster[]} */
  const out = [];
  for (let h = 0; ch !== undefined ? h * ch <= budget : h === 0; h++) {
    for (let a = 0; ca !== undefined ? h * (ch ?? 0) + a * ca <= budget : a === 0; a++) {
      const rest = budget - h * (ch ?? 0) - a * (ca ?? 0);
      const r = Math.floor(rest / cr);
      // Only the most regulars that fit: fewer would leave a bigger remainder.
      const roster = { regular: r, android: a, heavy: h };
      const spent = rosterCost(faction, roster, prices);
      if (spent >= budget - slack && spent <= budget && validRoster(faction, roster)) out.push(roster);
    }
  }
  return out;
}
