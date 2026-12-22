// Wires the simulation, renderer, input, AI and sound together.

import { createGame, applyInputTo, step, stateHash } from './sim.js';
import { createAI } from './ai.js';
import { createRenderer, COLORS } from './render.js';
import { createAudio } from './audio.js';
import { cellCenter, pixelToCell } from './hex.js';
import { createLockstep } from './lockstep.js';
import { createRecording, recordInput, recordTick, createPlayer } from './replay.js';
import { PROTOCOL } from './net.js';
import { broadcastTransport } from '../../multiplayer/broadcast.js';
import { relayTransport, DEFAULT_RELAY, SEAT_TAKEN } from '../../multiplayer/relay.js';
import { createLobby, hostCode, cleanCode, rememberRoom } from '../../multiplayer/lobby.js';
import { createNetPanel } from '../../multiplayer/netpanel.js';
import { wireHome, goHome, escapeOpensMenu } from '../../shared/home.js';

// iOS Safari ignores the viewport's user-scalable=no, so a pinch that starts
// on a panel or button (anywhere outside the canvas, which handles its own
// pinches) would zoom the whole page, and pinches on the canvas can't undo
// it. style.css limits the page to panning; this catches what that misses.
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

// The settings players see: six simple choices, each a preset. Everything
// else (meters, regen, spawn interval, facing arc) stays at the sim defaults.
const CHOICES = {
  mode: ['cpu-easy', 'cpu'],
  /** cells across the screen's short side; the long side fills the screen */
  size: { small: 24, medium: 34, large: 46 },
  /** ticks per second */
  speed: { slow: 5, average: 8, fast: 12 },
  /** neutral spawn points, and the sim's extraSpawnRate that keeps anti-snowball working at that count */
  spawns: { few: { neutral: 4, extra: 50 }, some: { neutral: 6, extra: 65 }, many: { neutral: 10, extra: 80 } },
  /** most targets a player may have */
  targets: { '1': 1, '2': 2, '3': 3 },
  /** rock layout */
  obstacles: { none: 'open', some: 'rocks', many: 'dense' },
};
const SQRT3 = Math.sqrt(3);

// v2: only the six simple choices are stored, so values from the old
// advanced fields can't linger invisibly.
const SETTINGS_KEY = 'dot-swarm-settings-v2';
const defaultSettings = { mode: 'cpu-easy', size: 'medium', speed: 'average', spawns: 'some', targets: '1', obstacles: 'none' };
/** @param {any} raw */
function sanitize(raw) {
  const out = { ...defaultSettings };
  if (!raw || typeof raw !== 'object') return out;
  if (CHOICES.mode.includes(raw.mode)) out.mode = raw.mode;
  for (const k of /** @type {const} */ (['size', 'speed', 'spawns', 'targets', 'obstacles'])) {
    if (typeof raw[k] === 'string' && raw[k] in CHOICES[k]) out[k] = raw[k];
  }
  return out;
}
let settings = { ...defaultSettings };
try {
  settings = sanitize(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'));
} catch { /* storage unavailable: use defaults */ }

const query = new URLSearchParams(location.search);
/** ?perf: frame timings, loaded only when asked for (shared/perf-panel.js); null until then and without the flag. */
/** @type {{ begin: (now: number) => void, end: (mode: string) => void } | null} */
let perf = null;
if (query.has('perf')) import('../../shared/perf-panel.js').then((m) => { perf = m.createPerf(query); });
const debug = query.has('debug');
/** ?lock=1 or 2: when locked dots may step out of a stalemate (`lockRelease` in sim.js), for playtesting. Online, the host's applies. */
const lockRelease = [1, 2].includes(Number(query.get('lock'))) ? Number(query.get('lock')) : 0;

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('game'));
const renderer = createRenderer(canvas);
const audio = createAudio();

/** @type {import('./sim.js').Game} */
let game;
/** @type {(ReturnType<typeof createAI>|null)[]} */
let ais = [null, null];
let phase = 'menu'; // 'menu' | 'countdown' | 'play' | 'over' | 'replay'
let countdown = 0;
let paused = false;
let acc = 0;
let overAt = 0;
let lastCount = 0;
let hintsUntil = 0;
let gamePortrait = false;
let gameSerial = 0;
/** What this game has been so far, for its replay. @type {import('./replay.js').Recording} */
let recording;
/**
 * The replay being watched, from the end screen and back to it (phase
 * 'replay'). While it lasts, `game` is the replay's, for everything that draws.
 * finished, heat: the real game and its glow, put back after. acc: ms into the
 * current tick; a whole tick shows it complete. goal: the tick being sought, or
 * -1. stale: the player has jumped and the renderer hasn't caught up. held: the
 * pointer on the timeline, or -1.
 * @type {null | { player: ReturnType<typeof createPlayer>, finished: import('./sim.js').Game,
 *   heat: Float32Array[], playing: boolean, acc: number, goal: number, stale: boolean, held: number }}
 */
let replay = null;
/** The game this device was playing has a winner, whether or not its replay is on. */
const finished = () => (replay ? replay.finished : game).winner >= 0;
const screenPortrait = () => window.innerHeight > window.innerWidth;
/** The phone was turned since this game's board was laid out. */
const rotated = () => !net && screenPortrait() !== gamePortrait;

/**
 * Network game state, or null for local play.
 * @type {null | {
 *   role: 'host'|'guest', local: number, room: string,
 *   transport: import('./net.js').Transport,
 *   ls: ReturnType<typeof createLockstep> | null,
 *   gameNo: number, waitingSince: number, joinedAt: number,
 *   rematch: 'none'|'asked'|'asking',
 *   status: 'lobby'|'playing'|'version'|'desync'|'left'|'full'|'unreachable'|'lost',
 * }}
 */
let net = null;
/** The one player on this screen: blue locally, or this device's seat online. */
const me = () => (net ? net.local : 0);
/**
 * The local player's targets as this device has issued them: created from the
 * game's list when it starts, changed only by issue(), never re-read from the
 * game (online, the game lags what was issued by a few ticks).
 * @type {number[]}
 */
let mine = [];

/**
 * Presses being tracked, by pointerId. index: the local target it holds (-1 if
 * gated); x0, y0: where it began (client CSS px); gated: it began while
 * gestures were off, so it does nothing; pending: set while a press near a
 * marker isn't yet a tap or a drag, null once the target follows the pointer.
 * @type {Map<number, { index: number, x0: number, y0: number, gated: boolean, pending: null | { onMarker: boolean } }>}
 */
const drags = new Map();
/** @type {{x: number, y: number}[]} smoothed on-screen positions (board px) of the local player's markers, index-aligned with `mine`. The opponent's are never drawn. */
let markersPx = [];

/**
 * @param {boolean} [start] false: set up the board but wait at the start menu
 * @param {{ seed: number, width: number, height: number, tickRate: number, neutralSpawns: number, extraSpawnRate: number, maxTargets: number, terrain: string, lockRelease: number }} [fixed]
 *   a network guest plays exactly the host's game
 */
function newGame(start = true, fixed) {
  gameSerial++;
  replay = null;
  $('replay').hidden = true;
  const short = CHOICES.size[/** @type {keyof typeof CHOICES.size} */ (settings.size)];
  const portrait = screenPortrait();
  gamePortrait = portrait;
  // Match the board's aspect ratio to the space it will be drawn in (hex rows
  // are 1.5 radii tall, columns sqrt(3) wide).
  const { w: availW, h: availH } = renderer.area();
  const aspect = availW / availH;
  let width, height;
  if (portrait) {
    width = short;
    height = Math.round((SQRT3 * (width + 0.5) / aspect - 0.5) / 1.5);
  } else {
    height = short;
    width = Math.round((aspect * (1.5 * height + 0.5)) / SQRT3 - 0.5);
  }
  width = Math.max(short, Math.min(short * 3, width));
  height = Math.max(short, Math.min(short * 3, height));
  game = createGame(fixed ?? {
    width,
    height,
    tickRate: CHOICES.speed[/** @type {keyof typeof CHOICES.speed} */ (settings.speed)],
    neutralSpawns: CHOICES.spawns[/** @type {keyof typeof CHOICES.spawns} */ (settings.spawns)].neutral,
    extraSpawnRate: CHOICES.spawns[/** @type {keyof typeof CHOICES.spawns} */ (settings.spawns)].extra,
    maxTargets: CHOICES.targets[/** @type {keyof typeof CHOICES.targets} */ (settings.targets)],
    terrain: CHOICES.obstacles[/** @type {keyof typeof CHOICES.obstacles} */ (settings.obstacles)],
    lockRelease,
    seed: (Math.random() * 2 ** 31) >>> 0,
  });
  recording = createRecording(game.params);
  mine = [...game.targets[me()]];
  renderer.setView({ flip: !!net && net.local === 1, local: me() });
  ais = [null, net ? null
    : createAI(1, game.params.seed, settings.mode === 'cpu-easy'
      ? { thinkEvery: 16, caution: 8, noise: 14, dragSpeed: 1.1 }
      : { dragSpeed: 2.2 })];
  renderer.setGame(game);
  drags.clear();
  rebuildMarkers();
  phase = start ? 'countdown' : 'menu';
  countdown = 3.2;
  lastCount = 4;
  paused = false;
  acc = 0;
  hintsUntil = start ? performance.now() + 7000 : 0;
}

function cellPx(/** @type {number} */ cell) {
  const [x, y] = cellCenter(game.grid, cell, renderer.size);
  return { x, y };
}

/** Every local marker at its target's cell. */
function rebuildMarkers() {
  markersPx = mine.map(cellPx);
}

// ---------------------------------------------------------------------------
// Input: the whole screen is yours. Tap empty board to add a target (at the
// cap: move the nearest one there), tap a target to remove it, drag to move it.

/** A press this close (board px) to a marker grabs it for dragging. */
const grab = () => Math.max(40, renderer.size * 3.5);
/** A press this close to a marker is on it: a tap there removes it. */
const hit = () => Math.max(14, renderer.size * 2);
/** A press that moves farther than this (client CSS px) is a drag, not a tap. */
const TAP_SLOP = 10;

/** The WAITING overlay is showing: the other device has stalled for more than 600 ms. */
const waitingShown = () => !!net && phase === 'play' && !!net.waitingSince && performance.now() - net.waitingSince > 600;
/** Gestures may change targets only during a game, online only once lockstep is up and while not stalled. */
const actionsOn = () => (phase === 'countdown' || phase === 'play') && (!net || (!!net.ls && !waitingShown()));

/**
 * Validate an input against the local model, then apply it: straight to the
 * game offline, through lockstep online. Keeps the marker list in step.
 * @param {import('./sim.js').Input} input
 */
function issue(input) {
  if (net && !net.ls) return false;
  if (!applyInputTo(mine, input, game.params.maxTargets, game.grid.N)) return false;
  if (net) net.ls.queue(input); else recordInput(recording, game, me(), input);
  if (input.op === 'add') markersPx.push(cellPx(input.cell));
  else if (input.op === 'remove') markersPx.splice(input.index, 1);
  return true;
}

/** Board position of a pointer event, clamped to the board. */
function boardPoint(/** @type {PointerEvent} */ e) {
  const { w, h } = renderer.board;
  const b = renderer.toBoard(e.clientX, e.clientY);
  return { x: Math.max(0, Math.min(w, b.x)), y: Math.max(0, Math.min(h, b.y)) };
}

/** Local target indices held by pointers other than `except`. */
function heldBy(/** @type {number} */ except) {
  const held = new Set();
  for (const [id, d] of drags) if (id !== except) held.add(d.index);
  return held;
}

/** The unheld local target nearest (board px) to b, within `within`: its index, or -1. */
function nearestFree(/** @type {{x: number, y: number}} */ b, /** @type {Set<number>} */ held, within = Infinity) {
  let best = -1, bestD = within;
  markersPx.forEach((m, i) => {
    const d = Math.hypot(m.x - b.x, m.y - b.y);
    if (!held.has(i) && d <= bestD) { best = i; bestD = d; }
  });
  return best;
}

/** A tap on empty board: add a target there, or at the cap move the nearest free one. Returns the target's index, or -1. */
function tapEmpty(/** @type {{x: number, y: number}} */ b, /** @type {number} */ pointerId) {
  const cell = pixelToCell(game.grid, b.x, b.y, renderer.size);
  if (mine.length < game.params.maxTargets) return issue({ op: 'add', cell }) ? mine.length - 1 : -1;
  const index = nearestFree(b, heldBy(pointerId));
  return index >= 0 && issue({ op: 'move', index, cell }) ? index : -1;
}

canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  e.preventDefault();
  if (phase === 'over') {
    if (performance.now() - overAt < 900) return;
    if (!net) newGame();
    else if (NET_ERRORS[net.status]) leaveToMenu();
    else if (net.status === 'playing') askRematch();
    return;
  }
  if (replay) { toggleReplay(); return; }
  if (paused) {
    if (!rotated()) paused = false; // can't resume until the phone is turned back
    return;
  }
  try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic or stale pointer */ }
  const drag = { index: -1, x0: e.clientX, y0: e.clientY, gated: !actionsOn(), pending: /** @type {null | { onMarker: boolean }} */ (null) };
  drags.set(e.pointerId, drag);
  if (drag.gated) return;
  const b = boardPoint(e);
  const held = heldBy(e.pointerId);
  const near = nearestFree(b, held, grab());
  if (near >= 0) {
    const m = markersPx[near];
    const d = Math.hypot(m.x - b.x, m.y - b.y);
    // a tap on a held marker never removes a neighbour
    let heldD = Infinity;
    for (const i of held) if (i >= 0) heldD = Math.min(heldD, Math.hypot(markersPx[i].x - b.x, markersPx[i].y - b.y));
    drag.index = near;
    drag.pending = { onMarker: d <= hit() && !(heldD < d) };
    return;
  }
  drag.index = tapEmpty(b, e.pointerId);
  if (drag.index < 0) drags.delete(e.pointerId); // nothing to hold: ignore the press
  else markersPx[drag.index] = b;
});

canvas.addEventListener('pointermove', (e) => {
  const drag = drags.get(e.pointerId);
  if (!drag || drag.gated || !actionsOn()) return;
  if (drag.pending && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > TAP_SLOP) drag.pending = null;
  if (drag.pending) return;
  const b = boardPoint(e);
  markersPx[drag.index] = b;
  issue({ op: 'move', index: drag.index, cell: pixelToCell(game.grid, b.x, b.y, renderer.size) });
});

canvas.addEventListener('pointerup', (e) => {
  const drag = drags.get(e.pointerId);
  if (drag && drag.pending && !drag.gated && actionsOn()) {
    const b = boardPoint(e);
    if (!drag.pending.onMarker) {
      tapEmpty(b, e.pointerId);
    } else if (issue({ op: 'remove', index: drag.index })) {
      for (const other of drags.values()) if (other.index > drag.index) other.index--;
    } else if (game.params.maxTargets === 1) {
      tapEmpty(b, e.pointerId); // a tap on the only marker jumps it
    }
  }
  drags.delete(e.pointerId);
});
canvas.addEventListener('pointercancel', (e) => drags.delete(e.pointerId));

// ---------------------------------------------------------------------------
// Main loop

let last = performance.now();
function frame(/** @type {number} */ now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const tickMs = 1000 / game.params.tickRate;

  if (phase === 'countdown' && !paused) {
    countdown -= dt;
    const c = Math.ceil(countdown);
    if (c !== lastCount && c > 0) { lastCount = c; audio.count(); }
    if (countdown <= 0) { phase = 'play'; audio.go(); }
  } else if (phase === 'play' && !paused) {
    acc += dt * 1000;
    let steps = 0;
    if (net && net.ls) net.ls.pump();
    checkDesync();
    while (phase === 'play' && acc >= tickMs && steps++ < 4) {
      if (net && net.ls && !net.ls.ready()) break; // waiting on the other device's input
      acc -= tickMs;
      tick();
      if (phase !== 'play') break;
    }
    if (acc > tickMs) acc = tickMs; // don't spiral after a stall
    if (net) {
      const stalled = acc >= tickMs && !!net.ls && !net.ls.ready();
      net.waitingSince = stalled ? net.waitingSince || now : 0;
    }
  }

  const arrived = replay ? runReplay(replay, dt, tickMs) : true;

  // markers glide to their cell, except those a finger is moving
  const followed = new Set();
  for (const d of drags.values()) if (!d.gated && !d.pending) followed.add(d.index);
  const k = 1 - Math.exp(-dt * 14);
  const markers = replay ? replayMarkers() : markersPx.map((m, i) => {
    const dragging = followed.has(i);
    if (!dragging) {
      const goal = cellPx(mine[i]);
      m = markersPx[i] = { x: m.x + (goal.x - m.x) * k, y: m.y + (goal.y - m.y) * k };
    }
    return { x: m.x, y: m.y, player: me(), dragging };
  });

  if (debug) drawnFor = markers.map((m) => m.player);

  perf?.begin(now);
  // While a replay is still seeking, the canvas keeps its last picture.
  if (arrived) renderer.draw(replay ? Math.min(1, replay.acc / tickMs) : phase === 'play' ? acc / tickMs : 1, paused ? 0 : dt, {
    markers,
    overlay: overlay(),
    hints: !replay && now < hintsUntil,
  });
  perf?.end(phase);
  placeOverButtons(now);
  requestAnimationFrame(frame);
}

/**
 * End the game as OUT OF SYNC if the devices have disagreed. A hash from the
 * other device can arrive while this one is stalled waiting for its inputs, so
 * this runs every frame as well as after each tick; checking only after a tick
 * left this device on WAITING when the other one stopped.
 * @returns {boolean} whether the game ended
 */
function checkDesync() {
  if (!net || !net.ls || net.ls.desyncAt < 0 || phase === 'over') return false;
  phase = 'over';
  overAt = performance.now();
  net.status = 'desync';
  return true;
}

function tick() {
  for (const ai of ais) {
    if (!ai) continue;
    for (const input of ai.think(game)) recordInput(recording, game, ai.player, input);
  }
  const ev = net && net.ls ? net.ls.advance() : step(game);
  recordTick(recording, game);
  renderer.onTick(ev);
  if (ev.kills.length) audio.kills(ev.kills.length);
  if (ev.hits.length && game.tick % 2 === 0) audio.hit(ev.hits[0].player);
  for (const c of ev.captures) {
    audio.capture(c.to);
    try { navigator.vibrate?.(30); } catch { /* not supported */ }
  }
  if (checkDesync()) return;
  if (game.winner >= 0) {
    phase = 'over';
    overAt = performance.now();
    audio.win(game.winner);
  }
}

/** A new GitHub issue for OUT OF SYNC, filled in with what it takes to replay the game. */
function issueUrl() {
  const p = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (game.params));
  const tick = net?.ls?.desyncAt ?? -1;
  const title = `Dot Swarm: out of sync at tick ${tick}`;
  const body = [
    `The two devices disagreed at tick ${tick}.`, '',
    ...['seed', 'width', 'height', 'tickRate', 'neutralSpawns', 'extraSpawnRate', 'maxTargets', 'terrain'].map((k) => `- ${k}: ${p[k]}`), '',
    'What happened just before:', '',
  ].join('\n');
  return `https://github.com/schuyler/fidget-toys/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}
// Opened on click, not pointerdown: iOS Safari only lets a tap open a tab from a click.
canvas.addEventListener('click', () => {
  if (net?.status === 'desync' && performance.now() - overAt > 900) window.open(issueUrl(), '_blank', 'noopener');
});

function overlay() {
  if (replay) return null;
  if (net) {
    if (net.status === 'version') return { lines: ['UPDATE NEEDED'], sub: 'the two devices are running different versions · reload both' };
    if (net.status === 'desync') return { lines: ['OUT OF SYNC'], sub: `the two devices disagree at tick ${net.ls?.desyncAt} · tap to report it on GitHub · ☰ to leave` };
    const err = NET_ERRORS[net.status];
    if (err && !finished()) return { lines: err, sub: 'tap for the menu' };
    if (net.status === 'lobby') {
      return net.role === 'host'
        ? { lines: [net.room], sub: 'waiting for the other player to join…' }
        : performance.now() - net.joinedAt > NO_HOST_MS
          ? { lines: ['NO ONE', 'HERE YET'], sub: `room ${net.room} has no host · check the code, or ☰ to leave` }
          : { lines: ['JOINING'], sub: `room ${net.room} · waiting for the host…` };
    }
    if (waitingShown()) {
      return { lines: ['WAITING'], sub: 'for the other player…' };
    }
  }
  if (rotated() && phase !== 'menu' && phase !== 'over') {
    return { lines: ['ROTATE BACK'], sub: `this game is laid out for ${gamePortrait ? 'portrait' : 'landscape'} · ☰ starts a new one` };
  }
  if (phase === 'countdown' && !paused) {
    const c = Math.ceil(countdown);
    const who = me() ? 'you are red' : 'you are blue';
    return { lines: [String(c)], sub: who };
  }
  if (paused) return { lines: ['PAUSED'], sub: 'tap to resume' };
  if (phase === 'over') {
    const again = !net ? 'tap to play again'
      : net.status === 'left' ? 'your opponent left · tap for the menu'
      : net.status === 'lost' ? 'connection lost · tap for the menu'
      : net.rematch === 'asked' ? 'waiting for your opponent'
      : net.rematch === 'asking' ? 'your opponent wants a rematch · tap to accept' : 'tap for a rematch';
    return {
      lines: [game.winner === me() ? 'VICTORY!' : 'DEFEAT!'],
      color: COLORS.players[game.winner],
      sub: `${Math.round(game.tick / game.params.tickRate)}s · ${again}`,
      stats: statRows(),
      room: OVER_BUTTONS_ROOM,
    };
  }
  return null;
}

/** End-of-game table: [label, blue, red]. */
function statRows() {
  const st = game.stats;
  const names = !net ? ['You', 'CPU'] : net.local === 0 ? ['You', 'Them'] : ['Them', 'You'];
  return {
    names,
    rows: /** @type {[string, number, number][]} */ ([
      ['Dots made', st.spawned[0], st.spawned[1]],
      ['Kills', st.kills[0], st.kills[1]],
      ['Thrown at spawns', st.spent[0], st.spent[1]],
      ['Spawns captured', st.captures[0], st.captures[1]],
      ['Biggest swarm', st.peak[0], st.peak[1]],
    ]),
  };
}

/** Room the end screen keeps under its stats for its buttons: a 16 px gap, the 46 px pills, an 8 px margin. */
const OVER_BUTTONS_ROOM = 16 + 46 + 8;

/**
 * The end screen's buttons: Watch replay, and against the CPU Settings (online,
 * the host's settings rule). They wait until a tap would count, so a last tap
 * meant for the board can't land on them. They go under the stats, centered;
 * the renderer moves the end screen up if there isn't room below (a phone on
 * its side).
 * @param {number} now
 */
function placeOverButtons(now) {
  const row = $('over-buttons');
  const box = renderer.overlayBox();
  const show = phase === 'over' && now - overAt > 900 && box !== null;
  if (row.hidden !== !show) row.hidden = !show;
  if (!box || !show) return;
  row.style.top = `${Math.round(box.bottom + 16)}px`;
  $('over-settings').hidden = !!net;
}

// ---------------------------------------------------------------------------
// Replay: the finished game again, sped up, with both sides' targets showing.

/** How much faster than the game a replay runs. */
const REPLAY_SPEED = 3;
/** Px kept free under the board for the controls (#replay in style.css). */
const REPLAY_STRIP = 56;
/** Ticks run quietly before the one sought, for the territory glow to build up. */
const GLOW_TICKS = 24;
/** Most ms a frame spends seeking. */
const SEEK_MS = 10;
/** @type {import('./sim.js').Events} */
const NO_EVENTS = { kills: [], hits: [], captures: [], spawned: 0, consumed: 0 };

function openReplay() {
  if (phase !== 'over') return;
  const player = createPlayer(recording);
  replay = { player, finished: game, heat: renderer.heat, playing: true, acc: 0, goal: 0, stale: true, held: -1 };
  phase = 'replay';
  const at = /** @type {HTMLInputElement} */ ($('replay-at'));
  at.max = String(player.length);
  $('replay').hidden = false;
  renderer.setView({ flip: !!net && net.local === 1, local: me(), strip: REPLAY_STRIP });
  renderer.layout();
  drawReplayGraph();
  $('replay-play').focus({ preventScroll: true });
}

/** Back to the end screen. */
function closeReplay() {
  if (!replay) return;
  const { heat } = replay;
  game = replay.finished;
  replay = null;
  phase = 'over';
  overAt = performance.now(); // the tap that closed it mustn't start a game
  $('replay').hidden = true;
  renderer.setView({ flip: !!net && net.local === 1, local: me() });
  renderer.setGame(game);
  renderer.heat = heat;
  rebuildMarkers();
}

/** Pause or play; at the end, play again from the start. */
function toggleReplay() {
  if (!replay) return;
  const { player } = replay;
  if (!replay.playing && replay.goal < 0 && player.game.tick >= player.length) replay.goal = 0;
  replay.playing = !replay.playing;
}

/**
 * One frame of the replay: finish any seek, then play on.
 * @param {NonNullable<typeof replay>} r @param {number} dt @param {number} tickMs
 * @returns {boolean} false while a seek is unfinished, so there's nothing new to draw
 */
function runReplay(r, dt, tickMs) {
  const { player } = r;
  if (r.goal >= 0) {
    // A short way ahead, just run there. Otherwise jump to a little before it.
    const ahead = r.goal - player.game.tick;
    if (r.stale || ahead < 0 || ahead > GLOW_TICKS) {
      r.stale = true;
      const until = performance.now() + SEEK_MS;
      if (!player.seek(Math.max(0, r.goal - GLOW_TICKS), () => performance.now() > until)) return false;
      game = player.game;
      renderer.setGame(game, true);
      r.stale = false;
    }
    while (player.game.tick < r.goal && player.step()) renderer.onTick(NO_EVENTS);
    r.goal = -1;
    r.acc = tickMs;
  } else if (r.playing && r.held < 0) {
    r.acc += dt * 1000 * REPLAY_SPEED;
    while (r.acc >= tickMs) {
      const ev = player.step();
      if (!ev) { r.playing = false; r.acc = tickMs; break; }
      r.acc -= tickMs;
      renderer.onTick(ev);
      for (const c of ev.captures) audio.capture(c.to); // the rest would run together at this speed
    }
  }
  const at = /** @type {HTMLInputElement} */ ($('replay-at'));
  if (r.held < 0) at.value = String(player.game.tick);
  at.setAttribute('aria-valuetext', `${Math.round(Number(at.value) / game.params.tickRate)}s`);
  $('replay').classList.toggle('playing', r.playing);
  $('replay-play').setAttribute('aria-label', r.playing ? 'Pause' : 'Play');
  return true;
}

/** Seek to where a pointer is on the timeline. @param {PointerEvent} e */
function scrub(e) {
  if (!replay) return;
  const { left, width } = $('replay-graph').getBoundingClientRect();
  replay.goal = Math.round(Math.max(0, Math.min(1, (e.clientX - left) / width)) * replay.player.length);
  /** @type {HTMLInputElement} */ ($('replay-at')).value = String(replay.goal);
}

/** Everyone's targets, where the replay has them. */
function replayMarkers() {
  return game.targets.flatMap((cells, player) => cells.map((cell) => ({ ...cellPx(cell), player, dragging: false })));
}

/** The timeline's picture: each side's share of the dots over the game, yours at the bottom. */
function drawReplayGraph() {
  const el = /** @type {HTMLCanvasElement} */ ($('replay-graph'));
  const dpr = window.devicePixelRatio || 1;
  const w = el.width = Math.max(1, Math.round(el.clientWidth * dpr));
  const h = el.height = Math.max(1, Math.round(el.clientHeight * dpr));
  const c = /** @type {CanvasRenderingContext2D} */ (el.getContext('2d'));
  const { counts } = recording;
  c.fillStyle = COLORS.players[1 - me()];
  c.fillRect(0, 0, w, h);
  c.fillStyle = COLORS.players[me()];
  for (let x = 0; x < w; x++) {
    const n = counts[Math.min(counts.length - 1, Math.floor((x / w) * counts.length))] ?? [0, 0];
    const all = n[0] + n[1];
    const y = Math.round(h * (all ? n[me()] / all : 0.5));
    c.fillRect(x, h - y, 1, y);
  }
}

// ---------------------------------------------------------------------------
// Settings

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

const dialog = /** @type {HTMLDialogElement} */ ($('settings'));
const form = /** @type {HTMLFormElement} */ ($('settings-form'));
function openSettings() {
  for (const [k, v] of Object.entries(settings)) {
    const el = /** @type {RadioNodeList|null} */ (form.elements.namedItem(k)); // radio group: setting .value checks the match
    if (el) el.value = v;
  }
  dialog.showModal();
}
form.addEventListener('submit', (e) => {
  const submitter = /** @type {HTMLButtonElement|null} */ (/** @type {SubmitEvent} */ (e).submitter);
  if (submitter?.value === 'reset') {
    settings = { ...defaultSettings };
  } else if (submitter?.value === 'apply') {
    settings = sanitize(Object.fromEntries(new FormData(form)));
  } else {
    return; // cancel: the close handler below goes back to whichever menu opened it
  }
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  newGame();
});

window.addEventListener('resize', () => {
  if (phase === 'menu' && rotated()) {
    newGame(false); // nothing has started yet: rebuild the board for the new orientation
    return;
  }
  renderer.layout();
  rebuildMarkers();
  if (replay) drawReplayGraph();
  if (rotated() && (phase === 'countdown' || phase === 'play')) paused = true;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && phase === 'play') paused = true;
});

// ---------------------------------------------------------------------------
// Start menu (every page load), pause menu (☰), and the how-to-play card.
// Settings and Rules can be opened from either menu; closing them without
// starting a new game returns to that menu.

const startDialog = /** @type {HTMLDialogElement} */ ($('start'));
const pauseDialog = /** @type {HTMLDialogElement} */ ($('pause'));
const rulesDialog = /** @type {HTMLDialogElement} */ ($('rules'));
/** @type {HTMLDialogElement|null} */ let returnTo = null;
let openedAtGame = 0;

/** Leave a menu for Settings or Rules, remembering where to come back to. */
function detour(/** @type {HTMLDialogElement} */ from, /** @type {() => void} */ open) {
  audio.unlock(); // any tap: browsers allow sound from here on
  returnTo = from;
  openedAtGame = gameSerial;
  from.close();
  open();
}
for (const d of [dialog, rulesDialog]) {
  d.addEventListener('close', () => {
    const back = returnTo;
    returnTo = null;
    if (back && gameSerial === openedAtGame && !back.open) back.showModal();
  });
}

$('start-new').addEventListener('click', () => {
  audio.unlock();
  startDialog.close();
  newGame();
});
$('over-settings').addEventListener('click', () => { audio.unlock(); openSettings(); });
$('over-replay').addEventListener('click', () => { audio.unlock(); openReplay(); });
$('replay-play').addEventListener('click', toggleReplay);
$('replay-close').addEventListener('click', closeReplay);
$('replay-at').addEventListener('input', (e) => { if (replay) replay.goal = Number(/** @type {HTMLInputElement} */ (e.target).value); });
// The slider itself takes only keys (style.css): iOS ignores a tap on a slider's track.
const timeline = $('replay-timeline');
timeline.addEventListener('pointerdown', (e) => {
  if (!replay || replay.held >= 0 || e.button !== 0) return;
  timeline.setPointerCapture(e.pointerId);
  replay.held = e.pointerId;
  scrub(e);
});
timeline.addEventListener('mousedown', (e) => { e.preventDefault(); $('replay-at').focus({ preventScroll: true }); }); // so arrow keys work after a click
timeline.addEventListener('pointermove', (e) => { if (replay?.held === e.pointerId) scrub(e); });
timeline.addEventListener('lostpointercapture', (e) => { if (replay?.held === e.pointerId) replay.held = -1; });
$('start-settings').addEventListener('click', () => detour(startDialog, openSettings));
$('start-rules').addEventListener('click', () => detour(startDialog, () => rulesDialog.showModal()));
// Escape on the start menu means "just play".
startDialog.addEventListener('cancel', (e) => {
  e.preventDefault();
  $('start-new').click();
});

const muteBtn = $('pause-sound');
const syncMute = () => { muteBtn.textContent = audio.muted ? 'Sound: off' : 'Sound: on'; };
syncMute();

$('btn-menu').addEventListener('click', () => {
  audio.unlock();
  if (phase === 'countdown' || phase === 'play') paused = true;
  if (replay) replay.playing = false;
  $('pause-resume').hidden = phase !== 'countdown' && phase !== 'play';
  // No game to resume (the end screen, a replay, or waiting in the lobby): Back just closes the menu.
  $('pause-back').hidden = !$('pause-resume').hidden;
  // In a network game the host's settings rule and rematches go through the host.
  $('pause-new').hidden = !!net;
  $('pause-settings').hidden = !!net;
  $('pause-leave').hidden = !net;
  $('pause-decline').hidden = !(net && finished() && net.rematch === 'asking');
  syncMute();
  pauseDialog.showModal();
});
function resume() {
  pauseDialog.close();
  if (!rotated()) paused = false;
}
$('pause-resume').addEventListener('click', resume);
$('pause-back').addEventListener('click', () => pauseDialog.close());
pauseDialog.addEventListener('cancel', (e) => { e.preventDefault(); resume(); });
$('pause-leave').addEventListener('click', () => leaveToMenu());
$('pause-decline').addEventListener('click', () => { declineRematch(); pauseDialog.close(); });
wireHome(() => net?.transport.close());
escapeOpensMenu($('btn-menu'), () => {
  if (!replay) return true;
  closeReplay();
  return false;
});
$('pause-new').addEventListener('click', () => { pauseDialog.close(); newGame(); });
$('pause-settings').addEventListener('click', () => detour(pauseDialog, openSettings));
$('pause-rules').addEventListener('click', () => detour(pauseDialog, () => rulesDialog.showModal()));
muteBtn.addEventListener('click', () => { audio.setMuted(!audio.muted); syncMute(); });

// ---------------------------------------------------------------------------
// Network play: the host (blue) picks the board and settings and sends them
// to the guest (red); after that only lockstep inputs and hashes flow.

/** How long a guest waits on JOINING before being told no one is hosting. */
const NO_HOST_MS = 5000;

/** Statuses that end a network session, and what they say. */
const NET_ERRORS = /** @type {Record<string, string[] | undefined>} */ ({
  left: ['OPPONENT LEFT'],
  full: ['ROOM FULL'],
  unreachable: ["CAN'T REACH", 'THE SERVER'],
  lost: ['CONNECTION LOST'],
});

// ?relay=bc: two tabs in one browser, no server. ?relay=wss://...: that relay. Neither: the default.
const relayParam = query.get('relay');

/** The link that brings the other player into this room as guest. */
function linkFor(/** @type {string} */ code) {
  const relay = relayParam ? `&relay=${encodeURIComponent(relayParam)}` : '';
  return `${location.origin}${location.pathname}?room=${code}${relay}`;
}

/** @param {string} room @param {'host'|'guest'} role */
function startNet(room, role) {
  const seat = role === 'host' ? 0 : 1;
  const transport = relayParam === 'bc'
    ? broadcastTransport('dot-swarm', room, seat)
    : relayTransport(relayParam || DEFAULT_RELAY, 'dot-swarm', room, seat, { ping: debug });
  const session = { role, local: seat, room, transport, ls: null, gameNo: 0, rematch: 'none', waitingSince: 0, joinedAt: performance.now(), status: 'lobby' };
  net = session;
  transport.onMessage(onNetMessage);
  transport.onEvent(onNetEvent);
  newGame(false); // a board to look at while waiting; replaced when the game starts
  if (role === 'guest') {
    const hello = () => {
      if (net !== session || session.status !== 'lobby') return;
      session.transport.send({ k: 'hello', v: PROTOCOL });
      setTimeout(hello, 500); // until the host answers
    };
    hello();
  }
}

/** @param {import('../../multiplayer/relay.js').RelayEvent} e */
function onNetEvent(e) {
  if (!net) return;
  const s = net.status;
  if (s === 'version' || s === 'desync' || NET_ERRORS[s]) return; // the first problem is the one shown
  let status;
  if (e.type === 'peer-left') {
    // A guest leaving before the game starts just leaves the host waiting.
    if (s === 'playing' || net.role === 'guest') status = 'left';
  } else {
    status = e.code === SEAT_TAKEN ? 'full' : !e.opened ? 'unreachable' : 'lost';
  }
  if (!status) return;
  net.status = status;
  if (status === 'left') net.transport.close(); // free the seat: the game is over
  if (finished()) return; // the end screen says so, and any replay goes on
  phase = 'over';
  overAt = performance.now();
  lobby.close();
}

/** End any network session and go back to the start menu. */
function leaveToMenu() {
  if (net) net.transport.close();
  net = null;
  lobby.close();
  if (pauseDialog.open) pauseDialog.close();
  newGame(false);
  if (!startDialog.open) startDialog.showModal();
}

const lobby = createLobby(/** @type {HTMLDialogElement} */ ($('lobby')), {
  onJoin(code) {
    lobby.close();
    startNet(code, 'guest');
  },
  onBack: leaveToMenu,
  onHome: () => goHome(() => net?.transport.close()),
});

$('start-online').addEventListener('click', () => {
  audio.unlock();
  startDialog.close();
  const code = hostCode();
  startNet(code, 'host');
  lobby.openHosting(code, linkFor(code));
});
$('start-join').addEventListener('click', () => {
  audio.unlock();
  startDialog.close();
  lobby.openJoin();
});

/** @param {any} msg */
function onNetMessage(msg) {
  if (!net || !msg || typeof msg !== 'object') return;
  if (msg.k === 'hello' && net.role === 'host') {
    if (msg.v !== PROTOCOL) net.transport.send({ k: 'bye', why: 'version' });
    else if (net.status === 'lobby') hostStart();
  } else if (msg.k === 'bye' && msg.why === 'version') {
    net.status = 'version';
  } else if (msg.k === 'start' && net.role === 'guest') {
    if (msg.v !== PROTOCOL) { net.status = 'version'; return; }
    if (msg.g <= net.gameNo) return; // already playing that one
    net.gameNo = msg.g;
    net.rematch = 'none';
    const { seed, width, height, tickRate, neutralSpawns, extraSpawnRate, maxTargets, terrain } = msg;
    const lockRelease = [1, 2].includes(msg.lockRelease) ? msg.lockRelease : 0;
    newGame(true, { seed, width, height, tickRate, neutralSpawns, extraSpawnRate, maxTargets, terrain, lockRelease });
    attachLockstep();
  } else if (msg.k === 'rematch' && msg.g === net.gameNo && net.status === 'playing') {
    if (net.rematch === 'asked') { // both asked at once: that is agreement
      if (net.role === 'host') hostStart(); else net.transport.send({ k: 'rematch-yes', g: net.gameNo });
    } else if (net.rematch === 'none') {
      net.rematch = 'asking';
      if (replay) toast('Your opponent wants a rematch.');
    }
  } else if (msg.k === 'rematch-yes' && msg.g === net.gameNo && net.status === 'playing') {
    if (net.role === 'host' && net.rematch === 'asked') hostStart();
  } else if (msg.k === 'rematch-no' && msg.g === net.gameNo && net.status === 'playing') {
    if (net.rematch === 'asked') { net.rematch = 'none'; toast('Your opponent declined.'); }
  } else if ((msg.k === 'in' || msg.k === 'h') && msg.g === net.gameNo && net.ls) {
    net.ls.receive(msg);
  }
}

/** The end screen was tapped online: ask for a rematch, or accept one. The host deals either way. */
function askRematch() {
  if (!net || net.status !== 'playing') return;
  if (net.rematch === 'none') {
    net.rematch = 'asked';
    net.transport.send({ k: 'rematch', g: net.gameNo });
  } else if (net.rematch === 'asking') {
    if (net.role === 'host') hostStart();
    else { net.rematch = 'asked'; net.transport.send({ k: 'rematch-yes', g: net.gameNo }); }
  }
}

/** Decline the other player's ask. */
function declineRematch() {
  if (!net || net.status !== 'playing' || net.rematch !== 'asking') return;
  net.rematch = 'none';
  net.transport.send({ k: 'rematch-no', g: net.gameNo });
}

/** @param {string} text */
function toast(text) {
  const d = document.createElement('div');
  d.textContent = text;
  $('toast').replaceChildren(d);
  setTimeout(() => d.remove(), 3200);
}

/** Host: deal a fresh game (also used for rematches) and tell the guest. */
function hostStart() {
  if (!net) return;
  lobby.close();
  net.gameNo++;
  net.rematch = 'none';
  newGame(true); // the host's settings and screen pick the board
  const p = game.params;
  net.transport.send({
    k: 'start', g: net.gameNo, v: PROTOCOL,
    seed: p.seed, width: p.width, height: p.height, tickRate: p.tickRate, neutralSpawns: p.neutralSpawns,
    extraSpawnRate: p.extraSpawnRate, maxTargets: p.maxTargets, terrain: p.terrain, lockRelease: p.lockRelease,
  });
  attachLockstep();
}

function attachLockstep() {
  if (!net) return;
  const g = net.gameNo;
  const transport = net.transport;
  net.ls = createLockstep(game, net.local, (m) => transport.send({ ...m, g }));
  recording = createRecording(game.params, net.ls.log);
  net.status = 'playing';
}

// ?room=ABCD joins a game as guest straight away (that's what shared links
// are); &host makes this device the host instead.
const room = query.get('room');
if (room) {
  const code = cleanCode(room);
  rememberRoom(code); // so Join with code offers it again after leaving
  startNet(code, query.has('host') ? 'host' : 'guest');
} else {
  newGame(false);
  startDialog.showModal();
}
// ?debug shows the network panel and exposes a state fingerprint for automated tests.
/** ?debug: whose markers the last frame drew. @type {number[]} */
let drawnFor = [];
if (debug) {
  createNetPanel(() => net?.transport.stats() ?? null);
  /** @type {any} */ (window).dotSwarmDebug = () => ({
    issueUrl: net?.status === 'desync' ? issueUrl() : null,
    phase, overlayBox: renderer.overlayBox(),
    tick: game.tick, hash: stateHash(game), status: net?.status, desync: net?.ls?.desyncAt ?? -1,
    winner: game.winner, targets: game.targets.map((t) => [...t]), net: net?.transport.stats() ?? null, lockRelease: game.params.lockRelease,
    overlay: (() => { const o = overlay(); return o ? { lines: o.lines, sub: o.sub } : null; })(),
    board: renderer.board,
    markersFor: drawnFor,
    replay: replay && { tick: replay.player.game.tick, length: replay.player.length, playing: replay.playing, seeking: replay.goal >= 0 },
  });
  /** For browser tests online: change this device's game alone (a swarm's first target), so the two devices disagree. */
  /** @type {any} */ (window).dotSwarmDebugDesync = () => { const t = game.targets[0]; if (t) t[0] = (t[0] ?? 0) + 1; };
  /** End the CPU game now, won by `winner` (0 blue, 1 red): the end screen without playing it out. */
  /** @type {any} */ (window).dotSwarmDebugEnd = (/** @type {number} */ winner) => { game.winner = winner; }; // online, call it on both devices
}
requestAnimationFrame(frame);
