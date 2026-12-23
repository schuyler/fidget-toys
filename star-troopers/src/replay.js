// @ts-check
// Watching a finished game again (#295). The sim is deterministic, so the
// params a game started with and both sides' orders for every stage are the
// whole game. No DOM here: main.js plays the stages with playback.js.

import { createGame, resolveTurn, living, inCommand } from './sim.js';
import { buildTimeline, bodiesAfter } from './playback.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Order} Order */
/** @typedef {{ params: Record<string, any>, stages: (Order|null)[][] }} Recording  both sides' orders for each stage, by trooper id */

/** What playback needs of the game as it stands. @param {Game} game @returns {import('./playback.js').Before} */
export function snapshot(game) {
  return {
    cell: game.troopers.map((t) => t.cell),
    air: game.troopers.map((t) => t.air),
    shock: game.troopers.map((t) => t.shock),
    down: game.troopers.map((t) => t.down),
    pool: game.troopers.map((t) => t.pool),
    owner: game.victory.map((v) => v.owner),
    victoryCells: game.victory.map((v) => v.cell),
  };
}

/** Resolve a stage, and work out how it plays back. @param {Game} game @param {(Order|null)[]} orders */
export function playStage(game, orders) {
  const before = snapshot(game);
  const command = game.params.command ? new Set(living(game).filter((t) => inCommand(game, t)).map((t) => t.id)) : null;
  const ev = resolveTurn(game, orders);
  return { before, ev, beats: buildTimeline(before, ev, command) };
}

/**
 * Every stage of a recorded game, ready to play back in any order. `bodies0`
 * is where the fallen lay as it started. The game played here is its own:
 * the recording and the game it came from are left alone.
 * @param {Recording} recording
 */
export function film({ params, stages }) {
  const game = createGame(params);
  /** @type {import('./playback.js').Body[]} */
  let bodies = [];
  const reel = stages.map((orders) => {
    const stage = { ...playStage(game, orders), orders, bodies0: bodies };
    bodies = bodiesAfter(bodies, stage.before, stage.beats, stage.beats.length - 1);
    return stage;
  });
  return { reel, game };
}
