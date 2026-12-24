// @ts-check
// What one civ's player is shown of the hunt. Both devices hold the whole
// game; the interface draws and narrates only what this civ knows, which is
// what the CPU playing it would know too: loose relics and neutral systems
// once found (sim.js `seen` bits), and everything that's public: relics
// held in settlements, carriers, stacks and settlements. Pure, no DOM.

import { seenBy, relicsHeld, neutralAt } from './sim.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').GameEvent} GameEvent */
/** @typedef {import('./sim.js').Neutral} Neutral */

/**
 * The relics and neutrals civ c can see.
 * @param {Game} game @param {number} c
 * @returns {{loose: Map<number, number>, held: Map<number, number>, neutrals: Neutral[]}}
 *   loose: found relics lying in a hex, count by cell; held: relics in
 *   settlements (either civ's), count by cell; neutrals: the ones c has found
 */
export function visible(game, c) {
  /** @type {Map<number, number>} */ const loose = new Map(), held = new Map();
  for (const r of game.relics) {
    if (r.held) held.set(r.cell, (held.get(r.cell) ?? 0) + 1);
    else if (r.cell >= 0 && seenBy(r, c)) loose.set(r.cell, (loose.get(r.cell) ?? 0) + 1);
  }
  return { loose, held, neutrals: game.neutrals.filter((n) => seenBy(n, c)) };
}

/** Everything there is to see, found or not, as visible() gives it: for the replay, once the game is over. @param {Game} game @returns {ReturnType<typeof visible>} */
export function everything(game) {
  /** @type {Map<number, number>} */ const loose = new Map();
  for (const r of game.relics) if (!r.held && r.cell >= 0) loose.set(r.cell, (loose.get(r.cell) ?? 0) + 1);
  return { loose, held: visible(game, 0).held, neutrals: game.neutrals };
}

/** The cells of the neutrals civ c has found. @param {Game} game @param {number} c */
export function foundNeutrals(game, c) {
  return new Set(game.neutrals.filter((n) => seenBy(n, c)).map((n) => n.cell));
}

/**
 * Did civ c know of the neutral on this cell, before an action (`before`,
 * from foundNeutrals) or after it? A neutral taken during the action is gone
 * afterwards, so both are needed.
 * @param {Game} game @param {number} c @param {number} cell @param {Set<number>} before
 */
export function knewNeutral(game, c, cell, before) {
  if (before.has(cell)) return true;
  const n = neutralAt(game, cell);
  return !!n && seenBy(n, c);
}

/**
 * Is this event shown (animated and narrated) to civ c? Called after the
 * action that made it, with the neutrals c had found before it.
 * @param {Game} game @param {number} c @param {GameEvent} e @param {Set<number>} before
 */
export function shown(game, c, e, before) {
  switch (e.type) {
    case 'find': case 'reveal': return e.civ === c;
    case 'raid': return knewNeutral(game, c, e.cell, before);
    case 'drop': case 'return': return visible(game, c).loose.has(e.cell);
    default: return true;
  }
}

/** Relics held by each civ. @param {Game} game @returns {[number, number]} */
export const heldCounts = (game) => [relicsHeld(game, 0), relicsHeld(game, 1)];

/**
 * Fourth relics reached and taken back between two heldCounts.
 * @param {[number, number]} before @param {[number, number]} after @param {number} need relics to win
 * @returns {{civ: number, kind: 'reached' | 'lost', held: number}[]}
 */
export function fourths(before, after, need) {
  /** @type {{civ: number, kind: 'reached' | 'lost', held: number}[]} */ const out = [];
  for (const c of [0, 1]) {
    if (before[c] < need && after[c] >= need) out.push({ civ: c, kind: 'reached', held: after[c] });
    else if (before[c] >= need && after[c] < need) out.push({ civ: c, kind: 'lost', held: after[c] });
  }
  return out;
}
