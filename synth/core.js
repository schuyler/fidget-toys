// @ts-check
// Shared Web Audio building blocks for the toys' synthesized sound (no
// assets): noise buffers, small node helpers, a noise burst and a tone
// through an envelope, and the output buses every game's sound goes
// through: a limiter, a room echo, and a bed bus that one-off sounds can
// duck. A game's audio.js builds its own sounds on top. Presentation only:
// nothing here touches a game's state.
//
// Works on any BaseAudioContext, so a sampler can render offline. The noise
// buffers (white, brown) and the echo are built on first use, since a game
// that only plays tones shouldn't pay for them (about 1.8 MB and a few tens
// of ms on a phone's first tap). Each draws from Math.random as it is built,
// and the samplers (wooden-ships/tools/sound-sampler.cjs and
// dot-swarm/tools/sound-sampler.cjs) seed Math.random and compare renders, so
// the order they are built in is part of a game's sound: Wooden Ships reads
// `white`, `brown` and `echoIn` in that order when it is created, as it
// always built them. Changing that order changes every sample.
//
// So take only what a game uses: destructure the returned object. Spreading
// it ({...core}), or listing its keys, reads all three and builds them.

/**
 * @param {BaseAudioContext} ctx
 * @param {AudioNode} out
 */
export function createCore(ctx, out) {
  const sr = ctx.sampleRate;
  const rand = (/** @type {number} */ a, /** @type {number} */ b) => a + Math.random() * (b - a);
  const clamp01 = (/** @type {number} */ x) => Math.max(0, Math.min(1, x));

  // --- Noise -------------------------------------------------------------
  /** @param {number} secs @param {(i: number, white: number) => number} fn */
  function noiseBuffer(secs, fn) {
    const b = ctx.createBuffer(1, Math.round(sr * secs), sr);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = fn(i, Math.random() * 2 - 1);
    // normalize, so every color comes out at the same peak
    let peak = 0;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) for (let i = 0; i < d.length; i++) d[i] /= peak;
    return b;
  }
  /** @type {AudioBuffer|null} */
  let whiteBuf = null;
  /** @type {AudioBuffer|null} */
  let brownBuf = null;
  const getWhite = () => (whiteBuf ??= noiseBuffer(3, (_i, w) => w));
  // brown: integrated white, leaky so it doesn't wander off; all rumble
  let last = 0;
  const getBrown = () => (brownBuf ??= noiseBuffer(3, (_i, w) => (last = (last + 0.02 * w) * 0.997)));

  /** A looping noise source, started at a random point so layers don't line up. @param {AudioBuffer} buf */
  function loop(buf) {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(0, Math.random() * buf.duration);
    return s;
  }
  /** @param {BiquadFilterType} type @param {number} freq @param {number} [q] */
  function filter(type, freq, q = 0.707) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }
  /** @param {number} v */
  function gain(v) {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  }
  /** @param {number} p -1 left … 1 right */
  function panner(p) {
    if (!ctx.createStereoPanner) return gain(1);
    const n = ctx.createStereoPanner();
    n.pan.value = Math.max(-1, Math.min(1, p));
    return n;
  }

  // --- Buses -------------------------------------------------------------
  // Everything goes through a compressor so loud sounds on top of a bed
  // don't clip. The bed has its own gain so menus can fade it out, and an
  // echo (a generated room: a couple of seconds of decaying, darkening
  // noise) can give a sound a roll across open space.
  const comp = ctx.createDynamicsCompressor();
  // a safety limiter, not a leveler: compressing harder turned a whole
  // Wooden Ships broadside's mix down ~8 dB (mostly on the guns' sub-bass),
  // canceling the ducking and burying the part of the boom a small speaker
  // plays. Note the compressor also applies its own automatic make-up gain
  // (the Web Audio spec requires one), about 1.343 for these settings, and
  // delays what passes through it by its 6 ms lookahead.
  comp.threshold.value = -6;
  comp.knee.value = 4;
  comp.ratio.value = 12;
  comp.attack.value = 0.001;
  comp.release.value = 0.2;
  // headroom: everything comes in ~4.4 dB down, so loud sounds pass under
  // the limiter rather than being flattened by it, and goes back up after
  const trim = gain(0.6);
  trim.connect(comp);
  const makeup = gain(1.25);
  comp.connect(makeup).connect(out);
  const sfx = gain(1);
  sfx.connect(trim);
  const bedBus = gain(0);
  // the bed's rumble below ~60 Hz is felt more than heard, and muddies the
  // one-off sounds
  const bedHp = filter('highpass', 60);
  // ducking: a loud one-off (a gun) drops the bed for a moment, so it sits on
  // top of the bed even on a small speaker that can't play its bass
  const duck = gain(1);
  bedBus.connect(duck).connect(bedHp).connect(trim);
  /** Duck the bed at `at` seconds from now, to `floor` (0–1) of its level. @param {number} at @param {number} floor */
  function duckBed(at, floor) {
    const t = ctx.currentTime + at;
    duck.gain.cancelScheduledValues(t);
    duck.gain.setTargetAtTime(floor, t, 0.008);
    duck.gain.setTargetAtTime(1, t + 0.15, 0.25); // back over ~three quarters of a second
  }
  /** @type {GainNode|null} */
  let echoSend = null;
  /** The echo's input: send a sound here, at some level, for its roll. Built on first use. */
  const getEchoIn = () => {
    if (echoSend) return echoSend;
    const echo = ctx.createConvolver();
    {
      const len = Math.round(sr * 1.8);
      const ir = ctx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          // a gap, then a wash of reflections that fades and loses its top
          const env = t < 0.04 ? 0 : Math.exp(-t * 3.2);
          const k = 0.7 * Math.exp(-t * 1.5) + 0.1; // brighter early, as real tails keep some 150 Hz–1 kHz
          lp += k * (Math.random() * 2 - 1 - lp);
          d[i] = lp * env;
        }
      }
      echo.buffer = ir;
    }
    echoSend = gain(0.5);
    echoSend.connect(echo).connect(sfx);
    return echoSend;
  };

  // --- One-off building blocks -----------------------------------------------
  /**
   * A burst of noise through a filter whose cutoff sweeps, with an envelope.
   * @param {{ buf?: AudioBuffer, type?: BiquadFilterType, f0: number, f1?: number, q?: number,
   *   attack?: number, dur: number, vol: number, at?: number, dest?: AudioNode, rate?: number, swell?: boolean, sweep?: number }} o
   *   sweep: seconds the cutoff takes to go from f0 to f1 (default: dur)
   *   swell: rise linearly in amplitude, so the attack is heard as a swell (an
   *   exponential rise does its last 12 dB in the final ~15% of the attack)
   */
  function noise(o) {
    const t = ctx.currentTime + (o.at ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = o.buf ?? getWhite();
    src.playbackRate.value = o.rate ?? 1;
    const f = filter(o.type ?? 'lowpass', o.f0, o.q);
    if (o.f1 && o.f1 !== o.f0) f.frequency.exponentialRampToValueAtTime(o.f1, t + (o.sweep ?? o.dur));
    const g = ctx.createGain();
    const a = o.attack ?? 0.003;
    g.gain.setValueAtTime(0.0001, t);
    if (o.swell) g.gain.linearRampToValueAtTime(Math.max(0.0002, o.vol), t + a);
    else g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.vol), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + o.dur);
    src.connect(f).connect(g).connect(o.dest ?? sfx);
    src.start(t, Math.random() * (src.buffer.duration - 0.5));
    src.stop(t + a + o.dur + 0.05);
    return g;
  }
  /**
   * @param {OscillatorType} type @param {number} f0 @param {number} f1
   * @param {number} dur seconds @param {number} vol @param {number} [at] @param {AudioNode} [dest]
   */
  function tone(type, f0, f1, dur, vol, at = 0, dest = sfx) {
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  return {
    ctx, sr, rand, clamp01, noiseBuffer, loop, filter, gain, panner,
    noise, tone, sfx, bedBus, duckBed,
    get white() { return getWhite(); },
    get brown() { return getBrown(); },
    get echoIn() { return getEchoIn(); },
  };
}
