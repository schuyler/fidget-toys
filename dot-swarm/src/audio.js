// Tiny synthesised sound effects (Web Audio, no assets), built on the shared
// synth in ../../synth. The audio context can only start after a user
// gesture, so call unlock() from a pointer handler.

import { createCore } from '../../synth/core.js';
import { createPageAudio } from '../../synth/page.js';

/**
 * The master gain that keeps Dot Swarm at the level it had before it used the
 * shared output chain, measured with tools/sound-sampler.cjs. The chain's
 * trim (0.6) and make-up (1.25) come to 0.75, and the compressor adds its own
 * automatic make-up gain, which the Web Audio spec requires: about 1.343, set
 * by its threshold, knee and ratio, not by the signal. So 0.6 / (0.75 × 1.343).
 */
const VOLUME = 0.596;

/**
 * @param {BaseAudioContext} ctx
 * @param {AudioNode} out
 */
export function createSynth(ctx, out) {
  const { tone } = createCore(ctx, out);

  return {
    /** @param {number} n kills this tick */
    kills(n) {
      const plays = Math.min(n, 3);
      for (let i = 0; i < plays; i++) {
        const f = 520 + Math.random() * 500;
        tone('triangle', f, f * 0.35, 0.07, 0.05 + Math.min(0.06, n * 0.004), i * 0.018);
      }
    },
    hit(/** @type {number} */ player) {
      tone('square', player === 0 ? 210 : 170, 90, 0.05, 0.025);
    },
    capture(/** @type {number} */ player) {
      const root = player === 0 ? 523.25 : 440;
      [1, 1.26, 1.5, 2].forEach((m, i) => tone('sine', root * m, root * m, 0.18, 0.09, i * 0.06));
    },
    win(/** @type {number} */ player) {
      const root = player === 0 ? 392 : 349.23;
      [1, 1.26, 1.5, 2, 1.5, 2, 2.52].forEach((m, i) => tone('triangle', root * m, root * m, 0.3, 0.1, i * 0.11));
    },
    go() {
      tone('sine', 660, 880, 0.15, 0.08);
    },
    count() {
      tone('sine', 440, 440, 0.08, 0.05);
    },
  };
}

export function createAudio() {
  const page = createPageAudio({ key: 'dot-swarm-muted', volume: VOLUME, make: createSynth });
  const on = () => page.on();

  return {
    unlock: page.unlock,
    get muted() { return page.muted; },
    setMuted(/** @type {boolean} */ m) { page.setMuted(m); },
    /** @param {number} n kills this tick */
    kills(n) { on()?.kills(n); },
    hit(/** @type {number} */ player) { on()?.hit(player); },
    capture(/** @type {number} */ player) { on()?.capture(player); },
    win(/** @type {number} */ player) { on()?.win(player); },
    go() { on()?.go(); },
    count() { on()?.count(); },
  };
}
