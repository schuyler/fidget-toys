// Prompt Critical: the control panel (DESIGN.md, Look). Presentation only:
// the reactor changes only through shift.js's tick(), whose input goes to
// setControls and scram. Floats and Math.random are fine here.
//
// Settings (CHOICES, as the other toys) are kept in localStorage.
// URL: ?seed=N plays a given shift. ?debug shows hidden state, and with it
// &speed=N runs N ticks per tick's worth of real time (same ticks, so the
// same game; for tests).

import { createGame, tick, isOver, scramVerdict, byTheBook, TICK } from './shift.js';
import { readouts, margin, DEFAULTS } from './sim.js';
import { setSeg } from './seg7.js';
import { wireHome } from '../../shared/home.js';

const HOUR = 3600;
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const params = new URLSearchParams(location.search);
/** ?perf: frame timings, loaded only when asked for (shared/perf-panel.js); null until then and without the flag. */
/** @type {{ begin: (now: number) => void, end: (mode: string) => void } | null} */
let perf = null;
if (params.has('perf')) import('../../shared/perf-panel.js').then((m) => { perf = m.createPerf(params); });
const debug = params.has('debug');
const speed = debug ? Math.max(1, Math.min(200, Number(params.get('speed')) || 1)) : 1;
/** ?debug&handover=H: the night ends at H:00 instead of 08:00 (for tests). */
const handover = debug ? Math.max(0, Math.min(8, Math.round(Number(params.get('handover')) || 0))) : 0;

// The settings players see: two choices, each a preset. The tuning parameters
// live in sim.js, orders.js, upsets.js and script.js and aren't exposed.
// shift: the night plan (script.js, 00:00 to the 08:00 handover) or open-ended.
// level: the pace, as game seconds per physics second (xenonScale). Kinetics,
// rods and pump surges run in physics time, so they're as fast at every level;
// xenon, orders and the clock run in game time, so Easy gives twice the real
// time to see a pit coming. Hard is the tuning the headless results use.
// Easy also never starts the night in the pit (startPit: a first night
// shouldn't open on a poisoned reactor); headless.js LEVELS matches these.
const CHOICES = {
  shift: { night: 1, open: 0 },
  level: {
    easy: { xenonScale: 60, startPit: 0 },
    normal: { xenonScale: 96, startPit: 0.33 },
    hard: { xenonScale: 120, startPit: 0.33 },
  },
};
const SHIFT_NAMES = { night: 'Night', open: 'Open' };
const LEVEL_NAMES = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
const SETTINGS_KEY = 'prompt-critical-settings-v1';
const defaultSettings = { shift: 'night', level: 'easy' };
/** @param {any} raw @returns {{ shift: keyof typeof CHOICES.shift, level: keyof typeof CHOICES.level }} */
function sanitize(raw) {
  const out = /** @type {any} */ ({ ...defaultSettings });
  if (raw && typeof raw === 'object') {
    for (const k of /** @type {const} */ (['shift', 'level'])) {
      if (typeof raw[k] === 'string' && Object.hasOwn(CHOICES[k], raw[k])) out[k] = raw[k];
    }
  }
  return out;
}
let settings = sanitize(null);
try { settings = sanitize(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null')); } catch { /* storage unavailable: use defaults */ }

/** @type {ReturnType<typeof createGame>} */
let game;
let seed = 0;
let running = false;     // the loop is stepping (started, not paused, not over)
let started = false;
let over = false;
/** What the controls ask for, and what the reactor was last told. */
let want = { rodsTarget: 30, flowTarget: 1 };
let sent = { ...want };
let scramPending = false;
let scramPressed = false; // the player pressed AZ-5 (not the protection)
/** What the authorities made of that AZ-5, and which rules had been broken by then. */
let verdict = /** @type {'' | 'heroic' | 'sacked' | 'sabotage'} */ ('');
let broken = { rods: false };
let acc = 0, last = 0;

// ---- Formatting ---------------------------------------------------------------

/** Shift clock (game seconds) as HH:MM from 00:00. @param {number} t */
function hhmm(t) {
  const m = Math.floor(t / 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Rods to the nearest quarter, without trailing zeros (30, 29.5, 29.75). @param {number} r */
const rodsText = (r) => String(Math.round(r * 4) / 4);

/** How fast output is moving, in words, from the growth rate (1/s). @param {number} g */
function trend(g) {
  if (!Number.isFinite(g)) return { text: 'EXCURSION', cls: 'bad' };
  const t = Math.LN2 / Math.abs(g); // doubling (or halving) time, s
  if (t > 600) return { text: 'steady', cls: '' };
  if (g < 0) return { text: t < 60 ? 'falling fast' : 'falling', cls: '' };
  if (t < DEFAULTS.alarmDoubling) return { text: 'EXCURSION', cls: 'bad' };
  return t < 60 ? { text: 'rising fast', cls: 'warn' } : { text: 'rising', cls: '' };
}

/** The output bar's scale, MWe, and how far ahead its diamond looks (physics s). */
const SCALE_MWE = 1200;
const AHEAD = 15;
/** Position on the output bar, 0..100 (%). @param {number} mwe */
const pct = (mwe) => Math.max(0, Math.min(100, (100 * mwe) / SCALE_MWE));

// ---- Teletype -----------------------------------------------------------------

/** @param {string} text @param {string} [cls] */
function teletype(text, cls = '') {
  const li = document.createElement('li');
  li.textContent = `${hhmm(game.reactor.clock)} ${text}`;
  if (cls) li.className = cls;
  const ol = $('teletype');
  const atBottom = ol.scrollTop + ol.clientHeight >= ol.scrollHeight - 4;
  ol.append(li);
  while (ol.children.length > 300) ol.firstElementChild?.remove();
  if (atBottom) ol.scrollTop = ol.scrollHeight;
  // The phone strip shows the latest line.
  $('s-last').textContent = li.textContent;
  $('s-last').className = cls;
}

/** @param {import('./orders.js').Order} o */
function orderLine(o) {
  const endAt = game.shift.endAt;
  const end = endAt && o.end >= endAt ? 'HANDOVER' : hhmm(o.end);
  if (o.kind === 'test') return `DISPATCH: TURBINE TEST. HOLD ${o.target} MWe ±${o.tol} TO ${end}.`;
  const why = o.kind === 'low' ? (Math.random() < 0.5 ? 'GRID SURPLUS. ' : 'MAINTENANCE. ') : o.kind === 'urgent' ? 'URGENT. ' : '';
  return `DISPATCH: ${why}${o.target} MWe ±${o.tol} BY ${hhmm(o.deadline)}, HOLD TO ${end}.`;
}

/** Pump numbers for the teletype (flavour only). @param {number} k */
function pumps(k) {
  const all = [1, 2, 3, 4, 5, 6, 7, 8].sort(() => Math.random() - 0.5).slice(0, k).sort();
  return all.map((n) => `MCP-${n}`).join(',');
}

/** Whether the teletype last reported cavitation (red), so it reports it clearing once. */
let cavRed = false;

/** Turbine trips in progress, so stacked ones get one pair of teletype lines. */
let turbineTrips = 0;

/** @param {{ sim: import('./sim.js').SimEvent[], shift: import('./orders.js').ShiftEvent[] }} ev */
function report(ev) {
  for (const e of ev.sim) {
    // Turbine trips are always turbine 7 (turbine 8 is the night's test
    // turbine). The night plan can stack two at once: one line for the lot.
    if (e.type === 'upset' && e.kind === 'turbine') { if (turbineTrips++ === 0) teletype('TURBINE 7 TRIPPED.', 'bad'); }
    else if (e.type === 'upsetEnd' && e.kind === 'turbine') { if (--turbineTrips === 0) teletype('TURBINE 7 BACK ON LINE.'); }
    else if (e.type === 'upset') {
      if (e.kind === 'pump') teletype(`${pumps(1)} TRIPPED${e.cause === 'cavitation' ? ' ON CAVITATION' : ''}. STANDBY STARTING.`, 'bad');
      else if (e.kind === 'coast') teletype('TURBINE 8 RUNDOWN STARTED. MCP-5,6,7,8 COASTING DOWN.', 'bad');
      else teletype(`6 kV BUS ${1 + Math.floor(Math.random() * 4)} LOST. ${pumps(3)} TRIPPED.`, 'bad');
    } else if (e.type === 'upsetEnd') teletype('MAIN CIRCULATION FLOW RESTORED.');
    else if (e.type === 'relief') teletype(e.open ? 'RELIEF VALVES OPEN.' : 'RELIEF VALVES SHUT.', e.open ? 'bad' : '');
    else if (e.type === 'dryout') teletype(e.on ? 'CHANNEL DRYOUT.' : 'DRYOUT CLEARED.', e.on ? 'bad' : '');
    else if (e.type === 'cavitation') {
      // Only the red state prints, and its end: amber is the lamp's business.
      if (e.level === 2) { cavRed = true; teletype('PUMP CAVITATION.', 'bad'); }
      else if (cavRed) { cavRed = false; teletype('CAVITATION CLEARED.'); }
    }
    else if (e.type === 'shutdown') teletype('REACTOR SHUT DOWN.');
    else if (e.type === 'meltdown') teletype(e.cause === 'prompt' ? 'PROMPT CRITICAL.' : 'FUEL MELTING.', 'bad');
  }
  for (const e of ev.shift) {
    if (e.type === 'order') teletype(orderLine(e.order), 'order');
    else if (e.type === 'met') teletype('ORDER MET.', 'good');
    else if (e.type === 'missed') teletype('ORDER MISSED.', 'bad');
    else if (e.type === 'inspection') {
      const r = e.report;
      teletype(`INSPECTOR VISITED ${hhmm(r.visit)}. MARGIN ${Math.round(r.margin)} RODS. ${r.reprimand ? 'REPRIMAND.' : 'NO REMARKS.'}`, r.reprimand ? 'bad' : '');
    } else if (e.type === 'sacked') teletype('YOU ARE RELIEVED OF DUTY.', 'bad');
    else if (e.type === 'note') {
      const n = e.note;
      teletype(n.what === 'scheduled' ? `TURBINE 8 RUNDOWN TEST SCHEDULED FOR ${hhmm(n.test)}.`
        : n.what === 'postponed' ? `TURBINE TEST POSTPONED TO ${hhmm(n.test)}.` : 'TURBINE TEST CANCELLED.');
    } else if (e.type === 'handover') teletype('HANDED OVER TO THE MORNING SHIFT.', 'good');
  }
}

// ---- Drawing ------------------------------------------------------------------

/**
 * An annunciator tile: dark, amber (getting close) or red (act now).
 * @param {string} id @param {0|1|2} level
 */
function lamp(id, level) {
  const el = $(id);
  el.classList.toggle('on', level > 0);
  el.classList.toggle('amber', level === 1);
}
/** Lamps the phone ticker repeats when lit, with short names. */
const STRIP_LAMPS = [['l-period', 'SURGE'], ['l-pump', 'PUMP'], ['l-cav', 'CAVIT'], ['l-dry', 'DRY'], ['l-damage', 'FUEL'], ['l-az5', 'SCRAM'], ['l-low', 'LOW'], ['l-high', 'HIGH']];
let shownLamps = '';

/** Amber thresholds: a step short of each red one (presentation only). */
const AMBER = { doubling: 30, quality: 0.1, temp: 200 };

/** Recent ratings, to show which way it's moving: [ticks, rating], about a real second's worth. */
/** @type {[number, number][]} */
let ratingHist = [];

/** @type {ReturnType<typeof setTimeout> | undefined} */
let clockFlashTimer;

function draw() {
  const s = game.reactor, sh = game.shift, r = readouts(s), o = sh.order;

  // The order, the clock and where we are in the order.
  setSeg($('clock'), hhmm(r.clock));
  // Slow motion (sim.js slows time near the edge): the clock pulses slowly, and
  // flashes amber three times going in, green three times coming out.
  const clockEl = $('clock'), slowNow = r.slow < 0.99;
  if (slowNow !== clockEl.classList.contains('slow')) {
    clockEl.classList.remove('flash-amber', 'flash-green');
    void clockEl.getBoundingClientRect(); // restart the animation if one was running
    clockEl.classList.add(slowNow ? 'flash-amber' : 'flash-green');
    clearTimeout(clockFlashTimer);
    clockFlashTimer = setTimeout(() => clockEl.classList.remove('flash-amber', 'flash-green'), 950);
  }
  clockEl.classList.toggle('slow', slowNow);
  setSeg($('order'), String(o.target).padStart(4));
  $('order-tol').textContent = `±${o.tol}`;
  const span = o.end - o.start;
  $('tl-ramp').style.width = `${(100 * (o.deadline - o.start)) / span}%`;
  $('tl-hold').style.width = `${(100 * (o.end - o.deadline)) / span}%`;
  $('tl-now').style.left = `${Math.min(100, (100 * (r.clock - o.start)) / span)}%`;
  const inBand = Math.abs(r.electricMW - o.target) <= o.tol;
  // Out of the order's band: amber before the deadline, red (costing rating) after.
  const out = inBand ? 0 : r.clock < o.deadline ? 1 : 2;
  lamp('l-low', r.electricMW < o.target ? out : 0);
  lamp('l-high', r.electricMW > o.target ? out : 0);
  setSeg($('rating'), String(Math.max(0, Math.round(sh.rating))).padStart(3));
  $('rating-bar').style.width = `${Math.max(0, sh.rating)}%`;
  $('rating-bar').classList.toggle('low', sh.rating < 30);
  ratingHist.push([game.ticks, sh.rating]);
  while (ratingHist.length > 2 && game.ticks - ratingHist[1][0] >= 30) ratingHist.shift();
  const dr = sh.rating - ratingHist[0][1];
  const rt = $('rating-trend');
  rt.textContent = dr > 0.05 ? '▲' : dr < -0.05 ? '▼' : '';
  rt.className = `rating-trend${dr < -0.05 ? ' down' : ''}`;

  // Output, the order's band, and where output is heading.
  // Four digits: a runaway past 9999 MWe pegs the counter rather than widening it.
  setSeg($('mwe'), String(Math.max(0, Math.min(9999, Math.round(r.electricMW)))).padStart(4));
  const running = r.status === 'running';
  const tr = running ? trend(r.growthRate) : { text: r.status === 'meltdown' ? 'MELTDOWN' : 'SCRAM', cls: 'bad' };
  $('trend').textContent = tr.text;
  $('trend').className = `trend ${tr.cls}`;
  const lo = pct(o.target - o.tol), hi = pct(o.target + o.tol);
  $('p-band').style.left = `${lo}%`;
  $('p-band').style.width = `${hi - lo}%`;
  $('p-band').classList.toggle('in', inBand);
  const now = pct(r.electricMW);
  // Presentation may use exp: the projection is only a guide (the period meter's
  // reading held for AHEAD seconds), not the sim.
  const ahead = Number.isFinite(r.growthRate) ? pct(r.electricMW * Math.exp(Math.min(5, r.growthRate * AHEAD))) : 100;
  $('p-fill').style.width = `${now}%`;
  $('p-ghost').style.left = `${ahead}%`;
  $('p-ghost').classList.toggle('bad', r.periodAlarm || tr.cls === 'bad');
  $('p-ghost').hidden = !running;
  $('p-arrow').style.left = `${Math.min(now, ahead)}%`;
  $('p-arrow').style.width = `${Math.abs(ahead - now)}%`;
  $('p-arrow').hidden = !running;

  // Instruments
  setSeg($('g-temp'), String(Math.round(r.coreTemp)).padStart(4));
  $('b-temp').style.width = `${Math.max(0, Math.min(100, r.coreTemp / 16))}%`;
  $('b-temp').classList.toggle('bad', r.coreTemp > s.params.damageTemp);
  setSeg($('g-steam'), (100 * r.steam).toFixed(1).padStart(4));
  $('b-steam').style.width = `${Math.max(0, Math.min(100, (100 * r.steam) / 0.7))}%`;
  $('b-steam').classList.toggle('bad', r.dryout);

  // Where the rods and the pumps' flow actually are, under the sliders (thumb = what you asked for).
  $('m-rods').style.left = `${(100 * r.rods) / s.params.rodCount}%`;
  $('m-p').style.left = `${Math.max(0, Math.min(100, (100 * (6 * r.flow - 4)) / 4))}%`;

  const p = s.params;
  const rising = running && Number.isFinite(r.growthRate) && r.growthRate > Math.LN2 / AMBER.doubling;
  lamp('l-period', r.periodAlarm ? 2 : rising ? 1 : 0);
  lamp('l-pump', r.pumpLamp ? 2 : 0);
  lamp('l-dry', r.dryout ? 2 : r.quality > p.dryoutRatio - AMBER.quality ? 1 : 0);
  lamp('l-cav', r.status === 'running' ? r.cavitation : 0);
  lamp('l-damage', r.damageLamp ? 2 : r.coreTemp > p.damageTemp - AMBER.temp ? 1 : 0);
  lamp('l-az5', r.status !== 'running' ? 2 : 0);

  // Phone ticker: the latest teletype line, and whichever lamps are lit.
  const lit = STRIP_LAMPS.filter(([id]) => $(id).classList.contains('on'));
  const key = lit.map(([id, short]) => `${short}${$(id).classList.contains('amber') ? '~' : ''}`).join(' ');
  if (key !== shownLamps) {
    shownLamps = key;
    $('s-lamps').replaceChildren(...lit.map(([id, short]) => {
      const el = document.createElement('span');
      el.className = $(id).className;
      el.textContent = short;
      return el;
    }));
  }

  if (debug) {
    $('debug').textContent = `seed ${seed}  tick ${game.ticks}  Xe ${s.X.toFixed(3)}  I ${s.I.toFixed(3)}  r ${s.r < 0 ? '−' : ''}$${Math.abs(s.r).toFixed(3)}`
      + `  true margin ${margin(s).toFixed(1)}  slow ×${s.slow.toFixed(2)}  damage ${s.damage.toFixed(3)}  ${s.status}/${sh.status}  speed ×${speed}`;
  }
}

/** Put the controls where the reactor's targets are (after a new game). */
function syncControls() {
  const r = readouts(game.reactor);
  want = { rodsTarget: r.rodsTarget, flowTarget: r.flowTarget };
  sent = { ...want };
  showControls();
  setCover(false);
}

function showControls() {
  /** @type {HTMLInputElement} */ ($('rods')).value = String(want.rodsTarget);
  /** @type {HTMLInputElement} */ ($('pumps')).value = String(6 * want.flowTarget);
  setSeg($('c-rods'), want.rodsTarget.toFixed(2).padStart(5));
  setSeg($('c-p'), (6 * want.flowTarget).toFixed(2).padStart(4));
}

/**
 * The AZ-5 cover. Opened, it arms the button, but only after ARM_DELAY ms, so
 * a fast double tap on the cover can't press AZ-5 by accident.
 */
const ARM_DELAY = 400;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let armTimer;
/** @param {boolean} open */
function setCover(open) {
  clearTimeout(armTimer);
  const cover = $('cover'), az5 = /** @type {HTMLButtonElement} */ ($('az5'));
  cover.classList.toggle('open', open);
  cover.setAttribute('aria-pressed', String(open));
  cover.title = open ? 'Close the cover' : 'Open the cover to arm AZ-5';
  az5.disabled = true;
  if (open) armTimer = setTimeout(() => { az5.disabled = game.reactor.status !== 'running'; }, ARM_DELAY);
}

function lockControls() {
  clearTimeout(armTimer);
  for (const id of ['rods', 'pumps', 'rods-in', 'rods-out', 'p-up', 'p-down', 'cover', 'az5']) {
    /** @type {HTMLInputElement} */ ($(id)).disabled = true;
  }
}
function unlockControls() {
  for (const id of ['rods', 'pumps', 'rods-in', 'rods-out', 'p-up', 'p-down', 'cover']) {
    /** @type {HTMLInputElement} */ ($(id)).disabled = false;
  }
}

// ---- Loop ---------------------------------------------------------------------

/** One tick, with whatever the controls changed since the last. */
function step() {
  /** @type {import('./shift.js').Input} */
  const input = {};
  if (want.rodsTarget !== sent.rodsTarget) input.rodsTarget = want.rodsTarget;
  if (want.flowTarget !== sent.flowTarget) input.flowTarget = want.flowTarget;
  if (scramPending) {
    input.scram = true;
    scramPending = false;
    scramPressed = game.reactor.status === 'running';
    if (scramPressed) {
      verdict = scramVerdict(game);
      broken = { rods: game.book.minRods < game.shift.params.minRods };
    }
  }
  sent = { ...want };
  const wasRunning = game.reactor.status === 'running';
  report(tick(game, input));
  if (wasRunning && game.reactor.status !== 'running') lockControls();
}

/** @param {number} now */
function frame(now) {
  if (!running) return;
  acc += Math.min(250, now - last);
  last = now;
  const ms = TICK * 1000;
  let n = 0;
  while (acc >= ms && n < 8) {
    for (let i = 0; i < speed && !isOver(game); i++) step();
    acc -= ms;
    n++;
    if (isOver(game)) break;
  }
  if (acc > ms * 8) acc = 0; // fell behind (a slow device): drop the backlog rather than spiral
  perf?.begin(now);
  draw();
  perf?.end('play');
  if (isOver(game)) { finish(); return; }
  requestAnimationFrame(frame);
}

function resume() {
  if (!started || over || running) return;
  running = true;
  last = performance.now();
  acc = 0;
  $('btn-pause').textContent = 'Pause';
  requestAnimationFrame(frame);
}
function pause() {
  if (!running) return;
  running = false;
  $('btn-pause').textContent = 'Resume';
}

// ---- Shifts -------------------------------------------------------------------

/** @param {number} s */
function newGame(s) {
  seed = s;
  const q = new URLSearchParams(location.search);
  q.set('seed', String(seed));
  history.replaceState(null, '', `?${q.toString().replace(/=(&|$)/g, '$1')}`);
  const night = CHOICES.shift[settings.shift];
  game = createGame(seed, { script: night, ...CHOICES.level[settings.level], ...(night && handover ? { shiftHours: handover } : {}) });
  over = false;
  scramPending = false;
  scramPressed = false;
  verdict = '';
  $('teletype').replaceChildren();
  turbineTrips = 0;
  ratingHist = [];
  $('start-seed').textContent = `#${seed} · ${SHIFT_NAMES[settings.shift]} · ${LEVEL_NAMES[settings.level]}`;
  syncControls();
  unlockControls();
  draw();
}

function start() {
  /** @type {HTMLDialogElement} */ ($('start')).close();
  /** @type {HTMLDialogElement} */ ($('end')).close();
  started = true;
  if (game.startPit) {
    // The evening shift cut power: the night starts in the pit.
    teletype(`SHIFT ${seed} BEGINS. UNIT AT ${game.startPit.mwe} MWe SINCE ${hhmm(game.startPit.since)}, ${rodsText(readouts(game.reactor).rods)} RODS IN.`);
  } else if (game.dayHours) {
    // The clue: how long the unit has held half power says how much xenon is coming.
    teletype(`SHIFT ${seed} BEGINS. UNIT AT HALF POWER SINCE ${String(24 - game.dayHours).padStart(2, '0')}:00, ${rodsText(readouts(game.reactor).rods)} RODS IN.`);
  } else teletype(`SHIFT ${seed} BEGINS. UNIT AT FULL POWER, ${Math.round(readouts(game.reactor).rods)} RODS IN.`);
  teletype(orderLine(game.shift.order), 'order');
  resume();
}

/**
 * The rating's sources, from its start, in words: "started 80, +40 holding in
 * band, −12 out of band, ...". Sources that never moved are left out.
 * @param {import('./orders.js').Shift} sh
 */
function ratingLedger(sh) {
  const L = sh.ledger;
  const parts = [[L.hold, 'holding in band'], [L.met, 'orders met'], [L.out, 'out of band'], [L.reprimand, 'reprimands']]
    .filter(([v]) => Math.round(/** @type {number} */ (v)) !== 0)
    .map(([v, what]) => `${/** @type {number} */ (v) > 0 ? '+' : '−'}${Math.abs(Math.round(/** @type {number} */ (v)))} ${what}`);
  return [`started ${sh.params.startRating}`, ...parts].join(', ');
}

function finish() {
  running = false;
  over = true;
  const s = game.reactor, sh = game.shift;
  const hours = s.clock / HOUR;
  let title, why;
  if (s.status === 'meltdown') {
    title = s.cause === 'prompt' ? 'PROMPT CRITICAL' : 'FUEL MELTED';
    why = s.cause === 'prompt'
      ? (scramPressed ? 'AZ-5 drove every rod in at once, and their graphite tips pushed the reactor past prompt critical before the absorbers arrived.'
        : 'Power ran away faster than delayed neutrons could hold it.')
      : 'The fuel overheated and melted. Inserting rods steadily would have brought power down.';
  } else if (sh.status === 'done') {
    title = 'SHIFT HANDED OVER';
    why = `You made it to ${hhmm(sh.endAt)} and handed the unit over in one piece. Your score is your rating at handover.`;
  } else if (sh.status === 'sacked') {
    title = 'SACKED';
    why = 'Your rating reached zero. The dispatcher has found someone else.';
  } else if (verdict === 'heroic') {
    title = 'DECORATED FOR HEROISM';
    why = 'The reactor was heading for a meltdown, and you had kept to the operating rules all shift. AZ-5 shut it down safely.';
  } else if (verdict === 'sacked' && broken.rods) {
    title = 'SACKED';
    why = 'AZ-5 shut the reactor down safely, but earlier in the shift you ran with fewer than 15 rods in. The inquiry starts there.';
  } else if (verdict === 'sacked') {
    title = 'SACKED';
    why = 'You pressed AZ-5 over trouble the rods could have handled. The reactor is safe. Your job isn\'t.';
  } else {
    title = 'PUT ON TRIAL FOR SABOTAGE';
    why = 'Nothing was wrong when you pressed AZ-5. Shutting down a healthy reactor looks deliberate.';
  }
  // The night scores the rating at handover or at a heroic AZ-5. Any other safe
  // AZ-5 is a bail-out: the rating times the share of the night worked. A
  // sabotage AZ-5, a sacking or a meltdown scores 0 (DESIGN.md, "Losing and
  // ending"). Open-ended shifts score the hours, unless they melted.
  const night = sh.endAt > 0;
  let nightScore = 0;
  if (s.status !== 'meltdown') {
    if (sh.status === 'done' || verdict === 'heroic') nightScore = Math.round(sh.rating);
    else if (verdict === 'sacked') nightScore = Math.round(sh.rating * Math.min(1, s.clock / sh.endAt));
  }
  const score = s.status === 'meltdown' ? 0 : hours;
  $('end-title').textContent = title;
  $('end-title').classList.toggle('bad', s.status === 'meltdown');
  $('end-title').classList.toggle('good', title === 'DECORATED FOR HEROISM' || title === 'SHIFT HANDED OVER');
  $('end-why').textContent = why;
  const stats = [
    ['Score', night ? String(nightScore) : `${score.toFixed(1)} h`],
    ['On shift', `${hours.toFixed(1)} h (${hhmm(s.clock)})`],
    ['Orders', `${sh.met} met, ${sh.missed} missed`],
    ...(night ? [] : [['Rating', String(Math.round(sh.rating))]]),
    ['Where it went', ratingLedger(sh)],
    ['Shift', `#${seed}`],
  ];
  $('end-stats').replaceChildren(...stats.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
  setTimeout(() => /** @type {HTMLDialogElement} */ ($('end')).showModal(), debug ? 0 : 1200);
}

// ---- Input --------------------------------------------------------------------

/** A quarter rod: the step of the buttons and arrow keys. */
const ROD_STEP = 0.25;
/** @param {number} d rods (positive is in) */
function moveRods(d) {
  if (!running || game.reactor.status !== 'running') return;
  want.rodsTarget = Math.max(0, Math.min(60, Math.round(want.rodsTarget / ROD_STEP) * ROD_STEP + d));
  showControls();
}
/** A quarter pump: the step of the pumps' buttons and arrow keys. */
const PUMP_STEP = 0.25;
/** @param {number} d pumps' worth (positive is more flow) */
function movePumps(d) {
  if (!running || game.reactor.status !== 'running') return;
  const pumps = Math.max(4, Math.min(8, Math.round((6 * want.flowTarget) / PUMP_STEP) * PUMP_STEP + d));
  want.flowTarget = pumps / 6;
  showControls();
}

$('rods').addEventListener('input', (e) => {
  want.rodsTarget = Number(/** @type {HTMLInputElement} */ (e.target).value);
  showControls();
});
$('pumps').addEventListener('input', (e) => {
  want.flowTarget = Number(/** @type {HTMLInputElement} */ (e.target).value) / 6;
  showControls();
});
/**
 * A − / + button: one step on press, then repeating while held (after 400 ms,
 * every 150 ms). `act` gets how many repeats came before, so a long hold can
 * take bigger steps. Keyboard activation (Enter, Space on the button) arrives
 * as a click with no pointer, so that gives one step too.
 * @param {string} id @param {(repeats: number) => void} act
 */
function stepper(id, act) {
  const el = $(id);
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const stop = () => { clearTimeout(timer); timer = undefined; };
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stop();
    act(0);
    let n = 0;
    const again = () => { act(++n); timer = setTimeout(again, 150); };
    timer = setTimeout(again, 400);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, stop);
  el.addEventListener('click', (e) => { if (e.detail === 0) act(0); });
  el.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press menu on phones
}
// A tap is a quarter rod; held, it speeds up to a whole rod a step after about a second.
const rodStep = (/** @type {number} */ n) => (n >= 6 ? 1 : ROD_STEP);
stepper('rods-in', (n) => moveRods(rodStep(n)));
stepper('rods-out', (n) => moveRods(-rodStep(n)));
stepper('p-up', () => movePumps(PUMP_STEP));
stepper('p-down', () => movePumps(-PUMP_STEP));
$('cover').addEventListener('click', () => setCover(!$('cover').classList.contains('open')));
$('az5').addEventListener('click', () => {
  if (!running || game.reactor.status !== 'running') return;
  scramPending = true;
});

const anyDialogOpen = () => [...document.querySelectorAll('dialog')].some((d) => d.open);
window.addEventListener('keydown', (e) => {
  if (anyDialogOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === 'ArrowUp') moveRods(-ROD_STEP);
  else if (k === 'ArrowDown') moveRods(ROD_STEP);
  else if (k === 'ArrowLeft') movePumps(-PUMP_STEP);
  else if (k === 'ArrowRight') movePumps(PUMP_STEP);
  else if (k === 'p' || k === 'P') { if (running) pause(); else resume(); }
  else if (k === 'Escape') openMenu();
  // AZ-5 from the keyboard, still two deliberate steps: Space lifts (or closes)
  // the cover, Enter presses the button, which arms ARM_DELAY ms after the cover
  // lifts. Held keys don't repeat. Taken here, before a
  // focused button can turn Space or Enter into a click of its own.
  else if (k === ' ') { if (!e.repeat && running && !(/** @type {HTMLButtonElement} */ ($('cover'))).disabled) $('cover').click(); }
  else if (k === 'Enter') { if (!e.repeat && !(/** @type {HTMLButtonElement} */ ($('az5'))).disabled) $('az5').click(); }
  else return;
  e.preventDefault();
}, { capture: true });

$('btn-pause').addEventListener('click', () => (running ? pause() : resume()));

// The menu (☰, or Escape) stops the reactor while it is open and resumes it on
// closing, as How to play does. Escape inside it closes it, which resumes.
const pauseDialog = /** @type {HTMLDialogElement} */ ($('pause'));
let resumeAfterMenu = false;
function openMenu() {
  if (anyDialogOpen()) return;
  resumeAfterMenu = running;
  pause();
  pauseDialog.showModal();
}
$('btn-menu').addEventListener('click', openMenu);
$('pause-resume').addEventListener('click', () => pauseDialog.close());
pauseDialog.addEventListener('close', () => { if (resumeAfterMenu && !anyDialogOpen()) resume(); resumeAfterMenu = false; });
wireHome();
const rules = /** @type {HTMLDialogElement} */ ($('rules'));
// How to play is pages (as the other toys); it always opens on the first.
const pages = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('#rules .page')]);
let page = 0;
/** @param {number} n */
function showPage(n) {
  page = Math.max(0, Math.min(pages.length - 1, n));
  pages.forEach((el, i) => { el.hidden = i !== page; });
  $('page-num').textContent = `${page + 1} / ${pages.length}`;
  /** @type {HTMLButtonElement} */ ($('page-prev')).disabled = page === 0;
  /** @type {HTMLButtonElement} */ ($('page-next')).disabled = page === pages.length - 1;
}
$('page-prev').addEventListener('click', () => showPage(page - 1));
$('page-next').addEventListener('click', () => showPage(page + 1));
const openRules = () => { showPage(0); rules.showModal(); };
let resumeAfterRules = false;
$('btn-rules').addEventListener('click', () => { resumeAfterRules = running; pause(); openRules(); });
$('start-rules').addEventListener('click', () => { resumeAfterRules = false; openRules(); });
// From the menu, How to play and Settings open over it; the shift stays stopped
// until the menu closes.
$('pause-rules').addEventListener('click', () => { pauseDialog.close(); resumeAfterRules = resumeAfterMenu; resumeAfterMenu = false; openRules(); });
rules.addEventListener('close', () => { if (resumeAfterRules) resume(); resumeAfterRules = false; });
$('start-go').addEventListener('click', start);

// Settings open over the start or end screen and take effect from the next
// shift: a new game is set up behind the start screen at once (same seed).
const settingsDialog = /** @type {HTMLDialogElement} */ ($('settings'));
const settingsForm = /** @type {HTMLFormElement} */ ($('settings-form'));
function openSettings() {
  for (const [k, v] of Object.entries(settings)) {
    const el = /** @type {RadioNodeList | null} */ (settingsForm.elements.namedItem(k));
    if (el) el.value = v;
  }
  settingsDialog.showModal();
}
settingsForm.addEventListener('submit', (e) => {
  const submitter = /** @type {HTMLButtonElement | null} */ (/** @type {SubmitEvent} */ (e).submitter);
  if (submitter?.value === 'reset') settings = sanitize(null);
  else if (submitter?.value === 'apply') settings = sanitize(Object.fromEntries(new FormData(settingsForm)));
  else return;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  if (!started) newGame(seed);
});
$('start-settings').addEventListener('click', openSettings);
$('pause-settings').addEventListener('click', () => { pauseDialog.close(); resumeAfterRules = resumeAfterMenu; resumeAfterMenu = false; openSettings(); });
settingsDialog.addEventListener('close', () => { if (resumeAfterRules) resume(); resumeAfterRules = false; });
$('end-settings').addEventListener('click', openSettings);
$('end-same').addEventListener('click', () => { newGame(seed); start(); });
$('end-new').addEventListener('click', () => { newGame(1 + Math.floor(Math.random() * 999999)); start(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

// ---- Go -------------------------------------------------------------------------

if (debug) $('debug').hidden = false;
newGame(Number(params.get('seed')) || 1 + Math.floor(Math.random() * 999999));
/** @type {HTMLDialogElement} */ ($('start')).showModal();

/** For browser tests: the state the page is showing. */
// @ts-ignore
window.promptCriticalDebug = () => ({
  seed, settings: { ...settings }, started, running, over, ticks: game.ticks, want: { ...want }, verdict, byTheBook: byTheBook(game),
  reactor: { status: game.reactor.status, cause: game.reactor.cause, rodsTarget: game.reactor.rodsTarget * 60, flowTarget: game.reactor.flowTarget, flow: game.reactor.flow, cavitation: game.reactor.cavitation, slow: game.reactor.slow, clock: game.reactor.clock, xenonScale: game.reactor.params.xenonScale },
  shift: { status: game.shift.status, endAt: game.shift.endAt, rating: game.shift.rating, order: { ...game.shift.order } },
});
