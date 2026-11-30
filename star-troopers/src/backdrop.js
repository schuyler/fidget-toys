// The board's background: ground, terrain, buildings and the hex grid, drawn
// once into an offscreen canvas and copied to the screen each frame (the
// terrain never changes during a game). Presentation only.
//
// Terrain is drawn as regions, the way Wooden Ships draws islands: each patch
// of one type is a single shape with rounded corners, a rim and a shadow,
// filled with a texture and scattered with the drawings from art/terrain.
// The grid goes over the top, so which hex is which never depends on where
// a rounded edge happens to fall. Everything is placed by a hash of the
// cell's index, so a board looks the same every time it's drawn.

import { boardSize } from './geom.js';
import { CLEAR, BROKEN, FOREST, MOUNTAIN, URBAN, LAKE } from './sim.js';
import { acrossTable, outline, smooth, corner } from './regions.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {[number, number]} Pt */

/** Board units (hex radii) of ground round the board, so its rim and shadow fit. */
export const MARGIN = 0.6;

const P = {
  board: '#262a44', boardRim: '#333a5c', speck: '#343a5c', crater: '#1b1e33', craterLit: '#3b4268',
  shadow: 'rgba(5,6,14,0.55)',
  [BROKEN]: { body: '#4a3b3a', lit: '#5c4842', dark: '#33292b' },
  [FOREST]: { body: '#173d3e', lit: '#1f5553', dark: '#0c2626' },
  [MOUNTAIN]: { body: '#3b4470', lit: '#5a6aa8', dark: '#20253f' },
  [LAKE]: { body: '#152a55', lit: '#2a6fb0', dark: '#0d1a3a' },
  dapple: ['#1d5a55', '#103a38'], glow: ['#5fffe0', '#c77dff'], slab: ['#33292b', '#5c4842'],
  ripple: 'rgba(130,200,255,0.35)',
  pad: '#3a3f60', padRim: '#4d5380', roof: ['#6b7299', '#8c94c0'], window: '#ffd27a', beacon: '#9fe8ff',
  grid: 'rgba(150,190,255,0.08)', dot: 'rgba(170,210,255,0.16)',
};

/**
 * The drawings scattered over each terrain: a lit tint and a shadow tint
 * (the art is single-colour, tinted by `tinted`), and how often a cell gets
 * one. They're side views, so they're mirrored but never turned.
 */
export const PROPS = {
  [FOREST]: { files: ['brush1', 'brush2', 'brush3'], tint: '#3f9a84', shade: '#0a1f20', odds: 1, scale: 0.72 },
  [MOUNTAIN]: { files: ['rock1', 'rock2', 'rock3'], tint: '#8593d0', shade: '#161a2e', odds: 1, scale: 0.8 },
  [BROKEN]: { files: ['ruins1', 'ruins2', 'ruins3', 'high1', 'high2', 'high3'], tint: '#9c8470', shade: '#241c1d', odds: 0.6, scale: 0.6 },
};
/** The base drawing on a victory hex's building. */
const BASE_TINT = '#a9b2e0', BASE_INK = 124;

/** A number in [0, 1) from a cell and a salt. */
function hash(/** @type {number} */ i, /** @type {number} */ salt) {
  let h = Math.imul(i + 1, 2654435761) ^ Math.imul(salt + 7, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/**
 * Draw the backdrop at `scale` device pixels per board unit.
 * @param {Game} game
 * @param {Pt[]} centres board-unit cell centres (already flipped for the guest)
 * @param {number} scale
 * @param {number} px one CSS pixel, in board units (for hairlines)
 * @param {(key: string, col: string) => HTMLImageElement | null} tinted art, or null while it loads
 * @returns {{ canvas: HTMLCanvasElement, complete: boolean }} complete: false if some art wasn't ready
 */
export function buildBackdrop(game, centres, scale, px, tinted) {
  const N = game.grid.N, T = game.terrain;
  const b = boardSize(game.grid, 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((b.w + 2 * MARGIN) * scale);
  canvas.height = Math.ceil((b.h + 2 * MARGIN) * scale);
  const c = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  c.scale(scale, scale);
  c.translate(MARGIN, MARGIN);
  const across = acrossTable(centres);
  let complete = true;

  /** @param {Pt[][]} ls @param {number} [dx] @param {number} [dy] */
  const path = (ls, dx = 0, dy = 0) => {
    c.beginPath();
    for (const l of ls) {
      for (let j = 0; j < l.length; j++) j ? c.lineTo(l[j][0] + dx, l[j][1] + dy) : c.moveTo(l[0][0] + dx, l[0][1] + dy);
      c.closePath();
    }
  };
  const hexAt = (/** @type {number} */ i, /** @type {number} */ r, dy = 0) => {
    const [x, y] = centres[i];
    c.beginPath();
    for (let k = 0; k < 6; k++) { const [cx, cy] = corner(0, 0, k); c.lineTo(x + cx * r, y + cy * r + dy); }
    c.closePath();
  };

  /**
   * One region: a shadow under it (raised) or none (sunk), a dark outline, a
   * lit band just inside its edge, then the body and its texture, all clipped
   * to the shape.
   * @param {(i: number) => boolean} inSet @param {{ body: string, lit: string, dark: string }} col
   * @param {{ passes: number, raise: number, band: number, sunk?: boolean, texture?: (i: number) => void }} o
   */
  function region(inSet, col, o) {
    const ls = outline(centres, across, inSet).map((l) => smooth(l, o.passes));
    if (!ls.length) return;
    if (o.raise) { path(ls, 0, o.raise); c.fillStyle = P.shadow; c.fill('evenodd'); }
    c.save();
    path(ls);
    c.clip('evenodd');
    c.fillStyle = col.body;
    c.fill('evenodd');
    if (o.texture) for (let i = 0; i < N; i++) if (inSet(i)) o.texture(i);
    // The rim: a lit band round the inside of the edge (the top of a bank,
    // or a lake's shallows), and a dark line where it meets the ground.
    c.lineJoin = 'round';
    c.globalAlpha = 0.6;
    c.lineWidth = o.band * 2;
    c.strokeStyle = col.lit;
    path(ls, 0, o.sunk ? o.band * 0.5 : -o.band * 0.3);
    c.stroke();
    c.globalAlpha = 0.7;
    c.lineWidth = o.band * 0.7;
    c.strokeStyle = col.dark;
    path(ls, 0, o.sunk ? -o.band * 0.4 : o.band * 0.35);
    c.stroke();
    c.globalAlpha = 1;
    c.restore();
  }

  // ---- The ground: the whole board as one raised plate, dusty and cratered ----
  const all = outline(centres, across, () => true).map((l) => smooth(l, 2));
  path(all, 0, 0.12); c.fillStyle = P.shadow; c.fill();
  path(all); c.fillStyle = P.boardRim; c.fill();
  c.save();
  path(all, 0, 0.06); c.clip();
  c.fillStyle = P.board; c.fill();
  for (let i = 0; i < N; i++) {
    const [x, y] = centres[i];
    c.fillStyle = P.speck;
    for (let k = 0; k < 6; k++) c.fillRect(x + (hash(i, k) - 0.5) * 1.8, y + (hash(i, k + 9) - 0.5) * 1.8, 0.05, 0.05);
    if (hash(i, 40) < 0.2) {
      const cx = x + (hash(i, 41) - 0.5), cy = y + (hash(i, 42) - 0.5), r = 0.12 + hash(i, 43) * 0.2;
      c.fillStyle = P.craterLit; c.beginPath(); c.ellipse(cx, cy + r * 0.12, r, r * 0.7, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = P.crater; c.beginPath(); c.ellipse(cx, cy - r * 0.05, r * 0.85, r * 0.58, 0, 0, Math.PI * 2); c.fill();
    }
  }
  c.restore();

  // ---- Terrain, bottom to top. Broken ground runs under its mountains, the
  // way sand runs under grass on an island. ----
  region((i) => T[i] === LAKE, P[LAKE], { passes: 4, raise: 0, band: 0.2, sunk: true, texture(i) {
    const [x, y] = centres[i];
    c.strokeStyle = P.ripple;
    c.lineWidth = Math.max(px, 0.05);
    for (let k = 0; k < 2; k++) {
      const rx = x + (hash(i, k) - 0.5), ry = y + (hash(i, k + 3) - 0.5);
      c.beginPath(); c.moveTo(rx - 0.25, ry); c.quadraticCurveTo(rx, ry - 0.1, rx + 0.25, ry); c.stroke();
    }
  } });
  region((i) => T[i] === BROKEN || T[i] === MOUNTAIN, P[BROKEN], { passes: 2, raise: 0.05, band: 0.12, texture(i) {
    const [x, y] = centres[i];
    for (let k = 0; k < 5; k++) {
      const sx = x + (hash(i, k) - 0.5) * 1.7, sy = y + (hash(i, k + 5) - 0.5) * 1.7, s = 0.08 + hash(i, k + 11) * 0.12;
      c.save(); c.translate(sx, sy); c.rotate(hash(i, k + 17) * 6.28);
      c.fillStyle = P.slab[0]; c.beginPath(); c.moveTo(-s, -s * 0.6); c.lineTo(s, -s * 0.8); c.lineTo(s * 0.7, s * 0.7); c.lineTo(-s * 0.8, s * 0.5); c.fill();
      c.fillStyle = P.slab[1]; c.fillRect(-s, -s * 0.8, s * 1.6, s * 0.25);
      c.restore();
    }
  } });
  region((i) => T[i] === FOREST, P[FOREST], { passes: 3, raise: 0.1, band: 0.14, texture(i) {
    const [x, y] = centres[i];
    for (let k = 0; k < 5; k++) {
      const dx = x + (hash(i, k) - 0.5) * 1.6, dy = y + (hash(i, k + 6) - 0.5) * 1.6, s = 0.18 + hash(i, k + 12) * 0.14;
      c.fillStyle = P.dapple[k & 1]; c.beginPath(); c.arc(dx, dy, s, 0, Math.PI * 2); c.fill();
    }
  } });
  region((i) => T[i] === MOUNTAIN, P[MOUNTAIN], { passes: 1, raise: 0.12, band: 0.1 });

  // ---- The drawings, top row first so nearer ones overlap farther ones ----
  const order = [...Array(N).keys()].sort((a, z) => centres[a][1] - centres[z][1] || centres[a][0] - centres[z][0]);
  for (const i of order) {
    const pr = /** @type {Record<number, typeof PROPS[FOREST]>} */ (PROPS)[T[i]];
    if (!pr || hash(i, 50) >= pr.odds) continue;
    const file = pr.files[Math.floor(hash(i, 51) * pr.files.length)];
    const lit = tinted(file, pr.tint), shade = tinted(file, pr.shade);
    if (!lit || !shade) { complete = false; continue; }
    const [x, y] = centres[i];
    const s = pr.scale * (0.9 + hash(i, 52) * 0.2);
    c.save();
    c.translate(x + (hash(i, 53) - 0.5) * 0.25, y + (hash(i, 54) - 0.5) * 0.2);
    if (hash(i, 55) < 0.5) c.scale(-1, 1);
    c.globalAlpha = 0.7;
    c.drawImage(shade, -s + 0.06, -s + 0.08, 2 * s, 2 * s);
    c.globalAlpha = 1;
    c.drawImage(lit, -s, -s, 2 * s, 2 * s);
    c.restore();
  }
  if (T.some((t) => t === FOREST)) {
    // a few glowing spots in the canopy, over the trees
    for (let i = 0; i < N; i++) {
      if (T[i] !== FOREST || hash(i, 60) > 0.5) continue;
      const [x, y] = centres[i];
      c.fillStyle = P.glow[hash(i, 61) < 0.75 ? 0 : 1];
      c.shadowColor = c.fillStyle;
      c.shadowBlur = 0.3 * scale;
      c.beginPath(); c.arc(x + (hash(i, 62) - 0.5) * 1.2, y + (hash(i, 63) - 0.5) * 1.2, 0.045, 0, Math.PI * 2); c.fill();
    }
    c.shadowBlur = 0;
  }

  // ---- Buildings: a raised pad each; a victory hex's is the base ----
  const victory = new Set(game.victory.map((v) => v.cell));
  for (let i = 0; i < N; i++) {
    if (T[i] !== URBAN) continue;
    const [x, y] = centres[i];
    hexAt(i, 0.86, 0.09); c.fillStyle = P.shadow; c.fill();
    hexAt(i, 0.86); c.fillStyle = P.padRim; c.fill();
    hexAt(i, 0.76, 0.03); c.fillStyle = P.pad; c.fill();
    if (victory.has(i)) {
      const im = tinted('base', BASE_TINT);
      if (!im) { complete = false; continue; }
      const box = (1.15 * 180) / BASE_INK;
      c.shadowColor = P.beacon; c.shadowBlur = 0.4 * scale;
      c.drawImage(im, x - box / 2, y - box / 2, box, box);
      c.shadowBlur = 0;
    } else {
      const w = 0.42, h = 0.32, flip = hash(i, 70) < 0.5;
      c.fillStyle = P.roof[0]; c.fillRect(x - w, y - h, 2 * w, 2 * h);
      c.fillStyle = P.roof[1]; c.fillRect(x - w, y - h, 2 * w, h * 0.45);
      c.fillStyle = P.pad; c.fillRect(flip ? x + w * 0.2 : x - w * 0.6, y - h * 0.2, w * 0.4, h * 0.4);
      c.fillStyle = P.window;
      for (let k = 0; k < 4; k++) if (hash(i, 71 + k) < 0.7) c.fillRect(x - w * 0.75 + k * w * 0.45, y + h * 0.45, 0.07, 0.07);
    }
  }

  // ---- The grid, over everything: each edge once, and a dot at each corner ----
  c.beginPath();
  for (let i = 0; i < N; i++) {
    const [x, y] = centres[i];
    for (let k = 0; k < 6; k++) {
      if (across[i * 6 + k] > i) continue;
      const a = corner(x, y, k), z = corner(x, y, k + 1);
      c.moveTo(a[0], a[1]); c.lineTo(z[0], z[1]);
    }
  }
  c.strokeStyle = P.grid;
  c.lineWidth = px;
  c.stroke();
  c.fillStyle = P.dot;
  for (let i = 0; i < N; i++) {
    const [x, y] = centres[i];
    for (let k = 0; k < 6; k++) { const [cx, cy] = corner(x, y, k); c.fillRect(cx - px, cy - px, 2 * px, 2 * px); }
  }
  return { canvas, complete };
}
