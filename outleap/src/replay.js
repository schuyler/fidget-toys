// @ts-check
// Watching a finished hunt again (#297). The sim is deterministic, so the
// params a game started with and every action both sides took are the whole
// game. No DOM here: main.js plays it with shared/replay.js.

import { createGame, act } from './sim.js';
import { heldCounts, fourths } from './knows.js';
import { createPlayer } from '../../shared/replay.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Action} Action */
/** @typedef {import('./sim.js').GameEvent} GameEvent */

/**
 * held: the relics each civ held after each action, for the timeline.
 * @typedef {{ params: import('./sim.js').Params, actions: Action[], held: [number, number][] }} Recording
 */
/** The game being replayed, and how many actions it has had. @typedef {{ game: Game, at: number }} Reel */
/** What an action did. reached: civs that got to the relics needed to win with it. @typedef {{ events: GameEvent[], reached: number[] }} Step */

/** Start recording a game that has just been created. @param {Game} game @returns {Recording} */
export const createRecording = (game) => ({ params: { ...game.params }, actions: [], held: [] });

/**
 * Do an action in a game being recorded. Refused ones aren't kept.
 * @param {Recording} rec @param {Game} game @param {Action} a
 */
export function recordAct(rec, game, a) {
  const ev = act(game, a);
  if (!('error' in ev)) {
    rec.actions.push(a);
    rec.held.push(heldCounts(game));
  }
  return ev;
}

/**
 * A player over a recording, a tick to an action. The game it plays is its
 * own: the one that was recorded is left alone.
 * @param {Recording} rec
 */
export function openRecording({ params, actions }) {
  return createPlayer({
    start: () => /** @type {Reel} */ ({ game: createGame(params), at: 0 }),
    log: [], // step takes the actions itself, for their events
    length: actions.length,
    applyInput: () => {},
    /** @returns {Step} */
    step(reel) {
      const before = heldCounts(reel.game);
      const ev = act(reel.game, actions[reel.at++]);
      const reached = fourths(before, heldCounts(reel.game), params.relicsToWin).filter((m) => m.kind === 'reached').map((m) => m.civ);
      return { events: 'error' in ev ? [] : ev, reached };
    },
    tick: (reel) => reel.at,
  });
}

/**
 * Civ c's share of the timeline after action i: half when both hold as many
 * relics, all of it when c is a winning number ahead.
 * @param {Recording} rec @param {number} c @param {number} i
 */
export function relicShare({ params, held }, c, i) {
  const h = held[i];
  return h ? 0.5 + Math.max(-1, Math.min(1, (h[c] - h[1 - c]) / params.relicsToWin)) / 2 : 0.5;
}
