// @ts-check
// The settings a player sees, and the game parameters they map onto. Six
// simple choices; everything else stays at the sim's defaults or is fixed
// for playtesting. The turn clock only applies online, where the host's
// settings (all but CPU) are the ones both players play. Vell swarms are
// part of the game: there is no setting and no switch for them.

/**
 * Squad sizes for Meeting, by faction, measured with the Vell starting in
 * the air (DESIGN.md, Measurements 12; Standard's 8 Vell, Measurements 15
 * and 16). Standard is the original's
 * equal-cost ratio of Orrin to Terrans (7 to 10). Change them here.
 */
export const FORCES = {
  lighter: { orrin: 4, terrans: 6, vell: 5 },
  standard: { orrin: 7, terrans: 10, vell: 8 },
};

/** Fixed for playtesting: the original rules, in the Meeting scenario. */
export const FIXED = /** @type {const} */ ({ scenario: 'meeting', command: 1 });

const FACTION_KEYS = ['terrans', 'orrin', 'vell'];

/** The choices for each setting. */
export const CHOICES = {
  you: FACTION_KEYS,
  enemy: FACTION_KEYS,
  cpu: ['easy', 'hard'],
  forces: Object.keys(FORCES),
  terrain: ['open', 'some', 'dense'],
  clock: ['30', '60', '120', 'off'],
};

/** @typedef {{ you: string, enemy: string, cpu: string, forces: string, terrain: string, clock: string }} Settings */

/** @type {Settings} */
export const DEFAULT_SETTINGS = { you: 'terrans', enemy: 'orrin', cpu: 'easy', forces: 'lighter', terrain: 'some', clock: '30' };

/**
 * Feature flags: `mirrored`, mirror-image maps instead of the curated
 * pool's (RULES.md, Map), off unless the URL says `mirrored=1`. Online,
 * the host's flag goes with the deal.
 * @typedef {{ mirrored: boolean }} Flags
 */

/** @type {Flags} */
export const FLAGS = { mirrored: false };

/**
 * Flags from a URL's query (or anything with `get`).
 * @param {{ get(k: string): string | null }} query
 * @returns {Flags}
 */
export function flagsFrom(query) {
  return { mirrored: query.get('mirrored') === '1' };
}

/**
 * Settings from storage (or a form), with anything unknown replaced by the
 * default.
 * @param {any} raw
 * @returns {Settings}
 */
export function sanitize(raw) {
  const out = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return out;
  for (const k of /** @type {(keyof Settings)[]} */ (Object.keys(CHOICES))) {
    if (typeof raw[k] === 'string' && CHOICES[k].includes(raw[k])) out[k] = raw[k];
  }
  return out;
}

/**
 * Game parameters for these settings. The player is side 0. Vell swarms are
 * always on (RULES.md, Swarms).
 * @param {Settings} s @param {number} seed
 */
export function paramsFor(s, seed) {
  // The old `swarms=off` switch is gone (#232); fail loudly rather than measure the wrong game.
  if ('swarms' in s) throw new Error('swarms=off is gone: swarms are always on. For a swarmless game, pass p=swarm:0.');
  const forces = FORCES[/** @type {keyof typeof FORCES} */ (s.forces)];
  return {
    ...FIXED,
    faction0: s.you,
    faction1: s.enemy,
    squad0: forces[/** @type {keyof typeof forces} */ (s.you)],
    squad1: forces[/** @type {keyof typeof forces} */ (s.enemy)],
    terrain: s.terrain,
    swarm: 1,
    seed,
  };
}
