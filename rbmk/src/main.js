// Prompt Critical: the plain test panel (DESIGN.md, step 4). Presentation only:
// the reactor changes only through shift.js's tick(), whose input goes to
// setControls and scram. Floats and Math.random are fine here.
//
// URL: ?seed=N plays a given shift. ?debug shows hidden state, and with it
// &speed=N runs N ticks per tick's worth of real time (same ticks, so the
// same game; for tests).

import { createGame, tick, isOver, TICK } from './shift.js';
import { readouts, margin } from './sim.js';

const HOUR = 3600;
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const params = new URLSearchParams(location.search);
const debug = params.has('debug');
const speed = debug ? Math.max(1, Math.min(200, Number(params.get('speed')) || 1)) : 1;

/** @type {ReturnType<typeof createGame>} */
let game;
let seed = 0;
let running = false;     // the loop is stepping (started, not paused, not over)
let started = false;
let over = false;
/** What the controls ask for, and what the reactor was last told. */
let want = { rodsTarget: 30, pTarget: 70, tripArmed: true };
let sent = { ...want };
let scramPending = false;
let scramPressed = false; // the player pressed AZ-5 (not the protection)
let acc = 0, last = 0;

// ---- Formatting ---------------------------------------------------------------

/** Shift clock (game seconds) as HH:MM from 00:00. @param {number} t */
function hhmm(t) {
  const m = Math.floor(t / 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Doubling time from the growth rate (1/s), as the period meter shows it. @param {number} g */
function period(g) {
  if (!Number.isFinite(g)) return { text: '0 s', t: 0 };
  if (Math.abs(g) < Math.LN2 / HOUR) return { text: '∞', t: Infinity };
  const t = Math.LN2 / Math.abs(g);
  const text = t < 10 ? `${t.toFixed(1)} s` : t < 120 ? `${Math.round(t)} s` : `${Math.round(t / 60)} min`;
  return g > 0 ? { text, t } : { text: `−${text}`, t: -t };
}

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
  const why = o.kind === 'low' ? (Math.random() < 0.5 ? 'GRID SURPLUS. ' : 'MAINTENANCE. ') : o.kind === 'urgent' ? 'URGENT. ' : '';
  return `DISPATCH: ${why}${o.target} MWe ±${o.tol} BY ${hhmm(o.deadline)}, HOLD TO ${hhmm(o.end)}.`;
}

/** Pump numbers for the teletype (flavour only). @param {number} k */
function pumps(k) {
  const all = [1, 2, 3, 4, 5, 6, 7, 8].sort(() => Math.random() - 0.5).slice(0, k).sort();
  return all.map((n) => `MCP-${n}`).join(',');
}

/** @param {{ sim: import('./sim.js').SimEvent[], shift: import('./orders.js').ShiftEvent[] }} ev */
function report(ev) {
  for (const e of ev.sim) {
    if (e.type === 'upset') {
      if (e.kind === 'pump') teletype(`${pumps(1)} TRIPPED. STANDBY STARTING.`, 'bad');
      else teletype(`6 kV BUS ${1 + Math.floor(Math.random() * 4)} LOST. ${pumps(3)} TRIPPED.`, 'bad');
    } else if (e.type === 'upsetEnd') teletype('MAIN CIRCULATION FLOW RESTORED.');
    else if (e.type === 'trip') teletype('EMERGENCY PROTECTION: SHORT PERIOD. AZ-5.', 'bad');
    else if (e.type === 'relief') teletype(e.open ? 'RELIEF VALVES OPEN.' : 'RELIEF VALVES SHUT.', e.open ? 'bad' : '');
    else if (e.type === 'dryout') teletype(e.on ? 'CHANNEL DRYOUT.' : 'DRYOUT CLEARED.', e.on ? 'bad' : '');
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
  }
}

// ---- Drawing ------------------------------------------------------------------

/** @param {string} id @param {boolean} on */
const lamp = (id, on) => $(id).classList.toggle('on', on);
/** Lamps the phone strip repeats when lit, with short names. */
const STRIP_LAMPS = [['l-pump', 'PUMP'], ['l-dry', 'DRY'], ['l-relief', 'RELIEF'], ['l-damage', 'FUEL'], ['l-bypass', 'BYPASS'], ['l-slow', 'SLOW'], ['l-az5', 'AZ-5']];
let shownLamps = '';

function draw() {
  const s = game.reactor, sh = game.shift, r = readouts(s), o = sh.order;
  $('clock').textContent = hhmm(r.clock);
  $('g-mwt').textContent = String(Math.round(r.thermalMW));
  $('g-mwe').textContent = String(Math.round(r.electricMW));
  $('g-temp').textContent = String(Math.round(r.coreTemp));
  $('g-steam').textContent = (100 * r.steam).toFixed(1);
  $('g-flow').textContent = String(Math.round(100 * r.flow));
  $('g-p').textContent = r.pressure.toFixed(1);
  $('g-pt').textContent = r.pTarget.toFixed(1);
  $('g-rods').textContent = r.rods.toFixed(1);
  $('g-rt').textContent = String(Math.round(r.rodsTarget));
  $('g-print').textContent = String(Math.round(r.printout.value));
  $('g-print-at').textContent = hhmm(r.printout.at);

  const pd = period(r.growthRate);
  $('g-period').textContent = pd.text;
  $('period-box').classList.toggle('red', pd.t > 0 && pd.t < 20);
  $('period-box').classList.toggle('amber', pd.t >= 20 && pd.t < 60);

  $('order').textContent = `${o.target} ±${o.tol} MWe`;
  const st = $('order-status');
  if (r.clock < o.deadline) {
    st.textContent = `ramp: ${hhmm(o.deadline - r.clock)} left, hold to ${hhmm(o.end)}`;
    st.className = '';
  } else {
    const inBand = Math.abs(r.electricMW - o.target) <= o.tol;
    st.textContent = `${inBand ? 'in band' : 'OUT OF BAND'}, hold to ${hhmm(o.end)}`;
    st.className = inBand ? 'in' : 'out';
  }
  $('rating').textContent = String(Math.round(sh.rating));
  $('rating-bar').style.width = `${Math.max(0, sh.rating)}%`;
  $('rating-bar').classList.toggle('low', sh.rating < 30);

  lamp('l-pump', r.pumpLamp);
  lamp('l-dry', r.dryout);
  lamp('l-relief', r.relief);
  lamp('l-damage', r.damageLamp);
  lamp('l-bypass', !r.tripArmed);
  lamp('l-slow', r.slow < 0.99);
  lamp('l-az5', r.status !== 'running');

  // Phone strip: the same readings, compact, plus whichever lamps are lit.
  $('s-order').textContent = `${o.target}±${o.tol}`;
  const chip = $('s-status');
  if (r.clock < o.deadline) { chip.textContent = `ramp ${hhmm(o.deadline - r.clock)}`; chip.className = 'chip'; }
  else {
    const inBand = Math.abs(r.electricMW - o.target) <= o.tol;
    chip.textContent = inBand ? 'in band' : 'OUT';
    chip.className = `chip ${inBand ? 'in' : 'out'}`;
  }
  $('s-rating').textContent = String(Math.round(sh.rating));
  $('s-rating-bar').style.width = `${Math.max(0, sh.rating)}%`;
  $('s-rating-bar').classList.toggle('low', sh.rating < 30);
  $('s-mwe').textContent = String(Math.round(r.electricMW));
  $('s-period').textContent = pd.text;
  $('s-period-box').classList.toggle('red', pd.t > 0 && pd.t < 20);
  $('s-period-box').classList.toggle('amber', pd.t >= 20 && pd.t < 60);
  $('s-rods').textContent = r.rods.toFixed(1);
  const lit = STRIP_LAMPS.filter(([id]) => $(id).classList.contains('on')).map(([, short]) => short).join(' ');
  if (lit !== shownLamps) {
    shownLamps = lit;
    $('s-lamps').replaceChildren(...STRIP_LAMPS.filter(([id]) => $(id).classList.contains('on')).map(([id, short]) => {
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
  want = { rodsTarget: r.rodsTarget, pTarget: r.pTarget, tripArmed: r.tripArmed };
  sent = { ...want };
  showControls();
  /** @type {HTMLInputElement} */ ($('bypass')).checked = false;
  /** @type {HTMLInputElement} */ ($('cover')).checked = false;
  /** @type {HTMLButtonElement} */ ($('az5')).disabled = true;
}

function showControls() {
  /** @type {HTMLInputElement} */ ($('rods')).value = String(Math.round(want.rodsTarget));
  /** @type {HTMLInputElement} */ ($('pressure')).value = String(want.pTarget);
  $('c-rods').textContent = String(Math.round(want.rodsTarget));
  $('c-p').textContent = want.pTarget.toFixed(1);
}

function lockControls() {
  for (const id of ['rods', 'pressure', 'rods-in', 'rods-out', 'p-up', 'p-down', 'bypass', 'cover', 'az5']) {
    /** @type {HTMLInputElement} */ ($(id)).disabled = true;
  }
}
function unlockControls() {
  for (const id of ['rods', 'pressure', 'rods-in', 'rods-out', 'p-up', 'p-down', 'bypass', 'cover']) {
    /** @type {HTMLInputElement} */ ($(id)).disabled = false;
  }
}

// ---- Loop ---------------------------------------------------------------------

/** One tick, with whatever the controls changed since the last. */
function step() {
  /** @type {import('./shift.js').Input} */
  const input = {};
  if (want.rodsTarget !== sent.rodsTarget) input.rodsTarget = want.rodsTarget;
  if (want.pTarget !== sent.pTarget) input.pTarget = want.pTarget;
  if (want.tripArmed !== sent.tripArmed) input.tripArmed = want.tripArmed;
  if (scramPending) { input.scram = true; scramPending = false; scramPressed = game.reactor.status === 'running'; }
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
  draw();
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
  game = createGame(seed);
  over = false;
  scramPending = false;
  scramPressed = false;
  $('teletype').replaceChildren();
  $('start-seed').textContent = `#${seed}`;
  syncControls();
  unlockControls();
  draw();
}

function start() {
  /** @type {HTMLDialogElement} */ ($('start')).close();
  /** @type {HTMLDialogElement} */ ($('end')).close();
  started = true;
  teletype(`SHIFT ${seed} BEGINS. UNIT AT FULL POWER, ${Math.round(readouts(game.reactor).rods)} RODS IN.`);
  teletype(orderLine(game.shift.order), 'order');
  resume();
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
      ? (s.tripped ? 'The emergency protection pressed AZ-5, and the rods\' graphite tips pushed the reactor past prompt critical.'
        : scramPressed ? 'AZ-5 pushed the reactor past prompt critical before the absorbers arrived.' : 'Power ran away faster than delayed neutrons could hold it.')
      : 'The fuel overheated and melted.';
  } else if (sh.status === 'sacked') {
    title = 'SACKED';
    why = 'Your rating reached zero. The dispatcher has found someone else.';
  } else {
    title = s.tripped ? 'TRIPPED' : 'SHUT DOWN';
    why = s.tripped ? 'The emergency protection pressed AZ-5 on a short period, and the reactor shut down safely.' : 'You pressed AZ-5 and the reactor shut down safely.';
  }
  const score = s.status === 'meltdown' ? 0 : hours;
  $('end-title').textContent = title;
  $('end-title').classList.toggle('bad', s.status === 'meltdown');
  $('end-why').textContent = why;
  const stats = [
    ['Score', `${score.toFixed(1)} h`],
    ['On shift', `${hours.toFixed(1)} h (${hhmm(s.clock)})`],
    ['Orders', `${sh.met} met, ${sh.missed} missed`],
    ['Rating', String(Math.round(sh.rating))],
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

/** @param {number} d rods (positive is in) */
function moveRods(d) {
  if (!running || game.reactor.status !== 'running') return;
  want.rodsTarget = Math.max(0, Math.min(60, Math.round(want.rodsTarget) + d));
  showControls();
}
/** @param {number} d bar */
function movePressure(d) {
  if (!running || game.reactor.status !== 'running') return;
  want.pTarget = Math.max(55, Math.min(80, Math.round((want.pTarget + d) * 2) / 2));
  showControls();
}

$('rods').addEventListener('input', (e) => {
  want.rodsTarget = Number(/** @type {HTMLInputElement} */ (e.target).value);
  showControls();
});
$('pressure').addEventListener('input', (e) => {
  want.pTarget = Number(/** @type {HTMLInputElement} */ (e.target).value);
  showControls();
});
/**
 * A − / + button: one step on press, then repeating while held (after 400 ms,
 * every 150 ms). Keyboard activation (Enter, Space on the button) arrives as a
 * click with no pointer, so that gives one step too.
 * @param {string} id @param {() => void} act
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
    act();
    const again = () => { act(); timer = setTimeout(again, 150); };
    timer = setTimeout(again, 400);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, stop);
  el.addEventListener('click', (e) => { if (e.detail === 0) act(); });
  el.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press menu on phones
}
stepper('rods-in', () => moveRods(1));
stepper('rods-out', () => moveRods(-1));
stepper('p-up', () => movePressure(0.5));
stepper('p-down', () => movePressure(-0.5));
$('bypass').addEventListener('change', (e) => { want.tripArmed = !(/** @type {HTMLInputElement} */ (e.target).checked); });
$('cover').addEventListener('change', (e) => {
  /** @type {HTMLButtonElement} */ ($('az5')).disabled = !(/** @type {HTMLInputElement} */ (e.target).checked);
});
$('az5').addEventListener('click', () => {
  if (!running || game.reactor.status !== 'running') return;
  scramPending = true;
});

const anyDialogOpen = () => [...document.querySelectorAll('dialog')].some((d) => d.open);
window.addEventListener('keydown', (e) => {
  if (anyDialogOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === 'ArrowUp') moveRods(-1);
  else if (k === 'ArrowDown') moveRods(1);
  else if (k === 'ArrowLeft') movePressure(-0.5);
  else if (k === 'ArrowRight') movePressure(0.5);
  else if (k === ' ' || k === 'p' || k === 'P') { if (running) pause(); else resume(); }
  else return;
  e.preventDefault();
}, { capture: true });

$('btn-pause').addEventListener('click', () => (running ? pause() : resume()));
const rules = /** @type {HTMLDialogElement} */ ($('rules'));
let resumeAfterRules = false;
$('btn-rules').addEventListener('click', () => { resumeAfterRules = running; pause(); rules.showModal(); });
$('start-rules').addEventListener('click', () => { resumeAfterRules = false; rules.showModal(); });
rules.addEventListener('close', () => { if (resumeAfterRules) resume(); });
$('start-go').addEventListener('click', start);
$('end-same').addEventListener('click', () => { newGame(seed); start(); });
$('end-new').addEventListener('click', () => { newGame(1 + Math.floor(Math.random() * 999999)); start(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

// ---- Go -------------------------------------------------------------------------

if (debug) $('debug').hidden = false;
$('l-slow').classList.add('amber');
$('l-bypass').classList.add('amber');
newGame(Number(params.get('seed')) || 1 + Math.floor(Math.random() * 999999));
/** @type {HTMLDialogElement} */ ($('start')).showModal();

/** For browser tests: the state the page is showing. */
// @ts-ignore
window.promptCriticalDebug = () => ({
  seed, started, running, over, ticks: game.ticks, want: { ...want },
  reactor: { status: game.reactor.status, cause: game.reactor.cause, rodsTarget: game.reactor.rodsTarget * 60, pTarget: game.reactor.pTarget, tripArmed: game.reactor.tripArmed, tripped: game.reactor.tripped, slow: game.reactor.slow, clock: game.reactor.clock },
  shift: { status: game.shift.status, rating: game.shift.rating, order: { ...game.shift.order } },
});
