// @ts-check
// Fog of war (RULES.md, Fog of war): what one side knows of the other. A
// side sees an enemy when any of its troopers has a line of sight to it,
// and remembers where it last saw each one. It's information only:
// resolveTurn never looks at it, so both devices online still play the same
// game, and the CPU and the interface each keep their own memory. Pure: no
// DOM, no game state changed.

import { los } from './sim.js';
import { stateAfter } from './playback.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Trooper} Trooper */
/** @typedef {import('./playback.js').Before} Before */
/** @typedef {import('./playback.js').Beat} Beat */
/** A board state: where everyone is, at which height, and who's down. @typedef {{ cell: number[], air: boolean[], down: boolean[], shock: number[] }} Board */
/**
 * Where an enemy was last seen, how hurt it was then, and when: `at` counts
 * stages from the start of the game (stageCount). `down`: seen down (seen to
 * fall, or its body found), which is never forgotten.
 * @typedef {{ cell: number, air: boolean, shock: number, at: number, down?: boolean }} Sighting
 */
/** One side's memory: a sighting (or null) for each trooper id; its own troopers' stay null. @typedef {(Sighting|null)[]} Memory */
/** One side's view of a board state during playback: who it sees, and what it remembers. @typedef {{ seen: Uint8Array, memory: Memory }} Frame */

/** Stages played before this one, counting from 0 at the start of the game. */
export function stageCount(/** @type {Game} */ game) {
  return (game.turn - 1) * game.params.stages + game.stage - 1;
}

/**
 * The board as it stands, in the shape playback works from (playback.js,
 * Before): taken just before resolveTurn.
 * @param {Game} game @returns {Before}
 */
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

/** An empty memory: nothing seen yet. */
export function createMemory(/** @type {Game} */ game) {
  return /** @type {Memory} */ (game.troopers.map(() => null));
}

/**
 * Who `side` sees in a board state: its own troopers that are up, and every
 * enemy that's up and in line of sight of one of them.
 * @param {Game} game @param {number} side @param {Board} board
 */
export function seenIn(game, side, board) {
  const out = new Uint8Array(game.troopers.length);
  const eyes = game.troopers.filter((t) => t.side === side && !board.down[t.id]).map((t) => t.id);
  for (const id of eyes) out[id] = 1;
  for (const t of game.troopers) {
    if (t.side === side || board.down[t.id]) continue;
    const c = board.cell[t.id], a = board.air[t.id];
    if (eyes.some((e) => los(game, board.cell[e], c, board.air[e], a))) out[t.id] = 1;
  }
  return out;
}

/** Whether any of `side`'s troopers that are up could see a trooper at this cell and height. */
function inSight(/** @type {Game} */ game, /** @type {number} */ side, /** @type {Board} */ board, /** @type {number} */ cell, /** @type {boolean} */ air) {
  return game.troopers.some((t) => t.side === side && !board.down[t.id] && los(game, board.cell[t.id], cell, board.air[t.id], air));
}

/**
 * Looks at one board state: records every enemy seen (and those in
 * `revealed`, which gave themselves away), and forgets a sighting once its
 * spot is in sight and the enemy isn't there, or the enemy was seen to fall.
 * Changes `memory`; returns who's seen.
 * @param {Game} game @param {number} side @param {Memory} memory @param {Board} board @param {number} at
 * @param {number[]} [revealed]
 */
export function look(game, side, memory, board, at, revealed = []) {
  const seen = seenIn(game, side, board);
  for (const id of revealed) if (!board.down[id] && game.troopers[id].side !== side) seen[id] = 1;
  for (const t of game.troopers) {
    if (t.side === side) continue;
    const id = t.id;
    if (seen[id]) { memory[id] = { cell: board.cell[id], air: board.air[id], shock: board.shock[id], at }; continue; }
    const m = memory[id];
    if (m?.down) continue;
    // Down where you can see it: seen to fall, or its body found.
    if (board.down[id] && inSight(game, side, board, board.cell[id], false)) {
      memory[id] = { cell: board.cell[id], air: false, shock: board.shock[id], at, down: true };
      continue;
    }
    if (m && inSight(game, side, board, m.cell, m.air)) memory[id] = null;
  }
  return seen;
}

/**
 * Enemies a beat gives away whether or not they're in sight: a bomb's
 * launcher (where it launched from) and whoever takes a victory hex.
 * @param {Game} game @param {number} side @param {Beat|undefined} beat @param {Board} board
 */
function giveaways(game, side, beat, board) {
  if (!beat) return [];
  if (beat.kind === 'launch') return beat.launches.map((l) => l.from).filter((id) => game.troopers[id].side !== side);
  if (beat.kind === 'end') {
    return beat.captures.filter((c) => c.to !== side).flatMap((c) => game.troopers
      .filter((t) => t.side === c.to && !board.down[t.id] && board.cell[t.id] === c.cell).map((t) => t.id));
  }
  return [];
}

/**
 * Plays a stage's beats through one side's eyes: a frame for the board
 * before the stage and after each beat (frames[k + 1] is after beat k), with
 * who it sees and what it remembers then. `memory` ends up as it is after the
 * whole stage.
 * @param {Game} game @param {number} side @param {Memory} memory
 * @param {Before} before @param {Beat[]} beats @param {number} at  stageCount of the stage played
 * @returns {Frame[]}
 */
export function watchStage(game, side, memory, before, beats, at) {
  /** @type {Frame[]} */
  const frames = [];
  for (let k = -1; k < beats.length; k++) {
    const board = stateAfter(before, beats, k);
    const seen = look(game, side, memory, board, at, giveaways(game, side, beats[k], board));
    frames.push({ seen, memory: memory.slice() });
  }
  return frames;
}

/**
 * The game as `side` knows it, for planning and drawing: its own troopers
 * and the enemies it sees as they are; an enemy out of sight stands where it
 * was last seen (no more than `maxAge` stages ago), at the shock it had
 * then; any other enemy is left out, as if down. Updates `memory` with what
 * it sees now. Read-only: the copy shares everything else with `game`, and
 * must never be passed to resolveTurn.
 * @param {Game} game @param {number} side @param {Memory} memory @param {number} [maxAge]
 * @returns {Game}
 */
export function fogView(game, side, memory, maxAge = game.params.fogMemory) {
  const now = stageCount(game);
  const seen = look(game, side, memory, snapshot(game), now);
  const troopers = game.troopers.map((t) => {
    if (t.side === side || seen[t.id]) return t;
    const m = memory[t.id];
    if (m && !m.down && now - m.at <= maxAge) return { ...t, cell: m.cell, air: m.air, shock: m.shock, down: false, spent: 0, flew: false };
    return { ...t, down: true };
  });
  return { ...game, troopers, last: null };
}

/**
 * Enemies in `view` (from fogView) that are only remembered, not seen:
 * trooper id → how many stages ago they were seen.
 * @param {Game} view @param {number} side @param {Memory} memory
 * @returns {Map<number, number>}
 */
export function ghosts(view, side, memory) {
  const now = stageCount(view), out = new Map();
  for (const t of view.troopers) {
    const m = memory[t.id];
    if (t.side !== side && !t.down && m && !m.down && m.at < now) out.set(t.id, now - m.at);
  }
  return out;
}
