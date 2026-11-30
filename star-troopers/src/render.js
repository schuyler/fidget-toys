// Canvas renderer: the board, troopers, plotted orders, and playback effects.
// Presentation only. Main hands it everything to draw each frame; nothing
// here feeds back into the game.

import { cellCenter, boardSize, fitSize, pixelToCell } from './geom.js';
import { CLEAR, BROKEN, FOREST, MOUNTAIN, URBAN, LAKE } from './sim.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Order} Order */

export const COLORS = {
  bg: '#0d1020',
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

const TERRAIN = {
  [CLEAR]: '#161b36',
  [FOREST]: '#1c3527',
  [BROKEN]: '#3a3328',
  [MOUNTAIN]: '#2b3756',
  [URBAN]: '#3d4263',
  [LAKE]: '#173a5c',
};

const GLYPH = { terrans: 'C', orrin: 'O', vell: 'V' };

// ---- Art: single-colour SVGs from ./art, tinted per use (fill is currentColor) ----
/** `ink` is the longest side of the drawing within its 180 px source frame. */
const ART = { base: { ink: 124 }, trooper: { ink: 127 }, vell: { ink: 128 } };
/** The base's tint on its hex: a little lighter than the other terrain marks, since it is line art. */
const BASE_MARK = '#8a91b8';
/** The figure's longest side, in hex radii; the disc is 1.12 across. */
const ICON_FILL = 0.78;
const ICON = { terrans: 'trooper', orrin: 'trooper', vell: 'vell' };
/**
 * Terrain tiles: three drawings per type, each filling a hex (200 units across
 * is two hex radii). A cell picks one, and whether to mirror it, from its index,
 * so a patch of forest isn't stamped. They are side-view pictures, so they are
 * mirrored but never rotated. Clear ground and anything not listed keep the
 * plain fill and are drawn with marks (towns and lakes have no tiles yet).
 * Forest uses the old brush drawings, broken ground the ruins, and
 * mountains the rock and high-ground ones.
 */
const TILE = {
  [FOREST]: { files: ['brush1', 'brush2', 'brush3'], tint: '#4a8a64' },
  [MOUNTAIN]: { files: ['rock1', 'rock2', 'rock3', 'high1', 'high2', 'high3'], tint: '#6676b0' },
  [BROKEN]: { files: ['ruins1', 'ruins2', 'ruins3'], tint: '#8e7d5f' },
};
/** @type {Record<string, string>} */ const artText = {};
/** @type {Record<string, HTMLImageElement>} */ const artImg = {};
const load = (/** @type {string} */ key, /** @type {string} */ path) => fetch(path).then((r) => r.text()).then((t) => { artText[key] = t; }).catch(() => {});
for (const k of Object.keys(ART)) load(k, `art/${k}.svg`);
for (const t of Object.values(TILE)) for (const f of t.files) load(f, `art/terrain/${f}.svg`);
/** The tinted image, or null while it is still loading. */
function tinted(/** @type {string} */ key, /** @type {string} */ col) {
  const id = key + col;
  let im = artImg[id];
  if (!im) {
    const t = artText[key];
    if (!t) return null;
    const svg = t.replace('color="#111"', `color="${col}"`).replace(/width="\d+" height="\d+"/, 'width="720" height="720"');
    im = new Image();
    im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    artImg[id] = im;
  }
  return im.complete && im.naturalWidth ? im : null;
}
/** Hex radius in CSS px at zoom 1: about 42 px across, a comfortable tap. */
export const BASE_SIZE = 24;

/**
 * A trooper (or a swarm) as drawn. x, y are in board units (hex radius 1).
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
 * @property {{ x: number, y: number, cell: number, label: string } | null} drag  destination drag ghost
 */

/** @param {HTMLCanvasElement} canvas */
export function createRenderer(canvas) {
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  let dpr = 1, cw = 0, ch = 0;
  /** @type {Game|null} */ let game = null;
  /** Board-unit centres, one per cell. @type {[number, number][]} */ let centres = [];
  // Camera: hex radius in CSS px, and where the board's origin sits on screen.
  let size = BASE_SIZE, ox = 0, oy = 0;
  /** The part of the screen the board may use (between the HUD and the bar). */
  let area = { top: 0, bottom: 0 };
  /** @type {{ t0: number, life: number, draw: (k: number) => void }[]} */
  let fx = [];

  /** The board turned round (the online guest, side 1, sees its own edge at the bottom). */
  let flipped = false;

  /**
   * @param {Game} g
   * @param {boolean} [flip] turn the board 180°: every cell's centre is mirrored
   *   through the board's middle. Pointy-top hexes look the same turned round,
   *   so only positions change; text and figures stay upright.
   */
  function setGame(g, flip = false) {
    game = g;
    flipped = flip;
    const b = boardSize(g.grid, 1);
    centres = [];
    for (let i = 0; i < g.grid.N; i++) {
      const [x, y] = cellCenter(g.grid, i, 1);
      centres.push(flip ? [b.w - x, b.h - y] : [x, y]);
    }
    fx = [];
  }

  /** Resize the canvas; keep the board where it was, clamped. */
  function layout(/** @type {{ top: number, bottom: number }} */ a) {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cw = window.innerWidth;
    ch = window.innerHeight;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    area = a;
    size = Math.max(minSize(), Math.min(maxSize(), size));
    clamp();
  }

  const viewH = () => Math.max(50, ch - area.top - area.bottom);
  /** Zoomed all the way out, the whole board fits. */
  const minSize = () => (game ? fitSize(game.grid, cw - 8, viewH() - 8) : BASE_SIZE);
  const maxSize = () => Math.max(minSize(), 2 * BASE_SIZE);

  /** Keep the board on screen: centred if it's smaller than the view, else no gaps at the edges. */
  function clamp() {
    if (!game) return;
    const b = boardSize(game.grid, size);
    const vh = viewH();
    ox = b.w <= cw ? (cw - b.w) / 2 : Math.min(8, Math.max(cw - b.w - 8, ox));
    oy = b.h <= vh ? area.top + (vh - b.h) / 2 : Math.min(area.top + 8, Math.max(area.top + vh - b.h - 8, oy));
  }

  /**
   * Start a game at a fixed, comfortable zoom (`s`, hexes about 42 px
   * across: a tap target, not the board's width), at the bottom of the
   * board where the player starts, centred across on `cells` (its squad).
   * The map scrolls both ways from there; pinching out shows all of it.
   * @param {number} [s] @param {number[]} [cells]
   */
  function home(s = BASE_SIZE, cells = []) {
    if (!game) return;
    size = Math.max(minSize(), Math.min(maxSize(), s));
    const b = boardSize(game.grid, size);
    const mx = cells.length ? cells.reduce((sum, c) => sum + centres[c][0], 0) / cells.length : b.w / size / 2;
    ox = cw / 2 - mx * size;
    oy = area.top + viewH() - b.h;
    clamp();
  }

  function pan(/** @type {number} */ dx, /** @type {number} */ dy) { ox += dx; oy += dy; clamp(); }

  /** Zoom by factor k about a screen point. */
  function zoom(/** @type {number} */ k, /** @type {number} */ px, /** @type {number} */ py) {
    const s = Math.max(minSize(), Math.min(maxSize(), size * k));
    ox = px - ((px - ox) * s) / size;
    oy = py - ((py - oy) * s) / size;
    size = s;
    clamp();
  }

  /** Scroll so a cell is in view (centred if it's off screen or near an edge). */
  function reveal(/** @type {number} */ cell) {
    const [x, y] = toScreen(cell);
    const m = size * 2;
    if (x < m || x > cw - m || y < area.top + m || y > ch - area.bottom - m) {
      ox += cw / 2 - x;
      oy += area.top + viewH() / 2 - y;
      clamp();
    }
  }

  /** Screen (CSS px) position of a cell's centre. */
  function toScreen(/** @type {number} */ cell) {
    const [x, y] = centres[cell];
    return [ox + x * size, oy + y * size];
  }
  /** Cell under a screen point, or -1. */
  function cellAtPoint(/** @type {number} */ px, /** @type {number} */ py) {
    if (!game) return -1;
    if (!flipped) return pixelToCell(game.grid, px - ox, py - oy, size);
    const b = boardSize(game.grid, size);
    return pixelToCell(game.grid, b.w - (px - ox), b.h - (py - oy), size);
  }

  // ---- Drawing ----

  /** @param {number} x @param {number} y @param {number} r */
  function hexPath(x, y, r) {
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 6 + (k * Math.PI) / 3;
      const px = x + r * Math.cos(a), py = y + r * Math.sin(a);
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  const sx = (/** @type {number} */ bx) => ox + bx * size;
  const sy = (/** @type {number} */ by) => oy + by * size;

  /** Draw a figure centred on (cx, cy) with its longest side `inkSide` px; false while loading. */
  function drawArt(/** @type {keyof typeof ART} */ key, /** @type {string} */ col, /** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ inkSide) {
    const im = tinted(key, col);
    if (!im) return false;
    const box = (inkSide * 180) / ART[key].ink;
    ctx.drawImage(im, cx - box / 2, cy - box / 2, box, box);
    return true;
  }

  /** Draw cell `i`'s terrain tile on its hex; false if the type has none or it is still loading. */
  function drawTile(/** @type {number} */ t, /** @type {number} */ i, /** @type {number} */ x, /** @type {number} */ y) {
    const d = /** @type {Record<number, { files: string[], tint: string }>} */ (TILE)[t];
    if (!d) return false;
    const h = Math.imul(i + 1, 2654435761) >>> 0;
    const im = tinted(d.files[(h >>> 8) % d.files.length], d.tint);
    if (!im) return false;
    ctx.save();
    ctx.translate(x, y);
    if ((h >>> 5) & 1) ctx.scale(-1, 1);
    ctx.drawImage(im, -size, -size, 2 * size, 2 * size);
    ctx.restore();
    return true;
  }

  function drawBoard(/** @type {Scene} */ scene) {
    if (!game) return;
    const g = game;
    const vic = new Map(g.victory.map((v, i) => [v.cell, scene.owners[i] ?? v.owner]));
    for (let i = 0; i < g.grid.N; i++) {
      const x = sx(centres[i][0]), y = sy(centres[i][1]);
      if (x < -size || x > cw + size || y < -size || y > ch + size) continue;
      const t = g.terrain[i];
      hexPath(x, y, size * 0.94);
      ctx.fillStyle = TERRAIN[t];
      ctx.fill();
      // Terrain art: a victory hex is the base, anything else its tile. Until the art
      // has loaded (or if it fails to), the plain marks below are drawn instead.
      if (!(vic.has(i) && drawArt('base', BASE_MARK, x, y, size * 1.1)) && !drawTile(t, i, x, y)) drawTerrainMark(t, x, y);
      if (scene.sight && !scene.sight[i]) {
        hexPath(x, y, size * 0.94);
        ctx.fillStyle = 'rgba(5,7,16,0.45)';
        ctx.fill();
      }
      if (scene.sight && scene.sight[i]) {
        hexPath(x, y, size * 0.94);
        ctx.fillStyle = 'rgba(120,170,255,0.26)'; // lighter, not just bluer, than plain ground
        ctx.fill();
      }
      const owner = vic.get(i);
      if (owner !== undefined) {
        hexPath(x, y, size * 0.8);
        ctx.lineWidth = Math.max(2, size * 0.12);
        ctx.strokeStyle = owner < 0 ? COLORS.neutral : COLORS.sides[owner];
        ctx.stroke();
        ctx.fillStyle = owner < 0 ? COLORS.neutral : COLORS.sides[owner];
        ctx.font = `${Math.round(size * 0.55)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('◆', x, y - size * 0.55);
      }
    }
    if (scene.reachAlt) drawReachOutline(scene.reachAlt, true);
    if (scene.reach) drawReachOutline(scene.reach);
  }

  /**
   * One line around the selection's move range: every edge of a reachable cell
   * whose neighbour across it is out of reach or off the board. Drawn after all
   * the fills so no cell paints over it, at full radius so it sits on the seam.
   * @param {Int32Array} reach @param {boolean} [alt] the other height's range: dashed and fainter
   */
  function drawReachOutline(reach, alt = false) {
    if (!game) return;
    const g = game;
    const N = g.grid.N, nbr = g.grid.nbr;
    // Only the outer edge: out-of-reach cells the range surrounds (a friendly
    // trooper's cell, a boulder) count as inside. Flood the out-of-reach cells
    // from the board's rim; any it can't get to are holes.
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
    const inside = (/** @type {number} */ c) => c >= 0 && !outside[c];
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      if (!inside(i)) continue;
      const [bx, by] = centres[i];
      const x = sx(bx), y = sy(by);
      if (x < -2 * size || x > cw + 2 * size || y < -2 * size || y > ch + 2 * size) continue;
      for (let k = 0; k < 6; k++) {
        // Edge k runs from corner k to corner k+1; the cell across it is √3 out
        // along the edge's normal. Match by position, not by neighbour-table order.
        const n = (k + 1) * Math.PI / 3;
        const ex = bx + Math.sqrt(3) * Math.cos(n), ey = by + Math.sqrt(3) * Math.sin(n);
        let across = -1;
        for (let j = 0; j < 6; j++) {
          const c = nbr[i * 6 + j];
          if (c >= 0 && Math.abs(centres[c][0] - ex) < 0.1 && Math.abs(centres[c][1] - ey) < 0.1) { across = c; break; }
        }
        if (inside(across)) continue;
        const a0 = Math.PI / 6 + k * Math.PI / 3, a1 = a0 + Math.PI / 3;
        ctx.moveTo(x + size * Math.cos(a0), y + size * Math.sin(a0));
        ctx.lineTo(x + size * Math.cos(a1), y + size * Math.sin(a1));
      }
    }
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, size * 0.07);
    ctx.strokeStyle = alt ? 'rgba(158,195,255,0.45)' : 'rgba(158,195,255,0.8)'; // pale blue, softer than the white of a plotted move
    if (alt) ctx.setLineDash([size * 0.18, size * 0.16]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Small marks so terrain reads without colour alone (and before the tiles load). */
  function drawTerrainMark(/** @type {number} */ t, /** @type {number} */ x, /** @type {number} */ y) {
    const r = size;
    ctx.lineWidth = Math.max(1, r * 0.07);
    if (t === FOREST) {
      ctx.fillStyle = '#2f5a41';
      for (const [dx, dy] of [[-0.35, -0.2], [0.3, -0.3], [0, 0.25], [-0.3, 0.35], [0.38, 0.2]]) {
        ctx.beginPath(); ctx.arc(x + dx * r, y + dy * r, r * 0.09, 0, Math.PI * 2); ctx.fill();
      }
    } else if (t === BROKEN) {
      ctx.strokeStyle = '#5c5240';
      ctx.beginPath();
      ctx.moveTo(x - 0.45 * r, y + 0.2 * r); ctx.lineTo(x - 0.15 * r, y + 0.2 * r); ctx.lineTo(x - 0.15 * r, y - 0.2 * r);
      ctx.moveTo(x + 0.1 * r, y - 0.35 * r); ctx.lineTo(x + 0.45 * r, y - 0.35 * r); ctx.lineTo(x + 0.45 * r, y);
      ctx.stroke();
    } else if (t === MOUNTAIN) {
      ctx.strokeStyle = '#4a5884';
      ctx.beginPath();
      ctx.moveTo(x - 0.4 * r, y + 0.15 * r); ctx.lineTo(x - 0.1 * r, y - 0.2 * r); ctx.lineTo(x + 0.2 * r, y + 0.15 * r);
      ctx.moveTo(x, y + 0.35 * r); ctx.lineTo(x + 0.25 * r, y + 0.05 * r); ctx.lineTo(x + 0.5 * r, y + 0.35 * r);
      ctx.stroke();
    } else if (t === URBAN) {
      // a few blocks of buildings, laid out from the cell's position so the town isn't stamped
      const h = Math.imul(Math.round(x * 7 + y * 13) + 1, 2654435761) >>> 0;
      const blocks = [[-0.42, -0.36, 0.36, 0.3], [0.04, -0.4, 0.4, 0.34], [-0.38, 0.04, 0.3, 0.36], [0.0, 0.02, 0.42, 0.38]];
      for (let k = 0; k < blocks.length; k++) {
        const [bx, by, bw, bh] = blocks[k];
        const shrink = ((h >>> (k * 3)) & 3) * 0.03;
        ctx.fillStyle = (h >>> (k + 12)) & 1 ? '#5d6390' : '#535883';
        ctx.fillRect(x + (bx + shrink) * r, y + (by + shrink) * r, (bw - shrink) * r, (bh - shrink) * r);
      }
      ctx.fillStyle = '#2a2e47';
      for (const [dx, dy] of [[-0.3, -0.25], [0.15, -0.3], [-0.25, 0.15], [0.12, 0.12], [0.28, 0.12]]) ctx.fillRect(x + dx * r, y + dy * r, 0.07 * r, 0.07 * r);
    } else if (t === LAKE) {
      ctx.strokeStyle = '#3c6f9e';
      ctx.beginPath();
      for (const [dx, dy] of [[-0.35, -0.2], [0.05, 0.05], [-0.2, 0.3]]) {
        const sx0 = x + dx * r, sy0 = y + dy * r;
        ctx.moveTo(sx0, sy0);
        ctx.quadraticCurveTo(sx0 + 0.12 * r, sy0 - 0.1 * r, sx0 + 0.24 * r, sy0);
        ctx.quadraticCurveTo(sx0 + 0.36 * r, sy0 + 0.1 * r, sx0 + 0.48 * r, sy0);
      }
      ctx.stroke();
    }
  }

  function drawPlans(/** @type {Scene} */ scene) {
    for (const { from, d, side, selected, air = false } of scene.plans) {
      const alpha = selected ? 1 : 0.55;
      ctx.globalAlpha = alpha;
      const col = COLORS.sides[side];
      let [x, y] = toScreen(from);
      // movement
      if (d.path.length) {
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(2, size * 0.12);
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (const c of d.path) { const [px, py] = toScreen(c); ctx.lineTo(px, py); }
        ctx.stroke();
        [x, y] = toScreen(d.path[d.path.length - 1]);
        ctx.beginPath();
        ctx.arc(x, y, size * 0.5, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1.5, size * 0.08);
        ctx.setLineDash([size * 0.18, size * 0.12]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // a change of height: ▲ taking off, ▼ landing
      const endAir = d.air ?? air;
      if (endAir !== air) label(x - size * 0.6, y + size * 0.55, endAir ? '▲' : '▼', COLORS.dodge);
      // overwatch: a ring at the end; dodge: a badge
      if (d.overwatch > 0) {
        ctx.strokeStyle = COLORS.watch;
        ctx.lineWidth = Math.max(1.5, size * 0.07);
        ctx.beginPath(); ctx.arc(x, y, size * 0.72, -Math.PI * 0.8, -Math.PI * 0.2); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, size * 0.72, Math.PI * 0.2, Math.PI * 0.8); ctx.stroke();
      }
      // fire, from the start cell
      if (d.fire > 0 && d.target >= 0 && game) {
        const tgt = game.troopers[d.target];
        const [ax, ay] = toScreen(from), [bx, by] = toScreen(tgt.cell);
        ctx.strokeStyle = COLORS.fire;
        ctx.lineWidth = Math.max(2, size * 0.1);
        ctx.setLineDash([size * 0.25, size * 0.15]);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        ctx.setLineDash([]);
        label(bx + size * 0.55, by - size * 0.55, String(d.fire), COLORS.fire);
      }
      // launch: an arc to the cell, and the cell marked
      if ((d.launch ?? 0) > 0 && (d.launchAt ?? -1) >= 0) {
        const [ax, ay] = toScreen(from), [bx, by] = toScreen(/** @type {number} */ (d.launchAt));
        ctx.strokeStyle = COLORS.bomb;
        ctx.lineWidth = Math.max(2, size * 0.09);
        ctx.setLineDash([size * 0.12, size * 0.12]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo((ax + bx) / 2, Math.min(ay, by) - size * 3, bx, by);
        ctx.stroke();
        ctx.setLineDash([]);
        crosshair(bx, by, COLORS.bomb);
        label(bx + size * 0.55, by + size * 0.55, String(d.launch), COLORS.bomb);
      }
      ctx.globalAlpha = 1;
    }
  }

  function crosshair(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ col) {
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1.5, size * 0.08);
    ctx.beginPath();
    ctx.arc(x, y, size * 0.45, 0, Math.PI * 2);
    ctx.moveTo(x - size * 0.7, y); ctx.lineTo(x + size * 0.7, y);
    ctx.moveTo(x, y - size * 0.7); ctx.lineTo(x, y + size * 0.7);
    ctx.stroke();
  }

  function label(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ s, /** @type {string} */ col) {
    ctx.font = `600 ${Math.round(Math.max(11, size * 0.5))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(s).width + 8, h = Math.max(14, size * 0.6);
    ctx.fillStyle = 'rgba(13,16,32,0.85)';
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.fillStyle = col;
    ctx.fillText(s, x, y + 1);
  }

  function drawPieces(/** @type {Piece[]} */ pieces) {
    for (const p of pieces) {
      const r = size * 0.56;
      const x = sx(p.x), ground = sy(p.y), y = ground - p.air * size * 0.5;
      ctx.globalAlpha = p.dim ? 0.4 : 1;
      if (p.air > 0) {
        // the shadow on the ground under a flyer, peeking out below it
        ctx.fillStyle = `rgba(0,0,0,${0.6 * p.air})`;
        ctx.beginPath(); ctx.ellipse(x, ground + size * 0.3, r * 0.8, r * 0.32, 0, 0, Math.PI * 2); ctx.fill();
      }
      if (p.selected) {
        ctx.beginPath(); ctx.arc(x, y, r + size * 0.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fill();
      }
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.sides[p.side];
      ctx.fill();
      // health ring: the part of the pool still usable
      const left = Math.max(0, (p.pool - p.shock) / p.pool);
      ctx.lineWidth = Math.max(2, size * 0.11);
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath(); ctx.arc(x, y, r + ctx.lineWidth / 2, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = left > 0.5 ? '#7dffb0' : left > 0.25 ? COLORS.watch : COLORS.sides[1];
      ctx.beginPath(); ctx.arc(x, y, r + ctx.lineWidth / 2, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2); ctx.stroke();
      const icon = /** @type {keyof typeof ART} */ (ICON[/** @type {keyof typeof ICON} */ (p.faction)]);
      if (!icon || !drawArt(icon, '#fff', x, y, size * ICON_FILL)) {
        ctx.fillStyle = '#fff';
        ctx.font = `700 ${Math.round(size * 0.6)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(GLYPH[/** @type {keyof typeof GLYPH} */ (p.faction)] ?? '?', x, y + 1);
      }
      if (p.leader) {
        ctx.font = `${Math.round(size * 0.45)}px system-ui, sans-serif`;
        ctx.fillStyle = COLORS.watch;
        ctx.fillText('★', x - r * 0.9, y - r * 0.9);
      }
      if (p.count > 1) label(x + r * 0.95, y - r * 0.9, `×${p.count}`, COLORS.text);
      if (p.done) {
        ctx.font = `700 ${Math.round(size * 0.42)}px system-ui, sans-serif`;
        ctx.fillStyle = '#7dffb0';
        ctx.fillText('✓', x + r * 0.95, y + r * 0.9);
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawAim(/** @type {Scene} */ scene) {
    if (!scene.aim) return;
    for (const c of scene.aim.cells) {
      const [x, y] = toScreen(c);
      hexPath(x, y, size * 0.9);
      ctx.fillStyle = c === scene.aim.cell ? 'rgba(196,125,255,0.45)' : 'rgba(196,125,255,0.22)';
      ctx.fill();
    }
  }

  function drawDrag(/** @type {Scene} */ scene) {
    const d = scene.drag;
    if (!d) return;
    if (d.cell >= 0) {
      const [x, y] = toScreen(d.cell);
      hexPath(x, y, size * 0.94);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.globalAlpha = 0.7;
    ctx.beginPath(); ctx.arc(d.x, d.y, size * 0.56, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.sides[0]; ctx.fill();
    ctx.globalAlpha = 1;
    // the bubble sits above the finger, where it can be read
    if (d.label) label(d.x, d.y - size * 2.2, d.label, COLORS.text);
  }

  /** @param {Scene} scene @param {number} now */
  function draw(scene, now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, cw, ch);
    if (!game) return;
    drawBoard(scene);
    drawAim(scene);
    drawPlans(scene);
    drawPieces(scene.pieces);
    fx = fx.filter((f) => now - f.t0 < f.life);
    for (const f of fx) if (now >= f.t0) f.draw(Math.min(1, (now - f.t0) / f.life));
    drawDrag(scene);
  }

  // ---- Effects for playback ----

  const effects = {
    /** A shot: a line that fades, and a number over the target. */
    tracer(/** @type {number} */ from, /** @type {number} */ to, /** @type {string} */ col, /** @type {number} */ now) {
      fx.push({ t0: now, life: 700, draw: (k) => {
        const [ax, ay] = toScreen(from), [bx, by] = toScreen(to);
        ctx.globalAlpha = 1 - k;
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(2, size * 0.12);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax + (bx - ax) * Math.min(1, k * 3), ay + (by - ay) * Math.min(1, k * 3)); ctx.stroke();
        ctx.globalAlpha = 1;
      } });
    },
    text(/** @type {number} */ cell, /** @type {string} */ s, /** @type {string} */ col, /** @type {number} */ now, offset = 0) {
      fx.push({ t0: now, life: 1300, draw: (k) => {
        const [x, y] = toScreen(cell);
        ctx.globalAlpha = k < 0.7 ? 1 : (1 - k) / 0.3;
        label(x, y - size * (0.9 + offset * 0.7 + k * 0.8), s, col);
        ctx.globalAlpha = 1;
      } });
    },
    arc(/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ now) {
      fx.push({ t0: now, life: 900, draw: (k) => {
        const [ax, ay] = toScreen(from), [bx, by] = toScreen(to);
        const cx = (ax + bx) / 2, cy = Math.min(ay, by) - size * 3;
        const t = Math.min(1, k * 1.2);
        const x = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * cx + t * t * bx;
        const y = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * cy + t * t * by;
        ctx.fillStyle = COLORS.bomb;
        ctx.beginPath(); ctx.arc(x, y, size * 0.2, 0, Math.PI * 2); ctx.fill();
        crosshair(bx, by, COLORS.bomb);
      } });
    },
    blast(/** @type {number[]} */ cells, /** @type {number} */ centre, /** @type {number} */ now) {
      fx.push({ t0: now, life: 900, draw: (k) => {
        for (const c of cells) {
          const [x, y] = toScreen(c);
          hexPath(x, y, size * 0.94);
          ctx.fillStyle = c === centre ? `rgba(255,210,77,${0.8 * (1 - k)})` : `rgba(255,138,77,${0.55 * (1 - k)})`;
          ctx.fill();
        }
      } });
    },
    /** A bomb that scattered: from where it was aimed to where it landed. */
    arrow(/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ now) {
      fx.push({ t0: now, life: 1400, draw: (k) => {
        const [ax, ay] = toScreen(from), [bx, by] = toScreen(to);
        ctx.globalAlpha = k < 0.7 ? 1 : (1 - k) / 0.3;
        ctx.strokeStyle = COLORS.bomb;
        ctx.lineWidth = Math.max(2, size * 0.1);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        const a = Math.atan2(by - ay, bx - ax);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - size * 0.4 * Math.cos(a - 0.5), by - size * 0.4 * Math.sin(a - 0.5));
        ctx.lineTo(bx - size * 0.4 * Math.cos(a + 0.5), by - size * 0.4 * Math.sin(a + 0.5));
        ctx.closePath();
        ctx.fillStyle = COLORS.bomb; ctx.fill();
        ctx.globalAlpha = 1;
      } });
    },
    clear() { fx = []; },
  };

  return {
    setGame, layout, home, pan, zoom, reveal, toScreen, cellAtPoint, draw, effects,
    get size() { return size; },
    get centres() { return centres; },
  };
}
