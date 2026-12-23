// Wires the simulation, the CPU (or the network), plotting, playback and
// the renderer together.
// The game only changes through resolveTurn; everything here is presentation.

import { createGame, checkOrder, inCommand, living, held, los, blastCells, stateHash, DRAW, FACTIONS, idle } from './sim.js';
import { createAI } from './ai.js';
import { startSave, withStage, restore, readSave, writeSave, clearSave, markOnline, takeOnline } from './save.js';
import { snapshot, playStage, film } from './replay.js';
import { trooperName } from './names.js';
import { createRenderer, COLORS, BASE_SIZE, HIT_MS, DROP_MS } from './render.js';
import * as plot from './plot.js';
import { iconHTML } from './icons.js';
import { stateAfter, bodiesAfter, beatTimes, DURATION, beatItems, clusterItems, beatPlan, GLIDE_MS } from './playback.js';
import { sanitize, paramsFor, flagsFrom, DEFAULT_SETTINGS } from './settings.js';
import { PROTOCOL, checkDeal, packOrders, unpackOrders } from './net.js';
import { poolSeed } from './pool.js';
import { createOnline, STATUS_TEXT, ended } from '../../multiplayer/session.js';
import { createSimultaneous, createClock, clockMs, STALL_GRACE_MS } from '../../multiplayer/turns.js';
import { createNetPanel } from '../../multiplayer/netpanel.js';
import { wireHome, escapeOpensMenu } from '../../shared/home.js';
import { createReplayBar } from '../../shared/replay-bar.js';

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
const flags = flagsFrom(query);
/** ?perf: frame timings, loaded only when asked for (shared/perf-panel.js); null until then and without the flag. */
/** @type {{ begin: (now: number) => void, end: (mode: string) => void } | null} */
let perf = null;
if (query.has('perf')) import('../../shared/perf-panel.js').then((m) => { perf = m.createPerf(query); });
const debug = query.has('debug');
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
/** The game against the CPU in progress, as it is saved (save.js); null online or when none is under way. @type {import('./save.js').Save|null} */
let save = null;
/** The game so far, for its replay: against the CPU or online. @type {import('./replay.js').Recording} */
let recording = { params: {}, stages: [] };
/** waiting: online, your orders are in and the other side's aren't. @type {'menu'|'drop'|'plot'|'waiting'|'playback'|'over'} */ let phase = 'menu';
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
 * @type {null | { before: ReturnType<typeof snapshot>, beats: Beat[], ev: import('./sim.js').TurnEvents, cpuOrders: (Order|null)[], k: number, t0: number, started: boolean, replaying: boolean, bodies0: import('./playback.js').Body[],
 *   plans: Plan[], cur: Plan | null, waiting: boolean, follow: boolean, view0: { ox: number, oy: number } }}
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


// ---------------------------------------------------------------------------
// Game setup

/** A new game's seed: a curated pool map's, or any number for the mirrored maps (`?mirrored=1`). */
const freshSeed = () => (flags.mirrored ? (Math.random() * 2 ** 31) >>> 0 : poolSeed());
/** A new game's dice seed, which also seeds the CPU, so one map plays differently each time. */
const freshDice = () => (Math.random() * 2 ** 32) >>> 0;

/**
 * @param {boolean} [start] go straight to plotting (else the board sits behind a menu)
 * @param {import('./net.js').Deal} [deal] online: the host's map seed, dice seed, settings and mirrored flag
 */
function newGame(start = true, deal) {
  stopReplay();
  const seed = deal ? deal.seed : query.has('seed') ? Number(query.get('seed')) >>> 0 : freshSeed();
  const dice = deal ? deal.dice : query.has('dice') ? Number(query.get('dice')) >>> 0 : freshDice();
  const mirrored = deal ? deal.mirrored : flags.mirrored;
  const params = { ...paramsFor(deal ? deal.settings : settings, seed), mirror: mirrored ? 1 : 0, dice };
  game = createGame(params);
  recording = { params, stages: [] };
  me = net ? net.session.seat : 0;
  them = 1 - me;
  const cpuSeed = (dice ^ 0x5bd1e995) >>> 0, level = settings.cpu === 'hard' ? 'hard' : 'easy';
  cpu = createAI(them, cpuSeed, { level });
  bodies = [];
  stats = { plots: 0, ms: 0, taps: 0 };
  enterGame(start, start);
  // A game against the CPU is saved from its first stage on, so a reload can pick it up. The menu board behind
  // the start dialog (start false) is not a game, and leaves any saved one alone.
  save = start && !net && !deal ? startSave(params, { side: them, seed: cpuSeed, level }) : null;
  if (save) writeSave(localStorage, save);
}

/**
 * Put the renderer and the interface on `game`: a new one, or one restored from a save.
 * @param {boolean} start @param {boolean} [fresh] a new game: the troopers drop in first (not with reduced motion)
 */
function enterGame(start, fresh = false) {
  renderer.setGame(game, me === 1);
  layout();
  renderer.home(BASE_SIZE, living(game, me).map((t) => t.cell));
  last = new Map();
  show = null;
  falling.clear();
  renderer.effects.clear();
  caption.hidden = true;
  hideOver();
  drop = null;
  if (start && fresh && !reduceMotion.matches && !dropOff) beginDrop();
  else if (start) beginPlot(); else { phase = 'menu'; units = plot.unitsFor(game, me); drafts = new Map(); updateUI(); }
}

// ---------------------------------------------------------------------------
// The opening drop: the whole board in view, both sides drop in from orbit,
// back rows first, then the view zooms in to the player's squad. Presentation
// only; a tap skips it.

/** A pause on the empty board, the gap between troopers (spread over DROP_SPREAD at most), a hold once all are down, and the zoom. */
const DROP_LEAD = 450, DROP_GAP = 70, DROP_SPREAD = 900, DROP_HOLD = 350, DROP_ZOOM = 750;
/** `?drop=off` leaves it out, for tests that want to start plotting at once. */
const dropOff = query.get('drop') === 'off';
/** @type {null | { t0: number, at: Map<number, number>, zoomAt: number, end: number, from: { k: number, ox: number, oy: number }, to: { k: number, ox: number, oy: number } }} */
let drop = null;

function beginDrop() {
  phase = 'drop';
  units = plot.unitsFor(game, me);
  drafts = new Map();
  select(-1);
  const { from, to } = dropViews(), centres = renderer.centres;
  // Back rows first: farthest from the middle of the board, both sides together.
  const midY = centres.reduce((s, c) => s + c[1], 0) / centres.length;
  const order = living(game).sort((a, z) => Math.abs(centres[z.cell][1] - midY) - Math.abs(centres[a.cell][1] - midY) || a.id - z.id);
  const gap = Math.min(DROP_GAP, DROP_SPREAD / Math.max(1, order.length - 1));
  const t0 = performance.now() + DROP_LEAD, at = new Map(order.map((t, i) => [t.id, Math.round(i * gap)]));
  for (const t of order) if (!t.air) renderer.effects.dust(t.cell, t0 + /** @type {number} */ (at.get(t.id)) + DROP_MS);
  const landed = t0 + Math.round((order.length - 1) * gap) + DROP_MS;
  drop = { t0, at, zoomAt: landed + DROP_HOLD, end: landed + DROP_HOLD + DROP_ZOOM, from, to };
  updateUI();
}

/** Where the drop starts (the whole board) and ends (the opening view on the player's squad), for the screen as it is now. */
function dropViews() {
  renderer.home(BASE_SIZE, living(game, me).map((t) => t.cell));
  const to = renderer.camera();
  return { from: renderer.overview(), to };
}

/** The window changed size during the drop: aim for the views at the new size. */
function relayoutDrop() {
  if (!drop) return;
  const cam = renderer.camera(), v = dropViews();
  drop.from = v.from; drop.to = v.to;
  if (performance.now() >= drop.zoomAt) renderer.setCamera(cam); // stepDrop puts it on the new path next frame
}

/** Move the drop along at the start of a frame: the zoom, then plotting. */
function stepDrop(/** @type {number} */ now) {
  if (!drop) return;
  if (now >= drop.end) { finishDrop(); return; }
  if (now >= drop.zoomAt) renderer.setCamera(renderer.cameraBetween(drop.from, drop.to, (now - drop.zoomAt) / DROP_ZOOM));
}

function finishDrop() {
  if (!drop) return;
  renderer.setCamera(drop.to);
  renderer.effects.clear();
  drop = null;
  beginPlot();
}

function beginPlot() {
  phase = 'plot';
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
  const sight = new Uint8Array(game.grid.N);
  for (let c = 0; c < game.grid.N; c++) sight[c] = los(game, u.cell, c, u.air, false) ? 1 : 0;
  selSight = sight;
  selVisible = new Set(plot.visibleEnemies(game, u));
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
  const room = plot.budget(game, u) - d.fire - (d.launch ?? 0);
  const air = plot.endHeight(u, d);
  selReach = plot.reachable(game, u, room, air);
  selReachAlt = plot.reachable(game, u, room, !air);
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
  const bottom = replay ? window.innerHeight - $('replay').getBoundingClientRect().top + 4 : $('bar').getBoundingClientRect().height;
  renderer.layout({ top, bottom });
}
window.addEventListener('resize', () => {
  layout(); relayoutDrop(); placePopover();
  if (replay) { renderer.overview(); replayBar.redraw(); }
});

/** Pointers being tracked. */
const pointers = new Map(); // id -> {x, y}
/** @type {null | { kind: 'pan'|'pinch', x0: number, y0: number, moved: boolean, dist: number, slop: number }} */
let press = null;
/** How far a press can wander before it pans: a thumb tap often moves 10 px or more. */
const SLOP = { mouse: 8, touch: 14 };

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (phase === 'drop') { finishDrop(); return; }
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
  if (phase === 'drop') return;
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
  const seen = living(game, them).filter((f) => los(game, f.cell, cell, f.air, air)).length;
  const how = u.air ? (air ? 'fly' : 'fly + land') : (air ? 'take off' : '');
  return `${how ? `${how} · ` : ''}${plot.moveOf(game, u, d)} pts · ${seen ? `seen by ${seen}` : 'unseen'}`;
}

function dropUnit(/** @type {number} */ id, /** @type {number} */ cell) {
  const u = unitById(id);
  if (!u || cell < 0) return;
  const air = heightFor(u, cell);
  if (air === null) { toast('Out of reach'); return; }
  let d = draftOf(u);
  const takeoff = air !== plot.endHeight(u, d);
  if (takeoff) {
    const up = plot.setHeight(game, u, { ...d, path: [] }, air);
    if (!up) { toast('Not enough TP'); return; }
    d = up;
  }
  if (!setDraft(u, plot.setDestination(game, u, d, cell))) toast('Not enough TP');
  else if (takeoff) toast('Taking off to get there');
}

function tap(/** @type {number} */ cell) {
  if (replay) { toggleReplay(); return; }
  if (phase === 'playback') { skipPlayback(); return; }
  if (phase === 'drop') { finishDrop(); return; }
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
    if (setDraft(u, plot.bombAt(game, u, draftOf(u), cell))) openPopover({ kind: 'bomb' });
    else toast('Not enough TP for a bomb');
    return;
  }
  if (cell < 0) { select(-1); updateUI(); return; } // off the board: let go of the selection
  const mine = unitAt(cell);
  // Plotting a swarm shot: tapping a swarm mate adds it or takes it out.
  if (mine && u && pop?.kind === 'fire' && pop.pool) {
    const lead = shotLead(u);
    if (mine.id !== lead && plot.swarmMates(game, lead).includes(mine.id)) {
      setDrafts(plot.toggleMate(game, drafts, lead, mine.id));
      return;
    }
  }
  if (mine) {
    if (mine.id === selected) { if (pop?.kind === 'unit') closePopover(); else openPopover({ kind: 'unit' }); }
    else { select(mine.id); updateUI(); }
    return;
  }
  const foe = living(game, them).find((t) => t.cell === cell);
  if (foe && u) {
    if (!selVisible.has(foe.id)) { closePopover(); toast('No Line of Sight'); return; }
    const d = draftOf(u);
    // Already in a swarm shot at it: that shot's popover.
    if (plot.shotOf(drafts, u.id)?.target === foe.id) { openPopover({ kind: 'fire', target: foe.id, pool: true }); return; }
    // a new shot starts all-in: everything not in the move or a bomb (dodge and watch give way)
    const points = d.target === foe.id && d.fire > 0 ? d.fire : plot.pointsCap(game, u, { ...d, target: foe.id }, 'fire');
    if (setDrafts(plot.fireAt(game, drafts, u.id, foe.id, Math.max(1, points)))) openPopover({ kind: 'fire', target: foe.id });
    return;
  }
  // A popover is open: a tap on the board outside it only dismisses it, never orders a move.
  if (pop) { closePopover(); return; }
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

/**
 * An icon button. `label` is its accessible name (and tooltip); `count`, if
 * any, is shown in its corner.
 * @param {Record<string, string>} data @param {string} icon @param {string} label
 * @param {{ on?: boolean, off?: boolean, count?: number }} [opts]
 */
function iconButton(data, icon, label, { on = false, off = false, count = 0 } = {}) {
  const attrs = Object.entries(data).map(([k, v]) => ` data-${k}="${v}"`).join('');
  return `<button class="ibtn${on ? ' on' : ''}"${attrs} aria-label="${label}" title="${label}"${on ? ' aria-pressed="true"' : ''}${off ? ' disabled' : ''}>${iconHTML(icon)}${count ? `<span class="count">${count}</span>` : ''}</button>`;
}

/**
 * A draggable slider from `min` to `max` points with a tick at each one.
 * @param {'fire'|'launch'} key @param {string} icon @param {string} label
 * @param {number} min @param {number} max @param {number} value
 */
function slider(key, icon, label, min, max, value) {
  const ticks = '<i></i>'.repeat(Math.max(1, max - min + 1));
  return `<div class="slide ${key}">${iconHTML(icon)}
    <div class="track"><div class="ticks">${ticks}</div>
      <input type="range" data-slide="${key}" min="${min}" max="${Math.max(min, max)}" step="1" value="${value}" aria-label="${label}"${max <= min ? ' disabled' : ''}></div>
    <span class="val" data-live="val">${value}</span></div>`;
}

/** A shot's numbers: the points it would knock off the target, and the dodge that would make it miss. */
function shotStats(/** @type {{ shock: number, cancel: number }} */ pv) {
  return `<span class="stats" data-live="stats"><span><span class="tp-pill shock"></span>−${fmt(pv.shock)}</span><span>${iconHTML('jam')}${pv.cancel}</span></span>`;
}

/**
 * The lead trooper's whole pool as pills: allocated this stage (player colour),
 * unspent (lighter), spent earlier this turn (light grey), lost to hits (dark grey).
 * @param {Unit} u @param {Order} d @param {number} free
 */
function tpPills(u, d, free) {
  const t = game.troopers[u.id];
  const shock = Math.min(t.shock, t.pool);
  const spent = Math.min(t.spent, t.pool - shock);
  const allocated = Math.min(plot.used(game, u, d), t.pool - shock - spent);
  const unspent = t.pool - shock - spent - allocated;
  const kinds = [[allocated, 'alloc'], [unspent, 'free'], [spent, 'spent'], [shock, 'shock']];
  const pills = kinds.flatMap(([n, k]) => Array(n).fill(`<span class="tp-pill ${k}"></span>`)).join('');
  return `<span class="tp-pills" data-live="pills" role="img" aria-label="${free} of ${plot.budget(game, u)} TP free">${pills}</span>`;
}

/**
 * True while a slider is being moved: renderPopover then only refreshes the
 * numbers (the [data-live] parts), since replacing the slider mid-drag would
 * drop the thumb.
 */
let sliding = false;

function renderPopover() {
  const u = unitById(selected);
  if (!pop || !u || phase !== 'plot') { closePopover(); return; }
  const d = draftOf(u);
  const free = plot.free(game, u, d);
  let html = '';
  if (pop.kind === 'unit') {
    // Only the change of height it can make shows: land when flying, take off on the ground.
    const air = plot.endHeight(u, d), changed = air !== u.air;
    const canChange = changed || !!plot.setHeight(game, u, d, !u.air);
    // what the move, shot, bomb and the other stance leave over: with nothing, Dodge and Watch have nothing to do
    const rest = (/** @type {'dodge'|'overwatch'} */ k) => plot.free(game, u, { ...d, [k]: 0 });
    const bombing = (d.launch ?? 0) > 0;
    const holding = drafts.has(u.id) && plot.empty(u, d) && d.target < 0;
    html = `<h3>${unitName(u)} ${tpPills(u, d, free)}</h3>
      <div class="acts">
        ${iconButton({ height: changed ? (u.air ? '1' : '0') : (u.air ? '0' : '1') }, u.air ? 'land' : 'takeoff', u.air ? 'Land' : 'Take off', { on: changed, off: !canChange })}
        <span class="gap"></span>
        ${iconButton({ stance: 'dodge' }, 'jam', 'Jam', { on: d.dodge > 0, off: plot.inShot(d) || (!d.dodge && rest('dodge') <= 0), count: d.dodge })}
        ${iconButton({ stance: 'overwatch' }, 'watch', 'Overwatch', { on: d.overwatch > 0, off: !d.overwatch && rest('overwatch') <= 0, count: d.overwatch })}
        ${iconButton({ act: 'bomb' }, 'bomb', bombing ? 'Re-aim bomb' : 'Bomb…', { on: bombing, off: !bombing && !plot.bombAt(game, u, d, u.cell), count: d.launch ?? 0 })}
        ${iconButton({ act: 'hold' }, 'hold', 'Hold', { on: holding })}
        ${iconButton({ act: 'nomove' }, 'clear', 'Cancel orders', { off: !d.path.length && d.target < 0 && !plot.inShot(d) })}
      </div>`;
  } else if (pop.kind === 'fire') {
    const target = pop.target;
    const shot = plot.shotOf(drafts, u.id);
    // Swarm mates that could join a shot at this target: in sight of it.
    const foe = game.troopers[target];
    const able = plot.swarmMates(game, shotLead(u)).filter((id) => { const m = game.troopers[id]; return los(game, m.cell, foe.cell, m.air, foe.air); });
    const swarmBtn = (/** @type {number} */ n, /** @type {boolean} */ off) => (able.length || shot
      ? iconButton({ act: 'pool' }, 'swarm', 'Swarm shot…', { on: !!pop?.pool, off, count: n }) : '');
    const end = `<span class="gap"></span>${iconButton({ act: 'nofire' }, 'cancel', 'Cancel shot')}${iconButton({ act: 'done' }, 'done', 'Done')}`;
    if (pop.pool && shot) {
      html = `<h3>${nameOf(target)}</h3>
        ${slider('fire', 'fire', 'Each', 1, plot.shotCap(game, drafts, shot.lead), shot.points)}
        <div class="acts">${swarmBtn(shot.ids.length, false)}${shotStats(plot.shotPreview(game, shot.ids, target, shot.points))}${end}</div>`;
    } else {
      html = `<h3>${nameOf(target)}</h3>
        ${slider('fire', 'fire', 'Fire', 0, plot.pointsCap(game, u, d, 'fire'), d.fire)}
        <div class="acts">${swarmBtn(0, d.fire <= 0)}${shotStats(plot.shotPreview(game, [u.id], target, d.fire))}${end}</div>`;
    }
  } else if (pop.kind === 'bomb') {
    const at = d.launchAt ?? -1;
    if (at < 0 || !(d.launch ?? 0)) { openPopover({ kind: 'unit' }); return; }
    const bp = plot.bombPreview(game, u, at, d.launch ?? 0, drafts);
    html = `${slider('launch', 'bomb', 'Points', game.params.minLaunch, plot.pointsCap(game, u, d, 'launch'), d.launch ?? 0)}
      <div class="acts">${iconButton({ act: 'bomb' }, 'aim', 'Re-aim')}<span class="stats" data-live="stats"><span>${Math.round(bp.land * 100)}%</span></span>
        <span class="gap"></span>${iconButton({ act: 'nobomb' }, 'cancel', 'Cancel bomb')}${iconButton({ act: 'done' }, 'done', 'Done')}</div>`;
  }
  popEl.style.setProperty('--you', COLORS.sides[me]);
  if (sliding) {
    // Mid-drag: refresh the numbers in place and leave the slider alone.
    const next = document.createElement('div');
    next.innerHTML = html;
    for (const el of popEl.querySelectorAll('[data-live]')) {
      const fresh = next.querySelector(`[data-live="${/** @type {HTMLElement} */ (el).dataset.live}"]`);
      if (fresh) el.innerHTML = fresh.innerHTML;
    }
    return;
  }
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
  const cell = pop.kind === 'fire' ? game.troopers[pop.target].cell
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
    const nd = plot.setHeight(game, u, d, b.dataset.height === '1');
    if (!setDraft(u, nd)) toast('Not enough TP');
  } else if (b.dataset.stance) {
    setDraft(u, plot.stance(game, u, d, /** @type {'dodge'|'overwatch'} */ (b.dataset.stance)));
  } else {
    const act = b.dataset.act;
    if (act === 'bomb') {
      // From the trooper's popover with a bomb plotted: its popover. Otherwise aim one.
      if (pop?.kind === 'unit' && (d.launch ?? 0) > 0) { openPopover({ kind: 'bomb' }); updateUI(); return; }
      aiming = true; hoverCell = -1; closePopover(); toast('Tap a cell to target the bomb'); updateUI(); return;
    }
    if (act === 'nomove') {
      // the move and the shot (out of a swarm shot as Cancel shot would), leaving height, jam, overwatch and bombs
      if (d.target >= 0 || plot.inShot(d)) setDrafts(plot.cancelShot(game, drafts, u.id));
      if (draftOf(u).path.length) cancelMove(u);
    }
    if (act === 'hold') {
      // Hold: orders to do nothing at all this stage; tapped again, no orders.
      if (drafts.has(u.id) && plot.empty(u, d) && d.target < 0) drafts.delete(u.id);
      else {
        if (d.target >= 0 || plot.inShot(d)) setDrafts(plot.cancelShot(game, drafts, u.id));
        drafts.set(u.id, idle());
      }
      refreshReach();
      updateUI();
    }
    if (act === 'pool' && pop?.kind === 'fire') pop = { ...pop, pool: !pop.pool };
    if (act === 'nofire') {
      if (plot.shotOf(drafts, u.id)) setDrafts(plot.cancelShot(game, drafts, u.id));
      else setDraft(u, { ...d, target: -1, fire: 0 });
      if (pop?.kind === 'fire') pop = { kind: 'fire', target: pop.target };
    }
    if (act === 'nobomb') { setDraft(u, { ...d, launch: 0, launchAt: -1 }); pop = { kind: 'unit' }; }
    if (act === 'done') { closePopover(); return; }
  }
  renderPopover();
});

// The sliders: points for a shot (each shooter's, in a swarm shot) or a bomb.
// While one moves, only the numbers are redrawn; on letting go, the whole popover.
popEl.addEventListener('input', (e) => {
  const el = /** @type {HTMLInputElement} */ (e.target);
  const u = unitById(selected);
  if (!el.dataset.slide || !u) return;
  const key = /** @type {'fire'|'launch'} */ (el.dataset.slide), value = Number(el.value);
  const d = draftOf(u);
  sliding = true;
  try {
    if (key === 'fire' && plot.inShot(d)) {
      const shot = plot.shotOf(drafts, u.id);
      if (shot) setDrafts(plot.adjustShot(game, drafts, shot.lead, value - shot.points));
    } else setDraft(u, plot.setPoints(game, u, d, key, value));
  } finally { sliding = false; }
});
popEl.addEventListener('change', (e) => {
  if (/** @type {HTMLElement} */ (e.target).dataset.slide) { plotTaps++; renderPopover(); }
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
  $('btn-commit').textContent = phase === 'plot' && unordered().length ? 'Next' : 'Commit';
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
  // Stage 2 gets what's left of the pool, up to the stage cap. A trooper
  // that isn't hit recovers first (recoverWhenHit is off in the browser game).
  const spend = plot.used(game, u, d);
  const next = Math.max(0, Math.min(t.pool - Math.max(0, t.shock - t.recovery) - t.spent - spend, game.params.stageCap));
  const after = game.params.stages === 2 && game.stage === 1
    ? `stage 2: ${next}`
    : ''; // in the second stage, whatever is left jams on its own (leftoverDodge), so there is nothing to say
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

/** Troopers still waiting for orders: those without a draft that have points to spend. */
function unordered() {
  return units.filter((u) => !drafts.has(u.id) && plot.budget(game, u) > 0);
}

// Next: the next trooper without orders after the selected one, until every
// one has some; then Commit. A trooper with no points to spend stands idle.
$('btn-commit').addEventListener('click', () => {
  if (phase !== 'plot') return;
  plotTaps++;
  const waiting = unordered();
  if (!waiting.length) { commit(); return; }
  const from = units.findIndex((u) => u.id === selected);
  const next = waiting.find((u) => units.indexOf(u) > from) ?? waiting[0];
  select(next.id);
  renderer.reveal(next.cell);
  updateUI();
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
  if (net.sync.desyncAt >= 0) { net.session.desync(); return; } // their hash was already in, and differs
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
  const { before, beats, ev } = playStage(game, orders);
  recording.stages.push(orders);
  if (save && !net) {
    // Against the CPU: keep the game as far as it has got, or forget it once it is over.
    if (game.winner >= 0) { save = null; clearSave(localStorage); } else { save = withStage(save, orders, stats, game); writeSave(localStorage, save); }
  }
  show = { before, beats, ev, cpuOrders: theirs, k: 0, t0: 0, started: false, replaying: false, bodies0: bodies,
    plans: [], cur: null, waiting: false, follow: true, view0: renderer.view() };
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
  if (replay) { showStage(replay.at + 1); return; }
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
  if (game.winner >= 0) { phase = 'over'; updateUI(); showOver(); return; }
  beginPlot();
}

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
    const items = beatItems(s.before, s.beats, k), groups = clusterItems(items, renderer.fits), views = [];
    const moves = groups.map((g) => {
      const to = renderer.viewFor(g.flatMap((i) => items[i].cells), v), move = Math.hypot(to.ox - v.ox, to.oy - v.oy) > 2;
      views.push(to);
      v = to;
      return move;
    });
    return { ...beatPlan(b, items, groups, moves), views };
  });
}

/** Beat k as it plays with the view left alone: every item in one group, no glides. */
function plainPlan(/** @type {number} */ k) {
  const s = /** @type {NonNullable<typeof show>} */ (show), items = beatItems(s.before, s.beats, k);
  return { ...beatPlan(s.beats[k], items, items.length ? [items.map((_, i) => i)] : [], []), views: [] };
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
  // whoever this beat downs falls from the moment they're hit (after their own shots)
  falling.clear();
  for (const [id, ms] of times.falls) falling.set(id, now + ms);
  if (b.kind === 'fire') {
    caption.textContent = b.wave === 'command' ? 'Fire: troopers under command' : b.wave === 'rest' ? 'Fire: everyone else' : 'Fire';
    b.shots.forEach(shotFx);
  } else if (b.kind === 'launch') {
    caption.textContent = `Bombs away (${b.launches.length})`;
    for (const l of b.launches) fx.arc(s.before.cell[l.from], l.aimed, now);
  } else if (b.kind === 'takeoff') {
    caption.textContent = 'Taking off';
  } else if (b.kind === 'settle') {
    const down = b.heights.filter((h) => !h.air).length, up = b.heights.length - down;
    caption.textContent = down && up ? 'Landing and taking off' : down ? 'Landing' : 'Taking off';
  } else if (b.kind === 'step') {
    caption.textContent = `Moving · step ${b.index + 1}`;
    b.shots.forEach(shotFx);
    for (const id of b.pinned) { // just after the overwatch that hurt it lands
      const first = b.shots.findIndex((x) => x.to === id && x.shock > 0);
      fx.text(at.cell[id], 'pinned', COLORS.watch, now + times.shots[first].hit + 155);
    }
    for (const bl of b.blocked) fx.text(at.cell[bl.id], 'blocked', COLORS.neutral, now, 1);
  } else if (b.kind === 'blast') {
    caption.textContent = 'Bombs go off';
    b.launches.forEach((l, j) => {
      const t = now + plan.launch[j];
      if (l.landed < 0) fx.text(l.aimed, 'off the map', COLORS.bomb, t);
      else if (l.landed !== l.aimed) fx.arrow(l.aimed, l.landed, t);
      if (l.landed >= 0) fx.blast(blastCells(game, l.landed).map((x) => x.cell), l.landed, t + 200);
    });
    b.shots.forEach(shotFx);
  } else if (b.kind === 'end') {
    caption.textContent = b.captures.length > 1 ? 'Bases change hands' : b.captures.length ? 'A base changes hands' : 'Recovery';
    for (const r of b.recovered) fx.text(at.cell[r.id], `+${r.amount}`, '#7dffb0', now);
    // each beacon takes its new colour, with a flare, as its capture plays (ownersNow)
    b.captures.forEach((c, j) => {
      fx.capture(c.cell, c.to, now + plan.capture[j]);
      fx.text(c.cell, c.to === me ? 'yours' : 'theirs', COLORS.sides[c.to], now + plan.capture[j], 1);
    });
  }
}

/** How far a trooper is through the opening drop (0–1), or undefined once it's down. */
function dropOf(/** @type {number} */ id, /** @type {number} */ now) {
  if (!drop || phase !== 'drop') return undefined;
  const u = (now - drop.t0 - (drop.at.get(id) ?? 0)) / DROP_MS;
  return u >= 1 ? undefined : Math.max(0, u);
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
  for (const t of game.troopers) {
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
      drop: dropOf(t.id, now),
    });
  }
  return pieces;
}

function scene(/** @type {number} */ now) {
  const plotting = phase === 'plot';
  const u = unitById(selected);
  const owners = ownersNow(now);
  /** @type {import('./render.js').Scene['plans']} */
  const plans = plotting ? units.filter((x) => drafts.has(x.id)).map((x) => ({ from: x.cell, d: draftOf(x), side: me, selected: x.id === selected, air: x.air })) : replayOrders();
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
    bodies: show && phase === 'playback' ? bodiesAfter(show.bodies0, show.before, show.beats, show.k - 1) : bodies,
    still: phase === 'playback' || reduceMotion.matches,
  };
}

let hoverCell = -1;
canvas.addEventListener('pointermove', (e) => { if (aiming) hoverCell = renderer.cellAtPoint(e.clientX, e.clientY); });

function frame(/** @type {number} */ now) {
  const real = now;
  if (game) {
    if (replay) now = stepReplay(real); // playback runs on the replay's own clock
    if (phase === 'playback' && show && !(replay && now < replay.startAt)) {
      if (!show.started) { show.started = true; caption.hidden = false; beginBeat(now); }
      for (;;) {
        if (show.waiting) {
          if (now < show.t0) break;
          show.waiting = false;
          if (show.k < show.beats.length) startBeat(show.beats[show.k], show.t0);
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
    if (phase === 'drop') stepDrop(now);
    if (net) netFrame(real); else lobbyFrame();
    perf?.begin(real);
    renderer.draw(scene(now), now);
    perf?.end(phase);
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
  let html = `<h4>Turn ${ev.turn}, stage ${ev.stage}</h4>`;
  for (const b of beats) {
    if (b.kind === 'fire') { html += `<h4>Fire${b.wave === 'command' ? ' (under command)' : b.wave === 'rest' ? ' (everyone else)' : ''}</h4>`; html += b.shots.map(shotLine).join(''); }
    if (b.kind === 'launch') { html += '<h4>Launches</h4>'; html += b.launches.map((l) => `<p>${who(l.from)} bombs ${cellName(l.aimed)}</p>`).join(''); }
    if (b.kind === 'takeoff') html += `<h4>Taking off</h4><p>${b.ids.map(who).join(', ')}</p>`;
    if (b.kind === 'settle') html += `<h4>Heights</h4>${b.heights.map((h) => `<p>${who(h.id)} ${h.air ? 'takes off' : 'lands'}</p>`).join('')}`;
    if (b.kind === 'step' && (b.shots.length || b.blocked.length)) {
      html += `<h4>Step ${b.index + 1}</h4>${b.shots.map(shotLine).join('')}`;
      html += b.blocked.map((x) => `<p>${who(x.id)} is blocked</p>`).join('');
      html += b.pinned.map((id) => `<p>${who(id)} is pinned</p>`).join('');
    }
    if (b.kind === 'blast') {
      html += '<h4>Bombs</h4>';
      for (const l of b.launches) {
        const where = l.landed < 0 ? 'off the map' : l.landed === l.aimed ? 'on target' : `${cellName(l.landed)}, off target`;
        html += `<p>${who(l.from)}'s bomb (scatter ${l.sd}${l.die ? `, die ${l.die}` : ''}) lands ${where}</p>`;
      }
      html += b.shots.map(shotLine).join('');
    }
    if (b.kind === 'end') {
      html += b.recovered.length ? `<h4>Recovery</h4>${b.recovered.map((r) => `<p>${who(r.id)} +${r.amount} TP</p>`).join('')}` : '';
      html += b.captures.map((c) => `<p>${c.to === me ? 'You take' : net ? 'They take' : 'The CPU takes'} the base at ${cellName(c.cell)}</p>`).join('');
    }
  }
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
    if (o.dodge) parts.push(`jam ${o.dodge}`);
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
  if (net) takeOnline(localStorage); // over: nothing left to lose by a reload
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
/** The end screen's main button: New game, or online Rematch (Waiting… once asked, Accept when the other player asked) or Menu (session over). */
function setOverButtons() {
  const s = online.session;
  const live = !!s && !ended(s.status);
  const b = /** @type {HTMLButtonElement} */ ($('over-new'));
  b.textContent = !s ? 'New game' : !live ? 'Menu' : s.rematch === 'asked' ? 'Waiting…' : s.rematch === 'asking' ? 'Accept' : 'Rematch';
  b.disabled = live && s.rematch === 'asked';
  $('over-decline').hidden = !(live && s.rematch === 'asking');
  $('over-log').hidden = !show;
  $('over-replay').hidden = game.winner < 0 || !recording.stages.length;
}
$('over-new').addEventListener('click', () => {
  const s = online.session;
  if (!s) newGame();
  else if (ended(s.status)) online.leave();
  else { s.askRematch(); setOverButtons(); } // asks, or accepts when the other player asked; the host deals
});
$('over-decline').addEventListener('click', () => { online.session?.declineRematch(); setOverButtons(); });
$('over-log').addEventListener('click', () => { hideOver(); renderLog(); logDialog.returnValue = ''; logDialog.showModal(); });
$('over-board').addEventListener('click', () => hideOver());
$('over-replay').addEventListener('click', openReplay);

// ---------------------------------------------------------------------------
// Replay: the finished game again, from the end screen and back to it. Every
// stage is worked out when it opens (replay.js), so going to one is only
// putting it in `show`; `game` stays the finished one throughout.

/** How much faster than the game a replay runs. */
const REPLAY_SPEED = 2;
/** How long both sides' orders show before each stage plays, in ms. */
const ORDERS_MS = 1000;
/**
 * The replay being watched (phase 'playback' meanwhile). at: the stage
 * showing, or reel.length for the end of the game. clock: the time playback
 * and its effects go by, in ms; it stops when the replay does. startAt: when,
 * on that clock, the stage starts to play (its orders show until then). goal:
 * a stage to go to next frame, or -1. held: a finger is on the timeline.
 * kept: the end screen's own last stage, fallen and view, put back after.
 * @type {null | { reel: ReturnType<typeof film>['reel'], at: number, clock: number, last: number, startAt: number, goal: number, playing: boolean, held: boolean,
 *   kept: { show: typeof show, bodies: typeof bodies, camera: ReturnType<typeof renderer.camera> } }}
 */
let replay = null;

const replayBar = createReplayBar($('replay'), {
  toggle: toggleReplay,
  seek: (stage) => { if (replay && stage !== (replay.goal >= 0 ? replay.goal : replay.at)) replay.goal = stage; },
  hold: (held) => { if (replay) replay.held = held; },
  close: closeReplay,
});

function openReplay() {
  if (replay || game.winner < 0) return;
  const { reel } = film(recording);
  const now = performance.now();
  replay = { reel, at: 0, clock: now, last: now, startAt: now, goal: -1, playing: true, held: false, kept: { show, bodies, camera: renderer.camera() } };
  hideOver();
  phase = 'playback';
  document.body.classList.add('replaying');
  replayBar.open({
    length: reel.length,
    // your share of the bases after each stage; one nobody holds counts half
    share: (i) => { const owner = stateAfter(reel[i].before, reel[i].beats, reel[i].beats.length).owner; return owner.reduce((n, o) => n + (o === me ? 1 : o < 0 ? 0.5 : 0), 0) / owner.length; },
    mine: COLORS.sides[me],
    theirs: COLORS.sides[them],
  });
  layout();
  renderer.overview();
  showStage(0);
}

/** Go to the start of a stage, its orders showing, or to the end of the game. @param {number} at */
function showStage(at) {
  if (!replay) return;
  const { reel } = replay, end = at >= reel.length, s = reel[Math.min(at, reel.length - 1)];
  replay.at = Math.min(at, reel.length);
  replay.startAt = end ? Infinity : replay.clock + ORDERS_MS * REPLAY_SPEED;
  if (end) replay.playing = false;
  show = { before: s.before, beats: s.beats, ev: s.ev, cpuOrders: [], k: end ? s.beats.length : 0, t0: replay.startAt, started: false, replaying: false, bodies0: s.bodies0,
    plans: [], cur: null, waiting: false, follow: false, view0: renderer.view() };
  falling.clear();
  renderer.effects.clear();
  caption.hidden = true;
  updateUI();
}

/** Pause or play; at the end, play again from the start. */
function toggleReplay() {
  if (!replay) return;
  if (!replay.playing && replay.goal < 0 && replay.at >= replay.reel.length) replay.goal = 0;
  replay.playing = !replay.playing;
}

/** One frame of the replay's clock. @param {number} real @returns {number} the time on it */
function stepReplay(real) {
  const r = /** @type {NonNullable<typeof replay>} */ (replay);
  const dt = Math.max(0, Math.min(100, real - r.last));
  r.last = real;
  if (r.goal >= 0) { const { goal } = r; r.goal = -1; showStage(goal); }
  else if (r.playing && !r.held) r.clock += dt * REPLAY_SPEED;
  replayBar.update({ tick: r.at, text: $('hud-turn').textContent ?? '', playing: r.playing });
  return r.clock;
}

/** Both sides' orders, while they show before a replayed stage. @returns {import('./render.js').Scene['plans']} */
function replayOrders() {
  if (!replay || !show || show.started || replay.at >= replay.reel.length) return [];
  const { before, orders } = replay.reel[replay.at];
  return orders.flatMap((d, id) => (d && !before.down[id]
    ? [{ from: before.cell[id], d, side: game.troopers[id].side, selected: true /* drawn solid: on the whole board the usual fainter lines get lost */, air: before.air[id], target: before.cell[d.target] }] : []));
}

/** Put away the replay, if one is on, and give the end screen's things back. */
function stopReplay() {
  if (!replay) return;
  const { kept } = replay;
  replay = null;
  show = kept.show;
  bodies = kept.bodies;
  falling.clear();
  renderer.effects.clear();
  caption.hidden = true;
  replayBar.close();
  document.body.classList.remove('replaying');
  layout();
  renderer.setCamera(kept.camera);
  phase = 'over';
}

/** Back to the end screen. */
function closeReplay() {
  if (!replay) return;
  stopReplay();
  updateUI();
  showOver();
}

// ---------------------------------------------------------------------------
// Menus and settings (as in Dot Swarm)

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
/** Show Continue on the start dialog only if there is a saved game. */
const syncContinue = () => { $('start-continue').hidden = !readSave(localStorage); };
$('start-continue').addEventListener('click', () => {
  const saved = readSave(localStorage);
  const prevBodies = bodies;
  bodies = [];
  const r = saved && restore(saved, (g, orders) => {
    // The stage played again as it was, keeping what the board draws that the sim doesn't: where the fallen lie.
    const { before, beats } = playStage(g, orders);
    bodies = bodiesAfter(bodies, before, beats, beats.length - 1);
  });
  if (!saved || !r || r.game.winner >= 0) {
    // Damaged, from before a rule change, or already over: forget it, and leave the menu board as it was.
    bodies = prevBodies;
    clearSave(localStorage);
    syncContinue();
    return;
  }
  startDialog.close();
  game = r.game;
  cpu = r.cpu;
  me = 0;
  them = 1;
  stats = r.stats;
  save = saved;
  recording = { params: saved.params, stages: [...saved.stages] };
  enterGame(true);
});
$('start-online').addEventListener('click', () => detour(startDialog, () => openSettings('online')));
$('start-join').addEventListener('click', () => { startDialog.close(); online.join(); });
$('start-settings').addEventListener('click', () => detour(startDialog, () => openSettings('cpu')));
$('start-rules').addEventListener('click', () => detour(startDialog, openRules));
startDialog.addEventListener('cancel', (e) => { e.preventDefault(); $('start-new').click(); });

$('btn-menu').addEventListener('click', () => {
  if (replay) replay.playing = false;
  closePopover();
  // Online the host's settings rule and new games go through rematches.
  const live = !!online.session;
  $('pause-new').hidden = live;
  $('pause-settings').hidden = live;
  $('pause-leave').hidden = !live;
  pauseDialog.showModal();
});
$('pause-leave').addEventListener('click', () => { pauseDialog.close(); online.leave(); });
wireHome(() => { online.session?.close(); takeOnline(localStorage); });
escapeOpensMenu($('btn-menu'), () => { if (!replay) return true; closeReplay(); return false; });
$('pause-resume').addEventListener('click', () => pauseDialog.close());
$('pause-new').addEventListener('click', () => { pauseDialog.close(); newGame(); });
$('pause-settings').addEventListener('click', () => detour(pauseDialog, () => openSettings('cpu')));
$('pause-rules').addEventListener('click', () => detour(pauseDialog, openRules));

// ---------------------------------------------------------------------------
// Network play. The host (side 0, blue, at the bottom) deals: a map seed,
// a dice seed and its settings. The guest (side 1) sees the board turned
// round, so its own edge is at the bottom too. Each stage both sides
// commit orders, which travel as soon as they're locked in and sit unseen
// on the other device (on the honor system: see multiplayer/turns.js)
// until both are in. Once the other side has committed and your playback
// has finished, your turn clock runs; when it runs out, your orders as they
// stand are committed for you, and troopers without orders stand idle.

/** The host's deal for a new game. @returns {import('./net.js').Deal} */
const deal = () => ({ seed: freshSeed(), dice: freshDice(), settings: { ...settings }, mirrored: flags.mirrored });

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
    markOnline(localStorage); // a reload from here loses the game (#208); the next visit says so
    for (const dl of [logDialog, pauseDialog, startDialog, settingsDialog, rulesDialog]) if (dl.open) dl.close();
    newGame(true, d);
    const mine = game.troopers.find((t) => t.side === me);
    toast(`You're ${me === 0 ? 'blue' : 'red'}: ${mine ? FACTIONS[mine.faction].name : ''}, from the bottom edge`);
  },
  onMessage(m) { onNetMessage(m); },
  onStatus(st) { if (ended(st)) netEnded(st); },
  onRematch(ev) {
    if (ev === 'declined') toast('Your opponent declined.');
    // Asked while looking at the board, the log or the replay: bring the end screen back.
    else if (replay) closeReplay();
    else if (game.winner >= 0 && !overDialog.open && !logDialog.open) overDialog.showModal();
    setOverButtons();
  },
  onBack: backToMenu,
});

/** Back to the start menu after leaving (or never reaching) a network game. */
function backToMenu() {
  net = null;
  takeOnline(localStorage);
  $('start-note').hidden = true;
  caption.hidden = true;
  hideOver();
  newGame(false);
  if (!startDialog.open) { syncContinue(); startDialog.showModal(); }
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
  closeReplay();
  takeOnline(localStorage);
  // The other side dropping out mid-game: no winner, but not the same as them never arriving.
  const dropped = st === 'left' && !!net && game.winner < 0;
  if (net) net.clock.stop();
  showClock('');
  caption.hidden = true;
  closePopover();
  for (const dl of [logDialog, pauseDialog]) if (dl.open) dl.close();
  if (phase === 'plot' || phase === 'waiting' || phase === 'playback') phase = 'over';
  updateUI();
  $('over-title').textContent = dropped ? 'Your opponent was disconnected' : st === 'left' ? 'They left' : st === 'desync' ? 'Out of step' : 'Can\'t go on';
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
const joining = online.fromQuery();
const lostOnline = takeOnline(localStorage); // an online game that ended with this page
if (!joining) { syncContinue(); $('start-note').hidden = !lostOnline; startDialog.showModal(); }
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
    size: renderer.size, stats, me, hash: stateHash(game), seed: game.params.seed, mirror: game.params.mirror, W: game.grid.W, H: game.grid.H,
    net: online.session ? {
      role: online.session.role, status: online.session.status, gameNo: online.session.gameNo,
      stage: net?.stage ?? 0, clock: net ? net.clock.left(performance.now()) : null, clockMs: net?.clock.ms ?? 0,
      theirsIn: net ? net.sync.committed(net.stage, them) : false,
    } : null,
    replay: replay && { at: replay.at, length: replay.reel.length, playing: replay.playing, orders: replayOrders().length, sides: [...new Set(replayOrders().map((x) => x.side))].length },
    recorded: recording.stages.length,
    button: $('btn-commit').textContent,
    over: overDialog.open ? { title: $('over-title').textContent, button: $('over-new').textContent } : null,
  });
  /** @type {any} */ (window).starTroopersCell = (/** @type {number} */ c) => renderer.toScreen(c);
  /** For browser tests: commit this stage with orders the CPU's planner makes for your side, or skip the playback. */
  /** @type {any} */ (window).starTroopersDebugPlay = () => {
    if (phase === 'playback' && !replay) { skipPlayback(); return; }
    if (phase !== 'plot') return;
    const orders = createAI(me, 5150 + recording.stages.length, { level: 'hard' }).plan(game);
    drafts = new Map(living(game, me).flatMap((t) => (orders[t.id] ? [[t.id, /** @type {Order} */ (orders[t.id])]] : [])));
    commit();
  };
  /** For browser tests: this device's turn clock, in ms (enforced here only, as every clock is). */
  /** @type {any} */ (window).starTroopersDebugClock = (/** @type {number} */ ms) => { if (net) net.clock = createClock(ms); };
}
