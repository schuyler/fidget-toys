// The sound workshop. Two kinds of source:
// - a game: its real synth (audio.js), playing from a copy of its PARAMS that
//   the sliders change while it plays, and the sampler's scenes;
// - a palette: sounds written as data (synth/patch.js), made here from
//   layers, with scenes of your own for hearing them together.
// The mix holds sounds from any game or palette at once, each with its own
// fader: loops held under one-shots fired by hand or on repeat. One audio
// context serves the whole page, so they all sound together.
// It draws what comes out, and keeps named versions of a sound. Versions and
// palettes go to the artifact's database when the page runs as a claude.ai
// artifact (so Claude can read them and write its own), and to this
// browser's storage when it's served from the repo. Presentation only; no
// game imports this.

import { GAMES } from './games.js';
import { clone, diff, apply, rangeFor, leaves, getPath, setPath } from '../params.js';
import { createCore } from '../core.js';
import { createPatchPlayer, newSound, newLayer, convertLayer, soundLength, RANGES, FIELDS, WAVES, COLORS, FILTERS, LOOP_DEFAULTS } from '../patch.js';

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const PLAY_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 1.5v11l9-5.5z"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="2.5" y="2.5" width="9" height="9" rx="1"/></svg>';
const OPTIONS = { wave: WAVES, color: COLORS, filter: FILTERS };

/** @param {unknown} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const local = {
  /** @param {string} k */
  get(k) { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } },
  /** @param {string} k @param {unknown} v */
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
/** A name usable as a key and in a path: letters, digits, dashes. @param {string} s */
const slug = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// --- Sources: games and palettes ------------------------------------------------
/**
 * @typedef {import('../patch.js').Palette & { id: string }} StoredPalette
 * @typedef {import('./games.js').Game & { palette?: StoredPalette }} Source
 */
/** @type {Record<string, StoredPalette>} */
let palettes = {};
const panArg = { name: 'pan', min: -1, max: 1, step: 0.05, value: 0 };
const levelArg = { name: 'level', min: 0, max: 2, step: 0.05, value: 1 };

/** A palette as a source: its sounds are its keys, played through a patch player. @param {StoredPalette} p @returns {Source} */
function paletteSource(p) {
  return {
    id: `palette:${p.id}`,
    name: p.name,
    palette: p,
    volume: 0.7,
    PARAMS: null,
    createSynth: (ctx, out, P) => {
      const player = createPatchPlayer(createCore(ctx, out));
      // given the palette's own sounds, read the latest (a change from elsewhere replaces them)
      const live = P === p.sounds;
      const cur = () => (live ? palettes[p.id]?.sounds ?? P : P);
      return {
        play: (/** @type {string} */ name, /** @type {any} */ a) => { const snd = cur()[name]; if (snd) player.play(snd, a); },
        start: (/** @type {string} */ name, /** @type {any} */ a) => { const snd = cur()[name]; return snd ? player.start(snd, a) : null; },
      };
    },
    get sounds() {
      return Object.keys(p.sounds).map((name) => ({ name, params: name, args: [panArg, levelArg], play: (/** @type {any} */ s, /** @type {any} */ a) => s.play(name, a) }));
    },
  };
}
const isPalette = () => !!game.palette;
/** A source by id, or undefined. @param {string} id @returns {Source|undefined} */
function sourceById(id) {
  if (id.startsWith('palette:')) return palettes[id.slice(8)] ? paletteSource(palettes[id.slice(8)]) : undefined;
  return GAMES.find((g) => g.id === id);
}
/** Whether a source's sound is a loop. @param {string} id @param {string} name */
const isLoop = (id, name) => !!(id.startsWith('palette:') && palettes[id.slice(8)]?.sounds[name]?.loop);

// --- State ------------------------------------------------------------------
const remembered = local.get('sound-workshop-view') ?? {};
/** @type {Source} */
let game = GAMES.find((g) => g.id === remembered.game) ?? GAMES[0];
/** @type {Record<string, any>} each game's live numbers, kept while you look at another source */
const Ps = {};
/** @type {Record<string, any>} each source's copy for playing a saved version */
const PAs = {};
/** The live numbers a source's synths read: a game's copy of its PARAMS (with your unsaved changes), or a palette's sounds. @param {Source} src */
function paramsOf(src) {
  if (src.palette) return palettes[src.palette.id]?.sounds ?? src.palette.sounds;
  if (!Ps[src.id]) {
    Ps[src.id] = clone(src.PARAMS);
    const draft = local.get(`sound-workshop-draft-${src.id}`);
    if (draft) apply(Ps[src.id], draft);
  }
  return Ps[src.id];
}
/** @param {Source} src */
const auditionOf = (src) => (PAs[src.id] ??= src.palette ? {} : clone(src.PARAMS));
/** The live numbers the synth reads; the sliders change these. For a palette, its sounds. */
let P = paramsOf(game);
/** A second copy, for playing a saved version without loading it. */
let PA = auditionOf(game);
/** The selected item: a sound's name, 'bed', or 'scene:<name>'. */
let selected = remembered.sound ?? game.sounds[0]?.name ?? '';
/** @type {Record<string, Record<string, number>>} game inputs per sound, per source */
const argValues = {};
let replay = remembered.replay ?? true;
let touched = false; // the viewer has chosen something since the page opened

/** @type {AudioContext|null} */ let ctx = null;
/** @type {AnalyserNode|null} */ let analyser = null;
/** @type {GainNode|null} */ let master = null;
/** The current source's synth, and a second one for playing saved versions. @type {any} */
let synth = null;
/** @type {any} */ let audition = null;
let bedOn = false, bedAt = -1;
/** @type {{ name: string, start: number, events: any[][], secs: number, bed?: (t: number) => object, loops: { stop: () => void }[] } | null} */
let running = null;
/** The loop playing from the editor's Play, and which sound it is. @type {{ key: string, handle: { stop: () => void } } | null} */
let editorLoop = null;

const sceneName = () => (selected.startsWith('scene:') ? selected.slice(6) : null);
const item = () => (selected === 'bed' && game.bed ? game.bed : game.sounds.find((s) => s.name === selected) ?? game.sounds[0]);
/** The PARAMS key a sound reads, or null. @param {any} s */
const keyOf = (s) => (!s ? null : s === game.bed ? 'bed' : s.params === undefined ? (s.name in game.PARAMS ? s.name : null) : s.params);
/** Whether a sound differs from the game's own values (never, for a palette). @param {string|null} k */
const changedKey = (k) => !!k && !isPalette() && diff(game.PARAMS[k], P[k]) !== undefined;
/** @param {any} s @param {Source} [src] */
function argsOf(s, src = game) {
  const k = `${src.id}/${s.name}`;
  argValues[k] ??= Object.fromEntries((s.args ?? []).map((/** @type {any} */ a) => [a.name, a.value]));
  return argValues[k];
}
function remember() { local.set('sound-workshop-view', { game: game.id, sound: selected, replay }); }
let draftTimer = 0;
let flushDraft = () => {};
function saveDraft() {
  if (isPalette()) { savePaletteSoon(); return; }
  // taken now: by the time the timer fires, the page may be on another game
  const g = game, cur = P;
  clearTimeout(draftTimer);
  flushDraft = () => { clearTimeout(draftTimer); flushDraft = () => {}; local.set(`sound-workshop-draft-${g.id}`, diff(g.PARAMS, cur) ?? null); };
  draftTimer = window.setTimeout(flushDraft, 300);
}

// --- Audio --------------------------------------------------------------------
// One context for the page. Each source gets its own output (its volume) and
// synths built on demand, kept while you look at another source, so a mix
// can hold sounds from several at once.
/** @type {Record<string, { vol: GainNode, synth: any, audition: any }>} */
const engines = {};
/** @param {Source} src */
function engine(src) {
  if (!ctx || !master) throw new Error('no audio yet');
  if (!engines[src.id]) {
    const vol = ctx.createGain();
    vol.gain.value = src.volume;
    vol.connect(master);
    engines[src.id] = { vol, synth: src.createSynth(ctx, vol, paramsOf(src)), audition: src.createSynth(ctx, vol, auditionOf(src)) };
  }
  return engines[src.id];
}
async function ensureAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.2;
    master.connect(analyser).connect(ctx.destination);
  }
  ({ synth, audition } = engine(game));
  if (ctx.state !== 'running') await ctx.resume();
}
/** Leaving a source: its bed, scene and editor loop stop; the mix plays on. */
function leaveSource() {
  if (bedOn && synth && game.bed) synth.bed(game.bed.state({ ...argsOf(game.bed), level: 0 }));
  bedOn = false;
  stopScene();
  stopEditorLoop();
  synth = audition = null;
}
function stopEditorLoop() {
  editorLoop?.handle.stop();
  editorLoop = null;
}
/** @param {any} s @param {any} [using] */
async function play(s, using) {
  if (!s) return;
  await ensureAudio();
  if (s === game.bed) { bedOn = !bedOn; renderEditor(); renderSounds(); return; }
  if (!using && isLoop(game.id, s.name)) {
    const key = `${game.id}/${s.name}`;
    const was = editorLoop?.key;
    stopEditorLoop();
    if (was !== key) {
      const handle = synth.start(s.name, argsOf(s));
      if (handle) editorLoop = { key, handle };
    }
    renderEditor(); renderSounds();
    return;
  }
  s.play(using ?? synth, argsOf(s));
}
/** A loop sound changed: restart it wherever it's playing, so the change is heard. @param {string} srcId @param {string} name */
function restartLoops(srcId, name) {
  const key = `${srcId}/${name}`;
  if (editorLoop?.key === key && synth) {
    editorLoop.handle.stop();
    const handle = synth.start(name, argsOf(item()));
    editorLoop = handle ? { key, handle } : null;
  }
  for (const st of mix.strips) {
    const rt = stripRt[st.id];
    if (st.source === srcId && st.sound === name && rt?.loop) { rt.loop.stop(); rt.loop = rt.synth.start(name, {}); }
  }
}

// --- Scenes -------------------------------------------------------------------
/** The scenes of the current source, as { name: { secs, events, bed? } }. */
function scenesOf() {
  if (game.palette) return Object.fromEntries((game.palette.scenes ?? []).map((sc) => [sc.name, sc]));
  return game.scenes ?? {};
}
/** @param {string} name */
function stopScene() {
  for (const l of running?.loops ?? []) l.stop();
  running = null;
}
/** @param {string} name */
async function toggleScene(name) {
  if (running?.name === name) { stopScene(); renderSounds(); renderEditor(); return; }
  stopScene();
  const sc = scenesOf()[name];
  if (!sc) return;
  await ensureAudio();
  if (!ctx) return;
  const events = sc.events.slice().sort((a, b) => a[0] - b[0]);
  running = { name, start: ctx.currentTime + 0.05, events, secs: sc.secs, bed: /** @type {any} */ (sc).bed, loops: [] };
  renderSounds(); renderEditor();
}
function tickScene() {
  if (!running || !ctx || !synth) return;
  const t = ctx.currentTime - running.start;
  while (running.events.length && running.events[0][0] <= t) {
    const [, ev, ...args] = /** @type {any[]} */ (running.events.shift());
    if (game.palette && isLoop(game.id, ev)) { const h = synth.start(ev, {}); if (h) running.loops.push(h); }
    else if (game.palette) synth.play(ev, {});
    else if (typeof synth[ev] === 'function') synth[ev](...args);
  }
  if (t > running.secs) { stopScene(); renderSounds(); renderEditor(); }
}
function tickBed() {
  if (!(ctx && synth && game.bed && ctx.currentTime - bedAt >= 0.05)) return;
  bedAt = ctx.currentTime;
  if (running?.bed) { synth.bed(running.bed(Math.max(0, ctx.currentTime - running.start))); return; }
  const a = argsOf(game.bed);
  synth.bed(game.bed.state(bedOn ? a : { ...a, level: 0 }));
}

// --- Spectrogram ------------------------------------------------------------
const spec = /** @type {HTMLCanvasElement} */ ($('spec'));
const g2 = /** @type {CanvasRenderingContext2D} */ (spec.getContext('2d'));
const LEFT = 46; // the frequency labels' margin, in CSS pixels
const FMIN = 30, FMAX = 16000;
/** @type {Uint8Array|null} */ let bins = null;
/** @type {Float32Array|null} */ let wave = null;
let peakHold = 0, peakAt = 0;
// ground, the band's green, a lighter green, lime-white, white
const STOPS = [[6, 18, 15], [0, 70, 60], [47, 163, 122], [230, 245, 200], [255, 255, 255]];
const LUT = Array.from({ length: 256 }, (_, i) => {
  const x = (i / 255) * (STOPS.length - 1), j = Math.min(STOPS.length - 2, Math.floor(x)), f = x - j;
  return `rgb(${STOPS[j].map((c, k) => Math.round(c + (STOPS[j + 1][k] - c) * f)).join(',')})`;
});
function sizeSpec() {
  const r = spec.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  spec.width = Math.round(r.width * d);
  spec.height = Math.round(r.height * d);
  g2.setTransform(d, 0, 0, d, 0, 0);
  g2.fillStyle = LUT[0];
  g2.fillRect(0, 0, r.width, r.height);
}
const specObserver = new ResizeObserver(sizeSpec);
specObserver.observe(spec);
/** y for a frequency, log scale, in CSS pixels @param {number} f @param {number} h */
const yOf = (f, h) => h - (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * h;
function drawSpec() {
  const d = window.devicePixelRatio || 1, w = spec.width / d, h = spec.height / d;
  if (analyser && ctx) {
    // move the picture left two pixels, then draw the newest column on the right
    g2.drawImage(spec, (LEFT + 2) * d, 0, spec.width - (LEFT + 2) * d, spec.height, LEFT, 0, w - LEFT - 2, h);
    bins ??= new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(bins);
    const hz = ctx.sampleRate / analyser.fftSize;
    for (let y = 0; y < h; y += 2) {
      const f = FMIN * (FMAX / FMIN) ** (1 - y / h);
      const b = Math.min(bins.length - 1, Math.round(f / hz));
      g2.fillStyle = LUT[bins[b]];
      g2.fillRect(w - 2, y, 2, 2);
    }
    wave ??= new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(wave);
    let pk = 0;
    for (const v of wave) pk = Math.max(pk, Math.abs(v));
    const now = performance.now();
    if (pk >= peakHold || now - peakAt > 1200) { peakHold = pk; peakAt = now; }
    const db = peakHold > 0 ? 20 * Math.log10(peakHold) : -Infinity;
    const r = $('readout');
    r.textContent = `peak ${Number.isFinite(db) ? db.toFixed(1) : '−∞'} dB${peakHold >= 0.99 ? ' clipping' : ''}`;
    r.classList.toggle('hot', peakHold >= 0.99);
  }
  g2.fillStyle = '#06120f';
  g2.fillRect(0, 0, LEFT, h);
  g2.font = '600 11px Inter, system-ui, sans-serif';
  g2.textBaseline = 'middle';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const y = yOf(f, h);
    g2.fillStyle = '#e6f5c8aa';
    g2.fillText(f >= 1000 ? `${f / 1000}k` : String(f), 8, y);
    g2.fillStyle = '#e6f5c822';
    g2.fillRect(LEFT - 6, y, 4, 1);
  }
}
function frame() {
  tickScene();
  tickMix();
  tickBed();
  drawSpec();
  requestAnimationFrame(frame);
}

// --- Choosing a source ------------------------------------------------------------
function renderGames() {
  const all = [...GAMES, ...Object.values(palettes).sort((a, b) => a.name.localeCompare(b.name)).map(paletteSource)];
  $('games').innerHTML = all.map((g) => `<button type="button" data-g="${esc(g.id)}" aria-pressed="${g.id === game.id}"${g.palette ? ' class="pal"' : ''}>${esc(g.name)}</button>`).join('')
    + '<button type="button" data-g="new" class="add">+ Palette</button>';
}
$('games').addEventListener('click', (e) => {
  const b = /** @type {HTMLElement} */ (e.target).closest('button');
  if (!b) return;
  touched = true;
  if (b.dataset.g === 'new') { createPalette(); return; }
  if (b.dataset.g === game.id) return;
  const id = b.dataset.g ?? '';
  const next = id.startsWith('palette:') ? (palettes[id.slice(8)] && paletteSource(palettes[id.slice(8)])) : GAMES.find((g) => g.id === id);
  if (!next) return;
  switchGame(next);
});
/** @param {Source} next */
function switchGame(next) {
  flushDraft();
  flushPalette();
  leaveSource();
  game = next;
  P = paramsOf(game);
  PA = auditionOf(game);
  if (ctx) ({ synth, audition } = engine(game));
  if (!validSelection()) selected = game.sounds[0]?.name ?? (Object.keys(scenesOf())[0] ? `scene:${Object.keys(scenesOf())[0]}` : '');
  remember();
  renderAll();
}
function validSelection() {
  const sc = sceneName();
  if (sc !== null) return sc in scenesOf();
  return (selected === 'bed' && !!game.bed) || game.sounds.some((s) => s.name === selected);
}
function renderAll() { renderGames(); renderPaletteBar(); renderSounds(); renderEditor(); renderVersions(); }

// --- Sound and scene lists ------------------------------------------------------
function renderSounds() {
  const all = [...game.sounds, ...(game.bed ? [game.bed] : [])];
  const row = (/** @type {string} */ id, /** @type {string} */ label, /** @type {boolean} */ changed, /** @type {boolean} */ on) => `
    <div class="snd${changed ? ' changed' : ''}" role="option" tabindex="0" aria-selected="${id === selected}" data-s="${esc(id)}">
      <span>${esc(label)}</span><i class="dot" title="changed"></i>
      <button type="button" class="play${on ? ' on' : ''}" data-play aria-label="${on ? 'Stop' : 'Play'} ${esc(label)}">${on ? STOP_ICON : PLAY_ICON}</button></div>`;
  $('sounds').innerHTML = all.map((s) => row(s.name, s.name, changedKey(keyOf(s)), s === game.bed && bedOn)).join('')
    + (isPalette() ? '<button type="button" class="btn add" id="newSound">+ Sound</button>' : '');
  const scenes = Object.keys(scenesOf());
  $('scenes').innerHTML = scenes.map((n) => row(`scene:${n}`, n, false, running?.name === n)).join('')
    + (isPalette() ? '<button type="button" class="btn add" id="newScene">+ Scene</button>' : '')
    + (!scenes.length && !isPalette() ? '<p class="empty">No scenes.</p>' : '');
}
for (const list of ['sounds', 'scenes']) {
  $(list).addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (t.id === 'newSound') { addSound(); return; }
    if (t.id === 'newScene') { addScene(); return; }
    const row = t.closest('.snd');
    if (!(row instanceof HTMLElement)) return;
    touched = true;
    const id = row.dataset.s ?? '';
    if (id !== selected) { selected = id; remember(); renderSounds(); renderEditor(); renderVersions(); }
    if (!t.closest('[data-play]')) return;
    if (id.startsWith('scene:')) toggleScene(id.slice(6));
    else play(id === 'bed' && game.bed ? game.bed : game.sounds.find((x) => x.name === id));
  });
  $(list).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.classList.contains('snd')) e.target.click();
  });
}

// --- Controls -------------------------------------------------------------------
/** Slider position (0–1000) for a value, and back. @param {{min:number,max:number,log?:boolean}} r */
const toPos = (r, /** @type {number} */ v) => (r.log ? (Math.log(v / r.min) / Math.log(r.max / r.min)) * 1000 : v);
const fromPos = (r, /** @type {number} */ p) => (r.log ? r.min * (r.max / r.min) ** (p / 1000) : p);

// a phrase's notes are picked by interval from the root
const INTERVALS = ['root', 'min 2nd', 'maj 2nd', 'min 3rd', 'maj 3rd', '4th', 'tritone', '5th', 'min 6th', 'maj 6th', 'min 7th', 'maj 7th',
  'octave', 'min 9th', 'maj 9th', 'min 10th', 'maj 10th', '11th', 'aug 11th', '12th', 'min 13th', 'maj 13th', 'min 14th', 'maj 14th', '2 octaves'];
const STEP_MIN = -12, STEP_MAX = 24;
/** The nearest semitone step to a ratio. @param {number} r */
const stepOf = (r) => Math.round(12 * Math.log2(r));
/** @param {number} n */
const stepLabel = (n) => (n >= 0 ? INTERVALS[n] : `${INTERVALS[-n]} below`);
/** The ratio for a step, keeping the game's own value when it rounds to the same step. @param {number} n @param {number|undefined} base */
const ratioOf = (n, base) => (typeof base === 'number' && stepOf(base) === n ? base : 2 ** (n / 12));
/** A game's melody note (a ratio), from games.js. @param {string} path a dotted path to one note */
const isMelody = (path) => !isPalette() && (game.melodies ?? []).includes(path.replace(/\.\d+$/, ''));
/** A palette's melody note (semitones). @param {string} path */
const isSemis = (path) => isPalette() && /\.notes\.\d+$/.test(path);
/** @param {number} r */
const ratioText = (r) => `×${Number(r.toFixed(3))}`;
/** Rounds a log slider's value to three significant figures. @param {number} v */
const tidy = (v) => Number(v.toPrecision(3));
/** @param {number} n */
const intervalOptions = (n) => {
  const opts = [];
  for (let i = Math.min(STEP_MIN, n); i <= Math.max(STEP_MAX, n); i++) opts.push(`<option value="${i}"${i === n ? ' selected' : ''}>${stepLabel(i)}</option>`);
  return opts.join('');
};

/**
 * One control row. `path` is a dotted path into P (or `@name` for a game input);
 * `base` is the game's value (undefined for inputs and palettes).
 * @param {string} path @param {string} label @param {any} v @param {any} base
 * @param {{min:number,max:number,step:number,log?:boolean}|null} [r] @param {string} [extra] a button at the row's end
 */
function rowHtml(path, label, v, base, r, extra) {
  const changed = base !== undefined && JSON.stringify(base) !== JSON.stringify(v);
  const id = `p-${path.replace(/\W/g, '-')}`;
  const key = path.split('.').pop() ?? '';
  let control;
  if (typeof v === 'number' && isMelody(path)) {
    control = `<select id="${id}" data-melody="${esc(path)}">${intervalOptions(stepOf(v))}</select><span class="ratio" data-ratio>${ratioText(v)}</span>`;
  } else if (typeof v === 'number' && isSemis(path)) {
    control = `<select id="${id}" data-semis="${esc(path)}">${intervalOptions(Math.round(v))}</select><span></span>`;
  } else if (typeof v === 'boolean') {
    control = `<input type="checkbox" id="${id}" data-bool="${esc(path)}"${v ? ' checked' : ''}><span></span>`;
  } else if (typeof v === 'string') {
    const opts = /** @type {Record<string, string[]>} */ (OPTIONS)[key] ?? (WAVES.includes(v) ? WAVES : [v]);
    control = `<select id="${id}" data-path="${esc(path)}">${opts.map((o) => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select><span></span>`;
  } else {
    const rr = r ?? rangeFor(label, typeof base === 'number' ? base : v);
    const lo = Math.min(rr.min, v), hi = Math.max(rr.max, v);
    const range = { ...rr, min: lo, max: hi };
    control = `<input type="range" id="${id}" data-path="${esc(path)}" data-r='${JSON.stringify(range)}'
      min="${rr.log ? 0 : lo}" max="${rr.log ? 1000 : hi}" step="${rr.log ? 1 : rr.step || 'any'}" value="${toPos(range, v)}">
      <input type="number" data-num="${esc(path)}" step="any" value="${v}" aria-label="${esc(label)} value">`;
  }
  const end = extra ?? `<button type="button" class="reset" data-reset="${esc(path)}" title="Back to the game's value" aria-label="Reset ${esc(label)}">↺</button>`;
  return `<div class="row${changed ? ' changed' : ''}" data-row="${esc(path)}"><label for="${id}">${esc(label)}</label>${control}${end}</div>`;
}

// --- The editor -------------------------------------------------------------------
function renderEditor() {
  const sc = sceneName();
  if (sc !== null) { renderSceneEditor(sc); return; }
  if (isPalette()) { renderPatchEditor(); return; }
  const s = item();
  if (!s) { $('editor').innerHTML = ''; return; }
  const k = keyOf(s);
  const isBed = s === game.bed;
  let html = `<div class="bar"><h2>${esc(s.name)}</h2>
    <button type="button" class="btn primary" id="go">${isBed ? (bedOn ? 'Stop' : 'Start') : 'Play'}</button>
    ${isBed ? '' : `<label class="chk"><input type="checkbox" id="replay"${replay ? ' checked' : ''}> Play on release</label>`}
    ${isBed ? '' : '<button type="button" class="btn" id="toMix">+ Mix</button>'}
    <button type="button" class="btn" id="resetAll"${changedKey(k) ? '' : ' disabled'}>Reset sound</button></div>`;
  html += inputsHtml(s, isBed ? 'Sea state' : 'Game inputs');
  if (!k) {
    html += '<p class="empty">This sound has no parameters yet: its numbers are still in the code.</p>';
  } else {
    const tree = P[k], base = game.PARAMS[k];
    if (typeof tree !== 'object' || Array.isArray(tree)) {
      html += `<div class="group">${rowHtml(k, k, tree, base)}</div>`;
    } else {
      const flat = Object.entries(tree).filter(([, v]) => typeof v !== 'object' || Array.isArray(v));
      const layers = Object.entries(tree).filter(([, v]) => typeof v === 'object' && !Array.isArray(v));
      const group = (/** @type {string} */ title, /** @type {[string, any][]} */ entries, /** @type {string} */ at) => {
        const rows = entries.flatMap(([n, v]) => (Array.isArray(v)
          ? v.map((x, i) => rowHtml(`${at}.${n}.${i}`, isMelody(`${at}.${n}.0`) ? `${n.replace(/s$/, '')} ${i + 1}` : `${n} ${i + 1}`, x, getPath(game.PARAMS, `${at}.${n}.${i}`), typeof x === 'number' ? rangeFor(n, getPath(game.PARAMS, `${at}.${n}.${i}`) ?? x) : null))
          : [rowHtml(`${at}.${n}`, n, v, getPath(game.PARAMS, `${at}.${n}`))]));
        return rows.length ? `<div class="group"><h3>${esc(title)}</h3>${rows.join('')}</div>` : '';
      };
      html += group(layers.length ? 'Overall' : 'Sound', flat, k);
      for (const [n, v] of layers) html += group(n, Object.entries(v), `${k}.${n}`);
    }
  }
  $('editor').innerHTML = html;
}
/** @param {any} s @param {string} title */
function inputsHtml(s, title) {
  if (!s.args?.length) return '';
  const a = argsOf(s);
  return `<div class="group inputs"><h3>${esc(title)}</h3>${s.args.map((/** @type {any} */ x) => rowHtml(`@${x.name}`, x.name, a[x.name], undefined, x, '<span></span>')).join('')}</div>`;
}

/** A sound's length, or that it loops (its notes then sound as a chord). @param {import('../patch.js').PatchSound} snd */
const lengthText = (snd) => (snd.loop ? 'Loops until stopped; notes sound together' : `${soundLength(snd).toFixed(2)} s`);
/** What a layer's fields are called on screen, by kind. */
const LABELS = {
  tone: { f0: 'pitch', f1: 'glide to', every: 'note gap', at: 'start', vol: 'level', jitterPitch: 'random pitch', jitterVol: 'random level', jitterAt: 'random delay' },
  noise: { color: 'noise', f0: 'filter', f1: 'sweep to', q: 'resonance', rate: 'speed', at: 'start', vol: 'level', jitterPitch: 'random pitch', jitterVol: 'random level', jitterAt: 'random delay' },
};
/** A palette sound: its own level, pan and echo, then each layer. */
function renderPatchEditor() {
  const s = item();
  if (!s) {
    $('editor').innerHTML = '<p class="empty">This palette has no sounds yet.</p>';
    return;
  }
  const name = s.name;
  /** @type {import('../patch.js').PatchSound} */
  const snd = P[name];
  const none = '<span></span>';
  let html = `<div class="bar"><input class="title" id="rename" value="${esc(name)}" aria-label="Sound name" maxlength="40">
    <button type="button" class="btn primary" id="go">${snd.loop ? (editorLoop?.key === `${game.id}/${name}` ? 'Stop' : 'Start') : 'Play'}</button>
    ${snd.loop ? '' : `<label class="chk"><input type="checkbox" id="replay"${replay ? ' checked' : ''}> Play on release</label>`}
    <button type="button" class="btn" id="toMix">+ Mix</button>
    <button type="button" class="btn" id="dupSound">Duplicate</button>
    <button type="button" class="btn" id="delSound">Delete</button></div>
    <p class="note len">${lengthText(snd)}</p>`;
  html += inputsHtml(s, 'Game inputs');
  const loopRows = snd.loop
    ? /** @type {const} */ (['release', 'wobbleRate', 'wobbleDepth']).map((k) => rowHtml(`${name}.${k}`, { release: 'release', wobbleRate: 'wobble rate', wobbleDepth: 'wobble depth' }[k], snd[k] ?? LOOP_DEFAULTS[k], undefined, RANGES[k], none)).join('')
    : '';
  html += `<div class="group"><h3>Sound</h3>${['level', 'pan', 'echo'].map((k) => rowHtml(`${name}.${k}`, k, snd[/** @type {'level'} */ (k)], undefined, RANGES[k], none)).join('')}
    ${rowHtml(`${name}.loop`, 'loop', !!snd.loop, undefined, null, none)}${loopRows}</div>`;
  snd.layers.forEach((l, i) => {
    const at = `${name}.layers.${i}`;
    const rows = FIELDS[l.kind].map((k) => {
      const v = /** @type {any} */ (l)[k];
      if (k === 'notes') {
        const notes = /** @type {number[]} */ (v ?? []);
        const noteRows = notes.map((n, j) => rowHtml(`${at}.notes.${j}`, `note ${j + 1}`, n, undefined, null,
          `<button type="button" class="reset show" data-delnote="${esc(`${at}.notes.${j}`)}" aria-label="Remove note ${j + 1}">×</button>`)).join('');
        return `${noteRows}<div class="row"><span></span><button type="button" class="btn small" data-addnote="${esc(at)}">+ Note</button><span></span><span></span></div>`;
      }
      if (k === 'every' && (!l.notes?.length || snd.loop)) return '';
      const label = /** @type {Record<string, string>} */ (LABELS[l.kind])[k] ?? k;
      return v === undefined ? '' : rowHtml(`${at}.${k}`, label, v, undefined, RANGES[k] ?? null, none);
    }).join('');
    html += `<div class="group layer"><div class="lhead"><select data-kind="${i}" aria-label="Layer ${i + 1} kind"><option${l.kind === 'tone' ? ' selected' : ''} value="tone">Tone</option><option${l.kind === 'noise' ? ' selected' : ''} value="noise">Noise</option></select>
      <span class="grow"></span>
      <button type="button" class="btn small" data-layer="up" data-i="${i}"${i ? '' : ' disabled'} aria-label="Move layer ${i + 1} up">↑</button>
      <button type="button" class="btn small" data-layer="dup" data-i="${i}">Duplicate</button>
      <button type="button" class="btn small" data-layer="del" data-i="${i}"${snd.layers.length > 1 ? '' : ' disabled'}>Remove</button></div>${rows}</div>`;
  });
  html += '<div class="bar"><button type="button" class="btn" data-addlayer="tone">+ Tone layer</button><button type="button" class="btn" data-addlayer="noise">+ Noise layer</button></div>';
  $('editor').innerHTML = html;
}

/** A scene: the sampler's (read-only) for a game, or an editable timeline for a palette. @param {string} name */
function renderSceneEditor(name) {
  const sc = scenesOf()[name];
  if (!sc) { $('editor').innerHTML = ''; return; }
  const on = running?.name === name;
  let html;
  if (!isPalette()) {
    const fmt = (/** @type {any[]} */ e) => `<tr><td>${e[0].toFixed(2)} s</td><td>${esc(e[1])}</td><td>${esc(e.slice(2).join(', '))}</td></tr>`;
    const known = sc.events.filter((e) => game.sounds.some((s) => s.name === e[1]) || ['setSail', 'shift'].includes(e[1]));
    html = `<div class="bar"><h2>${esc(name)}</h2><button type="button" class="btn primary" id="sceneGo">${on ? 'Stop' : 'Play'}</button></div>
      <p class="note">${sc.secs} s${/** @type {any} */ (sc).bed ? ', with the bed following the scene' : ''}. Your slider changes play in it.</p>
      ${known.length ? `<div class="scroll"><table class="events"><thead><tr><th>At</th><th>Sound</th><th>Inputs</th></tr></thead><tbody>${known.map(fmt).join('')}</tbody></table></div>` : '<p class="empty">The bed alone.</p>'}`;
  } else {
    const names = Object.keys(P);
    const events = /** @type {[number, string][]} */ (sc.events);
    html = `<div class="bar"><input class="title" id="renameScene" value="${esc(name)}" aria-label="Scene name" maxlength="40">
      <button type="button" class="btn primary" id="sceneGo">${on ? 'Stop' : 'Play'}</button>
      <button type="button" class="btn" id="delScene">Delete</button></div>
      <div class="group"><div class="row"><label for="sceneSecs">length</label><input type="number" id="sceneSecs" min="0.5" max="120" step="0.5" value="${sc.secs}"><span>s</span><span></span></div></div>
      <div class="group"><h3>Events</h3>${events.map(([t, s], i) => `<div class="row ev">
        <input type="number" data-evt="${i}" min="0" step="0.05" value="${t}" aria-label="Event ${i + 1} time">
        <select data-evs="${i}" aria-label="Event ${i + 1} sound">${names.map((n) => `<option${n === s ? ' selected' : ''}>${esc(n)}</option>`).join('')}${names.includes(s) ? '' : `<option selected>${esc(s)}</option>`}</select>
        <span></span><button type="button" class="reset show" data-delev="${i}" aria-label="Remove event ${i + 1}">×</button></div>`).join('')}
        <div class="row"><span></span><button type="button" class="btn small" id="addEvent"${names.length ? '' : ' disabled'}>+ Event</button><span></span><span></span></div></div>`;
  }
  $('editor').innerHTML = html;
}

/** Sets one value from a control, and refreshes that row. @param {string} path @param {any} v */
function setValue(path, v) {
  if (path.startsWith('@')) {
    argsOf(item())[path.slice(1)] = v;
  } else {
    setPath(P, path, v);
    saveDraft();
  }
  const row = $('editor').querySelector(`[data-row="${CSS.escape(path)}"]`);
  if (!row) return;
  const base = path.startsWith('@') || isPalette() ? undefined : getPath(game.PARAMS, path);
  row.classList.toggle('changed', base !== undefined && JSON.stringify(base) !== JSON.stringify(v));
  const ratio = row.querySelector('[data-ratio]');
  if (ratio && typeof v === 'number') ratio.textContent = ratioText(v);
  const num = /** @type {HTMLInputElement|null} */ (row.querySelector('[data-num]'));
  if (num && document.activeElement !== num) num.value = String(v);
  const rng = /** @type {HTMLInputElement|null} */ (row.querySelector('input[type=range]'));
  if (rng && document.activeElement !== rng) rng.value = String(toPos(JSON.parse(rng.dataset.r ?? '{}'), v));
  if (isPalette()) {
    const len = $('editor').querySelector('.len');
    if (len && P[selected]) len.textContent = lengthText(P[selected]);
    return;
  }
  const k = keyOf(item());
  const reset = /** @type {HTMLButtonElement|null} */ (document.getElementById('resetAll'));
  if (reset) reset.disabled = !changedKey(k);
  $('sounds').querySelector(`[data-s="${CSS.escape(selected)}"]`)?.classList.toggle('changed', changedKey(k));
}
$('editor').addEventListener('input', (e) => {
  const t = /** @type {HTMLInputElement} */ (e.target);
  if (t.type === 'range') {
    const r = JSON.parse(t.dataset.r ?? '{}');
    const v = fromPos(r, Number(t.value));
    setValue(t.dataset.path ?? '', r.log ? tidy(v) : Number(v.toFixed(6)));
  } else if (t.dataset.num !== undefined && t.value !== '' && Number.isFinite(Number(t.value))) {
    setValue(t.dataset.num, Number(t.value));
  } else if (t.dataset.melody !== undefined) {
    setValue(t.dataset.melody, ratioOf(Number(t.value), getPath(game.PARAMS, t.dataset.melody)));
  } else if (t.dataset.semis !== undefined) {
    setValue(t.dataset.semis, Number(t.value));
  } else if (t.dataset.bool !== undefined) {
    setValue(t.dataset.bool, t.checked);
    if (t.dataset.bool.endsWith('.loop')) {
      if (editorLoop?.key === `${game.id}/${selected}`) stopEditorLoop();
      for (const st of mix.strips) if (st.source === game.id && st.sound === selected) stopStrip(st.id);
      renderEditor(); renderMix();
    }
  } else if (t.dataset.kind !== undefined) {
    const snd = P[selected], i = Number(t.dataset.kind);
    snd.layers[i] = convertLayer(snd.layers[i], /** @type {'tone'|'noise'} */ (t.value));
    saveDraft(); renderEditor();
  } else if (t.dataset.evt !== undefined && t.value !== '' && Number.isFinite(Number(t.value))) {
    sceneOfPalette().events[Number(t.dataset.evt)][0] = Math.max(0, Number(t.value)); savePaletteSoon();
  } else if (t.dataset.evs !== undefined) {
    sceneOfPalette().events[Number(t.dataset.evs)][1] = t.value; savePaletteSoon();
  } else if (t.id === 'sceneSecs' && Number(t.value) > 0) {
    sceneOfPalette().secs = Number(t.value); savePaletteSoon();
  } else if (t.tagName === 'SELECT' && t.dataset.path !== undefined) {
    setValue(t.dataset.path, t.value);
  } else if (t.id === 'replay') {
    replay = t.checked; remember();
  }
});
$('editor').addEventListener('change', (e) => {
  const t = /** @type {HTMLInputElement} */ (e.target);
  if (t.id === 'rename') { renameSound(t.value); return; }
  if (t.id === 'renameScene') { renameScene(t.value); return; }
  if (sceneName() !== null || ['replay'].includes(t.id)) return;
  if (isLoop(game.id, selected)) { restartLoops(game.id, selected); return; }
  if (replay && item() !== game.bed) play(item());
});
$('editor').addEventListener('click', (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  if (t.id === 'go') play(item());
  if (t.id === 'toMix') addToMix();
  if (t.id === 'sceneGo') toggleScene(sceneName() ?? '');
  const reset = t.closest('[data-reset]');
  if (reset instanceof HTMLElement && !isPalette()) {
    const path = reset.dataset.reset ?? '';
    if (!path.startsWith('@')) { setValue(path, clone(getPath(game.PARAMS, path))); renderEditor(); }
  }
  if (t.id === 'resetAll') {
    const k = keyOf(item());
    if (k) { P[k] = clone(game.PARAMS[k]); saveDraft(); renderEditor(); renderSounds(); }
  }
  // palette sounds
  const snd = isPalette() ? P[selected] : null;
  if (snd) {
    if (t.dataset.addlayer) { snd.layers.push(newLayer(/** @type {'tone'|'noise'} */ (t.dataset.addlayer))); saveDraft(); renderEditor(); }
    if (t.dataset.layer) {
      const i = Number(t.dataset.i);
      if (t.dataset.layer === 'up' && i > 0) [snd.layers[i - 1], snd.layers[i]] = [snd.layers[i], snd.layers[i - 1]];
      if (t.dataset.layer === 'dup') snd.layers.splice(i + 1, 0, clone(snd.layers[i]));
      if (t.dataset.layer === 'del' && snd.layers.length > 1) snd.layers.splice(i, 1);
      saveDraft(); renderEditor();
    }
    if (t.dataset.addnote) {
      const l = getPath(P, t.dataset.addnote);
      l.notes = [...(l.notes ?? []), l.notes?.length ? l.notes[l.notes.length - 1] : 0];
      saveDraft(); renderEditor();
    }
    if (t.dataset.delnote) {
      const path = t.dataset.delnote, j = Number(path.split('.').pop());
      getPath(P, path.replace(/\.\d+$/, '')).splice(j, 1);
      saveDraft(); renderEditor();
    }
    if (t.id === 'dupSound') addSound(clone(snd), selected);
    if (t.id === 'delSound') armed(t, () => deleteSound(selected));
  }
  // palette scenes
  if (isPalette() && sceneName() !== null) {
    const sc = sceneOfPalette();
    if (t.id === 'addEvent') {
      const last = sc.events[sc.events.length - 1];
      sc.events.push([last ? Number((last[0] + 0.5).toFixed(2)) : 0.2, last?.[1] ?? Object.keys(P)[0]]);
      savePaletteSoon(); renderEditor();
    }
    if (t.dataset.delev !== undefined) { sc.events.splice(Number(t.dataset.delev), 1); savePaletteSoon(); renderEditor(); }
    if (t.id === 'delScene') armed(t, () => deleteScene(sceneName() ?? ''));
  }
});
document.addEventListener('keydown', (e) => {
  const tag = /** @type {HTMLElement} */ (e.target).tagName;
  if (e.key === ' ' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) {
    e.preventDefault();
    const sc = sceneName();
    if (sc !== null) toggleScene(sc); else play(item());
  }
});
/** The page can't use confirm(): a second click within three seconds goes ahead. @param {HTMLElement} b @param {() => void} f */
function armed(b, f) {
  if (b.dataset.armed) { f(); return; }
  const was = b.textContent;
  b.dataset.armed = '1'; b.textContent = 'Sure?';
  setTimeout(() => { delete b.dataset.armed; b.textContent = was; }, 3000);
}

// --- Palettes -----------------------------------------------------------------------
/** A name not yet used among `taken`. @param {string} base @param {string[]} taken */
function freeName(base, taken) {
  let n = slug(base) || 'sound', i = 2;
  const root = n.replace(/-\d+$/, '');
  while (taken.includes(n)) n = `${root}-${i++}`;
  return n;
}
function createPalette() {
  const id = `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
  const taken = Object.values(palettes).map((p) => p.name);
  let name = 'New palette', i = 2;
  while (taken.includes(name)) name = `New palette ${i++}`;
  /** @type {StoredPalette} */
  const p = { id, name, sounds: { blip: newSound() }, scenes: [] };
  palettes[id] = p;
  selected = 'blip';
  switchGame(paletteSource(p));
  savePaletteSoon();
}
/** @param {import('../patch.js').PatchSound} [snd] @param {string} [like] */
function addSound(snd, like) {
  const name = freeName(like ?? 'sound', Object.keys(P));
  P[name] = snd ?? newSound();
  selected = name;
  savePaletteSoon(); remember(); renderSounds(); renderEditor(); renderVersions();
}
/** @param {string} name */
function deleteSound(name) {
  delete P[name];
  selected = Object.keys(P)[0] ?? '';
  savePaletteSoon(); renderSounds(); renderEditor(); renderVersions();
}
/** Renames the selected sound, keeping its place, and its events in scenes. @param {string} raw */
function renameSound(raw) {
  const old = selected, name = slug(raw);
  if (!name || name === old || name in P) { renderEditor(); return; }
  const next = Object.fromEntries(Object.entries(P).map(([k, v]) => [k === old ? name : k, v]));
  for (const k of Object.keys(P)) delete P[k];
  Object.assign(P, next);
  for (const sc of game.palette?.scenes ?? []) for (const e of sc.events) if (e[1] === old) e[1] = name;
  selected = name;
  savePaletteSoon(); remember(); renderSounds(); renderEditor(); renderVersions();
}
const sceneOfPalette = () => /** @type {import('../patch.js').Scene} */ ((game.palette?.scenes ?? []).find((s) => s.name === sceneName()));
function addScene() {
  const p = game.palette;
  if (!p) return;
  p.scenes ??= [];
  const name = freeName('scene', p.scenes.map((s) => s.name));
  const first = Object.keys(P)[0];
  p.scenes.push({ name, secs: 4, events: first ? [[0.2, first]] : [] });
  selected = `scene:${name}`;
  savePaletteSoon(); remember(); renderSounds(); renderEditor(); renderVersions();
}
/** @param {string} raw */
function renameScene(raw) {
  const sc = sceneOfPalette(), name = slug(raw);
  if (!sc || !name || (game.palette?.scenes ?? []).some((s) => s.name === name)) { renderEditor(); return; }
  if (running?.name === sc.name) running = null;
  sc.name = name;
  selected = `scene:${name}`;
  savePaletteSoon(); remember(); renderSounds(); renderEditor();
}
/** @param {string} name */
function deleteScene(name) {
  const p = game.palette;
  if (!p?.scenes) return;
  p.scenes = p.scenes.filter((s) => s.name !== name);
  if (running?.name === name) running = null;
  selected = Object.keys(P)[0] ?? '';
  savePaletteSoon(); renderSounds(); renderEditor(); renderVersions();
}
function renderPaletteBar() {
  const bar = $('palbar');
  const p = game.palette;
  bar.hidden = !p;
  if (!p) return;
  bar.innerHTML = `<input class="pname" id="palName" value="${esc(p.name)}" aria-label="Palette name" maxlength="60">
    <div class="bar"><button type="button" class="btn small" id="copyPal">Copy palette</button><button type="button" class="btn small" id="delPal">Delete palette</button></div>`;
}
$('palbar').addEventListener('change', (e) => {
  const t = /** @type {HTMLInputElement} */ (e.target);
  if (t.id !== 'palName' || !game.palette) return;
  const name = t.value.trim().slice(0, 60);
  if (!name) { t.value = game.palette.name; return; }
  game.palette.name = name;
  game = paletteSource(game.palette);
  savePaletteSoon(); renderGames();
});
$('palbar').addEventListener('click', async (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  const p = game.palette;
  if (!p) return;
  if (t.id === 'copyPal') {
    const text = JSON.stringify({ name: p.name, sounds: p.sounds, scenes: p.scenes ?? [] }, null, 2);
    try { await navigator.clipboard.writeText(text); t.textContent = 'Copied'; } catch { $('store').textContent = text; }
    setTimeout(() => { t.textContent = 'Copy palette'; }, 1500);
  }
  if (t.id === 'delPal') {
    armed(t, async () => {
      clearTimeout(palTimer);
      delete palettes[p.id];
      switchGame(GAMES[0]);
      dropMissingStrips();
      await store.removePalette(p.id).catch(() => { $('store').textContent = 'Couldn’t delete the palette.'; });
    });
  }
});

// saving: a palette is written a moment after the last change, one write at a time
let palTimer = 0;
let pending = false; // an edit here not yet written
/** @type {Record<string, string>} what was last written, per palette, so its echo isn't taken as news */
const written = {};
/** @param {{ name: string, sounds: object, scenes?: object[] }} p */
const bodyOf = (p) => JSON.stringify({ name: p.name, sounds: p.sounds, scenes: p.scenes ?? [] });
let flushPalette = () => {};
function savePaletteSoon() {
  const p = game.palette;
  if (!p) return;
  pending = true;
  clearTimeout(palTimer);
  flushPalette = () => {
    clearTimeout(palTimer);
    flushPalette = () => {};
    pending = false;
    written[p.id] = bodyOf(p);
    const body = { name: p.name, sounds: p.sounds, scenes: p.scenes ?? [], updated: new Date().toISOString() };
    store.savePalette(p.id, clone(body)).catch((err) => { $('store').textContent = `Couldn’t save the palette (${err?.code ?? err}).`; });
  };
  palTimer = window.setTimeout(flushPalette, 600);
}
/** Palettes from the store: the first load, our own writes coming back, or changes from elsewhere (Claude). @param {StoredPalette[]} list */
function receivePalettes(list) {
  /** @type {Record<string, StoredPalette>} */
  const next = {};
  for (const p of list) {
    const mine = palettes[p.id];
    const body = bodyOf(p);
    // keep our own object when nothing new came, or when an edit here is about to be saved over it
    if (mine && (written[p.id] === body || bodyOf(mine) === body || (pending && game.palette?.id === p.id))) next[p.id] = mine;
    else next[p.id] = { ...p, scenes: p.scenes ?? [] };
  }
  // a palette made here and not written yet stays
  if (game.palette && !next[game.palette.id] && written[game.palette.id] === undefined) next[game.palette.id] = game.palette;
  palettes = next;
  if (game.palette) {
    const p = palettes[game.palette.id];
    if (!p) { switchGame(GAMES[0]); renderMix(); return; }
    if (p !== game.palette) {
      // changed elsewhere: show the new version (the synths read the latest sounds)
      game = paletteSource(p);
      P = p.sounds;
      stopEditorLoop();
      if (!validSelection()) selected = Object.keys(P)[0] ?? '';
      renderAll();
      return;
    }
  } else if (!touched && remembered.game?.startsWith('palette:') && palettes[remembered.game.slice(8)]) {
    selected = remembered.sound ?? '';
    switchGame(paletteSource(palettes[remembered.game.slice(8)]));
    renderMix();
    return;
  }
  renderGames();
  renderMix();
}

// --- The mix -------------------------------------------------------------------
// Strips of sounds from any source, each with a fader. A loop strip starts
// and stops; a one-shot strip fires once, or on repeat every few seconds.
/**
 * @typedef {{ id: string, source: string, sound: string, level: number, muted: boolean, every: number }} Strip
 * @typedef {{ node: GainNode, synth: any, loop: { stop: () => void } | null, next: number | null }} StripRuntime
 */
/** @type {{ strips: Strip[] }} */
let mix = { strips: [] };
/** @type {Record<string, StripRuntime>} */
const stripRt = {};
const FADER_MAX = 1.5;

function addToMix() {
  const s = item();
  if (!s || s === game.bed) return;
  const id = `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
  mix.strips.push({ id, source: game.id, sound: s.name, level: 1, muted: false, every: 2 });
  saveMixSoon(); renderMix();
}
/** The strip's audio, built on first use: its own synth on the source's output, through its fader. @param {Strip} st */
function runtime(st) {
  const src = sourceById(st.source);
  if (!src || !ctx) return null;
  if (!stripRt[st.id]) {
    const node = ctx.createGain();
    node.gain.value = st.muted ? 0 : st.level;
    node.connect(engine(src).vol);
    stripRt[st.id] = { node, synth: src.createSynth(ctx, node, paramsOf(src)), loop: null, next: null };
  }
  return stripRt[st.id];
}
/** Plays a one-shot strip's sound once. @param {Strip} st @param {StripRuntime} rt */
function fire(st, rt) {
  const src = sourceById(st.source);
  const def = src?.sounds.find((x) => x.name === st.sound);
  if (src && def) def.play(rt.synth, argsOf(def, src));
}
/** @param {string} id */
function stopStrip(id) {
  const rt = stripRt[id];
  if (!rt) return;
  rt.loop?.stop();
  rt.loop = null;
  rt.next = null;
}
function stopAll() {
  for (const st of mix.strips) stopStrip(st.id);
  stopEditorLoop();
  stopScene();
  if (bedOn) { bedOn = false; renderEditor(); }
  renderSounds(); renderEditor(); renderMix();
}
/** Strips whose source or sound is gone stop, and show as missing. */
function dropMissingStrips() {
  for (const st of mix.strips) if (!sourceById(st.source)?.sounds.some((x) => x.name === st.sound)) stopStrip(st.id);
  renderMix();
}
function tickMix() {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const st of mix.strips) {
    const rt = stripRt[st.id];
    if (rt?.next != null && now >= rt.next) {
      fire(st, rt);
      rt.next = now + st.every * (0.8 + 0.4 * Math.random()); // a little irregular, as real repeats are
    }
  }
}
/** @param {number} v */
const dbText = (v) => (v <= 0.0001 ? '−∞' : `${(20 * Math.log10(v)).toFixed(1)}`);
function renderMix() {
  const el = $('strips');
  if (!mix.strips.length) {
    el.innerHTML = '<p class="empty">Add sounds with “+ Mix” beside Play: loops from a palette, one-shots from anywhere.</p>';
    return;
  }
  el.innerHTML = mix.strips.map((st) => {
    const src = sourceById(st.source);
    const there = !!src?.sounds.some((x) => x.name === st.sound);
    const loop = isLoop(st.source, st.sound);
    const rt = stripRt[st.id];
    const on = loop ? !!rt?.loop : rt?.next != null;
    const main = loop
      ? `<button type="button" class="play${on ? ' on' : ''}" data-strip-play aria-label="${on ? 'Stop' : 'Start'} ${esc(st.sound)}">${on ? STOP_ICON : PLAY_ICON}</button>`
      : `<button type="button" class="play" data-strip-play aria-label="Play ${esc(st.sound)}">${PLAY_ICON}</button>
         <button type="button" class="btn small${on ? ' on' : ''}" data-strip-repeat aria-pressed="${on}">Repeat</button>
         <label class="every"><input type="number" data-strip-every min="0.2" max="60" step="0.1" value="${st.every}" aria-label="Repeat every, seconds"> s</label>`;
    return `<div class="strip${there ? '' : ' gone'}${st.muted ? ' muted' : ''}" data-strip="${esc(st.id)}">
      <div class="st-head"><b>${esc(st.sound)}</b><span>${esc(src?.name ?? 'missing')}${loop ? ' · loop' : ''}</span>
        <button type="button" class="reset show" data-strip-del aria-label="Remove ${esc(st.sound)} from the mix">×</button></div>
      <div class="st-ctl">${there ? main : '<span class="empty">Sound not found</span>'}</div>
      <div class="st-fader"><input type="range" data-strip-level min="0" max="${FADER_MAX}" step="0.01" value="${st.level}" aria-label="${esc(st.sound)} level">
        <span class="db">${dbText(st.level)} dB</span>
        <button type="button" class="btn small${st.muted ? ' on' : ''}" data-strip-mute aria-pressed="${st.muted}">Mute</button></div></div>`;
  }).join('');
}
/** @param {Event} e */
const stripOf = (e) => {
  const el = /** @type {HTMLElement} */ (e.target).closest('[data-strip]');
  const st = mix.strips.find((x) => x.id === /** @type {HTMLElement|null} */ (el)?.dataset.strip);
  return { el: /** @type {HTMLElement|null} */ (el), st };
};
$('strips').addEventListener('click', async (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  const { st } = stripOf(e);
  if (!st) return;
  if (t.closest('[data-strip-del]')) {
    stopStrip(st.id);
    stripRt[st.id]?.node.disconnect();
    delete stripRt[st.id];
    mix.strips = mix.strips.filter((x) => x !== st);
    saveMixSoon(); renderMix();
    return;
  }
  if (t.closest('[data-strip-mute]')) {
    st.muted = !st.muted;
    stripRt[st.id]?.node.gain.setTargetAtTime(st.muted ? 0 : st.level, ctx?.currentTime ?? 0, 0.02);
    saveMixSoon(); renderMix();
    return;
  }
  const playBtn = t.closest('[data-strip-play]'), repeatBtn = t.closest('[data-strip-repeat]');
  if (!playBtn && !repeatBtn) return;
  await ensureAudio();
  const rt = runtime(st);
  if (!rt || !ctx) return;
  if (isLoop(st.source, st.sound) && playBtn) {
    if (rt.loop) stopStrip(st.id); else rt.loop = rt.synth.start(st.sound, {});
  } else if (playBtn) {
    fire(st, rt);
  } else if (repeatBtn) {
    rt.next = rt.next == null ? ctx.currentTime : null;
  }
  renderMix();
});
$('strips').addEventListener('input', (e) => {
  const t = /** @type {HTMLInputElement} */ (e.target);
  const { el, st } = stripOf(e);
  if (!st || !el) return;
  if (t.dataset.stripLevel !== undefined) {
    st.level = Number(t.value);
    if (!st.muted) stripRt[st.id]?.node.gain.setTargetAtTime(st.level, ctx?.currentTime ?? 0, 0.02);
    const db = el.querySelector('.db');
    if (db) db.textContent = `${dbText(st.level)} dB`;
    saveMixSoon();
  } else if (t.dataset.stripEvery !== undefined && Number(t.value) >= 0.2) {
    st.every = Number(t.value);
    saveMixSoon();
  }
});
$('stopAll').addEventListener('click', stopAll);

// saving the mix: a moment after the last change
let mixTimer = 0, mixPending = false, mixWritten = '';
function saveMixSoon() {
  mixPending = true;
  clearTimeout(mixTimer);
  mixTimer = window.setTimeout(() => {
    mixPending = false;
    mixWritten = JSON.stringify(mix.strips);
    store.saveMix({ strips: clone(mix.strips), updated: new Date().toISOString() }).catch((err) => { $('store').textContent = `Couldn’t save the mix (${err?.code ?? err}).`; });
  }, 600);
}
/** The mix from the store: the first load, our own write coming back, or a change from elsewhere. @param {{ strips?: Strip[] } | null} m */
function receiveMix(m) {
  const strips = Array.isArray(m?.strips) ? m.strips : [];
  const body = JSON.stringify(strips);
  if (mixPending || body === mixWritten || body === JSON.stringify(mix.strips)) return;
  const keep = new Set(strips.map((x) => x.id));
  for (const id of Object.keys(stripRt)) {
    if (!keep.has(id)) { stopStrip(id); stripRt[id].node.disconnect(); delete stripRt[id]; }
  }
  mix = { strips };
  for (const st of strips) stripRt[st.id]?.node.gain.setTargetAtTime(st.muted ? 0 : st.level, ctx?.currentTime ?? 0, 0.02);
  renderMix();
}

// --- Versions -----------------------------------------------------------------
/**
 * @typedef {{ id: string, game: string, sound: string, name: string, note?: string, author: string, at: string, changes: any }} Version
 * @typedef {{
 *   kind: string,
 *   onChange: (cb: (v: Version[]) => void) => void, add: (v: Omit<Version, 'id'>) => Promise<void>, remove: (id: string) => Promise<void>,
 *   onPalettes: (cb: (p: StoredPalette[]) => void) => void, savePalette: (id: string, p: object) => Promise<void>, removePalette: (id: string) => Promise<void>,
 *   onMix: (cb: (m: any) => void) => void, saveMix: (m: object) => Promise<void>,
 * }} Store
 */
/** @type {Version[]} */
let versions = [];

/** @returns {Store} */
function localStore() {
  const KEY = 'sound-workshop-versions', PKEY = 'sound-workshop-palettes';
  /** @type {(v: Version[]) => void} */ let cb = () => {};
  /** @type {(p: StoredPalette[]) => void} */ let pcb = () => {};
  const all = () => /** @type {Version[]} */ (local.get(KEY) ?? []);
  const pals = () => /** @type {Record<string, StoredPalette>} */ (local.get(PKEY) ?? {});
  return {
    kind: 'local',
    onChange(f) { cb = f; f(all()); },
    async add(v) { const next = [...all(), { ...v, id: `l${Date.now().toString(36)}` }]; local.set(KEY, next); cb(next); },
    async remove(id) { const next = all().filter((v) => v.id !== id); local.set(KEY, next); cb(next); },
    onPalettes(f) { pcb = f; f(Object.values(pals())); },
    async savePalette(id, p) { const next = { ...pals(), [id]: { ...p, id } }; local.set(PKEY, next); pcb(/** @type {any} */ (Object.values(next))); },
    async removePalette(id) { const next = pals(); delete next[id]; local.set(PKEY, next); pcb(Object.values(next)); },
    onMix(f) { f(local.get('sound-workshop-mix')); },
    async saveMix(m) { local.set('sound-workshop-mix', m); },
  };
}
/** @param {any} db @returns {Store} */
function dbStore(db) {
  let mixQueue = Promise.resolve();
  const col = db.collection('versions');
  const pcol = db.collection('palettes');
  /** @type {Record<string, Promise<void>>} one write at a time per palette */
  const queue = {};
  /** @param {any} q @param {(docs: any[]) => void} f */
  const listen = (q, f) => {
    const timer = setTimeout(() => { $('store').textContent = 'Saved work can’t be reached yet.'; }, 10000);
    q.onSnapshot((/** @type {any} */ snap) => {
      if (!snap.metadata.fromCache) clearTimeout(timer);
      f(snap.docs.map((/** @type {any} */ d) => ({ ...d.data(), id: d.id })));
    }, (/** @type {any} */ err) => { clearTimeout(timer); $('store').textContent = `Saved work unavailable (${err.code}).`; });
  };
  return {
    kind: 'db',
    onChange(f) { listen(col, f); },
    async add(v) { await col.add(v); },
    async remove(id) { await col.doc(id).delete(); },
    onPalettes(f) { listen(pcol, f); },
    savePalette(id, p) {
      queue[id] = (queue[id] ?? Promise.resolve()).catch(() => {}).then(() => pcol.doc(id).set(p));
      return queue[id];
    },
    async removePalette(id) { await pcol.doc(id).delete(); },
    onMix(f) {
      db.doc('mixes/main').onSnapshot((/** @type {any} */ snap) => f(snap.exists ? snap.data() : null),
        (/** @type {any} */ err) => { $('store').textContent = `The mix is unavailable (${err.code}).`; });
    },
    async saveMix(m) {
      mixQueue = mixQueue.catch(() => {}).then(() => db.doc('mixes/main').set(m));
      return mixQueue;
    },
  };
}
/** @type {Store} */
let store = localStore();

/** A short list of what a version changes, against the game's values. @param {any} base @param {any} changes */
function summary(base, changes) {
  if (isPalette()) {
    const n = changes?.layers?.length ?? 0;
    return [`${n} layer${n === 1 ? '' : 's'}, ${soundLength(changes).toFixed(2)} s`];
  }
  return leaves(changes).map(([path, , v]) => {
    const was = getPath(base, path);
    return `${path} ${was === undefined ? '' : `${JSON.stringify(was)}→`}${JSON.stringify(v)}`;
  });
}
function renderVersions() {
  const k = sceneName() === null ? keyOf(item()) : null;
  const mine = versions.filter((v) => v.game === game.id && v.sound === k).sort((a, b) => (a.at < b.at ? 1 : -1));
  /** @type {HTMLButtonElement} */ ($('save')).disabled = !k;
  if (!k) { $('vlist').innerHTML = `<p class="empty">${sceneName() === null ? 'Nothing to save for this sound yet.' : 'Versions are kept per sound.'}</p>`; return; }
  $('vlist').innerHTML = mine.length ? mine.map((v) => {
    const lines = summary(isPalette() ? null : game.PARAMS[k], v.changes ?? {});
    return `<div class="ver" data-v="${esc(v.id)}">
      <div class="top"><b>${esc(v.name || 'Untitled')}</b><span class="who ${v.author === 'claude' ? 'claude' : ''}">${v.author === 'claude' ? 'Claude' : 'You'}</span></div>
      ${v.note ? `<p>${esc(v.note)}</p>` : ''}
      <code>${lines.length ? esc(lines.slice(0, 8).join(' · ')) + (lines.length > 8 ? ` · +${lines.length - 8} more` : '') : 'no changes'}</code>
      <div class="acts"><button type="button" class="btn" data-act="play">Play</button><button type="button" class="btn" data-act="load">Load</button><button type="button" class="btn" data-act="del">Delete</button></div></div>`;
  }).join('') : '<p class="empty">No saved versions of this sound.</p>';
}
$('vlist').addEventListener('click', async (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  const act = t.dataset.act, el = t.closest('[data-v]');
  const v = versions.find((x) => x.id === /** @type {HTMLElement|null} */ (el)?.dataset.v);
  const k = keyOf(item());
  if (!act || !v || !k) return;
  // a game version holds what differs from the game; a palette version, the whole sound
  let merged;
  if (isPalette()) merged = clone(v.changes);
  else {
    merged = clone(game.PARAMS[k]);
    if (typeof merged === 'object') apply(merged, v.changes ?? {});
  }
  if (act === 'play') {
    PA[k] = merged;
    await play(item(), audition);
  } else if (act === 'load') {
    P[k] = merged;
    saveDraft(); renderEditor(); renderSounds();
  } else if (act === 'del') {
    armed(t, () => { store.remove(v.id).catch(() => { t.textContent = 'Failed'; }); });
  }
});
$('save').addEventListener('click', async () => {
  const k = keyOf(item());
  if (!k) return;
  const name = /** @type {HTMLInputElement} */ ($('vname')).value.trim() || `${item()?.name} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const note = /** @type {HTMLTextAreaElement} */ ($('vnote')).value.trim();
  const b = /** @type {HTMLButtonElement} */ ($('save'));
  b.disabled = true;
  try {
    const changes = isPalette() ? clone(P[k]) : diff(game.PARAMS[k], P[k]) ?? {};
    await store.add({ game: game.id, sound: k, name, note, author: 'you', at: new Date().toISOString(), changes });
    /** @type {HTMLInputElement} */ ($('vname')).value = '';
    /** @type {HTMLTextAreaElement} */ ($('vnote')).value = '';
  } catch (err) {
    $('store').textContent = `Couldn’t save: ${/** @type {any} */ (err)?.code ?? err}`;
  }
  b.disabled = false;
});
$('copy').addEventListener('click', async () => {
  const text = isPalette()
    ? JSON.stringify({ [selected]: P[selected] }, null, 2)
    : JSON.stringify({ game: game.id, changes: diff(game.PARAMS, P) ?? {} }, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'Copied';
  } catch {
    $('store').textContent = text;
  }
  setTimeout(() => { $('copy').textContent = 'Copy changes'; }, 1500);
});

// --- Start --------------------------------------------------------------------
{
  const build = document.querySelector('meta[name="build"]')?.getAttribute('content');
  $('meta').textContent = build ? `Build ${build}` : 'Build: local';
  switchGame(game);
  window.addEventListener('pagehide', () => { flushDraft(); flushPalette(); });
  /** @param {Store} s */
  const connect = (s) => {
    store = s;
    s.onChange((v) => { versions = v; renderVersions(); });
    s.onPalettes(receivePalettes);
    s.onMix(receiveMix);
  };
  connect(store);
  requestAnimationFrame(frame);
  // as a claude.ai artifact, versions and palettes live in the artifact's database instead
  const use = /** @type {any} */ (window).claude?.use;
  if (use) {
    $('store').textContent = 'Connecting to saved work…';
    /** @type {any} */ (window).claude.use('db').then((/** @type {any} */ db) => {
      if (!db) { $('store').textContent = 'Saved in this browser.'; return; }
      $('store').textContent = 'Saved with this page; Claude can read and add versions and palettes.';
      connect(dbStore(db));
    });
  }
}
