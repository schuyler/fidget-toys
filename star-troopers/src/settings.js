// @ts-check
// The settings a player sees, and the game parameters they map onto. Six
// simple choices; everything else stays at the sim's defaults or is fixed
// for playtesting. The turn clock only applies online, where the host's
// settings (all but CPU) are the ones both players play. Feature flags are
// switches in the URL, for measuring and debugging, not settings: Vell
// swarms are part of the game, and `?swarms=off` turns them off; fog of
// war is being playtested, and `?fog=on` turns it on.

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
 * Feature flags: `swarms`, Vell swarms (RULES.md, Swarms), on unless the
 * URL says `swarms=off`; `fog`, fog of war (RULES.md, Fog of war), off
 * unless it says `fog=on`. Online, the host's flags go with the deal.
 * @typedef {{ swarms: boolean, fog: boolean }} Flags
 */

/** @type {Flags} */
export const FLAGS = { swarms: true, fog: false };

/**
 * Flags from a URL's query (or anything with `get`).
 * @param {{ get(k: string): string | null }} query
 * @returns {Flags}
 */
export function flagsFrom(query) {
  return { swarms: query.get('swarms') !== 'off', fog: query.get('fog') === 'on' };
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
 * Game parameters for these settings and flags. The player is side 0.
 * @param {Settings} s @param {number} seed @param {Flags} [flags]
 */
export function paramsFor(s, seed, flags = FLAGS) {
  const forces = FORCES[/** @type {keyof typeof FORCES} */ (s.forces)];
  return {
    ...FIXED,
    faction0: s.you,
    faction1: s.enemy,
    squad0: forces[/** @type {keyof typeof forces} */ (s.you)],
    squad1: forces[/** @type {keyof typeof forces} */ (s.enemy)],
    terrain: s.terrain,
    swarm: flags.swarms ? 1 : 0,
    fog: flags.fog ? 1 : 0,
    seed,
  };
}
