// @ts-check
// Coreward Bound online: its protocol version, the host's deal, and incoming
// actions checked for shape before the simulation sees them. The exchange
// is the shared alternating-turn lockstep in multiplayer/turns.js; the
// session (lobby, hello/start, rematches) is multiplayer/session.js.

import { GALAXIES } from './sim.js';
import { CLOCK_CHOICES } from '../../multiplayer/turns.js';

/** Bump when anything that affects the game or the messages changes. */
export const PROTOCOL = 1;

/** @typedef {import('./sim.js').Action} Action */
/** @typedef {{ seed: number, galaxy: string, clock: string }} Deal */

/**
 * A deal from the host, checked: anything malformed means the other device
 * isn't speaking this protocol.
 * @param {any} raw @returns {Deal | null}
 */
export function checkDeal(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { seed, galaxy, clock } = raw;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return null;
  if (typeof galaxy !== 'string' || !(galaxy in GALAXIES)) return null;
  if (typeof clock !== 'string' || !CLOCK_CHOICES.includes(clock)) return null;
  return { seed, galaxy, clock };
}

const isInt = (/** @type {any} */ x) => Number.isInteger(x);

/**
 * An action from the other device, rebuilt with only the fields its kind
 * uses, or null if it's malformed. Whether it's legal is the simulation's
 * call (act() refuses illegal ones), and a refusal of a move the other
 * device made means the two games have diverged.
 * @param {any} a @returns {Action | null}
 */
export function checkAction(a) {
  if (!a || typeof a !== 'object') return null;
  switch (a.kind) {
    case 'jump': return isInt(a.from) && isInt(a.to) && isInt(a.n) ? { kind: 'jump', from: a.from, to: a.to, n: a.n } : null;
    case 'found': case 'grow': case 'build': return isInt(a.cell) ? { kind: a.kind, cell: a.cell } : null;
    case 'research': return isInt(a.cell) && isInt(a.pick) ? { kind: 'research', cell: a.cell, pick: a.pick } : null;
    case 'end': return { kind: 'end' };
  }
  return null;
}
