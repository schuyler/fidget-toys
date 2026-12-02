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
export const VOLUME = 0.596;

/**
 * Every number the sounds use, so the sound workshop (synth/workshop/) can
 * change them while they play: the synth reads them each time a sound plays.
 * Pairs are [player 0, player 1]; `notes` are multiples of the root.
 */
export const PARAMS = {
  kills: { wave: 'triangle', max: 3, lo: 520, spread: 500, drop: 0.35, dur: 0.07, vol: 0.05, volPer: 0.004, volCap: 0.06, step: 0.018 },
  hit: { wave: 'square', f0: [210, 170], f1: 90, dur: 0.05, vol: 0.025 },
  capture: { wave: 'sine', root: [523.25, 440], notes: [1, 1.26, 1.5, 2], dur: 0.18, vol: 0.09, step: 0.06 },
  win: { wave: 'triangle', root: [392, 349.23], notes: [1, 1.26, 1.5, 2, 1.5, 2, 2.52], dur: 0.3, vol: 0.1, step: 0.11 },
  go: { wave: 'sine', f0: 660, f1: 880, dur: 0.15, vol: 0.08 },
  count: { wave: 'sine', f0: 440, f1: 440, dur: 0.08, vol: 0.05 },
};

/**
 * @param {BaseAudioContext} ctx
 * @param {AudioNode} out
 * @param {typeof PARAMS} [P] the numbers to play with (the workshop passes its own copy)
 */
export function createSynth(ctx, out, P = PARAMS) {
  const { tone } = createCore(ctx, out);
  const wave = (/** @type {string} */ w) => /** @type {OscillatorType} */ (w);

  return {
    /** @param {number} n kills this tick */
    kills(n) {
      const p = P.kills;
      const plays = Math.min(n, p.max);
      for (let i = 0; i < plays; i++) {
        const f = p.lo + Math.random() * p.spread;
        tone(wave(p.wave), f, f * p.drop, p.dur, p.vol + Math.min(p.volCap, n * p.volPer), i * p.step);
      }
    },
    hit(/** @type {number} */ player) {
      const p = P.hit;
      tone(wave(p.wave), p.f0[player === 0 ? 0 : 1], p.f1, p.dur, p.vol);
    },
    capture(/** @type {number} */ player) {
      const p = P.capture;
      const root = p.root[player === 0 ? 0 : 1];
      p.notes.forEach((m, i) => tone(wave(p.wave), root * m, root * m, p.dur, p.vol, i * p.step));
    },
    win(/** @type {number} */ player) {
      const p = P.win;
      const root = p.root[player === 0 ? 0 : 1];
      p.notes.forEach((m, i) => tone(wave(p.wave), root * m, root * m, p.dur, p.vol, i * p.step));
    },
    go() {
      const p = P.go;
      tone(wave(p.wave), p.f0, p.f1, p.dur, p.vol);
    },
    count() {
      const p = P.count;
      tone(wave(p.wave), p.f0, p.f1, p.dur, p.vol);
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
