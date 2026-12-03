// @ts-check
// Names for the two civs, from the StarForce and Outreach settings (see
// star-troopers/STARFORCE-SETTING.md). Presentation only: nothing in the
// sim reads this, and the names change no rule. The first three are the
// StarSoldier species Star Troopers plays; the next three are peoples from
// Outreach's scenarios (18.1 and 18.4); the last four are from Kosnett's
// "Beyond 3000" history of the Pan-Sentient League (two peoples and two
// polities). Zoyem-A’harg is the owner's own.

import { createRng } from './rng.js';

export const CIV_NAMES = ['Terrans', 'Orrin', 'Vell', 'Cepheids', 'Rigelians', 'Wezeni', 'Wanderers', 'RxPexy',
  'Pan-Sentient League', 'Union of Sentients', 'Zoyem-A’harg'];
/** Each name as an adjective or for one of them ("Cepheid Homeworld"). Wezen is
 * inferred: Outreach spells the people both Wezens and Wezeni. RxPexy is its
 * own adjective in "Beyond 3000" ("RxPexy territory"). The polities shorten:
 * "Union Settlement", "PSL System" (Pan-Sentient League). */
export const SINGULAR = /** @type {Record<string, string>} */ ({
  Terrans: 'Terran', Orrin: 'Orrin', Vell: 'Vell', Cepheids: 'Cepheid', Rigelians: 'Rigelian', Wezeni: 'Wezen', Wanderers: 'Wanderer', RxPexy: 'RxPexy',
  'Pan-Sentient League': 'PSL', 'Union of Sentients': 'Union',
  'Zoyem-A’harg': 'Zoyem-A’harg',
});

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

/**
 * Names for the neutral systems: the names the two civs don't use, shuffled
 * from the seed on a stream of their own, one per neutral in the order
 * they're placed. Like civNames, presentation only.
 * @param {number} seed @param {number} count
 * @returns {string[]}
 */
export function neutralNames(seed, count) {
  const used = civNames(seed);
  const rest = CIV_NAMES.filter((n) => !used.includes(n));
  const rng = createRng((seed ^ 0x5eed0002) >>> 0);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [rest[i], rest[j]] = [/** @type {string} */ (rest[j]), /** @type {string} */ (rest[i])];
  }
  return rest.slice(0, count);
}
