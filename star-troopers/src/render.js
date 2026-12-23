// Canvas renderer: the board, troopers, plotted orders, and playback effects,
// in pixel art. Presentation only. Main hands it everything to draw each
// frame; nothing here feeds back into the game.
//
// The board is drawn at its native resolution (pixgeom.js: 24-pixel hexes)
// into a small canvas, then copied to the screen scaled up by a whole
// number of device pixels with smoothing off, so every art pixel stays a
// crisp square. Zoom moves between those whole-number steps. Text (the
// numbers on plotted orders, playback callouts) is drawn on top at screen
// resolution, where it can be read.

import { pixLayout, cellAtPixel, HW, HH, HALF } from './pixgeom.js';
import { backdropKeys, siteKeys, flareKeys, BAYER } from './backdrop.js';
import { WORLDS, SPRITES, worldFor } from './sprites.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Order} Order */

/** Interface colours (popover, HUD, callouts). The board's own colours are the world's palette. */
export const COLORS = {
  bg: '#07060f',
  sides: ['#3d8bff', '#ff4d5e'],
  sidesDim: ['rgba(61,139,255,0.35)', 'rgba(255,77,94,0.35)'],
  neutral: '#9aa3c7',
  move: '#e8ecff',
  fire: '#ff8a4d',
  dodge: '#4dc3ff',
  watch: '#ffd24d',
  bomb: '#c47dff',
  text: '#e8ecff',
};

/** The hex radius, in CSS px, to open a game at: about 42 px across, a comfortable tap. The zoom step nearest it is used. */
export const BASE_SIZE = 24;

/** How long each frame of the beacons' animation lasts, in ms. */
const BEACON_MS = 330;
/** A capture's flare: when each of its four steps ends, in ms. */
const FLARE_STEPS = [80, 200, 320, 480], FLARE_MS = FLARE_STEPS[3];
/** How long a frame of jetpack flame lasts, and of the Vell's wobble, in ms. */
const FLAME_MS = 110, WOBBLE_MS = 420;
/** A shot: the muzzle flash, then the beam reaching the target after HIT_MS, gone after BEAM_MS. */
export const HIT_MS = 145;
const BEAM_MS = 700;
/** A playback callout lasts CALL_MS; a newer one on its hex pushes it up a line over CALL_PUSH_MS. */
const CALL_MS = 1100, CALL_PUSH_MS = 120;
/** A falling trooper: white for FALL_WHITE ms, kneeling until FALL_KNEEL, then lying. */
const FALL_WHITE = 180, FALL_KNEEL = 330;
/** How far in from the board canvas's edge, in board pixels, its ground is solid (PAD, plus half a hex for the notched edges). */
const INSET = 25;
/** Each side's beam: [dim, bright], pulsing with white. */
const BEAM = [['cy', 'bc'], ['x2', 'x3']];
/** The opening drop: how high a trooper starts above its hex (board pixels), how long its fall takes, and when its jets light (a share of the fall). */
export const DROP_H = 150, DROP_MS = 700;
/** Room above the board for the drop layer, in board pixels. */
const DROP_HEAD = DROP_H + 40;
const DROP_BURN = 0.6;
/** Where a swarm's small figures stand, from the hex centre, for two and for three. */
const SWARM = [[], [], [[-4, -1], [5, 2]], [[-5, -3], [5, -2], [0, 3]]];

/**
 * A trooper (or a swarm) as drawn. x, y are board pixels (renderer.centres).
 * `air` is how far up it is, 0 (on the ground) to 1 (flying): drawn raised,
 * with a shadow on the ground under it.
 * `cell` is the hex it's in (or moving to), which playback effects find it by.
 * `dying` is how long ago (ms) it was downed, while it falls.
 * `drop` is how far through the opening drop it is (0 not yet, up to 1 landed); missing once it's down.
 * @typedef {{ id: number, x: number, y: number, cell: number, side: number, faction: string, shock: number, pool: number,
 *   leader: boolean, count: number, air: number, dim?: boolean, selected?: boolean, done?: boolean, dying?: number, drop?: number }} Piece
 */

/**
 * What main wants drawn this frame.
 * @typedef {Object} Scene
 * @property {Piece[]} pieces
 * @property {number[]} owners             victory owner by index
 * @property {Int32Array|null} reach       move cost per cell for the selection, -1 = out of reach
 * @property {Int32Array|null} [reachAlt]  the same at the other height it could end at (dashed)
 * @property {Uint8Array|null} sight       1 = in sight from the selection's cell
 * @property {{ from: number, d: Order, side: number, selected: boolean, air?: boolean, target?: number }[]} plans  plotted orders to draw (air: the unit is flying now; target: the hex its target is in, if not where the game has it)
 * @property {{ cell: number, cells: number[] } | null} aim   bomb footprint under the finger
 * @property {{ cell: number, label: string } | null} [dest]  the selected trooper's plotted destination and its cost/sight label
 * @property {{ id: number, cell: number }[]} [bodies]  the fallen, where they lie (the last in a hex is drawn)
 * @property {boolean} [still]             hold the board's animations: beacons, flames, the Vell's wobble (during playback, and always with reduced motion)
 */

/** '#rrggbb' → [r, g, b] */
const rgb = (/** @type {string} */ h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** Paint palette keys into a new canvas. @param {string[]} keys @param {number} w @param {number} h @param {Record<string, string>} pal */
function paint(keys, w, h, pal) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const im = x.createImageData(w, h);
  /** @type {Record<string, number[]>} */ const cache = {};
  for (let p = 0; p < keys.length; p++) {
    const k = keys[p];
    if (!k) continue;
    const col = cache[k] ??= rgb(pal[k] ?? '#ff00ff');
    im.data[p * 4] = col[0]; im.data[p * 4 + 1] = col[1]; im.data[p * 4 + 2] = col[2]; im.data[p * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  return c;
}

const ENEMY = { A1: 'E1', A2: 'E2', A3: 'E3', A4: 'E4' };

/** Whether a pixel is gone at dither step n (0 none, 4 all). */
const dropped = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ n) => BAYER[(y & 3) * 4 + (x & 3)] < n * 4;

/** @param {HTMLCanvasElement} canvas */
export function createRenderer(canvas) {
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  let dpr = 1, cw = 0, ch = 0;
  /** @type {Game|null} */ let game = null;
  /** @type {import('./pixgeom.js').PixLayout|null} */ let L = null;
  /** Board-pixel centres, one per cell. @type {[number, number][]} */ let centres = [];
  /** The world's palette. @type {Record<string, string>} */ let pal = WORLDS.dusk;
  let world = 'dusk';
  // Camera: k device px per board pixel (a whole number, except a fit below 1), zf the zoom being
  // asked for (k is it rounded), and where the board's corner sits on screen in CSS px.
  let k = 2, zf = 2, ox = 0, oy = 0;
  /** The part of the screen the board may use (between the HUD and the bar). */
  let area = { top: 0, bottom: 0 };
  /** @type {{ t0: number, life: number, draw: (t: number, ms: number) => void }[]} */
  let fx = [];
  /** Text to draw over the board this frame, at screen resolution (bare: a callout, no box). @type {[number, number, string, string, number, boolean][]} */
  let texts = [];

  // The board canvas, at native resolution, and the cached layers on it.
  const board = document.createElement('canvas');
  const boardCtx = /** @type {CanvasRenderingContext2D} */ (board.getContext('2d'));
  /** The context the pixel helpers draw on: the board, or a layer being cached. */
  let b = boardCtx;
  /** @type {HTMLCanvasElement|null} */ let back = null;
  /** The opening drop's layer: the board's size plus DROP_HEAD above, so troopers fall in from beyond its edge. */
  const dropLayer = document.createElement('canvas');
  const dropCtx = /** @type {CanvasRenderingContext2D} */ (dropLayer.getContext('2d'));
  /** Site canvases by owner and frame. @type {Map<string, HTMLCanvasElement>} */ const sites = new Map();
  /** Pieces in this frame by hex, for effects to find shooters and targets. @type {Map<number, Piece>} */ let byCell = new Map();
  /** White flashes on whoever's in a hex, each from a time. @type {Map<number, number[]>} */ let hits = new Map();
  /** Playback callouts by hex, oldest first, so newer ones can push older ones up. @type {Map<number, { t0: number, offset: number }[]>} */ let calls = new Map();
  /** A shooter turned to face its target: by hex, which way (-1 left, 1 right) and until when. @type {Map<number, { dir: number, until: number }>} */ let turns = new Map();
  /** Where a site's box sits relative to its cell's centre, and the capture flare's. */
  let siteAt = { ax: 0, ay: 0 }, flareAt = { ax: 0, ay: 0 };
  /** Capture flares by hex: the side taking it, and when. @type {Map<number, { owner: number, t0: number }>} */ let flares = new Map();
  /** The system asks for reduced motion: playback effects keep their information but not their movement. */
  let reduced = false;
  /** @type {Map<string, HTMLCanvasElement>} */ const sprites = new Map();
  /** @type {{ key: unknown, canvas: HTMLCanvasElement } | null} */ let sightLayer = null;
  /** @type {{ key: unknown, canvas: HTMLCanvasElement } | null} */ let reachLayer = null;
  /** @type {{ key: unknown, canvas: HTMLCanvasElement } | null} */ let planLayer = null;

  /**
   * @param {Game} g
   * @param {boolean} [flip] turn the board 180° (the online guest, side 1, sees its own edge at the bottom)
   */
  function setGame(g, flip = false) {
    game = g;
    L = pixLayout(g.grid, flip);
    centres = [];
    for (let i = 0; i < g.grid.N; i++) centres.push([L.cx[i], L.cy[i]]);
    world = worldFor(g.params.seed);
    pal = WORLDS[world];
    board.width = L.W; board.height = L.H;
    dropLayer.width = L.W; dropLayer.height = L.H + DROP_HEAD;
    back = paint(backdropKeys(g, L, world), L.W, L.H, pal);
    sites.clear();
    siteAt = siteKeys(0);
    flareAt = flareKeys(0, 0);
    sprites.clear();
    sightLayer = reachLayer = planLayer = null;
    fx = []; hits = new Map(); turns = new Map(); calls = new Map(); flares = new Map();
    glider = null;
  }

  /** Resize the canvas; keep the board where it was, clamped. */
  function layout(/** @type {{ top: number, bottom: number }} */ a) {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    cw = window.innerWidth;
    ch = window.innerHeight;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    area = a;
    k = zf = Math.max(minK(), Math.min(maxK(), k));
    clamp();
  }

  const viewH = () => Math.max(50, ch - area.top - area.bottom);
  /** The zoom step for a hex radius of `s` CSS px. */
  const kFor = (/** @type {number} */ s) => Math.round((s * Math.sqrt(3) * dpr) / HW);
  /**
   * Zoomed all the way out, the whole board fits: the largest whole step
   * that fits, or, where even 1 device pixel per board pixel is too big
   * (a narrow window on a 1× screen), the exact fit, drawn smoothed.
   */
  const minK = () => {
    if (!L) return 1;
    const fit = Math.min(((cw - 8) * dpr) / L.W, ((viewH() - 8) * dpr) / L.H);
    return fit >= 1 ? Math.floor(fit) : fit;
  };
  const maxK = () => Math.max(minK(), kFor(2 * BASE_SIZE));
  /** CSS px per board pixel. */
  const scale = () => k / dpr;

  /** Keep the board on screen: centred if it's smaller than the view, else no gaps at the edges. */
  function clamp() {
    if (!L) return;
    ({ ox, oy } = clamped(ox, oy));
  }
  /** Where the board's corner may sit, nearest to (x, y). */
  function clamped(/** @type {number} */ x, /** @type {number} */ y) {
    if (!L) return { ox: x, oy: y };
    const bw = L.W * scale(), bh = L.H * scale(), vh = viewH();
    return {
      ox: bw <= cw ? (cw - bw) / 2 : Math.min(0, Math.max(cw - bw, x)),
      oy: bh <= vh ? area.top + (vh - bh) / 2 : Math.min(area.top, Math.max(area.top + vh - bh, y)),
    };
  }

  // ---- Following the action in playback ----

  /** A glide of the view from one place to another. @type {null | { from: { ox: number, oy: number } | null, to: { ox: number, oy: number }, t0: number, dur: number }} */
  let glider = null;
  /**
   * The part of the screen playback keeps its action in, in CSS px: in from
   * the edges by about a hex, and further below the top, for the caption and
   * the callouts that rise above a figure.
   */
  function actionBox() {
    const r = (HW / Math.sqrt(3)) * scale();
    return { x0: 1.2 * r, x1: cw - 1.2 * r, y0: area.top + 2.4 * r + 20, y1: ch - area.bottom - 1.2 * r };
  }
  /** Screen bounds of some cells' centres with the board's corner at `v`. */
  function bounds(/** @type {number[]} */ cells, /** @type {{ ox: number, oy: number }} */ v) {
    const s = scale(), xs = cells.map((c) => v.ox + (centres[c][0] + 0.5) * s), ys = cells.map((c) => v.oy + (centres[c][1] + 0.5) * s);
    return { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), d: Math.max(...ys) };
  }
  /** Whether these cells fit in the action box together, wherever the view is. */
  function fits(/** @type {number[]} */ cells) {
    const a = actionBox(), b = bounds(cells, { ox: 0, oy: 0 });
    return b.r - b.l <= a.x1 - a.x0 && b.d - b.t <= a.y1 - a.y0;
  }
  /**
   * The view that brings these cells into the action box with the least
   * move from `from` (if they don't fit, the last one centred), kept on the
   * board. Zoomed out, where the board fits on screen, it never moves.
   * @param {number[]} cells @param {{ ox: number, oy: number }} from
   */
  function viewFor(cells, from) {
    const a = actionBox(), b = bounds(cells, from);
    let dx, dy;
    if (b.r - b.l > a.x1 - a.x0 || b.d - b.t > a.y1 - a.y0) {
      const c = bounds(cells.slice(-1), from);
      dx = (a.x0 + a.x1) / 2 - c.l; dy = (a.y0 + a.y1) / 2 - c.t;
    } else {
      dx = b.l < a.x0 ? a.x0 - b.l : b.r > a.x1 ? a.x1 - b.r : 0;
      dy = b.t < a.y0 ? a.y0 - b.t : b.d > a.y1 ? a.y1 - b.d : 0;
    }
    return clamped(from.ox + dx, from.oy + dy);
  }
  /**
   * Glide the view to `to`, starting at t0 (from wherever it is then) and
   * easing over `dur` ms. With reduced motion it jumps there at t0.
   */
  function glide(/** @type {{ ox: number, oy: number }} */ to, /** @type {number} */ t0, /** @type {number} */ dur) { glider = { from: null, to, t0, dur }; }
  /** Move the view along its glide, at the start of a frame. */
  function stepGlide(/** @type {number} */ now) {
    if (!glider || now < glider.t0) return;
    if (!glider.from) glider.from = { ox, oy };
    const u = reduced || glider.dur <= 0 ? 1 : Math.min(1, (now - glider.t0) / glider.dur), e = u * u * (3 - 2 * u);
    ox = glider.from.ox + (glider.to.ox - glider.from.ox) * e;
    oy = glider.from.oy + (glider.to.oy - glider.from.oy) * e;
    clamp();
    if (u >= 1) glider = null;
  }

  /**
   * Start a game at the comfortable zoom (the step nearest a hex radius of
   * `s`), at the bottom of the board where the player starts, centred
   * across on `cells` (its squad).
   * @param {number} [s] @param {number[]} [cells]
   */
  function home(s = BASE_SIZE, cells = []) {
    if (!L) return;
    k = zf = Math.max(minK(), Math.min(maxK(), kFor(s)));
    const mx = cells.length ? cells.reduce((sum, c) => sum + centres[c][0], 0) / cells.length : L.W / 2;
    ox = cw / 2 - mx * scale();
    oy = area.top + viewH() - L.H * scale();
    clamp();
  }

  /** The camera as it is: zoom step and where the board's corner sits. */
  const camera = () => ({ k, ox, oy });
  /** Put the camera somewhere (a zoom between steps draws the art unevenly, for a moment in a zoom). */
  function setCamera(/** @type {{ k: number, ox: number, oy: number }} */ c) { glider = null; k = c.k; zf = Math.round(c.k); ox = c.ox; oy = c.oy; clamp(); }
  /** The whole board in view, centred. */
  function overview() {
    if (!L) return camera();
    k = Math.min(((cw - 8) * dpr) / L.W, ((viewH() - 8) * dpr) / L.H); // the exact fit: the drop is worth the uneven pixels
    zf = Math.round(k);
    clamp();
    return camera();
  }
  /**
   * A camera part way (u, 0–1) through a zoom from `a` to `b`: the zoom
   * eases, evenly in proportion (so it doesn't rush the last steps), and the
   * board point in the middle of the view moves with it. In between whole
   * steps the art's pixels come out uneven, for the moment the zoom takes.
   * @param {{ k: number, ox: number, oy: number }} a @param {{ k: number, ox: number, oy: number }} b @param {number} u
   */
  function cameraBetween(a, b, u) {
    const w = u * u * (3 - 2 * u), mx = cw / 2, my = area.top + viewH() / 2, kk = a.k * Math.pow(b.k / a.k, w);
    const pa = [(mx - a.ox) * dpr / a.k, (my - a.oy) * dpr / a.k], pb = [(mx - b.ox) * dpr / b.k, (my - b.oy) * dpr / b.k];
    const px = pa[0] + (pb[0] - pa[0]) * w, py = pa[1] + (pb[1] - pa[1]) * w;
    return { k: kk, ox: mx - (px * kk) / dpr, oy: my - (py * kk) / dpr };
  }

  /** The player moving the view: this also stops any glide. */
  function pan(/** @type {number} */ dx, /** @type {number} */ dy) { glider = null; ox += dx; oy += dy; clamp(); }

  /** Zoom by factor f about a screen point; the view steps when the asked-for zoom passes halfway to the next step. */
  function zoom(/** @type {number} */ f, /** @type {number} */ px, /** @type {number} */ py) {
    glider = null;
    const lo = minK(), hi = maxK();
    zf = Math.max(lo - 0.45, Math.min(hi + 0.45, zf * f));
    const nk = Math.max(lo, Math.min(hi, Math.round(zf)));
    if (nk === k) return;
    ox = px - ((px - ox) * nk) / k;
    oy = py - ((py - oy) * nk) / k;
    k = nk;
    clamp();
  }

  /**
   * Scroll so a cell is in view (centred if it's off screen or near an
   * edge). The player asked for it, so any glide under way stops.
   */
  function reveal(/** @type {number} */ cell) {
    glider = null;
    const [x, y] = toScreen(cell);
    const m = HW * scale() * 1.5;
    if (x < m || x > cw - m || y < area.top + m || y > ch - area.bottom - m) {
      ox += cw / 2 - x;
      oy += area.top + viewH() / 2 - y;
      clamp();
    }
  }

  /** Where the board's corner lands, in whole device pixels (so the art stays on the pixel grid). */
  const devX = () => Math.round(ox * dpr), devY = () => Math.round(oy * dpr);
  /** Screen (CSS px) position of a board pixel's middle. */
  const bpToScreen = (/** @type {number} */ x, /** @type {number} */ y) => [(devX() + (x + 0.5) * k) / dpr, (devY() + (y + 0.5) * k) / dpr];
  /** Screen (CSS px) position of a cell's centre. */
  function toScreen(/** @type {number} */ cell) {
    const [x, y] = centres[cell];
    return bpToScreen(x, y);
  }
  /** Board pixel under a screen point. */
  const screenToBp = (/** @type {number} */ px, /** @type {number} */ py) => [(px * dpr - devX()) / k, (py * dpr - devY()) / k];
  /** Cell under a screen point, or -1. */
  function cellAtPoint(/** @type {number} */ px, /** @type {number} */ py) {
    if (!L) return -1;
    const [x, y] = screenToBp(px, py);
    return cellAtPixel(L, x, y);
  }

  // ---- Pixel drawing on the board canvas ----

  const dot = (/** @type {number} */ x, /** @type {number} */ y) => b.fillRect(x, y, 1, 1);

  /** A line one pixel wide, optionally dashed, with a dark pixel under each one so it reads on any ground. */
  function line(/** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1, /** @type {string} */ col, on = 0, off = 0, from = 0, to = 1) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    const s0 = Math.round(n * from), s1 = Math.round(n * to);
    /** @type {[number, number][]} */ const pts = [];
    for (let s = s0; s <= s1; s++) {
      if (on && s % (on + off) >= on) continue;
      pts.push([Math.round(x0 + ((x1 - x0) * s) / n), Math.round(y0 + ((y1 - y0) * s) / n)]);
    }
    b.fillStyle = pal.out;
    for (const [x, y] of pts) dot(x, y + 1);
    b.fillStyle = col;
    for (const [x, y] of pts) dot(x, y);
  }

  /** Fill a cell's hex. */
  function fillHex(/** @type {number} */ cell, /** @type {string} */ style) {
    if (!L) return;
    const x = L.ox[cell], y = L.oy[cell];
    b.fillStyle = style;
    for (let r = 0; r < HH; r++) b.fillRect(x + HW / 2 - HALF[r], y + r, 2 * HALF[r], 1);
  }

  /** A ring of pixels: a circle of radius r (whole pixels). */
  function ring(/** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ r, /** @type {string} */ col, gap = 0) {
    b.fillStyle = col;
    const n = Math.ceil(2 * Math.PI * r);
    for (let s = 0; s < n; s++) {
      if (gap && s % (2 * gap) >= gap) continue;
      const a = (s / n) * 2 * Math.PI;
      dot(Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a)));
    }
  }

  /** A bomb's crosshair: a ring and four ticks. */
  function crosshair(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ col) {
    ring(x, y, 6, pal.out);
    ring(x, y - 1, 6, col);
    b.fillStyle = col;
    b.fillRect(x - 10, y - 1, 4, 1); b.fillRect(x + 7, y - 1, 4, 1);
    b.fillRect(x, y - 11, 1, 4); b.fillRect(x, y + 6, 1, 4);
  }

  /**
   * A sprite as a canvas: its colours from the world's palette, the enemy's
   * team colours swapped in, mirrored when it faces left (side 1 does unless
   * told otherwise), and optionally a one-pixel outline round it (the halo
   * that keeps a figure readable on busy ground). `white` is a hit's flash:
   * everything but the outline in white.
   * `fade` (1–3) dithers it away, anchored to its own pixels.
   * @param {string} name @param {{ side?: number, mirror?: boolean, halo?: string, white?: boolean, fade?: number }} [o]
   */
  function spriteCanvas(name, o = {}) {
    const flip = o.mirror ?? o.side === 1;
    const id = `${name}|${o.side ?? 0}|${flip ? 1 : 0}|${o.halo ?? ''}|${o.white ? 1 : 0}|${o.fade ?? 0}`;
    let c = sprites.get(id);
    if (c) return c;
    const s = SPRITES[name], m = o.halo ? 1 : 0, w = s.w + 2 * m, h = s.h + 2 * m;
    const keys = /** @type {string[]} */ (new Array(w * h).fill(''));
    const on = (/** @type {number} */ r, /** @type {number} */ c2) => r >= 0 && c2 >= 0 && r < s.h && c2 < s.w && s.rows[r][flip ? s.w - 1 - c2 : c2] !== '.';
    for (let r = -m; r < s.h + m; r++) for (let c2 = -m; c2 < s.w + m; c2++) {
      const p = (r + m) * w + c2 + m;
      if (on(r, c2)) {
        let key = s.legend[s.rows[r][flip ? s.w - 1 - c2 : c2]];
        if (o.side === 1) key = /** @type {Record<string, string>} */ (ENEMY)[key] ?? key;
        keys[p] = o.white && key !== 'out' ? 'x4' : key;
      } else if (o.halo && (on(r - 1, c2) || on(r + 1, c2) || on(r, c2 - 1) || on(r, c2 + 1))) keys[p] = o.white ? 'x4' : o.halo;
      if (o.fade && dropped(c2 + m, r + m, o.fade)) keys[p] = '';
    }
    c = paint(keys, w, h, pal);
    sprites.set(id, c);
    return c;
  }

  // ---- Layers ----

  /** Cache a full-board layer while its input stays the same. */
  function layer(/** @type {{ key: unknown, canvas: HTMLCanvasElement } | null} */ cached, /** @type {unknown} */ key, /** @type {() => void} */ draw) {
    if (cached && cached.key === key) return cached;
    const c = cached?.canvas ?? document.createElement('canvas');
    if (L) {
      c.width = L.W; c.height = L.H; // also clears it
      b = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
      try { draw(); } finally { b = boardCtx; }
    }
    return { key, canvas: c };
  }

  /** What the selection can see: lighter in sight, darker out of it. */
  function sightCanvas(/** @type {Uint8Array} */ sight) {
    sightLayer = layer(sightLayer, sight, () => {
      if (!game) return;
      for (let i = 0; i < game.grid.N; i++) fillHex(i, sight[i] ? 'rgba(170,210,255,0.16)' : 'rgba(4,4,12,0.38)');
    });
    return sightLayer.canvas;
  }

  /**
   * The outer edge of the selection's move range: every pixel of a reachable
   * cell that touches one out of reach. Out-of-reach cells the range
   * surrounds (a friendly trooper's cell, a boulder) count as inside.
   */
  function reachCanvas(/** @type {Int32Array} */ reach, /** @type {Int32Array|null|undefined} */ alt) {
    reachLayer = layer(reachLayer, `${reach.join()}|${alt ? alt.join() : ''}`, () => {
      if (alt) reachEdge(alt, true);
      reachEdge(reach, false);
    });
    return reachLayer.canvas;
  }
  function reachEdge(/** @type {Int32Array} */ reach, /** @type {boolean} */ alt) {
    if (!game || !L) return;
    const N = game.grid.N, nbr = game.grid.nbr;
    const outside = new Uint8Array(N);
    const stack = [];
    for (let i = 0; i < N; i++) {
      if (reach[i] >= 0) continue;
      for (let j = 0; j < 6; j++) if (nbr[i * 6 + j] < 0) { outside[i] = 1; stack.push(i); break; }
    }
    while (stack.length) {
      const i = /** @type {number} */ (stack.pop());
      for (let j = 0; j < 6; j++) {
        const c = nbr[i * 6 + j];
        if (c >= 0 && !outside[c] && reach[c] < 0) { outside[c] = 1; stack.push(c); }
      }
    }
    const { W, cellAt } = L;
    const inside = (/** @type {number} */ c) => c >= 0 && !outside[c];
    b.fillStyle = alt ? 'rgba(159,232,255,0.55)' : pal.cy;
    for (let i = 0; i < N; i++) {
      if (!inside(i)) continue;
      const x0 = L.ox[i], y0 = L.oy[i];
      for (let r = 0; r < HH; r++) for (let x = x0 + HW / 2 - HALF[r]; x < x0 + HW / 2 + HALF[r]; x++) {
        const y = y0 + r, p = y * W + x;
        if (inside(cellAt[p - 1]) && inside(cellAt[p + 1]) && inside(cellAt[p - W]) && inside(cellAt[p + W])) continue;
        if (alt && (x + y) & 1) continue;
        dot(x, y);
      }
    }
  }

  // ---- Scene parts ----

  /** A site for an owner and frame (4: all lit), painted once. */
  function siteCanvas(/** @type {number} */ owner, /** @type {number} */ frame) {
    const id = `${owner}|${frame}`;
    let c = sites.get(id);
    if (!c) { const k = siteKeys(frame, owner); c = paint(k.buf, k.w, k.h, pal); sites.set(id, c); }
    return c;
  }
  /** A capture flare's step for the side taking it, painted once. */
  function flareCanvas(/** @type {number} */ owner, /** @type {number} */ step) {
    const id = `flare|${owner}|${step}`;
    let c = sites.get(id);
    if (!c) { const k = flareKeys(step, owner); c = paint(k.buf, k.w, k.h, pal); sites.set(id, c); }
    return c;
  }

  /**
   * The victory sites, in their owners' colours. A site being taken flares
   * (FLARE_MS), even while the beacons hold still: white for a moment, then
   * everything lit in the new holder's colour with a ring spreading from the
   * pad and a column of light. With reduced motion, the ring and column
   * appear in the new colour and hold, without the white or the spreading.
   */
  function drawSites(/** @type {Scene} */ scene, /** @type {number} */ now) {
    if (!game || !L) return;
    const frame = scene.still ? 3 : Math.floor(now / BEACON_MS) & 3;
    game.victory.forEach((v, n) => {
      const [cx, cy] = centres[v.cell], f = flares.get(v.cell), dt = f ? now - f.t0 : -1;
      let owner = scene.owners[n] ?? v.owner, fr = frame, step = -1;
      if (f && dt >= FLARE_MS) flares.delete(v.cell);
      else if (f && dt >= 0) {
        step = FLARE_STEPS.findIndex((end) => dt < end);
        owner = !reduced && step === 0 ? -1 : f.owner;
        fr = reduced || step < 3 ? 4 : frame;
      }
      b.drawImage(siteCanvas(owner, fr), cx - siteAt.ax, cy - siteAt.ay);
      if (f && step >= 0) b.drawImage(flareCanvas(f.owner, reduced ? 1 : step), cx - flareAt.ax, cy - flareAt.ay);
    });
  }

  /**
   * Heavy marks (plotted orders): pixels in their colours, a dark outline
   * round them and a shadow below, so they read over busy terrain.
   * @param {[number, number, string][]} px
   */
  function heavy(px) {
    if (!L) return;
    const W = L.W, inSet = new Set(px.map(([x, y]) => y * W + x)), dark = new Set();
    for (const [x, y] of px) {
      for (const [dx, dy] of [[1, 2], [0, 2], [1, 1]]) dark.add((y + dy) * W + x + dx); // the shadow
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) dark.add((y + dy) * W + x + dx); // the outline
    }
    b.fillStyle = pal.out;
    for (const p of dark) if (!inSet.has(p)) dot(p % W, Math.floor(p / W));
    for (const [x, y, k] of px) { b.fillStyle = pal[k]; dot(x, y); }
  }

  /** A heavy line's pixels: two wide, the upper (or left) row light; dashed with on/off. */
  function thick(/** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1, /** @type {string} */ light, /** @type {string} */ dark, on = 0, off = 0) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1), steep = Math.abs(y1 - y0) > Math.abs(x1 - x0);
    /** @type {[number, number, string][]} */ const out = [];
    for (let s = 0; s <= n; s++) {
      if (on && s % (on + off) >= on) continue;
      const x = Math.round(x0 + ((x1 - x0) * s) / n), y = Math.round(y0 + ((y1 - y0) * s) / n);
      out.push([x, y, light], steep ? [x + 1, y, dark] : [x, y + 1, dark]);
    }
    return out;
  }

  /** A heavy dashed ring round (x, y), two wide like the lines. */
  function thickRing(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ light, /** @type {string} */ dark) {
    /** @type {[number, number, string][]} */ const out = [];
    for (let dy = -10; dy <= 10; dy++) for (let dx = -10; dx <= 10; dx++) {
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 7.5 || d >= 9.5) continue;
      const seg = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * 12);
      if (seg & 1) continue; // six dashes
      out.push([x + dx, y + dy, d < 8.5 ? light : dark]);
    }
    return out;
  }

  /**
   * The plotted orders' pixel art, cached: drawn again only when the orders,
   * the selection or the targets' hexes change, since the heavy lines take
   * real work. Their labels are queued every frame (planLabels).
   */
  /** The hex a plotted shot is aimed at, or -1. */
  const targetCell = (/** @type {Scene['plans'][number]} */ x) => x.target ?? (game && x.d.target >= 0 ? game.troopers[x.d.target].cell : -1);
  function planCanvas(/** @type {Scene} */ scene) {
    const key = JSON.stringify(scene.plans.map((x) => [x.from, x.side, x.selected, x.air, x.d,
      targetCell(x)]));
    planLayer = layer(planLayer, key, () => drawPlans(scene));
    return planLayer.canvas;
  }

  /** The plotted orders' labels: shots and bombs. */
  function planLabels(/** @type {Scene} */ scene) {
    if (!game) return;
    for (const x of scene.plans) {
      const { d, selected } = x;
      const a = selected ? 1 : 0.6;
      if (d.fire > 0 && d.target >= 0) { const [bx, by] = centres[targetCell(x)]; say(bx + 9, by - 9, String(d.fire), COLORS.fire, a); }
      if ((d.launch ?? 0) > 0 && (d.launchAt ?? -1) >= 0) { const [bx, by] = centres[/** @type {number} */ (d.launchAt)]; say(bx + 9, by + 9, String(d.launch), COLORS.bomb, a); }
    }
  }

  function drawPlans(/** @type {Scene} */ scene) {
    if (!game) return;
    for (const plan of scene.plans) {
      const { from, d, side, selected, air = false } = plan;
      b.globalAlpha = selected ? 1 : 0.6;
      const [light, dark] = side ? ['E3', 'E2'] : ['A3', 'A2'];
      let [x, y] = centres[from];
      if (d.path.length) {
        /** @type {[number, number, string][]} */ const px = [];
        let [px0, py0] = [x, y];
        d.path.forEach((c, i) => {
          const [qx, qy] = centres[c];
          let [ex, ey] = [qx, qy];
          if (i === d.path.length - 1) { // stop at the ring
            const dx = qx - px0, dy = qy - py0, len = Math.sqrt(dx * dx + dy * dy) || 1;
            ex = qx - (dx / len) * 9; ey = qy - (dy / len) * 9;
          }
          px.push(...thick(px0, py0, ex, ey, light, dark));
          [px0, py0] = [qx, qy];
        });
        [x, y] = [px0, py0];
        px.push(...thickRing(x, y - 1, light, dark));
        heavy(px);
      }
      const endAir = d.air ?? air;
      if (endAir !== air) b.drawImage(spriteCanvas(endAir ? 'arrow' : 'arrowDown', { side, mirror: false }), x - 15, y + 6);
      if (d.overwatch > 0) { // brackets either side
        b.fillStyle = COLORS.watch;
        for (const sx of [-1, 1]) { b.fillRect(x + sx * 11, y - 5, 1, 10); b.fillRect(x + sx * 11 - (sx > 0 ? 2 : 0), y - 5, 3, 1); b.fillRect(x + sx * 11 - (sx > 0 ? 2 : 0), y + 4, 3, 1); }
      }
      if (d.fire > 0 && d.target >= 0) {
        const [ax, ay] = centres[from], [bx, by] = centres[targetCell(plan)];
        heavy(thick(ax, ay - 4, bx, by - 4, 'fo', 'x1', 4, 3));
      }
      if ((d.launch ?? 0) > 0 && (d.launchAt ?? -1) >= 0) {
        const [ax, ay] = centres[from], [bx, by] = centres[/** @type {number} */ (d.launchAt)];
        const mx = (ax + bx) / 2, my = Math.min(ay, by) - 48;
        let [px, py] = [ax, ay];
        for (let t = 1; t <= 16; t++) {
          const u = t / 16, qx = (1 - u) * (1 - u) * ax + 2 * (1 - u) * u * mx + u * u * bx, qy = (1 - u) * (1 - u) * ay + 2 * (1 - u) * u * my + u * u * by;
          if (t & 1) line(px, py, qx, qy, COLORS.bomb);
          [px, py] = [qx, qy];
        }
        crosshair(bx, by, COLORS.bomb);
      }
      b.globalAlpha = 1;
    }
  }

  /** The base under a figure: a dark oval with a team-coloured rim (none for a flyer: it's the shadow). */
  function base(/** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ side, /** @type {boolean} */ flying) {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -8; dx <= 8; dx++) {
      const e = (dx * dx) / 64 + (dy * dy) / 6.25;
      if (e > 1) continue;
      b.fillStyle = e > 0.55 && !flying ? pal[side ? 'E2' : 'A2'] : pal.out;
      dot(cx + dx, cy + dy);
    }
  }

  /** A figure's sprite name, and its top-left corner when standing at (cx, cy) raised by `lift`. */
  function figure(/** @type {string} */ name, /** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ lift, /** @type {boolean} */ left) {
    const s = SPRITES[name] ?? SPRITES.terrans, ax = s.ax ?? s.w >> 1;
    return { s, sx: cx - (left ? s.w - ax : ax), sy: cy - s.h + 9 - lift };
  }

  /** The fallen, under everyone: the last to fall in a hex is the one drawn. */
  function drawBodies(/** @type {Scene} */ scene) {
    if (!game || !scene.bodies) return;
    /** @type {Map<number, number>} */ const last = new Map();
    for (const d of scene.bodies) last.set(d.cell, d.id);
    for (const [cell, id] of last) {
      const t = game.troopers[id], [cx, cy] = centres[cell];
      const { sx, sy } = figure(t.faction + 'D', cx, cy, 0, t.side === 1);
      b.drawImage(spriteCanvas(t.faction + 'D', { side: t.side, halo: t.side ? 'HE' : 'HA' }), sx - 1, sy - 1);
    }
  }

  /** Whether a hit's flash shows white at this moment: two blinks, or with reduced motion one, a little longer. */
  const flashing = (/** @type {number} */ dt) => (reduced ? dt >= 0 && dt < 90 : (dt >= 0 && dt < 60) || (dt >= 120 && dt < 180));

  /** Troopers still in the opening drop this frame, drawn on their own layer after the board. @type {Piece[]} */
  let dropping = [];

  function drawPieces(/** @type {Piece[]} */ pieces, /** @type {Scene} */ scene, /** @type {number} */ now) {
    for (const p of [...pieces].sort((a, z) => a.y - z.y)) {
      if (p.drop !== undefined) { dropping.push(p); continue; }
      const cx = Math.round(p.x), cy = Math.round(p.y), lift = Math.round(p.air * 8);
      const turn = turns.get(p.cell), left = turn && now < turn.until ? turn.dir < 0 : p.side === 1;
      const white = !!hits.get(p.cell)?.some((at) => flashing(now - at)) || (p.dying !== undefined && p.dying < FALL_WHITE && flashing(p.dying));
      const halo = p.side ? 'HE' : 'HA';
      b.globalAlpha = p.dim ? 0.45 : 1;
      if (p.dying !== undefined && p.dying >= FALL_KNEEL) { // fallen: drawn as a body, no base or bar
        const { sx, sy } = figure(p.faction + 'D', cx, cy, 0, left);
        b.drawImage(spriteCanvas(p.faction + 'D', { side: p.side, mirror: left, halo }), sx - 1, sy - 1);
        b.globalAlpha = 1;
        continue;
      }
      base(cx, cy + 8, p.side, lift > 0);
      if (p.selected) { b.fillStyle = pal.cy; b.fillRect(cx - 9, cy + 11, 19, 1); }
      let name = p.leader && SPRITES[p.faction + 'L'] ? p.faction + 'L' : p.faction;
      if (p.dying !== undefined && p.dying >= FALL_WHITE) name = p.faction + 'K';
      else if (p.faction === 'vell' && !scene.still) name = ['vell', 'vellW1', 'vell', 'vellW3'][Math.floor((now + p.id * 397) / WOBBLE_MS) & 3];
      const flame = spriteCanvas(!scene.still && Math.floor(now / FLAME_MS) & 1 ? 'flame1' : 'flame');
      if (p.faction === 'vell' && p.count > 1 && p.dying === undefined) { // a swarm: small figures, two or three
        for (const [dx, dy] of SWARM[Math.min(3, p.count)]) {
          const { s, sx, sy } = figure('vellS', cx + dx, cy + dy, lift, left);
          if (lift > 0) b.drawImage(flame, cx + dx - 3, sy + s.h - 1);
          b.drawImage(spriteCanvas('vellS', { side: p.side, mirror: left, halo, white }), sx - 1, sy - 4);
        }
      } else {
        const { s, sx, sy } = figure(name, cx, cy, lift, left);
        if (lift > 0) b.drawImage(flame, cx - 3, sy + s.h - 1);
        b.drawImage(spriteCanvas(name, { side: p.side, mirror: left, halo, white }), sx - 1, sy - 1);
        if (p.count > 1) say(cx + 11, cy - 14 - lift, `×${p.count}`, COLORS.text, b.globalAlpha);
      }
      // a bar under the feet, only when hurt
      const left2 = Math.max(0, p.pool - p.shock);
      if (left2 < p.pool) {
        const frac = left2 / p.pool, n = left2 > 0 ? Math.max(1, Math.round((17 * left2) / p.pool)) : 0;
        b.fillStyle = pal.out; b.fillRect(cx - 9, cy + 12, 19, 4);
        b.fillStyle = pal.g1; b.fillRect(cx - 8, cy + 13, 17, 2);
        b.fillStyle = frac > 0.5 ? pal.hp : frac > 0.25 ? pal.hl : pal.hd; b.fillRect(cx - 8, cy + 13, n, 2);
      }
      if (p.done) { // a tick, low on the right
        b.fillStyle = pal.out; for (const [dx, dy] of [[0, 1], [1, 2], [2, 1], [3, 0], [4, -1]]) b.fillRect(cx + 8 + dx, cy + 3 + dy, 1, 2);
        b.fillStyle = pal.hp; for (const [dx, dy] of [[0, 1], [1, 2], [2, 1], [3, 0], [4, -1]]) dot(cx + 8 + dx, cy + 3 + dy);
      }
      b.globalAlpha = 1;
    }
  }

  /**
   * A trooper in the opening drop. It falls from DROP_H above its hex, fast
   * at first and slowing all the way down, dithering in from nothing over the
   * first half (so nothing shows above the board's edge) with a streak above
   * it while it's fast. Its shadow grows under the hex as it nears, and its
   * jets light for the last part. A flyer (the Vell) stops at flying height.
   */
  /** @returns {[number, number, number, number] | null} the board rectangle it drew in (x, y, w, h), streak and jets included */
  function drawDropping(/** @type {Piece} */ p, /** @type {number} */ now) {
    const u = /** @type {number} */ (p.drop);
    if (u <= 0) return null;
    const cx = Math.round(p.x), cy = Math.round(p.y), lift = Math.round(p.air * 8 + DROP_H * (1 - u) * (1 - u));
    const fade = u < 0.3 ? 3 - Math.floor(u / 0.1) : 0, left = p.side === 1, halo = p.side ? 'HE' : 'HA';
    const name = p.leader && SPRITES[p.faction + 'L'] ? p.faction + 'L' : p.faction;
    const { s, sx, sy } = figure(name, cx, cy, lift, left);
    if (u > 0.25) { // the shadow on the board, growing as it nears
      const w = Math.round(3 + 5 * u), hh = u > 0.7 ? 2 : 1;
      boardCtx.fillStyle = pal.out;
      for (let dy = -hh; dy <= hh; dy++) for (let dx = -w; dx <= w; dx++) if ((dx * dx) / (w * w) + (dy * dy) / (hh * hh + 0.25) <= 1) boardCtx.fillRect(cx + dx, cy + 8 + dy, 1, 1);
    }
    if (u < DROP_BURN) { // the streak: a dithered trail above it, as long as it's fast
      const len = Math.round(28 * (1 - u / DROP_BURN)), x = cx;
      for (let i = 2; i < len; i++) {
        const y = sy - i;
        if (dropped(x, y, Math.min(3, Math.floor((i / len) * 4)))) continue;
        b.fillStyle = pal[i < len / 3 ? (p.side ? 'E3' : 'A3') : 'x1']; dot(x, y);
      }
    }
    if (u >= DROP_BURN) {
      const flame = spriteCanvas(Math.floor(now / 60) & 1 ? 'flame1' : 'flame');
      b.drawImage(flame, cx - 3, sy + s.h - 1);
      if (u < 0.92) b.drawImage(flame, cx - 3, sy + s.h + 2); // a longer burn while braking hard
    }
    b.drawImage(spriteCanvas(name, { side: p.side, mirror: left, halo, fade }), sx - 1, sy - 1);
    return [sx - 2, sy - 30, s.w + 4, s.h + 42];
  }

  function drawAim(/** @type {Scene} */ scene) {
    if (!scene.aim) return;
    for (const c of scene.aim.cells) fillHex(c, c === scene.aim.cell ? 'rgba(196,125,255,0.5)' : 'rgba(196,125,255,0.25)');
  }

  /** The selected trooper's plotted destination: its cost/sight label above the cell. */
  function drawDest(/** @type {Scene} */ scene) {
    const d = scene.dest;
    if (!d) return;
    const [x, y] = centres[d.cell];
    say(x, y - 18, d.label, COLORS.text);
  }

  /** Queue a label at a board pixel, drawn over the board at screen resolution in a dark box. */
  function say(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ s, /** @type {string} */ col, alpha = 1) {
    const [sx, sy] = bpToScreen(x, y);
    texts.push([sx, sy, s, col, alpha, false]);
  }
  /** Queue a playback callout: no box, an outline and a drop shadow. */
  function callout(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ s, /** @type {string} */ col, alpha = 1) {
    const [sx, sy] = bpToScreen(x, y);
    texts.push([sx, sy, s, col, alpha, true]);
  }

  function label(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ s, /** @type {string} */ col, /** @type {boolean} */ bare) {
    const fs = Math.round(Math.max(11, 7 * scale()));
    ctx.font = `${bare ? 700 : 600} ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (bare) {
      const sh = Math.max(1, Math.round(fs / 12)), a = ctx.globalAlpha;
      ctx.fillStyle = COLORS.bg;
      ctx.globalAlpha = a * 0.85; ctx.fillText(s, x + sh, y + 1 + sh);
      ctx.globalAlpha = a; ctx.lineJoin = 'round'; ctx.lineWidth = 2 * sh; ctx.strokeStyle = COLORS.bg; ctx.strokeText(s, x, y + 1);
      ctx.fillStyle = col; ctx.fillText(s, x, y + 1);
      return;
    }
    const w = ctx.measureText(s).width + 8, h = Math.max(14, 9 * scale());
    ctx.fillStyle = 'rgba(7,6,15,0.85)';
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.fillStyle = col;
    ctx.fillText(s, x, y + 1);
  }

  /**
   * The background round the board, filled only outside the board's solid
   * ground (an inner box INSET board pixels in from its edge, past the rim
   * and the hexes' notched edges), since the board covers the rest.
   */
  function drawBackground() {
    if (!L) return;
    const W = canvas.width, H = canvas.height;
    const ix0 = devX() + INSET * k, iy0 = devY() + INSET * k, ix1 = devX() + (L.W - INSET) * k, iy1 = devY() + (L.H - INSET) * k;
    if (ix0 <= 0 && iy0 <= 0 && ix1 >= W && iy1 >= H) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    if (ix1 > ix0 && iy1 > iy0) ctx.rect(ix0, iy0, ix1 - ix0, iy1 - iy0);
    ctx.clip('evenodd');
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  /** @param {Scene} scene @param {number} now */
  function draw(scene, now) {
    stepGlide(now);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!game || !L || !back) { ctx.fillStyle = COLORS.bg; ctx.fillRect(0, 0, canvas.width, canvas.height); return; }
    drawBackground();
    texts = [];
    b.globalAlpha = 1;
    b.clearRect(0, 0, L.W, L.H);
    b.drawImage(back, 0, 0);
    if (scene.sight) b.drawImage(sightCanvas(scene.sight), 0, 0);
    drawSites(scene, now);
    if (scene.reach) b.drawImage(reachCanvas(scene.reach, scene.reachAlt), 0, 0);
    drawBodies(scene);
    drawAim(scene);
    if (scene.plans.length) { b.drawImage(planCanvas(scene), 0, 0); planLabels(scene); }
    byCell = new Map(scene.pieces.map((p) => [p.cell, p]));
    dropping = [];
    drawPieces(scene.pieces, scene, now);
    fx = fx.filter((f) => now - f.t0 < f.life);
    for (const f of fx) if (now >= f.t0) f.draw(Math.min(1, (now - f.t0) / f.life), now - f.t0);
    drawDest(scene);
    ctx.imageSmoothingEnabled = k < 1;
    ctx.drawImage(board, devX(), devY(), L.W * k, L.H * k);
    if (dropping.length) { // each falling trooper's own patch of the layer, copied and cleared: the whole layer every frame cost a slow phone ~12 ms
      /** @type {[number, number, number, number][]} */ const rects = [];
      b = dropCtx;
      b.setTransform(1, 0, 0, 1, 0, DROP_HEAD);
      try { for (const p of dropping) { const r = drawDropping(p, now); if (r) rects.push(r); } } finally { b = boardCtx; }
      dropCtx.setTransform(1, 0, 0, 1, 0, 0);
      // all the copies, then all the clears: clearing between copies made each copy snapshot the whole layer again
      for (const [x, y, w, h] of rects) ctx.drawImage(dropLayer, x, y + DROP_HEAD, w, h, devX() + x * k, devY() + y * k, w * k, h * k);
      for (const [x, y, w, h] of rects) dropCtx.clearRect(x, y + DROP_HEAD, w, h);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const [x, y, s, col, a, bare] of texts) { ctx.globalAlpha = a; label(x, y, s, col, bare); }
    ctx.globalAlpha = 1;
  }

  // ---- Effects for playback ----

  /**
   * A sprite dithered away by `fade` steps (1–3), painted once. The dither
   * is anchored to the sprite's own pixels, so it drifts up with a puff of
   * smoke rather than shimmering against the board.
   */
  function fadedCanvas(/** @type {string} */ name, /** @type {number} */ fade) {
    const id = `${name}|fade${fade}`;
    let c = sprites.get(id);
    if (c) return c;
    const s = SPRITES[name], keys = /** @type {string[]} */ (new Array(s.w * s.h).fill(''));
    for (let r = 0; r < s.h; r++) for (let c2 = 0; c2 < s.w; c2++) {
      const ch = s.rows[r][c2];
      if (ch !== '.' && !dropped(c2, r, fade)) keys[r * s.w + c2] = s.legend[ch];
    }
    c = paint(keys, s.w, s.h, pal);
    sprites.set(id, c);
    return c;
  }

  /** Paste a sprite centred on a board pixel, optionally dithered away (0–4). */
  function centred(/** @type {string} */ name, /** @type {number} */ x, /** @type {number} */ y, fade = 0) {
    if (fade >= 4) return;
    const s = SPRITES[name], x0 = Math.round(x - (s.w - 1) / 2), y0 = Math.round(y - (s.h - 1) / 2);
    b.drawImage(fade ? fadedCanvas(name, fade) : spriteCanvas(name), x0, y0);
  }

  /** Where a hex's figure fires from (just past its muzzle), and which way it faces, at this moment. */
  function muzzle(/** @type {number} */ cell, /** @type {number} */ now) {
    const p = byCell.get(cell), [cx, cy] = centres[cell];
    if (!p) return { x: cx, y: cy - 6 };
    const turn = turns.get(cell), left = turn && now < turn.until ? turn.dir < 0 : p.side === 1;
    const name = p.faction === 'vell' && p.count > 1 ? 'vellS' : p.leader && SPRITES[p.faction + 'L'] ? p.faction + 'L' : p.faction;
    const s = SPRITES[name], row = name === 'vellS' ? 5 : 11, last = s.rows[row].replace(/\.+$/, '').length - 1;
    const { sx, sy } = figure(name, Math.round(p.x), Math.round(p.y), Math.round(p.air * 8), left);
    const col = left ? s.w - 1 - last : last;
    return { x: sx + col + (left ? -1 : 1), y: sy + row + (name === 'vellS' ? -3 : 0), left };
  }
  /** Where a shot at a hex's figure lands: its chest. */
  function chest(/** @type {number} */ cell) {
    const p = byCell.get(cell);
    return p ? [Math.round(p.x), Math.round(p.y) - 4 - Math.round(p.air * 8)] : [centres[cell][0], centres[cell][1] - 4];
  }

  /**
   * A beam from (ax, ay) to (bx, by) at t (0–1 of its life): one pixel wide
   * with a dark outline, it reaches the target over the first 15%, its core
   * pulsing between white and its colour (steady with reduced motion), then
   * dims and dithers out.
   */
  function beam(/** @type {number} */ ax, /** @type {number} */ ay, /** @type {number} */ bx, /** @type {number} */ by, /** @type {number} */ t, /** @type {string[]} */ k2) {
    ax = Math.round(ax); ay = Math.round(ay); bx = Math.round(bx); by = Math.round(by);
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1), reach = Math.min(1, t / 0.15), steep = Math.abs(by - ay) > Math.abs(bx - ax);
    const fade = t > 0.75 ? Math.min(4, 1 + Math.floor((t - 0.75) / 0.07)) : 0;
    const core = t > 0.6 ? k2[0] : !reduced && Math.floor(t * 12) & 1 ? 'x4' : k2[1];
    /** @type {[number, number][]} */ const pts = [];
    for (let s = 0; s <= Math.round(n * reach); s++) {
      const x = Math.round(ax + ((bx - ax) * s) / n), y = Math.round(ay + ((by - ay) * s) / n);
      if (!dropped(x, y, fade)) pts.push([x, y]);
    }
    b.fillStyle = pal.out;
    for (const [x, y] of pts) { if (steep) { dot(x - 1, y); dot(x + 1, y); } else { dot(x, y - 1); dot(x, y + 1); } }
    b.fillStyle = pal[core];
    for (const [x, y] of pts) dot(x, y);
  }

  /** Add a white flash on a hex's figure at a time: several shots at one hex each flash it. */
  const flash = (/** @type {number} */ cell, /** @type {number} */ at) => { const a = hits.get(cell); if (a) a.push(at); else hits.set(cell, [at]); };

  const effects = {
    /**
     * A shot from one hex at another: the shooter turns to face it if it must,
     * a muzzle flash, and a beam in the side's colour that reaches the target
     * after HIT_MS. A hit flashes the target white; a miss is drawn at half
     * strength, passing beside the target and on past it.
     */
    shot(/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ side, /** @type {boolean} */ miss, /** @type {number} */ now) {
      const p = byCell.get(from), [fx0] = centres[from], [tx] = centres[to];
      const facesLeft = p ? p.side === 1 : side === 1;
      if (tx !== fx0 && (tx < fx0) !== facesLeft) turns.set(from, { dir: tx < fx0 ? -1 : 1, until: now + BEAM_MS + 200 });
      if (!miss) flash(to, now + HIT_MS);
      fx.push({ t0: now, life: BEAM_MS + 40, draw: (_, ms) => {
        const m = muzzle(from, now + ms);
        if (ms < 140) {
          const fl = SPRITES[ms < 70 ? 'mflash0' : 'mflash1'];
          b.drawImage(spriteCanvas(ms < 70 ? 'mflash0' : 'mflash1', { mirror: m.left }), m.left ? m.x - fl.w + 1 : m.x, m.y - (fl.h >> 1));
        }
        if (ms < 40) return;
        let [bx, by] = chest(to);
        if (miss) { // half a hex to one side, and on past
          const ux = bx - m.x, uy = by - m.y, ul = Math.sqrt(ux * ux + uy * uy) || 1, sgn = ux >= 0 ? -1 : 1;
          const ex = bx + (uy / ul) * 11 * sgn, ey = by - (ux / ul) * 11 * sgn, dx = ex - m.x, dy = ey - m.y, dl = Math.max(Math.abs(dx), Math.abs(dy)) || 1;
          bx = ex + (dx / dl) * 14; by = ey + (dy / dl) * 14;
          b.globalAlpha = 0.5;
        }
        beam(m.x, m.y, bx, by, (ms - 40) / BEAM_MS, BEAM[side]);
        b.globalAlpha = 1;
      } });
    },
    /** A white flash on whoever's in a hex (a blast's hit). */
    hit(/** @type {number} */ cell, /** @type {number} */ at) { flash(cell, at); },
    /**
     * A callout over a hex: it rises from above the figure's head (`offset`
     * lines higher) and fades. Callouts on one hex stack: each newer one
     * pushes the older ones a line up, easing over CALL_PUSH_MS, so a hex
     * shot several times in a beat shows each hit apart. With reduced
     * motion it appears in place and a push is a step.
     */
    text(/** @type {number} */ cell, /** @type {string} */ s, /** @type {string} */ col, /** @type {number} */ now, offset = 0) {
      const me = { t0: now, offset }, list = calls.get(cell) ?? [];
      let at = list.length;
      while (at > 0 && list[at - 1].t0 > now) at--;
      list.splice(at, 0, me);
      calls.set(cell, list);
      fx.push({ t0: now, life: CALL_MS, draw: (t, ms) => {
        const [x, y] = centres[cell], rise = reduced ? 0 : 1 - (1 - t) * (1 - t), abs = now + ms;
        // the line this one sits on: a line above each newer one showing, working down from the newest
        let above = -Infinity;
        for (let i = list.length - 1; list[i] !== me; i--) {
          const o = list[i];
          if (abs < o.t0 || abs >= o.t0 + CALL_MS) continue;
          // one that appeared with the callout below it pushes at once; a later one eases in
          const u = reduced || list[i - 1].t0 === o.t0 ? 1 : Math.min(1, (abs - o.t0) / CALL_PUSH_MS);
          above = Math.max(o.offset, above) + u * u * (3 - 2 * u);
        }
        const line = Math.max(offset, above);
        callout(x, y - 22 - line * 9 - rise * 12, s, col, t < 0.65 ? 1 : (1 - t) / 0.35);
      } });
    },
    /** A bomb in flight: the shell, blinking (not with reduced motion), with a trail of sparks; the crosshair where it's aimed. */
    arc(/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ now) {
      fx.push({ t0: now, life: 900, draw: (t, ms) => {
        const [ax, ay] = centres[from], [bx, by] = centres[to];
        const mx = (ax + bx) / 2, my = Math.min(ay, by) - 48, u = Math.min(1, t * 1.2);
        const at = (/** @type {number} */ v) => [(1 - v) * (1 - v) * ax + 2 * (1 - v) * v * mx + v * v * bx, (1 - v) * (1 - v) * ay + 2 * (1 - v) * v * my + v * v * by];
        crosshair(bx, by, COLORS.bomb);
        ['x4', 'x3', 'x3', 'x2', 'x2', 'x1'].forEach((key, i) => {
          const v = u - (i + 1) * 0.025;
          if (v <= 0) return;
          const [x, y] = at(v);
          b.fillStyle = pal.out; dot(Math.round(x), Math.round(y) - 5);
          b.fillStyle = pal[key]; dot(Math.round(x), Math.round(y) - 6);
        });
        const [x, y] = at(u);
        centred(!reduced && Math.floor(ms / 120) & 1 ? 'shell1' : 'shell0', x, y - 6);
      } });
    },
    /** A bomb going off: a big boom where it lands, smaller ones round it a beat later, then smoke that drifts up (not with reduced motion) and thins. */
    blast(/** @type {number[]} */ cells, /** @type {number} */ centre, /** @type {number} */ now) {
      fx.push({ t0: now, life: 1500, draw: (_, e) => {
        const drift = reduced ? 0 : 1;
        for (const c of cells) {
          const [x, y] = centres[c];
          if (c === centre) {
            const f = Math.floor(e / 80);
            if (f < 4) centred('boom' + f, x, y - 6);
            else { const pe = e - 320, fade = Math.floor(pe / 220); if (fade < 4) centred('puff', x, y - 10 - drift * Math.floor(pe / 160), fade); }
          } else {
            const delay = 60 + ((c * 37) % 3) * 40, f = Math.floor((e - delay) / 70);
            if (e < delay) continue;
            if (f < 3) centred('boomS' + f, x, y - 2);
            else { const pe = e - delay - 210, fade = Math.floor(pe / 180); if (fade < 4) centred('puffS', x, y - 5 - drift * Math.floor(pe / 200), fade); }
          }
        }
      } });
    },
    /** A bomb that scattered: a trail of dots from where it was aimed to where it landed. */
    arrow(/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ now) {
      fx.push({ t0: now, life: 900, draw: (t) => {
        const [ax, ay] = centres[from], [bx, by] = centres[to];
        const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1), u = Math.min(1, t / 0.35);
        b.globalAlpha = t < 0.7 ? 1 : (1 - t) / 0.3;
        if (t < 0.25) crosshair(ax, ay, COLORS.bomb);
        for (let s = 0; s <= n * u; s += 3) {
          const x = Math.round(ax + ((bx - ax) * s) / n), y = Math.round(ay + ((by - ay) * s) / n);
          b.fillStyle = pal.out; dot(x, y + 1);
          b.fillStyle = COLORS.bomb; dot(x, y);
        }
        b.globalAlpha = 1;
      } });
    },
    /** Dust kicked out either side of a trooper's feet as it lands from the opening drop. */
    dust(/** @type {number} */ cell, /** @type {number} */ at) {
      fx.push({ t0: at, life: 520, draw: (t, ms) => {
        const [x, y] = centres[cell], d = Math.round(3 + 7 * (1 - (1 - t) * (1 - t))), fade = Math.min(4, Math.floor(ms / 130));
        centred('puffS', x - d, y + 6 - (ms > 260 ? 1 : 0), fade);
        centred('puffS', x + d, y + 6 - (ms > 260 ? 1 : 0), fade);
      } });
    },
    /** A victory site taken by `owner` at a time: its flare (the site's colour itself is the scene's owners). */
    capture(/** @type {number} */ cell, /** @type {number} */ owner, /** @type {number} */ at) { flares.set(cell, { owner, t0: at }); },
    clear() { fx = []; hits = new Map(); turns = new Map(); calls = new Map(); flares = new Map(); },
  };

  return {
    setGame, layout, home, pan, zoom, camera, setCamera, overview, cameraBetween, reveal, toScreen, cellAtPoint, draw, effects, fits, viewFor, glide,
    /** Follow the system's reduced-motion setting. */
    set reducedMotion(/** @type {boolean} */ v) { reduced = v; },
    get reducedMotion() { return reduced; },
    /** Where the board's corner is on screen, in CSS px: to plan glides from and come back to. */
    view: () => ({ ox, oy }),
    /** The hex radius on screen, in CSS px. */
    get size() { return (HW / Math.sqrt(3)) * scale(); },
    get centres() { return centres; },
    get world() { return world; },
  };
}
