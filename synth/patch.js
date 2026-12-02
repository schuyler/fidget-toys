// @ts-check
// Sounds written as data: a sound is a list of layers, each a tone or a
// burst of filtered noise with its own envelope, start time and a little
// randomness, built from the same pieces as synth/core.js's tone() and
// noise(). A palette is a named set of them, made in the sound workshop
// (synth/workshop/) and copied into a game's audio.js as plain data, where
// createPatchPlayer plays them. A sound marked `loop` holds until it's
// stopped (a pad, a hum): its tone layers' notes sound together as a chord,
// and it fades out over `release`. Sounds that follow the game while they
// play, or are shaped by game logic, stay code, as in Wooden Ships.
// Presentation only.

/**
 * @typedef {{
 *   kind: 'tone' | 'noise',
 *   at: number, attack: number, dur: number, vol: number,
 *   f0: number, f1: number,
 *   wave?: string,
 *   notes?: number[], every?: number,
 *   color?: string, filter?: string, q?: number, rate?: number, swell?: boolean,
 *   jitterPitch?: number, jitterVol?: number, jitterAt?: number,
 * }} Layer
 * at: start, seconds. attack, dur: the envelope's rise and fall, seconds.
 * f0 → f1: a tone's pitch glide over its duration, or noise's filter sweep (Hz).
 * notes: a tone's melody, semitones from f0, `every` seconds apart (empty: one note).
 * color: 'white' or 'brown' noise; filter: lowpass, bandpass or highpass.
 * jitterPitch: random pitch, ± semitones; jitterVol: random level, ± fraction;
 * jitterAt: random delay, up to seconds.
 * @typedef {{ layers: Layer[], level: number, pan: number, echo: number,
 *   loop?: boolean, release?: number, wobbleRate?: number, wobbleDepth?: number }} PatchSound
 * level: the whole sound's gain. pan: −1 left … 1 right. echo: share sent to the room echo.
 * loop: hold until stopped, then fade out over `release` seconds; a layer rises over its
 * attack, and its glide or sweep (f0 → f1) takes its `dur`, then holds. wobbleRate (Hz)
 * and wobbleDepth (0–1): a slow swell in the loop's level.
 * @typedef {{ name: string, sounds: Record<string, PatchSound>, scenes?: Scene[] }} Palette
 * @typedef {{ name: string, secs: number, events: [number, string][] }} Scene
 */

export const WAVES = ['sine', 'triangle', 'square', 'sawtooth'];
export const COLORS = ['white', 'brown'];
export const FILTERS = ['lowpass', 'bandpass', 'highpass'];

/**
 * Slider ranges for a layer's and a sound's numbers.
 * @type {Record<string, { min: number, max: number, step: number, log?: boolean }>}
 */
export const RANGES = {
  at: { min: 0, max: 3, step: 0.005 },
  attack: { min: 0.001, max: 1, step: 0, log: true },
  dur: { min: 0.01, max: 4, step: 0, log: true },
  vol: { min: 0, max: 2, step: 0.005 },
  f0: { min: 20, max: 16000, step: 0, log: true },
  f1: { min: 20, max: 16000, step: 0, log: true },
  q: { min: 0.1, max: 30, step: 0, log: true },
  rate: { min: 0.1, max: 4, step: 0, log: true },
  every: { min: 0.02, max: 1, step: 0.005 },
  jitterPitch: { min: 0, max: 12, step: 0.1 },
  jitterVol: { min: 0, max: 1, step: 0.01 },
  jitterAt: { min: 0, max: 0.5, step: 0.005 },
  level: { min: 0, max: 2, step: 0.01 },
  pan: { min: -1, max: 1, step: 0.05 },
  echo: { min: 0, max: 1, step: 0.01 },
  release: { min: 0.02, max: 8, step: 0, log: true },
  wobbleRate: { min: 0.05, max: 12, step: 0, log: true },
  wobbleDepth: { min: 0, max: 1, step: 0.01 },
};
/** A loop's own fields, and their values when a sound doesn't have them. */
export const LOOP_DEFAULTS = { release: 0.6, wobbleRate: 0.4, wobbleDepth: 0 };

/** The fields each kind of layer has, in the order they're shown. */
export const FIELDS = {
  tone: ['wave', 'f0', 'f1', 'notes', 'every', 'at', 'attack', 'dur', 'vol', 'jitterPitch', 'jitterVol', 'jitterAt'],
  noise: ['color', 'filter', 'f0', 'f1', 'q', 'rate', 'swell', 'at', 'attack', 'dur', 'vol', 'jitterPitch', 'jitterVol', 'jitterAt'],
};

/** A new layer of a kind. @param {'tone'|'noise'} kind @returns {Layer} */
export function newLayer(kind) {
  return kind === 'tone'
    ? { kind, wave: 'sine', f0: 440, f1: 440, notes: [], every: 0.1, at: 0, attack: 0.005, dur: 0.2, vol: 0.1, jitterPitch: 0, jitterVol: 0, jitterAt: 0 }
    : { kind, color: 'white', filter: 'lowpass', f0: 2000, f1: 400, q: 0.7, rate: 1, swell: false, at: 0, attack: 0.003, dur: 0.3, vol: 0.2, jitterPitch: 0, jitterVol: 0, jitterAt: 0 };
}
/** A new sound: one tone. @returns {PatchSound} */
export function newSound() {
  return { level: 1, pan: 0, echo: 0, layers: [newLayer('tone')] };
}

/**
 * Brings a layer to the current shape: switching kind keeps the fields both
 * kinds share and fills the rest. @param {Layer} l @param {'tone'|'noise'} kind @returns {Layer}
 */
export function convertLayer(l, kind) {
  const fresh = /** @type {Record<string, any>} */ (newLayer(kind));
  for (const k of FIELDS[kind]) if (k in l && typeof (/** @type {any} */ (l)[k]) === typeof fresh[k]) fresh[k] = /** @type {any} */ (l)[k];
  for (const k of ['at', 'attack', 'dur', 'vol']) fresh[k] = /** @type {any} */ (l)[k];
  return /** @type {Layer} */ (fresh);
}

/** How long a sound lasts, seconds, ignoring randomness (a loop: one pass of its envelopes). @param {PatchSound} s */
export function soundLength(s) {
  let end = 0;
  for (const l of s.layers) {
    const notes = l.kind === 'tone' && l.notes?.length ? l.notes.length : 1;
    end = Math.max(end, l.at + (notes - 1) * (l.every ?? 0) + l.attack + l.dur);
  }
  return end;
}

/**
 * Plays patch sounds on a synth core (createCore in synth/core.js).
 * @param {ReturnType<typeof import('./core.js').createCore>} core
 */
export function createPatchPlayer(core) {
  const { ctx, noise, gain, panner, filter, sfx } = core;
  const rand = (/** @type {number} */ a) => (a ? (Math.random() * 2 - 1) * a : 0);

  /** @param {Layer} l @param {number} at @param {number} f @param {number} vol @param {AudioNode} dest */
  function toneAt(l, at, f, vol, dest) {
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = /** @type {OscillatorType} */ (WAVES.includes(l.wave ?? '') ? l.wave : 'sine');
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f * (l.f1 / l.f0)), t + l.attack + l.dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + l.attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + l.attack + l.dur);
    osc.connect(g).connect(dest);
    osc.start(t);
    osc.stop(t + l.attack + l.dur + 0.02);
  }

  /**
   * Plays one sound. `pan` and `level` add to the sound's own, for game
   * inputs (where a thing is, how big it is).
   * @param {PatchSound} s @param {{ pan?: number, level?: number, at?: number }} [o]
   */
  function play(s, o = {}) {
    const out = gain(s.level * (o.level ?? 1));
    out.connect(panner((s.pan ?? 0) + (o.pan ?? 0))).connect(sfx);
    if (s.echo > 0) out.connect(gain(s.echo)).connect(core.echoIn);
    for (const l of s.layers) {
      const at = (o.at ?? 0) + l.at + Math.random() * (l.jitterAt ?? 0);
      const pitch = 2 ** (rand(l.jitterPitch ?? 0) / 12);
      const vol = Math.max(0, l.vol * (1 + rand(l.jitterVol ?? 0)));
      if (l.kind === 'tone') {
        const notes = l.notes?.length ? l.notes : [0];
        notes.forEach((n, i) => toneAt(l, at + i * (l.every ?? 0), l.f0 * pitch * 2 ** (n / 12), vol, out));
      } else {
        noise({
          buf: l.color === 'brown' ? core.brown : core.white,
          type: /** @type {BiquadFilterType} */ (FILTERS.includes(l.filter ?? '') ? l.filter : 'lowpass'),
          f0: l.f0 * pitch, f1: l.f1 * pitch, q: l.q, rate: (l.rate ?? 1) * pitch,
          attack: l.attack, dur: l.dur, vol, swell: !!l.swell, at, dest: out,
        });
      }
    }
  }
  /**
   * Starts a loop sound, and returns what stops it. A one-shot sound given
   * here plays as a loop too.
   * @param {PatchSound} s @param {{ pan?: number, level?: number }} [o]
   */
  function start(s, o = {}) {
    const t = ctx.currentTime;
    const level = s.level * (o.level ?? 1);
    const out = gain(level);
    // the wobble: a slow swell, out → trem, kept apart from the fade
    const depth = Math.max(0, Math.min(1, s.wobbleDepth ?? 0));
    const trem = gain(1 - depth / 2);
    out.connect(trem).connect(panner((s.pan ?? 0) + (o.pan ?? 0))).connect(sfx);
    if (s.echo > 0) trem.connect(gain(s.echo)).connect(core.echoIn);
    /** @type {AudioScheduledSourceNode[]} */
    const sources = [];
    if (depth > 0) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = s.wobbleRate ?? LOOP_DEFAULTS.wobbleRate;
      lfo.connect(gain(depth / 2)).connect(trem.gain);
      lfo.start(t);
      sources.push(lfo);
    }
    for (const l of s.layers) {
      const at = t + l.at + Math.random() * (l.jitterAt ?? 0);
      const pitch = 2 ** (rand(l.jitterPitch ?? 0) / 12);
      const vol = Math.max(0.0002, l.vol * (1 + rand(l.jitterVol ?? 0)));
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(vol, at + l.attack);
      g.connect(out);
      const ramp = at + l.attack + l.dur;
      if (l.kind === 'tone') {
        // a loop's notes are a chord
        for (const n of l.notes?.length ? l.notes : [0]) {
          const osc = ctx.createOscillator();
          osc.type = /** @type {OscillatorType} */ (WAVES.includes(l.wave ?? '') ? l.wave : 'sine');
          const f = l.f0 * pitch * 2 ** (n / 12);
          osc.frequency.setValueAtTime(f, at);
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, f * (l.f1 / l.f0)), ramp);
          osc.connect(g);
          osc.start(at);
          sources.push(osc);
        }
      } else {
        const src = core.loop(l.color === 'brown' ? core.brown : core.white);
        src.playbackRate.value = (l.rate ?? 1) * pitch;
        const f = filter(/** @type {BiquadFilterType} */ (FILTERS.includes(l.filter ?? '') ? l.filter : 'lowpass'), l.f0 * pitch, l.q);
        f.frequency.setValueAtTime(l.f0 * pitch, at);
        f.frequency.exponentialRampToValueAtTime(Math.max(20, l.f1 * pitch), ramp);
        src.connect(f).connect(g);
        sources.push(src);
      }
    }
    let stopped = false;
    return {
      /** Fades out over the sound's release, then stops. */
      stop() {
        if (stopped) return;
        stopped = true;
        const now = ctx.currentTime, r = Math.max(0.02, s.release ?? LOOP_DEFAULTS.release);
        out.gain.cancelScheduledValues(now);
        out.gain.setValueAtTime(out.gain.value, now);
        out.gain.linearRampToValueAtTime(0, now + r);
        for (const n of sources) n.stop(now + r + 0.05);
      },
    };
  }
  return { play, start };
}
