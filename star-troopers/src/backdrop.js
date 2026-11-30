// @ts-check
// The board's background in pixel art: ground, terrain, buildings and the
// hex grid, drawn once per game into palette keys (see sprites.js) and
// painted in the world's colours. Presentation only. Everything is placed
// by a hash of a cell or pixel, so a board looks the same every time.
//
// Terrain is drawn bare: no fill under forest, hills or broken ground,
// just the features packed densely over the ground, which goes slightly
// darker under them so the edge of each patch can be found. Water is the
// exception: it's the terrain itself.
//
// The victory sites aren't here: their beacons are animated, so the
// renderer draws them every frame (siteKeys below). Nor is the sky beyond
// the board, which is a tile the renderer repeats (skyKeys below).

import { CLEAR, BROKEN, FOREST, MOUNTAIN, URBAN, LAKE } from './sim.js';
import { SPRITES, DARKER, FEATURES } from './sprites.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./pixgeom.js').PixLayout} PixLayout */

/** A number in [0, 1) from two integers. */
export function hash(/** @type {number} */ i, /** @type {number} */ salt) {
  let h = Math.imul(i + 1, 2654435761) ^ Math.imul(salt + 7, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/** A key buffer: palette keys, one per pixel, row by row. */
function keyBuffer(/** @type {number} */ w, /** @type {number} */ h) {
  const buf = /** @type {string[]} */ (new Array(w * h).fill(''));
  const set = (/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ k) => { if (x >= 0 && y >= 0 && x < w && y < h) buf[y * w + x] = k; };
  /** Draw a sprite with its top-left at (x, y). */
  const blit = (/** @type {string} */ name, /** @type {number} */ x, /** @type {number} */ y, flip = false, /** @type {Record<string, string>|null} */ swap = null) => {
    const s = SPRITES[name];
    for (let r = 0; r < s.h; r++) for (let c = 0; c < s.w; c++) {
      const ch = s.rows[r][flip ? s.w - 1 - c : c];
      if (ch === '.') continue;
      let k = s.legend[ch];
      if (swap && swap[k]) k = swap[k];
      set(x + c, y + r, k);
    }
  };
  return { buf, set, blit };
}

/**
 * A rounded mask of the cells in a set: the hexes' pixels, blurred and
 * thresholded so the corners of a patch round off.
 * @param {PixLayout} L @param {(i: number) => boolean} inSet @param {number} [rad]
 */
function regionMask(L, inSet, rad = 4) {
  const { W, H, cellAt } = L;
  let m = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) m[p] = cellAt[p] >= 0 && inSet(cellAt[p]) ? 1 : 0;
  const tmp = new Float32Array(W * H), n = 2 * rad + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < H; y++) {
      let s = 0;
      for (let x = -rad; x <= rad; x++) s += x >= 0 && x < W ? m[y * W + x] : 0;
      for (let x = 0; x < W; x++) {
        tmp[y * W + x] = s / n;
        const add = x + rad + 1, drop = x - rad;
        s += (add < W ? m[y * W + add] : 0) - (drop >= 0 ? m[y * W + drop] : 0);
      }
    }
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let y = -rad; y <= rad; y++) s += y >= 0 && y < H ? tmp[y * W + x] : 0;
      for (let y = 0; y < H; y++) {
        m[y * W + x] = s / n;
        const add = y + rad + 1, drop = y - rad;
        s += (add < H ? tmp[add * W + x] : 0) - (drop >= 0 ? tmp[drop * W + x] : 0);
      }
    }
  }
  const out = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) out[p] = m[p] > 0.5 ? 1 : 0;
  return out;
}

/**
 * The backdrop as palette keys ('' is outside the board's ground).
 * @param {Game} game @param {PixLayout} L @param {string} world
 * @returns {string[]}
 */
export function backdropKeys(game, L, world) {
  const { W, H, cellAt } = L;
  const T = game.terrain, N = game.grid.N;
  const feat = FEATURES[world];
  const { buf, set, blit } = keyBuffer(W, H);
  const at = (/** @type {number} */ p) => buf[p];

  // ---- The ground: one plate with a lit rim and a shadow below ----
  const board = regionMask(L, () => true, 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    if (board[p]) {
      const h = hash(p, 1);
      buf[p] = !board[p - W] || !board[p - 1] ? 'g4' : h < 0.04 ? 'g3' : h < 0.08 ? 'g1' : 'g2';
    } else if (y > 2 && board[p - 3 * W]) buf[p] = 'out';
  }
  for (let i = 0; i < N; i++) {
    if (T[i] !== CLEAR || hash(i, 40) >= 0.25) continue;
    blit('crater', L.cx[i] - 2 + Math.floor((hash(i, 41) - 0.5) * 10), L.cy[i] - 1 + Math.floor((hash(i, 42) - 0.5) * 10));
  }

  // ---- Water: a sunk region with a rim ----
  const lake = regionMask(L, (i) => T[i] === LAKE);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const p = y * W + x;
    if (!lake[p]) continue;
    if (!lake[p + W] || !lake[p - 1] || !lake[p + 1]) buf[p] = 'out';
    else if (!lake[p - W] || !lake[p - 2 * W]) buf[p] = 'w1';
    else buf[p] = hash(p, 3) < 0.02 ? 'w4' : y % 5 === 0 && hash(Math.floor(x / 4) + y * 99, 4) < 0.3 ? 'w3' : 'w2';
  }

  // ---- Bare terrain: the ground a little darker under each patch ----
  const rough = regionMask(L, (i) => T[i] === BROKEN || T[i] === MOUNTAIN);
  const forest = regionMask(L, (i) => T[i] === FOREST);
  const mount = regionMask(L, (i) => T[i] === MOUNTAIN, 3);
  for (let p = 0; p < W * H; p++) if (rough[p] && buf[p] === 'g2') buf[p] = 'gs';
  for (const mask of [forest, mount]) {
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      const p = y * W + x;
      if (!mask[p]) continue;
      const near = !mask[p - 2] || !mask[p + 2] || !mask[p - 2 * W] || !mask[p + 2 * W];
      const k = buf[p];
      if ((!near || ((x + y) & 1) === 0) && k[0] === 'g' && k !== 'gs') buf[p] = DARKER[k];
    }
  }

  // ---- Features, packed on lattices; nearer (lower) ones drawn last ----
  /** @type {[string, number, number, boolean, boolean][]} name, x, y, mirrored, glowing */
  const feats = [];
  const fits = (/** @type {Uint8Array} */ m, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ up, /** @type {number} */ side) =>
    m[(y + 1) * W + x] && m[(y - up) * W + x] && m[y * W + x - side] && m[y * W + x + side];
  for (let y = 4; y < H - 2; y += 5) for (let x = ((y / 5) & 1) * 3 + 4; x < W - 4; x += 6) {
    const jx = x + Math.floor(hash(x * 7 + y, 81) * 3), jy = y + Math.floor(hash(x + y * 13, 82) * 3);
    if (!fits(forest, jx, jy, 3, 3)) continue;
    const r = hash(jx * 31 + jy, 83), n = feat.forest[r < 0.45 ? 0 : r < 0.75 ? 1 : 2], s = SPRITES[n];
    feats.push([n, jx - (s.w >> 1), jy - s.h + 1, r > 0.5, hash(jx + jy * 7, 84) < 0.15]);
  }
  for (let y = 6; y < H - 2; y += 6) for (let x = ((y / 6) & 1) * 4 + 4; x < W - 4; x += 8) {
    const jx = x + Math.floor(hash(x * 5 + y, 91) * 4), jy = y + Math.floor(hash(x + y * 11, 92) * 3);
    if (!fits(mount, jx, jy, 4, 4)) continue;
    const r = hash(jx * 17 + jy, 93), n = r < 0.35 ? 'crag1' : r < 0.75 ? 'crag2' : 'crag3', s = SPRITES[n];
    feats.push([n, jx - (s.w >> 1), jy - s.h + 1, r > 0.5, false]);
  }
  const broken = regionMask(L, (i) => T[i] === BROKEN);
  for (let i = 0; i < N; i++) { // cracks: short dark walks
    if (T[i] !== BROKEN || hash(i, 98) < 0.4) continue;
    let x = L.cx[i] + Math.floor((hash(i, 99) - 0.5) * 12), y = L.cy[i] + Math.floor((hash(i, 100) - 0.5) * 10);
    for (let k = 0; k < 9; k++) {
      if (broken[y * W + x]) set(x, y, 'out');
      x += hash(i, 101 + k) < 0.7 ? 1 : 0;
      y += hash(i, 111 + k) < 0.5 ? 1 : hash(i, 121 + k) < 0.6 ? 0 : -1;
    }
  }
  for (let y = 6; y < H - 2; y += 6) for (let x = ((y / 6) & 1) * 4 + 4; x < W - 4; x += 8) {
    const jx = x + Math.floor(hash(x * 3 + y, 95) * 4), jy = y + Math.floor(hash(x + y * 7, 96) * 3);
    if (!fits(broken, jx, jy, 3, 4)) continue;
    const r = hash(jx * 13 + jy, 97);
    if (r < 0.18) continue; // gaps
    const pit = r < 0.18 + feat.pits ? (r < 0.18 + feat.pits * 0.5 ? 'pit1' : 'pit2') : '';
    const n = pit || feat.broken[r < 0.5 ? 0 : r < 0.8 ? 1 : 2], s = SPRITES[n];
    if (n.startsWith('pit') || n.startsWith('crater')) blit(n, jx - (s.w >> 1), jy - s.h + 1);
    else feats.push([n, jx - (s.w >> 1), jy - s.h + 1, r > 0.7, false]);
  }
  feats.sort((a, z) => a[2] + SPRITES[a[0]].h - (z[2] + SPRITES[z[0]].h));
  const dim = { f5: 'f3' };
  for (const [n, x, y, flip, glow] of feats) blit(n, x, y, flip, glow ? null : dim);

  // ---- Buildings: a cluster on a darker footprint, one of three designs ----
  const victory = new Set(game.victory.map((v) => v.cell));
  for (let i = 0; i < N; i++) {
    if (T[i] !== URBAN || victory.has(i)) continue;
    const cx = L.cx[i], cy = L.cy[i];
    for (let dy = -4; dy <= 4; dy++) for (let dx = -11; dx <= 11; dx++) {
      if ((dx * dx) / 121 + (dy * dy) / 16 > 1) continue;
      const p = (cy + 3 + dy) * W + cx + dx, k = buf[p];
      if (k && k[0] === 'g') buf[p] = DARKER[k];
    }
    const v = Math.floor(hash(i, 77) * 3);
    if (v === 0) { blit('antenna', cx + 5, cy - 12); blit('dome3', cx - 10, cy - 8); blit('module', cx + 3, cy + 1); }
    else if (v === 1) { blit('module', cx - 11, cy); blit('module', cx + 5, cy, true); blit('tower', cx - 6, cy + 6 - SPRITES.tower.h); }
    else { blit('hangar', cx - 10, cy - 6); blit('antenna', cx - 12, cy - 9); }
  }

  // ---- The grid: hex edges one shade darker, dotted ----
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const p = y * W + x, c = cellAt[p];
    if (c < 0 || (x + y) % 3 === 0) continue;
    if (cellAt[p + 1] !== c || cellAt[p + W] !== c) { const k = at(p); if (DARKER[k] && k !== 'out') buf[p] = DARKER[k]; }
  }
  return buf;
}

/** A site's lights for no one, side 0 and side 1: what the beacon's cyan and pale-blue keys become. */
const SITE_LIGHTS = [{ cy: 'x4', w4: 't3' }, { cy: 'A3', w4: 'A4' }, { cy: 'E3', w4: 'E4' }];

/**
 * A victory site for one frame of its animation: a round landing pad with a
 * dashed glowing ring, two modules and the beacon. Keys for a box `w` × `h`
 * whose centre pixel sits on the cell's centre at (ax, ay). Its lights (the
 * ring, the beacon's bands and tip) are white while no one holds it, else in
 * the holder's colour.
 * @param {number} frame 0–3
 * @param {number} [owner] -1 for no one, else the side holding it
 */
export function siteKeys(frame, owner = -1) {
  const lights = SITE_LIGHTS[owner + 1];
  const w = 25, h = 30, ax = 12, ay = 19;
  const { buf, set, blit } = keyBuffer(w, h);
  for (let dy = -8; dy <= 8; dy++) for (let dx = -11; dx <= 11; dx++) {
    const e = (dx * dx) / 121 + (dy * dy) / 64;
    if (e > 1) continue;
    const ring = e > 0.62 && e <= 0.82, rim = e > 0.88;
    const seg = Math.floor((Math.atan2(dy, dx) + Math.PI) * 12 / Math.PI);
    set(ax + dx, ay + 2 + dy, rim ? 'out' : ring ? (((seg + frame) & 3) < 2 ? lights.cy : 't1') : dy < -5 ? 't2' : 't1');
  }
  blit('module', ax - 11, ay - 1);
  blit('module', ax + 5, ay - 1, true);
  const b = SPRITES['beacon' + (frame & 3)];
  blit('beacon' + (frame & 3), ax - (b.w >> 1), ay + 5 - b.h, false, lights);
  return { buf, w, h, ax, ay };
}


/** A 4×4 ordered dither: thresholds 0–15. */
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * The sky beyond the board, as palette keys for a square tile `T` pixels
 * across that repeats without a seam: sparse stars in three brightnesses (a
 * few of the brightest with a cross) over faint, dithered clouds of dust.
 * Drawn once per game; `salt` varies it between games.
 * @param {number} [T] @param {number} [salt]
 * @returns {string[]}
 */
export function skyKeys(T = 512, salt = 0) {
  const buf = /** @type {string[]} */ (new Array(T * T).fill('bg'));
  /** Smooth noise on a G×G grid that wraps at the tile's edges. */
  const noise = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ G, /** @type {number} */ k) => {
    const cell = T / G, gx = x / cell, gy = y / cell, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
    const v = (/** @type {number} */ a, /** @type {number} */ b) => hash(((a + G) % G) + ((b + G) % G) * G, k + salt);
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    return (v(i, j) * (1 - sx) + v(i + 1, j) * sx) * (1 - sy) + (v(i, j + 1) * (1 - sx) + v(i + 1, j + 1) * sx) * sy;
  };
  // the clouds: two octaves, only the top of their range, dithered in one dark step
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const a = (noise(x, y, 4, 300) * 0.65 + noise(x, y, 16, 310) * 0.35 - 0.58) * 4;
    if (a > 0 && BAYER[(y & 3) * 4 + (x & 3)] < a * 16) buf[y * T + x] = 'nb';
  }
  for (let p = 0; p < T * T; p++) {
    const h = hash(p, 200 + salt);
    if (h < 0.0045) buf[p] = 'st1';
    else if (h < 0.0062) buf[p] = 'st2';
    else if (h < 0.0067) buf[p] = 'st3';
  }
  for (let p = 0; p < T * T; p++) { // a few bright stars get a cross
    if (hash(p, 250 + salt) >= 0.00012) continue;
    const x = p % T, y = Math.floor(p / T);
    buf[p] = 'st3';
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) buf[((y + dy + T) % T) * T + ((x + dx + T) % T)] = 'st2';
  }
  return buf;
}
