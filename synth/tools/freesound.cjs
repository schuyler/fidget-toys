// Finds reference recordings on Freesound (freesound.org) for designing a
// synthesized sound, downloads their previews and draws their spectrograms.
// References only: the toys ship no recorded sound.
//
// The API key: in a Claude Code cloud session it is a network secret on the
// environment, added to requests to freesound.org by the proxy (the key is
// never in the session); elsewhere, set FREESOUND_KEY. Requests go through
// curl, which uses the session's proxy.
//
// Usage:
//   node synth/tools/freesound.cjs search "<keywords>" [count]   list matches (CC0 and CC-BY first)
//   node synth/tools/freesound.cjs get <id> [dir]                preview MP3, info JSON and a spectrogram PNG
// Previews are 128 kb/s MP3s: little above ~16 kHz survives, so don't read
// the top of their spectrograms. Each info JSON keeps the license and author
// for attribution.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const API = 'https://freesound.org/apiv2';
// Freesound's analysis values come as plain fields: brightness, hardness and
// depth on a 0–100 scale, spectral_centroid in Hz, loudness in LUFS
const ANALYSIS = ['brightness', 'hardness', 'depth', 'spectral_centroid', 'loudness'];
const FIELDS = ['id,name,username,license,duration,tags,previews,url', ...ANALYSIS].join(',');
/** @param {any} s */
const analysisOf = (s) => Object.fromEntries(ANALYSIS.filter((k) => s[k] != null).map((k) => [k, s[k]]));

/** @param {string} url */
function getJson(url) {
  const args = ['-sS', '--fail-with-body', '--max-time', '30'];
  if (process.env.FREESOUND_KEY) args.push('-H', `Authorization: Token ${process.env.FREESOUND_KEY}`);
  const out = execFileSync('curl', [...args, url], { encoding: 'utf8' });
  return JSON.parse(out);
}
/** @param {string} url @param {string} file */
function download(url, file) {
  execFileSync('curl', ['-sSL', '--fail', '--max-time', '60', '-o', file, url]);
}
/** A short license name from Freesound's license URL. @param {string} url */
const license = (url) => (/zero/.test(url) ? 'CC0' : /by-nc/.test(url) ? 'CC-BY-NC' : /by\//.test(url) ? 'CC-BY' : /sampling/.test(url) ? 'Sampling+' : url);

/**
 * Draws a spectrogram with a log frequency axis, as the workshop's scope
 * does, so a reference and a render read the same way.
 * @param {string} audio @param {string} png
 */
function spectrogram(audio, png) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', audio, '-lavfi',
    'aformat=channel_layouts=mono,showspectrumpic=s=1024x384:fscale=log:scale=log:legend=1:color=viridis', png]);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'search') {
  const [query, count = '15'] = rest;
  if (!query) { console.error('search needs keywords'); process.exit(2); }
  const q = new URLSearchParams({ query, fields: FIELDS, page_size: count, sort: 'score' });
  const res = getJson(`${API}/search/text/?${q}`);
  console.log(`${res.count} matches for "${query}"`);
  for (const s of res.results) {
    const a = analysisOf(s);
    const traits = [a.brightness != null && `bright ${Math.round(a.brightness)}`, a.depth != null && `depth ${Math.round(a.depth)}`, a.hardness != null && `hard ${Math.round(a.hardness)}`, a.spectral_centroid != null && `centroid ${Math.round(a.spectral_centroid)} Hz`].filter(Boolean).join(', ');
    console.log(`${String(s.id).padStart(7)}  ${s.duration.toFixed(1).padStart(5)} s  ${license(s.license).padEnd(9)} ${s.name} (${s.username})${traits ? `  [${traits}]` : ''}`);
  }
} else if (cmd === 'get') {
  const [id, dir = 'freesound'] = rest;
  if (!/^\d+$/.test(id ?? '')) { console.error('get needs a numeric sound id'); process.exit(2); }
  fs.mkdirSync(dir, { recursive: true });
  const s = getJson(`${API}/sounds/${id}/?fields=${FIELDS}`);
  const mp3 = path.join(dir, `${id}.mp3`);
  download(s.previews['preview-hq-mp3'], mp3);
  const info = { id: s.id, name: s.name, author: s.username, license: license(s.license), licenseUrl: s.license, url: s.url, duration: s.duration, tags: s.tags, analysis: analysisOf(s) };
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(info, null, 2));
  const png = path.join(dir, `${id}.png`);
  spectrogram(mp3, png);
  console.log(`${s.name} by ${s.username} (${info.license}, ${s.duration.toFixed(1)} s)\n  ${mp3}\n  ${png}`);
} else if (cmd === 'spectrogram') {
  // the same picture for any audio file, e.g. a sampler render to set beside a reference
  const [audio, png] = rest;
  if (!audio || !png) { console.error('spectrogram needs <audio> <out.png>'); process.exit(2); }
  spectrogram(audio, png);
  console.log(png);
} else {
  console.error('usage: freesound.cjs search "<keywords>" [count] | get <id> [dir] | spectrogram <audio> <out.png>');
  process.exit(2);
}
