// Canvas renderer: sea, islands, ships, balls, effects and the HUD.
// Presentation only: floats and Math.random are fine here. Everything goes
// through a camera (world metres → screen pixels).
//
// The sea wraps round. Every world position is drawn the shortest way round
// from the camera (sx, sy), so the seam where coordinates jump is always
// half a sea away from the middle of the screen, never on it.

import {
  icos, isin, toRad, angleDiff, batteryDir, windAt, terrainAt, rockNear, wrapDelta, drawIn, LAND, SHALLOW, DEEP,
  aimGun, levelTicks, fullHold, rangeFor, peakFor, ballHeight, flightTicks,
  FURLED,
} from './sim.js';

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
    // sand, and anything not green at all (sand the softening tinted a little), which
    // would show once the grass's rim is made from these pieces' shape
    if (Math.abs(r - 250) + Math.abs(gr - 232) + Math.abs(b - 194) < 16 || Math.abs(r - 253) + Math.abs(gr - 238) + Math.abs(b - 206) < 8 || gr - r < 10) d.data[k + 3] = 0;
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
/**
 * Planks off a struck ship: half a plank's length in metres, the slowest
 * they fly (the fastest is three times that, m/s), and how long they fly and
 * then float, in seconds. Well over life size: at true size they'd be a pixel
 * or two on a phone. PLANK_SPLASH is the splash each makes coming down.
 */
const PLANK_SIZE = 4.5, PLANK_SPEED = 7, PLANK_FLIGHT = 0.8, PLANK_FLOAT = 2.2, PLANK_SPLASH = 7;
/**
 * A replay's map: the most metres of sea across the screen's short side, so
 * the ships stay big enough to read; the sea left round the tracks; and the
 * room for the crew meters above it, in pixels.
 */
const MAP_SHORT = 1100, MAP_MARGIN = 50, MAP_TOP = 48;
/** Forward speeds (m/s) at which the bow wave starts, and reaches full size. */
const BOW_WAVE_MIN = 0.8, BOW_WAVE_FULL = 7.2;
/** After a wind shift: real seconds the sails flog, and the cat's paw takes to cross the view. */
const FLOG_TIME = 1.2, PAW_TIME = 2;
/** The cat's paw: how many ripples, and how deep its band is (metres, downwind). */
const PAW_MARKS = 110, PAW_WIDTH = 80;
/**
 * The way shadows fall, on screen (a unit vector): the sun is fixed to the
 * screen, high in the upper left, on both devices. A guest's view is turned
 * round, so in world terms their shadows fall the other way; light from
 * below the screen would make raised things look sunken.
 */
const SHADOW_DIR = { x: 0.6, y: 0.8 };
/** The ship-up view (?up=1): how fast it turns after your ship, per second (higher follows more tightly). */
const UP_EASE = 2.5;
/**
 * Sail trim, by the apparent wind's angle off the bow. The yard braces round
 * from square (dead aft) to its stop, BRACE_MAX, by BRACE_FULL off the wind:
 * a square rig's yards fetch up against the shrouds at about 40°.
 */
const BRACE_MAX = 40 * Math.PI / 180, BRACE_FULL = 65 * Math.PI / 180;
/**
 * Luffing, so you can see why a ship pointing too high slows and stops: the
 * sail starts to shiver at LUFF_START off the wind (drive is already weak
 * there, and nil inside 45°) and flogs hard by LUFF_FULL. Inside ABACK_START
 * the wind gets onto the front of the sail and it's taken aback, bellying
 * aft against the mast by head to wind.
 */
const LUFF_START = 65 * Math.PI / 180, LUFF_FULL = 15 * Math.PI / 180, ABACK_START = 30 * Math.PI / 180;
/** How far shadows fall, in metres: a hull's, and a sail's, which is higher. */
const HULL_SHADOW = 1.6, SAIL_SHADOW = 5;
/** How far a cannonball's shadow falls from it, in metres. */
const BALL_SHADOW = 4;
/**
 * Metres a ball is drawn above its shadow per hull height it flies at in
 * the sim (see ballHeight), plus a little so a ball skimming the water still
 * shows its shadow. Taller than life, so the arc reads from above: a tap
 * rises 9 m at most, a full charge about 20.
 */
const BALL_RISE = 9, BALL_SKIM = 1.5;
/** Seconds the aim marker takes to fade in once the guns start to rise. */
const AIM_FADE = 0.1;
/** Tiles per side of a pre-drawn chunk of islands, and how many chunks to keep. */
const CHUNK = 16;
const MAX_CHUNKS = 40;
/** The same for a map, which shows many more, each much smaller. */
const MAP_CHUNKS = 160;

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
 *   kind: 'smoke'|'ring'|'dust'|'flash'|'boom'|'wood'|'flotsam'|'foam', size: number, rot: number, spin: number, sprite?: string }} Fx
 * @typedef {{ x: number, y: number, r: number, battery: number, reload: number, firing: boolean, pressed: boolean, label: string }} FireButton
 * @typedef {{ box: { x: number, y: number, w: number, h: number }, strip: number }} MapView
 *   box: the sea to show, by its middle and size in metres. strip: pixels kept free along the bottom for the controls.
 * @typedef {{ tracks: import('./replay.js').Tracks, at: number, speed: number }} ReplayView
 *   at: ticks since the match began. speed: how much faster than play it runs, for the smoke and wakes.
 */

/**
 * @param {HTMLCanvasElement} canvas
 * @param {Assets} assets
 */
export function createRenderer(canvas, assets) {
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  let dpr = 1, cw = 0, ch = 0;
  /** The text of the overlay drawn last frame, on screen (see overlayBox). @type {{top: number, bottom: number, right: number}|null} */
  let overlayEnd = null;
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
  /**
   * The ships' poses after the last tick and the one before, to draw them
   * part-way between. onTick comes after the game has moved, so the last
   * tick's have to be kept until then.
   * @type {{x: number, y: number, heading: number}[]}
   */
  let latest = [], prev = [];
  /** @type {Fx[]} */ let fx = [];
  /** @type {{x: number, y: number, len: number, life: number}[]} */ let streaks = [];
  let shake = 0;
  /** frames drawn shaken (for tests) */
  let shook = 0;
  /** The opacity each of your batteries' aim marker was last drawn at (for tests). @type {number[]} */
  let aimShown = [];
  /** Where the last frame drew the ships, the balls and the first aim ring, in world metres (for tests). @type {{ ships: {x: number, y: number}[], balls: {x: number, y: number}[], ring: {x: number, y: number}|null }} */
  let drawn = { ships: [], balls: [], ring: null };
  /**
   * Reduce Motion, the system's accessibility setting: no screen shake, and
   * the cat's paw fades in place rather than sweeping across the screen.
   * What carries the game (crests, wakes, sails) moves as before.
   */
  let still = false;
  /** Planks sent flying, and laid straight on the water for Reduce Motion (for tests). */
  let planksFlown = 0, planksLaid = 0;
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
  /**
   * The view: flip turns the sea 180° about the screen's centre (an online
   * guest, so their ship starts at the bottom heading up, as the host's
   * does); local is the ship this screen sails, whose hits shake it; up
   * (?up=1, an experiment) keeps your ship bow-up on screen and turns the
   * sea round her instead, unless Reduce Motion is on.
   */
  /** @type {{ flip: boolean, local: number, up: boolean, map: MapView|null }} map: a replay's fixed view of the whole fight (see fitMap) */
  let view = { flip: false, local: 0, up: false, map: null };
  /** Where a map goes on the screen, in pixels: its middle and its size. */
  let mapArea = { cx: 0, cy: 0, w: 0, h: 0 };
  /** Ship-up view this frame: asked for, and Reduce Motion is off. */
  const upNow = () => view.up && !still;
  /**
   * How far the sea is turned on screen this frame, radians clockwise about
   * the screen's centre: π for a flipped view; in the ship-up view, whatever
   * puts viewHeading straight up.
   */
  let turn = 0;
  /** The ship-up view's heading (radians), easing after your ship's so a turn doesn't whip the sea round. */
  let viewHeading = 0;
  /** Screen-up in world terms: a unit vector. */
  const upWorld = () => ({ x: Math.sin(turn), y: -Math.cos(turn) });
  /** the wheel's drawn turn (radians), easing back to centre after it's let go */
  let wheelShown = 0;

  /** A map takes effect at the next layout(). @param {{ flip: boolean, local: number, up?: boolean, map?: MapView|null }} v */
  function setView(v) {
    const before = shadowWorld();
    view = { up: false, map: null, ...v };
    const after = shadowWorld();
    if (before.x !== after.x || before.y !== after.y) chunks.clear(); // their shadows are baked for the old way round
    camReady = false;
  }

  /** A blank canvas and its context. @param {number} w @param {number} h */
  function blank(w, h) {
    const el = document.createElement('canvas');
    el.width = Math.max(1, w);
    el.height = Math.max(1, h);
    return { el, x: /** @type {CanvasRenderingContext2D} */ (el.getContext('2d')) };
  }
  /** Recolour a canvas's shape in place. @param {CanvasRenderingContext2D} x @param {string} color */
  function recolour(x, color) {
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color;
    x.fillRect(0, 0, x.canvas.width, x.canvas.height);
    x.globalCompositeOperation = 'source-over';
  }
  /**
   * A shape grown by r device pixels: stamped across, then down, so a square
   * grows rather than a circle, which doesn't show at a few pixels.
   * @param {HTMLCanvasElement} src @param {number} r
   */
  function grow(src, r) {
    const R = Math.max(1, Math.round(r));
    const steps = R > 4 ? [-R, -R / 2, 0, R / 2, R] : [-R, 0, R];
    const a = blank(src.width, src.height), b = blank(src.width, src.height);
    for (const d of steps) a.x.drawImage(src, Math.round(d), 0);
    for (const d of steps) b.x.drawImage(a.el, 0, Math.round(d));
    return b;
  }
  /**
   * Draw a 64 px square of a tile image into (x0, y0, w, h), turned by `turn`
   * radians clockwise about its middle.
   * @param {CanvasRenderingContext2D} dc @param {CanvasImageSource} src @param {number} id
   * @param {number} x0 @param {number} y0 @param {number} w @param {number} h @param {number} turn
   */
  function drawTile(dc, src, id, x0, y0, w, h, turn) {
    const row = src === assets.grassEdges; // the edge sheet is one row; the others are the 16-wide tile sheet
    const sx = row ? id * 64 : (id % 16) * 64, sy = row ? 0 : Math.floor(id / 16) * 64;
    if (!turn) { dc.drawImage(src, sx, sy, 64, 64, x0, y0, w, h); return; }
    dc.save();
    dc.translate(x0 + w / 2, y0 + h / 2);
    dc.rotate(turn);
    dc.drawImage(src, sx, sy, 64, 64, -w / 2, -h / 2, w, h);
    dc.restore();
  }
  /** How many ways each beach piece's surf is broken up: where its tile falls in the two-tile breaks texture. */
  const SURF_VARIANTS = 4;
  /** @type {{key: string, el: HTMLCanvasElement}|null} */
  let breaks2 = null;
  /**
   * The mask that breaks the surf into pieces: blobs covering a bit over
   * half of a square two tiles on a side, which repeats without a seam.
   * @param {number} tpx device pixels per tile @param {number} ts device pixels per metre
   */
  function breakTile(tpx, ts) {
    const size = Math.round(2 * tpx), key = `${size}|${ts}`;
    if (breaks2 && breaks2.key === key) return breaks2.el;
    const rnd = seeded(0x51ed27);
    const b = blank(size, size);
    b.x.fillStyle = '#fff';
    for (let n = 0; n < 9; n++) seamlessDot(b.x, size, rnd() * size, rnd() * size, (3 + 5 * rnd()) * ts);
    breaks2 = { key, el: b.el };
    return b.el;
  }
  /** Beach rim and grass colours (see buildChunk). */
  /**
   * Islands are lit from the sun, so they read as raised. The beach has a
   * thin rim all round in light sand (width in metres, colour), which on
   * the edges facing away from the sun gives way to a darker edge (the
   * beach's own shape moved that far down-sun); and just inside the edges
   * facing the sun, leaving the rim showing, it's lighter (that far inside,
   * that wide, that colour).
   */
  const BEACH_RIM_WIDTH = 0.8, BEACH_RIM = 'rgb(230, 208, 166)';
  const BEACH_SHADE = 1.6, BEACH_SHADE_COLOR = 'rgb(184, 151, 102)';
  const BEACH_LIT_INSET = 0.6, BEACH_LIT = 1.4, BEACH_LIT_COLOR = 'rgba(255, 253, 245, 0.85)';
  /** The grass the same way: a light green rim all round, darker on its shadow side; and the colour of the shadow it casts. */
  const GRASS_RIM_WIDTH = 0.9, GRASS_RIM_LIGHT = 'rgb(112, 188, 122)';
  const GRASS_SHADE_EDGE = 1.6, GRASS_RIM = 'rgb(66, 134, 76)', GRASS_SHADE = 'rgb(150, 110, 50)';
  /**
   * What's drawn round one tile piece, made once per piece, size and scale
   * and kept. For a beach piece: (a) its surf, a band 1.8–3.8 m out from its
   * sand, broken up; (b) its shape in the shaded edge's colour; (c) its
   * light rim, the sand grown a little. For a grass piece: (a) its shape in
   * the shaded edge's darker green; (b) its shape in its shadow's colour;
   * (c) its light green rim. Each canvas is the tile plus a margin of m
   * pixels on every side. Growing or moving a shape works piece by piece,
   * so stamping these under each piece of an island draws the same as
   * doing it to the whole island, for the cost of drawing its tiles.
   * @type {Map<string, {m: number, a: HTMLCanvasElement, b: HTMLCanvasElement, c: HTMLCanvasElement}>}
   */
  const pieceFx = new Map();
  /**
   * @param {'beach'|'grass'} kind @param {CanvasImageSource} src @param {number} id @param {number} turn
   * @param {number} w @param {number} h @param {number} ts device pixels per metre
   * @param {number} variant which of SURF_VARIANTS ways the surf is broken up (beach only)
   */
  function decorations(kind, src, id, turn, w, h, ts, variant) {
    const key = `${kind}|${src === assets.grassEdges ? 'e' : src === assets.grassTiles ? 'g' : 't'}|${id}|${turn}|${w}|${h}|${variant}|${ts}`;
    let d = pieceFx.get(key);
    if (d) return d;
    const m = Math.ceil((kind === 'beach' ? 3.8 : 0.9) * ts) + 2;
    const base = blank(w + 2 * m, h + 2 * m);
    drawTile(base.x, src, id, m, m, w, h, turn);
    if (kind === 'beach') {
      recolour(base.x, '#ffffff');
      const near = grow(base.el, 1.8 * ts), far = grow(base.el, 3.8 * ts);
      far.x.globalCompositeOperation = 'destination-out';
      far.x.drawImage(near.el, 0, 0);
      // Broken into pieces by the breaks texture, which repeats every two
      // tiles: the variant is where this tile falls in it, so the breaks run
      // on unbroken from one piece to the next.
      const tpx = (w + h) / 2, br = breakTile(tpx, ts);
      far.x.globalCompositeOperation = 'destination-in';
      far.x.save();
      far.x.translate(m - (variant & 1) * tpx, m - (variant >> 1) * tpx);
      far.x.fillStyle = /** @type {CanvasPattern} */ (far.x.createPattern(br, 'repeat'));
      far.x.fillRect(-2 * br.width, -2 * br.height, far.el.width + 4 * br.width, far.el.height + 4 * br.height);
      far.x.restore();
      const rim = grow(base.el, BEACH_RIM_WIDTH * ts);
      recolour(rim.x, BEACH_RIM);
      recolour(base.x, BEACH_SHADE_COLOR);
      d = { m, a: far.el, b: base.el, c: rim.el };
    } else {
      const edge = blank(base.el.width, base.el.height);
      edge.x.drawImage(base.el, 0, 0);
      recolour(edge.x, GRASS_RIM);
      const rim = grow(base.el, GRASS_RIM_WIDTH * ts);
      recolour(rim.x, GRASS_RIM_LIGHT);
      recolour(base.x, GRASS_SHADE);
      d = { m, a: edge.el, b: base.el, c: rim.el };
    }
    pieceFx.set(key, d);
    return d;
  }

  /**
   * A dot on a square tile `size` pixels across, drawn again across each
   * edge it crosses, so the tile repeats without a seam.
   * @param {CanvasRenderingContext2D} x @param {number} size @param {number} px @param {number} py @param {number} r
   */
  function seamlessDot(x, size, px, py, r) {
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (px + ox + r < 0 || px + ox - r > size || py + oy + r < 0 || py + oy - r > size) continue;
      x.beginPath();
      x.arc(px + ox, py + oy, r, 0, Math.PI * 2);
      x.fill();
    }
  }
  /** A seeded random number generator, for textures that look the same every time. @param {number} seed */
  function seeded(seed) {
    let h = seed;
    return () => { h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0; return ((h >>> 0) % 100000) / 100000; };
  }
  /** @type {{ts: number, el: HTMLCanvasElement}|null} */
  let grain = null;
  /**
   * A fine grain for the sand, as a tile 48 m across: dark and light
   * specks over a faint mottling, made once per pixel scale.
   * @param {number} ts device pixels per metre
   */
  function grainTile(ts) {
    if (grain && grain.ts === ts) return grain.el;
    const rnd = seeded(0x2f6b1d3);
    const gs = Math.max(16, Math.round(48 * ts)), g = blank(gs, gs);
    for (let n = 0; n < 14; n++) {
      g.x.fillStyle = rnd() < 0.5 ? 'rgba(140, 100, 40, 0.022)' : 'rgba(255, 255, 255, 0.03)';
      seamlessDot(g.x, gs, rnd() * gs, rnd() * gs, (4 + 6 * rnd()) * ts);
    }
    for (let n = 0; n < gs * gs / 60; n++) {
      g.x.fillStyle = rnd() < 0.6 ? 'rgba(120, 85, 35, 0.13)' : 'rgba(255, 255, 255, 0.16)';
      g.x.fillRect(Math.floor(rnd() * gs), Math.floor(rnd() * gs), 1, 1);
    }
    grain = { ts, el: g.el };
    return g.el;
  }

  /**
   * The way shadows fall, in world terms (see SHADOW_DIR). In the ship-up
   * view the sun is fixed to the sea instead, since the islands' shadows are
   * baked into their chunks and the sea turns all the time.
   */
  function shadowWorld() {
    if (upNow()) return SHADOW_DIR;
    return view.flip ? { x: -SHADOW_DIR.x, y: -SHADOW_DIR.y } : SHADOW_DIR;
  }

  /**
   * A sprite's soft silhouette in one colour, made once and kept, PAD source
   * pixels bigger on every side so its blur isn't cut off. Drawn with the
   * canvas's shadow, offset so only the shadow lands on the canvas (no
   * ctx.filter, which older Safari lacks).
   * @type {Map<string, HTMLCanvasElement>}
   */
  const silhouettes = new Map();
  const PAD = 4;
  /** @param {string} name @param {string} color @param {number} blur source pixels */
  function silhouette(name, color, blur) {
    const key = `${name}|${color}|${blur}`;
    let c = silhouettes.get(key);
    if (c) return c;
    const r = /** @type {Rect} */ (assets.atlas.get(name));
    c = document.createElement('canvas');
    c.width = r.w + 2 * PAD;
    c.height = r.h + 2 * PAD;
    const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
    x.shadowColor = color;
    x.shadowBlur = blur;
    x.shadowOffsetX = 1000;
    x.drawImage(assets.sheet, r.x, r.y, r.w, r.h, PAD - 1000, PAD, r.w, r.h);
    silhouettes.set(key, c);
    return c;
  }
  /**
   * Draw a silhouette where sprite(name, x, y, w, h) would draw the sprite.
   * @param {HTMLCanvasElement} c @param {string} name @param {number} x @param {number} y @param {number} w @param {number} h
   */
  function drawSilhouette(c, name, x, y, w, h) {
    const r = /** @type {Rect} */ (assets.atlas.get(name));
    const px = (PAD * w) / r.w, py = (PAD * h) / r.h;
    ctx.drawImage(c, x - px, y - py, w + 2 * px, h + 2 * py);
  }

  /** @param {Game} g @param {boolean} [sameSea]  the same sea at another moment (a replay's seek): keep what's drawn of it */
  function setGame(g, sameSea = false) {
    game = g;
    fx = [];
    streaks = [];
    flog = 0;
    paw = null;
    wheelShown = 0;
    slackShown = new WeakMap();
    camReady = false;
    latest = prev = posesNow(g);
    if (sameSea) return;
    grass = grassMap(g);
    chunks.clear();
    layout();
  }

  /**
   * Ships have come or gone on the same sea (nextRound): draw them where they
   * are, not gliding from where the last ones were. @param {boolean} cut
   * your own ship is a new one, so the camera cuts to her instead of panning
   */
  function newShips(cut) {
    if (!game) return;
    latest = prev = posesNow(game);
    if (cut) camReady = false;
  }

  const posesNow = (/** @type {Game} */ g) => g.ships.map((s) => ({ x: s.x, y: s.y, heading: s.heading }));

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
    scale = view.map ? fitMap(view.map) : Math.min(cw, ch) / VIEW_SHORT;
    camReady = false;
    chunks.clear(); // drawn for the old scale
    if (pieceFx.size && !pieceFx.keys().next().value?.endsWith(`|${scale * dpr}`)) pieceFx.clear(); // made for another scale
  }

  /**
   * Fit a replay's map between the crew meters and its controls: all of its
   * box if that leaves the ships big enough, and never closer than in play.
   * @param {MapView} map @returns {number} the scale
   */
  function fitMap({ box, strip }) {
    const x0 = safe.left, x1 = cw - safe.right, y0 = safe.top + MAP_TOP, y1 = ch - safe.bottom - strip;
    mapArea = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
    const fit = Math.min(mapArea.w / (box.w + 2 * MAP_MARGIN), mapArea.h / (box.h + 2 * MAP_MARGIN));
    const short = Math.min(cw, ch);
    return Math.max(short / MAP_SHORT, Math.min(short / VIEW_SHORT, fit));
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
    builtThisFrame++;
    chunks.set(key, c);
    while (chunks.size > maxChunks()) chunks.delete(/** @type {number} */ (chunks.keys().next().value));
    return c;
  }

  const maxChunks = () => (view.map ? MAP_CHUNKS : MAX_CHUNKS);

  /** chunks built during the frame being drawn */
  let builtThisFrame = 0;

  /**
   * On a frame that built no chunk, build one of those just off screen (the
   * nearest the camera not yet drawn), so that chunks are usually ready
   * before they come into view and building one doesn't stall a frame as
   * it arrives. @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 the view, in world metres
   */
  function prefetchChunk(x0, y0, x1, y1) {
    if (!game || builtThisFrame) return;
    const g = game, cm = CHUNK * g.params.tile;
    // Keep what's cached under about 160 MB (a chunk is ~1.5 MB on a phone, far more on a big screen).
    const side = cm * scale * dpr;
    if (chunks.size >= Math.min(maxChunks(), Math.floor(160e6 / (side * side * 4)))) return;
    const nci = Math.ceil(g.W / CHUNK), ncj = Math.ceil(g.H / CHUNK);
    const wrapM = (/** @type {number} */ v, /** @type {number} */ n) => ((v % n) + n) % n;
    let best = null, bestD = Infinity;
    for (let ky = Math.floor(y0 / cm) - 1; ky <= Math.floor(y1 / cm) + 1; ky++) {
      for (let kx = Math.floor(x0 / cm) - 1; kx <= Math.floor(x1 / cm) + 1; kx++) {
        const ci = Math.min(nci - 1, Math.floor(wrapM(kx * cm, g.seaW) / cm)), cj = Math.min(ncj - 1, Math.floor(wrapM(ky * cm, g.seaH) / cm));
        if (chunks.has(ci * 4096 + cj)) continue;
        const d = Math.hypot((kx + 0.5) * cm - camX, (ky + 0.5) * cm - camY);
        if (d < bestD) { bestD = d; best = [ci, cj]; }
      }
    }
    if (best) chunk(best[0], best[1]);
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
    const W = g.W, H = g.H;
    const wrapI = (/** @type {number} */ i) => ((i % W) + W) % W, wrapJ = (/** @type {number} */ j) => ((j % H) + H) % H;
    const at = (/** @type {number} */ i, /** @type {number} */ j) => g.corners[wrapJ(j) * W + wrapI(i)]; // the sea wraps, so tiles past either edge are the other side's
    /**
     * Draw a 64 px square of an image (the tiles, unless given) on tile (i, j),
     * turned by `turn` radians clockwise, onto a canvas whose top left is at
     * (DX, DY) on the sea's pixel grid.
     * @param {CanvasRenderingContext2D} dc @param {number} DX @param {number} DY
     * @param {number} id @param {number} i @param {number} j @param {number} [turn] @param {CanvasImageSource} [src]
     */
    const pieceOn = (dc, DX, DY, id, i, j, turn = 0, src = assets.tiles) => {
      const x0 = Math.round(i * t), y0 = Math.round(j * t);
      drawTile(dc, src, id, x0 - DX, y0 - DY, Math.round((i + 1) * t) - x0, Math.round((j + 1) * t) - y0, turn);
    };
    // The shallows, straight onto the chunk.
    for (let j = j0; j < j0 + nj; j++) {
      for (let i = i0; i < i0 + ni; i++) {
        const key = (at(i, j) >= SHALLOW ? 8 : 0) | (at(i + 1, j) >= SHALLOW ? 4 : 0) | (at(i + 1, j + 1) >= SHALLOW ? 2 : 0) | (at(i, j + 1) >= SHALLOW ? 1 : 0);
        const id = SHALLOW_TILES[key];
        if (key && id !== undefined) pieceOn(c, X0, Y0, id, i, j);
      }
    }
    // Is there land on or next to this chunk? Most of the sea has none, and
    // then there's nothing more to draw but offshore rocks.
    let anyLand = false;
    for (let j = j0 - 1; j <= j0 + nj + 1 && !anyLand; j++) for (let i = i0 - 1; i <= i0 + ni + 1; i++) if (at(i, j) === LAND) { anyLand = true; break; }
    const sw = shadowWorld(); // the way shadows fall, in world terms
    if (anyLand) drawIslands();
    /**
     * The beach and the grass go on layers of their own, a tile bigger than
     * the chunk on every side, and each effect is made from those layers as
     * masks: lighter water toward the shore, a broken line of surf just off
     * the beach, a darker rim to the beach, the grass raised with a rim and
     * a shadow on the sand, and a fine grain on both. The margin means an
     * effect near the chunk's edge sees the land past it, so neighbouring
     * chunks draw the same thing where they meet.
     */
    function drawIslands() {
      // The layers cover the land's tiles and one more all round (what the
      // effects reach), within the chunk and its one-tile margin.
      let bi0 = Infinity, bj0 = Infinity, bi1 = -Infinity, bj1 = -Infinity;
      for (let j = j0 - 1; j <= j0 + nj + 1; j++) {
        for (let i = i0 - 1; i <= i0 + ni + 1; i++) {
          if (at(i, j) !== LAND) continue;
          bi0 = Math.min(bi0, i - 2); bj0 = Math.min(bj0, j - 2); bi1 = Math.max(bi1, i + 1); bj1 = Math.max(bj1, j + 1);
        }
      }
      bi0 = Math.max(bi0, i0 - 1); bj0 = Math.max(bj0, j0 - 1); bi1 = Math.min(bi1, i0 + ni); bj1 = Math.min(bj1, j0 + nj);
      const LX = Math.round(bi0 * t), LY = Math.round(bj0 * t);
      const LW = Math.round((bi1 + 1) * t) - LX, LH = Math.round((bj1 + 1) * t) - LY;
      /** Fill a layer with a pattern, lined up with the sea's pixel grid so chunks agree. @param {CanvasRenderingContext2D} dst @param {CanvasPattern} pat */
      const fillAligned = (dst, pat) => {
        dst.save();
        dst.translate(-LX, -LY);
        dst.fillStyle = pat;
        dst.fillRect(LX, LY, LW, LH);
        dst.restore();
      };
      const onChunk = (/** @type {HTMLCanvasElement} */ el) => c.drawImage(el, LX - X0, LY - Y0);
      /** @type {{src: CanvasImageSource, id: number, i: number, j: number, turn: number}[]} */
      const beach = [], grassy = [];

      // The beach pieces: sand, beach edges and debris, hashed by where the
      // tile is on the sea so the margin matches the neighbour's own tiles.
      for (let j = bj0; j <= bj1; j++) {
        for (let i = bi0; i <= bi1; i++) {
          const key = (at(i, j) >= LAND ? 8 : 0) | (at(i + 1, j) >= LAND ? 4 : 0) | (at(i + 1, j + 1) >= LAND ? 2 : 0) | (at(i, j + 1) >= LAND ? 1 : 0);
          if (!key) continue;
          const wi = wrapI(i), wj = wrapJ(j), src = assets.tiles;
          if (key === 15) beach.push({ src, id: SAND[Math.abs((wi * 73856093) ^ (wj * 19349663)) % 2], i, j, turn: 0 });
          else if (key in DEBRIS_TURN && tileHash(wi, wj, 1) % 9 === 0) beach.push({ src, id: DEBRIS[tileHash(wi, wj, 2) % DEBRIS.length], i, j, turn: DEBRIS_TURN[/** @type {12|6|3|9} */ (key)] });
          else if (BEACH_TILES[key] !== undefined) beach.push({ src, id: BEACH_TILES[key], i, j, turn: 0 });
        }
      }
      // The grass pieces: grass, and its edges on the sand tiles round it.
      const gi = (/** @type {number} */ i, /** @type {number} */ j) => grass[wrapJ(j) * W + wrapI(i)];
      /** @type {Map<string, number[]>} pieces on the grass edge sheet, by direction */
      const byDir = new Map();
      grassEdgeList().forEach(({ dir }, n) => byDir.set(dir, [...(byDir.get(dir) ?? []), n]));
      const edge = (/** @type {string} */ dir, /** @type {number} */ i, /** @type {number} */ j) => {
        const ns = /** @type {number[]} */ (byDir.get(dir));
        grassy.push({ src: assets.grassEdges, id: ns[tileHash(wrapI(i), wrapJ(j), dir.charCodeAt(0)) % ns.length], i, j, turn: 0 });
      };
      for (let j = bj0; j <= bj1; j++) {
        for (let i = bi0; i <= bi1; i++) {
          if (gi(i, j)) {
            const h = tileHash(wrapI(i), wrapJ(j), 3) % 16;
            grassy.push({ src: assets.grassTiles, id: GRASS[h < 13 ? h % 4 : 4], i, j, turn: 0 }); // flowers on about 1 in 5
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
      /**
       * Stamp each piece's decoration (a or b) onto a canvas whose top left
       * is at (DX, DY) on the sea's pixel grid, shifted by (ox, oy).
       * @param {CanvasRenderingContext2D} dc @param {number} DX @param {number} DY @param {typeof beach} list
       * @param {'beach'|'grass'} kind @param {'a'|'b'|'c'} which
       */
      const stamp = (dc, DX, DY, list, kind, which, ox = 0, oy = 0) => {
        for (const p of list) {
          const x0 = Math.round(p.i * t), y0 = Math.round(p.j * t);
          const d = decorations(kind, p.src, p.id, p.turn, Math.round((p.i + 1) * t) - x0, Math.round((p.j + 1) * t) - y0, ts, kind === 'beach' ? (wrapI(p.i) & 1) + 2 * (wrapJ(p.j) & 1) : 0);
          dc.drawImage(d[which], x0 - DX - d.m + ox, y0 - DY - d.m + oy);
        }
      };
      // The beach on a layer of its own, with a fine grain over it (the
      // grass has its own speckle). Some beach pieces stop a hair short of
      // their tile's edge, which would leave a faint one-pixel gap between
      // two of them (showing the rim below), so they're drawn a pixel
      // oversize, overlapping the next.
      const land = blank(LW, LH);
      for (const p of beach) {
        const x0 = Math.round(p.i * t), y0 = Math.round(p.j * t);
        drawTile(land.x, p.src, p.id, x0 - LX, y0 - LY, Math.round((p.i + 1) * t) - x0 + 1, Math.round((p.j + 1) * t) - y0 + 1, p.turn);
      }
      land.x.globalCompositeOperation = 'source-atop';
      fillAligned(land.x, /** @type {CanvasPattern} */ (land.x.createPattern(grainTile(ts), 'repeat')));
      land.x.globalCompositeOperation = 'source-over';
      // Lighter just inside the edges facing the sun, starting a little way
      // in so the edge's outline still shows: the beach moved that little way
      // down-sun, less the beach moved farther, laid over it. (Worked out on
      // the whole layer: piece by piece, every tile's edge would light up.)
      const lit = blank(LW, LH), in1 = Math.max(1, BEACH_LIT_INSET * ts), in2 = (BEACH_LIT_INSET + BEACH_LIT) * ts;
      lit.x.drawImage(land.el, Math.round(sw.x * in1), Math.round(sw.y * in1));
      recolour(lit.x, BEACH_LIT_COLOR);
      lit.x.globalCompositeOperation = 'destination-out';
      lit.x.drawImage(land.el, Math.round(sw.x * in2), Math.round(sw.y * in2));
      land.x.globalCompositeOperation = 'source-atop';
      land.x.drawImage(lit.el, 0, 0);
      land.x.globalCompositeOperation = 'source-over';

      // 1. Lighter water toward the shore: one pixel per tile corner, lit
      // where the corner is land, drawn up smoothly so it fades out across
      // the shallows (a corner's pixel is centred on the corner, and the
      // corners are the sea's, so chunks agree).
      const glow = blank(bi1 - bi0 + 2, bj1 - bj0 + 2);
      glow.x.fillStyle = '#e2f8fd';
      for (let j = bj0; j <= bj1 + 1; j++) {
        for (let i = bi0; i <= bi1 + 1; i++) {
          const v = at(i, j);
          if (v === DEEP) continue;
          glow.x.globalAlpha = v === LAND ? 1 : 0.45; // and fainter over the shallows
          glow.x.fillRect(i - bi0, j - bj0, 1, 1);
        }
      }
      c.save();
      c.globalAlpha = 0.6;
      c.imageSmoothingQuality = 'low'; // a soft blur anyway; 'high' costs far more here
      c.drawImage(glow.el, LX - X0 - t / 2, LY - Y0 - t / 2, glow.el.width * t, glow.el.height * t);
      c.restore();
      // 2. Surf, 1.8–3.8 m off the beach, broken up. 3. The beach's rim, in
      // darker sand, over the surf; then the beach itself.
      c.globalAlpha = 0.95;
      stamp(c, X0, Y0, beach, 'beach', 'a');
      c.globalAlpha = 1;
      // 3. The beach's thin light rim all round, then over it, on the edges
      // facing away from the sun, a darker edge: the beach's own shape a
      // little way down-sun. Then the beach.
      stamp(c, X0, Y0, beach, 'beach', 'c');
      stamp(c, X0, Y0, beach, 'beach', 'b', Math.round(sw.x * BEACH_SHADE * ts), Math.round(sw.y * BEACH_SHADE * ts));
      onChunk(land.el);

      if (!grassy.length) return;
      // 4. The grass stands up off the sand: a soft shadow cast from it, a
      // light green rim, darker on its shadow side, then the grass.
      c.save();
      c.globalAlpha = 0.16;
      for (const d of [1.2, 2]) stamp(c, X0, Y0, grassy, 'grass', 'b', Math.round(sw.x * d * ts), Math.round(sw.y * d * ts));
      c.restore();
      stamp(c, X0, Y0, grassy, 'grass', 'c');
      stamp(c, X0, Y0, grassy, 'grass', 'a', Math.round(sw.x * GRASS_SHADE_EDGE * ts), Math.round(sw.y * GRASS_SHADE_EDGE * ts));
      for (const p of grassy) pieceOn(c, X0, Y0, p.id, p.i, p.j, p.turn, p.src);
    }
    // Palms, plants and rocks. Each chunk also draws those of the ring of tiles
    // round it, in the same order, so one that hangs over a chunk's edge
    // isn't cut off there.
    const solidAt = (/** @type {number} */ i, /** @type {number} */ j) => at(i, j) === LAND && at(i + 1, j) === LAND && at(i, j + 1) === LAND && at(i + 1, j + 1) === LAND;
    for (let j = j0 - 1; j <= j0 + nj && anyLand; j++) {
      for (let i = i0 - 1; i <= i0 + ni; i++) {
        const wi = wrapI(i), wj = wrapJ(j); // hashed by where the tile is on the sea, so every chunk agrees
        if (!solidAt(i, j)) continue;
        const onGrass = grass[wj * W + wi];
        // A plant, or failing that a rock (rolled separately, so adding rocks didn't move the plants)
        const odds = (/** @type {{sand: number, grass: number}} */ o) => (onGrass ? o.grass : o.sand);
        const set = tileHash(wi, wj, 4) % 100 < odds(PLANT_ODDS) ? PLANTS : tileHash(wi, wj, 10) % 100 < odds(ROCK_ODDS) ? ROCKS : null;
        if (!set) continue;
        const weights = set.map((pl) => pl[onGrass ? 2 : 1]);
        let pick = tileHash(wi, wj, set === PLANTS ? 5 : 11) % weights.reduce((a, b) => a + b, 0), n = 0;
        while (pick >= weights[n]) pick -= weights[n++];
        const [id, , , most] = set[n];
        const r = (/** @type {number} */ salt) => (tileHash(wi, wj, salt) % 1000) / 1000;
        const size = t * most * (0.8 + 0.2 * r(6));
        c.save();
        c.translate((i + 0.5 + (r(7) - 0.5) * 0.4) * t - X0, (j + 0.5 + (r(8) - 0.5) * 0.4) * t - Y0);
        c.rotate(r(9) * Math.PI * 2);
        // A soft shadow away from the sun: longer under plants, which stand
        // taller, and tight under rocks. Shadow offsets ignore the rotation,
        // so every shadow falls the same way.
        const tall = set === PLANTS;
        c.shadowColor = tall ? 'rgba(20, 60, 30, 0.55)' : 'rgba(90, 70, 30, 0.5)';
        c.shadowBlur = t * (tall ? 0.08 : 0.05);
        c.shadowOffsetX = sw.x * t * (tall ? 0.14 : 0.09);
        c.shadowOffsetY = sw.y * t * (tall ? 0.14 : 0.09);
        c.drawImage(assets.tiles, (id % 16) * 64 + 1, Math.floor(id / 16) * 64 + 1, 62, 62, -size / 2 * 62 / 64, -size / 2 * 62 / 64, size * 62 / 64, size * 62 / 64); // a pixel in, so smoothing doesn't pick up the next tile on the sheet
        c.restore();
      }
    }
    // Offshore rocks: a lumpy patch of broken water, a broken ring of foam,
    // then the rock with a tight shadow, sized to the one the sim has. The
    // ring of tiles round the chunk too, so a rock on a chunk's edge isn't
    // cut off.
    for (let j = j0 - 1; j <= j0 + nj; j++) {
      for (let i = i0 - 1; i <= i0 + ni; i++) {
        const wi = wrapI(i), wj = wrapJ(j);
        const k = g.rockGrid[wj * W + wi];
        if (!k) continue;
        const rock = g.rocks[k - 1];
        const x = (rock.x + (i - wi) * g.params.tile) * ts - X0, y = (rock.y + (j - wj) * g.params.tile) * ts - Y0;
        const rr = rock.r * ts;
        const r = (/** @type {number} */ salt) => (tileHash(wi, wj, salt) % 1000) / 1000;
        c.fillStyle = 'rgba(205, 240, 250, 0.4)';
        for (let n = 0; n < 4; n++) {
          const a = (n / 4 + r(20 + n) * 0.2) * Math.PI * 2;
          c.beginPath();
          c.arc(x + Math.cos(a) * 2 * ts, y + Math.sin(a) * 2 * ts, rr + (3 + 2 * r(30 + n)) * ts, 0, Math.PI * 2);
          c.fill();
        }
        // the ring, in pieces of uneven length and width, with gaps between
        c.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        c.lineCap = 'round';
        for (let a = r(40) * Math.PI * 2, n = 0, end = a + Math.PI * 2; a < end - 0.3; n++) {
          const len = 0.7 + 1.1 * r(50 + n), gap = 0.25 + 0.45 * r(60 + n);
          c.lineWidth = (1.1 + 0.8 * r(70 + n)) * ts;
          c.beginPath();
          c.arc(x, y, rr + (1.6 + 0.8 * r(80 + n)) * ts, a, Math.min(a + len, end - 0.3));
          c.stroke();
          a += len + gap;
        }
        const id = OFFSHORE_ROCKS[tileHash(wi, wj, 12) % OFFSHORE_ROCKS.length];
        const size = (2 * rr) / ROCK_FILL;
        c.save();
        c.translate(x, y);
        c.rotate(r(13) * Math.PI * 2);
        c.shadowColor = 'rgba(10, 50, 70, 0.5)';
        c.shadowBlur = 1.5 * ts;
        c.shadowOffsetX = sw.x * 2 * ts;
        c.shadowOffsetY = sw.y * 2 * ts;
        c.drawImage(assets.tiles, (id % 16) * 64 + 1, Math.floor(id / 16) * 64 + 1, 62, 62, -size / 2 * 62 / 64, -size / 2 * 62 / 64, size * 62 / 64, size * 62 / 64); // a pixel in, so smoothing doesn't pick up the next tile on the sheet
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
    const { x0, y0, x1, y1 } = viewRect();
    const tf = ctx.getTransform(); // dpr scale, plus any screen shake and the flip
    const turned = upNow();
    // Whole device pixels, unscaled: the camera offset is rounded for the islands.
    const px = turned ? ox * dpr : Math.round(ox * dpr), py = turned ? oy * dpr : Math.round(oy * dpr);
    builtThisFrame = 0;
    ctx.save();
    // A flipped view negates both axes: still whole pixels, turned 180°, not mirrored.
    // The ship-up view can't keep to whole pixels: the chunks are drawn turned, smoothed.
    if (turned) ctx.scale(1 / dpr, 1 / dpr);
    else ctx.setTransform(Math.sign(tf.a), 0, 0, Math.sign(tf.d), Math.round(tf.e), Math.round(tf.f));
    for (let n = Math.floor(y0 / g.seaH); n * g.seaH < y1; n++) {
      for (let m = Math.floor(x0 / g.seaW); m * g.seaW < x1; m++) {
        // This copy's share of the view, in the sea's own metres.
        const lx0 = Math.max(0, x0 - m * g.seaW), lx1 = Math.min(g.seaW, x1 - m * g.seaW);
        const ly0 = Math.max(0, y0 - n * g.seaH), ly1 = Math.min(g.seaH, y1 - n * g.seaH);
        for (let cj = Math.floor(ly0 / cm); cj < ncj && cj * cm < ly1; cj++) {
          for (let ci = Math.floor(lx0 / cm); ci < nci && ci * cm < lx1; ci++) {
            const c = chunk(ci, cj);
            const X = px + m * PW + c.X0, Y = py + n * PH + c.Y0;
            // Turned, a chunk's edges are smoothed half-transparent, so each
            // is drawn a device pixel bigger all round to cover the seams.
            if (turned) ctx.drawImage(c.canvas, X - 1, Y - 1, c.canvas.width + 2, c.canvas.height + 2);
            else ctx.drawImage(c.canvas, X, Y);
          }
        }
      }
    }
    ctx.restore();
    prefetchChunk(x0, y0, x1, y1);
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
    if (upNow()) { shipUpCamera(me, dt); return; }
    turn = view.flip ? Math.PI : 0;
    if (view.map) { mapCamera(view.map, poses, dt); return; }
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
    glideTo(tx, ty, dt);
  }

  /** Ease the camera toward a point, the short way round the sea. @param {number} tx @param {number} ty @param {number} dt */
  function glideTo(tx, ty, dt) {
    const g = /** @type {Game} */ (game);
    if (!camReady) { camX = tx; camY = ty; camReady = true; }
    const k = 1 - Math.exp(-dt * 2.5);
    camX += wrapDelta(tx - camX, g.seaW) * k;
    camY += wrapDelta(ty - camY, g.seaH) * k;
    camX -= Math.floor(camX / g.seaW) * g.seaW;
    camY -= Math.floor(camY / g.seaH) * g.seaH;
    ox = cw / 2 - camX * scale;
    oy = ch / 2 - camY * scale;
  }

  /**
   * A replay's map: still, on the middle of the fight. A fight too long to
   * fit one way is followed that way, by the point between the ships.
   * @param {MapView} map @param {{x: number, y: number}[]} poses @param {number} dt
   */
  function mapCamera({ box }, poses, dt) {
    const g = /** @type {Game} */ (game);
    const [a, b] = poses;
    const x = box.w * scale <= mapArea.w ? box.x : a.x + wrapDelta(b.x - a.x, g.seaW) / 2;
    const y = box.h * scale <= mapArea.h ? box.y : a.y + wrapDelta(b.y - a.y, g.seaH) / 2;
    // The camera is the screen's middle, and the map's area isn't quite.
    const way = view.flip ? -1 : 1;
    glideTo(x - (way * (mapArea.cx - cw / 2)) / scale, y - (way * (mapArea.cy - ch / 2)) / scale, dt);
  }

  /**
   * The ship-up view: the sea turns so viewHeading points up the screen, and
   * your ship stays dead center. viewHeading eases after her heading. @param {{x: number, y: number, heading: number}} me @param {number} dt
   */
  function shipUpCamera(me, dt) {
    const g = /** @type {Game} */ (game);
    const h = toRad(me.heading);
    if (!camReady) viewHeading = h;
    const d = Math.atan2(Math.sin(h - viewHeading), Math.cos(h - viewHeading));
    viewHeading += d * (1 - Math.exp(-dt * UP_EASE));
    viewHeading -= Math.round(viewHeading / (2 * Math.PI)) * 2 * Math.PI;
    turn = -Math.PI / 2 - viewHeading;
    // She sits dead center.
    camX = me.x;
    camY = me.y;
    camReady = true;
    camX -= Math.floor(camX / g.seaW) * g.seaW;
    camY -= Math.floor(camY / g.seaH) * g.seaH;
    ox = cw / 2 - camX * scale;
    oy = ch / 2 - camY * scale;
  }

  /**
   * The part of the sea the screen shows, in world metres, as an upright
   * box: with the sea turned, the box round the turned screen.
   */
  function viewRect() {
    const c = Math.abs(Math.cos(turn)), s = Math.abs(Math.sin(turn));
    const hw = (c * cw + s * ch) / 2 / scale, hh = (s * cw + c * ch) / 2 / scale;
    return { x0: camX - hw, y0: camY - hh, x1: camX + hw, y1: camY + hh };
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
  const toScreen = (x, y) => {
    if (upNow()) {
      const dx = sx(x) - cw / 2, dy = sy(y) - ch / 2, c = Math.cos(turn), s = Math.sin(turn);
      return { x: cw / 2 + c * dx - s * dy, y: ch / 2 + s * dx + c * dy };
    }
    return view.flip ? { x: cw - sx(x), y: ch - sy(y) } : { x: sx(x), y: sy(y) };
  };

  /**
   * Planks thrown up where a ship (or a wreck) is struck: they fly clear of
   * the smoke, come down and float a while. With Reduce Motion on they're
   * just there on the water, and fade.
   * @param {number} x @param {number} y @param {number} n
   */
  function planks(x, y, n) {
    if (still) planksLaid += n; else planksFlown += n;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = PLANK_SPEED + Math.random() * PLANK_SPEED * 2;
      const vx = Math.cos(a) * v, vy = Math.sin(a) * v, sprite = `wood (${1 + Math.floor(Math.random() * 4)})`;
      if (still) fx.push({ x: x + vx * PLANK_FLIGHT, y: y + vy * PLANK_FLIGHT, vx: 0, vy: 0, life: PLANK_FLOAT, max: PLANK_FLOAT, kind: 'flotsam', size: PLANK_SIZE, rot: a, spin: 0, sprite });
      else fx.push({ x, y, vx, vy, life: PLANK_FLIGHT, max: PLANK_FLIGHT, kind: 'wood', size: PLANK_SIZE, rot: a, spin: (Math.random() - 0.5) * 12, sprite });
    }
  }

  /** @param {Events} ev */
  function onTick(ev) {
    if (!game) return;
    const g = game;
    prev = latest;
    latest = posesNow(g);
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
      planks(h.x, h.y, 3);
      if (h.ship === view.local && !view.map) shake = Math.min(1, shake + 0.25);
    }
    // Striking a rock: broken water, and splinters for each crew lost.
    for (const r of ev.rocks) {
      if (r.kts < 1) continue; // just grinding against it
      fx.push({ x: r.x, y: r.y, vx: 0, vy: 0, life: 0.7, max: 0.7, kind: 'ring', size: 6, rot: 0, spin: 0 });
      planks(r.x, r.y, Math.min(8, 2 * r.crew));
      if (r.crew && r.ship === view.local && !view.map) shake = Math.min(1, shake + 0.15 + 0.05 * r.crew);
    }
    for (const s of ev.splashes) {
      if (s.wreck) planks(s.x, s.y, 2);
      else if (s.land) fx.push({ x: s.x, y: s.y, vx: 0, vy: 0, life: 0.6, max: 0.6, kind: 'dust', size: 5, rot: 0, spin: 0 });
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
   * @param {{ you: number, buttons: FireButton[], wheel: {turn: number, held: boolean}|null, overlay: Overlay|null, timeScale: number, arc?: boolean, replay?: ReplayView }} ui (arc: the dashed arc while charging, default on)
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
    drawn = { ships: poses.map(({ x, y }) => ({ x, y })), balls: [], ring: null };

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
    if (upNow()) { ctx.translate(cw / 2, ch / 2); ctx.rotate(turn); ctx.translate(-cw / 2, -ch / 2); }
    else if (view.flip) { ctx.translate(cw, ch); ctx.rotate(Math.PI); }
    drawTerrain();

    drawStreaks(dt, ui.timeScale);
    drawPaw(dt);
    flog = Math.max(0, flog - dt);
    const fxDt = dt * (ui.replay?.speed ?? 1);
    if (ui.replay) drawTracks(ui.replay, poses);
    drawFx(fxDt, ui.timeScale, ['foam', 'flotsam', 'ring']);
    const me = g.ships[ui.you];
    g.ships.forEach((s, i) => drawShip(s, poses[i]));
    if (!ui.replay) drawAim({ ...g, ships: g.ships.map((s, i) => ({ ...s, ...poses[i] })) }, ui.you, alpha, ui.arc !== false);
    drawBalls(alpha);
    drawFx(fxDt, ui.timeScale, ['smoke', 'dust', 'flash', 'boom', 'wood']);
    ctx.restore();

    if (ui.replay) arrow = null;
    else drawEnemyArrow(poses, ui.you);
    drawCompass();
    drawCrew(ui.you);
    drawClock();
    if (ui.wheel) drawWheel(ui.wheel, dt);
    for (const b of ui.buttons) drawButton(b, me);
    overlayEnd = null;
    if (ui.overlay) drawOverlay(ui.overlay);
  }

  /** Each ship's track so far, in her colour. @param {ReplayView} replay @param {{x: number, y: number}[]} poses */
  function drawTracks({ tracks, at }, poses) {
    const g = /** @type {Game} */ (game);
    const last = Math.floor(at / tracks.every);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    tracks.ships.forEach(({ xs, ys }, i) => {
      // The track runs on past the sea's edge, so it's placed whole, by its latest point.
      const px = sx(xs[last]) - xs[last] * scale, py = sy(ys[last]) - ys[last] * scale;
      ctx.beginPath();
      for (let k = 0; k <= last; k++) ctx.lineTo(px + xs[k] * scale, py + ys[k] * scale);
      const to = poses[i];
      ctx.lineTo(px + (xs[last] + wrapDelta(to.x - xs[last], g.seaW)) * scale, py + (ys[last] + wrapDelta(to.y - ys[last], g.seaH)) * scale);
      ctx.strokeStyle = 'rgba(13,16,32,0.35)';
      ctx.lineWidth = 4.5;
      ctx.stroke();
      ctx.strokeStyle = COLORS.players[g.ships[i].side];
      ctx.lineWidth = 2;
      ctx.stroke();
    });
    ctx.restore();
  }

  /** Metres past a rock's edge that its broken water and foam reach (the rocks in chunk()). */
  const ROCK_WATER = 7;
  /**
   * Is a crest's arc, from (x, y) − h through the control point (x, y) + b to
   * (x, y) + h, all on open water? Checked at five points along it, so a crest
   * whose middle is at sea doesn't lie across a beach or a rock (#275).
   * @param {number} x @param {number} y @param {number} hx @param {number} hy @param {number} bx @param {number} by
   */
  function arcClear(x, y, hx, hy, bx, by) {
    if (!game) return false;
    for (let n = 0; n <= 4; n++) {
      const u = n / 4, along = u * u - (1 - u) * (1 - u), out = 2 * u * (1 - u);
      const qx = x + along * hx + out * bx, qy = y + along * hy + out * by;
      if (terrainAt(game, qx, qy) === LAND || rockNear(game, qx, qy, ROCK_WATER)) return false;
    }
    return true;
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
    const r = viewRect();
    const vx0 = r.x0, vy0 = r.y0, vw = r.x1 - r.x0, vh = r.y1 - r.y0;
    const spawn = (/** @type {{x: number, y: number, len: number, life: number}} */ s) => {
      s.x = vx0 + Math.random() * vw; s.y = vy0 + Math.random() * vh; s.life = 2 + Math.random() * 2;
    };
    const want = Math.round((vw * vh * scale * scale) / 11000);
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
      if (a <= 0) continue;
      const half = s.len * size, bow = half * 0.32;
      const bx = s.x - ux * bow * 0.9, by = s.y - uy * bow * 0.9, bh = half * 0.6;
      if (!arcClear(s.x, s.y, px * half, py * half, ux * bow, uy * bow) || !arcClear(bx, by, px * bh, py * bh, ux * bow * 0.6, uy * bow * 0.6)) continue;
      // the crest: bright, bowed downwind
      ctx.globalAlpha = a * 0.6;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(sx(s.x - px * half), sy(s.y - py * half));
      ctx.quadraticCurveTo(sx(s.x + ux * bow), sy(s.y + uy * bow), sx(s.x + px * half), sy(s.y + py * half));
      ctx.stroke();
      // its back, fainter and a little upwind, so the wave has a front and a back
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
      const half = m.len, bow = half * 0.35;
      if (!arcClear(cx, cy, px * half, py * half, ux * bow, uy * bow)) continue;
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
    const B = ship.type.beam;
    const wpx = (B / 40) * scale; // hullSmall is 40 px across; drawn `beam` wide, the hull you see is the hull the sim hits
    const hullName = `hullSmall (${hull})`;
    /** the hull sprite's rectangle, in the frame turned so the sprite's bow points down the sheet */
    const hullRect = /** @type {const} */ ([-20 * wpx, -54 * px, 40 * wpx, 108 * px]);

    // Sail, braced to the apparent wind the sim's ship feels (halved in a
    // wind shadow): square to the keel running before it, braced round (lee
    // yardarm aft) as the wind comes forward, up to the yards' stop.
    const w0 = windAt(game);
    const wk = ship.shadowed ? game.params.shadowFactor : 1;
    const w = { x: w0.x * wk, y: w0.y * wk };
    const ax = w.x - ship.vx, ay = w.y - ship.vy;
    const c = icos(ship.heading), s = isin(ship.heading);
    const fromFwd = -(ax * c + ay * s), fromStbd = -(-ax * s + ay * c);
    const off = Math.atan2(Math.abs(fromStbd), fromFwd); // 0 head to wind … π dead aft
    const clamp01 = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));
    let brace = ship.struck ? 0.15 : BRACE_MAX * clamp01((Math.PI - off) / (Math.PI - BRACE_FULL));
    // flogging after a wind shift: the yard shakes and the canvas empties
    // and fills, dying away; each ship out of step with the other
    const fl = ship.struck ? 0 : flog / FLOG_TIME;
    const phase = ship.side * 2.1;
    brace += Math.sin(time * 26 + phase) * 0.22 * fl;
    // Pointing too high, she luffs: a light shiver at first (lu), then hard
    // flogging (lu²) as she comes head to wind, and inside ABACK_START the
    // sail is taken aback, its belly (fill) swinging through flat to aft.
    const lu = ship.struck ? 0 : clamp01((LUFF_START - off) / (LUFF_START - LUFF_FULL));
    const aback = ship.struck ? 0 : clamp01((ABACK_START - off) / ABACK_START);
    brace += (Math.sin(time * 31 + phase) * 0.03 * lu + Math.sin(time * 11 + phase) * 0.14 * lu * lu);
    let fill = 1 - 1.7 * aback - 0.12 * lu * (0.5 + 0.5 * Math.sin(time * 37 + phase)) + 0.35 * lu * lu * Math.sin(time * 13 + phase);
    // edge on, a sail from above is still its yard and a sliver of canvas
    if (Math.abs(fill) < 0.15) fill = fill < 0 ? -0.15 : 0.15;
    fill = Math.max(-1, Math.min(1, fill));
    // In another ship's wind shadow her sail hangs slack and luffs gently,
    // easing in and out, so you see your wind being stolen on your own ship.
    const target = ship.shadowed && !ship.struck ? 1 : 0;
    const was = slackShown.get(ship) ?? target;
    const sl = was + (target - was) * Math.min(1, frameDt * 4);
    slackShown.set(ship, sl);
    brace += Math.sin(time * 5 + phase) * 0.05 * sl;
    const slack = 1 - sl * (0.3 + 0.08 * Math.sin(time * 9 + phase));
    const belly = Math.min(slack, 1 - 0.45 * fl * (0.5 + 0.5 * Math.sin(time * 37 + phase))) * Math.abs(fill);
    const sign = fromStbd >= 0 ? -1 : 1;
    const mast = -L * 0.12;
    const sail = ship.struck ? 'sailLarge (1)' : ship.side === 0 ? 'sailLarge (5)' : 'sailLarge (3)';
    const sailRect = /** @type {const} */ ([-33 * px, -2 * px, 66 * px, 47 * px * belly]);
    const furled = ship.type === FURLED;
    if (furled) { brace = 0; fill = 1; } // the yard squared, nothing to trim
    /** In the sail's frame: at the mast, braced round, the sprite's foot toward the bow. */
    const toSail = () => {
      ctx.translate(mast * scale, 0);
      ctx.rotate(sign * brace);
      ctx.rotate(-Math.PI / 2);
      if (fill < 0) ctx.scale(1, -1); // aback: bellying aft, its back to us
    };

    // Shadows, cast away from the sun on screen. In this frame (+x the bow)
    // the screen's shadow direction is turned back by her heading. The hull's
    // is tight, so she sits on the water rather than hovering over it; the
    // sail's falls farther, because it's higher, and turns with the trim.
    const sw = shadowWorld();
    const lx = sw.x * Math.cos(heading) + sw.y * Math.sin(heading), ly = -sw.x * Math.sin(heading) + sw.y * Math.cos(heading);
    ctx.save();
    ctx.translate(lx * SAIL_SHADOW * scale, ly * SAIL_SHADOW * scale);
    toSail();
    ctx.globalAlpha = 0.26;
    if (furled) drawFurled(px, ship.struck, true);
    else drawSilhouette(silhouette(sail, '#0b2a40', 2), sail, ...sailRect);
    ctx.restore();
    ctx.save();
    ctx.rotate(-Math.PI / 2); // sprites point their bows down the sheet
    // Foam where the hull meets the water: a pale rim round her, brighter
    // as she makes way, so she looks set into the sea. The hull's shadow
    // falls across it, so the rim shows on the sun's side.
    const v = Math.hypot(ship.vx, ship.vy);
    ctx.globalAlpha = 0.35 + 0.35 * Math.min(1, v / BOW_WAVE_FULL);
    const [hx, hy, hw, hh] = hullRect, gx = hw * 0.14, gy = hh * 0.05;
    drawSilhouette(silhouette(hullName, '#ffffff', 2), hullName, hx - gx, hy - gy, hw + 2 * gx, hh + 2 * gy);
    ctx.save();
    ctx.translate(-ly * HULL_SHADOW * scale, lx * HULL_SHADOW * scale); // the same offset, in the turned frame
    ctx.globalAlpha = 0.42;
    drawSilhouette(silhouette(hullName, '#0b2a40', 3), hullName, ...hullRect);
    ctx.restore();
    ctx.globalAlpha = 1;
    sprite(hullName, ...hullRect);
    ctx.restore();

    ctx.save();
    toSail();
    if (furled) drawFurled(px, ship.struck, false);
    else sprite(sail, ...sailRect);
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
   * A furled sail from above, in the sail's frame: the yard, with the canvas
   * rolled along it and tied, in the colours of the sail sprites: red's, or
   * a struck ship's. @param {number} px a sprite pixel on screen
   * @param {boolean} struck
   * @param {boolean} shadow just its shape, for the shadow
   */
  function drawFurled(px, struck, shadow) {
    const [lit, canvas, dark] = struck ? ['#fff1d2', '#f3e5c8', '#b1a691'] : ['#db6358', '#cf5e53', '#93413a'];
    const bar = (/** @type {number} */ w, /** @type {number} */ h, /** @type {string} */ fill) => {
      ctx.fillStyle = shadow ? '#0b2a40' : fill;
      roundRect((-w / 2) * px, (-h / 2) * px, w * px, h * px, (h / 2) * px);
      ctx.fill();
    };
    bar(70, 5, '#956635'); // the yard, its ends bare
    bar(58, 11, dark);
    if (shadow) return;
    ctx.save();
    ctx.translate(0, -1 * px);
    bar(56, 8, canvas);
    ctx.translate(0, -1.2 * px);
    bar(54, 4, lit); // the top of the roll
    ctx.restore();
    ctx.fillStyle = dark;
    for (let x = -22; x <= 22; x += 11) ctx.fillRect((x - 0.9) * px, -5.5 * px, 1.8 * px, 11 * px);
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

  /**
   * World metres to draw something `rise` metres up: toward the top of the
   * screen, whichever way the view is turned. @param {number} rise
   */
  const upScreen = (rise) => { const u = upWorld(); return { x: u.x * rise, y: u.y * rise }; };

  /**
   * Cannonballs. Each ball's shadow runs straight along its track on the
   * water, and the ball is drawn above it by its height in the sim (see
   * ballHeight), so a long shot visibly sails over a ship it misses. The
   * shadow sits a little toward the sun's side so the two separate even at
   * the ends of the flight. @param {number} alpha
   */
  function drawBalls(alpha) {
    if (!game) return;
    const g = game;
    const d = Math.max(4, 3.5 * scale);
    // Part-way through the tick, like the ships. A ball never changes speed,
    // so where it was is its velocity back from where it is.
    const back = 1 - alpha;
    const pos = g.balls.map((b) => {
      const f = Math.max(0, Math.min(1, (b.flight - b.life - back) / b.flight));
      return { x: b.x - b.vx * back, y: b.y - b.vy * back, rise: BALL_SKIM + BALL_RISE * ballHeight(b.peak, f) };
    });
    drawn.balls = pos.map(({ x, y }) => ({ x, y }));
    const sw = shadowWorld();
    ctx.save();
    ctx.fillStyle = 'rgba(10, 45, 70, 0.28)';
    for (const { x, y } of pos) {
      ctx.beginPath();
      ctx.arc(sx(x + sw.x * BALL_SHADOW * 0.5), sy(y + sw.y * BALL_SHADOW * 0.5), d * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    for (const { x, y, rise } of pos) {
      const u = upScreen(rise);
      sprite('cannonBall', sx(x + u.x) - d / 2, sy(y + u.y) - d / 2, d, d);
    }
  }

  /**
   * While you hold a fire button and the guns are rising: where that
   * broadside would land if you let go now. The guns fire one ripple gap
   * apart and each aims as it fires, so each gun's ring comes from where both
   * ships will be by then if they hold their course. A faint ring per gun,
   * as wide as the spread, sliding out as the guns rise; and (unless ?arc=0) a dashed grey arc from the guns, drawn the same
   * way as the balls, to show the shape they'll fly. Nothing during the level
   * window or while she's loading (her charge stays 0 until she's loaded);
   * past the window it fades in over AIM_FADE seconds.
   * It's worked out from where the ships are drawn, so it turns and glides with the hull.
   * @param {Game} g the game, with its ships where they're drawn @param {number} you @param {number} alpha @param {boolean} arc
   */
  function drawAim(g, you, alpha, arc) {
    aimShown = [];
    const ship = g.ships[you], p = g.params;
    if (!ship || ship.struck) return;
    const dt = p.timeScale / p.tickRate, per = p.muzzleSpeed / p.tickRate;
    const full = fullHold(p), level = levelTicks(p);
    const fade = Math.max(1, AIM_FADE * p.tickRate);
    const gap = Math.max(1, Math.round(p.ripple * p.tickRate)); // ticks between guns, as the sim fires them
    for (let bi = 0; bi < ship.batteries.length; bi++) {
      const b = ship.batteries[bi];
      aimShown[bi] = 0;
      if (!b.aiming) continue;
      // Between the last tick and this one, like a ship's position: a release
      // fires with this tick's charge, so the marker never runs ahead of it.
      // The charge stops counting at a full hold, so that holds still.
      const c = b.charge >= full ? full : Math.max(0, b.charge - 1 + alpha);
      const shown = Math.min(1, Math.max(0, (c - level) / fade));
      if (shown <= 0) continue;
      aimShown[bi] = shown;
      const range = rangeFor(p, c);
      const life = flightTicks(p, range);
      const peak = peakFor(p, range);
      const spreadR = range * Math.sin((p.spread * Math.PI) / 180);
      let ax = 0, ay = 0, lx = 0, ly = 0;
      const n = ship.type.gunsPerSide;
      /** @type {{x: number, y: number}[]} */
      const lands = [];
      for (let k = 0; k < n; k++) {
        // Gun k fires k ripple gaps after release (and a release fires on the
        // next tick, after the ships move) and aims then, so aim it from where
        // both ships will be by that time, each holding course (as the CPU's
        // predictHits does). Everything is moved relative to this ship, so
        // nothing breaks where the sea wraps round.
        const ahead = (k * gap + 1) * dt;
        const at = (/** @type {import('./sim.js').Ship} */ s) => ({
          ...s,
          x: ship.x + wrapDelta(s.x - ship.x, g.seaW) + s.vx * ahead,
          y: ship.y + wrapDelta(s.y - ship.y, g.seaH) + s.vy * ahead,
        });
        const meThen = at(ship);
        const then = { ...g, ships: g.ships.map((s) => (s === ship ? meThen : at(s))) };
        const a = aimGun(then, meThen, bi, k);
        const x = a.x + (a.dx * per + ship.vx * dt) * life, y = a.y + (a.dy * per + ship.vy * dt) * life;
        lands.push({ x, y });
        ax += (a.x - ship.vx * ahead) / n; ay += (a.y - ship.vy * ahead) / n; // the arc starts from the guns as they are now
        lx += (a.x + wrapDelta(x - a.x, g.seaW)) / n; ly += (a.y + wrapDelta(y - a.y, g.seaH)) / n;
      }
      drawn.ring ??= { ...lands[0] };
      ctx.save();
      ctx.globalAlpha = shown;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = Math.max(1, 0.8 * scale);
      for (const l of lands) {
        ctx.beginPath();
        ctx.arc(sx(l.x), sy(l.y), Math.max(3, spreadR * scale), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (arc) {
        // Drawn from the middle of the battery, relative to its start so it
        // doesn't break where the sea wraps round.
        const x0 = sx(ax), y0 = sy(ay);
        const ddx = lx - ax, ddy = ly - ay;
        ctx.strokeStyle = 'rgba(55, 65, 75, 0.45)';
        ctx.lineWidth = Math.max(1.5, 0.8 * scale);
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        for (let i = 0; i <= 24; i++) {
          const f = i / 24;
          const rise = BALL_SKIM + BALL_RISE * ballHeight(peak, f);
          const u = upScreen(rise);
          const x = x0 + (ddx * f + u.x) * scale, y = y0 + (ddy * f + u.y) * scale;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** @param {number} dt @param {number} ts @param {Fx['kind'][]} kinds */
  function drawFx(dt, ts, kinds) {
    const keep = [];
    for (const f of fx) {
      if (!kinds.includes(f.kind)) { keep.push(f); continue; }
      f.life -= dt;
      if (f.life <= 0) {
        if (f.kind === 'wood' && game) { // down: it floats where it fell, under the ships, turning a little
          keep.push({ ...f, vx: 0, vy: 0, life: PLANK_FLOAT, max: PLANK_FLOAT, kind: 'flotsam', spin: f.spin * 0.04 });
          if (terrainAt(game, f.x, f.y) !== LAND) keep.push({ x: f.x, y: f.y, vx: 0, vy: 0, life: 0.6, max: 0.6, kind: 'ring', size: PLANK_SPLASH, rot: 0, spin: 0 });
        }
        continue;
      }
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
        case 'flotsam':
          if (f.kind === 'flotsam') ctx.globalAlpha = Math.min(1, (1 - k) * 2); // whole for half its time, then fading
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
    const dir = toRad(game.wind.dir) + Math.PI + turn; // the way it blows, on screen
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
    if (ship) {
      // A cannon, muzzle the way that side's guns point. It runs in when it
      // fires and out again as it reloads.
      const d = batteryDir(ship, b.battery);
      const a = Math.atan2(d.y, d.x) + turn; // on screen
      const cr = assets.atlas.get('cannon');
      const w = b.r * 1.25, h = cr ? (w * cr.h) / cr.w : w * 0.55;
      const back = (1 - Math.min(1, b.reload)) * b.r * 0.3;
      ctx.translate(b.x, b.y);
      ctx.rotate(a);
      ctx.globalAlpha = ready ? 1 : 0.7;
      sprite('cannon', -w * 0.45 - back, -h / 2, w, h); // the sprite's muzzle points right
    } else if (ship) {
      const d = batteryDir(ship, b.battery);
      const a = Math.atan2(d.y, d.x) + turn; // on screen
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
    const y0 = ch * (0.5 - k * 1.5);
    overlayEnd = { top: y0 + below, bottom: y0 + below + big * 0.45, right: cw / 2 };
    if (o.stats) {
      const t = drawStats(o.stats, below + big * 0.85);
      overlayEnd = { top: y0 + t.top, bottom: y0 + t.bottom, right: cw / 2 + t.right };
    }
    ctx.restore();
  }

  /**
   * @param {{names: string[], rows: [string, string|number, string|number][]}} st @param {number} top
   * @returns {{top: number, bottom: number, right: number}} the table's extent
   */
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
    return { top: top - lh / 2, bottom: top + lh * (st.rows.length + 0.5), right: xr };
  }

  /** The wheel's hub and radius (to the rim; the handles stick out past it). */
  function wheelSpot() {
    const r = Math.max(44, Math.min(68, Math.min(cw, ch) * 0.12));
    return { x: cw / 2, y: ch - 16 - r * 1.2 - safe.bottom, r };
  }

  /** Where the two fire buttons go: either side of the wheel, a little way out from it, but never off the screen. */
  function buttonSpots() {
    const r = Math.max(30, Math.min(44, Math.min(cw, ch) * 0.1));
    const w = wheelSpot();
    const off = Math.min(w.r * 1.2 + 36 + r, cw / 2 - 16 - Math.max(safe.left, safe.right) - r);
    return [{ x: w.x - off, y: w.y, r }, { x: w.x + off, y: w.y, r }];
  }

  /** The top of the controls along the bottom of the screen, in screen pixels. */
  function controlsTop() {
    const w = wheelSpot();
    const b = buttonSpots()[0];
    return Math.min(b.y - b.r - 14, w.y - w.r * 1.2);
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
    setGame, newShips, setView, layout, onTick, draw, buttonSpots, wheelSpot, controlsTop, toScreen,
    /** The last frame's overlay text in screen pixels (the stats table, if shown), or null if there was none. */
    overlayBox() { return overlayEnd; },
    /** Reduce Motion on or off. @param {boolean} on */
    setReducedMotion(on) {
      const before = shadowWorld();
      still = on;
      const after = shadowWorld();
      if (before.x !== after.x || before.y !== after.y) chunks.clear(); // the ship-up view's sun is fixed to the sea
      camReady = false;
    },
    /** Whether Reduce Motion is on, how many frames have been drawn shaken, and how many planks flew or were just laid on the water (for tests). */
    motion() { return { reduced: still, shook, planksFlown, planksLaid }; },
    /** The opacity each battery's aim marker was last drawn at, 0 if it wasn't (for tests). */
    aim() { return [...aimShown]; },
    /** Where the last frame drew things, in world metres (for tests). */
    drawn() { return drawn; },
    /** The sea on screen, in metres, and the enemy arrow if one is showing (for tests). */
    view() {
      return { x: -ox / scale, y: -oy / scale, w: cw / scale, h: ch / scale, flip: view.flip, up: upNow(), turn, arrow, clock, map: view.map ? { ...mapArea } : null };
    },
  };
}
