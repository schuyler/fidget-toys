// @ts-check
// Playing a finished game back. The games' simulations are deterministic, so
// a replay is the game as it started and everyone's inputs, run again. No DOM
// here: replay-bar.js has the controls, and each game draws its own.

/** Most ms a frame spends seeking. */
const SEEK_MS = 10;

/**
 * @template G, I, E
 * @typedef {{
 *   start: () => G, log: [number, number, I][], length: number,
 *   applyInput: (game: G, seat: number, input: I) => unknown,
 *   step: (game: G) => E, tick: (game: G) => number,
 * }} Source
 * start: a fresh copy of the game as it began, whatever its clock said.
 * log: inputs in order, [the tick each took effect on, seat, input], as
 * multiplayer/lockstep.js keeps them. length: ticks played.
 */

/**
 * @template G, I, E
 * @param {Source<G, I, E>} source
 */
export function createPlayer({ start, log, length, applyInput, step, tick }) {
  let game = start();
  const from = tick(game);
  let next = 0; // the first log entry not yet applied

  /** Play one more tick. Returns its events, or null at the end. */
  function advance() {
    if (tick(game) - from >= length) return null;
    for (; next < log.length && log[next][0] <= tick(game) + 1; next++) applyInput(game, log[next][1], log[next][2]);
    return step(game);
  }

  return {
    /** The game as of the current tick. Going back makes a new one. */
    get game() { return game; },
    /** Ticks played so far. */
    get at() { return tick(game) - from; },
    length,
    step: advance,
    /**
     * Go to a tick, forward or back. Going back runs the game again from the
     * start, so a long seek can be spread out: it stops early once `late()` is
     * true, and calling it again carries on.
     * @param {number} to @param {() => boolean} [late]
     * @returns {boolean} whether it got there
     */
    seek(to, late) {
      if (to < tick(game) - from) { game = start(); next = 0; }
      while (tick(game) - from < to) {
        if (!advance()) break;
        if (tick(game) - from < to && late?.()) return false;
      }
      return true;
    },
  };
}

/**
 * @template G, E
 * @typedef {{ readonly game: G, readonly at: number, length: number, step: () => E | null, seek: (to: number, late?: () => boolean) => boolean }} Player
 */

/**
 * Watching a player: playing, pausing and seeking, a frame at a time. It
 * starts playing from the beginning.
 * @template G, E
 * @param {Player<G, E>} player
 * @param {{ speed: number, lead?: number, show: (game: G) => void, onTick: (ev: E | null) => void }} opts
 *   speed: how many times faster than the game it runs. lead: ticks run
 *   quietly up to one sought, for trails to build up. show: the replay has
 *   jumped, and this is the game to draw now. onTick: a tick has been played;
 *   null for a quiet one.
 */
export function createPlayback(player, { speed, lead = 0, show, onTick }) {
  let playing = true;
  /** ms into the current tick; a whole tick shows it complete. */
  let acc = 0;
  /** The tick being sought, or -1. */
  let goal = 0;
  /** The player has jumped and `show` hasn't been called yet. */
  let stale = true;

  return {
    /** A finger is on the timeline: playing waits. */
    held: false,
    get playing() { return playing; },
    get seeking() { return goal >= 0; },
    /** Pause or play; at the end, play again from the start. */
    toggle() {
      if (!playing && goal < 0 && player.at >= player.length) goal = 0;
      playing = !playing;
    },
    pause() { playing = false; },
    /** @param {number} to */
    seek(to) { goal = to; },
    /**
     * One frame: finish any seek, then play on.
     * @param {number} dt seconds since the last @param {number} tickMs a tick at the game's own speed
     * @returns {boolean} false while a seek is unfinished, so there's nothing new to draw
     */
    advance(dt, tickMs) {
      if (goal >= 0) {
        // A short way ahead, just run there. Otherwise jump to a little before it.
        const ahead = goal - player.at;
        if (stale || ahead < 0 || ahead > lead) {
          stale = true;
          const until = performance.now() + SEEK_MS;
          if (!player.seek(Math.max(0, goal - lead), () => performance.now() > until)) return false;
          show(player.game);
          stale = false;
        }
        while (player.at < goal && player.step()) onTick(null);
        goal = -1;
        acc = tickMs;
      } else if (playing && !this.held) {
        acc += dt * 1000 * speed;
        while (acc >= tickMs) {
          const ev = player.step();
          if (!ev) { playing = false; acc = tickMs; break; }
          acc -= tickMs;
          onTick(ev);
        }
      }
      return true;
    },
    /** How far into the current tick to draw, 0..1. @param {number} tickMs */
    alpha: (tickMs) => Math.min(1, acc / tickMs),
  };
}
