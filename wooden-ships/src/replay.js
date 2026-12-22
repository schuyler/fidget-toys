// @ts-check
// Recording a match and playing it back: the game as the match began, and
// everyone's inputs, run again (shared/replay.js). No DOM here; main.js and
// render.js draw it.

import { applyInput, step, wrapDelta, BLUE, RED } from './sim.js';
import { createRng } from './rng.js';
import { createPlayer as createSharedPlayer } from '../../shared/replay.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Input} Input */

/**
 * @typedef {{ start: Game, log: [number, number, Input][], frames: number[][] }} Recording
 * start: a copy of the game as the match began (a later match on the same
 * sea begins from a game already played). log: inputs in order, [the tick
 * each took effect on, ship, input] (the lockstep log's shape). frames: after
 * each tick, [blue's crew, red's crew, blue's x, y, red's x, y].
 */

/**
 * A copy that plays on without touching the original. The sea (terrain and
 * rocks), the params and the ship types never change, so they're shared.
 * @param {Game} g @returns {Game}
 */
export function cloneGame(g) {
  return {
    ...g,
    rng: createRng(g.rng.state()),
    wind: { ...g.wind },
    ships: g.ships.map((s) => ({ ...s, batteries: s.batteries.map((b) => ({ ...b })) })),
    balls: g.balls.map((b) => ({ ...b })),
    stats: { fired: [...g.stats.fired], hits: [...g.stats.hits], rockCrew: [...g.stats.rockCrew] },
  };
}

/** Start recording a match that's about to begin. @param {Game} game @returns {Recording} */
export const createRecording = (game) => ({ start: cloneGame(game), log: [], frames: [] });

/**
 * Apply an input to the game and record it. Online the lockstep does both.
 * @param {Recording} recording @param {Game} game @param {number} ship @param {Input} input
 */
export function recordInput(recording, game, ship, input) {
  applyInput(game, ship, input);
  recording.log.push([game.tick + 1, ship, input]);
}

/** Record the tick the game has just taken. @param {Recording} recording @param {Game} game */
export function recordTick(recording, game) {
  const b = game.ships[BLUE], r = game.ships[RED];
  recording.frames.push([b.crew, r.crew, b.x, b.y, r.x, r.y]);
}

/** @param {Recording} recording */
export const createPlayer = ({ start, log, frames }) => createSharedPlayer({
  start: () => cloneGame(start), log, length: frames.length, applyInput, step, tick: (/** @type {Game} */ g) => g.tick,
});

/** Ticks between the points of a track: about 5 m at full sail. */
const EVERY = 5;

/**
 * @typedef {{ every: number, ships: { xs: number[], ys: number[] }[], box: { x: number, y: number, w: number, h: number } }} Tracks
 * ships: blue's and red's positions every `every` ticks from the start, in
 * metres that run on past the sea's edge rather than wrapping. box: what they
 * cover, by its centre and size.
 */

/** Where both ships went. @param {Recording} recording @returns {Tracks} */
export function tracks({ start, frames }) {
  const { seaW, seaH } = start;
  const b = start.ships[BLUE], r = start.ships[RED];
  const at = [
    { x: b.x, y: b.y },
    { x: b.x + wrapDelta(r.x - b.x, seaW), y: b.y + wrapDelta(r.y - b.y, seaH) }, // red the short way from blue
  ];
  const ships = at.map((p) => ({ xs: [p.x], ys: [p.y] }));
  let x0 = Math.min(at[0].x, at[1].x), x1 = Math.max(at[0].x, at[1].x);
  let y0 = Math.min(at[0].y, at[1].y), y1 = Math.max(at[0].y, at[1].y);
  frames.forEach((f, i) => {
    at.forEach((p, k) => {
      p.x += wrapDelta(f[2 + 2 * k] - p.x, seaW);
      p.y += wrapDelta(f[3 + 2 * k] - p.y, seaH);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      if ((i + 1) % EVERY === 0) { ships[k].xs.push(p.x); ships[k].ys.push(p.y); }
    });
  });
  return { every: EVERY, ships, box: { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 } };
}
