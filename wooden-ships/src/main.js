// Wires the simulation, renderer, input, CPU and sound together.

import { createGame, applyInput, nextRound, step, stateHash, isin, deg, angleOf, angleDiff, TURN, wrapDelta, terrainAt, windAt, forwardSpeed, KTS, LAND, PORT, STARBOARD, BLUE, RED, DRAW, DEFAULTS } from './sim.js';
import { createAI } from './ai.js';
import { createRenderer, loadAssets, COLORS } from './render.js';
import { createAudio } from './audio.js';
import { createLockstep, PROTOCOL, DELAY } from './net.js';
import { createRecording, recordInput, recordTick, createPlayer, tracks } from './replay.js';
import { createPlayback } from '../../shared/replay.js';
import { createReplayBar } from '../../shared/replay-bar.js';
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

// The settings players see: five simple choices, each a preset. The tuning
// parameters stay at the sim's DEFAULTS.
const CHOICES = {
  mode: ['cpu-easy', 'cpu'],
  islands: { none: 'none', some: 'some', many: 'many' },
  wind: { steady: 'steady', shifty: 'shifty', gusty: 'gusty' },
  shadow: { off: false, on: true },
  crew: { '2': 2, '3': 3, '5': 5 },
  ranged: { off: false, on: true },
};
const SETTINGS_KEY = 'wooden-ships-settings-v1';
const defaultSettings = { mode: 'cpu-easy', islands: 'some', wind: 'shifty', shadow: 'on', crew: '3', ranged: 'off' };
/** @param {any} raw */
function sanitize(raw) {
  const out = { ...defaultSettings };
  if (!raw || typeof raw !== 'object') return out;
  if (CHOICES.mode.includes(raw.mode)) out.mode = raw.mode;
  for (const k of /** @type {const} */ (['islands', 'wind', 'shadow', 'crew', 'ranged'])) {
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
/** ?arc=0: no dashed arc from your guns to the splashdown marker while you charge (for a playtest without it). */
const showArc = query.get('arc') !== '0';
/**
 * ?up=1 (experiment, #271): your ship stays bow-up on screen and the sea
 * turns round her, so port is always the left button. Reduce Motion keeps
 * the usual view.
 */
const upFlag = query.get('up') === '1';
/** ?debug: state hash after each of the last 300 ticks, so browser tests can compare two devices at the same tick. */
const hashAt = new Map();
/** How far the wheel turns, either way, for full rudder (a quarter turn). */
const WHEEL_LOCK = Math.PI / 2;
/** The fire buttons swap sides only once the bow is this far past straight across the screen. */
const SWAP = isin(deg(15));

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('game'));
const audio = createAudio();
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {import('./sim.js').Game} */
let game;
/** @type {ReturnType<typeof createAI>|null} */
let ai = null;
/** @type {ReturnType<typeof createRenderer>} */
let renderer;
/** Free sailing: a drifting target and no CPU, no draw clock and no end, until you leave. */
let free = false;
let phase = 'menu'; // 'menu' | 'countdown' | 'play' | 'over' | 'replay'
let countdown = 0;
let lastCount = 0;
let paused = false;
let acc = 0;
let overAt = 0;
let gameSerial = 0;
/** This match so far, for its replay. @type {import('./replay.js').Recording} */
let recording;
/**
 * The replay being watched, from the end screen and back to it (phase
 * 'replay'). It has a game of its own; `game` stays the match that was played.
 * @type {null | { player: ReturnType<typeof createPlayer>, playback: ReturnType<typeof createPlayback>, tracks: import('./replay.js').Tracks }}
 */
let replay = null;
/** Your starboard side faces screen left (your ship is heading down the screen, which for an online guest, whose view is turned round, is north). */
let leftIsStarboard = false;

/**
 * Network game state, or null for play against the CPU.
 * @type {null | {
 *   role: 'host'|'guest', local: number, room: string,
 *   transport: import('../../multiplayer/relay.js').Transport,
 *   ls: ReturnType<typeof createLockstep> | null,
 *   gameNo: number, waitingSince: number, joinedAt: number, delay: number,
 *   status: 'lobby'|'playing'|'version'|'desync'|'left'|'full'|'unreachable'|'lost',
 *   score: number[], ready: boolean[],
 * }}
 * score: matches each seat has won this session (draws count for neither).
 * ready: who has tapped for the next match on the end screen.
 */
let net = null;
/** The tick this match began at: matches on the same sea carry on one clock. */
let matchStart = 0;
/** Your ship: blue against the CPU, or this device's seat online (host blue, guest red). */
const you = () => (net ? net.local : BLUE);

/**
 * The game's settings, as createGame takes them. A network guest gets
 * exactly the host's, from the start message.
 * charged: ranged shots on (the Ranged shots setting): hold a fire button to fire farther, with the arc. Off, every
 * shot is a flat full-range one fired the moment the button is pressed.
 * @typedef {{ seed: number, islands: string, wind: string, shadow: boolean, crewPerGun: number, charged: boolean }} Deal
 */

/** @returns {Deal} */
function deal() {
  return {
    seed: query.has('seed') ? Number(query.get('seed')) : (Math.random() * 2 ** 31) >>> 0,
    islands: settings.islands,
    wind: settings.wind,
    shadow: CHOICES.shadow[/** @type {'on'|'off'} */ (settings.shadow)],
    crewPerGun: CHOICES.crew[/** @type {'2'|'3'|'5'} */ (settings.crew)],
    charged: CHOICES.ranged[/** @type {'on'|'off'} */ (settings.ranged)],
  };
}

/**
 * @param {boolean} [start] false: set up the sea but wait at the start menu
 * @param {Deal} [fixed] a network guest plays exactly the host's game
 * @param {boolean} [alone] free sailing
 */
function newGame(start = true, fixed, alone = false) {
  const { charged, ...d } = fixed ?? deal();
  free = alone;
  // tapRange = gunRange is the sim's game without charged shots.
  game = createGame({ ...d, ...(charged ? {} : { tapRange: DEFAULTS.gunRange }), ...(free ? { target: true, drawAfter: 0 } : {}) });
  ai = net || free ? null : createAI(RED, (d.seed * 7 + 3) >>> 0, { level: settings.mode === 'cpu' ? 'hard' : 'easy' });
  resetPlay(start);
}

/**
 * Online: the next match on the same sea, after both players tapped. Both
 * devices hold the same finished game, so nextRound (deterministic) turns
 * it into the same next one on each; then a fresh lockstep starts from its tick.
 */
function nextMatch() {
  if (!net) return;
  nextRound(game);
  resetPlay(true);
  attachLockstep(net.delay);
}

/**
 * Free sailing: a ship has struck and the sea has gone quiet, so sail on. The
 * wreck stays; a sunk target is replaced by a new one, and if the rocks have
 * finished you, you get a fresh ship.
 */
function sailOn() {
  const lost = game.ships[you()].struck;
  nextRound(game);
  renderer.newShips(lost);
  if (!lost) return;
  // The new ship knows nothing of the helm and fire buttons still held.
  lastRudder = 0;
  aimed.clear();
  updateFacing(true);
}

/** How the renderer looks at the sea in play. */
const playView = () => ({ flip: !!net && net.local === RED, local: you(), up: upFlag });

/** Point everything at `game` and clear the last game's input. @param {boolean} start */
function resetPlay(start) {
  matchStart = game.tick;
  recording = createRecording(game);
  replay = null;
  replayBar.close();
  $('replay-note').textContent = '';
  hashAt.clear();
  if (net) {
    net.ls = null; // the old game's lockstep is done; attachLockstep() makes the next
    net.ready = [false, false];
  }
  renderer.setView(playView());
  renderer.setGame(game);
  gameSerial++;
  acc = 0;
  wheelGrip = null;
  keys.clear();
  pressed.clear();
  aimed.clear();
  lastRudder = 0;
  updateFacing(true);
  paused = false;
  if (start) {
    phase = 'countdown';
    countdown = 3;
    lastCount = 0;
  } else {
    phase = 'menu';
  }
}

// ---------------------------------------------------------------------------
// Input. Drag round the wheel at the bottom to steer; the rudder centres when you let go.
// Two fire buttons sit either side of the wheel.

/** @type {Map<number, number>} pointers holding a fire button → button index */
const pressed = new Map();
/**
 * The battery each held fire button (a pointer id, or a key) raised the guns
 * of. The buttons swap sides as the ship turns, so letting go fires the side
 * that was pressed, not whichever side the button stands for by then.
 * @type {Map<number|string, number>}
 */
const aimed = new Map();
/**
 * The pointer turning the wheel, the angle it was last seen at
 * round the wheel's hub, and how far it has turned the wheel (radians,
 * clockwise on screen positive, clamped to ±WHEEL_LOCK).
 * @type {{id: number, last: number, turn: number}|null}
 */
let wheelGrip = null;
/** @type {Set<string>} */
const keys = new Set();
let lastRudder = 0;

/** @param {boolean} [force] */
function updateFacing(force = false) {
  if (renderer.view().up) { leftIsStarboard = false; return; } // bow up: port is on the left
  const s = isin(game.ships[you()].heading) * (renderer.view().flip ? -1 : 1); // > 0: heading down the screen
  if (force) leftIsStarboard = s > 0;
  else if (s > SWAP) leftIsStarboard = true;
  else if (s < -SWAP) leftIsStarboard = false;
}

/** Battery fired by screen button 0 (left) or 1 (right). @param {number} button */
const batteryFor = (button) => ((button === 0) === leftIsStarboard ? STARBOARD : PORT);

/** Steering and firing count only during play, online only once lockstep is up. */
const actionsOn = () => phase === 'play' && !paused && (!net || !!net.ls);

/**
 * Send one of your inputs: straight to the game against the CPU, through
 * lockstep online (where it takes effect a few ticks later on both devices).
 * @param {import('./sim.js').Input} input
 */
function issue(input) {
  if (net) net.ls?.queue(input);
  else if (free) applyInput(game, you(), input); // it never ends, so there's no replay to record for
  else recordInput(recording, game, you(), input);
}

/** Whether this game has charged shots (the Ranged shots setting): read from the game, so an online guest follows the host. */
const charging = () => game.params.tapRange < game.params.gunRange;

/**
 * A fire button pressed: that side's guns start to rise (once she's loaded).
 * Without charged shots it fires there and then.
 * @param {number|string} holder pointer id or key @param {number} button
 */
function aim(holder, button) {
  if (!actionsOn()) return;
  const battery = batteryFor(button);
  if (!charging()) { issue({ type: 'fire', battery }); return; }
  aimed.set(holder, battery);
  issue({ type: 'aim', battery });
}

/**
 * Let go: the side fires at the range its guns have reached. Sent even while
 * paused (the shot goes when the game resumes), or the guns would stay
 * raised with nobody holding them.
 * @param {number|string} holder
 */
function fire(holder) {
  const battery = aimed.get(holder);
  aimed.delete(holder);
  if (battery === undefined || phase !== 'play' || (net && !net.ls)) return;
  issue({ type: 'fire', battery });
}

/**
 * The rudder the fingers (or keys) ask for, −1 … 1, positive to starboard.
 * Starboard rudder turns the ship clockwise on screen whatever her heading,
 * so the wheel and the keys need no flip: clockwise (or →) is starboard.
 * The guest's turned view is a rotation, not a mirror, so that holds there too.
 */
function wantedRudder() {
  if (wheelGrip) return wheelGrip.turn / WHEEL_LOCK;
  return (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0);
}

/** The pointer's angle round the wheel's hub, or null too near the hub to tell. @param {PointerEvent} e */
function wheelAngle(e) {
  const w = renderer.wheelSpot();
  const dx = e.clientX - w.x, dy = e.clientY - w.y;
  return Math.hypot(dx, dy) < w.r * 0.2 ? null : Math.atan2(dy, dx);
}

/** Is this press on the wheel (spokes and handles included)? @param {PointerEvent} e */
function onWheel(e) {
  const w = renderer.wheelSpot();
  return Math.hypot(e.clientX - w.x, e.clientY - w.y) < w.r * 1.25;
}

function syncRudder() {
  const r = Math.round(wantedRudder() * 100);
  if (r !== lastRudder && actionsOn()) {
    lastRudder = r;
    issue({ type: 'rudder', value: r });
  }
}

/** @param {PointerEvent} e */
function buttonAt(e) {
  const spots = renderer.buttonSpots();
  for (let i = 0; i < spots.length; i++) {
    const b = spots[i];
    if (Math.hypot(e.clientX - b.x, e.clientY - b.y) < b.r * 1.25) return i;
  }
  return -1;
}

canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (replay) { replay.playback.toggle(); return; }
  if (paused) { resume(); return; }
  if (phase === 'over') {
    if (performance.now() - overAt > 900) again();
    return;
  }
  if (phase === 'menu') return;
  const b = buttonAt(e);
  if (b >= 0) {
    canvas.setPointerCapture?.(e.pointerId); // so letting go off the button still fires
    pressed.set(e.pointerId, b);
    aim(e.pointerId, b);
    return;
  }
  if (!wheelGrip && onWheel(e)) {
    canvas.setPointerCapture?.(e.pointerId);
    // Grabbing the hub itself gives no angle yet; the first move away from it sets one.
    wheelGrip = { id: e.pointerId, last: wheelAngle(e) ?? NaN, turn: 0 };
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (wheelGrip && wheelGrip.id === e.pointerId) {
    const a = wheelAngle(e);
    if (a === null) return;
    if (!Number.isNaN(wheelGrip.last)) {
      let d = a - wheelGrip.last; // the short way round, so crossing ±π doesn't jump a whole turn
      if (d > Math.PI) d -= 2 * Math.PI;
      else if (d < -Math.PI) d += 2 * Math.PI;
      wheelGrip.turn = Math.max(-WHEEL_LOCK, Math.min(WHEEL_LOCK, wheelGrip.turn + d));
    }
    wheelGrip.last = a;
  }
});
const lift = (/** @type {PointerEvent} */ e) => {
  pressed.delete(e.pointerId);
  fire(e.pointerId);
  if (wheelGrip && wheelGrip.id === e.pointerId) wheelGrip = null; // let go and the wheel spins back to centre
};
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', lift);

const KEYMAP = /** @type {Record<string, string>} */ ({
  ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right',
});
/** Fire keys → screen button: Z or Q fires the left one, X or E the right. With charged shots, hold to fire farther. */
const FIRE_KEYS = /** @type {Record<string, number>} */ ({ z: 0, Z: 0, q: 0, Q: 0, x: 1, X: 1, e: 1, E: 1 });
window.addEventListener('keydown', (e) => {
  if (replay || document.querySelector('dialog[open]')) return; // a replay's timeline takes the arrow keys
  const k = KEYMAP[e.key];
  if (k) {
    keys.add(k);
    e.preventDefault();
  } else if (FIRE_KEYS[e.key] !== undefined) {
    if (!e.repeat) aim(e.key.toLowerCase(), FIRE_KEYS[e.key]);
  }
  else if (e.key === ' ' && phase === 'over') {
    if (document.activeElement?.closest('#over-buttons')) return; // Space presses the button
    // Space would also press ☰ if it has focus (it keeps it after the pause menu closes).
    e.preventDefault();
    if (performance.now() - overAt > 900) again();
  }
});
window.addEventListener('keyup', (e) => {
  const k = KEYMAP[e.key];
  if (k) keys.delete(k);
  if (FIRE_KEYS[e.key] !== undefined) fire(e.key.toLowerCase());
});

// ---------------------------------------------------------------------------
// Main loop

let last = performance.now();
function frame(/** @type {number} */ now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const tickMs = 1000 / game.params.tickRate;
  if (replay) {
    replayFrame(now, dt, tickMs);
    requestAnimationFrame(frame);
    return;
  }
  if (phase === 'countdown' && !paused) {
    countdown -= dt;
    const c = Math.ceil(countdown);
    if (c !== lastCount && c > 0) { lastCount = c; audio.count(); }
    if (countdown <= 0) { phase = 'play'; audio.go(); audio.setSail(); }
  } else if (phase === 'play' && !paused) {
    syncRudder();
    acc += dt * 1000;
    let steps = 0;
    if (net && net.ls) net.ls.pump();
    checkDesync();
    while (phase === 'play' && acc >= tickMs && steps++ < 4) {
      if (net && (!net.ls || !net.ls.ready())) break; // waiting on the other device's input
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
  updateFacing();
  audio.bed(bedState(now));
  const me = game.ships[you()];
  const reload = Math.round(game.params.reload * game.params.tickRate);
  const spots = renderer.buttonSpots();
  const held = new Set(pressed.values());
  const buttons = spots.map((s, i) => {
    const bat = me.batteries[batteryFor(i)];
    return { ...s, battery: batteryFor(i), reload: 1 - bat.reloadLeft / reload, firing: bat.firing > 0, pressed: held.has(i), label: i === 0 ? 'left' : 'right' };
  });
  const r = wantedRudder();
  const live = phase === 'play' && !paused;
  perf?.begin(now);
  // Paused, she stays where she was drawn, part-way through a tick.
  renderer.draw(phase === 'play' ? acc / tickMs : 1, paused ? 0 : dt, {
    you: you(),
    buttons: phase === 'menu' ? [] : buttons,
    wheel: phase === 'menu' ? null : { turn: live ? r * WHEEL_LOCK : 0, held: !!wheelGrip },
    overlay: overlay(),
    timeScale: game.params.timeScale,
    arc: showArc && charging(),
  });
  perf?.end(phase);
  placeOverButtons(now);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Sound: what the audio needs from the game, read and never changed.

/** Meters to the nearest land, searched out to SHORE_HEARD; refreshed a few times a second. */
const SHORE_HEARD = 400;
let shore = Infinity, shoreAt = 0;
/** Rings of points round your ship, nearest first, until one is on land. */
function nearestLand(/** @type {{x: number, y: number}} */ me) {
  const step = game.params.tile;
  for (let r = step; r <= SHORE_HEARD; r += step) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / step));
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      if (terrainAt(game, me.x + r * Math.cos(a), me.y + r * Math.sin(a)) === LAND) return r;
    }
  }
  return Infinity;
}

/** The sound bed's state this frame, on board your ship. @param {number} now @param {import('./sim.js').Game} [g] the replay's game, in a replay */
function bedState(now, g = game) {
  const me = g.ships[you()];
  if (now - shoreAt > 250) { shore = nearestLand(me); shoreAt = now; }
  // the sail luffs as the apparent wind comes within ~45° of the bow (where
  // it stops driving), shakes in a wind shadow, and flogs once she's struck
  const w = windAt(g, me.x, me.y);
  const ax = w.x - me.vx, ay = w.y - me.vy;
  const off = (Math.abs(angleDiff(me.heading, angleOf(-ax, -ay))) * 360) / TURN; // 0 head to wind … 180 dead aft
  let luff = Math.max(0, Math.min(1, (50 - off) / 20));
  if (me.shadowed) luff = Math.max(luff, 0.35);
  if (me.struck) luff = 0.6;
  const level = paused || phase === 'menu' ? 0 : phase === 'over' || phase === 'replay' ? 0.6 : 1;
  return { wind: g.wind.speed, speed: Math.max(0, forwardSpeed(me) / KTS), luff, shore, level };
}

/** A gun firing, heard from your ship: late and far off if it's the other's. @param {{ship: number, x: number, y: number}} f @param {import('./sim.js').Game} [g] the replay's game, in a replay */
function gunSound(f, g = game) {
  if (f.ship === you()) { audio.gun(0, 0); return; }
  const me = g.ships[you()];
  const dx = wrapDelta(f.x - me.x, g.seaW), dy = wrapDelta(f.y - me.y, g.seaH);
  const d = Math.sqrt(dx * dx + dy * dy);
  const t = renderer.view().turn;
  const sx = Math.cos(t) * dx - Math.sin(t) * dy; // left or right on your screen
  audio.gun(d, Math.max(-0.7, Math.min(0.7, sx / (d + 150))));
}

/** ?debug: changes for browser tests to make at a given tick, the same tick on every device. @type {{tick: number, game?: Record<string, number>, ships?: Record<string, Record<string, any>>}[]} */
const debugAt = [];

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
  for (const c of debugAt.filter((c) => c.tick === game.tick)) {
    Object.assign(game, c.game ?? {});
    for (const [id, f] of Object.entries(c.ships ?? {})) Object.assign(game.ships[Number(id)], f);
  }
  if (ai) for (const input of ai.think(game)) recordInput(recording, game, ai.ship, input);
  const ev = net && net.ls ? net.ls.advance() : step(game);
  if (!free) recordTick(recording, game);
  renderer.onTick(ev);
  for (const f of ev.fired) gunSound(f);
  if (ev.shift) audio.shift();
  if (ev.hits.length) {
    audio.hit();
    if (ev.hits.some((h) => h.ship === you())) { try { navigator.vibrate?.(25); } catch { /* not supported */ } }
  }
  if (ev.rocks.some((r) => r.crew)) {
    audio.crunch();
    if (ev.rocks.some((r) => r.crew && r.ship === you())) { try { navigator.vibrate?.(40); } catch { /* not supported */ } }
  }
  if (checkDesync()) return;
  if (debug) {
    hashAt.set(game.tick, stateHash(game));
    hashAt.delete(game.tick - 300);
  }
  if (ev.splashes.length && game.tick % 3 === 0) audio.splash();
  if (ev.bumps.length && game.tick % 15 === 0) audio.bump();
  if (free && game.winner >= 0) sailOn();
  else if (game.winner >= 0) {
    phase = 'over';
    overAt = performance.now();
    if (net && game.winner !== DRAW) net.score[game.winner]++;
    audio.end(game.winner === game.ships[you()].side);
  }
}

/**
 * Tap (or space) on the end screen: a new game against the CPU. Online, you're
 * ready for the next match, which starts once both players are.
 */
function again() {
  if (!net) newGame();
  else if (NET_ERRORS[net.status]) leaveToMenu();
  else if (net.status === 'playing' && game.winner >= 0 && !net.ready[net.local]) {
    net.ready[net.local] = true;
    net.transport.send({ k: 'ready', g: net.gameNo });
    hostNext();
  }
}

/** Host: once both players have tapped, start the next match on both devices. */
function hostNext() {
  if (!net || net.role !== 'host' || !net.ready.every(Boolean) || game.winner < 0) return;
  net.gameNo++;
  net.transport.send({ k: 'next', g: net.gameNo });
  nextMatch();
}

const sideName = (/** @type {number} */ s) => (s === BLUE ? 'blue' : 'red');

/** The WAITING overlay is showing: the other device has stalled for more than 600 ms. */
const waitingShown = () => !!net && phase === 'play' && !!net.waitingSince && performance.now() - net.waitingSince > 600;

/** A new GitHub issue for OUT OF SYNC, filled in with what it takes to replay the game. */
function issueUrl() {
  const p = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (game.params));
  const tick = net?.ls?.desyncAt ?? -1;
  const title = `Wooden Ships: out of sync at tick ${tick}`;
  const body = [
    `The two devices disagreed at tick ${tick}.`, '',
    ...['seed', 'islands', 'wind', 'shadow', 'crewPerGun', 'tapRange'].map((k) => `- ${k}: ${p[k]}`), '',
    'What happened just before:', '',
  ].join('\n');
  return `https://github.com/schuyler/fidget-toys/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}
// Opened on click, not pointerdown: iOS Safari only lets a tap open a tab from a click.
canvas.addEventListener('click', () => {
  if (net?.status === 'desync' && performance.now() - overAt > 900) window.open(issueUrl(), '_blank', 'noopener');
});

function overlay() {
  if (net) {
    if (net.status === 'version') return { lines: ['UPDATE NEEDED'], sub: 'the two devices are running different versions · reload both' };
    if (net.status === 'desync') return { lines: ['OUT OF SYNC'], sub: `the two devices disagree at tick ${net.ls?.desyncAt} · tap to report it on GitHub · ☰ to leave` };
    const err = NET_ERRORS[net.status];
    if (err && game.winner < 0) return { lines: err, sub: 'tap for the menu' };
    if (net.status === 'lobby') {
      return net.role === 'host'
        ? { lines: [net.room], sub: 'waiting for the other player to join…' }
        : performance.now() - net.joinedAt > NO_HOST_MS
          ? { lines: ['NO ONE', 'HERE YET'], sub: `room ${net.room} has no host · check the code, or ☰ to leave` }
          : { lines: ['JOINING'], sub: `room ${net.room} · waiting for the host…` };
    }
    if (waitingShown()) return { lines: ['WAITING'], sub: 'for the other ship…' };
  }
  if (phase === 'countdown' && !paused) {
    const how = 'turn the wheel to steer, cannons to fire';
    return { lines: [String(Math.ceil(countdown))], sub: `you are ${you() === BLUE ? 'blue' : 'red'} · ${how}` };
  }
  if (paused) return { lines: ['PAUSED'], sub: net ? 'tap to resume · the other ship waits for you' : 'tap to resume' };
  if (phase === 'over') {
    const w = game.winner;
    const lines = w === DRAW ? ['DRAW!'] : w === game.ships[you()].side ? ['VICTORY!'] : ['DEFEAT!'];
    const them = net ? sideName(1 - net.local) : '';
    const next = !net ? 'tap to sail again'
      : net.status === 'left' ? `${them} has left · tap for the menu`
      : net.status === 'lost' ? 'connection lost · tap for the menu'
      : net.ready[net.local] ? `waiting for ${them} to tap`
      : net.ready[1 - net.local] ? `${them} is ready · tap to sail again` : 'tap to sail again';
    const a = game.params.drawAfter;
    const why = game.timedOut ? `no hits for ${a % 60 ? `${a} s` : `${a / 60} minute${a === 60 ? '' : 's'}`} · ` : '';
    return {
      lines,
      color: w === DRAW ? COLORS.text : COLORS.players[w],
      sub: `${why}${gameLength(Math.round((game.ending - matchStart) / game.params.tickRate))} · ${next}`,
      score: net ? [...net.score] : undefined,
      stats: statRows(),
    };
  }
  return null;
}

/** A game's length in whole seconds, as 45s or 2m 05s. @param {number} secs */
const gameLength = (secs) => (secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, '0')}s`);

function statRows() {
  const st = game.stats;
  const acc = (/** @type {number} */ s) => (st.fired[s] ? `${Math.round((100 * st.hits[s]) / st.fired[s])}%` : '–');
  return {
    names: !net ? ['You', 'CPU'] : net.local === BLUE ? ['You', 'Them'] : ['Them', 'You'],
    rows: /** @type {[string, string|number, string|number][]} */ ([
      ['Crew left', game.ships[BLUE].crew, game.ships[RED].crew],
      ['Balls fired', st.fired[BLUE], st.fired[RED]],
      ['Hits', st.hits[BLUE], st.hits[RED]],
      ['Accuracy', acc(BLUE), acc(RED)],
    ]),
  };
}

/**
 * The end screen's buttons: Watch replay, and against the CPU Settings
 * (online, the host's settings rule). They wait until a tap would count, so a
 * last shot can't land on them. They go under the stats, or beside them if
 * that would put them on the wheel and fire buttons (a phone on its side).
 * On a screen too small for either they go under, over the wheel.
 * @param {number} now
 */
function placeOverButtons(now) {
  const row = $('over-buttons');
  const box = renderer.overlayBox();
  const show = phase === 'over' && !paused && now - overAt > 900 && box !== null && game.winner >= 0 && net?.status !== 'desync';
  if (row.hidden !== !show) row.hidden = !show;
  if (!box || !show) return;
  $('over-settings').hidden = !!net;
  row.classList.remove('beside');
  const lowest = renderer.controlsTop() - 8;
  if (box.bottom + 16 + row.offsetHeight > lowest) row.classList.add('beside');
  if (box.right + 16 + row.offsetWidth > window.innerWidth - 8) row.classList.remove('beside');
  const beside = row.classList.contains('beside'), h = row.offsetHeight; // taller when stacked beside
  const top = beside ? Math.min((box.top + box.bottom - h) / 2, lowest - h) : Math.min(box.bottom + 16, window.innerHeight - h - 8);
  row.style.top = `${Math.round(top)}px`;
  row.style.left = beside ? `${Math.round(box.right + 16)}px` : '';
}

// ---------------------------------------------------------------------------
// Replay: the match again, sped up, on a map of the whole fight.

/** How much faster than the match a replay runs. */
const REPLAY_SPEED = 4;
/** Px kept free under the map for the controls (#replay in style.css). */
const REPLAY_STRIP = 60;

const replayBar = createReplayBar($('replay'), {
  toggle: () => replay?.playback.toggle(),
  seek: (tick) => replay?.playback.seek(tick),
  hold: (held) => { if (replay) replay.playback.held = held; },
  close: closeReplay,
});

function openReplay() {
  if (phase !== 'over' || game.winner < 0) return;
  const player = createPlayer(recording);
  const playback = createPlayback(player, {
    speed: REPLAY_SPEED,
    show: (g) => renderer.setGame(g, true),
    onTick(ev) {
      if (!ev) return;
      renderer.onTick(ev);
      for (const f of ev.fired) gunSound(f, player.game);
      if (ev.hits.length) audio.hit();
    },
  });
  const t = tracks(recording);
  replay = { player, playback, tracks: t };
  phase = 'replay';
  $('over-buttons').hidden = true;
  renderer.setView({ flip: playView().flip, local: you(), map: { box: t.box, strip: REPLAY_STRIP } });
  renderer.layout();
  const mine = you(), { frames } = recording;
  replayBar.open({
    length: player.length,
    share: (i) => { const f = frames[i], all = f[BLUE] + f[RED]; return all > 0 ? f[mine] / all : 0.5; },
    mine: COLORS.players[mine],
    theirs: COLORS.players[1 - mine],
  });
}

/** Back to the end screen. */
function closeReplay() {
  if (!replay) return;
  replay = null;
  phase = 'over';
  overAt = performance.now(); // the tap that closed it mustn't start a match
  replayBar.close();
  $('replay-note').textContent = '';
  renderer.setView(playView());
  renderer.setGame(game);
}

/** One frame of the replay. @param {number} now @param {number} dt @param {number} tickMs */
function replayFrame(now, dt, tickMs) {
  if (!replay) return;
  const { player, playback } = replay;
  const moving = (playback.playing && !playback.held) || playback.seeking;
  const arrived = playback.advance(dt, tickMs);
  audio.bed(bedState(now, player.game));
  const ready = !!net && net.status === 'playing' && net.ready[1 - net.local];
  const note = $('replay-note'), says = ready ? `${sideName(1 - you())} is ready` : '';
  if (note.textContent !== says) note.textContent = says; // only when it changes: screen readers read it out
  perf?.begin(now);
  // While it's still seeking, the canvas keeps its last picture.
  if (arrived) {
    renderer.draw(playback.alpha(tickMs), moving ? dt : 0, {
      you: you(), buttons: [], wheel: null, overlay: null, timeScale: game.params.timeScale,
      replay: { tracks: replay.tracks, at: player.at, speed: REPLAY_SPEED },
    });
    replayBar.update({ tick: player.at, secs: player.at / game.params.tickRate, playing: playback.playing });
  }
  perf?.end(phase);
}

// ---------------------------------------------------------------------------
// Settings

const dialog = /** @type {HTMLDialogElement} */ ($('settings'));
const form = /** @type {HTMLFormElement} */ ($('settings-form'));
function openSettings() {
  for (const [k, v] of Object.entries(settings)) {
    const el = /** @type {RadioNodeList|null} */ (form.elements.namedItem(k));
    if (el) el.value = v;
  }
  dialog.showModal();
}
form.addEventListener('submit', (e) => {
  const submitter = /** @type {HTMLButtonElement|null} */ (/** @type {SubmitEvent} */ (e).submitter);
  if (submitter?.value === 'reset') settings = { ...defaultSettings };
  else if (submitter?.value === 'apply') settings = sanitize(Object.fromEntries(new FormData(form)));
  else return;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  newGame(true, undefined, free); // free sailing stays free sailing
});

window.addEventListener('resize', () => {
  if (!renderer) return;
  renderer.layout(); // the sea is the same on every screen; only the camera changes
  replayBar.redraw();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (phase === 'play' || phase === 'countdown')) paused = true;
});

// ---------------------------------------------------------------------------
// Start menu, pause menu (☰) and the how-to-play card. Settings and Rules
// return to whichever menu opened them unless a new game started.

const startDialog = /** @type {HTMLDialogElement} */ ($('start'));
const pauseDialog = /** @type {HTMLDialogElement} */ ($('pause'));
const rulesDialog = /** @type {HTMLDialogElement} */ ($('rules'));
// How to play is two pages; it always opens on the first.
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
/** @type {HTMLDialogElement|null} */ let returnTo = null;
let openedAtGame = 0;

function detour(/** @type {HTMLDialogElement} */ from, /** @type {() => void} */ open) {
  audio.unlock();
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

$('start-new').addEventListener('click', () => { audio.unlock(); startDialog.close(); newGame(); });
$('start-free').addEventListener('click', () => { audio.unlock(); startDialog.close(); newGame(true, undefined, true); });
$('over-settings').addEventListener('click', () => { audio.unlock(); openSettings(); });
$('over-replay').addEventListener('click', () => { audio.unlock(); openReplay(); });
$('start-settings').addEventListener('click', () => detour(startDialog, openSettings));
$('start-rules').addEventListener('click', () => detour(startDialog, openRules));
startDialog.addEventListener('cancel', (e) => { e.preventDefault(); $('start-new').click(); });

const muteBtn = $('pause-sound');
const syncMute = () => { muteBtn.textContent = audio.muted ? 'Sound: off' : 'Sound: on'; };
syncMute();

$('btn-menu').addEventListener('click', () => {
  audio.unlock();
  if (phase === 'countdown' || phase === 'play') paused = true;
  replay?.playback.pause();
  $('pause-resume').hidden = phase !== 'countdown' && phase !== 'play';
  // No game to resume (the end screen, a replay, or waiting in the lobby): Back just closes the menu.
  $('pause-back').hidden = !$('pause-resume').hidden;
  // In a network game the host's settings rule and rematches go through the host.
  $('pause-new').hidden = !!net;
  $('pause-settings').hidden = !!net;
  $('pause-leave').hidden = !net && !free;
  syncMute();
  pauseDialog.showModal();
});
function resume() {
  pauseDialog.close();
  paused = false;
  last = performance.now();
}
$('pause-resume').addEventListener('click', resume);
$('pause-back').addEventListener('click', () => pauseDialog.close());
pauseDialog.addEventListener('cancel', (e) => { e.preventDefault(); resume(); });
$('pause-new').addEventListener('click', () => { pauseDialog.close(); newGame(); });
$('pause-leave').addEventListener('click', () => leaveToMenu());
wireHome(() => net?.transport.close());
escapeOpensMenu($('btn-menu'), () => {
  if (!replay) return true;
  closeReplay();
  return false;
});
$('pause-settings').addEventListener('click', () => detour(pauseDialog, openSettings));
$('pause-rules').addEventListener('click', () => detour(pauseDialog, openRules));
muteBtn.addEventListener('click', () => { audio.setMuted(!audio.muted); syncMute(); });

// ---------------------------------------------------------------------------
// Network play, as in Dot Swarm: the host (blue) picks the sea and settings and
// sends them to the guest (red); after that only lockstep inputs and hashes
// flow. See dot-swarm/NETWORK.md for the messages.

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
  const seat = role === 'host' ? BLUE : RED;
  const transport = relayParam === 'bc'
    ? broadcastTransport('wooden-ships', room, seat)
    : relayTransport(relayParam || DEFAULT_RELAY, 'wooden-ships', room, seat, { ping: debug });
  /** @type {NonNullable<typeof net>} */
  const session = {
    role, local: seat, room, transport, ls: null, gameNo: 0, waitingSince: 0, joinedAt: performance.now(), delay: DELAY,
    status: /** @type {const} */ ('lobby'), score: [0, 0], ready: [false, false],
  };
  net = session;
  transport.onMessage(onNetMessage);
  transport.onEvent(onNetEvent);
  newGame(false); // a sea to look at while waiting; replaced when the game starts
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
  net.status = /** @type {NonNullable<typeof net>['status']} */ (status);
  if (status === 'left') net.transport.close(); // free the seat: the game is over
  if (game.winner >= 0) { // the end screen says so, and any replay goes on
    overAt = performance.now(); // a tap for the next match mustn't leave instead
    return;
  }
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

/** A start message's settings, checked: anything malformed means the other device isn't speaking this protocol. @param {any} m @returns {Deal | null} */
function dealFrom(m) {
  const ok = Number.isInteger(m.seed) && typeof m.islands === 'string' && typeof m.wind === 'string'
    && typeof m.shadow === 'boolean' && Number.isInteger(m.crewPerGun) && m.crewPerGun > 0;
  // charged is optional: a host without it plays without charged shots.
  return ok ? { seed: m.seed, islands: m.islands, wind: m.wind, shadow: m.shadow, crewPerGun: m.crewPerGun, charged: m.charged === true } : null;
}

/** Input delays a start message may ask for, in ticks (1 is 33 ms, 30 is a second). @param {any} n */
const goodDelay = (n) => Number.isInteger(n) && n >= 1 && n <= 30;
/**
 * The host's input delay: ?delay=N on the host's own page tries another, for
 * testing. The guest never reads it: it plays the delay the host sends in
 * `start`, because both devices must use the same one.
 */
const hostDelay = goodDelay(Number(query.get('delay'))) ? Number(query.get('delay')) : DELAY;

/** @param {any} msg */
function onNetMessage(msg) {
  if (!net || !msg || typeof msg !== 'object') return;
  if (msg.k === 'hello' && net.role === 'host') {
    if (msg.v !== PROTOCOL) net.transport.send({ k: 'bye', why: 'version' });
    else if (net.status === 'lobby') hostStart();
  } else if (msg.k === 'bye' && msg.why === 'version') {
    net.status = 'version';
  } else if (msg.k === 'start' && net.role === 'guest') {
    const d = dealFrom(msg);
    if (msg.v !== PROTOCOL || !d || !goodDelay(msg.delay)) { net.status = 'version'; return; }
    if (msg.g <= net.gameNo) return; // already playing that one
    net.gameNo = msg.g;
    newGame(true, d);
    attachLockstep(msg.delay);
  } else if (msg.k === 'ready' && msg.g === net.gameNo) {
    net.ready[1 - net.local] = true;
    hostNext();
  } else if (msg.k === 'next' && net.role === 'guest' && msg.g === net.gameNo + 1 && game.winner >= 0) {
    // The host only sends this after our own 'ready', which we send only once our game is over.
    net.gameNo = msg.g;
    nextMatch();
  } else if ((msg.k === 'in' || msg.k === 'h') && msg.g === net.gameNo && net.ls) {
    net.ls.receive(msg);
  }
}

/** Host: deal the session's first game and tell the guest. Later matches go through hostNext(). */
function hostStart() {
  if (!net) return;
  lobby.close();
  net.gameNo++;
  const d = deal();
  newGame(true, d);
  net.transport.send({ k: 'start', g: net.gameNo, v: PROTOCOL, delay: hostDelay, ...d });
  attachLockstep(hostDelay);
}

/** @param {number} delay input delay in ticks, the same on both devices */
function attachLockstep(delay) {
  if (!net) return;
  const g = net.gameNo;
  const transport = net.transport;
  net.delay = delay;
  net.ls = createLockstep(game, net.local, (m) => transport.send({ ...m, g }), { delay });
  recording.log = net.ls.log;
  net.status = 'playing';
}

if (debug) {
  /** @type {any} */ (window).woodenShipsDebug = () => ({
    issueUrl: net?.status === 'desync' ? issueUrl() : null,
    phase, free, recorded: recording.frames.length, tick: game.tick, winner: game.winner, lastHit: game.lastHit, timedOut: game.timedOut, paused, leftIsStarboard,
    hash: stateHash(game), delay: net?.ls?.delay ?? null, hashes: Object.fromEntries(hashAt), status: net?.status, desync: net?.ls?.desyncAt ?? -1, net: net?.transport.stats() ?? null,
    overlay: (() => { const o = overlay(); return o ? { lines: o.lines, sub: o.sub, score: o.score ?? null } : null; })(),
    score: net ? [...net.score] : null, ready: net ? [...net.ready] : null, gameNo: net?.gameNo ?? 0,
    buttons: renderer.buttonSpots(), wheel: renderer.wheelSpot(), overlayBox: renderer.overlayBox(),
    wind: { ...game.wind },
    ships: game.ships.map((s) => ({ x: s.x, y: s.y, heading: s.heading, rudder: s.rudder, crew: s.crew, struck: s.struck, reload: s.batteries.map((b) => b.reloadLeft), aim: s.batteries.map((b) => ({ aiming: b.aiming, charge: b.charge, range: b.range })) })),
    fired: [...game.stats.fired], rockCrew: [...game.stats.rockCrew], rocks: game.rocks, sea: [game.seaW, game.seaH], view: renderer.view(),
    screen: (replay?.player.game ?? game).ships.map((s) => renderer.toScreen(s.x, s.y)), size: [innerWidth, innerHeight], motion: renderer.motion(),
    aimShown: renderer.aim(), drawn: renderer.drawn(),
    replay: replay && { tick: replay.player.at, length: replay.player.length, hash: stateHash(replay.player.game), playing: replay.playback.playing, seeking: replay.playback.seeking, box: replay.tracks.box, boxAt: renderer.toScreen(replay.tracks.box.x, replay.tracks.box.y) },
  });
  /** For browser tests: set game fields, e.g. { lastHit } to run the draw clock down. */
  /** @type {any} */ (window).woodenShipsDebugGame = (/** @type {Record<string, number>} */ fields) => { Object.assign(game, fields); };
  /**
   * For browser tests online: make changes when the game reaches `tick`, so
   * both devices make them at the same point, e.g. { tick, ships: { 1: { crew: 0, struck: true } }, game: { ending: tick } }.
   */
  /** @type {any} */ (window).woodenShipsDebugAt = (/** @type {typeof debugAt[number]} */ c) => { debugAt.push(c); };
  /** For browser tests: set a ship's fields, e.g. { x, y } to move her (she's left stopped unless vx/vy are given). */
  /** @type {any} */ (window).woodenShipsDebugSet = (/** @type {number} */ id, /** @type {Record<string, number>} */ fields) => {
    Object.assign(game.ships[id], { vx: 0, vy: 0 }, fields);
  };
}

// ---------------------------------------------------------------------------

loadAssets(new URL('../assets/', import.meta.url).href).then((assets) => {
  renderer = createRenderer(canvas, assets);
  // The system's Reduce Motion setting: no screen shake, and a cat's paw that
  // fades in place instead of sweeping across the screen (see render.js).
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  renderer.setReducedMotion(reduceMotion.matches);
  reduceMotion.addEventListener('change', (e) => renderer.setReducedMotion(e.matches));
  if (debug) createNetPanel(() => net?.transport.stats() ?? null);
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
  requestAnimationFrame(frame);
}).catch((err) => {
  document.body.insertAdjacentHTML('beforeend', `<p style="padding:24px">Couldn't load the game's pictures (${String(err.message)}). Try reloading.</p>`);
});
