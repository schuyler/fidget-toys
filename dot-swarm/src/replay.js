// @ts-check
// Recording a game and playing it back. The simulation is deterministic, so a
// recording is only the starting parameters and the inputs: a replay runs the
// same game again. No DOM here; main.js draws it.

import { createGame, applyInput, step } from './sim.js';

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
export function createPlayer(recording) {
  const { params, log } = recording;
  const length = recording.counts.length;
  let game = createGame(params);
  let next = 0; // the first log entry not yet applied

  /** Play one more tick. Returns its events, or null at the end. */
  function advance() {
    if (game.tick >= length) return null;
    for (; next < log.length && log[next][0] <= game.tick + 1; next++) applyInput(game, log[next][1], log[next][2]);
    return step(game);
  }

  return {
    /** The game as of the current tick. Going back makes a new one. */
    get game() { return game; },
    length,
    step: advance,
    /**
     * Go to a tick, forward or back. Going back runs the game again from the
     * start, so a long seek can be spread out: it stops early once `late()` is
     * true, and calling it again carries on.
     * @param {number} tick @param {() => boolean} [late]
     * @returns {boolean} whether it got there
     */
    seek(tick, late) {
      if (tick < game.tick) { game = createGame(params); next = 0; }
      while (game.tick < tick) {
        if (!advance()) break;
        if (game.tick < tick && late?.()) return false;
      }
      return true;
    },
  };
}
