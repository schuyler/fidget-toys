// Synthesized sound (Web Audio, no assets): one-off effects for what happens
// in the game, and a bed of wind, sea, surf, gulls and canvas that follows
// the wind and your ship from frame to frame. Presentation only: it reads
// numbers main.js hands it and never touches the game.
//
// createSynth works on any AudioContext, so tools/sound-sampler.cjs can
// render it offline to WAV. createAudio wraps it for the page: the context
// can only start after a user gesture, so call unlock() from a pointer handler.

import { createCore } from '../../synth/core.js';
import { createPageAudio } from '../../synth/page.js';

/** Speed of sound, meters per second: the other ship's guns are heard after their flash. */
/** The guns' level in the mix (about +4 dB over the rest of the effects). */
const GUN_LEVEL = 1.6;
/** The page's master volume. */
export const VOLUME = 0.7;

/**
 * The numbers the one-off sounds use, so the sound workshop
 * (synth/workshop/) can change them while they play: the synth reads them
 * each time a sound plays. Layer objects are noise() or tone() options (see
 * synth/core.js). The bed's inner workings, the canvas and the gulls are
 * still written into the code below.
 */
export const PARAMS = {
  gun: {
    /** meters a second, for the delay before a far gun is heard */
    soundSpeed: 343,
    /** longest delay before a far gun is heard, seconds */
    maxDelay: 1.5,
    /** distances (m) at which level, the high end and the crack fall to half */
    nearM: 220, darkM: 400, sharpM: 1000,
    /** how far your own gun ducks the bed (0–1) */
    duck: 0.82,
    /** random pitch range per gun */
    pitch: [0.9, 1.1],
    /** share of the gun sent to the echo, near and added with distance */
    wet: 0.25, wetFar: 0.75,
    crack: { f0: 200, f0Dark: 200, f1: 120, q: 0.6, attack: 0.001, dur: 0.15, vol: 1.6 },
    click: { f0: 1000, f0Sharp: 2000, f1: 300, attack: 0.001, dur: 0.04, vol: 0.7 },
    edge: { f0: 1200, f0Sharp: 1300, q: 0.5, attack: 0.001, dur: 0.05, vol: 0.9 },
    boom: { f0: 300, f0Dark: 600, f1: 120, attack: 0.001, dur: 0.5, vol: 0.9, rate: [0.5, 0.8] },
    rumble: { f0: 250, f0Dark: 250, f1: 70, q: 0.5, attack: 0.035, dur: 1.6, vol: 0.8 },
    band: { f0: 260, f1: 140, q: 0.7, attack: 0.02, dur: 0.9, vol: 4.5 },
    body: { f0: 300, f0Dark: 300, f1: 180, q: 0.7, attack: 0.01, dur: 0.4, vol: 0.9 },
    sub: { f0: 65, f1: 38, sweep: 0.35, attack: 0.03, dur: 0.5, vol: 0.3 },
  },
  hit: {
    crack: { f0: 1800, f1: 600, q: 0.8, dur: 0.12, vol: 0.5 },
    thud: { f0: 500, f1: 120, dur: 0.25, vol: 0.6 },
    knock: { wave: 'square', f0: 220, f1: 80, dur: 0.08, vol: 0.04 },
  },
  splash: { f0: 1800, f1: 400, dur: 0.25, vol: 0.06 },
  crunch: {
    crack: { f0: 900, f1: 200, dur: 0.3, vol: 0.3 },
    thud: { f0: 300, dur: 0.4, vol: 0.4 },
    groan: { wave: 'sawtooth', f0: 90, f1: 45, dur: 0.25, vol: 0.08 },
  },
  bump: { wave: 'triangle', f0: 120, f1: 70, dur: 0.15, vol: 0.08 },
  end: { wave: 'triangle', rootWon: 392, rootLost: 311.13, won: [1, 1.26, 1.5, 2, 1.5, 2, 2.52], lost: [1.5, 1.26, 1.19, 1], dur: 0.3, vol: 0.1, step: 0.12 },
  go: { wave: 'sine', f0: 660, f1: 880, dur: 0.15, vol: 0.08 },
  count: { wave: 'sine', f0: 440, f1: 440, dur: 0.08, vol: 0.05 },
  /** the bed's share of the mix: well under the guns, so they carry on a small speaker too */
  bed: { level: 0.6 },
};

/**
 * What the bed needs each frame. wind: knots. speed: your forward speed,
 * knots. luff: 0–1, how much your sail is shaking (head to wind, in a wind
 * shadow, struck). shore: meters to the nearest land (Infinity for none in
 * hearing). level: 0 silent … 1 full (paused and menus fade it out).
 * @typedef {{ wind: number, speed: number, luff: number, shore: number, level: number }} Bed
 */

/**
 * @param {BaseAudioContext} ctx
 * @param {AudioNode} out
 * @param {typeof PARAMS} [P] the numbers to play with (the workshop passes its own copy)
 */
export function createSynth(ctx, out, P = PARAMS) {
  // white, brown and echoIn are built when first read, in this order: keep it,
  // or the sampler's seeded renders (see synth/core.js) stop matching
  const { rand, clamp01, white, brown, loop, filter, gain, panner, noise, tone, sfx, echoIn, bedBus, duckBed } = createCore(ctx, out);

  // Soft clipping for the guns' body: adds harmonics, so a 50 Hz thud is
  // still heard as deep on a phone speaker that can't play 50 Hz.
  const shaper = ctx.createWaveShaper();
  {
    const n = 1024, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(3 * x) / Math.tanh(3); }
    shaper.curve = curve;
  }
  // everything a gun makes goes out through gunBus, so the guns' level in
  // the mix is one number
  const gunBus = gain(GUN_LEVEL);
  const wave = (/** @type {string} */ w) => /** @type {OscillatorType} */ (w);
  /** A tone layer from PARAMS. @param {{ wave: string, f0: number, f1: number, dur: number, vol: number }} l @param {number} [at] */
  const toneOf = (l, at = 0) => tone(wave(l.wave), l.f0, l.f1, l.dur, l.vol, at);
  gunBus.connect(sfx);
  const bodyBus = gain(0.9);
  shaper.connect(bodyBus).connect(gunBus);
  bodyBus.connect(echoIn);

  // --- Guns --------------------------------------------------------------
  /**
   * One gun. Near, it's a crack, a deep body and a long rumble; with
   * distance it comes late, quieter and darker, and more of it is echo.
   * @param {number} dist meters from you (0 for your own) @param {number} [pan]
   */
  function gun(dist, pan = 0) {
    const g = P.gun;
    const at = Math.min(g.maxDelay, dist / g.soundSpeed);
    const near = 1 / (1 + dist / g.nearM);
    const dark = 1 / (1 + dist / g.darkM); // high end falls off faster than level
    const sharp = 1 / (1 + dist / g.sharpM); // but the crack carries: it's what tells you it's a gun
    duckBed(at, 1 - g.duck * near); // your own: about −15 dB; far guns duck it less
    const pitch = rand(g.pitch[0], g.pitch[1]);
    const p = panner(pan);
    p.connect(gunBus);
    const wet = gain((g.wet + g.wetFar * (1 - near)) * GUN_LEVEL);
    p.connect(wet).connect(echoIn);
    // Measured against recordings (tools/sound-sampler.cjs isolated): a real
    // boom is broadband rumble centered ~50–70 Hz with plenty at 150–400 Hz,
    // swelling over 30–50 ms, under a crack centered at 200–600 Hz.
    // the crack: instant, low-mid, a thump with body rather than a click
    const { crack, click, edge, boom, rumble, band, body, sub } = g;
    noise({ type: 'bandpass', f0: crack.f0 + crack.f0Dark * dark, f1: crack.f1, q: crack.q, attack: crack.attack, dur: crack.dur, vol: crack.vol * near, at, dest: p });
    noise({ f0: click.f0 + click.f0Sharp * sharp, f1: click.f1, attack: click.attack, dur: click.dur, vol: click.vol * near * sharp, at, dest: p });
    // a bright edge at 1–3 kHz: the part of the crack a phone speaker plays
    noise({ type: 'bandpass', f0: edge.f0 + edge.f0Sharp * sharp, q: edge.q, attack: edge.attack, dur: edge.dur, vol: edge.vol * near * sharp, at, dest: p });
    // the original gun sound: slowed white noise under a closing low-pass
    noise({ f0: boom.f0 + boom.f0Dark * dark, f1: boom.f1, attack: boom.attack, dur: boom.dur, vol: boom.vol * near, at, dest: p, rate: rand(boom.rate[0], boom.rate[1]) });
    // the rumble swells in over ~35 ms: deep brown noise, and a band at 150–400 Hz
    noise({ buf: brown, f0: rumble.f0 + rumble.f0Dark * dark, f1: rumble.f1, q: rumble.q, attack: rumble.attack, dur: rumble.dur, vol: rumble.vol * near, at, dest: p, rate: pitch });
    noise({ buf: brown, type: 'bandpass', f0: band.f0 * pitch, f1: band.f1, q: band.q, attack: band.attack, dur: band.dur, vol: band.vol * near, at, dest: p });
    // low-mid body at 300–600 Hz: what a small speaker plays of the boom
    noise({ type: 'bandpass', f0: (body.f0 + body.f0Dark * dark) * pitch, f1: body.f1, q: body.q, attack: body.attack, dur: body.dur, vol: body.vol * near, at, dest: p });
    // a little falling tone through the soft clipper, so a phone speaker
    // still hears the depth as overtones; kept low so it doesn't sound tonal
    {
      const t = ctx.currentTime + at;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(sub.f0 * pitch, t);
      osc.frequency.exponentialRampToValueAtTime(sub.f1 * pitch, t + sub.sweep);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(sub.vol * near, t + sub.attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + sub.dur);
      osc.connect(g).connect(panner(pan)).connect(shaper);
      osc.start(t);
      osc.stop(t + sub.dur + 0.05);
    }
  }

  // --- Canvas ------------------------------------------------------------
  /**
   * One snap of canvas: a slap of mid noise with a soft thump under it.
   * @param {number} vol @param {number} [at] @param {AudioNode} [dest]
   */
  function flap(vol, at = 0, dest = sfx) {
    // Measured against recordings of real sails: each slap builds over
    // 6–17 ms (an instant start sounds clicky; we use ~25 ms, softer, by
    // ear) and rings on, with much of its
    // body at 150–400 Hz. Everything below ~90 Hz is cut (see canvasOut), so
    // the deep sub-bass stays the guns' and the two never blur together.
    const out = canvasOut(dest);
    noise({ buf: brown, f0: rand(250, 400), f1: 120, attack: 0.03, swell: true, dur: rand(0.6, 0.8), vol: vol * 2.2, at, dest: out });
    noise({ type: 'bandpass', f0: rand(150, 300), f1: 120, q: 0.7, attack: 0.025, swell: true, dur: rand(0.35, 0.5), vol: vol * 4.5, at, dest: out });
    noise({ f0: 2500, f1: 800, attack: 0.02, swell: true, dur: 0.12, vol: vol * 1.6, at, dest: out });
    // the cloth itself: a hiss of canvas at 1.5–3 kHz
    noise({ type: 'bandpass', f0: rand(1500, 3000), q: 0.8, attack: 0.02, swell: true, dur: 0.3, vol: vol * 1.2, at, dest: out });
  }
  /**
   * Canvas sounds go out through a steep high-pass at ~90 Hz, a few octaves
   * clear of the guns' body (~50–60 Hz). @param {AudioNode} dest
   */
  function canvasOut(dest) {
    const a = filter('highpass', 90, 0.7), b = filter('highpass', 90, 0.7);
    a.connect(b).connect(dest);
    return a;
  }
  /**
   * The sail filling: one deep swell of a big spread of canvas taking the
   * wind, building over ~70 ms and rolling on for most of a second; its
   * weight at 100–250 Hz, above the guns.
   * @param {number} vol @param {number} [at]
   */
  function fill(vol, at = 0) {
    // Told apart from a gun by shape, which survives a small speaker that
    // plays neither one's deep bass: the fill swells in slowly (linear, ~90
    // ms) and rises in pitch as the canvas tightens, where a gun cracks in
    // instantly and falls; and it carries a hiss of cloth.
    const out = canvasOut(sfx);
    noise({ buf: brown, type: 'bandpass', f0: 100, f1: 250, sweep: 0.4, q: 0.7, attack: 0.09, swell: true, dur: 0.9, vol: vol * 3, at, dest: out });
    noise({ buf: brown, f0: 160, f1: 380, sweep: 0.4, attack: 0.09, swell: true, dur: 1.0, vol: vol * 1.3, at, dest: out });
    noise({ type: 'bandpass', f0: 1500, f1: 2800, sweep: 0.4, q: 0.8, attack: 0.25, swell: true, dur: 0.4, vol: vol * 0.5, at, dest: out });
  }

  // --- Gulls -------------------------------------------------------------
  /**
   * One gull cry: a sawtooth that leaps up and falls away, through a nasal
   * formant, with a fast wobble for the rasp. @param {number} at @param {number} dur
   * @param {number} f @param {number} vol @param {AudioNode} dest
   */
  function cry(at, dur, f, vol, dest) {
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f * 0.75, t);
    osc.frequency.exponentialRampToValueAtTime(f * 1.25, t + dur * 0.18);
    osc.frequency.exponentialRampToValueAtTime(f * 0.7, t + dur);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = rand(28, 40);
    const depth = gain(f * 0.04);
    lfo.connect(depth).connect(osc.frequency);
    const f1 = filter('bandpass', 2300, 2.5);
    const f2 = filter('peaking', 1100, 1.5);
    f2.gain.value = 8;
    const hp = filter('highpass', 600);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.12);
    g.gain.setValueAtTime(vol * 0.8, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(hp).connect(f1).connect(f2).connect(g).connect(dest);
    osc.start(t); lfo.start(t);
    osc.stop(t + dur + 0.02); lfo.stop(t + dur + 0.02);
  }
  /** A gull's call: a long cry or two, then shorter ones. @param {number} vol */
  function gull(vol) {
    const p = panner(rand(-0.8, 0.8));
    const air = filter('lowpass', 2500 + 3500 * vol);
    p.connect(air).connect(bedBus);
    const f = rand(750, 1000);
    let at = 0;
    const n = 1 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      const dur = i === 0 ? rand(0.35, 0.5) : rand(0.16, 0.26);
      cry(at, dur, f * (i === 0 ? 1 : rand(0.92, 1.02)), vol * (i === 0 ? 0.4 : 0.3), p);
      at += dur + rand(0.05, 0.12);
    }
  }

  // --- Surf --------------------------------------------------------------
  /** A wave breaking on the beach: rush in, crash, hiss away. @param {number} vol */
  function breaker(vol) {
    const p = panner(rand(-0.5, 0.5));
    p.connect(bedBus);
    const rise = rand(0.8, 1.4);
    const t = ctx.currentTime;
    // the wave building and curling over
    const src = ctx.createBufferSource();
    src.buffer = white;
    src.playbackRate.value = rand(0.8, 1);
    const f = filter('lowpass', 300, 0.6);
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(rand(2200, 3500), t + rise);
    f.frequency.exponentialRampToValueAtTime(900, t + rise + 3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * 0.7, t + rise);
    g.gain.exponentialRampToValueAtTime(vol * 0.25, t + rise + 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + rise + 3.5);
    src.connect(f).connect(g).connect(p);
    src.start(t, Math.random() * 2);
    src.stop(t + rise + 3.6);
    // the crash itself, and the fizz of foam running back
    noise({ buf: brown, f0: 400, f1: 100, attack: 0.05, dur: 0.9, vol: vol * 0.7, at: rise - 0.05, dest: p });
    noise({ type: 'highpass', f0: 2500, f1: 4500, attack: 0.4, dur: 2.2, vol: vol * 0.2, at: rise + 0.3, dest: p });
  }

  // --- The bed -------------------------------------------------------------
  // wind: broad noise whose band rises with wind speed, and two thin
  // whistles in the rigging that only come up in a strong breeze
  const windF = filter('bandpass', 400, 0.6);
  const windG = gain(0);
  loop(white).connect(windF).connect(windG).connect(bedBus);
  const whistles = [rand(700, 900), rand(1100, 1400)].map((f) => {
    const bp = filter('bandpass', f, 25);
    const g = gain(0);
    loop(white).connect(bp).connect(g).connect(bedBus);
    return { bp, g, f };
  });
  // the sea: a low roar that swells and falls
  const seaF = filter('lowpass', 350, 0.5);
  const seaG = gain(0);
  loop(brown).connect(seaF).connect(seaG).connect(bedBus);
  const seaHiss = filter('bandpass', 1200, 0.4);
  const seaHissG = gain(0);
  loop(white).connect(seaHiss).connect(seaHissG).connect(bedBus);
  // water rushing past your hull, louder as you make way
  const washF = filter('bandpass', 700, 0.7);
  const washG = gain(0);
  loop(white).connect(washF).connect(washG).connect(bedBus);
  // a steady low surf roar under the breakers when you're near shore
  const roarF = filter('lowpass', 600, 0.5);
  const roarG = gain(0);
  loop(brown).connect(roarF).connect(roarG).connect(bedBus);

  let bedTime = -1;
  let gust = 0, gustTarget = 0, gustNext = 0;
  let swell = Math.random() * 6.28;
  let lap = Math.random() * 6.28;
  let nextFlap = 0, nextBreaker = 0, nextGull = 0;
  let flapSecond = false; // the next slap is the snap-back of a double
  /** @param {AudioParam} p @param {number} v */
  const glide = (p, v, tc = 0.15) => p.setTargetAtTime(v, ctx.currentTime, tc);

  /**
   * Call every frame (or often): moves the bed to follow the state, and
   * schedules the flaps, breakers and gulls that come and go.
   * @param {Bed} s
   */
  function bed(s) {
    const now = ctx.currentTime;
    const dt = bedTime < 0 ? 0 : Math.min(0.25, now - bedTime);
    bedTime = now;
    glide(bedBus.gain, s.level * P.bed.level, 0.4);
    if (s.level <= 0.001 && bedBus.gain.value < 0.002) return;

    const w = clamp01((s.wind - 6) / 16); // 0 at 6 kts … 1 at 22
    // gusts: wander toward a new strength every second or three
    if (now >= gustNext) { gustTarget = rand(-0.25, 0.35); gustNext = now + rand(0.8, 3); }
    gust += (gustTarget - gust) * Math.min(1, dt * 1.5);
    const wg = clamp01(w + gust * (0.4 + 0.6 * w));
    glide(windF.frequency, 250 + 900 * wg, 0.3);
    glide(windG.gain, 0.05 + 0.25 * wg, 0.3);
    for (const [i, wh] of whistles.entries()) {
      glide(wh.bp.frequency, wh.f * (1 + 0.15 * gust + 0.03 * i), 0.4);
      glide(wh.g.gain, 0.5 * Math.max(0, wg - 0.45) ** 2 * (i ? 0.6 : 1), 0.4);
    }

    // the sea swells on a slow cycle, bigger in more wind
    swell += dt * (2 * Math.PI / 8.5);
    const sw = 0.5 + 0.5 * Math.sin(swell) * Math.sin(swell * 0.37 + 1);
    glide(seaG.gain, (0.16 + 0.16 * w) * (0.55 + 0.45 * sw), 0.3);
    glide(seaF.frequency, 250 + 250 * sw + 200 * w, 0.3);
    glide(seaHissG.gain, (0.01 + 0.03 * w) * (0.4 + 0.6 * sw), 0.3);

    // wash past the hull, slapping on a shorter cycle
    const v = clamp01(s.speed / 12);
    lap += dt * (2 * Math.PI / rand(1.3, 1.7));
    glide(washG.gain, 0.16 * Math.sqrt(v) * (0.7 + 0.3 * Math.sin(lap)), 0.12);
    glide(washF.frequency, 500 + 900 * v, 0.3);

    // surf: louder as the shore comes near, gone beyond ~350 m
    const sh = Number.isFinite(s.shore) ? clamp01(1 - (s.shore - 25) / 330) : 0;
    glide(roarG.gain, 0.25 * sh * sh, 0.5);
    if (sh > 0.02 && now >= nextBreaker) {
      breaker(0.15 + 0.85 * sh * sh);
      nextBreaker = now + rand(5, 9);
    }
    if (sh <= 0.02) nextBreaker = Math.max(nextBreaker, now + rand(0.5, 3));
    // gulls, only near land, now and then
    if (sh > 0.15 && now >= nextGull) {
      if (nextGull > 0) gull(0.3 + 0.7 * sh);
      nextGull = now + rand(4, 14) / (0.4 + sh);
    }
    if (sh <= 0.15) nextGull = 0;

    // a luffing sail: irregular snaps, faster and harder the more it shakes
    if (s.luff > 0.05) {
      if (nextFlap < now) { nextFlap = now + rand(0, 0.1); flapSecond = false; }
      // a double slap (the canvas snapping back on itself), then a pause:
      // ~4–5 slaps in 2 s, in a rhythm unlike a broadside's steady beat
      while (nextFlap < now + 0.1) {
        const v = 0.7 * (0.2 + 0.4 * s.luff) * (0.5 + 0.5 * w) * rand(0.8, 1); // ~3 dB under the guns' peaks
        flap(flapSecond ? v * 0.65 : v, nextFlap - now, bedBus);
        nextFlap += flapSecond ? rand(0.6, 0.9) / (0.6 + 0.4 * s.luff) : rand(0.1, 0.15);
        flapSecond = !flapSecond;
      }
    }
  }

  return {
    bed,
    /** One gun firing: your own at 0 meters, the other ship's at her distance. @param {number} dist @param {number} [pan] */
    gun,
    /** A ball striking timber. */
    hit() {
      const { crack, thud, knock } = P.hit;
      noise({ type: 'bandpass', ...crack });
      noise({ buf: brown, ...thud });
      toneOf(knock);
    },
    splash() {
      noise({ ...P.splash });
    },
    /** Striking a rock hard enough to lose crew: a crunch of timber. */
    crunch() {
      const { crack, thud, groan } = P.crunch;
      noise({ ...crack });
      noise({ buf: brown, ...thud });
      toneOf(groan);
    },
    bump() {
      toneOf(P.bump);
    },
    /** Sail set at the start: one fill. */
    setSail() { fill(0.6); },
    /** A wind shift: the sail spills its wind (a double slap, then one more) and fills on the new one. */
    shift() {
      // a double slap, a pause, one more, then the fill
      flap(0.35 * rand(0.9, 1), 0);
      const two = rand(0.1, 0.15);
      flap(0.23 * rand(0.9, 1), two);
      const three = two + rand(0.5, 0.65);
      flap(0.25 * rand(0.9, 1), three);
      fill(0.45, three + rand(0.35, 0.45));
    },
    /** @param {boolean} won */
    end(won) {
      const p = P.end;
      const root = won ? p.rootWon : p.rootLost;
      const steps = won ? p.won : p.lost;
      steps.forEach((m, i) => tone(wave(p.wave), root * m, root * m, p.dur, p.vol, i * p.step));
    },
    go() { toneOf(P.go); },
    count() { toneOf(P.count); },
  };
}

export function createAudio() {
  const page = createPageAudio({ key: 'wooden-ships-muted', volume: VOLUME, make: createSynth });
  const on = () => page.on();
  let bedAt = -1;

  return {
    unlock: page.unlock,
    get muted() { return page.muted; },
    setMuted(/** @type {boolean} */ m) { page.setMuted(m); },
    /** @param {import('./audio.js').Bed} s */
    bed(s) {
      const { ctx, synth } = page;
      if (!ctx || !synth || ctx.state !== 'running') return;
      // about 20 times a second is plenty, and keeps the queue of parameter changes short
      if (ctx.currentTime - bedAt < 0.05) return;
      bedAt = ctx.currentTime;
      synth.bed(page.muted ? { ...s, level: 0 } : s);
    },
    /** @param {number} dist @param {number} [pan] */
    gun(dist, pan) { on()?.gun(dist, pan); },
    hit() { on()?.hit(); },
    splash() { on()?.splash(); },
    crunch() { on()?.crunch(); },
    bump() { on()?.bump(); },
    setSail() { on()?.setSail(); },
    shift() { on()?.shift(); },
    /** @param {boolean} won */
    end(won) { on()?.end(won); },
    go() { on()?.go(); },
    count() { on()?.count(); },
  };
}
