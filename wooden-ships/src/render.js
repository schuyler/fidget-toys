// Canvas renderer: sea, islands, ships, balls, effects and the HUD.
// Presentation only: floats and Math.random are fine here. Everything goes
// through a camera (world metres → screen pixels).
//
// The sea wraps round. Every world position is drawn the shortest way round
// from the camera (sx, sy), so the seam where coordinates jump is always
// half a sea away from the middle of the screen, never on it.

import { icos, isin, toRad, angleDiff, batteryDir, windAt, terrainAt, wrapDelta, drawIn, LAND, SHALLOW } from './sim.js';

/** @typedef {import('./sim.js').Game} Game @typedef {import('./sim.js').Events} Events */
/** @typedef {{x: number, y: number, w: number, h: number}} Rect */

export const COLORS = {
  text: '#e8ecff',
  players: ['#4f8fd8', '#e0645a'],
  ocean: '#abe3f5',
  deep: '#8fd3ee',
};

// Tile pieces from the prototype's Tiled map ("corner" terrain set). Key:
// TL·8 + TR·4 + BR·2 + BL·1, a bit set when that corner is at the level.
const SHALLOW_TILES = { 2: 9, 3: 10, 1: 11, 6: 25, 15: 26, 9: 27, 4: 41, 12: 42, 8: 43, 13: 57, 14: 58, 11: 73, 7: 74 };
const BEACH_TILES = { 2: 0, 3: 1, 1: 2, 6: 16, 9: 18, 4: 32, 12: 33, 8: 34, 13: 3, 14: 4, 11: 19, 7: 20 };
const SAND = [67, 68];
// Beach edges with something washed up (a wreck, a cannon, a rock). The
// Tiled map lists them as alternates for the land-to-the-north edge (33,
// key 12); the other edges use them rotated.
const DEBRIS = [80, 82, 84];
const DEBRIS_TURN = { 12: 0, 6: Math.PI / 2, 3: Math.PI, 9: -Math.PI / 2 };
// Grass. The sheet has whole grass tiles and a sand clearing in grass (its
// four pieces are the sand tiles with grass on two sides), but its grass
// edges come only as part of a ready-made island, with a beach rim on their
// far side. GRASS_EDGES are those edges cut off before the rim, with the
// sand made clear, to lay over a sand tile next to grass: [tile, x, y, w, h]
// of the part kept, by where the grass is (E, W, S, N, the diagonals, then
// two sides at once, from the clearing). The clearing's middle, which has a
// darker patch, is left out.
const GRASS = [22, 22, 38, 39, 23];
/** @type {Record<string, [number, number, number, number, number][]>} */
const GRASS_EDGES = {
  E: [[21, 32, 0, 32, 64], [37, 32, 0, 32, 64]],
  W: [[24, 0, 0, 32, 64], [40, 0, 0, 32, 64]],
  S: [[6, 0, 32, 64, 32], [7, 0, 32, 64, 32]],
  N: [[54, 0, 0, 64, 32], [55, 0, 0, 64, 32]],
  SE: [[5, 32, 32, 32, 32]], SW: [[8, 0, 32, 32, 32]], NE: [[53, 32, 0, 32, 32]], NW: [[56, 0, 0, 32, 32]],
  NE2: [[36, 0, 0, 64, 32], [36, 32, 32, 32, 32]], SE2: [[52, 32, 0, 32, 32], [52, 0, 32, 64, 32]],
  SW2: [[51, 0, 0, 32, 32], [51, 0, 32, 64, 32]], NW2: [[35, 0, 0, 64, 32], [35, 0, 32, 32, 32]],
};
/** Two sides with grass (N=8, E=4, S=2, W=1): the clearing's piece for them. */
const GRASS_POCKET = { 12: 'NE2', 6: 'SE2', 3: 'SW2', 9: 'NW2' };

// Palms and plants, drawn over grass and inland sand: [tile, weight on
// sand, weight on grass, largest scale]. 70 is a big palm, 71 a small one,
// 69 a bush, 87 a clump of shoots and 86 a single shoot.
/** @type {[number, number, number, number][]} */
const PLANTS = [[70, 4, 3, 0.85], [71, 4, 3, 1], [69, 1, 3, 1], [87, 2, 3, 1], [86, 1, 2, 1]];
/** Chance out of 100 that a tile has a plant, on sand and on grass. */
const PLANT_ODDS = { sand: 7, grass: 12 };
// Rocks, the same way, on tiles without a plant: plain ones mostly on
// sand, mossy ones (64–66) mostly on grass. 49 and 65 are the big ones.
/** @type {[number, number, number, number][]} */
const ROCKS = [[48, 3, 1, 1], [49, 2, 1, 0.85], [50, 3, 1, 0.95], [64, 1, 3, 1], [65, 1, 2, 0.85], [66, 1, 3, 0.95]];
const ROCK_ODDS = { sand: 9, grass: 7 };
// Offshore rocks (the sim's, not scenery) use the plain grey ones. The rock
// fills about this share of its 64 px square, so it's drawn bigger by that much.
const OFFSHORE_ROCKS = [48, 49, 50];
const ROCK_FILL = 0.7;

/** A small hash of a tile, for picking among pieces. @param {number} i @param {number} j @param {number} salt */
function tileHash(i, j, salt) {
  let h = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(salt, 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return (h ^ (h >>> 15)) >>> 0;
}

/**
 * How far the grass is blended toward the sand's colour (0 is the sheet's
 * own green, 1 is sand), so it sits more quietly with the sand and sea.
 */
const GRASS_SOFTEN = 0.4;

/**
 * A copy of the tile sheet with its greens blended toward sand, by how
 * green each pixel is, so the anti-aliased edges blend smoothly too.
 * @param {HTMLImageElement} tiles @param {number} k how far, 0–1
 */
function softGrassSheet(tiles, k) {
  const c = document.createElement('canvas');
  c.width = tiles.width;
  c.height = tiles.height;
  const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
  x.drawImage(tiles, 0, 0);
  if (k <= 0) return c;
  const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let n = 0; n < p.length; n += 4) {
    const w = k * Math.max(0, Math.min(1, (p[n + 1] - p[n]) / 158)); // the sheet's grass is (46, 204, 113): g − r = 158
    p[n] += (250 - p[n]) * w;
    p[n + 1] += (232 - p[n + 1]) * w;
    p[n + 2] += (194 - p[n + 2]) * w;
  }
  x.putImageData(d, 0, 0);
  return c;
}

/**
 * Each grass edge piece as the parts of tiles it's made from: one part each,
 * except a clearing's piece, whose two parts make one piece.
 * @returns {{dir: string, parts: [number, number, number, number, number][]}[]}
 */
function grassEdgeList() {
  return Object.entries(GRASS_EDGES).flatMap(([dir, list]) => (dir.endsWith('2') ? [{ dir, parts: list }] : list.map((p) => ({ dir, parts: [p] }))));
}
const grassEdgePieces = () => grassEdgeList().map((e) => e.parts);

/**
 * The grass edge pieces on a sheet of their own: each kept part of its tile,
 * in its place, with the sand cleared, so that pieces laid over the same
 * sand tile add up. Piece n is at (n × 64, 0).
 * @param {CanvasImageSource} tiles
 */
function grassEdgeSheet(tiles) {
  // (tiles is the softened sheet: sand is untouched by the softening, so it's still found and cleared below)
  const list = grassEdgePieces();
  const c = document.createElement('canvas');
  c.width = 64 * list.length;
  c.height = 64;
  const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
  list.forEach((parts, n) => {
    for (const [id, sx, sy, w, h] of parts) x.drawImage(tiles, (id % 16) * 64 + sx, Math.floor(id / 16) * 64 + sy, w, h, n * 64 + sx, sy, w, h);
  });
  const d = x.getImageData(0, 0, c.width, c.height);
  for (let k = 0; k < d.data.length; k += 4) {
    const r = d.data[k], gr = d.data[k + 1], b = d.data[k + 2];
    if (Math.abs(r - 250) + Math.abs(gr - 232) + Math.abs(b - 194) < 16 || Math.abs(r - 253) + Math.abs(gr - 238) + Math.abs(b - 206) < 8) d.data[k + 3] = 0;
  }
  x.putImageData(d, 0, 0);
  return c;
}

/**
 * Which tiles are grass, for the whole sea: a tile all of whose corners are
 * land, and so are the eight tiles round it, so every island keeps at least
 * a tile of beach. Then sand left between grass on two opposite sides, or
 * in a corner of grass that doesn't reach round it, is made grass too (if
 * it qualifies), because the sheet has no pieces for those.
 * @param {Game} g
 */
function grassMap(g) {
  const { W, H, corners } = g;
  const idx = (/** @type {number} */ i, /** @type {number} */ j) => ((j % H + H) % H) * W + ((i % W + W) % W);
  const solid = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      solid[j * W + i] = corners[idx(i, j)] === LAND && corners[idx(i + 1, j)] === LAND && corners[idx(i, j + 1)] === LAND && corners[idx(i + 1, j + 1)] === LAND ? 1 : 0;
    }
  }
  const inland = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let ok = 1;
      for (let dj = -1; dj <= 1 && ok; dj++) for (let di = -1; di <= 1; di++) if (!solid[idx(i + di, j + dj)]) { ok = 0; break; }
      inland[j * W + i] = ok;
    }
  }
  const grass = inland.slice();
  for (let changed = true; changed;) {
    changed = false;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        if (grass[j * W + i] || !inland[j * W + i]) continue;
        const at = (/** @type {number} */ di, /** @type {number} */ dj) => grass[idx(i + di, j + dj)];
        const n = at(0, -1), e = at(1, 0), s = at(0, 1), w = at(-1, 0);
        if ((n && s) || (e && w) || (n && e && !at(1, -1)) || (e && s && !at(1, 1)) || (s && w && !at(-1, 1)) || (w && n && !at(-1, -1))) {
          grass[j * W + i] = 1;
          changed = true;
        }
      }
    }
  }
  return grass;
}

/**
 * Load the sprite sheet (with its XML atlas), the terrain tiles and the
 * compass arrow.
 * @param {string} base URL of the assets directory, ending in /
 */
export async function loadAssets(base) {
  const img = (/** @type {string} */ src) => new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error(`could not load ${src}`));
    i.src = base + src;
  });
  const [sheet, tiles, arrow, xml] = await Promise.all([
    img('shipsMiscellaneous_sheet.png'), img('tiles_sheet.png'), img('arrow.png'),
    fetch(base + 'shipsMiscellaneous_sheet.xml').then((r) => r.text()),
  ]);
  /** @type {Map<string, Rect>} */
  const atlas = new Map();
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  for (const el of doc.querySelectorAll('SubTexture')) {
    const n = (/** @type {string} */ k) => Number(el.getAttribute(k));
    atlas.set(String(el.getAttribute('name')).replace(/\.png$/, ''), { x: n('x'), y: n('y'), w: n('width'), h: n('height') });
  }
  const tilesImg = /** @type {HTMLImageElement} */ (tiles);
  const grassTiles = softGrassSheet(tilesImg, GRASS_SOFTEN);
  return { sheet: /** @type {HTMLImageElement} */ (sheet), tiles: tilesImg, grassTiles, grassEdges: grassEdgeSheet(grassTiles), arrow: /** @type {HTMLImageElement} */ (arrow), atlas };
}
/** @typedef {Awaited<ReturnType<typeof loadAssets>>} Assets */

/** Metres of sea across the screen's short side: about 11 ship lengths, so a ship is ~35 px on a phone. */
export const VIEW_SHORT = 450;
/** Forward speeds (m/s) at which the bow wave starts, and reaches full size. */
const BOW_WAVE_MIN = 0.8, BOW_WAVE_FULL = 7.2;
/** After a wind shift: real seconds the sails flog, and the cat's paw takes to cross the view. */
const FLOG_TIME = 1.2, PAW_TIME = 2;
/** The cat's paw: how many ripples, and how deep its band is (metres, downwind). */
const PAW_MARKS = 110, PAW_WIDTH = 80;
/** Tiles per side of a pre-drawn chunk of islands, and how many chunks to keep. */
const CHUNK = 16;
const MAX_CHUNKS = 40;

/** Safe-area insets, read from the #safe-probe element (JS can't read env()). */
function safeInsets() {
  const probe = document.getElementById('safe-probe');
  if (!probe) return { top: 0, bottom: 0, left: 0, right: 0 };
  const st = getComputedStyle(probe);
  const n = (/** @type {string} */ v) => parseFloat(v) || 0;
  return { top: n(st.paddingTop), bottom: n(st.paddingBottom), left: n(st.paddingLeft), right: n(st.paddingRight) };
}

/**
 * @typedef {{ x: number, y: number, vx: number, vy: number, life: number, max: number,
 *   kind: 'smoke'|'ring'|'dust'|'flash'|'boom'|'wood'|'foam', size: number, rot: number, spin: number, sprite?: string }} Fx
 * @typedef {{ x: number, y: number, r: number, battery: number, reload: number, firing: boolean, pressed: boolean, label: string }} FireButton
 */

/**
 * @param {HTMLCanvasElement} canvas
 * @param {Assets} assets
 */
export function createRenderer(canvas, assets) {
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  let dpr = 1, cw = 0, ch = 0;
  /** camera: screen = o + world × scale, centred on (camX, camY) */
  let scale = 1, ox = 0, oy = 0;
  let camX = 0, camY = 0, camReady = false;
  /** where the off-screen enemy arrow was last drawn, for tests */
  /** @type {{x: number, y: number, dist: number}|null} */ let arrow = null;
  /** the draw countdown last drawn, for tests */
  /** @type {string|null} */ let clock = null;
  let safe = { top: 0, bottom: 0, left: 0, right: 0 };
  /** @type {Game|null} */ let game = null;
  /** which tiles are drawn as grass (see grassMap) */
  /** @type {Uint8Array} */ let grass = new Uint8Array(0);
  /** island layer chunks, least recently used first */
  /** @type {Map<number, {canvas: HTMLCanvasElement, X0: number, Y0: number}>} */ const chunks = new Map();
  /** previous tick's ship poses, for interpolation */
  /** @type {{x: number, y: number, heading: number}[]} */ let prev = [];
  /** @type {{x: number, y: number}[]} */ let prevBalls = [];
  /** @type {Fx[]} */ let fx = [];
  /** @type {{x: number, y: number, len: number, life: number}[]} */ let streaks = [];
  let shake = 0;
  /** frames drawn shaken (for tests) */
  let shook = 0;
  /**
   * Reduce Motion, the system's accessibility setting: no screen shake, and
   * the cat's paw fades in place rather than sweeping across the screen.
   * What carries the game (crests, wakes, sails) moves as before.
   */
  let still = false;
  let time = 0;
  /** how slack each ship's sail is drawn, 0–1, easing toward whether she's in a wind shadow */
  /** @type {WeakMap<object, number>} */ let slackShown = new WeakMap();
  /** real seconds since the last frame, for easing what's drawn */
  let frameDt = 0;
  /** real seconds of flogging sails left, after a wind shift */
  let flog = 0;
  /**
   * A cat's paw: after a wind shift, a band of ruffled water already turned
   * to the new wind sweeps across the view from upwind. t is real seconds
   * since the shift; marks are its ripples, placed when it starts.
   * @type {{t: number, ux: number, uy: number, marks: {a: number, b: number, len: number}[]}|null}
   */
  let paw = null;
  /** @type {'drag'|'wheel'} */ let steer = 'drag';
  /**
   * The view: flip turns the sea 180° about the screen's centre (an online
   * guest, so their ship starts at the bottom heading up, as the host's
   * does); local is the ship this screen sails, whose hits shake it.
   */
  let view = { flip: false, local: 0 };
  /** the wheel's drawn turn (radians), easing back to centre after it's let go */
  let wheelShown = 0;

  /** Drag steering, or a wheel at the bottom of the screen. @param {'drag'|'wheel'} mode */
  function setSteering(mode) {
    steer = mode;
    wheelShown = 0;
  }

  /** @param {{ flip: boolean, local: number }} v */
  function setView(v) {
    view = { ...v };
    camReady = false;
  }

  /** @param {Game} g */
  function setGame(g) {
    game = g;
    grass = grassMap(g);
    fx = [];
    streaks = [];
    flog = 0;
    paw = null;
    slackShown = new WeakMap();
    camReady = false;
    chunks.clear();
    snapshot();
    layout();
  }

  function snapshot() {
    if (!game) return;
    prev = game.ships.map((s) => ({ x: s.x, y: s.y, heading: s.heading }));
    prevBalls = game.balls.map((b) => ({ x: b.x, y: b.y }));
  }

  function layout() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cw = window.innerWidth;
    ch = window.innerHeight;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    safe = safeInsets();
    if (!game) return;
    scale = Math.min(cw, ch) / VIEW_SHORT;
    camReady = false;
    chunks.clear(); // drawn for the old scale
  }

  /**
   * Islands never move, so they're drawn once per chunk of CHUNK × CHUNK
   * tiles, at screen resolution, when a chunk first comes into view. The sea
   * is far bigger than the screen, so far-off chunks are dropped again.
   * @param {number} ci @param {number} cj
   */
  function chunk(ci, cj) {
    const key = ci * 4096 + cj;
    let c = chunks.get(key);
    if (c) { chunks.delete(key); chunks.set(key, c); return c; } // most recently used goes last
    c = buildChunk(ci, cj);
    chunks.set(key, c);
    while (chunks.size > MAX_CHUNKS) chunks.delete(/** @type {number} */ (chunks.keys().next().value));
    return c;
  }

  /** @param {number} ci @param {number} cj */
  function buildChunk(ci, cj) {
    const g = /** @type {Game} */ (game);
    const ts = scale * dpr; // pixels per metre
    const t = g.params.tile * ts;
    const i0 = ci * CHUNK, j0 = cj * CHUNK;
    const ni = Math.min(CHUNK, g.W - i0), nj = Math.min(CHUNK, g.H - j0);
    // One pixel grid for the whole sea: a chunk covers pixels X0…X1, so
    // neighbouring chunks meet exactly, with no seam.
    const X0 = Math.round(i0 * t), Y0 = Math.round(j0 * t);
    const X1 = Math.round((i0 + ni) * t), Y1 = Math.round((j0 + nj) * t);
    const canvasEl = document.createElement('canvas');
    canvasEl.width = Math.max(1, X1 - X0);
    canvasEl.height = Math.max(1, Y1 - Y0);
    const c = /** @type {CanvasRenderingContext2D} */ (canvasEl.getContext('2d'));
    c.imageSmoothingQuality = 'high';
    c.fillStyle = COLORS.ocean;
    c.fillRect(0, 0, canvasEl.width, canvasEl.height);
    // A faint swell so open water isn't flat. Each chunk also draws its
    // neighbours' swells (same seeded positions), so none are cut at the
    // seams, and the sea wraps: the neighbour past the last chunk is the
    // first, which may be wider than a short last chunk.
    c.globalAlpha = 0.18;
    c.fillStyle = COLORS.deep;
    const nci = Math.ceil(g.W / CHUNK), ncj = Math.ceil(g.H / CHUNK);
    const wrapC = (/** @type {number} */ k, /** @type {number} */ n) => (k + n) % n;
    const span = (/** @type {number} */ k, /** @type {number} */ size) => Math.min(CHUNK, size - k * CHUNK); // tiles in chunk k
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const ni2 = wrapC(ci + di, nci), nj2 = wrapC(cj + dj, ncj);
        const wi = span(ni2, g.W), wj = span(nj2, g.H);
        const offI = di === 0 ? 0 : di > 0 ? ni : -wi, offJ = dj === 0 ? 0 : dj > 0 ? nj : -wj;
        let h = (ni2 * 73856093) ^ (nj2 * 19349663) ^ 0x5bd1e995;
        const rnd = () => { h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0; return ((h >>> 0) % 10000) / 10000; };
        for (let k = 0; k < (CHUNK * CHUNK) / 6; k++) {
          const x = (offI + rnd() * wi) * t, y = (offJ + rnd() * wj) * t;
          c.beginPath();
          c.ellipse(x, y, t * (0.6 + rnd()), t * 0.18, 0, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
    c.globalAlpha = 1;
    const at = (/** @type {number} */ i, /** @type {number} */ j) => g.corners[(j % g.H) * g.W + (i % g.W)]; // the last row and column wrap to the first
    /** Draw a 64 px square of an image (the tiles, unless given) on tile (i, j), turned by `turn` radians clockwise. */
    const piece = (/** @type {number} */ id, /** @type {number} */ i, /** @type {number} */ j, turn = 0, src = /** @type {CanvasImageSource} */ (assets.tiles)) => {
      const x0 = Math.round(i * t) - X0, y0 = Math.round(j * t) - Y0;
      const x1 = Math.round((i + 1) * t) - X0, y1 = Math.round((j + 1) * t) - Y0;
      const row = src === assets.grassEdges; // the edge sheet is one row; the others are the 16-wide tile sheet
      const sx = row ? id * 64 : (id % 16) * 64, sy = row ? 0 : Math.floor(id / 16) * 64;
      if (!turn) { c.drawImage(src, sx, sy, 64, 64, x0, y0, x1 - x0, y1 - y0); return; }
      c.save();
      c.translate((x0 + x1) / 2, (y0 + y1) / 2);
      c.rotate(turn);
      c.drawImage(src, sx, sy, 64, 64, -(x1 - x0) / 2, -(y1 - y0) / 2, x1 - x0, y1 - y0);
      c.restore();
    };
    for (const [level, set] of /** @type {[number, Record<number, number>][]} */ ([[SHALLOW, SHALLOW_TILES], [LAND, BEACH_TILES]])) {
      for (let j = j0; j < j0 + nj; j++) {
        for (let i = i0; i < i0 + ni; i++) {
          const key = (at(i, j) >= level ? 8 : 0) | (at(i + 1, j) >= level ? 4 : 0) | (at(i + 1, j + 1) >= level ? 2 : 0) | (at(i, j + 1) >= level ? 1 : 0);
          if (!key) continue;
          if (key === 15 && level === LAND) {
            piece(SAND[Math.abs((i * 73856093) ^ (j * 19349663)) % 2], i, j);
          } else if (level === LAND && key in DEBRIS_TURN && tileHash(i % g.W, j % g.H, 1) % 9 === 0) {
            piece(DEBRIS[tileHash(i % g.W, j % g.H, 2) % DEBRIS.length], i, j, DEBRIS_TURN[/** @type {12|6|3|9} */ (key)]);
          } else {
            const id = set[key];
            if (id !== undefined) piece(id, i, j);
          }
        }
      }
    }
    // Grass over the sand, and its edges on the sand tiles round it.
    const gi = (/** @type {number} */ i, /** @type {number} */ j) => grass[((j + g.H) % g.H) * g.W + ((i + g.W) % g.W)];
    /** @type {Map<string, number[]>} pieces on the grass edge sheet, by direction */
    const byDir = new Map();
    grassEdgeList().forEach(({ dir }, n) => byDir.set(dir, [...(byDir.get(dir) ?? []), n]));
    const edge = (/** @type {string} */ dir, /** @type {number} */ i, /** @type {number} */ j) => {
      const ns = /** @type {number[]} */ (byDir.get(dir));
      piece(ns[tileHash(i, j, dir.charCodeAt(0)) % ns.length], i, j, 0, assets.grassEdges);
    };
    for (let j = j0; j < j0 + nj; j++) {
      for (let i = i0; i < i0 + ni; i++) {
        if (gi(i, j)) {
          const h = tileHash(i, j, 3) % 16;
          piece(GRASS[h < 13 ? h % 4 : 4], i, j, 0, assets.grassTiles); // flowers on about 1 in 5
          continue;
        }
        const n = gi(i, j - 1), e = gi(i + 1, j), s = gi(i, j + 1), w = gi(i - 1, j);
        if (!(n || e || s || w || gi(i - 1, j - 1) || gi(i + 1, j - 1) || gi(i + 1, j + 1) || gi(i - 1, j + 1))) continue;
        const sides = (n ? 8 : 0) | (e ? 4 : 0) | (s ? 2 : 0) | (w ? 1 : 0);
        if (sides in GRASS_POCKET) edge(GRASS_POCKET[/** @type {12|6|3|9} */ (sides)], i, j);
        else {
          if (e) edge('E', i, j);
          if (w) edge('W', i, j);
          if (s) edge('S', i, j);
          if (n) edge('N', i, j);
        }
        if (!s && !e && gi(i + 1, j + 1)) edge('SE', i, j);
        if (!s && !w && gi(i - 1, j + 1)) edge('SW', i, j);
        if (!n && !e && gi(i + 1, j - 1)) edge('NE', i, j);
        if (!n && !w && gi(i - 1, j - 1)) edge('NW', i, j);
      }
    }
    // Palms, plants and rocks. Each chunk also draws those of the ring of tiles
    // round it, in the same order, so one that hangs over a chunk's edge
    // isn't cut off there.
    const solidAt = (/** @type {number} */ i, /** @type {number} */ j) => at((i + g.W) % g.W, (j + g.H) % g.H) === LAND && at((i + 1 + g.W) % g.W, (j + g.H) % g.H) === LAND &&
      at((i + g.W) % g.W, (j + 1 + g.H) % g.H) === LAND && at((i + 1 + g.W) % g.W, (j + 1 + g.H) % g.H) === LAND;
    for (let j = j0 - 1; j <= j0 + nj; j++) {
      for (let i = i0 - 1; i <= i0 + ni; i++) {
        const wi = (i + g.W) % g.W, wj = (j + g.H) % g.H; // hashed by where the tile is on the sea, so every chunk agrees
        if (!solidAt(i, j)) continue;
        const onGrass = gi(i, j);
        // A plant, or failing that a rock (rolled separately, so adding rocks didn't move the plants)
        const odds = (/** @type {{sand: number, grass: number}} */ o) => (onGrass ? o.grass : o.sand);
        const set = tileHash(wi, wj, 4) % 100 < odds(PLANT_ODDS) ? PLANTS : tileHash(wi, wj, 10) % 100 < odds(ROCK_ODDS) ? ROCKS : null;
        if (!set) continue;
        const weights = set.map((pl) => pl[onGrass ? 2 : 1]);
        let pick = tileHash(wi, wj, set === PLANTS ? 5 : 11) % weights.reduce((a, b) => a + b, 0), k = 0;
        while (pick >= weights[k]) pick -= weights[k++];
        const [id, , , most] = set[k];
        const r = (/** @type {number} */ salt) => (tileHash(wi, wj, salt) % 1000) / 1000;
        const size = t * most * (0.8 + 0.2 * r(6));
        c.save();
        c.translate((i + 0.5 + (r(7) - 0.5) * 0.4) * t - X0, (j + 0.5 + (r(8) - 0.5) * 0.4) * t - Y0);
        c.rotate(r(9) * Math.PI * 2);
        // A soft shadow under plants (not rocks), so they show on grass of their own green.
        // Shadow offsets ignore the rotation, so every shadow falls the same way.
        if (set === PLANTS) {
          c.shadowColor = 'rgba(20, 60, 30, 0.45)';
          c.shadowBlur = t * 0.08;
          c.shadowOffsetX = t * 0.06;
          c.shadowOffsetY = t * 0.09;
        }
        c.drawImage(assets.tiles, (id % 16) * 64, Math.floor(id / 16) * 64, 64, 64, -size / 2, -size / 2, size, size);
        c.restore();
      }
    }
    // Offshore rocks: a pale patch of broken water, a ring of foam, then the
    // rock, sized to the one the sim has. The ring of tiles round the chunk
    // too, so a rock on a chunk's edge isn't cut off.
    for (let j = j0 - 1; j <= j0 + nj; j++) {
      for (let i = i0 - 1; i <= i0 + ni; i++) {
        const wi = (i + g.W) % g.W, wj = (j + g.H) % g.H;
        const k = g.rockGrid[wj * g.W + wi];
        if (!k) continue;
        const rock = g.rocks[k - 1];
        const x = (rock.x + (i - wi) * g.params.tile) * ts - X0, y = (rock.y + (j - wj) * g.params.tile) * ts - Y0;
        const rr = rock.r * ts;
        c.fillStyle = 'rgba(205, 240, 250, 0.55)';
        c.beginPath();
        c.arc(x, y, rr + 5 * ts, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        c.lineWidth = 1.5 * ts;
        c.beginPath();
        c.arc(x, y, rr + 2 * ts, 0, Math.PI * 2);
        c.stroke();
        const id = OFFSHORE_ROCKS[tileHash(wi, wj, 12) % OFFSHORE_ROCKS.length];
        const size = (2 * rr) / ROCK_FILL;
        c.save();
        c.translate(x, y);
        c.rotate(((tileHash(wi, wj, 13) % 1000) / 1000) * Math.PI * 2);
        c.drawImage(assets.tiles, (id % 16) * 64, Math.floor(id / 16) * 64, 64, 64, -size / 2, -size / 2, size, size);
        c.restore();
      }
    }
    return { canvas: canvasEl, X0, Y0 };
  }

  /**
   * The chunks of island layer that are on screen. The view can straddle
   * the seam, so it's drawn from each copy of the sea it overlaps (copy
   * (m, n) is the sea shifted by m × seaW, n × seaH), shifted by whole
   * device pixels so the copies meet without a gap.
   */
  function drawTerrain() {
    if (!game) return;
    const g = game;
    const cm = CHUNK * g.params.tile; // metres per chunk
    const nci = Math.ceil(g.W / CHUNK), ncj = Math.ceil(g.H / CHUNK);
    const t = g.params.tile * scale * dpr; // device pixels per tile
    const PW = Math.round(g.W * t), PH = Math.round(g.H * t); // device pixels per copy
    // The view in world metres: camX ± half the screen, so it may run past 0 or seaW.
    const x0 = -ox / scale, y0 = -oy / scale, x1 = (cw - ox) / scale, y1 = (ch - oy) / scale;
    // Whole device pixels, unscaled: the camera offset is rounded for the islands.
    const px = Math.round(ox * dpr), py = Math.round(oy * dpr);
    const tf = ctx.getTransform(); // dpr scale, plus any screen shake and the flip
    ctx.save();
    // A flipped view negates both axes: still whole pixels, turned 180°, not mirrored.
    ctx.setTransform(Math.sign(tf.a), 0, 0, Math.sign(tf.d), Math.round(tf.e), Math.round(tf.f));
    for (let n = Math.floor(y0 / g.seaH); n * g.seaH < y1; n++) {
      for (let m = Math.floor(x0 / g.seaW); m * g.seaW < x1; m++) {
        // This copy's share of the view, in the sea's own metres.
        const lx0 = Math.max(0, x0 - m * g.seaW), lx1 = Math.min(g.seaW, x1 - m * g.seaW);
        const ly0 = Math.max(0, y0 - n * g.seaH), ly1 = Math.min(g.seaH, y1 - n * g.seaH);
        for (let cj = Math.floor(ly0 / cm); cj < ncj && cj * cm < ly1; cj++) {
          for (let ci = Math.floor(lx0 / cm); ci < nci && ci * cm < lx1; ci++) {
            const c = chunk(ci, cj);
            ctx.drawImage(c.canvas, px + m * PW + c.X0, py + n * PH + c.Y0);
          }
        }
      }
    }
    ctx.restore();
  }

  /**
   * Follow your ship, leading a little the way she's moving; when the enemy
   * is near, pan toward the middle so both fit, but never push your ship
   * out of the middle 60% of the screen. Smoothed. The sea wraps, so the
   * camera goes the shortest way round and is kept inside [0, seaW).
   * @param {{x: number, y: number}[]} poses @param {number} you @param {number} dt @param {number} ts
   */
  function updateCamera(poses, you, dt, ts) {
    if (!game) return;
    const g = game;
    const me = poses[you], ship = g.ships[you];
    const vw = cw / scale, vh = ch / scale;
    let tx = me.x, ty = me.y;
    const foeIdx = g.ships.findIndex((s) => s.side !== ship.side);
    if (foeIdx >= 0) {
      const f = poses[foeIdx];
      tx = me.x + wrapDelta(f.x - me.x, g.seaW) / 2;
      ty = me.y + wrapDelta(f.y - me.y, g.seaH) / 2;
    }
    // lead: where she'll be in about a second and a half
    tx += Math.max(-vw * 0.2, Math.min(vw * 0.2, ship.vx * ts * 1.5));
    ty += Math.max(-vh * 0.2, Math.min(vh * 0.2, ship.vy * ts * 1.5));
    tx = Math.max(me.x - vw * 0.3, Math.min(me.x + vw * 0.3, tx));
    // Your ship may sit high on the screen but not low, where the controls
    // are. Turned round, the bottom of the screen is north (−y).
    const below = Math.max(0.1, Math.min(0.3, (controlsTop() - 50) / ch - 0.5));
    if (view.flip) ty = Math.max(me.y - vh * 0.3, Math.min(me.y + vh * below, ty));
    else ty = Math.max(me.y - vh * below, Math.min(me.y + vh * 0.3, ty));
    if (!camReady) { camX = tx; camY = ty; camReady = true; }
    const k = 1 - Math.exp(-dt * 2.5);
    camX += wrapDelta(tx - camX, g.seaW) * k;
    camY += wrapDelta(ty - camY, g.seaH) * k;
    camX -= Math.floor(camX / g.seaW) * g.seaW;
    camY -= Math.floor(camY / g.seaH) * g.seaH;
    ox = cw / 2 - camX * scale;
    oy = ch / 2 - camY * scale;
  }

  /** World x or y, the shortest way round from the camera. @param {number} x */
  const nearX = (x) => (game ? camX + wrapDelta(x - camX, game.seaW) : x);
  const nearY = (/** @type {number} */ y) => (game ? camY + wrapDelta(y - camY, game.seaH) : y);
  /** @param {number} x */
  const sx = (x) => ox + nearX(x) * scale;
  const sy = (/** @type {number} */ y) => oy + nearY(y) * scale;
  /**
   * World metres → where they are on screen, flip included. World drawing
   * uses sx/sy inside the flipped transform; things drawn straight on the
   * screen (the enemy arrow) use this. @param {number} x @param {number} y
   */
  const toScreen = (x, y) => (view.flip ? { x: cw - sx(x), y: ch - sy(y) } : { x: sx(x), y: sy(y) });

  /** @param {Events} ev */
  function onTick(ev) {
    if (!game) return;
    const g = game;
    snapshot();
    const w = windAt(g);
    // A wind shift isn't announced, but it shows: the sails flog and a cat's
    // paw runs across the water, turned to where the wind is going.
    if (ev.shift) {
      flog = FLOG_TIME;
      const to = g.wind.toDir;
      const marks = [];
      for (let i = 0; i < PAW_MARKS; i++) marks.push({ a: Math.random() * 2 - 1, b: (Math.random() - 0.5) * PAW_WIDTH, len: 8 + Math.random() * 9 });
      paw = { t: 0, ux: -icos(to), uy: -isin(to), marks };
    }
    for (const f of ev.fired) {
      const ship = g.ships[f.ship];
      fx.push({ x: f.x + f.dx * 2, y: f.y + f.dy * 2, vx: 0, vy: 0, life: 0.12, max: 0.12, kind: 'flash', size: 9, rot: Math.atan2(f.dy, f.dx), spin: 0 });
      for (let i = 0; i < 4; i++) {
        fx.push({
          x: f.x + f.dx * 3, y: f.y + f.dy * 3,
          vx: f.dx * (6 + Math.random() * 6) + w.x * 0.8 + ship.vx, vy: f.dy * (6 + Math.random() * 6) + w.y * 0.8 + ship.vy,
          life: 1.2 + Math.random() * 0.8, max: 2, kind: 'smoke', size: 3 + Math.random() * 3, rot: 0, spin: 0,
        });
      }
    }
    for (const h of ev.hits) {
      fx.push({ x: h.x, y: h.y, vx: 0, vy: 0, life: 0.35, max: 0.35, kind: 'boom', size: 14, rot: Math.random() * 6, spin: 0, sprite: Math.random() < 0.5 ? 'explosion2' : 'explosion3' });
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 8;
        fx.push({ x: h.x, y: h.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.9, max: 0.9, kind: 'wood', size: 3, rot: a, spin: (Math.random() - 0.5) * 12, sprite: `wood (${1 + Math.floor(Math.random() * 4)})` });
      }
      if (h.ship === view.local) shake = Math.min(1, shake + 0.25);
    }
    // Striking a rock: broken water, and splinters for each crew lost.
    for (const r of ev.rocks) {
      if (r.kts < 1) continue; // just grinding against it
      fx.push({ x: r.x, y: r.y, vx: 0, vy: 0, life: 0.7, max: 0.7, kind: 'ring', size: 6, rot: 0, spin: 0 });
      for (let i = 0; i < Math.min(8, 2 * r.crew); i++) {
        const a = Math.random() * Math.PI * 2, v = 3 + Math.random() * 6;
        fx.push({ x: r.x, y: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.9, max: 0.9, kind: 'wood', size: 3, rot: a, spin: (Math.random() - 0.5) * 12, sprite: `wood (${1 + Math.floor(Math.random() * 4)})` });
      }
      if (r.crew && r.ship === view.local) shake = Math.min(1, shake + 0.15 + 0.05 * r.crew);
    }
    for (const s of ev.splashes) {
      if (s.wreck) {
        for (let i = 0; i < 2; i++) {
          const a = Math.random() * Math.PI * 2, v = 3 + Math.random() * 5;
          fx.push({ x: s.x, y: s.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.7, max: 0.7, kind: 'wood', size: 3, rot: a, spin: (Math.random() - 0.5) * 12, sprite: `wood (${1 + Math.floor(Math.random() * 4)})` });
        }
      } else if (s.land) fx.push({ x: s.x, y: s.y, vx: 0, vy: 0, life: 0.6, max: 0.6, kind: 'dust', size: 5, rot: 0, spin: 0 });
      else fx.push({ x: s.x, y: s.y, vx: 0, vy: 0, life: 0.7, max: 0.7, kind: 'ring', size: 5, rot: 0, spin: 0 });
    }
    // Wash: foam left on her track every third tick. One lobe down the
    // middle; each blob spreads as it fades, so the wash widens behind her.
    if (g.tick % 3 === 0) {
      for (const ship of g.ships) {
        const v = Math.hypot(ship.vx, ship.vy);
        if (v < 0.8) continue;
        const c = icos(ship.heading), s = isin(ship.heading), L = ship.type.length / 2;
        fx.push({ x: ship.x - c * L * 0.8, y: ship.y - s * L * 0.8, vx: 0, vy: 0, life: 2.5, max: 2.5, kind: 'foam', size: 2 + Math.min(3, v * 0.4), rot: 0, spin: 0 });
      }
    }
  }

  /**
   * @param {number} alpha 0–1 between the previous tick and this one
   * @param {number} dt real seconds since the last frame
   * @param {{ you: number, buttons: FireButton[], rudder: number|null, wheel: {turn: number, held: boolean}|null, overlay: Overlay|null, timeScale: number }} ui
   */
  function draw(alpha, dt, ui) {
    if (!game) return;
    const g = game;
    time += dt;
    frameDt = dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d1020';
    ctx.fillRect(0, 0, cw, ch);
    const poses = g.ships.map((s, i) => {
      const p = prev[i] ?? s;
      // the shortest way, in case she crossed the seam this tick
      return { x: p.x + wrapDelta(s.x - p.x, g.seaW) * alpha, y: p.y + wrapDelta(s.y - p.y, g.seaH) * alpha, heading: p.heading + angleDiff(p.heading, s.heading) * alpha };
    });
    updateCamera(poses, ui.you, dt, ui.timeScale);

    ctx.save();
    if (shake > 0) {
      if (!still) {
        const k = shake * 4;
        ctx.translate((Math.random() - 0.5) * k, (Math.random() - 0.5) * k);
        shook++;
      }
      shake = Math.max(0, shake - dt * 2.5);
    }
    // Turned round about the screen's centre, which is where the camera
    // points, so the camera itself needs no other change.
    if (view.flip) { ctx.translate(cw, ch); ctx.rotate(Math.PI); }
    drawTerrain();

    drawStreaks(dt, ui.timeScale);
    drawPaw(dt);
    flog = Math.max(0, flog - dt);
    drawFx(dt, ui.timeScale, ['foam', 'ring']);
    const me = g.ships[ui.you];
    g.ships.forEach((s, i) => drawShip(s, poses[i]));
    drawBalls(alpha);
    drawFx(dt, ui.timeScale, ['smoke', 'dust', 'flash', 'boom', 'wood']);
    ctx.restore();

    drawEnemyArrow(poses, ui.you);
    drawCompass();
    drawCrew(ui.you);
    drawClock();
    if (steer === 'wheel' && ui.wheel) drawWheel(ui.wheel, dt);
    for (const b of ui.buttons) drawButton(b, me);
    if (ui.rudder !== null && steer === 'drag') drawRudder(ui.rudder);
    if (ui.overlay) drawOverlay(ui.overlay);
  }

  /**
   * Wave crests drift downwind across the sea. They're placed in world metres
   * and the camera follows your ship, so on screen they move at the apparent
   * wind: sailing into the wind they come at you, running before it they
   * nearly stand still. Each crest is a short arc across the wind, bowed the
   * way it's rolling, so it shows direction even in a still frame; stronger
   * wind makes bigger crests. @param {number} dt @param {number} ts
   */
  function drawStreaks(dt, ts) {
    if (!game) return;
    const w = windAt(game);
    const ws = Math.hypot(w.x, w.y);
    // In world metres, so they slide past as the camera pans.
    const vx0 = -ox / scale, vy0 = -oy / scale, vw = cw / scale, vh = ch / scale;
    const spawn = (/** @type {{x: number, y: number, len: number, life: number}} */ s) => {
      s.x = vx0 + Math.random() * vw; s.y = vy0 + Math.random() * vh; s.life = 2 + Math.random() * 2;
    };
    const want = Math.round((cw * ch) / 11000);
    while (streaks.length < want) {
      const s = { x: 0, y: 0, len: (11 + Math.random() * 11) / scale, life: 0 };
      spawn(s);
      s.life = Math.random() * 3;
      streaks.push(s);
    }
    if (ws === 0) return;
    const ux = w.x / ws, uy = w.y / ws; // the way it blows
    const px = -uy, py = ux; // across it
    const v = ws * ts;
    const m = 40 / scale;
    const { windMin, windMax } = game.params;
    const size = 0.7 + 0.6 * Math.max(0, Math.min(1, (game.wind.speed - windMin) / (windMax - windMin)));
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    for (const s of streaks) {
      s.x += ux * v * dt;
      s.y += uy * v * dt;
      s.life -= dt;
      const qx = nearX(s.x), qy = nearY(s.y); // the camera may have wrapped since it spawned
      if (s.life <= 0 || qx < vx0 - m || qy < vy0 - m || qx > vx0 + vw + m || qy > vy0 + vh + m) spawn(s);
      const a = Math.min(1, s.life, 3 - s.life);
      if (a <= 0 || terrainAt(game, s.x, s.y) === LAND) continue;
      const half = s.len * size, bow = half * 0.32;
      // the crest: bright, bowed downwind
      ctx.globalAlpha = a * 0.6;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(sx(s.x - px * half), sy(s.y - py * half));
      ctx.quadraticCurveTo(sx(s.x + ux * bow), sy(s.y + uy * bow), sx(s.x + px * half), sy(s.y + py * half));
      ctx.stroke();
      // its back, fainter and a little upwind, so the wave has a front and a back
      const bx = s.x - ux * bow * 0.9, by = s.y - uy * bow * 0.9, bh = half * 0.6;
      ctx.globalAlpha = a * 0.3;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(sx(bx - px * bh), sy(by - py * bh));
      ctx.quadraticCurveTo(sx(bx + ux * bow * 0.6), sy(by + uy * bow * 0.6), sx(bx + px * bh), sy(by + py * bh));
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * The cat's paw after a wind shift: a band of small crests, turned to the
   * new wind, sweeping downwind across the view and fading in and out. It's
   * placed round the camera when drawn, so it crosses the screen whatever
   * the ship does, and it's in world space, so the guest's turned view sees
   * it come from upwind too. @param {number} dt
   */
  function drawPaw(dt) {
    if (!paw || !game) return;
    paw.t += dt;
    const k = paw.t / PAW_TIME;
    if (k >= 1) { paw = null; return; }
    const vw = cw / scale, vh = ch / scale;
    const span = Math.hypot(vw, vh) + 2 * PAW_WIDTH;
    const { ux, uy } = paw, px = -uy, py = ux;
    // band centre, from the view's centre, downwind; with Reduce Motion it
    // stays across the middle of the view and only fades in and out
    const along = still ? 0 : (k - 0.5) * span;
    const a = (still ? Math.min(1, k * 3, (1 - k) * 3) : Math.min(1, k * 5, (1 - k) * 4)) * 0.85;
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.9;
    for (const m of paw.marks) {
      const cx = camX + ux * (along + m.b) + px * m.a * span / 2;
      const cy = camY + uy * (along + m.b) + py * m.a * span / 2;
      if (terrainAt(game, cx, cy) === LAND) continue;
      const half = m.len, bow = half * 0.35;
      // brightest in the middle of the band
      ctx.globalAlpha = a * (1 - Math.abs(m.b) / (PAW_WIDTH / 2) * 0.7);
      ctx.beginPath();
      ctx.moveTo(sx(cx - px * half), sy(cy - py * half));
      ctx.quadraticCurveTo(sx(cx + ux * bow), sy(cy + uy * bow), sx(cx + px * half), sy(cy + py * half));
      ctx.stroke();
    }
    ctx.restore();
  }

  /** @param {string} name @param {number} x @param {number} y @param {number} w @param {number} h */
  function sprite(name, x, y, w, h) {
    const r = assets.atlas.get(name);
    if (r) ctx.drawImage(assets.sheet, r.x, r.y, r.w, r.h, x, y, w, h);
  }

  /** @param {import('./sim.js').Ship} ship @param {{x: number, y: number, heading: number}} pose */
  function drawShip(ship, pose) {
    if (!game) return;
    const L = ship.type.length;
    const px = (L / 108) * scale; // the hull sprite is 108 px long
    const frac = ship.crew / ship.maxCrew;
    const hull = ship.struck ? 4 : frac > 2 / 3 ? 1 : frac > 1 / 3 ? 2 : 3;
    const heading = toRad(pose.heading);
    ctx.save();
    ctx.translate(sx(pose.x), sy(pose.y));
    ctx.rotate(heading); // local frame: +x is the bow, +y is starboard
    drawBowWave(ship, pose);
    // shadow
    ctx.fillStyle = 'rgba(0,30,60,0.18)';
    ctx.beginPath();
    ctx.ellipse(1.5 * scale, 2 * scale, (L / 2) * scale, (ship.type.beam / 2) * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.rotate(-Math.PI / 2); // sprites point their bows down the sheet
    // hullSmall is 40 px across; drawn `beam` wide, the hull you see is the
    // hull the sim hits (a 40 × 12 m capsule for the frigate)
    const wpx = (ship.type.beam / 40) * scale;
    sprite(`hullSmall (${hull})`, -20 * wpx, -54 * px, 40 * wpx, 108 * px);
    ctx.restore();

    // Sail, braced to the apparent wind: square to the keel running before
    // it, braced round (lee yardarm aft) as the wind comes forward.
    const w = windAt(game);
    const ax = w.x - ship.vx, ay = w.y - ship.vy;
    const c = icos(ship.heading), s = isin(ship.heading);
    const fromFwd = -(ax * c + ay * s), fromStbd = -(-ax * s + ay * c);
    const off = Math.atan2(Math.abs(fromStbd), fromFwd); // 0 head to wind … π dead aft
    let brace = ship.struck ? 0.15 : Math.min(1.05, (Math.PI - off) / 2);
    // flogging after a wind shift: the yard shakes and the canvas empties
    // and fills, dying away; each ship out of step with the other
    const fl = ship.struck ? 0 : flog / FLOG_TIME;
    const phase = ship.side * 2.1;
    brace += Math.sin(time * 26 + phase) * 0.22 * fl;
    // In another ship's wind shadow her sail hangs slack and luffs gently,
    // easing in and out, so you see your wind being stolen on your own ship.
    const target = ship.shadowed && !ship.struck ? 1 : 0;
    const was = slackShown.get(ship) ?? target;
    const sl = was + (target - was) * Math.min(1, frameDt * 4);
    slackShown.set(ship, sl);
    brace += Math.sin(time * 5 + phase) * 0.05 * sl;
    const slack = 1 - sl * (0.3 + 0.08 * Math.sin(time * 9 + phase));
    const belly = Math.min(slack, 1 - 0.45 * fl * (0.5 + 0.5 * Math.sin(time * 37 + phase)));
    const sign = fromStbd >= 0 ? -1 : 1;
    const mast = -L * 0.12;
    ctx.save();
    ctx.translate(mast * scale, 0);
    ctx.rotate(sign * brace);
    ctx.rotate(-Math.PI / 2);
    const sail = ship.struck ? 'sailLarge (1)' : ship.side === 0 ? 'sailLarge (5)' : 'sailLarge (3)';
    sprite(sail, -33 * px, -2 * px, 66 * px, 47 * px * belly);
    ctx.restore();
    // ensign at the stern, streaming downwind; struck ships have hauled it down
    if (!ship.struck) {
      ctx.save();
      ctx.translate((-L / 2 + 3) * scale, 0);
      ctx.rotate(Math.atan2(ay, ax) - heading - Math.PI / 2 + Math.sin(time * 31 + phase) * 0.5 * fl);
      sprite(ship.side === 0 ? 'flag (5)' : 'flag (3)', -3 * px, 0, 6 * px * 1.4, 22 * px * 1.4);
      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * A bow wave: two lines of foam peeling off the stem and flaring aft, as
   * long, wide and bright as her forward speed makes them. Drawn fresh each
   * frame, so it shrinks the moment she loses way, and there's none at all
   * once she's nearly stopped or making sternway, as in irons. Drawn in the
   * ship's frame (+x the bow), under the hull. Reads the sim, never changes it.
   * @param {import('./sim.js').Ship} ship @param {{heading: number}} pose
   */
  function drawBowWave(ship, pose) {
    const h = toRad(pose.heading);
    const vf = ship.vx * Math.cos(h) + ship.vy * Math.sin(h); // m/s along the bow
    // nothing below about 1.5 kts, full size at about 14 kts; the square root
    // makes slowing from 10 to 4 kts show plainly
    const k = Math.sqrt(Math.max(0, Math.min(1, (vf - BOW_WAVE_MIN) / (BOW_WAVE_FULL - BOW_WAVE_MIN))));
    if (k <= 0) return;
    const L = ship.type.length, B = ship.type.beam;
    const stem = (L / 2 - 1) * scale;
    const wob = still ? 1 : 1 + 0.05 * Math.sin(time * 7); // a little life in it
    const len = L * (0.2 + 0.5 * k) * scale * wob; // how far aft it reaches
    // it spreads at about the Kelvin angle, 20° off her track
    const out = (B / 4 + 0.36 * L * (0.2 + 0.5 * k)) * scale;
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    // water heaped up at the stem
    ctx.globalAlpha = 0.4 + 0.5 * k;
    ctx.lineWidth = 1 + 1.6 * k;
    const r = (1.5 + 2.5 * k) * scale;
    ctx.beginPath();
    ctx.arc(stem - r * 0.4, 0, r, -1.2, 1.2);
    ctx.stroke();
    // the wave lines, a bright one and a fainter one outside it
    for (const side of [-1, 1]) {
      for (const [far, a, w] of [[1, 0.3 + 0.45 * k, 1 + 1.3 * k], [1.3, 0.12 + 0.2 * k, 0.8 + 0.6 * k]]) {
        ctx.globalAlpha = a;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(stem, side * r * 0.6);
        ctx.quadraticCurveTo(stem - len * 0.15 * far, side * out * 0.55 * far, stem - len * far, side * out * far);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** @param {number} alpha */
  function drawBalls(alpha) {
    if (!game) return;
    const d = Math.max(4, 3.5 * scale);
    for (let i = 0; i < game.balls.length; i++) {
      const b = game.balls[i];
      const p = prevBalls[i];
      // new balls (no previous) or a reshuffled list after a hit: just draw where it is
      const ddx = p ? wrapDelta(b.x - p.x, game.seaW) : 0, ddy = p ? wrapDelta(b.y - p.y, game.seaH) : 0;
      const near = p && Math.hypot(ddx, ddy) < 12;
      const x = near ? p.x + ddx * alpha : b.x, y = near ? p.y + ddy * alpha : b.y;
      sprite('cannonBall', sx(x) - d / 2, sy(y) - d / 2, d, d);
    }
  }

  /** @param {number} dt @param {number} ts @param {Fx['kind'][]} kinds */
  function drawFx(dt, ts, kinds) {
    const keep = [];
    for (const f of fx) {
      if (!kinds.includes(f.kind)) { keep.push(f); continue; }
      f.life -= dt;
      if (f.life <= 0) continue;
      keep.push(f);
      const k = 1 - f.life / f.max; // 0 → 1 over its life
      f.x += f.vx * dt * (f.kind === 'smoke' || f.kind === 'foam' ? ts * 0.5 : 1);
      f.y += f.vy * dt * (f.kind === 'smoke' || f.kind === 'foam' ? ts * 0.5 : 1);
      f.rot += f.spin * dt;
      const x = sx(f.x), y = sy(f.y), r = f.size * scale;
      ctx.save();
      switch (f.kind) {
        case 'smoke':
          ctx.globalAlpha = 0.55 * (1 - k);
          ctx.fillStyle = '#e9eef2';
          ctx.beginPath();
          ctx.arc(x, y, r * (1 + k * 2.5), 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'foam':
          ctx.globalAlpha = 0.3 * (1 - k);
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(x, y, r * (0.8 + 2.2 * k), 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'ring':
          ctx.globalAlpha = 0.8 * (1 - k);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, r * (0.3 + k * 1.4), 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 0.9 * (1 - k);
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(x, y, r * 0.35 * (1 - k), 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'dust':
          ctx.globalAlpha = 0.7 * (1 - k);
          ctx.fillStyle = '#d9c39a';
          ctx.beginPath();
          ctx.arc(x, y, r * (0.5 + k), 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'flash':
          ctx.globalAlpha = 1 - k;
          ctx.translate(x, y);
          ctx.rotate(f.rot);
          sprite('explosion3', -r / 2, -r / 2, r, r);
          break;
        case 'boom':
          ctx.globalAlpha = 1 - k * k;
          ctx.translate(x, y);
          ctx.rotate(f.rot);
          sprite(f.sprite ?? 'explosion2', -r / 2 * (1 + k * 0.5), -r / 2 * (1 + k * 0.5), r * (1 + k * 0.5), r * (1 + k * 0.5));
          break;
        case 'wood':
          ctx.globalAlpha = 1 - k;
          ctx.translate(x, y);
          ctx.rotate(f.rot);
          sprite(f.sprite ?? 'wood (1)', -r, -r / 2, r * 2, r);
          break;
      }
      ctx.restore();
    }
    fx = keep;
  }

  /**
   * When the enemy is off screen, an arrow on the screen's edge points at
   * her, with how far away she is. It keeps clear of the HUD and buttons.
   * @param {{x: number, y: number}[]} poses @param {number} you
   */
  function drawEnemyArrow(poses, you) {
    arrow = null;
    if (!game) return;
    const g = game;
    const me = g.ships[you];
    const i = g.ships.findIndex((s) => s.side !== me.side);
    if (i < 0) return;
    const foe = g.ships[i], f = poses[i], mp = poses[you];
    const { x: ex, y: ey } = toScreen(f.x, f.y);
    const pad = (foe.type.length / 2) * scale;
    if (ex > -pad && ey > -pad && ex < cw + pad && ey < ch + pad) return;
    const left = 24 + safe.left, right = cw - 24 - safe.right;
    const top = 104 + safe.top, bottom = controlsTop() - 18;
    const cx = cw / 2, cy = (top + bottom) / 2;
    const dx = ex - cx, dy = ey - cy;
    let t = Infinity;
    if (dx > 0) t = Math.min(t, (right - cx) / dx);
    if (dx < 0) t = Math.min(t, (left - cx) / dx);
    if (dy > 0) t = Math.min(t, (bottom - cy) / dy);
    if (dy < 0) t = Math.min(t, (top - cy) / dy);
    if (!isFinite(t)) return;
    const x = cx + dx * t, y = cy + dy * t;
    const dist = Math.round(Math.hypot(wrapDelta(f.x - mp.x, g.seaW), wrapDelta(f.y - mp.y, g.seaH)) / 10) * 10;
    arrow = { x, y, dist };
    const a = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(x, y);
    ctx.save();
    ctx.rotate(a);
    ctx.fillStyle = foe.struck ? '#c9ced8' : COLORS.players[foe.side];
    ctx.strokeStyle = 'rgba(13,16,32,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-8, -11);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-8, 11);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();
    // distance, set back toward the middle of the screen, clear of the arrow
    ctx.font = '700 12px system-ui, sans-serif';
    const tw = ctx.measureText(`${dist} m`).width;
    const lx = -Math.cos(a) * (18 + tw / 2), ly = -Math.sin(a) * 24;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(13,16,32,0.7)';
    ctx.strokeText(`${dist} m`, lx, ly);
    ctx.fillStyle = '#fff';
    ctx.fillText(`${dist} m`, lx, ly);
    ctx.restore();
  }

  function drawCompass() {
    if (!game) return;
    const r = 24;
    const x = 12 + safe.left + r, y = 10 + safe.top + r;
    const dir = toRad(game.wind.dir) + Math.PI + (view.flip ? Math.PI : 0); // the way it blows, on screen
    ctx.save();
    ctx.fillStyle = 'rgba(13,16,32,0.55)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.translate(x, y);
    ctx.save();
    ctx.rotate(dir);
    const aw = 30, ah = (30 * 46) / 62;
    ctx.drawImage(assets.arrow, -aw / 2, -ah / 2, aw, ah); // the arrow image points right (east)
    ctx.restore();
    ctx.fillStyle = '#123049';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${Math.round(game.wind.speed)} kts`, 0, r + 4);
    ctx.restore();
  }

  /** Crew left: the hit points. Yours on the left, in your colour; just the number over each meter. @param {number} you */
  function drawCrew(you) {
    if (!game) return;
    const g = game;
    const y = 12 + safe.top;
    const pill = (/** @type {import('./sim.js').Ship} */ s, /** @type {number} */ x) => {
      const w = 92, h = 22;
      ctx.fillStyle = 'rgba(13,16,32,0.55)';
      roundRect(x - w / 2, y, w, h, 11);
      ctx.fill();
      ctx.fillStyle = COLORS.players[s.side];
      const frac = Math.max(0, s.crew / s.maxCrew);
      roundRect(x - w / 2 + 3, y + 3, (w - 6) * frac, h - 6, 8);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.max(0, s.crew)), x, y + h / 2 + 0.5);
    };
    ctx.save();
    const meShip = g.ships[you], them = g.ships.find((s) => s.side !== meShip.side);
    pill(meShip, cw / 2 - 50);
    if (them) pill(them, cw / 2 + 50);
    ctx.restore();
  }

  /** Seconds before the draw countdown shows. */
  const CLOCK_SHOWN = 60;

  /**
   * In the last minute before a draw for want of a hit, a countdown under
   * the crew meters. Any hit takes it away again.
   */
  function drawClock() {
    clock = null;
    if (!game) return;
    const left = drawIn(game);
    if (left > CLOCK_SHOWN) return;
    const s = Math.ceil(left);
    clock = `Draw in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const y = 12 + safe.top + 22 + 8, w = 104, h = 20;
    ctx.save();
    ctx.fillStyle = 'rgba(13,16,32,0.55)';
    roundRect(cw / 2 - w / 2, y, w, h, 10);
    ctx.fill();
    ctx.fillStyle = s <= 10 ? '#ffd27a' : '#fff';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(clock, cw / 2, y + h / 2 + 0.5);
    ctx.restore();
  }

  /**
   * A fire button: an arrow the way that side's guns point on screen right
   * now, and an arc that fills as it reloads.
   * @param {FireButton} b @param {import('./sim.js').Ship|undefined} ship
   */
  function drawButton(b, ship) {
    ctx.save();
    const ready = b.reload >= 1 && !b.firing && ship && !ship.struck;
    ctx.globalAlpha = ready ? 0.9 : 0.6;
    pool(b.x, b.y, b.r * 1.3, b.pressed ? '255,255,255' : '13,16,32', b.pressed ? 0.4 : 0.26);
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r - 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = ready ? COLORS.players[ship?.side ?? 0] : '#ffffff';
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r - 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, b.reload));
    ctx.stroke();
    if (ship && steer === 'wheel') {
      // A cannon, muzzle the way that side's guns point. It runs in when it
      // fires and out again as it reloads.
      const d = batteryDir(ship, b.battery);
      const a = Math.atan2(d.y, d.x) + (view.flip ? Math.PI : 0); // on screen
      const cr = assets.atlas.get('cannon');
      const w = b.r * 1.25, h = cr ? (w * cr.h) / cr.w : w * 0.55;
      const back = (1 - Math.min(1, b.reload)) * b.r * 0.3;
      ctx.translate(b.x, b.y);
      ctx.rotate(a);
      ctx.globalAlpha = ready ? 1 : 0.7;
      sprite('cannon', -w * 0.45 - back, -h / 2, w, h); // the sprite's muzzle points right
    } else if (ship) {
      const d = batteryDir(ship, b.battery);
      const a = Math.atan2(d.y, d.x) + (view.flip ? Math.PI : 0); // on screen
      ctx.translate(b.x, b.y);
      ctx.rotate(a);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(b.r * 0.5, 0);
      ctx.lineTo(-b.r * 0.15, -b.r * 0.32);
      ctx.lineTo(-b.r * 0.05, 0);
      ctx.lineTo(-b.r * 0.15, b.r * 0.32);
      ctx.closePath();
      ctx.fill();
      ctx.rotate(-a);
      ctx.font = '600 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.globalAlpha = 0.7;
      ctx.fillText(b.label, 0, b.r + 3);
    }
    ctx.restore();
  }

  /** Rudder indicator while steering. @param {number} rudder −1 … 1 */
  function drawRudder(rudder) {
    const w = Math.min(180, cw * 0.4), y = ch - 26 - safe.bottom;
    ctx.save();
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = 'rgba(13,16,32,0.55)';
    roundRect(cw / 2 - w / 2 - 6, y - 9, w + 12, 18, 9);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(cw / 2 - 1, y - 6, 2, 12);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cw / 2 + rudder * (w / 2), y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * A soft disc of colour behind a control: even in the middle, fading to
   * nothing at its edge, so it has no hard rim.
   * @param {number} x @param {number} y @param {number} r outer radius
   * @param {string} rgb "r,g,b" @param {number} a alpha in the middle
   */
  function pool(x, y, r, rgb, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(0.6, `rgba(${rgb},${a * 0.85})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  /** @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r */
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** @typedef {{lines: string[], color?: string, sub?: string, score?: number[], stats?: {names: string[], rows: [string, string|number, string|number][]}}} Overlay */

  /** @param {Overlay} o */
  function drawOverlay(o) {
    ctx.save();
    ctx.fillStyle = o.stats ? 'rgba(13,16,32,0.78)' : 'rgba(13,16,32,0.35)';
    ctx.fillRect(0, 0, cw, ch);
    const k = o.stats ? 0.1 : 0;
    ctx.translate(cw / 2, ch * (0.5 - k * 1.5));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = o.color ?? COLORS.text;
    ctx.shadowColor = o.color ?? '#000';
    ctx.shadowBlur = 20;
    const big = Math.min(72, Math.max(36, Math.min(cw, ch) * 0.12));
    o.lines.forEach((line, i) => {
      ctx.font = `800 ${big}px system-ui, sans-serif`;
      ctx.fillText(line, 0, (i - (o.lines.length - 1) / 2) * big * 1.1);
    });
    // Online: matches won this session, "BLUE 3 – RED 2", each side in its colour.
    let below = (o.lines.length / 2) * big * 1.1;
    if (o.score) {
      const fs = Math.round(big * 0.42);
      ctx.shadowBlur = 0;
      ctx.font = `700 ${fs}px system-ui, sans-serif`;
      const parts = [[`BLUE ${o.score[0]}`, COLORS.players[0]], [' – ', COLORS.text], [`RED ${o.score[1]}`, COLORS.players[1]]];
      const widths = parts.map(([t]) => ctx.measureText(t).width);
      let x = -widths.reduce((a, b) => a + b, 0) / 2;
      ctx.textAlign = 'left';
      parts.forEach(([t, c], i) => {
        ctx.fillStyle = c;
        ctx.fillText(t, x, below + fs * 0.75);
        x += widths[i];
      });
      ctx.textAlign = 'center';
      below += fs * 1.4;
    }
    if (o.sub) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = COLORS.text;
      ctx.globalAlpha = 0.75;
      ctx.font = `500 ${Math.round(big * 0.3)}px system-ui, sans-serif`;
      ctx.fillText(o.sub, 0, below + big * 0.3);
      ctx.globalAlpha = 1;
    }
    if (o.stats) drawStats(o.stats, below + big * 0.85);
    ctx.restore();
  }

  /** @param {{names: string[], rows: [string, string|number, string|number][]}} st @param {number} top */
  function drawStats(st, top) {
    const fs = Math.max(12, Math.min(15, cw * 0.036));
    const lh = fs * 1.55;
    const xl = -fs * 7.8, xb = fs * 3.4, xr = fs * 7.8;
    ctx.shadowBlur = 0;
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.players[0];
    ctx.fillText(st.names[0], xb, top);
    ctx.fillStyle = COLORS.players[1];
    ctx.fillText(st.names[1], xr, top);
    st.rows.forEach(([label, b, r], i) => {
      const y = top + lh * (i + 1);
      ctx.font = `500 ${fs}px system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(232,236,255,0.7)';
      ctx.fillText(label, xl, y);
      ctx.font = `600 ${fs}px system-ui, sans-serif`;
      ctx.textAlign = 'right';
      ctx.fillStyle = COLORS.players[0];
      ctx.fillText(String(b), xb, y);
      ctx.fillStyle = COLORS.players[1];
      ctx.fillText(String(r), xr, y);
    });
  }

  /** The wheel's hub and radius (to the rim; the handles stick out past it), or null in drag mode. */
  function wheelSpot() {
    if (steer !== 'wheel') return null;
    const r = Math.max(44, Math.min(68, Math.min(cw, ch) * 0.12));
    return { x: cw / 2, y: ch - 16 - r * 1.2 - safe.bottom, r };
  }

  /**
   * Where the two fire buttons go. Drag mode: along the bottom, in the
   * corners on a narrow screen but no more than 240 px either side of the
   * middle on a wide one. Wheel mode: either side of the wheel, a little
   * way out from it, but never off the screen.
   */
  function buttonSpots() {
    const r = Math.max(30, Math.min(44, Math.min(cw, ch) * 0.1));
    const w = wheelSpot();
    if (w) {
      const off = Math.min(w.r * 1.2 + 36 + r, cw / 2 - 16 - Math.max(safe.left, safe.right) - r);
      return [{ x: w.x - off, y: w.y, r }, { x: w.x + off, y: w.y, r }];
    }
    const y = ch - 22 - r - safe.bottom;
    const lx = Math.max(16 + safe.left + r, cw / 2 - 240), rx = Math.min(cw - 16 - safe.right - r, cw / 2 + 240);
    return [{ x: lx, y, r }, { x: rx, y, r }];
  }

  /** The top of the controls along the bottom of the screen, in screen pixels. */
  function controlsTop() {
    const w = wheelSpot();
    const b = buttonSpots()[0];
    return Math.min(b.y - b.r - 14, w ? w.y - w.r * 1.2 : Infinity);
  }

  /**
   * The ship's wheel: eight spokes through a rim, with the king spoke (the
   * one that's straight up when the rudder is centred) wrapped in pale
   * line. While it's held it turns with the finger; let go and it spins
   * back to centre.
   * @param {{turn: number, held: boolean}} wh @param {number} dt
   */
  function drawWheel(wh, dt) {
    const spot = wheelSpot();
    if (!spot) return;
    if (wh.held) wheelShown = wh.turn;
    else wheelShown += (wh.turn - wheelShown) * (1 - Math.exp(-dt * 14));
    const { x, y, r } = spot;
    const wood = '#9a6533', dark = '#4a2c14';
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = wh.held ? 1 : 0.85;
    // a faint pool of shade behind it, so it reads over sand as well as sea
    pool(0, 0, r * 1.4, '13,16,32', 0.24);
    ctx.rotate(wheelShown);
    ctx.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 4;
      const c = Math.cos(a), s = Math.sin(a);
      ctx.strokeStyle = dark;
      ctx.lineWidth = r * 0.13 + 2;
      ctx.beginPath();
      ctx.moveTo(c * r * 0.15, s * r * 0.15);
      ctx.lineTo(c * r * 1.08, s * r * 1.08);
      ctx.stroke();
      ctx.strokeStyle = wood;
      ctx.lineWidth = r * 0.13;
      ctx.stroke();
      // handle
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.arc(c * r * 1.08, s * r * 1.08, r * 0.1 + 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = i === 0 ? '#f1e6c8' : wood; // the king spoke's handle is wrapped
      ctx.beginPath();
      ctx.arc(c * r * 1.08, s * r * 1.08, r * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
    // rim
    ctx.strokeStyle = dark;
    ctx.lineWidth = r * 0.16 + 2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = wood;
    ctx.lineWidth = r * 0.16;
    ctx.stroke();
    // the king spoke's turk's head, on the rim
    ctx.strokeStyle = '#f1e6c8';
    ctx.lineWidth = r * 0.16;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, -Math.PI / 2 - 0.09, -Math.PI / 2 + 0.09);
    ctx.stroke();
    // hub
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c9a24a';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  return {
    setGame, setSteering, setView, layout, onTick, draw, buttonSpots, wheelSpot, toScreen,
    /** Reduce Motion on or off. @param {boolean} on */
    setReducedMotion(on) { still = on; },
    /** Whether Reduce Motion is on, and how many frames have been drawn shaken (for tests). */
    motion() { return { reduced: still, shook }; },
    /** The sea on screen, in metres, and the enemy arrow if one is showing (for tests). */
    view() {
      return { x: -ox / scale, y: -oy / scale, w: cw / scale, h: ch / scale, flip: view.flip, arrow, clock };
    },
  };
}
