// Renders Dot Swarm's synthesized sound to WAV files, to listen to sound
// changes or to check that a refactor of src/audio.js left them alone: each
// scene calls createAudio()'s sounds at set moments through an
// OfflineAudioContext in headless Chromium (a stub makes the page's
// AudioContext that offline one).
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: [SEED=n] [COMPARE=<dir>] node dot-swarm/tools/sound-sampler.cjs <dir> [scene ...]
//
// Math.random is seeded per scene (SEED, default 1; SEED=random for the real
// one), so a scene renders to the same samples, give or take float noise in
// the audio engine (about 1 LSB of 16-bit). COMPARE=<dir> compares each
// render with an earlier one, allowing it to arrive a few ms late (the shared
// chain's compressor looks ahead 6 ms): it reports that delay, the largest
// sample difference at it and the change in level, and the run fails if either
// is out of tolerance (see TOLERANCE_* below).
//
// The stub reports the context as running, so this can't see a sound dropped
// because a real context isn't (Safari while suspended or interrupted).
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/dot-swarm/';
const [dir = 'sound-samples', ...only] = process.argv.slice(2);
const SEED = process.env.SEED === 'random' ? null : Number(process.env.SEED ?? 1);
const COMPARE = process.env.COMPARE;
if (COMPARE && SEED === null) { console.error('COMPARE needs a seed: leave SEED unset or give a number'); process.exit(2); }
// A render may differ from the reference by 2 LSB of 16-bit samples, or 0.05%
// of the reference's peak if that is more (a gain such as VOLUME is rounded), and by
// 0.1 dB in level.
const TOLERANCE_LSB = 2, TOLERANCE_REL = 0.0005, TOLERANCE_DB = 0.1;
let failed = false;

// Each scene: seconds long and events [t, name, ...args], as main.js calls them.
const SCENES = {
  // a kill or two, then a big tick of kills, then hits for each side
  fight: {
    secs: 6,
    events: [
      [0.3, 'kills', 1], [0.8, 'kills', 2], [1.3, 'kills', 3], [1.8, 'kills', 12],
      [2.5, 'hit', 0], [2.8, 'hit', 1], [3.1, 'hit', 0], [3.4, 'hit', 1],
      [4, 'kills', 40], [4.1, 'kills', 40], [4.2, 'kills', 40],
    ],
  },
  // captures for each side, then each side's win
  captures: {
    secs: 9,
    events: [[0.3, 'capture', 0], [1.5, 'capture', 1], [3, 'win', 0], [6, 'win', 1]],
  },
  // the countdown and the go
  countdown: {
    secs: 4,
    events: [[0.3, 'count'], [1.3, 'count'], [2.3, 'count'], [3.1, 'go']],
  },
};

/**
 * Compares two of this tool's WAVs, allowing the second to be a little later
 * than the first (the shared output chain's compressor looks ahead 6 ms, so
 * the same sound arrives about 264 samples late): finds the delay that fits
 * best, then reports the largest sample difference there and the change in
 * level, and the reference's peak (its tolerance scales with it). @param {Buffer} a the new render @param {Buffer} b the reference
 */
function compareWavs(a, b) {
  if (a.length !== b.length) return null;
  const n = (a.length - 44) >> 1;
  const x = new Int16Array(n), y = new Int16Array(n);
  for (let i = 0; i < n; i++) { x[i] = a.readInt16LE(44 + i * 2); y[i] = b.readInt16LE(44 + i * 2); }
  // interleaved stereo: a delay is a whole number of frames, so 2 samples per frame
  let best = { lag: 0, err: Infinity };
  for (let lag = 0; lag <= 1024; lag += 2) {
    let err = 0;
    for (let i = lag; i < n; i++) { const d = x[i] - y[i - lag]; err += d * d; }
    err /= n - lag;
    if (err < best.err) best = { lag, err };
  }
  let max = 0, sx = 0, sy = 0, refPeak = 0;
  for (let i = best.lag; i < n; i++) {
    max = Math.max(max, Math.abs(x[i] - y[i - best.lag]));
    refPeak = Math.max(refPeak, Math.abs(y[i - best.lag]));
    sx += x[i] * x[i]; sy += y[i - best.lag] * y[i - best.lag];
  }
  return { max, refPeak, db: sx > 0 && sy > 0 ? 10 * Math.log10(sx / sy) : 0, lag: best.lag / 2 };
}

(async () => {
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch();
  for (const [name, scene] of Object.entries(SCENES)) {
    if (only.length && !only.includes(name)) continue;
    // A fresh page per scene, so nothing carries over between scenes.
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page error:', e.message));
    // A blank page at the game's URL, so ./src/audio.js still resolves but
    // main.js doesn't run and draw from the seeded Math.random.
    await page.route('**/index.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>sampler</title>' }));
    await page.goto(BASE + 'index.html');
    const b64 = await page.evaluate(async ({ secs, events, seed }) => {
      // seeded here and again after unlock(), which can spend random numbers
      // of its own: the sounds should draw the same ones either way
      const reseed = () => {
        if (seed === null) return;
        let a = seed >>> 0;
        Math.random = () => {
          a = (a + 0x6D2B79F5) >>> 0;
          let t = a;
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      };
      reseed();
      const sr = 44100;
      const ctx = new OfflineAudioContext(2, sr * secs, sr);
      // the page's AudioContext is this offline one, reporting itself as running
      Object.defineProperty(ctx, 'state', { get: () => 'running' });
      window.AudioContext = /** @type {any} */ (function () { return ctx; });
      const { createAudio } = await import('./src/audio.js');
      const audio = createAudio();
      audio.unlock();
      reseed();
      const pending = events.slice().sort((a, b) => a[0] - b[0]);
      const frame = 1 / 60;
      for (let i = 0; i * frame < secs - frame; i++) {
        const t = i * frame;
        ctx.suspend(t).then(() => {
          while (pending.length && pending[0][0] < t + frame) {
            const [, ev, ...args] = pending.shift();
            audio[ev](...args);
          }
          ctx.resume();
        });
      }
      const buf = await ctx.startRendering();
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
    }, { secs: scene.secs, events: scene.events, seed: SEED });
    await page.close();
    const wav = path.join(dir, `${name}.wav`);
    const wavBytes = Buffer.from(b64.wav, 'base64');
    fs.writeFileSync(wav, wavBytes);
    let note = `peak ${b64.peak.toFixed(3)}${b64.peak > 1 ? ' (CLIPPED)' : ''}`;
    if (COMPARE) {
      const ref = path.join(COMPARE, `${name}.wav`);
      const d = fs.existsSync(ref) ? compareWavs(wavBytes, fs.readFileSync(ref)) : null;
      const off = d !== null && (d.max > Math.max(TOLERANCE_LSB, TOLERANCE_REL * d.refPeak) || Math.abs(d.db) > TOLERANCE_DB);
      note += d === null ? ', COMPARE: no matching render'
        : `, delay ${d.lag} samples, max diff ${d.max} LSB, level ${d.db >= 0 ? '+' : ''}${d.db.toFixed(2)} dB${off ? ' (DIFFERS)' : ''}`;
      if (d === null || off) failed = true;
    }
    console.log(`${name}: ${wav} (${scene.secs} s, ${note})`);
  }
  await browser.close();
  if (failed) { console.error(`differs from ${COMPARE}`); process.exit(1); }
})();
