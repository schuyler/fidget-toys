// @ts-check
// Which shade each target wears, and the dots headed to it, so a player with
// two or three targets can tell which dots are going where. Presentation only:
// it reads the input log and never touches the game.
//
// Targets are numbered by their place in the list, so removing one renumbers
// those after it. A tint stays with its target instead: a new target takes the
// lowest tint going spare. A player's only target always has tint 0, the plain
// team color.

/** @typedef {import('./sim.js').Input} Input */

/**
 * Follow one accepted input in a player's list of tints (index-aligned with their targets), in place.
 * @param {number[]} tints @param {Input} input
 */
export function tintInput(tints, input) {
  if (input.op === 'add') {
    let t = 0;
    while (tints.includes(t)) t++;
    tints.push(t);
  } else if (input.op === 'remove') {
    tints.splice(input.index, 1);
    if (tints.length === 1) tints[0] = 0;
  }
}

/**
 * The tints as of a tick, from a recording's log. It matches the game's flow
 * fields at that tick, so it lags the player's own markers online just as the
 * dots do. Reads only what's new, or from the start after a seek back.
 * @param {[number, number, Input][]} log  [the tick it took effect on, seat, input], in order
 */
export function createTints(log) {
  let read = 0, last = 0;
  /** @type {number[][]} */
  let tints = [[0], [0]];
  return {
    /** @param {number} tick @returns {number[][]} per player, a tint per target */
    at(tick) {
      if (tick < last) { read = 0; tints = [[0], [0]]; }
      last = tick;
      for (; read < log.length && log[read][0] <= tick; read++) tintInput(tints[log[read][1]], log[read][2]);
      return tints;
    },
  };
}
