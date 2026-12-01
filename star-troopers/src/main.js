// Wires the simulation, the CPU (or the network), plotting, playback and
// the renderer together.
// The game only changes through resolveTurn; everything here is presentation.

import { createGame, resolveTurn, checkOrder, inCommand, living, held, los, blastCells, stateHash, DRAW, FACTIONS, idle } from './sim.js';
import { createAI } from './ai.js';
import { trooperName } from './names.js';
import { createRenderer, COLORS, BASE_SIZE, HIT_MS } from './render.js';
import * as plot from './plot.js';
import { buildTimeline, stateAfter, bodiesAfter, beatTimes, DURATION, beatItems, clusterItems, beatPlan, GLIDE_MS } from './playback.js';
import { sanitize, paramsFor, flagsFrom, DEFAULT_SETTINGS } from './settings.js';
import { createMemory, fogView, ghosts, seenIn, snapshot, stageCount, watchStage } from './fog.js';
import { PROTOCOL, checkDeal, packOrders, unpackOrders } from './net.js';
import { createOnline, STATUS_TEXT, ended } from '../../multiplayer/session.js';
import { createSimultaneous, createClock, clockMs, STALL_GRACE_MS } from '../../multiplayer/turns.js';
import { createNetPanel } from '../../multiplayer/netpanel.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Order} Order */
/** @typedef {import('./plot.js').Unit} Unit */
/** @typedef {import('./playback.js').Beat} Beat */
/** @typedef {ReturnType<typeof beatPlan> & { views: { ox: number, oy: number }[] }} Plan */

// iOS Safari ignores the viewport's user-scalable=no, so a pinch that starts
// on a panel or button (anywhere outside the canvas, which handles its own
// pinches) would zoom the whole page, and pinches on the canvas can't undo
// it. style.css limits the page to panning; this catches what that misses.
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

const SETTINGS_KEY = 'star-troopers-settings-v1';
let settings = { ...DEFAULT_SETTINGS };
try { settings = sanitize(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null')); } catch { /* storage unavailable */ }

const query = new URLSearchParams(location.search);
const debug = query.has('debug');
/** Feature flags from the URL (settings.js); online, the host's. */
const flags = flagsFrom(query);
/** Your side and the other: 0 and 1, except for the online guest. */
let me = 0, them = 1;

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const canvas = /** @type {HTMLCanvasElement} */ ($('board'));
const renderer = createRenderer(canvas);
/**
 * The system's reduce-motion setting, followed as it changes: the board's
 * loops hold still all the time, and playback keeps its information without
 * the movement (one hit blink, a steady beam, smoke that doesn't drift,
 * callouts in place, the camera jumping instead of gliding).
 */
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
renderer.reducedMotion = reduceMotion.matches;
reduceMotion.addEventListener('change', () => { renderer.reducedMotion = reduceMotion.matches; });

/** @type {Game} */ let game;
/** @type {ReturnType<typeof createAI>} */ let cpu;
/** waiting: online, your orders are in and the other side's aren't. @type {'menu'|'plot'|'waiting'|'playback'|'over'} */ let phase = 'menu';
/** This stage's units (one per trooper). @type {Unit[]} */ let units = [];
/** Drafts for this stage, by trooper id. @type {Map<number, Order>} */ let drafts = new Map();
/** Each trooper's last committed orders, by trooper id. @type {Map<number, Order>} */ let last = new Map();
let selected = -1; // id of the selected trooper
let aiming = false;
/**
 * The open popover. A fire popover with `pool` is plotting a swarm shot:
 * tapping the shooter's swarm mates adds or removes them.
 * @type {null | { kind: 'unit' } | { kind: 'fire', target: number, pool?: boolean } | { kind: 'bomb' }}
 */
let pop = null;
/**
 * Cached for the selection: move costs at the height its draft ends at, at
 * the other height (shown dashed), and what it can see.
 */
let selReach = /** @type {Int32Array|null} */ (null), selSight = /** @type {Uint8Array|null} */ (null);
let selReachAlt = /** @type {Int32Array|null} */ (null);
let selVisible = /** @type {Set<number>} */ (new Set());

/** Plotting stats, for the end screen: the "is this bearable on a phone?" question. */
let stats = { plots: 0, ms: 0, taps: 0 };
let plotStart = 0, plotTaps = 0;

/**
 * The stage being played back (or the last one, for Replay and the log).
 * `bodies0` is where the fallen lay when it started. `plans` is how each beat
 * plays with the camera following the action, from the view when playback
 * started (`view0`); `cur` is the beat being played's, and `waiting` is set
 * while its camera glides before it starts at `t0`. `follow` goes off when
 * the player moves the view during playback.
 * With fog of war, `frames` is the stage through your eyes (fog.js,
 * watchStage: frames[k + 1] is after beat k), and `at` its stageCount.
 * @type {null | { before: ReturnType<typeof snapshot>, beats: Beat[], ev: import('./sim.js').TurnEvents, cpuOrders: (Order|null)[], k: number, t0: number, started: boolean, replaying: boolean, bodies0: import('./playback.js').Body[],
 *   plans: Plan[], cur: Plan | null, waiting: boolean, follow: boolean, view0: { ox: number, oy: number }, frames: import('./fog.js').Frame[] | null, at: number }}
 */
let show = null;
/** Where the fallen lie, between stages (playback works them out beat by beat). @type {import('./playback.js').Body[]} */
let bodies = [];
/** Troopers falling in the beat being played: id -> when they were hit (ms). */
const falling = new Map();

/**
 * A game against another person, or null against the CPU. `stage` numbers
 * the orders exchanged (1, 2, 3… for every stage resolved); `committedAt`
 * is when this side committed this stage's orders; `playEnd` is when the
 * last stage's playback would finish if watched in full, which is roughly
 * when the other player's clock can start.
 * @type {null | {
 *   session: import('../../multiplayer/session.js').Session<import('./net.js').Deal>,
 *   sync: ReturnType<typeof createSimultaneous<import('./net.js').Packed>>,
 *   clock: ReturnType<typeof createClock>,
 *   stage: number, committedAt: number, playEnd: number,
 * }}
 */
let net = null;

/**
 * Fog of war (fog.js), when the game has it (`?fog=on`; online, the
 * host's): what you've seen of the other side (`memory`), the game as you
 * know it, for plotting and drawing (`view`: the game itself without fog),
 * and the enemies in it you only remember (`ghostAges`, trooper id →
 * stages since seen). It lifts when the game ends.
 */
/** @type {import('./fog.js').Memory} */ let memory = [];
/** @type {Game} */ let view;
let ghostAges = /** @type {Map<number, number>} */ (new Map());
let lifted = false;
const fogged = () => !!game && !!game.params.fog && !lifted;
/** The game as you know it now. */
function refreshView() {
  if (fogged()) { view = fogView(game, me, memory); ghostAges = ghosts(view, me, memory); }
  else { view = game; ghostAges = new Map(); }
}


// ---------------------------------------------------------------------------
// Game setup

/**
 * @param {boolean} [start] go straight to plotting (else the board sits behind a menu)
 * @param {import('./net.js').Deal} [deal] online: the host's seed and settings
 */
function newGame(start = true, deal) {
  const seed = deal ? deal.seed : query.has('seed') ? Number(query.get('seed')) >>> 0 : (Math.random() * 2 ** 31) >>> 0;
  game = createGame(paramsFor(deal ? deal.settings : settings, seed, deal ? { swarms: deal.swarms, fog: deal.fog } : flags));
  me = net ? net.session.seat : 0;
  them = 1 - me;
  memory = createMemory(game);
  lifted = false;
  refreshView();
  cpu = createAI(them, (seed ^ 0x5bd1e995) >>> 0, { level: settings.cpu === 'hard' ? 'hard' : 'easy' });
  renderer.setGame(game, me === 1);
  layout();
  renderer.home(BASE_SIZE, living(game, me).map((t) => t.cell));
  last = new Map();
  stats = { plots: 0, ms: 0, taps: 0 };
  show = null;
  bodies = [];
  falling.clear();
  renderer.effects.clear();
  caption.hidden = true;
  hideOver();
  if (start) beginPlot(); else { phase = 'menu'; units = plot.unitsFor(game, me); drafts = new Map(); updateUI(); }
}

function beginPlot() {
  phase = 'plot';
  refreshView();
  units = plot.unitsFor(game, me);
  drafts = new Map();
  select(-1);
  plotStart = performance.now();
  plotTaps = 0;
  // Online, if the other side has already committed, your clock starts now.
  if (net && net.sync.committed(net.stage, them)) startClock(performance.now());
  updateUI();
}

const unitById = (/** @type {number} */ id) => units.find((u) => u.id === id) ?? null;
const unitAt = (/** @type {number} */ cell) => units.find((u) => u.cell === cell) ?? null;
const draftOf = (/** @type {Unit} */ u) => drafts.get(u.id) ?? idle();

/** A trooper's rank and name, or the Vell's serial (names.js). */
function nameOf(/** @type {number} */ id) {
  const t = game.troopers[id];
  const n = game.troopers.filter((x) => x.side === t.side).indexOf(t) + 1;
  return trooperName(t.faction, t.side, n - 1, t.leader);
}
function unitName(/** @type {Unit} */ u) {
  return nameOf(u.id);
}

function select(/** @type {number} */ id) {
  selected = id;
  aiming = false;
  closePopover();
  const u = unitById(id);
  if (!u) { selReach = null; selReachAlt = null; selSight = null; selVisible = new Set(); return; }
  refreshReach();
  // What it can see of the ground from where it is (a flyer sees over forest
  // only to others in the air).
  const sight = new Uint8Array(view.grid.N);
  for (let c = 0; c < view.grid.N; c++) sight[c] = los(view, u.cell, c, u.air, false) ? 1 : 0;
  selSight = sight;
  selVisible = new Set(plot.visibleEnemies(view, u));
}

/**
 * Cells the selection can still reach: points not in fire or a launch
 * (dodge and watch give way), at the height its draft ends at, and at the
 * other one.
 */
function refreshReach() {
  const u = unitById(selected);
  if (!u) return;
  const d = draftOf(u);
  const room = plot.budget(view, u) - d.fire - (d.launch ?? 0);
  const air = plot.endHeight(u, d);
  selReach = plot.reachable(view, u, room, air);
  selReachAlt = plot.reachable(view, u, room, !air);
}

/** Drop the move from a unit's draft, keeping the rest; a draft left doing nothing goes. */
function cancelMove(/** @type {Unit} */ u) {
  const d = { ...draftOf(u), path: [] };
  if (d.fire || d.dodge || d.overwatch || (d.launch ?? 0) || plot.endHeight(u, d) !== u.air) { setDraft(u, d); return; }
  drafts.delete(u.id);
  if (u.id === selected) refreshReach();
  updateUI();
}

function setDraft(/** @type {Unit} */ u, /** @type {Order|null} */ d) {
  if (!d) return false;
  drafts.set(u.id, d);
  if (u.id === selected) refreshReach();
  updateUI();
  return true;
}

/** What a refused swarm-shot change tells the player ('target', the lead's fire stepped down to nothing: nothing to say). */
const SHOT_REFUSED = { sight: 'No Line of Sight', points: 'Not enough TP', swarm: 'Not in one swarm with the others', target: '' };

/**
 * Apply changes to several drafts at once (a swarm shot's; null: the draft
 * goes). A refusal (a reason) is toasted instead. Returns whether it applied.
 * @param {Map<number, Order|null> | keyof typeof SHOT_REFUSED | null} changes
 */
function setDrafts(changes) {
  if (!changes) return false;
  if (typeof changes === 'string') { if (SHOT_REFUSED[changes]) toast(SHOT_REFUSED[changes]); return false; }
  for (const [id, d] of changes) if (d) drafts.set(id, d); else drafts.delete(id);
  refreshReach();
  updateUI();
  return true;
}

/** The lead of the swarm shot the fire popover is about: the selection's shot's, or the selection. */
function shotLead(/** @type {Unit} */ u) {
  return plot.shotOf(drafts, u.id)?.lead ?? u.id;
}

// ---------------------------------------------------------------------------
// Layout and input

function layout() {
  const top = $('hud').getBoundingClientRect().height;
  const bottom = $('bar').getBoundingClientRect().height;
  renderer.layout({ top, bottom });
}
window.addEventListener('resize', () => { layout(); placePopover(); });

/** Pointers being tracked. */
const pointers = new Map(); // id -> {x, y}
/** @type {null | { kind: 'pan'|'pinch', x0: number, y0: number, moved: boolean, dist: number, slop: number }} */
let press = null;
/** How far a press can wander before it pans: a thumb tap often moves 10 px or more. */
const SLOP = { mouse: 8, touch: 14 };

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    // A second finger: whatever the first was doing becomes a pinch.
    const [a, b] = [...pointers.values()];
    press = { kind: 'pinch', x0: 0, y0: 0, moved: true, dist: Math.hypot(a.x - b.x, a.y - b.y), slop: 0 };
    return;
  }
  if (pointers.size > 2) return;
  // A press that moves pans the map, wherever it starts (troopers too: moving
  // one is tap the trooper, then tap where it goes). One that doesn't is a tap.
  press = { kind: 'pan', x0: e.clientX, y0: e.clientY, moved: false, dist: 0,
    slop: e.pointerType === 'mouse' ? SLOP.mouse : SLOP.touch };
});

canvas.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev || !press) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (press.kind === 'pinch') {
    if (pointers.size < 2) return;
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    stopFollowing();
    renderer.pan((e.clientX - prev.x) / 2, (e.clientY - prev.y) / 2);
    if (press.dist > 0) renderer.zoom(dist / press.dist, mx, my);
    press.dist = dist;
    closePopover();
    return;
  }
  if (!press.moved && Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > press.slop) press.moved = true;
  if (!press.moved) return;
  stopFollowing();
  renderer.pan(e.clientX - prev.x, e.clientY - prev.y);
  closePopover();
});

function endPress(/** @type {PointerEvent} */ e, cancelled = false) {
  pointers.delete(e.pointerId);
  const p = press;
  if (!p) return;
  if (p.kind === 'pinch') {
    if (pointers.size === 0) press = null;
    return;
  }
  press = null;
  if (cancelled) return;
  if (!p.moved) {
    if (phase === 'plot') plotTaps++;
    tap(renderer.cellAtPoint(e.clientX, e.clientY));
  }
}
canvas.addEventListener('pointerup', (e) => endPress(e));
canvas.addEventListener('pointercancel', (e) => endPress(e, true));
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  stopFollowing();
  renderer.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
  closePopover();
}, { passive: false });

/**
 * A walker dropped somewhere only flying reaches takes off to get there.
 * Returns the height the move to `cell` would end at, or null if it can't.
 * @param {Unit} u @param {number} cell
 */
function heightFor(u, cell) {
  const air = plot.endHeight(u, draftOf(u));
  if (cell === u.cell || (selReach && selReach[cell] >= 0)) return air;
  if (!u.air && !air && selReachAlt && selReachAlt[cell] >= 0) return true;
  return null;
}

/** A plotted move's label: what it costs, and who could see the trooper where it ends. */
function moveLabel(/** @type {Unit} */ u, /** @type {Order} */ d) {
  const cell = d.path[d.path.length - 1];
  const air = plot.endHeight(u, d);
  const seen = living(view, them).filter((f) => los(view, f.cell, cell, f.air, air)).length;
  const how = u.air ? (air ? 'fly' : 'fly + land') : (air ? 'take off' : '');
  return `${how ? `${how} · ` : ''}${plot.moveOf(view, u, d)} pts · ${seen ? `seen by ${seen}` : 'unseen'}`;
}

function dropUnit(/** @type {number} */ id, /** @type {number} */ cell) {
  const u = unitById(id);
  if (!u || cell < 0) return;
  const air = heightFor(u, cell);
  if (air === null) { toast('Out of reach'); return; }
  let d = draftOf(u);
  const takeoff = air !== plot.endHeight(u, d);
  if (takeoff) {
    const up = plot.setHeight(view, u, { ...d, path: [] }, air);
    if (!up) { toast('Not enough TP'); return; }
    d = up;
  }
  if (!setDraft(u, plot.setDestination(view, u, d, cell))) toast('Not enough TP');
  else if (takeoff) toast('Taking off to get there');
}

function tap(/** @type {number} */ cell) {
  if (phase === 'playback') { skipPlayback(); return; }
  if (phase !== 'plot') return;
  const u = unitById(selected);
  if (aiming && u) {
    if (cell < 0) return;
    // One of yours: that's a change of mind, not a target.
    const own = unitAt(cell);
    if (own) {
      if (own.id === selected) { aiming = false; openPopover({ kind: 'unit' }); updateUI(); } else { select(own.id); updateUI(); }
      return;
    }
    aiming = false;
    if (setDraft(u, plot.bombAt(view, u, draftOf(u), cell))) openPopover({ kind: 'bomb' });
    else toast('Not enough TP for a bomb');
    return;
  }
  if (cell < 0) { select(-1); updateUI(); return; } // off the board: let go of the selection
  const mine = unitAt(cell);
  // Plotting a swarm shot: tapping a swarm mate adds it or takes it out.
  if (mine && u && pop?.kind === 'fire' && pop.pool) {
    const lead = shotLead(u);
    if (mine.id !== lead && plot.swarmMates(view, lead).includes(mine.id)) {
      setDrafts(plot.toggleMate(view, drafts, lead, mine.id));
      return;
    }
  }
  if (mine) {
    if (mine.id === selected) { if (pop?.kind === 'unit') closePopover(); else openPopover({ kind: 'unit' }); }
    else { select(mine.id); updateUI(); }
    return;
  }
  const foe = living(view, them).find((t) => t.cell === cell && !ghostAges.has(t.id));
  if (foe && u) {
    if (!selVisible.has(foe.id)) { closePopover(); toast('No Line of Sight'); return; }
    const d = draftOf(u);
    // Already in a swarm shot at it: that shot's popover.
    if (plot.shotOf(drafts, u.id)?.target === foe.id) { openPopover({ kind: 'fire', target: foe.id, pool: true }); return; }
    const points = d.target === foe.id && d.fire > 0 ? d.fire : plot.free(view, u, { ...d, fire: 0 });
    if (setDrafts(plot.fireAt(view, drafts, u.id, foe.id, Math.max(1, points)))) openPopover({ kind: 'fire', target: foe.id });
    return;
  }
  const path = u ? draftOf(u).path : [];
  if (u && path.length && cell === path[path.length - 1]) { closePopover(); cancelMove(u); return; } // its destination again: cancel the move
  if (u && heightFor(u, cell) !== null) { closePopover(); dropUnit(u.id, cell); return; }
  closePopover(); // anywhere else on the board: keep the selection
}

// ---------------------------------------------------------------------------
// Popovers

const popEl = $('popover');

function openPopover(/** @type {NonNullable<typeof pop>} */ p) { pop = p; renderPopover(); }
function closePopover() {
  if (!pop && popEl.hidden) return;
  pop = null;
  popEl.hidden = true;
}

/** @param {string} label @param {string} key @param {number} value @param {string} [cls] @param {boolean} [off] */
function stepper(label, key, value, cls = '', off = false) {
  const dis = off ? ' disabled' : '';
  return `<div class="line ${cls}"><span class="name">${label}</span>
    <button class="step" data-adj="${key}" data-d="-1" aria-label="less ${label}"${dis}>−</button>
    <span class="val">${value}</span>
    <button class="step" data-adj="${key}" data-d="1" aria-label="more ${label}"${dis}>+</button></div>`;
}

/**
 * The lead trooper's whole pool as pills: allocated this stage (player colour),
 * unspent (lighter), spent earlier this turn (light grey), lost to hits (dark grey).
 * @param {Unit} u @param {Order} d @param {number} free
 */
function tpPills(u, d, free) {
  const t = view.troopers[u.id];
  const shock = Math.min(t.shock, t.pool);
  const spent = Math.min(t.spent, t.pool - shock);
  const allocated = Math.min(plot.used(view, u, d), t.pool - shock - spent);
  const unspent = t.pool - shock - spent - allocated;
  const kinds = [[allocated, 'alloc'], [unspent, 'free'], [spent, 'spent'], [shock, 'shock']];
  const pills = kinds.flatMap(([n, k]) => Array(n).fill(`<span class="tp-pill ${k}"></span>`)).join('');
  return `<span class="tp-pills" role="img" aria-label="${free} of ${plot.budget(view, u)} TP free">${pills}</span>`;
}

function renderPopover() {
  const u = unitById(selected);
  if (!pop || !u || phase !== 'plot') { closePopover(); return; }
  const d = draftOf(u);
  const free = plot.free(view, u, d);
  let html = '';
  if (pop.kind === 'unit') {
    const air = plot.endHeight(u, d);
    const heights = u.air ? [['Land', false], ['Stay up', true]] : [['Stay down', false], ['Take off', true]];
    const can = (/** @type {boolean} */ h) => h === air || !!plot.setHeight(view, u, d, h);
    html = `<h3>${unitName(u)}${u.air ? ' (flying)' : ''} ${tpPills(u, d, free)}</h3>
      <div class="line height"><span class="name">Ends</span>${heights.map(([label, h]) =>
        `<button class="seg ${h === air ? 'on' : ''}" data-height="${h ? 1 : 0}" ${can(/** @type {boolean} */ (h)) ? '' : 'disabled'} aria-pressed="${h === air}">${label}</button>`).join('')}</div>
      ${stepper('Dodge', 'dodge', d.dodge, '', plot.inShot(d))}
      ${stepper('Overwatch', 'overwatch', d.overwatch)}
      ${(d.launch ?? 0) > 0 ? stepper('Bomb', 'launch', d.launch ?? 0) : ''}
      <div class="presets">
        <button data-act="bomb" ${plot.bombAt(view, u, d, u.cell) ? '' : 'disabled'}>${(d.launch ?? 0) > 0 ? 'Re-aim bomb' : 'Bomb…'}</button>
        <button data-act="nomove" ${d.path.length ? '' : 'disabled'}>Cancel move</button>
      </div>
      ${plot.inShot(d) ? '<p class="note">In a swarm shot: no dodging.</p>' : ''}
      <p class="note">Flying: 3 TP to take off, ½ a cell, landing free. Dodge counts half in a stage spent ${FACTIONS[view.troopers[u.id].faction].airDodge ? 'partly on the ground' : 'partly in the air'}.</p>`;
  } else if (pop.kind === 'fire') {
    const target = pop.target;
    const shot = plot.shotOf(drafts, u.id);
    // Swarm mates that could join a shot at this target: in sight of it.
    const foe = view.troopers[target];
    const able = plot.swarmMates(view, shotLead(u)).filter((id) => { const m = view.troopers[id]; return los(view, m.cell, foe.cell, m.air, foe.air); });
    const pooling = '<p class="note">Tap troopers to add to the swarm.</p>';
    if (pop.pool && shot) {
      const pv = plot.shotPreview(view, shot.ids, target, shot.points);
      html = `<h3>Swarm shot at ${nameOf(target)}</h3>
        ${stepper('Each', 'fire', shot.points)}
        <p class="note"><b>~${fmt(pv.shock)} damage</b>, one shot of ${shot.points * shot.ids.length} TP from ${shot.ids.length} Vell</p>
        ${pooling}
        <div class="presets"><button data-act="nofire">Cancel shot</button><button data-act="done">Done</button></div>`;
    } else {
      const pv = plot.shotPreview(view, [u.id], target, d.fire);
      html = `<h3>${pop.pool ? 'Swarm shot' : 'Fire'} at ${nameOf(target)}</h3>
        ${stepper('Fire', 'fire', d.fire)}
        <p class="note">${d.fire === 0 && free === 0
          ? '<b>~0 damage</b> (no TP left)'
          : `<b>~${fmt(pv.shock)} damage</b>`}</p>
        ${pop.pool ? pooling : ''}
        <div class="presets">${!pop.pool && able.length ? `<button data-act="pool" ${d.fire > 0 ? '' : 'disabled'}>Swarm shot…</button>` : ''}<button data-act="nofire">Cancel shot</button><button data-act="done">Done</button></div>`;
    }
  } else if (pop.kind === 'bomb') {
    const at = d.launchAt ?? -1;
    if (at < 0 || !(d.launch ?? 0)) { openPopover({ kind: 'unit' }); return; }
    const bp = plot.bombPreview(view, u, at, d.launch ?? 0, drafts);
    const hits = bp.hits.map((h) => `${nameOf(h.id)} ≈${fmt(h.shock)}`).join(', ') || 'nobody there now';
    html = `<h3>Bomb</h3>
      ${stepper('Points', 'launch', d.launch ?? 0)}
      <p class="note">Lands <b>${Math.round(bp.land * 100)}%</b> of the time, counting your own troopers' dodge nearby; enemy dodge there makes it likelier to stray.</p>
      <p class="note">Goes off after everyone moves. Would hit: ${hits}.</p>
      ${bp.friendly ? '<p class="note warn">⚠ One of yours ends up in the blast.</p>' : ''}
      <div class="presets"><button data-act="bomb">Re-aim</button><button data-act="nobomb">Cancel bomb</button><button data-act="done">Done</button></div>`;
  }
  popEl.style.setProperty('--you', COLORS.sides[me]);
  popEl.innerHTML = html;
  popEl.hidden = false;
  placePopover();
}


const fmt = (/** @type {number} */ x) => (Math.round(x * 10) / 10).toString();

/** Put the popover beside the cell it's about, on whichever side has room. */
function placePopover() {
  if (!pop || popEl.hidden) return;
  const u = unitById(selected);
  if (!u) return;
  const d = draftOf(u);
  const cell = pop.kind === 'fire' ? view.troopers[pop.target].cell
    : pop.kind === 'bomb' ? (d.launchAt ?? u.cell)
    : (d.path.length ? d.path[d.path.length - 1] : u.cell);
  const [x, y] = renderer.toScreen(cell);
  const w = popEl.offsetWidth, h = popEl.offsetHeight;
  const gap = renderer.size * 1.1;
  const top = $('hud').getBoundingClientRect().height, bottom = window.innerHeight - $('bar').getBoundingClientRect().height;
  let py = y - gap - h;
  if (py < top + 4) py = y + gap;
  py = Math.max(top + 4, Math.min(bottom - h - 4, py));
  const px = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2));
  popEl.style.left = `${px}px`;
  popEl.style.top = `${py}px`;
}

// A press anywhere outside the popover closes it. Presses on the board are left
// to tap(), which needs to know whether the popover was open (tapping the
// selected trooper again toggles it).
document.addEventListener('pointerdown', (e) => {
  const t = /** @type {Node} */ (e.target);
  if (!pop || popEl.contains(t) || t === canvas) return;
  closePopover();
}, true);

popEl.addEventListener('click', (e) => {
  const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('button'));
  const u = unitById(selected);
  if (!b || !u) return;
  plotTaps++;
  const d = draftOf(u);
  if (b.dataset.height) {
    const nd = plot.setHeight(view, u, d, b.dataset.height === '1');
    if (!setDraft(u, nd)) toast('Not enough TP');
  } else if (b.dataset.adj === 'fire' && plot.inShot(d)) {
    setDrafts(plot.adjustShot(view, drafts, shotLead(u), Number(b.dataset.d)));
  } else if (b.dataset.adj) {
    setDraft(u, plot.adjust(view, u, d, /** @type {'fire'|'dodge'|'overwatch'|'launch'} */ (b.dataset.adj), Number(b.dataset.d)));
    if (pop?.kind === 'bomb' && !(draftOf(u).launch ?? 0)) pop = { kind: 'unit' };
  } else {
    const act = b.dataset.act;
    if (act === 'bomb') { aiming = true; hoverCell = -1; closePopover(); toast('Tap a cell to target the bomb'); updateUI(); return; }
    if (act === 'nomove') cancelMove(u);
    if (act === 'pool' && pop?.kind === 'fire') pop = { ...pop, pool: true };
    if (act === 'nofire') {
      if (plot.shotOf(drafts, u.id)) setDrafts(plot.cancelShot(view, drafts, u.id));
      else setDraft(u, { ...d, target: -1, fire: 0 });
      if (pop?.kind === 'fire') pop = { kind: 'fire', target: pop.target };
    }
    if (act === 'nobomb') { setDraft(u, { ...d, launch: 0, launchAt: -1 }); pop = { kind: 'unit' }; }
    if (act === 'done') { closePopover(); return; }
  }
  renderPopover();
});

// ---------------------------------------------------------------------------
// HUD and bar

/**
 * Who holds each victory hex as the player sees it: during playback, as of
 * the moment shown, each capture counting from when it plays (its time in
 * the beat's plan, staggered when the camera visits groups).
 */
function ownersNow(/** @type {number} */ now) {
  if (!show || phase !== 'playback') return game.victory.map((v) => v.owner);
  const owner = stateAfter(show.before, show.beats, Math.max(-1, show.k - 1)).owner, b = show.beats[show.k], plan = show.cur;
  if (b?.kind === 'end' && plan && !show.waiting) {
    b.captures.forEach((c, j) => { if (now >= show.t0 + plan.capture[j]) owner[show.before.victoryCells.indexOf(c.cell)] = c.to; });
  }
  return owner;
}

/** The top bar's victory hexes, in their holders' colours (changed only when they change). */
function showHexes(/** @type {number} */ now) {
  const html = ownersNow(now).map((o) => `<span class="${o < 0 ? 'hex-n' : `hex-${o}`}">◆</span>`).join('');
  const el = $('hud-hexes');
  if (el.innerHTML !== html) el.innerHTML = html;
}

function updateUI() {
  if (!game) return;
  // While a stage plays back (or after the game), show the stage that was played.
  const shown = show && phase !== 'plot' ? show.ev : game;
  const turnsLeft = game.params.turnLimit - shown.turn;
  $('hud-turn').textContent = `Turn ${shown.turn}/${game.params.turnLimit} · Stage ${shown.stage} of ${game.params.stages}${turnsLeft === 0 ? ' · last turn' : ''}`;
  showHexes(performance.now());
  $('bar').classList.toggle('watching', phase !== 'plot');

  const chips = $('chips');
  chips.innerHTML = units.map((u, i) => {
    const t = game.troopers[u.id];
    return `<button class="unit-chip ${drafts.has(u.id) ? 'done' : ''} ${u.id === selected ? 'selected' : ''}" data-id="${u.id}">${game.troopers.filter((x) => x.side === me).indexOf(t) + 1}${drafts.has(u.id) ? ' ✓' : ''}</button>`;
  }).join('');

  const sel = $('sel');
  const u = unitById(selected);
  if (phase === 'waiting') {
    sel.innerHTML = waitingText();
  } else if (phase !== 'plot') {
    sel.textContent = phase === 'playback' ? 'Watching… tap the board to skip.' : '';
  } else if (aiming) {
    sel.innerHTML = '<b>Tap a cell to target the bomb.</b> <button id="aim-cancel" class="chip-btn">Cancel</button>';
  } else if (!u) {
    const done = units.filter((x) => drafts.has(x.id)).length;
    sel.innerHTML = `Tap a trooper to give them orders. <b>${done} of ${units.length}</b> ready.`;
  } else {
    sel.innerHTML = `<b class="who-${game.troopers[u.id].side}">${unitName(u)}</b>${game.params.command ? ` <span class="cmd ${game.troopers[u.id].leader ? 'lead' : inCommand(game, game.troopers[u.id]) ? 'on' : 'off'}" role="img" aria-label="${game.troopers[u.id].leader ? 'leader' : inCommand(game, game.troopers[u.id]) ? 'in command' : 'out of command'}">★</span>` : ''} ${pips(u)}`;
  }
  ($('btn-commit')).toggleAttribute('disabled', phase !== 'plot');
  ($('btn-repeat-all')).toggleAttribute('disabled', phase !== 'plot' || !units.some((x) => !drafts.has(x.id) && last.has(x.id)));
  if (pop) renderPopover();
}

/** The selected unit's points this stage, one pip per point, coloured by task. */
function pips(/** @type {Unit} */ u) {
  const d = draftOf(u);
  const b = plot.budget(game, u);
  const move = plot.moveOf(game, u, d);
  const cells = [
    ...Array(move).fill('move'), ...Array(d.fire).fill('fire'), ...Array(d.dodge).fill('dodge'),
    ...Array(d.overwatch).fill('watch'), ...Array(d.launch ?? 0).fill('bomb'),
  ];
  while (cells.length < b) cells.push('');
  const t = game.troopers[u.id];
  const free = plot.free(game, u, d);
  // Stage 2 gets what's left of the pool, up to the stage cap. A trooper
  // that isn't hit recovers first (recoverWhenHit is off in the browser game).
  const spend = plot.used(game, u, d);
  const next = Math.max(0, Math.min(t.pool - Math.max(0, t.shock - t.recovery) - t.spent - spend, game.params.stageCap));
  const after = game.params.stages === 2 && game.stage === 1
    ? `stage 2: ${next}`
    : (free > 0 ? `${free} unspent` : '');
  // Task Points left after hits, as the ring on the board shows them.
  const tp = t.shock ? `${Math.max(0, t.pool - t.shock)} of ${t.pool} TP` : '';
  return `<span class="pips">${cells.map((c) => `<span class="pip ${c}"></span>`).join('')}</span>
    <span>${[tp, after].filter(Boolean).join(' · ')}</span>`;
}

$('sel').addEventListener('click', (e) => {
  if (!(/** @type {HTMLElement} */ (e.target).closest('#aim-cancel'))) return;
  aiming = false;
  if (unitById(selected)) openPopover({ kind: 'unit' });
  updateUI();
});

$('chips').addEventListener('click', (e) => {
  const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('button'));
  if (!b || phase !== 'plot') return;
  plotTaps++;
  const id = Number(b.dataset.id);
  select(id);
  const u = unitById(id);
  if (u) renderer.reveal(u.cell);
  updateUI();
});

$('btn-repeat-all').addEventListener('click', () => {
  if (phase !== 'plot') return;
  plotTaps++;
  let n = 0;
  for (const u of units) {
    if (drafts.has(u.id)) continue;
    const l = last.get(u.id);
    const d = l ? plot.repeatLast(game, u, l) : null;
    if (d) { drafts.set(u.id, d); n++; }
  }
  refreshReach();
  toast(n ? `Repeated last orders for ${n} trooper${n > 1 ? 's' : ''}` : 'No last orders to repeat');
  updateUI();
});

let toastTimer = 0;
function toast(/** @type {string} */ msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.hidden = true; }, 1800);
}

// ---------------------------------------------------------------------------
// Commit

const confirmDialog = /** @type {HTMLDialogElement} */ ($('confirm'));

$('btn-commit').addEventListener('click', () => {
  if (phase !== 'plot') return;
  plotTaps++;
  const missing = units.filter((u) => !drafts.has(u.id));
  if (missing.length) {
    const repeatable = missing.filter((u) => last.has(u.id)).length;
    $('confirm-title').textContent = `${missing.length} trooper${missing.length > 1 ? 's' : ''} without orders`;
    /** @type {HTMLButtonElement} */ (confirmDialog.querySelector('button[value="repeat"]')).disabled = !repeatable;
    confirmDialog.returnValue = '';
    confirmDialog.showModal();
    return;
  }
  commit();
});
confirmDialog.addEventListener('close', () => {
  const v = confirmDialog.returnValue;
  if (v) plotTaps++;
  if (v === 'repeat') {
    for (const u of units) {
      if (drafts.has(u.id)) continue;
      const l = last.get(u.id);
      const d = l ? plot.repeatLast(game, u, l) : null;
      if (d) drafts.set(u.id, d);
    }
    commit();
  } else if (v === 'idle') {
    commit();
  }
});

function commit() {
  const mine = plot.ordersFor(game, me, drafts);
  for (const t of living(game, me)) {
    const why = checkOrder(game, t, { ...idle(), ...(mine[t.id] ?? {}) });
    if (why) { toast(`Can't commit: ${nameOf(t.id)}: ${why}`); return; }
  }
  stats.plots++;
  stats.ms += performance.now() - plotStart;
  stats.taps += plotTaps;
  for (const u of units) {
    const d = drafts.get(u.id);
    if (d) last.set(u.id, d);
  }
  if (net) {
    // Online: lock the orders in and wait for the other side's.
    const now = performance.now();
    net.sync.commit(net.stage, packOrders(game, me, mine), now);
    net.committedAt = now;
    net.clock.stop();
    if (confirmDialog.open) { confirmDialog.returnValue = ''; confirmDialog.close(); }
    phase = 'waiting';
    select(-1);
    tryResolve();
    updateUI();
    return;
  }
  const theirs = cpu.plan(game); // the CPU never sees our drafts
  resolve(game.troopers.map((t) => (t.side === me ? mine[t.id] : theirs[t.id])), theirs);
}

/** Online: once both sides' orders for this stage are in, play it. */
function tryResolve() {
  if (!net || phase !== 'waiting' || !net.sync.ready(net.stage)) return;
  const packed = net.sync.take(net.stage);
  // Both devices resolve from the same packed orders, its own included.
  const sides = [0, 1].map((side) => unpackOrders(game, side, packed[side]));
  const [o0, o1] = sides;
  if (!o0 || !o1) { net.session.desync(); return; }
  if (!resolve(game.troopers.map((t) => (t.side === 0 ? o0 : o1)[t.id]), sides[them] ?? [])) { net.session.desync(); return; }
  net.sync.resolved(net.stage, stateHash(game));
  net.stage++;
  net.playEnd = performance.now() + (show ? show.plans.reduce((ms, p) => ms + (p.hold ? GLIDE_MS : 0) + p.length, 0) : 0);
}

/**
 * Play a stage from both sides' orders, indexed by trooper id.
 * @param {(Order|null)[]} orders @param {(Order|null)[]} theirs the other side's, for the log
 */
function resolve(orders, theirs) {
  for (const t of living(game)) {
    const why = checkOrder(game, t, { ...idle(), ...(orders[t.id] ?? {}) });
    if (why) { toast(`Can't play the stage: ${nameOf(t.id)}: ${why}`); return false; }
  }
  const before = snapshot(game), at = stageCount(game);
  const cmd = game.params.command ? new Set(living(game).filter((t) => inCommand(game, t)).map((t) => t.id)) : null;
  const ev = resolveTurn(game, orders);
  const beats = buildTimeline(before, ev, cmd);
  const frames = fogged() ? watchStage(game, me, memory, before, beats, at) : null;
  show = { before, beats, ev, cpuOrders: theirs, k: 0, t0: 0, started: false, replaying: false, bodies0: bodies,
    plans: [], cur: null, waiting: false, follow: true, view0: renderer.view(), frames, at };
  select(-1);
  startPlayback();
  return true;
}

// ---------------------------------------------------------------------------
// Playback

const caption = $('caption');

function startPlayback() {
  if (!show) return;
  phase = 'playback';
  show.k = 0;
  show.started = false;
  show.follow = true;
  show.view0 = renderer.view();
  show.plans = planCamera();
  camQueue = [];
  falling.clear();
  renderer.effects.clear();
  caption.hidden = false;
  updateUI();
}

function skipPlayback() {
  if (!show) return;
  show.k = show.beats.length;
  falling.clear();
  renderer.effects.clear();
  finishPlayback();
}

function finishPlayback() {
  caption.hidden = true;
  camQueue = [];
  // back to where the player had the view, unless they moved it themselves
  if (show?.follow) renderer.glide(show.view0, performance.now(), 400);
  falling.clear();
  if (show && !show.replaying) bodies = bodiesAfter(show.bodies0, show.before, show.beats, show.beats.length - 1);
  if (show?.replaying) {
    // A replay ends back where it started: plotting (drafts intact), waiting
    // for the other side online, or the end screen.
    show.replaying = false;
    phase = game.winner >= 0 ? 'over' : replayFrom;
    updateUI();
    if (phase === 'over') showOver();
    if (phase === 'waiting') tryResolve();
    return;
  }
  if (game.winner >= 0) { lifted = true; refreshView(); phase = 'over'; updateUI(); showOver(); return; }
  beginPlot();
}

/**
 * Whether you see trooper `id` during beat k of the stage shown: always
 * without fog of war; with it, your own, and enemies in sight before or
 * after the beat (or giving themselves away in it).
 * @param {number} k @param {number} id
 */
function shownIn(k, id) {
  if (!fogged() || !show?.frames || game.troopers[id].side === me) return true;
  const f = show.frames, last = f.length - 1;
  return !!(f[Math.min(k, last)].seen[id] || f[Math.min(k + 1, last)].seen[id]);
}

/** A beat with nothing in it you can see (fog of war): it takes no time, so it gives nothing away. */
function quiet(/** @type {number} */ k) {
  if (!fogged() || !show?.frames) return false;
  const b = show.beats[k], seen = (/** @type {number} */ id) => shownIn(k, id);
  if (!b) return false;
  if (b.kind === 'step') return !b.moves.some((m) => seen(m.id)) && !b.shots.length && !b.blocked.some((x) => seen(x.id));
  if (b.kind === 'takeoff') return !b.ids.some(seen);
  if (b.kind === 'settle') return !b.heights.some((h) => seen(h.id));
  if (b.kind === 'end') return !b.captures.length && !b.recovered.some((r) => seen(r.id));
  return false;
}

/** A quiet beat's plan: no time, no camera. @param {Plan} plan */
const silenced = (plan) => ({ ...plan, glides: [], hold: false, length: 0 });

/** Glides queued for this beat: where to, and when. @type {{ at: number, to: { ox: number, oy: number } }[]} */
let camQueue = [];

/**
 * How each beat of the stage plays with the camera following the action:
 * its shots (bombs, captures) in groups that fit on screen, and where the
 * view goes for each, worked out from the view as playback starts.
 * @returns {Plan[]}
 */
function planCamera() {
  const s = /** @type {NonNullable<typeof show>} */ (show);
  let v = renderer.view();
  return s.beats.map((b, k) => {
    const items = beatItems(s.before, s.beats, k, (id) => shownIn(k, id)), groups = clusterItems(items, renderer.fits), views = [];
    const moves = groups.map((g) => {
      const to = renderer.viewFor(g.flatMap((i) => items[i].cells), v), move = Math.hypot(to.ox - v.ox, to.oy - v.oy) > 2;
      views.push(to);
      v = to;
      return move;
    });
    const plan = { ...beatPlan(b, items, groups, moves), views };
    return quiet(k) ? silenced(plan) : plan;
  });
}

/** Beat k as it plays with the view left alone: every item in one group, no glides. */
function plainPlan(/** @type {number} */ k) {
  const s = /** @type {NonNullable<typeof show>} */ (show), items = beatItems(s.before, s.beats, k, (id) => shownIn(k, id));
  const plan = { ...beatPlan(s.beats[k], items, items.length ? [items.map((_, i) => i)] : [], []), views: [] };
  return quiet(k) ? silenced(plan) : plan;
}

/** Beat show.k is next, from `at`: it waits while the camera glides to its first group, if it must. */
function beginBeat(/** @type {number} */ at) {
  const s = /** @type {NonNullable<typeof show>} */ (show);
  s.t0 = at;
  s.waiting = true;
  s.cur = s.k < s.beats.length ? (s.follow ? s.plans[s.k] : plainPlan(s.k)) : null;
  if (!s.cur) return;
  if (s.cur.hold) s.t0 = at + GLIDE_MS;
  if (s.follow) for (const g of s.cur.glides) camQueue.push({ at: s.t0 + g.at, to: s.cur.views[g.group] });
}

/** The player moved the view during playback: stop following the action for the rest of the stage. */
function stopFollowing() {
  if (!show || phase !== 'playback') return;
  show.follow = false;
  camQueue = [];
}

/** Effects and the caption as a beat starts. */
function startBeat(/** @type {Beat} */ b, /** @type {number} */ now) {
  const fx = renderer.effects;
  const s = /** @type {NonNullable<typeof show>} */ (show);
  // overwatch fires after its step's moves, so a step's effects use where everyone ended up
  const at = stateAfter(s.before, s.beats, b.kind === 'step' ? s.k : s.k - 1);
  // shots go off one after another; a bomb's hits land as it goes off (the blast starts 200 ms in), a shot's when its beam arrives
  const plan = /** @type {Plan} */ (s.cur);
  const times = beatTimes(s.before, s.beats, s.k, { beam: HIT_MS, blast: 260 }, plan.shot);
  /** @param {import('./sim.js').Shot} shot @param {number} i */
  const shotFx = (shot, i) => {
    const to = at.cell[shot.to], { start, hit } = times.shots[i];
    if (shot.kind === 'blast') { if (!shot.miss) fx.hit(to, now + hit); }
    else fx.shot(at.cell[shot.from], to, game.troopers[shot.from].side, !!shot.miss, now + start);
    const txt = shot.stun ? 'stunned' : shot.miss ? 'miss' : shot.shock ? `−${shot.shock}` : '0';
    fx.text(to, txt, shot.shock ? '#ff8a8a' : COLORS.neutral, now + hit);
  };
  // With fog of war, what happens to enemies you can't see isn't shown.
  const seen = (/** @type {number} */ id) => shownIn(s.k, id);
  // whoever this beat downs falls from the moment they're hit (after their own shots)
  falling.clear();
  for (const [id, ms] of times.falls) falling.set(id, now + ms);
  if (b.kind === 'fire') {
    caption.textContent = b.wave === 'command' ? 'Fire: troopers under command' : b.wave === 'rest' ? 'Fire: everyone else' : 'Fire';
    b.shots.forEach((shot, i) => { if (seen(shot.to)) shotFx(shot, i); });
  } else if (b.kind === 'launch') {
    caption.textContent = `Bombs away (${b.launches.length})`;
    for (const l of b.launches) fx.arc(s.before.cell[l.from], l.aimed, now);
  } else if (b.kind === 'takeoff') {
    caption.textContent = 'Taking off';
  } else if (b.kind === 'settle') {
    const down = b.heights.filter((h) => !h.air).length, up = b.heights.length - down;
    caption.textContent = down && up ? 'Landing and taking off' : down ? 'Landing' : 'Taking off';
  } else if (b.kind === 'step') {
    // with fog of war, steps count the ones you saw something in
    const n = fogged() && s.frames ? s.beats.filter((x, j) => j <= s.k && x.kind === 'step' && !quiet(j)).length : b.index + 1;
    caption.textContent = `Moving · step ${n}`;
    b.shots.forEach((shot, i) => { if (seen(shot.to)) shotFx(shot, i); });
    for (const id of b.pinned.filter(seen)) { // just after the overwatch that hurt it lands
      const first = b.shots.findIndex((x) => x.to === id && x.shock > 0);
      fx.text(at.cell[id], 'pinned', COLORS.watch, now + times.shots[first].hit + 155);
    }
    for (const bl of b.blocked) if (seen(bl.id)) fx.text(at.cell[bl.id], 'blocked', COLORS.neutral, now, 1);
  } else if (b.kind === 'blast') {
    caption.textContent = 'Bombs go off';
    b.launches.forEach((l, j) => {
      const t = now + plan.launch[j];
      if (l.landed < 0) fx.text(l.aimed, 'off the map', COLORS.bomb, t);
      else if (l.landed !== l.aimed) fx.arrow(l.aimed, l.landed, t);
      if (l.landed >= 0) fx.blast(blastCells(game, l.landed).map((x) => x.cell), l.landed, t + 200);
    });
    b.shots.forEach((shot, i) => { if (seen(shot.to)) shotFx(shot, i); });
  } else if (b.kind === 'end') {
    caption.textContent = b.captures.length > 1 ? 'Bases change hands' : b.captures.length ? 'A base changes hands' : 'Recovery';
    for (const r of b.recovered) if (seen(r.id)) fx.text(at.cell[r.id], `+${r.amount}`, '#7dffb0', now);
    // each beacon takes its new colour, with a flare, as its capture plays (ownersNow)
    b.captures.forEach((c, j) => {
      fx.capture(c.cell, c.to, now + plan.capture[j]);
      fx.text(c.cell, c.to === me ? 'yours' : 'theirs', COLORS.sides[c.to], now + plan.capture[j], 1);
    });
  }
}

/** Pieces to draw, with movement (and take-offs and landings) interpolated during their beats. */
function piecesNow(/** @type {number} */ now) {
  /** @type {{cell: number[], air: boolean[], shock: number[], down: boolean[]}} */
  let state = { cell: game.troopers.map((t) => t.cell), air: game.troopers.map((t) => t.air), shock: game.troopers.map((t) => t.shock), down: game.troopers.map((t) => t.down) };
  /** @type {Map<number, {from: number, to: number}>} */
  const moving = new Map();
  /** Height while rising or settling: trooper id -> [from, to] (0 ground, 1 air). @type {Map<number, [number, number]>} */
  const lifting = new Map();
  let k = 0, lift = 0;
  if (show && phase === 'playback') {
    const b = show.beats[show.k];
    state = stateAfter(show.before, show.beats, show.k - 1);
    if (b && b.kind === 'step') {
      k = Math.max(0, Math.min(1, (now - show.t0) / DURATION.step));
      for (const m of b.moves) moving.set(m.id, m);
    } else if (b && (b.kind === 'takeoff' || b.kind === 'settle')) {
      lift = Math.max(0, Math.min(1, (now - show.t0) / DURATION[b.kind]));
      if (b.kind === 'takeoff') for (const id of b.ids) lifting.set(id, [0, 1]);
      else for (const h of b.heights) lifting.set(h.id, h.air ? [0, 1] : [1, 0]);
    }
  }
  const centres = renderer.centres;
  /** @type {import('./render.js').Piece[]} */
  const pieces = [];
  const u = unitById(selected);
  const inShotWith = phase === 'plot' && u ? plot.shotOf(drafts, u.id)?.ids ?? [] : [];
  // Fog of war: enemies you don't see aren't drawn, except where you last
  // saw them (within fogMemory stages), faded.
  const fog = fogSight();
  for (const t of game.troopers) {
    if (fog && !fog.see(t.id)) {
      const m = fog.memory[t.id];
      if (!m || m.down || fog.at - m.at > game.params.fogMemory) continue;
      const [x, y] = centres[m.cell];
      pieces.push({ id: t.id, x, y, cell: m.cell, side: t.side, faction: t.faction, shock: m.shock, pool: t.pool, leader: t.leader, count: 1, air: m.air ? 1 : 0, ghost: true });
      continue;
    }
    if (state.down[t.id]) continue;
    const fell = falling.get(t.id), dying = fell !== undefined && now >= fell ? now - fell : undefined;
    const m = moving.get(t.id);
    const ease = k * k * (3 - 2 * k);
    const [ax, ay] = centres[m ? m.from : state.cell[t.id]];
    const [bx, by] = m ? centres[m.to] : [ax, ay];
    const x = ax + (bx - ax) * ease, y = ay + (by - ay) * ease;
    const lf = lifting.get(t.id);
    const air = lf ? lf[0] + (lf[1] - lf[0]) * lift : state.air[t.id] ? 1 : 0;
    const shock = state.shock[t.id];
    const unit = phase === 'plot' && t.side === me ? unitById(t.id) : null;
    pieces.push({
      id: t.id, x, y, cell: m ? m.to : state.cell[t.id], side: t.side, faction: t.faction, shock, pool: t.pool, leader: t.leader, count: 1, air, dying,
      // the selection, and everyone in a swarm shot with it
      selected: !!u && (u.id === t.id || inShotWith.includes(t.id)),
      dim: !!u && t.side === them && !selVisible.has(t.id),
      done: !!unit && drafts.has(unit.id),
    });
  }
  return pieces;
}

/**
 * With fog of war, who you see in what's on the board now, what you
 * remember, and the stageCount ages count from; null without it.
 * @returns {null | { see: (id: number) => boolean, memory: import('./fog.js').Memory, at: number }}
 */
function fogSight() {
  if (!fogged()) return null;
  if (show && phase === 'playback' && show.frames) {
    const k = show.k, f = show.frames;
    return { see: (id) => shownIn(k, id), memory: f[Math.min(k + 1, f.length - 1)].memory, at: show.at };
  }
  return { see: (id) => game.troopers[id].side === me || (!view.troopers[id].down && !ghostAges.has(id)), memory, at: stageCount(game) };
}

/** The fallen you know of: with fog of war, an enemy's body only once it's been seen down. @param {import('./playback.js').Body[]} list */
function knownBodies(list) {
  if (!fogged()) return list;
  const mem = show && phase === 'playback' && show.frames ? show.frames[Math.min(show.k, show.frames.length - 1)].memory : memory;
  return list.filter((d) => game.troopers[d.id].side === me || mem[d.id]?.down);
}

function scene(/** @type {number} */ now) {
  const plotting = phase === 'plot';
  const u = unitById(selected);
  const owners = ownersNow(now);
  /** @type {import('./render.js').Scene['plans']} */
  const plans = plotting ? units.filter((x) => drafts.has(x.id)).map((x) => ({ from: x.cell, d: draftOf(x), side: me, selected: x.id === selected, air: x.air })) : [];
  let aim = null;
  if (plotting && u && aiming && hoverCell >= 0) aim = { cell: hoverCell, cells: blastCells(game, hoverCell).map((b) => b.cell) };
  else if (plotting && u && pop?.kind === 'bomb') {
    const at = draftOf(u).launchAt ?? -1;
    if (at >= 0) aim = { cell: at, cells: blastCells(game, at).map((b) => b.cell) };
  }
  return {
    pieces: piecesNow(now),
    owners,
    reach: plotting && u && !aiming ? selReach : null,
    reachAlt: plotting && u && !aiming ? selReachAlt : null,
    sight: plotting && u ? selSight : null,
    plans,
    aim,
    // the selected trooper's plotted move, labelled at its end while no popover covers it
    dest: plotting && u && !aiming && !pop && draftOf(u).path.length
      ? { cell: draftOf(u).path[draftOf(u).path.length - 1], label: moveLabel(u, draftOf(u)) } : null,
    bodies: knownBodies(show && phase === 'playback' ? bodiesAfter(show.bodies0, show.before, show.beats, show.k - 1) : bodies),
    still: phase === 'playback' || reduceMotion.matches,
  };
}

let hoverCell = -1;
canvas.addEventListener('pointermove', (e) => { if (aiming) hoverCell = renderer.cellAtPoint(e.clientX, e.clientY); });

function frame(/** @type {number} */ now) {
  if (game) {
    if (phase === 'playback' && show) {
      if (!show.started) { show.started = true; beginBeat(now); }
      for (;;) {
        if (show.waiting) {
          if (now < show.t0) break;
          show.waiting = false;
          if (show.k < show.beats.length && !quiet(show.k)) startBeat(show.beats[show.k], show.t0);
          updateUI();
        }
        if (show.k >= show.beats.length || now - show.t0 < /** @type {Plan} */ (show.cur).length) break;
        const end = show.t0 + /** @type {Plan} */ (show.cur).length;
        show.k++;
        beginBeat(end);
      }
      if (show.k >= show.beats.length && !show.waiting) finishPlayback();
      while (camQueue.length && now >= camQueue[0].at) { const g = /** @type {typeof camQueue[number]} */ (camQueue.shift()); renderer.glide(g.to, g.at, GLIDE_MS); }
      if (phase === 'playback') showHexes(now);
    }
    if (net) netFrame(now); else lobbyFrame();
    renderer.draw(scene(now), now);
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Log and replay

const logDialog = /** @type {HTMLDialogElement} */ ($('log'));
/** Where a replay goes back to when it ends. @type {'plot'|'waiting'} */ let replayFrom = 'plot';
const who = (/** @type {number} */ id) => `<span class="who-${game.troopers[id].side}">${nameOf(id)}</span>`;
const cellName = (/** @type {number} */ c) => `(${c % game.grid.W + 1}, ${Math.floor(c / game.grid.W) + 1})`;

function shotLine(/** @type {import('./sim.js').Shot} */ s) {
  const roll = s.roll ? `, rolled ${s.roll}` : '';
  if (s.kind === 'blast') {
    return `<p>Blast ${s.attack} on ${who(s.to)} (terrain ${s.defence})${roll}: ${s.stun ? 'stunned' : s.shock ? `−${s.shock} TP` : 'no effect'}</p>`;
  }
  const what = s.kind === 'overwatch' ? 'fires on overwatch at' : 'fires at';
  return `<p>${who(s.from)} ${what} ${who(s.to)}: attack ${s.attack} vs defence ${s.defence}${roll}: ${s.miss ? 'miss' : s.shock ? `−${s.shock} TP` : 'no loss'}</p>`;
}

function renderLog() {
  const body = $('log-body');
  if (!show) { body.innerHTML = '<p>Nothing has happened yet.</p>'; return; }
  const { beats, ev, cpuOrders } = show;
  // With fog of war, the log keeps to what you saw, and their orders wait for the end of the game.
  const fog = fogged() && !!show.frames;
  let html = `<h4>Turn ${ev.turn}, stage ${ev.stage}</h4>`;
  beats.forEach((b, k) => {
    const seen = (/** @type {number} */ id) => shownIn(k, id);
    const shots = 'shots' in b ? b.shots.filter((x) => seen(x.to)) : [];
    if (b.kind === 'fire') { html += `<h4>Fire${b.wave === 'command' ? ' (under command)' : b.wave === 'rest' ? ' (everyone else)' : ''}</h4>`; html += shots.map(shotLine).join(''); }
    if (b.kind === 'launch') { html += '<h4>Launches</h4>'; html += b.launches.map((l) => `<p>${who(l.from)} bombs ${cellName(l.aimed)}</p>`).join(''); }
    const ids = b.kind === 'takeoff' ? b.ids.filter(seen) : [];
    if (ids.length) html += `<h4>Taking off</h4><p>${ids.map(who).join(', ')}</p>`;
    const heights = b.kind === 'settle' ? b.heights.filter((h) => seen(h.id)) : [];
    if (heights.length) html += `<h4>Heights</h4>${heights.map((h) => `<p>${who(h.id)} ${h.air ? 'takes off' : 'lands'}</p>`).join('')}`;
    if (b.kind === 'step') {
      const blocked = b.blocked.filter((x) => seen(x.id));
      if (shots.length || blocked.length) {
        html += `<h4>Step ${fog ? beats.filter((x, j) => j <= k && x.kind === 'step' && !quiet(j)).length : b.index + 1}</h4>${shots.map(shotLine).join('')}`;
        html += blocked.map((x) => `<p>${who(x.id)} is blocked</p>`).join('');
        html += b.pinned.filter(seen).map((id) => `<p>${who(id)} is pinned</p>`).join('');
      }
    }
    if (b.kind === 'blast') {
      html += '<h4>Bombs</h4>';
      for (const l of b.launches) {
        const where = l.landed < 0 ? 'off the map' : l.landed === l.aimed ? 'on target' : `${cellName(l.landed)}, off target`;
        html += `<p>${who(l.from)}'s bomb (scatter ${l.sd}${l.die ? `, die ${l.die}` : ''}) lands ${where}</p>`;
      }
      html += shots.map(shotLine).join('');
    }
    if (b.kind === 'end') {
      const recovered = b.recovered.filter((r) => seen(r.id));
      html += recovered.length ? `<h4>Recovery</h4>${recovered.map((r) => `<p>${who(r.id)} +${r.amount} TP</p>`).join('')}` : '';
      html += b.captures.map((c) => `<p>${c.to === me ? 'You take' : net ? 'They take' : 'The CPU takes'} the base at ${cellName(c.cell)}</p>`).join('');
    }
  });
  if (fog) { body.innerHTML = html; return; }
  html += `<h4>${net ? 'Their' : 'The CPU\'s'} orders</h4>`;
  for (const t of game.troopers) {
    if (t.side !== them || show.before.down[t.id]) continue;
    const o = cpuOrders[t.id];
    if (!o) { html += `<p>${who(t.id)}: nothing</p>`; continue; }
    const parts = [];
    const wasUp = show.before.air[t.id], up = o.air ?? wasUp;
    if (!wasUp && up) parts.push('take off');
    if (o.path.length) parts.push(`${wasUp || up ? 'fly' : 'move'} ${o.path.length}`);
    if (wasUp && !up) parts.push('land');
    if (o.fire) parts.push(`fire ${o.fire} at ${nameOf(o.target)}`);
    if (o.dodge) parts.push(`dodge ${o.dodge}`);
    if (o.overwatch) parts.push(`overwatch ${o.overwatch}`);
    if (o.launch) parts.push(`bomb ${o.launch} at ${cellName(o.launchAt ?? -1)}`);
    html += `<p>${who(t.id)}: ${parts.join(', ') || 'nothing'}</p>`;
  }
  body.innerHTML = html;
}

$('btn-log').addEventListener('click', () => { renderLog(); logDialog.returnValue = ''; logDialog.showModal(); });
logDialog.addEventListener('close', () => {
  if (logDialog.returnValue === 'replay' && show && phase !== 'playback') {
    show.replaying = true;
    replayFrom = phase === 'waiting' ? 'waiting' : 'plot';
    hideOver();
    startPlayback();
  }
});

// ---------------------------------------------------------------------------
// End of game

const overDialog = /** @type {HTMLDialogElement} */ ($('over'));
function showOver() {
  const w = game.winner;
  $('over-title').textContent = w === DRAW ? 'Draw' : w === me ? 'You win' : net ? 'They win' : 'CPU wins';
  $('over-title').style.color = w === DRAW ? '' : COLORS.sides[w];
  const summary = `Turn ${game.last?.turn ?? game.turn} · bases held ${held(game, me)}–${held(game, them)} · troopers left ${living(game, me).length}–${living(game, them).length}`;
  $('over-sub').replaceChildren(winReason(), document.createElement('br'), summary);
  // Playtest numbers: how long and how fiddly plotting is. Only with ?debug.
  const n = Math.max(1, stats.plots);
  $('over-stats').innerHTML = debug ? [
    ['Plots', stats.plots],
    ['Seconds per plot', (stats.ms / n / 1000).toFixed(0)],
    ['Taps per plot', (stats.taps / n).toFixed(1)],
  ].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('') : '';
  setOverButtons();
  if (!overDialog.open) overDialog.showModal();
}
/** Why the game ended, from the end screen's point of view: the same three ways `winCheck` in sim.js decides it. */
function winReason() {
  const w = game.winner;
  const they = net ? 'They' : 'The CPU';
  const mine = living(game, me).length, theirs = living(game, them).length;
  if (mine === 0 && theirs === 0) return 'Both squads are wiped out.';
  if (theirs === 0) return 'The enemy squad is wiped out.';
  if (mine === 0) return 'Your squad is wiped out.';
  const all = game.victory.length;
  if (w === me && held(game, me) === all) return `You took all ${all} bases.`;
  if (w === them && held(game, them) === all) return `${they} took all ${all} bases.`;
  if (w === DRAW) return 'Time\'s up: bases are even.';
  if (w === me) return 'Time\'s up: you hold more bases.';
  return net ? 'Time\'s up: they hold more bases.' : 'Time\'s up: the CPU holds more bases.';
}
function hideOver() { if (overDialog.open) overDialog.close(); }
/** The end screen's main button: New game, or online Rematch (host), Leave (guest) or Menu (session over). */
function setOverButtons() {
  const s = online.session;
  const b = $('over-new');
  b.textContent = !s ? 'New game' : ended(s.status) ? 'Menu' : s.role === 'host' ? 'Rematch' : 'Leave';
  $('over-hint').textContent = s && !ended(s.status) && s.role === 'guest' ? 'The host can start a rematch.' : '';
  $('over-log').hidden = !show;
}
$('over-new').addEventListener('click', () => {
  const s = online.session;
  if (!s) newGame();
  else if (ended(s.status) || s.role === 'guest') online.leave();
  else s.start(deal()); // rematch
});
$('over-log').addEventListener('click', () => { hideOver(); renderLog(); logDialog.returnValue = ''; logDialog.showModal(); });
$('over-board').addEventListener('click', () => hideOver());

// ---------------------------------------------------------------------------
// Menus and settings (as in Dot Army)

const startDialog = /** @type {HTMLDialogElement} */ ($('start'));
const pauseDialog = /** @type {HTMLDialogElement} */ ($('pause'));
const rulesDialog = /** @type {HTMLDialogElement} */ ($('rules'));
const settingsDialog = /** @type {HTMLDialogElement} */ ($('settings'));
const form = /** @type {HTMLFormElement} */ ($('settings-form'));
/** @type {HTMLDialogElement|null} */ let returnTo = null;

// How to play is five pages; it always opens on the first.
const pages = [...document.querySelectorAll('#rules .page')];
let page = 0;
function showPage(/** @type {number} */ n) {
  page = Math.max(0, Math.min(pages.length - 1, n));
  pages.forEach((el, i) => { /** @type {HTMLElement} */ (el).hidden = i !== page; });
  $('page-num').textContent = `${page + 1} / ${pages.length}`;
  /** @type {HTMLButtonElement} */ ($('page-prev')).disabled = page === 0;
  /** @type {HTMLButtonElement} */ ($('page-next')).disabled = page === pages.length - 1;
}
$('page-prev').addEventListener('click', () => showPage(page - 1));
$('page-next').addEventListener('click', () => showPage(page + 1));
function openRules() { showPage(0); rulesDialog.showModal(); }

function detour(/** @type {HTMLDialogElement} */ from, /** @type {() => void} */ open) {
  returnTo = from;
  from.close();
  open();
}
for (const d of [settingsDialog, rulesDialog]) {
  d.addEventListener('close', () => {
    const back = returnTo;
    returnTo = null;
    if (back && !back.open && !(d === settingsDialog && settingsDialog.returnValue === 'apply')) back.showModal();
  });
}
/**
 * The settings dialog shows only what matters for the game it starts: a
 * CPU game has no turn clock, and online there's no CPU. Its main button
 * starts that game.
 * @type {'cpu'|'online'}
 */
let settingsFor = 'cpu';
const rowOf = (/** @type {string} */ name) => /** @type {HTMLElement} */ ($(`lbl-${name}`).closest('.row'));
function openSettings(/** @type {'cpu'|'online'} */ mode = 'cpu') {
  settingsFor = mode;
  for (const [k, v] of Object.entries(settings)) {
    const el = /** @type {RadioNodeList|null} */ (form.elements.namedItem(k));
    if (el) el.value = v;
  }
  rowOf('cpu').hidden = mode === 'online';
  rowOf('clock').hidden = mode === 'cpu';
  /** @type {HTMLElement} */ (form.querySelector('button[value="apply"]')).textContent = mode === 'online' ? 'Play online' : 'New game';
  settingsDialog.showModal();
}
form.addEventListener('submit', (e) => {
  const submitter = /** @type {HTMLButtonElement|null} */ (/** @type {SubmitEvent} */ (e).submitter);
  if (submitter?.value === 'reset') settings = { ...DEFAULT_SETTINGS };
  else if (submitter?.value === 'apply') settings = sanitize(Object.fromEntries(new FormData(form)));
  else return;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  if (submitter?.value === 'reset') { openSettingsSoon(); return; }
  returnTo = null;
  if (settingsFor === 'online') online.host(); else newGame();
});
/** "Defaults" just refills the form. */
function openSettingsSoon() { setTimeout(() => openSettings(settingsFor), 0); }

$('start-new').addEventListener('click', () => { startDialog.close(); newGame(); });
$('start-online').addEventListener('click', () => detour(startDialog, () => openSettings('online')));
$('start-join').addEventListener('click', () => { startDialog.close(); online.join(); });
$('start-settings').addEventListener('click', () => detour(startDialog, () => openSettings('cpu')));
$('start-rules').addEventListener('click', () => detour(startDialog, openRules));
startDialog.addEventListener('cancel', (e) => { e.preventDefault(); $('start-new').click(); });

$('btn-menu').addEventListener('click', () => {
  closePopover();
  // Online the host's settings rule and new games go through rematches.
  const live = !!online.session;
  $('pause-new').hidden = live;
  $('pause-settings').hidden = live;
  $('pause-leave').hidden = !live;
  pauseDialog.showModal();
});
$('pause-leave').addEventListener('click', () => { pauseDialog.close(); online.leave(); });
$('pause-resume').addEventListener('click', () => pauseDialog.close());
$('pause-new').addEventListener('click', () => { pauseDialog.close(); newGame(); });
$('pause-settings').addEventListener('click', () => detour(pauseDialog, () => openSettings('cpu')));
$('pause-rules').addEventListener('click', () => detour(pauseDialog, openRules));

// ---------------------------------------------------------------------------
// Network play. The host (side 0, blue, at the bottom) deals: a seed and
// its settings. The guest (side 1) sees the board turned round, so its own
// edge is at the bottom too. Each stage both sides commit orders, which
// travel as soon as they're locked in and sit unseen on the other device
// (on the honour system: see multiplayer/turns.js) until both are in.
// Once the other side has committed and your playback has finished, your
// turn clock runs; when it runs out, your orders as they stand are
// committed for you, and troopers without orders stand idle.

/** The host's deal for a new game. @returns {import('./net.js').Deal} */
const deal = () => ({ seed: (Math.random() * 2 ** 31) >>> 0, settings: { ...settings }, swarms: flags.swarms, fog: flags.fog });

const online = createOnline({
  game: 'star-troopers', protocol: PROTOCOL, lobby: /** @type {HTMLDialogElement} */ ($('lobby')), checkDeal, query, debug,
  onReady(session) { session.start(deal()); },
  onStart(d, session) {
    net = {
      session,
      sync: createSimultaneous(2, session.seat, (m) => session.send(m)),
      clock: createClock(clockMs(d.settings.clock)),
      stage: 1, committedAt: 0, playEnd: performance.now(),
    };
    caption.hidden = true;
    for (const dl of [confirmDialog, logDialog, pauseDialog, startDialog, settingsDialog, rulesDialog]) if (dl.open) dl.close();
    newGame(true, d);
    const mine = game.troopers.find((t) => t.side === me);
    toast(`You're ${me === 0 ? 'blue' : 'red'}: ${mine ? FACTIONS[mine.faction].name : ''}, from the bottom edge`);
  },
  onMessage(m) { onNetMessage(m); },
  onStatus(st) { if (ended(st)) netEnded(st); },
  onBack: backToMenu,
});

/** Back to the start menu after leaving (or never reaching) a network game. */
function backToMenu() {
  net = null;
  caption.hidden = true;
  hideOver();
  newGame(false);
  if (!startDialog.open) startDialog.showModal();
}

/** @param {any} m */
function onNetMessage(m) {
  if (!net) return;
  const now = performance.now();
  if (!net.sync.receive(them, m, now) || net.sync.desyncAt >= 0) { net.session.desync(); return; }
  if (m && m.k === 'o' && m.t === net.stage) {
    if (phase === 'plot') startClock(now);
    tryResolve();
    updateUI();
  }
}

/** The other side has committed: your clock starts (once per stage). @param {number} now */
function startClock(now) {
  if (!net || net.clock.running) return;
  net.clock.start(now);
  toast(net.clock.ms ? `Their orders are in: ${net.clock.ms / 1000} s to commit yours` : 'Their orders are in');
}

/** Time's up: commit the orders as they stand. */
function clockRanOut() {
  if (phase === 'playback' && show?.replaying) skipPlayback();
  if (phase !== 'plot') return;
  aiming = false;
  closePopover();
  toast('Time\'s up: orders committed as they stood');
  commit();
  if (phase === 'plot') { drafts = new Map(); commit(); } // a draft that no longer checks out: everyone stands idle
}

/** When the other side's clock started, as near as this device can tell, or -1 with no clock. */
function theirClockStart() {
  if (!net || !net.clock.ms) return -1;
  // It starts when our orders reach them and they've seen the last stage
  // play out (they may skip it, so this is the latest it could be).
  return Math.max(net.committedAt, net.playEnd);
}

function waitingText() {
  if (!net) return '';
  const start = theirClockStart();
  const now = performance.now();
  const stalled = start >= 0 && now > start + net.clock.ms + STALL_GRACE_MS;
  return stalled
    ? 'They\'ve gone quiet: their device may be asleep. <button id="net-leave" class="chip-btn">Leave</button>'
    : 'Orders in. Waiting for the other side…';
}
$('sel').addEventListener('click', (e) => {
  if (/** @type {HTMLElement} */ (e.target).closest('#net-leave')) online.leave();
});

let clockShown = '', waitShown = '';
/** Once a frame, online: the clock, and what the bar says while waiting. @param {number} now */
function netFrame(now) {
  if (!net || ended(net.session.status) || game.winner >= 0) { showClock(''); return; }
  if (net.clock.expired(now) && (phase === 'plot' || (phase === 'playback' && show?.replaying && replayFrom === 'plot'))) clockRanOut();
  const left = net.clock.left(now);
  const start = theirClockStart();
  if (left !== null && phase !== 'waiting') showClock(`⏱ ${Math.ceil(left / 1000)}`, left <= 10000);
  else if (phase === 'waiting' && start >= 0) showClock(`⏱ ${Math.max(0, Math.ceil((start + net.clock.ms - now) / 1000))}`, false, true);
  else showClock('');
  if (phase === 'waiting') {
    const w = waitingText();
    if (w !== waitShown) { waitShown = w; $('sel').innerHTML = w; }
  } else waitShown = '';
}
/** @param {string} text @param {boolean} [warn] under 10 s @param {boolean} [theirs] an estimate of the other side's clock */
function showClock(text, warn = false, theirs = false) {
  const key = `${text}|${warn}|${theirs}`;
  if (key === clockShown) return;
  clockShown = key;
  const el = $('hud-clock');
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('warn', warn);
  el.classList.toggle('theirs', theirs);
  el.title = theirs ? 'About how long they have left' : 'Time left to commit';
}

/** A network session ended: say why, and offer the way back to the menu. @param {import('../../multiplayer/session.js').Status} st */
function netEnded(st) {
  if (net) net.clock.stop();
  showClock('');
  caption.hidden = true;
  closePopover();
  for (const dl of [confirmDialog, logDialog, pauseDialog]) if (dl.open) dl.close();
  if (phase === 'plot' || phase === 'waiting' || phase === 'playback') phase = 'over';
  updateUI();
  $('over-title').textContent = st === 'left' ? 'They left' : st === 'desync' ? 'Out of step' : 'Can\'t go on';
  $('over-title').style.color = '';
  $('over-sub').textContent = STATUS_TEXT[st];
  $('over-stats').innerHTML = '';
  setOverButtons();
  if (!overDialog.open) overDialog.showModal();
}

/** While a guest waits for the host, the caption says so. */
function lobbyFrame() {
  const s = online.session;
  if (net || !s || s.role !== 'guest' || s.status !== 'lobby') return;
  caption.hidden = false;
  caption.textContent = s.noHost() ? 'No one is hosting that code yet. Still waiting…' : 'Joining…';
}

// ---------------------------------------------------------------------------
// Start

newGame(false);
if (!online.fromQuery()) startDialog.showModal();
if (debug) createNetPanel(() => online.session?.stats() ?? null);
requestAnimationFrame(frame);

if (debug) {
  /** For automated tests: the state of play, and where cells are on screen. */
  /** @type {any} */ (window).starTroopersDebug = () => ({
    phase, turn: game.turn, stage: game.stage, winner: game.winner, selected, aiming, pop: pop?.kind ?? null,
    shot: phase === 'plot' && selected >= 0 ? plot.shotOf(drafts, selected) : null,
    units: units.map((u) => ({ id: u.id, cell: u.cell, air: u.air, mates: plot.swarmMates(game, u.id), done: drafts.has(u.id), draftAir: drafts.has(u.id) ? plot.endHeight(u, draftOf(u)) : u.air })),
    enemies: living(game, them).map((t) => ({ id: t.id, cell: t.cell, visible: selVisible.has(t.id) })),
    reach: selReach ? [...selReach].map((c, i) => (c >= 0 ? i : -1)).filter((i) => i >= 0) : [],
    reachAlt: selReachAlt ? [...selReachAlt].map((c, i) => (c >= 0 ? i : -1)).filter((i) => i >= 0) : [],
    size: renderer.size, stats, me, hash: stateHash(game), seed: game.params.seed, W: game.grid.W, H: game.grid.H,
    net: online.session ? {
      role: online.session.role, status: online.session.status, gameNo: online.session.gameNo,
      stage: net?.stage ?? 0, clock: net ? net.clock.left(performance.now()) : null, clockMs: net?.clock.ms ?? 0,
      theirsIn: net ? net.sync.committed(net.stage, them) : false,
    } : null,
    over: overDialog.open ? { title: $('over-title').textContent, button: $('over-new').textContent } : null,
    // fog of war: enemies drawn on the board now (ghost: where last seen), and those really in sight
    fog: fogged(),
    drawn: piecesNow(performance.now()).filter((p) => p.side === them).map((p) => ({ id: p.id, cell: p.cell, ghost: !!p.ghost })),
    seen: [...seenIn(game, me, snapshot(game))].flatMap((v, id) => (v && game.troopers[id].side === them ? [id] : [])),
  });
  /** @type {any} */ (window).starTroopersCell = (/** @type {number} */ c) => renderer.toScreen(c);
  /** For browser tests: this device's turn clock, in ms (enforced here only, as every clock is). */
  /** @type {any} */ (window).starTroopersDebugClock = (/** @type {number} */ ms) => { if (net) net.clock = createClock(ms); };
}
