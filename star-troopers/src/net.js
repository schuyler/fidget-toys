// @ts-check
// Star Troopers online: its protocol version, the host's deal, and orders
// packed for the wire and checked on arrival. The exchange itself is the
// shared simultaneous-orders lockstep in multiplayer/turns.js; the session
// (lobby, hello/start, rematches) is multiplayer/session.js.

import { checkOrder, idle } from './sim.js';
import { sanitize } from './settings.js';

/** Bump when anything that affects the game or the messages changes. */
export const PROTOCOL = 7;

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Order} Order */
/** @typedef {import('./settings.js').Settings} Settings */
/** The host's map seed, dice seed, settings and mirrored-maps flag (both devices play with the host's). @typedef {{ seed: number, dice: number, settings: Settings, mirrored: boolean }} Deal */
/** Orders on the wire: trooper id → order, for one side's living troopers that have any. @typedef {Record<string, Order>} Packed */

/**
 * A deal from the host, checked: anything malformed or out of range means
 * the other device isn't speaking this protocol.
 * @param {any} raw @returns {Deal | null}
 */
export function checkDeal(raw) {
  const uint32 = (/** @type {any} */ x) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff;
  if (!raw || typeof raw !== 'object' || !uint32(raw.seed) || !uint32(raw.dice)) return null;
  if (typeof raw.mirrored !== 'boolean' || !raw.settings || typeof raw.settings !== 'object') return null;
  const settings = sanitize(raw.settings);
  for (const k of /** @type {(keyof Settings)[]} */ (Object.keys(settings))) {
    if (raw.settings[k] !== settings[k]) return null;
  }
  return { seed: raw.seed, dice: raw.dice, settings, mirrored: raw.mirrored };
}

/**
 * One side's orders, as plot.ordersFor gives them (indexed by trooper id),
 * packed: only that side's troopers with orders, and only the fields the
 * turn reads.
 * @param {Game} game @param {number} side @param {(Order|null|undefined)[]} orders
 * @returns {Packed}
 */
export function packOrders(game, side, orders) {
  /** @type {Packed} */
  const out = {};
  for (const t of game.troopers) {
    const o = orders[t.id];
    if (t.side !== side || t.down || !o) continue;
    // The height is always sent, so the order means the same on both devices.
    out[t.id] = { path: o.path.slice(), target: o.target, fire: o.fire, dodge: o.dodge, overwatch: o.overwatch, launch: o.launch ?? 0, launchAt: o.launchAt ?? -1,
      air: o.air ?? t.air };
    if ((o.swarmLead ?? -1) >= 0) out[t.id].swarmLead = o.swarmLead;
  }
  return out;
}

const isInt = (/** @type {any} */ x) => Number.isInteger(x);

/**
 * The other side's packed orders, unpacked and checked against the game as it
 * stands. Returns orders indexed by trooper id (null for troopers with none),
 * or null if anything is malformed or illegal: both devices run the same game,
 * so an illegal order means they've diverged or the sender is misbehaving.
 * @param {Game} game @param {number} side @param {any} raw
 * @returns {(Order|null)[] | null}
 */
export function unpackOrders(game, side, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  /** @type {(Order|null)[]} */
  const out = game.troopers.map(() => null);
  for (const [key, o] of Object.entries(raw)) {
    const id = Number(key);
    const t = game.troopers[id];
    if (!isInt(id) || !t || t.side !== side || t.down || !o || typeof o !== 'object') return null;
    if (!Array.isArray(o.path) || !o.path.every((/** @type {any} */ c) => isInt(c) && c >= 0 && c < game.grid.N)) return null;
    if (![o.target, o.fire, o.dodge, o.overwatch, o.launch, o.launchAt].every(isInt) || typeof o.air !== 'boolean') return null;
    /** @type {Order} */
    const order = { ...idle(), path: o.path.slice(), target: o.target, fire: o.fire, dodge: o.dodge, overwatch: o.overwatch, launch: o.launch, launchAt: o.launchAt, air: o.air };
    if (o.swarmLead !== undefined) {
      if (!isInt(o.swarmLead)) return null;
      order.swarmLead = o.swarmLead;
    }
    if (checkOrder(game, t, order)) return null;
    out[id] = order;
  }
  return out;
}
