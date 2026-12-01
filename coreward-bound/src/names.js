// @ts-check
// Names for the two civs, from the StarForce and Outreach settings (see
// star-troopers/STARFORCE-SETTING.md). Presentation only: nothing in the
// sim reads this, and the names change no rule. The first three are the
// StarSoldier species Star Troopers plays; the other three are peoples
// from Outreach's scenarios (18.1 and 18.4).

import { createRng } from './rng.js';

export const CIV_NAMES = ['Terrans', 'Orrin', 'Vell', 'Cepheids', 'Rigelians', 'Wezeni'];

/**
 * The two civs' names for a game, indexed by civ (0 moves first), never the
 * same twice. They come from the game's seed alone, on their own RNG, so
 * both devices of an online game show the same names and the sim's own
 * stream is untouched.
 * @param {number} seed
 * @returns {[string, string]}
 */
export function civNames(seed) {
  const rng = createRng((seed ^ 0x5eed0001) >>> 0);
  const a = rng.int(CIV_NAMES.length);
  const b = (a + 1 + rng.int(CIV_NAMES.length - 1)) % CIV_NAMES.length;
  return [CIV_NAMES[a], CIV_NAMES[b]];
}
