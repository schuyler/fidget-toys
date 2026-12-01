// @ts-check
// Names and ranks for the troopers, from the StarForce setting (see
// STARFORCE-SETTING.md). Presentation only: nothing in the sim reads this.
// A trooper's name comes from its faction, its side and its place in the
// squad, so both devices work out the same one and nothing extra goes over
// the wire.
//
// Terran surnames are ordinary and a little varied, as the sources' names
// are. The Orrin names and ranks are invented: the sources give the
// L'Chal-Dah neither. The Vell have no leaders and no individual identity
// (StarSoldier 16.22), so they get a serial and no rank.

/** @typedef {'terrans' | 'orrin' | 'vell'} FactionKey */

const TERRAN_SURNAMES = ['Okafor', 'Reyes', 'Lindqvist', 'Tanaka', 'Brandt', 'Mbeki', 'Castellanos', 'Hale', 'Nakamura', 'Dubois'];
const ORRIN_NAMES = ['Tev-Ar', 'Mol-Dae', 'Ishi-Ren', 'Kael-Vo', 'Sarn-Tui', 'Dov-Ash', 'Ren-Alu', 'Oth-Mir', 'Vess-Ka', 'Jun-Dol'];
/** Digit, letter, digit. Eighteen, so each side of a Vell mirror match gets nine (the standard squad) with no repeats. */
const VELL_SERIALS = [
  '3A7', '9K2', '4C1', '7M5', '2R8', '6T3', '1D9', '8H4', '5V6',
  '3B2', '9L7', '4F1', '7N6', '2S4', '6W8', '1G3', '8P5', '5X9',
];

/**
 * Ranks for a leader and for everyone else; the Vell have none. A faction
 * with two ranks in a slot uses both, by the trooper's place in its squad.
 */
export const RANKS = /** @type {const} */ ({
  terrans: { leader: ['Sgt.', 'Lt.'], other: ['Pvt.', 'Spc.'] },
  orrin: { leader: ['Provost'], other: ['Guardian'] },
  vell: null,
});

/**
 * The name to show for a trooper: "Sgt. Okafor", "Guardian Mol-Dae",
 * "Vell 3A7". `index` is the trooper's place in its squad, from 0. In a
 * mirror match the second side starts halfway down the list, so the two
 * squads share as few names as the list allows; the Vell never share one.
 * @param {FactionKey} faction
 * @param {number} side 0 or 1
 * @param {number} index
 * @param {boolean} leader
 * @returns {string}
 */
export function trooperName(faction, side, index, leader) {
  if (faction === 'vell') return `Vell ${VELL_SERIALS[side * 9 + index % 9]}`;
  const list = faction === 'terrans' ? TERRAN_SURNAMES : ORRIN_NAMES;
  const name = list[(index + side * (list.length >> 1)) % list.length];
  const ranks = RANKS[faction];
  const slot = leader ? ranks.leader : ranks.other;
  return `${slot[(index + side) % slot.length]} ${name}`;
}
