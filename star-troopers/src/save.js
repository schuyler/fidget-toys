// @ts-check
// Saving a game against the CPU, so a reload, a crash or a phone discarding
// the tab doesn't lose it (#57).
//
// The sim is deterministic, so a game doesn't need its state saved, only how
// it got there: the params it started with, the CPU's seed and level, and
// both sides' orders for every stage resolved so far. Restoring rebuilds the
// game from those and plays the stages again. The CPU is brought back by
// calling its plan() at each stage, as it was played, so whatever it carries
// from one stage to the next (its random numbers) is where it was.
//
// A save is checked against the state hash of the game it came from: if a
// rule change means the same orders no longer give the same game, the save
// is dropped instead of being replayed into a different one. Online games
// are not saved: a reload there ends the game for good (#208). All that is
// kept is a mark that one was under way, so the next visit can say so.

import { createGame, resolveTurn, stateHash } from './sim.js';
import { createAI } from './ai.js';

/** The localStorage key. Change it when the save's shape changes. */
export const SAVE_KEY = 'star-troopers-save-v1';
/** The shape of a save: a different number is not read. */
export const SAVE_FORMAT = 1;

/** @typedef {import('./sim.js').Order} Order */
/** @typedef {{ plots: number, ms: number, taps: number }} PlotStats */
/**
 * @typedef {object} Save
 * @property {number} format
 * @property {Record<string, any>} params  what createGame was given (seed included)
 * @property {{ side: number, seed: number, level: 'easy'|'hard' }} cpu
 * @property {(Order|null)[][]} stages  both sides' orders for each stage resolved, by trooper id
 * @property {PlotStats} stats  the end screen's plotting figures so far
 * @property {number|null} hash  stateHash of the game after the last stage, null before any
 */

/** @typedef {{ getItem(k: string): string|null, setItem(k: string, v: string): void, removeItem(k: string): void }} Store */

/**
 * A new save for a game that is about to start.
 * @param {Record<string, any>} params @param {{ side: number, seed: number, level: 'easy'|'hard' }} cpu
 * @returns {Save}
 */
export function startSave(params, cpu) {
  return { format: SAVE_FORMAT, params, cpu, stages: [], stats: { plots: 0, ms: 0, taps: 0 }, hash: null };
}

/**
 * The save after one more stage was resolved. Does not change `save`.
 * @param {Save} save @param {(Order|null|undefined)[]} orders @param {PlotStats} stats @param {import('./sim.js').Game} game the game after the stage
 * @returns {Save}
 */
export function withStage(save, orders, stats, game) {
  return { ...save, stages: [...save.stages, orders.map((o) => o ?? null)], stats: { ...stats }, hash: stateHash(game) };
}

/**
 * Rebuild the game and its CPU from a save, or null if it can't be (the
 * rules changed since, or it is damaged). `step` plays one stage: by default
 * `resolveTurn`; the interface passes one that also keeps what it draws.
 * @param {Save} save
 * @param {(game: import('./sim.js').Game, orders: (Order|null)[]) => void} [step]
 */
export function restore(save, step = (g, o) => { resolveTurn(g, o); }) {
  try {
    const game = createGame(save.params);
    const cpu = createAI(save.cpu.side, save.cpu.seed, { level: save.cpu.level });
    for (const orders of save.stages) {
      if (game.winner >= 0) return null;
      cpu.plan(game); // advances the CPU as it was played; the saved orders are what was used
      step(game, orders);
    }
    if (save.stages.length && stateHash(game) !== save.hash) return null;
    return { game, cpu, stats: { ...save.stats } };
  } catch {
    return null;
  }
}

/** Is this parsed JSON the right shape to try restoring? @param {any} x @returns {x is Save} */
function shaped(x) {
  return !!x && x.format === SAVE_FORMAT && !!x.params && typeof x.params === 'object'
    && !!x.cpu && Number.isInteger(x.cpu.side) && Number.isFinite(x.cpu.seed) && (x.cpu.level === 'easy' || x.cpu.level === 'hard')
    && Array.isArray(x.stages) && x.stages.every((/** @type {any} */ s) => Array.isArray(s))
    && !!x.stats && Number.isFinite(x.stats.plots) && Number.isFinite(x.stats.ms) && Number.isFinite(x.stats.taps)
    && (x.hash === null || Number.isFinite(x.hash));
}

/** The saved game, or null if there is none or it can't be read. @param {Store} store */
export function readSave(store) {
  try {
    const x = JSON.parse(store.getItem(SAVE_KEY) || 'null');
    return shaped(x) ? x : null;
  } catch {
    return null;
  }
}

/** @param {Store} store @param {Save} save */
export function writeSave(store, save) {
  try { store.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* storage full or unavailable: the game just isn't saved */ }
}

/** @param {Store} store */
export function clearSave(store) {
  try { store.removeItem(SAVE_KEY); } catch { /* unavailable */ }
}

/** The localStorage key of the online-game mark. */
export const ONLINE_KEY = 'star-troopers-online-v1';

/** Note that an online game is under way. A reload doesn't clear it; ending or leaving the game does. @param {Store} store */
export function markOnline(store) {
  try { store.setItem(ONLINE_KEY, '1'); } catch { /* unavailable */ }
}

/** Forget the mark, and say whether it was set: true means an online game was lost without ending or being left. @param {Store} store */
export function takeOnline(store) {
  try {
    const was = store.getItem(ONLINE_KEY) !== null;
    store.removeItem(ONLINE_KEY);
    return was;
  } catch {
    return false;
  }
}
