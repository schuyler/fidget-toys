// Wires the simulation, the CPU (or the network), the renderer and the page
// together.

import {
  createGame, preview, outcomeOdds, buildOptions, researchCost, stackAt, enemyAt, neutralAt, besieged, band, level, safeRange, relicsHeld,
  TERRAIN_NAMES, TECH_NAMES, TECH_TYPES, TECH_EFFECTS, techType, isCore, stateHash, DRAW, VOID, ARM, PERIPHERY, NEUTRAL,
} from './sim.js';
import { visible, foundNeutrals, knewNeutral, shown, heldCounts, fourths } from './knows.js';
import { createRecording, recordAct, openRecording, relicShare } from './replay.js';
import { createAI } from './ai.js';
import { createRenderer, COLORS } from './render.js';
import { civNames, neutralNames, SINGULAR } from './names.js';
import { within } from './hex.js';
import { PROTOCOL, checkDeal, checkAction } from './net.js';
import { createOnline, STATUS_TEXT, ended } from '../../multiplayer/session.js';
import { createAlternating, createClock, clockMs, CLOCK_CHOICES, STALL_GRACE_MS } from '../../multiplayer/turns.js';
import { createNetPanel } from '../../multiplayer/netpanel.js';
import { createPlayback } from '../../shared/replay.js';
import { createReplayBar } from '../../shared/replay-bar.js';
import { wireHome, escapeOpensMenu } from '../../shared/home.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').GameEvent} GameEvent */
/** @typedef {import('./sim.js').Action} Action */

// iOS Safari ignores the viewport's user-scalable=no, so a pinch that starts
// on a panel or button (anywhere outside the canvas, which handles its own
// pinches) would zoom the whole page, and pinches on the canvas can't undo
// it. style.css limits the page to panning; this catches what that misses.
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

/** The civ you play and your rival's: 0 and 1, except for the online guest. */
let YOU = 0, RIVAL = 1;
/** Each civ's name, by civ, from the seed. Flavor only. */
let civLabel = civNames(1);
/** Each neutral system's name, by its cell, from the seed. Flavor only. @type {Map<number, string>} */
let neutralLabel = new Map();

// Settings the player sees: three presets. Online, the host's galaxy and
// turn clock apply; the CPU level doesn't.
const CHOICES = { level: ['easy', 'hard'], galaxy: ['small', 'medium', 'large'], clock: CLOCK_CHOICES };
const SETTINGS_KEY = 'outleap-settings-v1';
const defaultSettings = { level: 'easy', galaxy: 'medium', clock: '60' };
/** @param {any} raw */
function sanitize(raw) {
  const out = { ...defaultSettings };
  if (raw && typeof raw === 'object') {
    if (CHOICES.level.includes(raw.level)) out.level = raw.level;
    if (CHOICES.galaxy.includes(raw.galaxy)) out.galaxy = raw.galaxy;
    if (CHOICES.clock.includes(raw.clock)) out.clock = raw.clock;
  }
  return out;
}
let settings = { ...defaultSettings };
try { settings = sanitize(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null')); } catch { /* storage unavailable */ }

const query = new URLSearchParams(location.search);
/** ?perf: frame timings, loaded only when asked for (shared/perf-panel.js); null until then and without the flag. */
/** @type {{ begin: (now: number) => void, end: (mode: string) => void } | null} */
let perf = null;
if (query.has('perf')) import('../../shared/perf-panel.js').then((m) => { perf = m.createPerf(query); });
const debug = query.has('debug');
/** CPU pacing: ?fast skips most of the waiting (for tests). */
const pace = query.has('fast') ? 0.05 : 1;

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const canvas = /** @type {HTMLCanvasElement} */ ($('game'));
const renderer = createRenderer(canvas);

/** @type {Game} */ let game;
/** The game so far, for its replay: every action goes through `perform`. @type {import('./replay.js').Recording} */ let recording;
const perform = (/** @type {Action} */ a) => recordAct(recording, game, a);
/** @type {ReturnType<typeof createAI>} */ let ai;
/** A CPU for your own seat, for automated tests (?debug). @type {ReturnType<typeof createAI>} */ let selfAi;
/**
 * A game against another person, or null against the CPU. `theirTurnAt` is
 * when your last turn ended, roughly when your rival's clock started.
 * @type {null | {
 *   session: import('../../multiplayer/session.js').Session<import('./net.js').Deal>,
 *   sync: ReturnType<typeof createAlternating<Action>>,
 *   clock: ReturnType<typeof createClock>,
 *   theirTurnAt: number,
 * }}
 */
let net = null;
/** "Your rival", against the CPU or a person. @param {boolean} cap */
const rv = (cap) => (cap ? 'Your rival' : 'your rival');
/** The rival faction's name, plural ("the Orrin"): "Orrin move first." */
const R = () => civLabel[RIVAL];
/** A neutral system's name, as in the panel title: "Vell" for "the Vell System". @param {number} cell */
const N = (cell) => SINGULAR[neutralLabel.get(cell) ?? ''] ?? '';
let cpuRunning = false;
let gameId = 0;

const view = {
  selected: -1,
  /** @type {Set<number>} */ reach: new Set(),
  /** @type {Set<number>} */ far: new Set(),
  /** @type {import('./sim.js').Preview|null} */ preview: null,
  busy: false,
  send: 0,
  /** Cells you've picked this turn, since a jump last changed the stack there (they count as handled for Next). @type {Set<number>} */ visited: new Set(),
};

// Icons for the HUD, drawn once; colour comes from the text colour, size from CSS.
const ICONS = {
  coin: '<svg class="ico coin" viewBox="0 0 16 16" aria-label="resources" role="img"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="8" r="3.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  fleet: '<svg class="ico fleet" viewBox="0 0 16 16" aria-label="fleets" role="img"><path d="M8 0.6 14.6 15.4 8 11.8 1.4 15.4Z" fill="currentColor"/></svg>',
  flask: '<svg class="ico flask" viewBox="0 0 16 16" aria-label="Techs" role="img"><path d="M6 2h4M6.5 2v4.5L2.8 13a1 1 0 0 0 .9 1.5h8.6a1 1 0 0 0 .9-1.5L9.5 6.5V2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><path d="M4.6 10.5h6.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
};

// The three ways a jump can go, as glyphs for the aiming row: an arrow dropping onto a target,
// four arrows spreading out, a heavy cross. Drawn white; the numbers beside them carry the color.
const GLYPH = (/** @type {string} */ vb, /** @type {string} */ inner) => `<svg class="glyph" viewBox="${vb}" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const ODDS_GLYPHS = {
  land: GLYPH('0 0.4 24 24', '<g stroke-width="2.8"><path d="M17.6 17A9.5 3.2 0 1 1 6.4 17"/><path d="M12 2v12.6"/><path d="M7.8 12l4.2 4.6 4.2-4.6"/></g>'),
  scatter: GLYPH('0 0 20 20', '<g stroke-width="1.8"><path d="M10 7.6V2M7.8 4 10 1.8 12.2 4M10 12.4V18M7.8 16 10 18.2 12.2 16M7.6 10H2M4 7.8 1.8 10 4 12.2M12.4 10H18M16 7.8 18.2 10 16 12.2"/></g>'),
  lost: GLYPH('0 0 20 20', '<path d="M4 4 16 16M16 4 4 16" stroke-width="3.4"/>'),
};

for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = ICONS[/** @type {'coin'|'flask'} */ (/** @type {HTMLElement} */ (el).dataset.icon)];

// ------------------------------------------------------------------ game flow

/**
 * @param {boolean} [quiet] no welcome message (the galaxy behind the start menu)
 * @param {import('./net.js').Deal} [deal] online: the host's seed and galaxy
 */
function newGame(quiet = false, deal) {
  gameId++;
  stopReplay();
  const seed = deal ? deal.seed : (Math.random() * 2 ** 31) >>> 0;
  game = createGame({ galaxy: /** @type {any} */ (deal ? deal.galaxy : settings.galaxy), seed });
  recording = createRecording(game);
  YOU = net ? net.session.seat : 0;
  RIVAL = 1 - YOU;
  ai = createAI(RIVAL, seed ^ 0x5bd1e995, { level: /** @type {any} */ (settings.level) });
  selfAi = createAI(YOU, seed ^ 0x2545f491, { level: 'hard' });
  cpuRunning = false;
  renderer.setGame(game, YOU);
  civLabel = civNames(seed);
  const nn = neutralNames(seed, game.neutrals.length);
  neutralLabel = new Map(game.neutrals.map((n, i) => [n.cell, nn[i] ?? '']));
  renderer.setNames(civLabel, new Map(game.neutrals.map((n) => [n.cell, `${N(n.cell)} System`])));
  renderer.startAt(game.civs[YOU].home);
  view.visited.clear();
  deselect();
  refresh();
  if (!quiet) toast(net ? (YOU === 0 ? 'You move first.' : `${R()} move first.`) : 'Seven Precursor relics lie hidden. Find four, and hold them.', 'you');
  if (net && YOU !== game.current) net.theirTurnAt = performance.now();
  if (debug) {
    /** @type {any} */ (window).outleapDebug = {
      get game() { return game; }, act: playerAct, view, renderer, endTurn: playerEnd, auto: autoMove,
      get you() { return YOU; }, get busy() { return cpuRunning; }, hash: () => stateHash(game),
      get net() {
        const s = online.session;
        return s ? { role: s.role, status: s.status, gameNo: s.gameNo, clock: net ? net.clock.left(performance.now()) : null, clockMs: net?.clock.ms ?? 0 } : null;
      },
      get over() { return dlg('over').open ? { title: $('over-title').textContent, button: $('over-new').textContent } : null; },
      get replay() { return replay && { at: replay.player.at, length: replay.player.length, playing: replay.playback.playing, hash: stateHash(replay.player.game.game), all: renderer.replaying }; },
      /** This device's turn clock, in ms (enforced here only, as every clock is). */
      setClock(/** @type {number} */ ms) {
        if (!net) return;
        const running = net.clock.running;
        net.clock = createClock(ms);
        if (running) net.clock.start(performance.now());
      },
    };
  }
}

/**
 * Apply a player action and show what happened.
 * @param {Action} a
 */
function playerAct(a) {
  if (game.current !== YOU || cpuRunning || game.winner >= 0) return null;
  const before = snapshot();
  const ev = perform(a);
  if ('error' in ev) { toast(ev.error, 'bad'); return ev; }
  if (net) net.sync.sent(a, stateHash(game));
  // What a jump leaves behind and where it lands are to do again, even if you'd looked there.
  for (const e of ev) if (e.type === 'jump') { view.visited.delete(e.from); view.visited.delete(e.landed); }
  show(ev, before);
  afterChange();
  return ev;
}

function afterChange() {
  if (view.selected >= 0) select(view.selected, true);
  refresh();
  if (game.winner >= 0) gameOver();
}

function playerEnd() {
  if (game.current !== YOU || cpuRunning || game.winner >= 0) return;
  deselect();
  const before = snapshot();
  const ev = perform({ kind: 'end' });
  let raided = false;
  if (!('error' in ev)) {
    if (net) {
      net.sync.sent({ kind: 'end' }, stateHash(game));
      net.clock.stop();
      net.theirTurnAt = performance.now();
    }
    raided = show(ev, before).raided;
  }
  refresh();
  if (game.winner >= 0) { gameOver(); return; }
  if (net) pumpRemote(); else cpuTurn(raided);
}

/** What this device's player knew before an action, to tell what it changed. */
const snapshot = () => ({ found: foundNeutrals(game, YOU), held: heldCounts(game) });

/**
 * Animate and narrate an action's events, as far as this player may see
 * them, then the fourth-relic moments. Returns how long the CPU's playback
 * should pause after it, and whether a raid is still playing out.
 * @param {GameEvent[]} ev @param {ReturnType<typeof snapshot>} before
 */
function show(ev, before) {
  let wait = 120, raided = false;
  const moments = fourths(before.held, heldCounts(game), game.params.relicsToWin);
  for (const e of ev) {
    if (!shown(game, YOU, e, before.found)) continue;
    renderer.animate(e);
    narrate(e, before, moments);
    if (e.type === 'jump') wait = Math.max(wait, 700);
    if (e.type === 'raid') raided = true;
    if (e.type === 'combat' || e.type === 'flip' || e.type === 'pickup' || e.type === 'deliver' || e.type === 'find' || e.type === 'capture') wait = Math.max(wait, 1100);
  }
  if (game.winner < 0) {
    // A hold of four broken gets no toast of its own: the capture that broke it has one.
    for (const m of moments) {
      if (m.kind !== 'reached') continue;
      renderer.fourth(m.civ);
      toast(m.civ === YOU ? 'Four relics! Hold them one more turn.' : `${R()} hold four relics. Take one back, or lose.`, m.civ === YOU ? 'gold' : 'bad');
      wait = Math.max(wait, 1600);
    }
  }
  return { wait, raided };
}

/** Wait for the animations (raids) to finish, but not forever (a hidden tab doesn't draw, so they never end). @param {number} id */
async function settle(id) {
  for (let k = 0; k < 20 && id === gameId && renderer.busy(); k++) await sleep(100);
}

/** For tests (?debug): make this side's next move as a CPU would. */
function autoMove() {
  if (game.current !== YOU || cpuRunning || game.winner >= 0) return false;
  const a = selfAi.next(game);
  if (a.kind === 'end') { playerEnd(); return true; }
  const ev = playerAct(a);
  if (!ev || 'error' in ev) playerEnd();
  return true;
}

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms * pace));

/** @param {boolean} [raided] your end of turn produced a raid: let its animation finish first */
async function cpuTurn(raided = false) {
  const id = gameId;
  cpuRunning = true;
  refresh();
  await sleep(350);
  if (raided) await settle(id);
  let cpuRaided = false;
  let guard = 0;
  while (id === gameId && game.current === RIVAL && game.winner < 0 && guard++ < 200) {
    const a = ai.next(game);
    if (a.kind === 'jump') {
      renderer.centerOn(a.from, { ifOffscreen: true });
      await sleep(renderer.busy() ? 450 : 0);
    }
    const before = snapshot();
    const ev = perform(a);
    if (id !== gameId) return;
    if ('error' in ev) { perform({ kind: 'end' }); break; } // shouldn't happen; never stall the game
    for (const e of ev) if (e.type === 'jump' && e.landed >= 0) renderer.centerOn(e.landed, { ifOffscreen: true });
    const { wait, raided: r } = show(ev, before);
    if (r) cpuRaided = true;
    refresh();
    if (a.kind === 'end') break;
    await sleep(wait);
  }
  if (id !== gameId) return;
  if (cpuRaided) await settle(id);
  if (id !== gameId) return;
  cpuRunning = false;
  if (game.current === YOU && game.winner < 0) { turnStarts(); return; }
  refresh();
  if (game.winner >= 0) gameOver();
}

/** Your turn starts: everything is to do, a stack you'd selected meanwhile can jump, and the camera shows all you have. */
function turnStarts() {
  view.visited.clear();
  view.send = 0; // all that are ready
  if (view.selected >= 0) select(view.selected, true);
  refresh();
  renderer.fit([...mine().settlements, ...mine().stacks], mapBottom());
}

// ------------------------------------------------------------------ network play
//
// The host (civ 0) deals a seed, galaxy and turn clock, and goes first. Each
// action travels as it's made, with the hash of the state after it, and the
// other device plays it back at CPU pace so you watch your rival move.
// Your clock starts when your turn does, except on the game's opening turn;
// when it runs out, your turn ends and the moves you made stand.

/** The host's deal for a new game. @returns {import('./net.js').Deal} */
const deal = () => ({ seed: (Math.random() * 2 ** 31) >>> 0, galaxy: settings.galaxy, clock: settings.clock });

let pumping = false;
/** Play your rival's actions as they arrive, paced like the CPU's. */
async function pumpRemote() {
  if (!net || pumping) return;
  pumping = true;
  const id = gameId;
  const n = net;
  /** @type {ReturnType<typeof n.sync.next>} */ let m;
  while (net === n && id === gameId && !ended(n.session.status) && (m = n.sync.next())) {
    const a = checkAction(m.a);
    if (!a || game.current !== RIVAL || game.winner >= 0) { n.session.desync(); break; }
    cpuRunning = true;
    refresh();
    if (a.kind === 'jump') {
      renderer.centerOn(a.from, { ifOffscreen: true });
      await sleep(renderer.busy() ? 450 : 0);
      if (net !== n || id !== gameId) break;
    }
    const before = snapshot();
    const ev = perform(a);
    if ('error' in ev || !n.sync.check(m, stateHash(game))) { n.session.desync(); break; }
    for (const e of ev) if (e.type === 'jump' && e.landed >= 0) renderer.centerOn(e.landed, { ifOffscreen: true });
    const { wait } = show(ev, before);
    refresh();
    if (game.winner >= 0) { cpuRunning = false; refresh(); gameOver(); break; }
    if (a.kind === 'end') { startMyTurn(); break; }
    await sleep(wait);
  }
  pumping = false;
  // Anything that arrived while the last one played out.
  if (net === n && id === gameId && n.sync.waiting && game.current === RIVAL) pumpRemote();
}

/** Your turn starts online: the camera comes home and the clock runs. */
function startMyTurn() {
  if (!net) return;
  cpuRunning = false;
  turnStarts();
  if (game.turn > 0 && net.clock.ms) {
    net.clock.start(performance.now());
    toast(`Your turn: ${net.clock.ms / 1000} s.`, 'you');
  }
}

const online = createOnline({
  game: 'outleap', protocol: PROTOCOL, lobby: /** @type {HTMLDialogElement} */ ($('lobby')), checkDeal, query, debug,
  onReady(session) { session.start(deal()); },
  onStart(d, session) {
    net = { session, sync: createAlternating((m) => session.send(m)), clock: createClock(clockMs(d.clock)), theirTurnAt: performance.now() };
    pumping = false;
    for (const id of ['over', 'pause', 'start', 'settings', 'rules', 'compare']) if (dlg(id).open) dlg(id).close();
    $('net-msg').hidden = true;
    newGame(false, d);
    setLabels();
  },
  onMessage(m) {
    if (!net) return;
    if (!net.sync.receive(m)) { net.session.desync(); return; }
    pumpRemote();
  },
  onStatus(st) { if (ended(st)) netEnded(st); },
  onRematch(ev) {
    if (ev === 'declined') toast('Your opponent declined.');
    // Asked while looking at the galaxy or the replay: bring the end screen back.
    else if (replay) closeReplay();
    else if (game.winner >= 0 && !dlg('over').open) dlg('over').showModal();
    setOverButtons();
  },
  onBack: backToMenu,
});

/** Back to the start menu after leaving (or never reaching) a network game. */
function backToMenu() {
  net = null;
  $('net-msg').hidden = true;
  if (dlg('over').open) dlg('over').close();
  newGame(true);
  setLabels();
  if (!dlg('start').open) dlg('start').showModal();
}

/** The HUD's names for the two sides. */
function setLabels() {
  $('civ-you').setAttribute('aria-label', `Compare you and ${rv(false)}`);
  $('civ-cpu').setAttribute('aria-label', `Compare you and ${rv(false)}`);
}

/** A network session ended: say why, and offer the way back to the menu. @param {import('../../multiplayer/session.js').Status} st */
function netEnded(st) {
  if (net) net.clock.stop();
  stopReplay();
  cpuRunning = false;
  $('net-msg').hidden = true;
  showClock('');
  for (const id of ['pause', 'compare']) if (dlg(id).open) dlg(id).close();
  $('over-title').textContent = st === 'left' ? 'Your rival left' : st === 'desync' ? 'Out of step' : 'Can\'t go on';
  $('over-text').textContent = STATUS_TEXT[st];
  setOverButtons();
  refresh();
  if (!dlg('over').open) dlg('over').showModal();
}

/** The end screen's main button: New game, or online Rematch (Waiting… once asked, Accept when the other player asked) or Menu (session over). */
function setOverButtons() {
  const s = online.session;
  const live = !!s && !ended(s.status);
  const b = /** @type {HTMLButtonElement} */ ($('over-new'));
  b.textContent = !s ? 'New game' : !live ? 'Menu' : s.rematch === 'asked' ? 'Waiting…' : s.rematch === 'asking' ? 'Accept' : 'Rematch';
  b.disabled = live && s.rematch === 'asked';
  $('over-decline').hidden = !(live && s.rematch === 'asking');
  $('over-replay').hidden = game.winner < 0;
}

let clockShown = '';
/** @param {string} text @param {boolean} [warn] @param {boolean} [theirs] */
function showClock(text, warn = false, theirs = false) {
  const key = `${text}|${warn}|${theirs}`;
  if (key === clockShown) return;
  clockShown = key;
  const el = $('hud-clock');
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('warn', warn);
  el.classList.toggle('theirs', theirs);
  el.title = theirs ? 'About how long your rival has left' : 'Time left in your turn';
}

/** Once a frame, online: the clock, running out, and a rival who's gone quiet. @param {number} now */
function netFrame(now) {
  if (!net || ended(net.session.status) || game.winner >= 0) { showClock(''); $('btn-leave').hidden = true; return; }
  const mineNow = game.current === YOU && !cpuRunning;
  if (mineNow && net.clock.expired(now)) {
    for (const id of ['compare', 'pause', 'settings', 'rules']) if (dlg(id).open) dlg(id).close();
    toast('Time\'s up: your turn ends.', 'bad');
    playerEnd();
    return;
  }
  const left = net.clock.left(now);
  // Your rival's clock started about when your turn ended (none on the opening turn).
  const theirsRuns = game.current === RIVAL && game.turn > 0 && net.clock.ms > 0;
  if (mineNow && left !== null) showClock(`⏱ ${Math.ceil(left / 1000)}`, left <= 10000);
  else if (theirsRuns) showClock(`⏱ ${Math.max(0, Math.ceil((net.theirTurnAt + net.clock.ms - now) / 1000))}`, false, true);
  else showClock('');
  const quiet = theirsRuns && !pumping && now > net.theirTurnAt + net.clock.ms + STALL_GRACE_MS;
  if ($('btn-leave').hidden === quiet) {
    $('btn-leave').hidden = !quiet;
    if (quiet) toast(`${R()} have gone quiet.`, 'bad');
  }
}

/** While a guest waits for the host, say so. */
function lobbyFrame() {
  const s = online.session;
  const el = $('net-msg');
  const show = !net && !!s && s.role === 'guest' && s.status === 'lobby';
  el.hidden = !show;
  if (show) el.textContent = s.noHost() ? 'No one is hosting that code yet. Still waiting…' : 'Joining…';
}

function gameOver() {
  const w = game.winner;
  const by = game.winBy;
  $('over-title').textContent = w === YOU ? 'Victory' : w === DRAW ? 'Stalemate' : `${R()} win`;
  const text = by === 'relics' ? (w === YOU ? 'Four Precursor relics are yours.' : `${R()} hold four Precursor relics.`)
    : by === 'elimination' ? (w === YOU ? `${R()} have fallen.` : 'Your faction has fallen.')
    : `Time ran out. Score: you ${scoreText(YOU)}, ${rv(false)} ${scoreText(RIVAL)}.`;
  $('over-text').textContent = `${text} ${game.turn >> 1} rounds.`;
  if (net) net.clock.stop();
  setOverButtons();
  setTimeout(() => /** @type {HTMLDialogElement} */ ($('over')).showModal(), 900 * pace);
}
const scoreText = (/** @type {number} */ c) => `${relicsHeld(game, c)} relics, ${game.owner.reduce((t, o, i) => t + (o === c ? game.value[i] : 0), 0)} value`;

// ------------------------------------------------------------------ replay
//
// The finished game again, from the end screen and back to it, with nothing
// hidden: every relic and neutral from the start, and exact fleets. `game`
// stays the finished one; the replay plays its own, and `onShow` is whichever
// is on the screen.

/** ms after an action before the next: what it did decides, the longest counts. */
const REPLAY_PAUSE = { any: 40, jump: 160, big: 400, turn: 250, fourth: 900 };
const BIG = new Set(['combat', 'flip', 'pickup', 'deliver', 'find', 'capture']);
/**
 * pause: ms the last action played is given. last: the last frame's time.
 * resume: it was playing when a dialog opened over it.
 * @type {null | { player: ReturnType<typeof openRecording>, playback: ReturnType<typeof createPlayback>, pause: number, last: number, resume: boolean }}
 */
let replay = null;
const onShow = () => (replay ? replay.player.game.game : game);

const replayBar = createReplayBar($('replay'), {
  toggle: () => replay?.playback.toggle(),
  seek: (at) => replay?.playback.seek(at),
  hold: (held) => { if (replay) replay.playback.held = held; },
  close: closeReplay,
});

function openReplay() {
  if (replay || game.winner < 0) return;
  dlg('over').close();
  deselect();
  $('toast').replaceChildren(); // the game's last words
  const player = openRecording(recording);
  const playback = createPlayback(player, {
    speed: 1, // REPLAY_PAUSE sets the pace
    show(reel) { renderer.showReplay(reel.game, true); if (replay) replay.pause = REPLAY_PAUSE.turn; refresh(); },
    onTick(step) {
      if (!step || !replay) return;
      let pause = REPLAY_PAUSE.any;
      for (const e of step.events) {
        renderer.animate(e);
        pause = Math.max(pause, e.type === 'jump' ? REPLAY_PAUSE.jump : e.type === 'turn' ? REPLAY_PAUSE.turn : BIG.has(e.type) ? REPLAY_PAUSE.big : 0);
      }
      for (const c of step.reached) { renderer.fourth(c); pause = REPLAY_PAUSE.fourth; }
      replay.pause = pause;
      refresh();
    },
  });
  replay = { player, playback, pause: REPLAY_PAUSE.turn, last: performance.now(), resume: false };
  document.body.classList.add('replaying');
  renderer.showReplay(player.game.game, true);
  renderer.overview();
  replayBar.open({ length: player.length, share: (i) => relicShare(recording, YOU, i), mine: COLORS.civ[0], theirs: COLORS.civ[1] });
  refresh();
}

/** One frame of the replay. @param {number} now */
function stepReplay(now) {
  if (!replay) return;
  const dt = Math.min(0.1, (now - replay.last) / 1000); // a hidden tab doesn't draw: carry on from where it was
  replay.last = now;
  replay.playback.advance(dt, replay.pause);
  replayBar.update({ tick: replay.player.at, text: $('hud-turn').textContent ?? '', playing: replay.playback.playing });
}

/** Put away the replay, if one is on. */
function stopReplay() {
  if (!replay) return;
  replay = null;
  replayBar.close();
  document.body.classList.remove('replaying');
  renderer.showReplay(game, false);
  refresh();
}

/** Back to the end screen. */
function closeReplay() {
  if (!replay) return;
  stopReplay();
  for (const id of ['pause', 'compare', 'rules', 'settings']) if (dlg(id).open) dlg(id).close();
  setOverButtons();
  dlg('over').showModal();
}

/** A dialog is about to open over the replay: it waits, and goes on when the dialog closes. */
function holdReplay() {
  if (!replay) return;
  replay.resume = replay.playback.playing;
  replay.playback.pause();
}
for (const id of ['pause', 'compare']) {
  $(id).addEventListener('close', () => {
    if (!replay?.resume) return;
    replay.resume = false;
    if (!replay.playback.playing) replay.playback.toggle();
  });
}

// ------------------------------------------------------------------ selection

/** Where the visible map ends: the top of the panel, or of the bottom bar. */
const mapBottom = () => (panel.hidden ? $('bar').getBoundingClientRect().top : panel.getBoundingClientRect().top - 12);

function deselect() {
  renderer.reveal([], 0); // whatever was waiting to be shown
  view.selected = -1;
  view.reach = new Set();
  view.far = new Set();
  view.preview = null;
  renderPanel();
  renderer.markDirty();
}

/**
 * @param {number} cell @param {boolean} [keep] keep the aimed preview if it still works, and the camera where it is
 * @param {boolean} [picked] you chose to look here, so it's handled as far as Next goes
 */
function select(cell, keep = false, picked = !keep) {
  const aimed = keep && view.preview ? view.preview.to : -1;
  view.selected = cell;
  view.reach = new Set();
  view.far = new Set();
  view.preview = null;
  const s = stackAt(game, YOU, cell);
  if (s && s.ready > 0 && game.current === YOU && !cpuRunning) {
    if (!keep || view.send < 1 || view.send > s.ready) view.send = s.ready;
    const range = safeRange(game, YOU);
    const extra = game.owner[cell] === YOU ? range + 4 : range;
    for (const t of within(game.grid, cell, extra)) {
      if (t === cell) continue;
      const pv = preview(game, cell, t, view.send);
      if ('error' in pv) continue;
      (pv.over ? view.far : view.reach).add(t);
    }
    if (aimed >= 0) {
      const pv = preview(game, cell, aimed, view.send);
      if (!('error' in pv)) view.preview = pv;
    }
  }
  if (picked) view.visited.add(cell);
  renderPanel();
  updateBar();
  renderer.markDirty();
  if (!keep) renderer.reveal([cell, ...view.reach], mapBottom());
}

/** Your settlements and stacks, as cells. */
function mine() {
  return {
    settlements: Array.from(game.owner, (o, c) => (o === YOU ? c : -1)).filter((c) => c >= 0),
    stacks: game.stacks.filter((s) => s.owner === YOU).map((s) => s.cell),
  };
}

/** Cells where you still have something to do, in cell order. */
function openCells() {
  const open = new Set();
  for (const s of game.stacks) {
    if (s.owner === YOU && (s.ready > 0 || !buildOptions(game, s.cell).found)) open.add(s.cell);
  }
  for (const c of mine().settlements) {
    const o = buildOptions(game, c);
    if (!o.build || !o.grow || o.research.some((x) => !x)) open.add(c);
  }
  return [...open].sort((a, b) => a - b);
}
const todo = () => openCells().filter((c) => !view.visited.has(c));

/** @param {number} cell */
function tap(cell) {
  if (replay) { replay.playback.toggle(); return; }
  if (cell < 0) { deselect(); return; }
  if (cpuRunning || game.winner >= 0) { select(cell); return; }
  const from = view.selected;
  const s = from >= 0 ? stackAt(game, YOU, from) : null;
  if (s && s.ready > 0 && cell !== from) {
    if (view.preview && view.preview.to === cell) { // tapping the aimed hex cancels; only Jump jumps
      view.preview = null;
      renderPanel();
      renderer.markDirty();
      return;
    }
    const pv = preview(game, from, cell, view.send);
    if (!('error' in pv)) {
      view.preview = pv;
      renderPanel();
      renderer.markDirty();
      return;
    }
    // not a jump: select what's there instead if it's yours, else say why not
    if (game.owner[cell] !== YOU && !stackAt(game, YOU, cell)) {
      toast(pv.error, 'bad');
      return;
    }
  }
  if (cell === from) { deselect(); return; }
  select(cell);
}

function doJump() {
  const pv = view.preview;
  if (!pv) return;
  const ev = playerAct({ kind: 'jump', from: pv.from, to: pv.to, n: pv.n });
  if (!ev || 'error' in ev) return;
  const j = ev.find((e) => e.type === 'jump');
  // follow the stack if it can go on, else stay put (the camera's choice, not yours: it's still to do)
  const landed = j && j.type === 'jump' ? j.landed : -1;
  const left = stackAt(game, YOU, pv.from);
  if (landed >= 0 && stackAt(game, YOU, landed)?.ready) select(landed, false, false);
  else if (left && left.ready > 0) select(pv.from, false, false);
  else if (landed >= 0 && stackAt(game, YOU, landed)) select(landed, false, false);
  else deselect();
  if (landed >= 0) renderer.centerOn(landed, { ifOffscreen: true });
}

/** Cycles through every cell with something to do (visited or not), wrapping around. */
function nextOpen() {
  const open = openCells();
  if (!open.length) return;
  select(open.find((c) => c > view.selected) ?? open[0]);
}

// ------------------------------------------------------------------ panel

const panel = $('panel'), body = $('panel-body');
let researchOpen = false;
panel.addEventListener('toggle', (e) => { if (e.target instanceof HTMLDetailsElement) researchOpen = e.target.open; }, true);

// The panel's second line: size as one disc per point of potential (filled in
// the owner's color, empty ones dark), fleets as one arrowhead each (dimmed:
// not ready, or as many more as a rival's size band allows).
const PIP = {
  disc: '<circle cx="8" cy="8" r="6" fill="currentColor" fill-opacity=".28" stroke="currentColor" stroke-width="2"/>',
  fleet: '<path d="M8 0.6 14.6 15.4 8 11.8 1.4 15.4Z" fill="currentColor"/>',
};
const MAX_PIPS = 10;
const pip = (/** @type {'disc'|'fleet'} */ kind, /** @type {string} */ cls) => `<svg class="pip ${cls}" viewBox="0 0 16 16" aria-hidden="true">${PIP[kind]}</svg>`;
const pips = (/** @type {string} */ label, /** @type {string} */ inner) => `<span class="pips" role="img" aria-label="${label}">${inner}</span>`;
const side = (/** @type {number} */ c) => (c === YOU ? 'you' : c === RIVAL ? 'cpu' : 'neutral');
/** @param {string} cls @param {number} n @param {number | null} m  potential, null if unknown */
function sizePips(cls, n, m) {
  if (m === null) return pips(`size ${n}, potential unknown`, pip('disc', cls).repeat(n) + '<span class="pip-more">?</span>');
  return pips(`size ${n} of ${m}`, pip('disc', cls).repeat(n) + pip('disc', 'empty').repeat(m - n));
}
/** @param {string} cls @param {number} bright @param {number} dim  @param {string} label @param {string} [more] */
function fleetPips(cls, bright, dim, label, more = '') {
  const b = Math.min(bright, MAX_PIPS), d = Math.min(dim, MAX_PIPS - b), rest = bright + dim - b - d;
  return pips(label, pip('fleet', cls).repeat(b) + pip('fleet', `${cls} dim`).repeat(d)
    + (more || rest ? `<span class="pip-more ${cls}">${more || `+ ${rest}`}</span>` : ''));
}
/** A stack you see only as a size band: the band's least full, the rest up to its most dimmed. @param {string} cls @param {number} n */
function bandPips(cls, n) {
  const b = band(n);
  if (b === '7+') return fleetPips(cls, 7, 0, '7 or more fleets', '+');
  const [lo, hi] = b.split('–').map(Number);
  return fleetPips(cls, lo, (hi ?? lo) - lo, `${b} fleets`);
}
const carried = '<span class="relic-carried" role="img" aria-label="carrying a relic">◆</span>';

function renderPanel() {
  const cell = view.selected;
  if (cell < 0 || !game) { panel.hidden = true; return; }
  panel.hidden = false;
  const g = game;
  const t = g.terrain[cell];
  const known = g.civs[YOU].known[cell];
  const parts = [];
  const sees = visible(g, YOU);
  const loose = sees.loose.get(cell) ?? 0, held = sees.held.get(cell) ?? 0;
  const yourTurn = g.current === YOU && !cpuRunning && g.winner < 0;
  const o = g.owner[cell];
  const nb = neutralAt(g, cell);
  const neutral = nb && sees.neutrals.includes(nb) ? nb : null;

  // title: whose world, or the terrain; extras after it
  const title = o >= 0 ? `<span class="${side(o)}">${SINGULAR[civLabel[o]] ?? ''} ${g.civs[o].home === cell ? 'Homeworld' : 'Settlement'}</span>`
    : neutral ? `<span class="neutral">${SINGULAR[neutralLabel.get(cell) ?? ''] ?? ''} System</span>`
    : TERRAIN_NAMES[t];
  const extras = [o >= 0 && besieged(g, cell) ? 'besieged' : '', g.beacon[cell] ? 'beacon' : '', g.dust[cell] ? 'dust lane' : ''].filter(Boolean).join(' · ');
  parts.push(`<h3>${title}${extras ? `<span class="sub">${extras}</span>` : ''}<button class="close" data-act="close" aria-label="Close">×</button></h3>`);

  // size, relics, fleets
  const line = [];
  if (o >= 0) line.push(sizePips(side(o), g.value[cell], o === YOU || known ? g.potential[cell] : null));
  else if (neutral) line.push(sizePips('neutral', neutral.value, neutral.value));
  else if (t === ARM || t === PERIPHERY) line.push(known ? sizePips('empty', 0, g.potential[cell]) : '<span class="pip-more">?</span>');
  if (held) line.push(`<span class="relics" role="img" aria-label="${held} relic${held > 1 ? 's' : ''} held">◆ ${held}</span>`);
  if (loose) line.push(`<span class="relics" role="img" aria-label="${loose} relic${loose > 1 ? 's' : ''} lying here">◇ ${loose}</span>`);
  const s = stackAt(g, YOU, cell);
  if (s) {
    const ready = yourTurn ? s.ready : s.fleets;
    line.push(fleetPips('you', ready, s.fleets - ready, `${s.fleets} fleet${s.fleets > 1 ? 's' : ''}${yourTurn ? `, ${s.ready} ready` : ''}`) + (s.relic >= 0 ? carried : ''));
  }
  const foe = enemyAt(g, YOU, cell);
  if (foe) line.push(bandPips('cpu', foe.fleets) + (foe.relic >= 0 ? carried : ''));
  if (neutral && neutral.fleets) line.push(bandPips('neutral', neutral.fleets));
  if (line.length) parts.push(`<p class="line">${line.join('<span class="sep">·</span>')}</p>`);

  if (s) {
    if (yourTurn && s.ready > 0) {
      if (s.ready > 1) {
        parts.push(`<div class="row"><span class="why">Send</span><span class="stepper"><button data-act="less" aria-label="Fewer">−</button><span>${view.send} of ${s.ready}</span><button data-act="more" aria-label="More">+</button></span></div>`);
      }
      const pv = view.preview;
      if (pv) {
        const odds = outcomeOdds(pv);
        const cell = (/** @type {'land'|'scatter'|'lost'} */ k, /** @type {string} */ label) =>
          `<span class="odd ${k}"><span class="num">${ODDS_GLYPHS[k]}${odds[k]}%</span><span class="why">${label}</span></span>`;
        parts.push(`<hr><div class="row odds">${cell('land', 'On target')}${cell('scatter', 'Scattered')}${cell('lost', 'Lost')}</div>`);
        parts.push(`<div class="row"><button class="act go" data-act="jump">Jump ${pv.n} fleet${pv.n > 1 ? 's' : ''}</button><button class="act" data-act="unaim">Cancel</button></div>`);
      }
    }
  }

  // building
  if (yourTurn && (o === YOU || s)) {
    const opts = buildOptions(g, cell);
    const btn = (/** @type {string} */ actName, /** @type {string} */ label, /** @type {string|null} */ why) =>
      `<button class="act" data-act="${actName}" ${why ? 'disabled' : ''} title="${why ?? ''}">${label}</button>`;
    const lines = [];
    if (o < 0 && s) lines.push(btn('found', `Settle (${g.params.foundCost} ${ICONS.fleet})`, opts.found));
    if (o === YOU) {
      lines.push(btn('build', `Build fleet (${g.params.fleetCost} ${ICONS.coin})`, opts.build) + btn('grow', `Grow (1 ${ICONS.fleet})`, opts.grow));
    }
    if (lines.length) parts.push(`<hr>${lines.map((l) => `<div class="row">${l}</div>`).join('')}`);
    if (o === YOU) {
      const cards = g.civs[YOU].offer.map((tech, i) => {
        const why = opts.research[i];
        return `<button class="tech" data-act="research" data-pick="${i}" ${why ? 'disabled' : ''} title="${why ?? ''}"><b>${TECH_NAMES[tech]}</b><i>${TECH_TYPES[techType(tech)]}: ${TECH_EFFECTS[techType(tech)]}</i></button>`;
      }).join('');
      const costs = [...new Set(g.civs[YOU].offer.map((tech) => researchCost(g, YOU, tech)))].sort((a, b) => a - b);
      parts.push(`<details ${researchOpen ? 'open' : ''}><summary class="why">Research (${costs.join('–')} ${ICONS.fleet})</summary><div class="techs">${cards}</div></details>`);
    }
  }
  body.innerHTML = parts.join('');
}

panel.addEventListener('click', (e) => {
  const el = /** @type {HTMLElement|null} */ ((/** @type {HTMLElement} */ (e.target)).closest('[data-act]'));
  if (!el || /** @type {HTMLButtonElement} */ (el).disabled) return;
  const cell = view.selected;
  const s = stackAt(game, YOU, cell);
  switch (el.dataset.act) {
    case 'close': deselect(); break;
    case 'less': if (s) { view.send = Math.max(1, view.send - 1); select(cell, true); } break;
    case 'more': if (s) { view.send = Math.min(s.ready, view.send + 1); select(cell, true); } break;
    case 'jump': doJump(); break;
    case 'unaim': view.preview = null; renderPanel(); renderer.markDirty(); break;
    case 'found': playerAct({ kind: 'found', cell }); break;
    case 'build': playerAct({ kind: 'build', cell }); break;
    case 'grow': playerAct({ kind: 'grow', cell }); break;
    case 'research': playerAct({ kind: 'research', cell, pick: Number(el.dataset.pick) }); break;
  }
});

// ------------------------------------------------------------------ HUD and messages

function refresh() {
  if (!game) return;
  const g = onShow();
  const side = (/** @type {number} */ c) => {
    const civ = g.civs[c];
    return `${ICONS.coin} ${civ.rp} · ${ICONS.flask} ${civ.techs.length} · <b>◆ ${relicsHeld(g, c)}/${g.params.relicsToWin}</b>`;
  };
  $('hud-you').innerHTML = side(YOU);
  $('hud-cpu').innerHTML = side(RIVAL);
  $('hud-turn').textContent = g.winner >= 0 ? 'Game over' : !replay && (cpuRunning || g.current === RIVAL) ? `${R()} moving…` : `Round ${(g.turn >> 1) + 1}`;
  const endBtn = /** @type {HTMLButtonElement} */ ($('btn-end'));
  endBtn.disabled = cpuRunning || game.current !== YOU || game.winner >= 0;
  renderPanel();
  updateBar();
}

/** Next works (and cycles) while anything could still have a move. It is the highlighted button while
 *  something is unvisited (it doesn't pulse); once everything open has been handled or visited, End turn takes the
 *  highlight (and pulses) and Next stays available, plain, for another lap. */
function updateBar() {
  const endBtn = /** @type {HTMLButtonElement} */ ($('btn-end'));
  const nextBtn = /** @type {HTMLButtonElement} */ ($('btn-next'));
  const none = endBtn.disabled || todo().length === 0;
  nextBtn.disabled = endBtn.disabled || openCells().length === 0;
  nextBtn.classList.toggle('primary', !none);
  endBtn.classList.toggle('primary', none);
  endBtn.classList.toggle('pulse', !endBtn.disabled && none);
}

function openCompare() {
  holdReplay();
  const g = onShow();
  const [a, b] = [YOU, RIVAL].map((c) => g.civs[c]);
  const need = g.params.relicsToWin;
  const row = (/** @type {string} */ name, /** @type {string} */ x, /** @type {string} */ y) => `<tr><th scope="row">${name}</th><td>${x}</td><td>${y}</td></tr>`;
  // each tech adds +1 to its type
  const lvl = (/** @type {number} */ c, /** @type {number} */ t) => { const n = level(g, c, t); return n ? `+${n}` : '0'; };
  $('compare-body').innerHTML = `<table><thead><tr><th></th><th class="you">${civLabel[YOU]}</th><th class="cpu">${civLabel[RIVAL]}</th></tr></thead><tbody>`
    + row('Resources', `${a.rp}`, `${b.rp}`)
    + row('Techs', `${a.techs.length}`, `${b.techs.length}`)
    + TECH_TYPES.map((k, t) => row(k, lvl(YOU, t), lvl(RIVAL, t))).join('')
    + row('Relics held', `${relicsHeld(g, YOU)}/${need}`, `${relicsHeld(g, RIVAL)}/${need}`)
    + '</tbody></table>';
  $('compare-title').innerHTML = `<span class="you">${civLabel[YOU]}</span> vs. <span class="cpu">${civLabel[RIVAL]}</span>`;
  dlg('compare').showModal();
}

/** @param {string} text @param {string} [kind] */
function toast(text, kind = '') {
  const box = $('toast');
  const el = document.createElement('div');
  el.textContent = text;
  if (kind) el.className = kind;
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild?.remove();
  setTimeout(() => el.remove(), 3300);
}

/**
 * Say what happened, briefly, when it matters. Only called for events this
 * player may see (knows.js).
 * @param {GameEvent} e @param {ReturnType<typeof snapshot>} before
 * @param {ReturnType<typeof fourths>} moments the fourth-relic moments this action made (they get their own toast)
 */
function narrate(e, before, moments) {
  const mine = 'civ' in e && e.civ === YOU;
  switch (e.type) {
    case 'jump':
      if (e.lost) toast(mine ? `Lost in space: ${e.n} fleet${e.n > 1 ? 's' : ''}${e.relic >= 0 ? ' and their relic' : ''}.` : `${R()} fleets lost in space.`, mine ? 'bad' : 'cpu');
      else if (e.scatter && mine) toast(e.losses ? `Off target: ${e.losses} fleet${e.losses > 1 ? 's' : ''} lost.` : 'Off target.', 'bad');
      break;
    case 'combat': {
      const [a, d] = e.after;
      if (e.attacker === YOU || e.defender === YOU) {
        const won = e.attacker === YOU ? a > 0 : d > 0;
        toast(won ? 'You won the fight.' : 'You lost the fight.', won ? 'you' : 'cpu');
      } else if (e.defender === NEUTRAL && knewNeutral(game, YOU, e.cell, before.found)) toast(`${R()} attacked the ${N(e.cell)} System.`, 'cpu');
      break;
    }
    case 'reveal':
      toast(`You've found the ${N(e.cell)} System. Keep your distance, or conquer it.`, 'you');
      break;
    case 'raid':
      if (e.civ === YOU) toast(`The ${neutralLabel.get(e.cell) ?? ''} raided your fleet.`, 'bad');
      break;
    case 'find':
      toast('A Precursor relic!', 'gold');
      break;
    case 'capture':
      toast(mine ? `You seized a relic from ${R()}.` : `${R()} seized your relic.`, mine ? 'gold' : 'bad');
      break;
    case 'flip': {
      if (e.ok && e.from === NEUTRAL) { toast(mine ? `The ${N(e.cell)} System is yours.` : `${R()} conquered the ${N(e.cell)} System.`, mine ? 'you' : 'cpu'); break; }
      if (!e.ok) { if (mine) toast('The defenders held.'); break; }
      const n = visible(game, YOU).held.get(e.cell) ?? 0;
      const withRelics = n ? `, with ${n} relic${n > 1 ? 's' : ''}` : '';
      toast(mine ? `Settlement captured${withRelics}!${e.tech >= 0 ? ` You learned ${TECH_NAMES[e.tech]}.` : ''}` : `${R()} captured one of your settlements${withRelics}.${e.tech >= 0 ? ` They copied ${TECH_NAMES[e.tech]}.` : ''}`, mine ? 'you' : 'cpu');
      break;
    }
    case 'pickup': toast(mine ? 'Relic secured. Bring it home.' : `${R()} have a relic.`, 'gold'); break;
    case 'deliver': {
      if (moments.some((m) => m.civ === e.civ && m.kind === 'reached')) break; // the fourth gets its own toast
      const tally = `◆ ${e.total}/${game.params.relicsToWin}`;
      toast(mine ? `Relic delivered: ${tally}.` : `${R()} delivered a relic: ${tally}.`, 'gold');
      break;
    }
    case 'drop': toast('A relic is left behind.', 'gold'); break;
    case 'research':
      toast(mine ? `Discovered ${TECH_NAMES[e.tech]}.` : `${R()} discovered ${TECH_NAMES[e.tech]}.`, mine ? 'you' : 'cpu');
      break;
    case 'hazard': toast(`The core's glare destroyed ${e.lost} ${mine ? '' : `${R()} `}fleet${e.lost > 1 ? 's' : ''}.`, mine ? 'bad' : 'cpu'); break;
    case 'income':
      if (e.civ === YOU && e.starved) toast(`Supply lines failed: ${e.starved} fleet${e.starved > 1 ? 's' : ''} lost.`, 'bad');
      break;
    case 'eliminated': toast(e.civ === YOU ? 'Your faction has fallen.' : `${R()} have fallen!`, e.civ === YOU ? 'bad' : 'you'); break;
  }
}

// ------------------------------------------------------------------ input

/** @type {Map<number, {x: number, y: number, sx: number, sy: number}>} */
const pointers = new Map();
let dragged = false;
let pinchDist = 0;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
  if (pointers.size === 1) dragged = false;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    dragged = true;
  }
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 1) {
    if (!dragged && Math.hypot(p.x - p.sx, p.y - p.sy) > 8) dragged = true;
    if (dragged) renderer.pan(dx, dy);
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist > 0) renderer.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinchDist);
    pinchDist = d;
  }
});
const up = (/** @type {PointerEvent} */ e) => {
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (p && pointers.size === 0 && !dragged && e.type === 'pointerup') tap(renderer.cellAtScreen(e.clientX, e.clientY));
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  renderer.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });

// Escape closes a replay, or deselects first; with nothing selected it opens the menu.
escapeOpensMenu($('btn-menu'), () => {
  if (replay) { closeReplay(); return false; }
  if (view.selected < 0 && !view.preview) return true;
  deselect();
  return false;
});
window.addEventListener('keydown', (e) => {
  if (replay || document.querySelector('dialog[open]')) return;
  if (e.key === 'Enter' && view.preview) doJump();
  else if (e.key === 'n') nextOpen();
});

$('btn-end').addEventListener('click', playerEnd);
$('btn-next').addEventListener('click', nextOpen);
for (const id of ['civ-you', 'civ-cpu']) $(id).addEventListener('click', () => { if (game) openCompare(); });
$('btn-home').addEventListener('click', () => {
  if (!game) return;
  renderer.centerOn(game.civs[YOU].home);
});

// ------------------------------------------------------------------ menus

const dlg = (/** @type {string} */ id) => /** @type {HTMLDialogElement} */ ($(id));

function openSettings() {
  const form = /** @type {HTMLFormElement} */ ($('settings-form'));
  for (const [k, v] of Object.entries(settings)) {
    const input = /** @type {HTMLInputElement|null} */ (form.querySelector(`input[name="${k}"][value="${v}"]`));
    if (input) input.checked = true;
  }
  dlg('settings').showModal();
}
dlg('settings').addEventListener('close', () => {
  if (dlg('settings').returnValue !== 'save') return;
  const form = /** @type {HTMLFormElement} */ ($('settings-form'));
  const data = Object.fromEntries(new FormData(form));
  settings = sanitize(data);
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
});

$('start-new').addEventListener('click', () => { dlg('start').close(); newGame(); });
$('start-online').addEventListener('click', () => { dlg('start').close(); online.host(); });
$('start-join').addEventListener('click', () => { dlg('start').close(); online.join(); });
$('start-settings').addEventListener('click', openSettings);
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
const openRules = () => { $('rules-faction').textContent = civLabel[YOU]; showPage(0); dlg('rules').showModal(); };
$('start-rules').addEventListener('click', openRules);
$('btn-menu').addEventListener('click', () => {
  // Online the host's settings rule and new games go through rematches.
  const live = !!online.session;
  $('pause-new').hidden = live;
  $('pause-settings').hidden = live;
  $('pause-leave').hidden = !live;
  holdReplay();
  dlg('pause').showModal();
});
$('pause-leave').addEventListener('click', () => { dlg('pause').close(); online.leave(); });
$('btn-leave').addEventListener('click', () => online.leave());
wireHome(() => online.session?.close());
$('pause-resume').addEventListener('click', () => dlg('pause').close());
$('pause-new').addEventListener('click', () => { dlg('pause').close(); newGame(); });
$('pause-settings').addEventListener('click', openSettings);
$('pause-rules').addEventListener('click', openRules);
$('over-new').addEventListener('click', () => {
  const s = online.session;
  if (!s) { dlg('over').close(); newGame(); }
  else if (ended(s.status)) online.leave();
  else { s.askRematch(); setOverButtons(); } // asks, or accepts when the other player asked; the host deals
});
$('over-decline').addEventListener('click', () => { online.session?.declineRematch(); setOverButtons(); });
$('over-replay').addEventListener('click', openReplay);
$('over-look').addEventListener('click', () => { dlg('over').close(); renderer.overview(); });
dlg('start').addEventListener('cancel', (e) => e.preventDefault());

// ------------------------------------------------------------------ go

window.addEventListener('resize', () => { renderer.resize(); if (replay) { renderer.overview(); replayBar.redraw(); } });
renderer.resize();
newGame(true); // a galaxy behind the start menu
if (!online.fromQuery()) dlg('start').showModal();
if (debug) createNetPanel(() => online.session?.stats() ?? null);

function frame(/** @type {number} */ now) {
  if (net) netFrame(now); else lobbyFrame();
  if (replay) stepReplay(now);
  view.busy = cpuRunning;
  perf?.begin(now);
  renderer.draw(view, now);
  perf?.end(replay ? 'replay' : 'play');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
