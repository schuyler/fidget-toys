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
import { backdropKeys, siteKeys } from './backdrop.js';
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

/**
 * A trooper (or a swarm) as drawn. x, y are board pixels (renderer.centres).
 * `air` is how far up it is, 0 (on the ground) to 1 (flying): drawn raised,
 * with a shadow on the ground under it.
 * @typedef {{ id: number, x: number, y: number, side: number, faction: string, shock: number, pool: number,
 *   leader: boolean, count: number, air: number, dim?: boolean, selected?: boolean, done?: boolean }} Piece
 */

/**
 * What main wants drawn this frame.
 * @typedef {Object} Scene
 * @property {Piece[]} pieces
 * @property {number[]} owners             victory owner by index
 * @property {Int32Array|null} reach       move cost per cell for the selection, -1 = out of reach
 * @property {Int32Array|null} [reachAlt]  the same at the other height it could end at (dashed)
 * @property {Uint8Array|null} sight       1 = in sight from the selection's cell
 * @property {{ from: number, d: Order, side: number, selected: boolean, air?: boolean }[]} plans  plotted orders to draw (air: the unit is flying now)
 * @property {{ cell: number, cells: number[] } | null} aim   bomb footprint under the finger
 * @property {{ cell: number, label: string } | null} [dest]  the selected trooper's plotted destination and its cost/sight label
 * @property {boolean} [still]             hold the beacons' animation (during playback)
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

/** The hex's outline, as pixel offsets from its top-left corner. */
const HEX_EDGE = (() => {
  /** @type {[number, number][]} */ const out = [];
  const inHex = (/** @type {number} */ x, /** @type {number} */ y) => y >= 0 && y < HH && x >= HW / 2 - HALF[y] && x < HW / 2 + HALF[y];
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
    if (inHex(x, y) && (!inHex(x - 1, y) || !inHex(x + 1, y) || !inHex(x, y - 1) || !inHex(x, y + 1))) out.push([x, y]);
  }
  return out;
})();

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
  /** @type {{ t0: number, life: number, draw: (k: number) => void }[]} */
  let fx = [];
  /** Text to draw over the board this frame, at screen resolution. @type {[number, number, string, string, number][]} */
  let texts = [];

  // The board canvas, at native resolution, and the cached layers on it.
  const board = document.createElement('canvas');
  const boardCtx = /** @type {CanvasRenderingContext2D} */ (board.getContext('2d'));
  /** The context the pixel helpers draw on: the board, or a layer being cached. */
  let b = boardCtx;
  /** @type {HTMLCanvasElement|null} */ let back = null;
  /** @type {HTMLCanvasElement[]} */ let sites = [];
  /** Where a site's box sits relative to its cell's centre. */
  let siteAt = { ax: 0, ay: 0 };
  /** @type {Map<string, HTMLCanvasElement>} */ const sprites = new Map();
  /** @type {{ key: unknown, canvas: HTMLCanvasElement } | null} */ let sightLayer = null;
  /** @type {{ key: unknown, canvas: HTMLCanvasElement } | null} */ let reachLayer = null;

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
    back = paint(backdropKeys(g, L, world), L.W, L.H, pal);
    sites = [0, 1, 2, 3].map((f) => { const s = siteKeys(f); siteAt = s; return paint(s.buf, s.w, s.h, pal); });
    sprites.clear();
    sightLayer = reachLayer = null;
    fx = [];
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
    const bw = L.W * scale(), bh = L.H * scale(), vh = viewH();
    ox = bw <= cw ? (cw - bw) / 2 : Math.min(0, Math.max(cw - bw, ox));
    oy = bh <= vh ? area.top + (vh - bh) / 2 : Math.min(area.top, Math.max(area.top + vh - bh, oy));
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

  function pan(/** @type {number} */ dx, /** @type {number} */ dy) { ox += dx; oy += dy; clamp(); }

  /** Zoom by factor f about a screen point; the view steps when the asked-for zoom passes halfway to the next step. */
  function zoom(/** @type {number} */ f, /** @type {number} */ px, /** @type {number} */ py) {
    const lo = minK(), hi = maxK();
    zf = Math.max(lo - 0.45, Math.min(hi + 0.45, zf * f));
    const nk = Math.max(lo, Math.min(hi, Math.round(zf)));
    if (nk === k) return;
    ox = px - ((px - ox) * nk) / k;
    oy = py - ((py - oy) * nk) / k;
    k = nk;
    clamp();
  }

  /** Scroll so a cell is in view (centred if it's off screen or near an edge). */
  function reveal(/** @type {number} */ cell) {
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

  /** A cell's outline. */
  function edgeHex(/** @type {number} */ cell, /** @type {string} */ col, every = 1) {
    if (!L) return;
    const x = L.ox[cell], y = L.oy[cell];
    b.fillStyle = col;
    HEX_EDGE.forEach(([dx, dy], j) => { if (j % every === 0) dot(x + dx, y + dy); });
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
   * team colours swapped in and mirrored, and optionally a one-pixel outline
   * round it (the halo that keeps a figure readable on busy ground).
   * @param {string} name @param {{ side?: number, halo?: string, glow?: boolean }} [o]
   */
  function spriteCanvas(name, o = {}) {
    const id = `${name}|${o.side ?? 0}|${o.halo ?? ''}|${o.glow ? 1 : 0}`;
    let c = sprites.get(id);
    if (c) return c;
    const s = SPRITES[name], m = o.halo ? 1 : 0, w = s.w + 2 * m, h = s.h + 2 * m, flip = o.side === 1;
    const keys = /** @type {string[]} */ (new Array(w * h).fill(''));
    const on = (/** @type {number} */ r, /** @type {number} */ c2) => r >= 0 && c2 >= 0 && r < s.h && c2 < s.w && s.rows[r][flip ? s.w - 1 - c2 : c2] !== '.';
    for (let r = -m; r < s.h + m; r++) for (let c2 = -m; c2 < s.w + m; c2++) {
      const p = (r + m) * w + c2 + m;
      if (on(r, c2)) {
        let key = s.legend[s.rows[r][flip ? s.w - 1 - c2 : c2]];
        if (o.side === 1) key = /** @type {Record<string, string>} */ (ENEMY)[key] ?? key;
        keys[p] = key;
      } else if (o.halo && (on(r - 1, c2) || on(r + 1, c2) || on(r, c2 - 1) || on(r, c2 + 1))) keys[p] = o.halo;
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

  function drawSites(/** @type {Scene} */ scene, /** @type {number} */ now) {
    if (!game || !L) return;
    const frame = scene.still ? 3 : Math.floor(now / BEACON_MS) & 3;
    const s = siteAt;
    game.victory.forEach((v, n) => {
      const owner = scene.owners[n] ?? v.owner;
      if (owner >= 0) edgeHex(v.cell, pal[owner ? 'E3' : 'A3']);
      b.drawImage(sites[frame], centres[v.cell][0] - s.ax, centres[v.cell][1] - s.ay);
    });
  }

  function drawPlans(/** @type {Scene} */ scene) {
    if (!game) return;
    for (const { from, d, side, selected, air = false } of scene.plans) {
      b.globalAlpha = selected ? 1 : 0.6;
      const col = pal[side ? 'E3' : 'A3'];
      let [x, y] = centres[from];
      if (d.path.length) {
        let [px, py] = [x, y];
        for (const c of d.path) { const [qx, qy] = centres[c]; line(px, py, qx, qy, col); [px, py] = [qx, qy]; }
        [x, y] = [px, py];
        ring(x, y, 8, pal.out, 2);
        ring(x, y - 1, 8, col, 2);
      }
      const endAir = d.air ?? air;
      if (endAir !== air) say(x - 9, y + 9, endAir ? '▲' : '▼', COLORS.dodge, b.globalAlpha);
      if (d.overwatch > 0) { // brackets either side
        b.fillStyle = COLORS.watch;
        for (const sx of [-1, 1]) { b.fillRect(x + sx * 11, y - 5, 1, 10); b.fillRect(x + sx * 11 - (sx > 0 ? 2 : 0), y - 5, 3, 1); b.fillRect(x + sx * 11 - (sx > 0 ? 2 : 0), y + 4, 3, 1); }
      }
      if (d.fire > 0 && d.target >= 0) {
        const [ax, ay] = centres[from], [bx, by] = centres[game.troopers[d.target].cell];
        line(ax, ay - 4, bx, by - 4, COLORS.fire, 3, 2);
        say(bx + 9, by - 9, String(d.fire), COLORS.fire, b.globalAlpha);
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
        say(bx + 9, by + 9, String(d.launch), COLORS.bomb, b.globalAlpha);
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

  function drawPieces(/** @type {Piece[]} */ pieces) {
    for (const p of [...pieces].sort((a, z) => a.y - z.y)) {
      const cx = Math.round(p.x), cy = Math.round(p.y), lift = Math.round(p.air * 8);
      b.globalAlpha = p.dim ? 0.45 : 1;
      base(cx, cy + 8, p.side, lift > 0);
      if (p.selected) { b.fillStyle = pal.cy; b.fillRect(cx - 9, cy + 11, 19, 1); }
      const name = p.leader && SPRITES[p.faction + 'L'] ? p.faction + 'L' : p.faction;
      const s = SPRITES[name] ?? SPRITES.terrans;
      const ax = s.ax ?? s.w >> 1;
      const sx = cx - (p.side === 1 ? s.w - ax : ax), sy = cy - s.h + 9 - lift;
      if (lift > 0) b.drawImage(spriteCanvas('flame'), cx - 3, sy + s.h - 1);
      b.drawImage(spriteCanvas(name, { side: p.side, halo: p.side ? 'HE' : 'HA' }), sx - 1, sy - 1);
      // a bar under the feet, only when hurt
      const left = Math.max(0, p.pool - p.shock);
      if (left < p.pool) {
        const frac = left / p.pool, n = left > 0 ? Math.max(1, Math.round((17 * left) / p.pool)) : 0;
        b.fillStyle = pal.out; b.fillRect(cx - 9, cy + 12, 19, 4);
        b.fillStyle = pal.g1; b.fillRect(cx - 8, cy + 13, 17, 2);
        b.fillStyle = frac > 0.5 ? pal.hp : frac > 0.25 ? pal.hl : pal.hd; b.fillRect(cx - 8, cy + 13, n, 2);
      }
      if (p.done) { // a tick, low on the right
        b.fillStyle = pal.out; for (const [dx, dy] of [[0, 1], [1, 2], [2, 1], [3, 0], [4, -1]]) b.fillRect(cx + 8 + dx, cy + 3 + dy, 1, 2);
        b.fillStyle = pal.hp; for (const [dx, dy] of [[0, 1], [1, 2], [2, 1], [3, 0], [4, -1]]) dot(cx + 8 + dx, cy + 3 + dy);
      }
      if (p.count > 1) say(cx + 11, cy - 14 - lift, `×${p.count}`, COLORS.text, b.globalAlpha);
      b.globalAlpha = 1;
    }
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

  /** Queue a callout at a board pixel, drawn over the board at screen resolution. */
  function say(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ s, /** @type {string} */ col, alpha = 1) {
    const [sx, sy] = bpToScreen(x, y);
    texts.push([sx, sy, s, col, alpha]);
  }

  function label(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ s, /** @type {string} */ col) {
    ctx.font = `600 ${Math.round(Math.max(11, 7 * scale()))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(s).width + 8, h = Math.max(14, 9 * scale());
    ctx.fillStyle = 'rgba(7,6,15,0.85)';
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.fillStyle = col;
    ctx.fillText(s, x, y + 1);
  }

  /** @param {Scene} scene @param {number} now */
  function draw(scene, now) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!game || !L || !back) return;
    texts = [];
    b.globalAlpha = 1;
    b.drawImage(back, 0, 0);
    if (scene.sight) b.drawImage(sightCanvas(scene.sight), 0, 0);
    drawSites(scene, now);
    if (scene.reach) b.drawImage(reachCanvas(scene.reach, scene.reachAlt), 0, 0);
    drawAim(scene);
    drawPlans(scene);
    drawPieces(scene.pieces);
    fx = fx.filter((f) => now - f.t0 < f.life);
    for (const f of fx) if (now >= f.t0) f.draw(Math.min(1, (now - f.t0) / f.life));
    drawDest(scene);
    ctx.imageSmoothingEnabled = k < 1;
    ctx.drawImage(board, devX(), devY(), L.W * k, L.H * k);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const [x, y, s, col, a] of texts) { ctx.globalAlpha = a; label(x, y, s, col); }
    ctx.globalAlpha = 1;
  }

  // ---- Effects for playback ----

  const effects = {
    /** A shot: a line that grows to the target and fades. */
    tracer(/** @type {number} */ from, /** @type {number} */ to, /** @type {string} */ col, /** @type {number} */ now) {
      fx.push({ t0: now, life: 700, draw: (t) => {
        const [ax, ay] = centres[from], [bx, by] = centres[to];
        b.globalAlpha = 1 - t;
        line(ax, ay - 6, bx, by - 6, col, 0, 0, 0, Math.min(1, t * 3));
        b.globalAlpha = 1;
      } });
    },
    text(/** @type {number} */ cell, /** @type {string} */ s, /** @type {string} */ col, /** @type {number} */ now, offset = 0) {
      fx.push({ t0: now, life: 1300, draw: (t) => {
        const [x, y] = centres[cell];
        say(x, y - 14 - offset * 10 - t * 12, s, col, t < 0.7 ? 1 : (1 - t) / 0.3);
      } });
    },
    arc(/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ now) {
      fx.push({ t0: now, life: 900, draw: (t) => {
        const [ax, ay] = centres[from], [bx, by] = centres[to];
        const mx = (ax + bx) / 2, my = Math.min(ay, by) - 48, u = Math.min(1, t * 1.2);
        const x = Math.round((1 - u) * (1 - u) * ax + 2 * (1 - u) * u * mx + u * u * bx);
        const y = Math.round((1 - u) * (1 - u) * ay + 2 * (1 - u) * u * my + u * u * by);
        b.fillStyle = pal.out; b.fillRect(x - 2, y - 2, 5, 5);
        b.fillStyle = COLORS.bomb; b.fillRect(x - 1, y - 1, 3, 3);
        crosshair(bx, by, COLORS.bomb);
      } });
    },
    blast(/** @type {number[]} */ cells, /** @type {number} */ centre, /** @type {number} */ now) {
      fx.push({ t0: now, life: 900, draw: (t) => {
        for (const c of cells) fillHex(c, c === centre ? `rgba(255,210,77,${0.8 * (1 - t)})` : `rgba(255,138,77,${0.55 * (1 - t)})`);
      } });
    },
    /** A bomb that scattered: from where it was aimed to where it landed. */
    arrow(/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ now) {
      fx.push({ t0: now, life: 1400, draw: (t) => {
        const [ax, ay] = centres[from], [bx, by] = centres[to];
        b.globalAlpha = t < 0.7 ? 1 : (1 - t) / 0.3;
        line(ax, ay, bx, by, COLORS.bomb);
        const a = Math.atan2(by - ay, bx - ax);
        for (const s of [-0.5, 0.5]) line(bx, by, bx - 6 * Math.cos(a + s), by - 6 * Math.sin(a + s), COLORS.bomb);
        b.globalAlpha = 1;
      } });
    },
    clear() { fx = []; },
  };

  return {
    setGame, layout, home, pan, zoom, reveal, toScreen, cellAtPoint, draw, effects,
    /** The hex radius on screen, in CSS px. */
    get size() { return (HW / Math.sqrt(3)) * scale(); },
    get centres() { return centres; },
    get world() { return world; },
  };
}
