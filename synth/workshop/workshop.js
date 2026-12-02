// The sound workshop: plays each game's real synth (its audio.js) with a
// copy of its PARAMS that the sliders change while it plays, draws what
// comes out, and keeps named versions of a sound. Versions go to the
// artifact's database when the page runs as a claude.ai artifact (so Claude
// can read them and write its own), and to this browser's storage when it's
// served from the repo. Presentation only; no game imports this.

import { GAMES } from './games.js';
import { clone, diff, apply, rangeFor, leaves, getPath, setPath } from '../params.js';

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const WAVES = ['sine', 'triangle', 'square', 'sawtooth'];
const PLAY_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 1.5v11l9-5.5z"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="2.5" y="2.5" width="9" height="9" rx="1"/></svg>';

/** @param {string} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const local = {
  /** @param {string} k */
  get(k) { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } },
  /** @param {string} k @param {unknown} v */
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

// --- State ------------------------------------------------------------------
const remembered = local.get('sound-workshop-view') ?? {};
let game = GAMES.find((g) => g.id === remembered.game) ?? GAMES[0];
/** The live numbers the synth reads; the sliders change these. */
let P = clone(game.PARAMS);
/** A second copy, for playing a saved version without loading it. */
let PA = clone(game.PARAMS);
/** The selected sound's name, or 'bed'. */
let selected = remembered.sound ?? game.sounds[0].name;
/** @type {Record<string, Record<string, number>>} game inputs per sound, per game */
const argValues = {};
let replay = remembered.replay ?? true;

/** @type {AudioContext|null} */ let ctx = null;
/** @type {AnalyserNode|null} */ let analyser = null;
/** @type {any} */ let synth = null;
/** @type {any} */ let audition = null;
let bedOn = false, bedAt = -1;

const item = () => (selected === 'bed' && game.bed ? game.bed : game.sounds.find((s) => s.name === selected) ?? game.sounds[0]);
/** The PARAMS key a sound reads, or null. @param {any} s */
const keyOf = (s) => (s === game.bed ? 'bed' : s.params === undefined ? (s.name in game.PARAMS ? s.name : null) : s.params);
/** @param {any} s */
function argsOf(s) {
  const k = `${game.id}/${s.name}`;
  argValues[k] ??= Object.fromEntries((s.args ?? []).map((/** @type {any} */ a) => [a.name, a.value]));
  return argValues[k];
}
function remember() { local.set('sound-workshop-view', { game: game.id, sound: selected, replay }); }
let draftTimer = 0;
let flushDraft = () => {};
function saveDraft() {
  // taken now: by the time the timer fires, the page may be on another game
  const g = game, cur = P;
  clearTimeout(draftTimer);
  flushDraft = () => { clearTimeout(draftTimer); flushDraft = () => {}; local.set(`sound-workshop-draft-${g.id}`, diff(g.PARAMS, cur) ?? null); };
  draftTimer = window.setTimeout(flushDraft, 300);
}

// --- Audio --------------------------------------------------------------------
async function ensureAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    const master = ctx.createGain();
    master.gain.value = game.volume;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.2;
    master.connect(analyser).connect(ctx.destination);
    synth = game.createSynth(ctx, master, P);
    audition = game.createSynth(ctx, master, PA);
  }
  if (ctx.state !== 'running') await ctx.resume();
}
function closeAudio() {
  bedOn = false;
  if (ctx) ctx.close();
  ctx = analyser = synth = audition = null;
}
/** @param {any} s @param {any} [using] */
async function play(s, using) {
  await ensureAudio();
  if (s === game.bed) { bedOn = !bedOn; renderEditor(); renderSounds(); return; }
  s.play(using ?? synth, argsOf(s));
}
function tickBed() {
  if (ctx && synth && game.bed && ctx.currentTime - bedAt >= 0.05) {
    bedAt = ctx.currentTime;
    const a = argsOf(game.bed);
    synth.bed(game.bed.state(bedOn ? a : { ...a, level: 0 }));
  }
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
  tickBed();
  drawSpec();
  requestAnimationFrame(frame);
}

// --- Games and sounds ---------------------------------------------------------
function renderGames() {
  $('games').innerHTML = GAMES.map((g) => `<button type="button" data-g="${g.id}" aria-pressed="${g === game}">${esc(g.name)}</button>`).join('');
}
$('games').addEventListener('click', (e) => {
  const b = /** @type {HTMLElement} */ (e.target).closest('button');
  const next = GAMES.find((g) => g.id === b?.dataset.g);
  if (!next || next === game) return;
  closeAudio();
  switchGame(next);
});
/** @param {import('./games.js').Game} next */
function switchGame(next) {
  flushDraft();
  game = next;
  P = clone(game.PARAMS);
  PA = clone(game.PARAMS);
  const draft = local.get(`sound-workshop-draft-${game.id}`);
  if (draft) apply(P, draft);
  if (!(selected === 'bed' && game.bed) && !game.sounds.some((s) => s.name === selected)) selected = game.sounds[0].name;
  remember();
  renderGames(); renderSounds(); renderEditor(); renderVersions();
}
function renderSounds() {
  const all = [...game.sounds, ...(game.bed ? [game.bed] : [])];
  $('sounds').innerHTML = all.map((s) => {
    const k = keyOf(s);
    const changed = k && diff(game.PARAMS[k], P[k]) !== undefined;
    const on = s === game.bed && bedOn;
    return `<div class="snd${changed ? ' changed' : ''}" role="option" tabindex="0" aria-selected="${s.name === selected}" data-s="${s.name}">
      <span>${esc(s.name)}</span><i class="dot" title="changed"></i>
      <button type="button" class="play${on ? ' on' : ''}" data-play="${s.name}" aria-label="${on ? 'Stop' : 'Play'} ${esc(s.name)}">${on ? STOP_ICON : PLAY_ICON}</button></div>`;
  }).join('');
}
$('sounds').addEventListener('click', (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  const row = t.closest('.snd');
  if (!(row instanceof HTMLElement)) return;
  const name = row.dataset.s ?? '';
  const s = name === 'bed' && game.bed ? game.bed : game.sounds.find((x) => x.name === name);
  if (name !== selected) { selected = name; remember(); renderSounds(); renderEditor(); renderVersions(); }
  if (t.closest('[data-play]') && s) play(s);
});
$('sounds').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.classList.contains('snd')) e.target.click();
});

// --- The editor ---------------------------------------------------------------
/** Slider position (0–1000) for a value, and back. @param {ReturnType<typeof rangeFor>} r */
const toPos = (r, /** @type {number} */ v) => (r.log ? (Math.log(v / r.min) / Math.log(r.max / r.min)) * 1000 : v);
const fromPos = (r, /** @type {number} */ p) => (r.log ? r.min * (r.max / r.min) ** (p / 1000) : p);
// --- Melodies: notes as semitone steps from the root ------------------------
const INTERVALS = ['root', 'min 2nd', 'maj 2nd', 'min 3rd', 'maj 3rd', '4th', 'tritone', '5th', 'min 6th', 'maj 6th', 'min 7th', 'maj 7th',
  'octave', 'min 9th', 'maj 9th', 'min 10th', 'maj 10th', '11th', 'aug 11th', '12th', 'min 13th', 'maj 13th', 'min 14th', 'maj 14th', '2 octaves'];
const STEP_MIN = -12, STEP_MAX = 24;
/** The nearest semitone step to a ratio. @param {number} r */
const stepOf = (r) => Math.round(12 * Math.log2(r));
/** @param {number} n */
const stepLabel = (n) => (n >= 0 ? INTERVALS[n] : `${INTERVALS[-n]} below`);
/** The ratio for a step, keeping the game's own value when it rounds to the same step. @param {number} n @param {number|undefined} base */
const ratioOf = (n, base) => (typeof base === 'number' && stepOf(base) === n ? base : 2 ** (n / 12));
/** @param {string} path a dotted path to one note, e.g. capture.notes.2 */
const isMelody = (path) => (game.melodies ?? []).includes(path.replace(/\.\d+$/, ''));
/** @param {number} r */
const ratioText = (r) => `×${Number(r.toFixed(3))}`;

/** Rounds a log slider's value to three significant figures. @param {number} v */
const tidy = (v) => Number(v.toPrecision(3));

/**
 * One control row. `path` is a dotted path into `tree`; `base` is the default.
 * @param {string} path @param {string} label @param {any} v @param {any} base @param {{min:number,max:number,step:number,log?:boolean}|null} [r]
 */
function rowHtml(path, label, v, base, r) {
  const changed = base !== undefined && JSON.stringify(base) !== JSON.stringify(v);
  const id = `p-${path.replace(/\W/g, '-')}`;
  let control;
  if (typeof v === 'number' && isMelody(path)) {
    const now = stepOf(v);
    const opts = [];
    for (let n = Math.min(STEP_MIN, now); n <= Math.max(STEP_MAX, now); n++) opts.push(`<option value="${n}"${n === now ? ' selected' : ''}>${stepLabel(n)}</option>`);
    control = `<select id="${id}" data-melody="${esc(path)}">${opts.join('')}</select><span class="ratio" data-ratio>${ratioText(v)}</span>`;
  } else if (typeof v === 'string') {
    const opts = WAVES.includes(v) ? WAVES : [v];
    control = `<select id="${id}" data-path="${esc(path)}">${opts.map((o) => `<option${o === v ? ' selected' : ''}>${o}</option>`).join('')}</select><span></span>`;
  } else {
    const rr = r ?? rangeFor(label, typeof base === 'number' ? base : v);
    const lo = Math.min(rr.min, v), hi = Math.max(rr.max, v);
    const range = { ...rr, min: lo, max: hi };
    control = `<input type="range" id="${id}" data-path="${esc(path)}" data-r='${JSON.stringify(range)}'
      min="${rr.log ? 0 : lo}" max="${rr.log ? 1000 : hi}" step="${rr.log ? 1 : rr.step || 'any'}" value="${toPos(range, v)}">
      <input type="number" data-num="${esc(path)}" step="any" value="${v}" aria-label="${esc(label)} value">`;
  }
  return `<div class="row${changed ? ' changed' : ''}" data-row="${esc(path)}"><label for="${id}">${esc(label)}</label>${control}
    <button type="button" class="reset" data-reset="${esc(path)}" title="Back to the game's value" aria-label="Reset ${esc(label)}">↺</button></div>`;
}

function renderEditor() {
  const s = item();
  const k = keyOf(s);
  const isBed = s === game.bed;
  const changed = k && diff(game.PARAMS[k], P[k]) !== undefined;
  let html = `<div class="bar"><h2>${esc(s.name)}</h2>
    <button type="button" class="btn primary" id="go">${isBed ? (bedOn ? 'Stop' : 'Start') : 'Play'}</button>
    ${isBed ? '' : `<label class="chk"><input type="checkbox" id="replay"${replay ? ' checked' : ''}> Play on release</label>`}
    <button type="button" class="btn" id="resetAll"${changed ? '' : ' disabled'}>Reset sound</button></div>`;
  if (s.args?.length) {
    const a = argsOf(s);
    html += `<div class="group inputs"><h3>${isBed ? 'Sea state' : 'Game inputs'}</h3>${s.args.map((/** @type {any} */ x) => rowHtml(`@${x.name}`, x.name, a[x.name], undefined, x)).join('')}</div>`;
  }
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
  const base = path.startsWith('@') ? undefined : getPath(game.PARAMS, path);
  row.classList.toggle('changed', base !== undefined && JSON.stringify(base) !== JSON.stringify(v));
  const ratio = row.querySelector('[data-ratio]');
  if (ratio && typeof v === 'number') ratio.textContent = ratioText(v);
  const mel = /** @type {HTMLSelectElement|null} */ (row.querySelector('[data-melody]'));
  if (mel && typeof v === 'number') mel.value = String(stepOf(v));
  const num = /** @type {HTMLInputElement|null} */ (row.querySelector('[data-num]'));
  if (num && document.activeElement !== num) num.value = String(v);
  const rng = /** @type {HTMLInputElement|null} */ (row.querySelector('input[type=range]'));
  if (rng && document.activeElement !== rng) rng.value = String(toPos(JSON.parse(rng.dataset.r ?? '{}'), v));
  const k = keyOf(item());
  /** @type {HTMLButtonElement} */ ($('resetAll')).disabled = !(k && diff(game.PARAMS[k], P[k]) !== undefined);
  $('sounds').querySelector(`[data-s="${CSS.escape(selected)}"]`)?.classList.toggle('changed', !!(k && diff(game.PARAMS[k], P[k]) !== undefined));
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
    const path = t.dataset.melody;
    setValue(path, ratioOf(Number(t.value), getPath(game.PARAMS, path)));
  } else if (t.tagName === 'SELECT') {
    setValue(t.dataset.path ?? '', t.value);
  } else if (t.id === 'replay') {
    replay = t.checked; remember();
  }
});
$('editor').addEventListener('change', (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  if (t.id !== 'replay' && replay && item() !== game.bed) play(item());
});
$('editor').addEventListener('click', (e) => {
  const t = /** @type {HTMLElement} */ (e.target);
  if (t.id === 'go') play(item());
  const reset = t.closest('[data-reset]');
  if (reset instanceof HTMLElement) {
    const path = reset.dataset.reset ?? '';
    if (!path.startsWith('@')) { setValue(path, clone(getPath(game.PARAMS, path))); renderEditor(); }
  }
  if (t.id === 'resetAll') {
    const k = keyOf(item());
    if (k) { P[k] = clone(game.PARAMS[k]); saveDraft(); renderEditor(); renderSounds(); }
  }
});
document.addEventListener('keydown', (e) => {
  const tag = /** @type {HTMLElement} */ (e.target).tagName;
  if (e.key === ' ' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) { e.preventDefault(); play(item()); }
});

// --- Versions -----------------------------------------------------------------
/**
 * @typedef {{ id: string, game: string, sound: string, name: string, note?: string, author: string, at: string, changes: any }} Version
 * @typedef {{ kind: string, onChange: (cb: (v: Version[]) => void) => void, add: (v: Omit<Version, 'id'>) => Promise<void>, remove: (id: string) => Promise<void> }} Store
 */
/** @type {Version[]} */
let versions = [];

/** @returns {Store} */
function localStore() {
  const KEY = 'sound-workshop-versions';
  /** @type {(v: Version[]) => void} */ let cb = () => {};
  const all = () => /** @type {Version[]} */ (local.get(KEY) ?? []);
  return {
    kind: 'local',
    onChange(f) { cb = f; f(all()); },
    async add(v) { const next = [...all(), { ...v, id: `l${Date.now().toString(36)}` }]; local.set(KEY, next); cb(next); },
    async remove(id) { const next = all().filter((v) => v.id !== id); local.set(KEY, next); cb(next); },
  };
}
/** @param {any} db @returns {Store} */
function dbStore(db) {
  const col = db.collection('versions');
  return {
    kind: 'db',
    onChange(f) {
      const timer = setTimeout(() => { $('store').textContent = 'The saved versions can’t be reached yet.'; }, 10000);
      col.onSnapshot((/** @type {any} */ snap) => {
        if (!snap.metadata.fromCache) clearTimeout(timer);
        f(snap.docs.map((/** @type {any} */ d) => ({ ...d.data(), id: d.id })));
      }, (/** @type {any} */ err) => { clearTimeout(timer); $('store').textContent = `Saved versions unavailable (${err.code}).`; });
    },
    async add(v) { await col.add(v); },
    async remove(id) { await col.doc(id).delete(); },
  };
}
/** @type {Store} */
let store = localStore();

/** A short list of what a version changes, against the game's values. @param {any} base @param {any} changes */
function summary(base, changes) {
  return leaves(changes).map(([path, , v]) => {
    const was = getPath(base, path);
    return `${path} ${was === undefined ? '' : `${JSON.stringify(was)}→`}${JSON.stringify(v)}`;
  });
}
function renderVersions() {
  const k = keyOf(item());
  const mine = versions.filter((v) => v.game === game.id && v.sound === k).sort((a, b) => (a.at < b.at ? 1 : -1));
  /** @type {HTMLButtonElement} */ ($('save')).disabled = !k;
  if (!k) { $('vlist').innerHTML = '<p class="empty">Nothing to save for this sound yet.</p>'; return; }
  $('vlist').innerHTML = mine.length ? mine.map((v) => {
    const lines = summary(game.PARAMS[k], v.changes ?? {});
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
  const merged = clone(game.PARAMS[k]);
  if (typeof merged === 'object') apply(merged, v.changes ?? {});
  if (act === 'play') {
    PA[k] = merged;
    await play(item(), audition);
  } else if (act === 'load') {
    P[k] = merged;
    saveDraft(); renderEditor(); renderSounds();
  } else if (act === 'del') {
    // the page can't use confirm(): a second click within three seconds deletes
    if (t.dataset.armed) { await store.remove(v.id).catch(() => { t.textContent = 'Failed'; }); return; }
    t.dataset.armed = '1'; t.textContent = 'Sure?';
    setTimeout(() => { delete t.dataset.armed; t.textContent = 'Delete'; }, 3000);
  }
});
$('save').addEventListener('click', async () => {
  const k = keyOf(item());
  if (!k) return;
  const name = /** @type {HTMLInputElement} */ ($('vname')).value.trim() || `${item().name} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const note = /** @type {HTMLTextAreaElement} */ ($('vnote')).value.trim();
  const b = /** @type {HTMLButtonElement} */ ($('save'));
  b.disabled = true;
  try {
    await store.add({ game: game.id, sound: k, name, note, author: 'you', at: new Date().toISOString(), changes: diff(game.PARAMS[k], P[k]) ?? {} });
    /** @type {HTMLInputElement} */ ($('vname')).value = '';
    /** @type {HTMLTextAreaElement} */ ($('vnote')).value = '';
  } catch (err) {
    $('store').textContent = `Couldn’t save: ${/** @type {any} */ (err)?.code ?? err}`;
  }
  b.disabled = false;
});
$('copy').addEventListener('click', async () => {
  const text = JSON.stringify({ game: game.id, changes: diff(game.PARAMS, P) ?? {} }, null, 2);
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
  window.addEventListener('pagehide', () => flushDraft());
  store.onChange((v) => { versions = v; renderVersions(); });
  requestAnimationFrame(frame);
  // as a claude.ai artifact, versions live in the artifact's database instead
  const use = /** @type {any} */ (window).claude?.use;
  if (use) {
    $('store').textContent = 'Connecting to the saved versions…';
    /** @type {any} */ (window).claude.use('db').then((/** @type {any} */ db) => {
      if (!db) { $('store').textContent = 'Saved in this browser.'; return; }
      store = dbStore(db);
      $('store').textContent = 'Saved with this page; Claude can read and add versions.';
      store.onChange((v) => { versions = v; renderVersions(); });
    });
  }
}
