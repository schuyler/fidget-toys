// @ts-check
// Recording a game and playing it back. The simulation is deterministic, so a
// recording is only the starting parameters and the inputs: a replay runs the
// same game again (shared/replay.js). No DOM here; main.js draws it.

import { createGame, applyInput, step } from './sim.js';
import { createPlayer as createSharedPlayer } from '../../shared/replay.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Input} Input */

/**
 * @typedef {Object} Recording
 * @property {import('./sim.js').Params} params
 * @property {[number, number, Input][]} log  accepted inputs, in order: [the tick each took effect on, seat, input] (the lockstep log's shape)
 * @property {number[][]} counts  counts[t - 1] is [blue, red] dots after tick t; its length is the game's
 */

/**
 * @param {import('./sim.js').Params} params
 * @param {Recording['log']} [log]  online, the lockstep's own log, which it keeps filling
 * @returns {Recording}
 */
export function createRecording(params, log = []) {
  return { params: { ...params }, log, counts: [] };
}

/**
 * Apply an input to the game and, if the game takes it, record it.
 * @param {Recording} recording @param {Game} game @param {number} seat @param {Input} input
 */
export function recordInput(recording, game, seat, input) {
  if (!applyInput(game, seat, input)) return false;
  recording.log.push([game.tick + 1, seat, input]);
  return true;
}

/** Record the tick the game has just taken. @param {Recording} recording @param {Game} game */
export function recordTick(recording, game) {
  if (game.tick > 0) recording.counts[game.tick - 1] = [...game.dotCount];
}

/** @param {Recording} recording */
export const createPlayer = ({ params, log, counts }) => createSharedPlayer({
  start: () => createGame(params), log, length: counts.length, applyInput, step, tick: (/** @type {Game} */ g) => g.tick,
});
