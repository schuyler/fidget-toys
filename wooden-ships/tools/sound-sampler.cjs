// Renders Wooden Ships' synthesized sound to audio files, for listening to
// sound changes without playing a game: each scene drives src/audio.js the
// way main.js does (bed state every frame, one-off sounds at set moments)
// through an OfflineAudioContext in headless Chromium.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions). ffmpeg, if
// present, adds an .mp3 of each scene beside the .wav.
// Usage: node wooden-ships/tools/sound-sampler.cjs <dir> [scene ...]
//
// Math.random is seeded per scene (SEED=<n>, default 1; SEED=random for the
// real one), so a scene renders to the same samples, give or take float noise
// in the audio engine (about 1 LSB of 16-bit). That makes a refactor of
// src/audio.js checkable: render before into one directory, then after with
// COMPARE=<that directory>; each scene reports its largest sample difference
// and the run fails above 2 LSB. It holds only while the order of Math.random
// calls is unchanged, e.g. the noise buffers built in createSynth: a change
// that reorders them changes every sample.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/wooden-ships/';
const [dir = 'sound-samples', ...only] = process.argv.slice(2);
const SEED = process.env.SEED === 'random' ? null : Number(process.env.SEED ?? 1);
const COMPARE = process.env.COMPARE;
if (COMPARE && SEED === null) { console.error('COMPARE needs a seed: leave SEED unset or give a number'); process.exit(2); }
const TOLERANCE = 2; // LSB of 16-bit samples
let failed = false;

/** Largest sample difference between two of this tool's WAVs (null if the lengths differ). @param {Buffer} a @param {Buffer} b */
function maxDiff(a, b) {
  if (a.length !== b.length) return null;
  let m = 0;
  for (let i = 44; i + 1 < a.length; i += 2) m = Math.max(m, Math.abs(a.readInt16LE(i) - b.readInt16LE(i)));
  return m;
}

// Each scene: seconds long, the bed at time t, and one-off events.
// bed: { wind, speed, luff, shore, level }; events: [t, name, ...args].
// Broadsides here fire 0.4 s a gun: the slower ripple the sound is designed
// for (the game's ripple is still 0.1 s until that gameplay change lands).
const SCENES = {
  // your broadside, then the other ship's at 300 m and at 700 m, over a quiet sea
  cannon: {
    secs: 14,
    bed: () => ({ wind: 10, speed: 6, luff: 0, shore: Infinity, level: 0.6 }),
    events: [
      ...[0, 1, 2, 3].map((i) => [0.5 + i * 0.4, 'gun', 0, 0]),
      ...[0, 1, 2, 3].map((i) => [4.5 + i * 0.4, 'gun', 300, 0.4]),
      ...[0, 1, 2, 3].map((i) => [9 + i * 0.4, 'gun', 700, -0.5]),
    ],
  },
  // the old gun (before this change) and then the new one, a broadside each
  'cannon-before-after': {
    secs: 8,
    bed: () => ({ wind: 10, speed: 0, luff: 0, shore: Infinity, level: 0 }),
    events: [
      ...[0, 1, 2, 3].map((i) => [0.5 + i * 0.1, 'oldBoom']),
      ...[0, 1, 2, 3].map((i) => [4 + i * 0.1, 'gun', 0, 0]),
    ],
  },
  // broadsides with the guns further apart than the game's 0.1 s: 0.33, 0.4
  // and 0.5 s (1.0, 1.2 and 1.5 s first gun to last), for choosing a ripple
  'cannon-spaced': {
    secs: 13,
    bed: () => ({ wind: 10, speed: 6, luff: 0, shore: Infinity, level: 0.6 }),
    events: [
      ...[0, 1, 2, 3].map((i) => [0.5 + i * 0.33, 'gun', 0, 0]),
      ...[0, 1, 2, 3].map((i) => [4.5 + i * 0.4, 'gun', 0, 0]),
      ...[0, 1, 2, 3].map((i) => [8.5 + i * 0.5, 'gun', 0, 0]),
    ],
  },
  // the one-off sounds alone, with no bed, for measuring against recordings:
  // your gun, the other ship's at 300 m, a wind shift's flogging, sail set
  isolated: {
    secs: 13,
    bed: () => ({ wind: 12, speed: 0, luff: 0, shore: Infinity, level: 0 }),
    events: [[0.5, 'gun', 0, 0], [4, 'gun', 300, 0], [7, 'shift'], [10, 'setSail']],
  },
  // a gun and a sail fill, twice each, for telling them apart
  'gun-vs-fill': {
    secs: 10,
    bed: () => ({ wind: 12, speed: 0, luff: 0, shore: Infinity, level: 0 }),
    events: [[0.5, 'gun', 0, 0], [3, 'setSail'], [5.5, 'gun', 0, 0], [8, 'setSail']],
  },
  // the wind rising from 8 to 20 knots, your ship gathering way with it
  wind: {
    secs: 24,
    bed: (t) => ({ wind: 8 + 12 * Math.min(1, t / 20), speed: 3 + 8 * Math.min(1, t / 20), luff: 0, shore: Infinity, level: 1 }),
    events: [],
  },
  // sail set, a wind shift, then in irons (luffing) and bearing away again
  sails: {
    secs: 22,
    bed: (t) => ({ wind: 12, speed: t < 10 ? Math.min(8, t) : t < 16 ? Math.max(0.5, 8 - (t - 10) * 2) : (t - 16) * 1.3, luff: t > 10 && t < 16 ? Math.min(1, (t - 10) / 1.5) : 0, shore: Infinity, level: 1 }),
    events: [[0.5, 'setSail'], [5, 'shift']],
  },
  // sailing in toward an island and out again: surf and gulls
  shore: {
    secs: 40,
    bed: (t) => ({ wind: 12, speed: 6, luff: 0, shore: 30 + 370 * Math.abs(t - 20) / 20, level: 1 }),
    events: [],
  },
  // a bit of everything
  mix: {
    secs: 30,
    bed: (t) => ({ wind: 15, speed: 8, luff: t > 21 && t < 25 ? 0.7 : 0, shore: 120 + 100 * Math.sin(t / 5), level: 1 }),
    events: [
      [0.3, 'setSail'],
      ...[0, 1, 2, 3].map((i) => [6 + i * 0.4, 'gun', 0, 0]),
      ...[0, 1, 2, 3].map((i) => [10 + i * 0.4, 'gun', 400, 0.3]),
      [10.5, 'splash'], [11.2, 'hit'], [11.3, 'hit'],
      [16, 'shift'],
    ],
  },
};

(async () => {
  fs.mkdirSync(dir, { recursive: true });
  const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
  const browser = await chromium.launch();
  for (const [name, scene] of Object.entries(SCENES)) {
    if (only.length && !only.includes(name)) continue;
    // A fresh page per scene: scenes sharing one page rendered `shore`
    // differently from run to run (about a third of full runs, old code too)
    // even with each scene reseeded. The cause isn't known; fresh pages made
    // it stop (every full run since matched).
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page error:', e.message));
    // A blank page at the game's URL, so ./src/audio.js still resolves but
    // main.js doesn't run: its frame loop would draw from the seeded
    // Math.random between awaits and change every scene's samples.
    await page.route('**/index.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>sampler</title>' }));
    await page.goto(BASE + 'index.html');
    const b64 = await page.evaluate(async ({ secs, bedSrc, events, seed }) => {
      if (seed !== null) {
        // mulberry32: a small seeded generator, replacing Math.random for this scene
        let a = seed >>> 0;
        Math.random = () => {
          a = (a + 0x6D2B79F5) >>> 0;
          let t = a;
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }
      const { createSynth } = await import('./src/audio.js');
      const sr = 44100;
      const ctx = new OfflineAudioContext(2, sr * secs, sr);
      const master = ctx.createGain();
      master.gain.value = 0.7; // as createAudio
      master.connect(ctx.destination);
      const synth = createSynth(ctx, master);
      // the gun as it was before the new sound, for comparison
      const white = ctx.createBuffer(1, sr, sr);
      white.getChannelData(0).forEach((_, i, d) => { d[i] = Math.random() * 2 - 1; });
      const oldBoom = () => {
        const t = ctx.currentTime;
        const src = ctx.createBufferSource(); src.buffer = white; src.playbackRate.value = 0.5 + Math.random() * 0.3;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass';
        f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(180, t + 0.5);
        const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        src.connect(f).connect(g).connect(master); src.start(t, Math.random() * 0.5); src.stop(t + 0.55);
        const osc = ctx.createOscillator(); const og = ctx.createGain();
        osc.frequency.setValueAtTime(90, t); osc.frequency.exponentialRampToValueAtTime(40, t + 0.25);
        og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.25, t + 0.005); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
        osc.connect(og).connect(master); osc.start(t); osc.stop(t + 0.27);
      };
      const bed = new Function(`return (${bedSrc})`)();
      const frame = 1 / 30;
      const pending = events.slice().sort((a, b) => a[0] - b[0]);
      for (let i = 0; i * frame < secs - frame; i++) {
        const t = i * frame;
        ctx.suspend(t).then(() => {
          synth.bed(bed(t));
          while (pending.length && pending[0][0] < t + frame) {
            const [, ev, ...args] = /** @type {any[]} */ (pending.shift());
            if (ev === 'oldBoom') oldBoom(); else synth[ev](...args);
          }
          ctx.resume();
        });
      }
      const buf = await ctx.startRendering();
      // 16-bit stereo WAV, peak-limited so a loud scene doesn't wrap round
      const n = buf.length, L = buf.getChannelData(0), R = buf.getChannelData(1);
      const out = new DataView(new ArrayBuffer(44 + n * 4));
      const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
      str(0, 'RIFF'); out.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt ');
      out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
      out.setUint32(24, sr, true); out.setUint32(28, sr * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true);
      str(36, 'data'); out.setUint32(40, n * 4, true);
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
      for (let i = 0; i < n; i++) {
        out.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
        out.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
      }
      const bytes = new Uint8Array(out.buffer);
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { wav: btoa(s), peak };
    }, { secs: scene.secs, bedSrc: scene.bed.toString(), events: scene.events, seed: SEED });
    await page.close();
    const wav = path.join(dir, `${name}.wav`);
    const wavBytes = Buffer.from(b64.wav, 'base64');
    fs.writeFileSync(wav, wavBytes);
    let note = `peak ${b64.peak.toFixed(2)}${b64.peak > 1 ? ' (CLIPPED)' : ''}`;
    if (COMPARE) {
      const ref = path.join(COMPARE, `${name}.wav`);
      const d = fs.existsSync(ref) ? maxDiff(wavBytes, fs.readFileSync(ref)) : null;
      note += d === null ? ', COMPARE: no matching render' : `, max diff ${d} LSB${d > TOLERANCE ? ' (DIFFERS)' : ''}`;
      if (d === null || d > TOLERANCE) failed = true;
    }
    if (hasFfmpeg) {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-b:a', '160k', wav.replace(/\.wav$/, '.mp3')]);
      note += ', + mp3';
    }
    console.log(`${name}: ${wav} (${scene.secs} s, ${note})`);
  }
  await browser.close();
  if (failed) { console.error(`differs from ${COMPARE}`); process.exit(1); }
})();
