// @ts-check
// Wooden Ships simulation: ships, wind, cannon balls and the sea.
//
// Deterministic: same params + same inputs = same game on every browser.
// State is in floats, but the sim only uses + − × ÷, sqrt, abs, min, max and
// Math.round, which IEEE 754 defines exactly. Headings are integers (TURN to
// a full turn, 0 = east, clockwise because screen y points down), sines come
// from a table built here with + and × only, and angles of attack come from
// dot and cross products, never from atan2. Randomness is the seeded RNG.
//
// The sea wraps round (a torus): sail off one side and you come back on the
// other. Positions stay in [0, seaW) × [0, seaH), and anything measured
// between two points goes the shortest way round (wrapDelta).
//
// Units: metres, and metres per *game* second for ship and wind velocities.
// One tick is 1/tickRate real seconds and timeScale/tickRate game seconds.
// Gunnery, turning and reloads are set in real seconds (see RULES.md, Scale).

import { createRng } from './rng.js';

export const TURN = 65536;
const QUARTER = TURN / 4;
const HALF = TURN / 2;
const MASK = TURN - 1;
const PI = 3.141592653589793;
/** Metres per second in one knot. */
export const KTS = 0.514444;

// sin over a quarter turn, by Taylor series with + and × only (exact in IEEE
// 754, so every engine builds the same table). The x^19 error term is < 1e-15.
const SIN_Q = new Float64Array(QUARTER + 1);
for (let k = 1; k < QUARTER; k++) {
  const x = (k / QUARTER) * (PI / 2);
  const x2 = x * x;
  let s = 1;
  for (const d of [272, 210, 156, 110, 72, 42, 20, 6]) s = 1 - (x2 / d) * s;
  SIN_Q[k] = x * s;
}
SIN_Q[QUARTER] = 1;

/** @param {number} a heading units */
export function isin(a) {
  a &= MASK;
  const r = a & (QUARTER - 1);
  switch (a >> 14) {
    case 0: return SIN_Q[r];
    case 1: return SIN_Q[QUARTER - r];
    case 2: return -SIN_Q[r];
    default: return -SIN_Q[QUARTER - r];
  }
}
/** @param {number} a heading units */
export const icos = (a) => isin(a + QUARTER);
/** Degrees to heading units. @param {number} d */
export const deg = (d) => Math.round((d * TURN) / 360);
/** Heading units to degrees (presentation only). @param {number} a */
export const toDeg = (a) => ((a & MASK) * 360) / TURN;
/** Heading units to radians (presentation only). @param {number} a */
export const toRad = (a) => ((a & MASK) * 2 * PI) / TURN;
/** Signed difference b − a, in [−HALF, HALF). @param {number} a @param {number} b */
export const angleDiff = (a, b) => ((b - a + HALF) & MASK) - HALF;

/**
 * Heading of the vector (x, y), rounded down to a heading unit. Binary search
 * on the sine table, so it's as deterministic as the rest of the sim.
 * @param {number} x @param {number} y
 */
export function angleOf(x, y) {
  const ax = Math.abs(x), ay = Math.abs(y);
  const mn = Math.min(ax, ay), mx = Math.max(ax, ay);
  if (mx === 0) return 0;
  let lo = 0, hi = TURN / 8;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (SIN_Q[mid] * mx <= SIN_Q[QUARTER - mid] * mn) lo = mid; else hi = mid - 1;
  }
  let t = lo;
  if (ay > ax) t = QUARTER - t;
  if (x < 0) t = HALF - t;
  if (y < 0) t = TURN - t;
  return t & MASK;
}

// ---------------------------------------------------------------------------
// Parameters

/**
 * Ship types are data, so a campaign can add more. Coefficients follow
 * RULES.md, Sailing. `mass` divides every force: it sets how quickly a ship
 * gathers way and loses it, without changing her top speeds.
 */
export const SHIP_TYPES = {
  frigate: {
    length: 40, beam: 12, mass: 6,
    lift: 1.0, drag: 1.0, bowDrag: 0.05, keelDrag: 1.0, windage: 0.02,
    /** degrees per real second at full rudder and full steering speed */
    turnRate: 40,
    /** knots: forward speed at which the rudder is fully effective */
    steerSpeed: 3,
    /**
     * share of the full turn rate the rudder always has, even stopped or
     * going astern, when a real one would reverse: so a ship in irons turns
     * the way the wheel says, slowly
     */
    minSteer: 0.15,
    gunsPerSide: 4,
    /** metres of hull the guns are spread along */
    gunSpan: 30,
  },
};
/** @typedef {typeof SHIP_TYPES.frigate} ShipType */
/**
 * Free sailing's target: a frigate with her sails furled and nobody aboard to
 * steer. No drive, so she only drifts on her windage.
 * @type {ShipType}
 */
export const FURLED = { ...SHIP_TYPES.frigate, lift: 0, drag: 0 };

/** Wind presets: seconds between shifts (0 = never) and the biggest shift. */
export const WIND_PRESETS = {
  steady: { min: 0, max: 0, angle: 0, speed: 0 },
  shifty: { min: 20, max: 40, angle: 30, speed: 4 },
  gusty: { min: 10, max: 20, angle: 45, speed: 6 },
};

export const DEFAULTS = {
  seed: 1,
  tickRate: 30,
  /** game seconds per real second */
  timeScale: 4,
  /** metres per terrain tile */
  tile: 22,
  /**
   * sea size in tiles: 448 × 22 m is about 10 km, 250 ship lengths, and it
   * wraps round. The same on every screen. A multiple of 16 keeps the
   * renderer's island chunks whole, but any size works.
   */
  width: 448,
  height: 448,
  /** 'none' | 'some' | 'many' */
  islands: 'some',
  /** island blobs (each with its mirror image) per 1,000 tiles of sea, for 'some' and 'many' */
  islandsSome: 0.8,
  islandsMany: 1.6,
  /** chance out of 100 that an island has a reef of rocks off it */
  reefOdds: 60,
  /** lone rocks (each with its mirror image) in open sea per 1,000 tiles, with islands on */
  rocksOpen: 0.15,
  /** knots of closing speed a ship can strike a rock at without losing crew */
  rockSafe: 4,
  /** crew lost per knot of closing speed above rockSafe, for a ship of 24 crew (scaled to her crew, rounded) */
  rockCrewPerKt: 0.5,
  /** share of her way along the rock a ship keeps after striking one (her way toward it is lost) */
  rockKeep: 0.6,
  /** a key of WIND_PRESETS */
  wind: 'shifty',
  /** knots */
  windMin: 8,
  windMax: 20,
  /** real seconds over which a shift eases in */
  shiftEase: 5,
  shadow: true,
  /** metres downwind of a ship that its shadow reaches */
  shadowRange: 160,
  /** full width of the shadow cone, degrees */
  shadowCone: 30,
  shadowFactor: 0.5,
  /** hull drags are multiplied by this in shallows */
  shallowsDrag: 3,
  crewPerGun: 3,
  /** metres per real second, relative to the firing ship */
  muzzleSpeed: 150,
  /** metres a ball flies before it splashes, at full charge */
  gunRange: 300,
  /**
   * metres a level shot flies (a tap). Raising the guns carries it on out
   * to gunRange. gunRange here gives the game without charged shots: every
   * shot flies flat to full range.
   */
  tapRange: 150,
  /**
   * real seconds a fire button can be held and still fire level: a person's
   * tap takes about a tenth of a second, so a tap never raises the guns.
   */
  levelHold: 0.25,
  /** real seconds of holding, after levelHold, for a full charge */
  chargeTime: 1.25,
  /**
   * metres at the end of a full-range shot where it is low enough to hit a
   * hull (and the same just after the gun). It sets how high a ball flies:
   * see peakFor.
   */
  landWindow: 40,
  /** degrees of random error either way, per ball */
  spread: 3,
  /** real seconds per side */
  reload: 5,
  /** degrees each gun can swing forward or aft of square */
  traverse: 20,
  /** real seconds between guns in a ripple: a broadside rolls out over 3 × this */
  ripple: 0.4,
  /** real seconds the sea stays quiet (no ball in the air, no gun firing) before a finished fight is over */
  endDelay: 3,
  /**
   * real seconds without a ball hitting either ship (from the start, or the
   * last hit) before the game is a draw: a ship that runs can't be caught,
   * so running ends in a draw rather than going on for ever. 0 = never.
   */
  drawAfter: 120,
  /** free sailing: red is a drifting target (FURLED) rather than a ship under sail */
  target: false,
  /** metres between the two ships at the start */
  startGap: 700,
  /** metres each ship starts to one side of the centre line, so they pass rather than collide */
  startOffset: 60,
  /** metres per game second of way on at the start */
  startSpeed: 3,
  /** metres per game second a ship is pushed off land or another ship */
  bounce: 1,
};
/** @typedef {typeof DEFAULTS} Params */

export const DEEP = 0, SHALLOW = 1, LAND = 2;
/** metres: rocks are 5 to 9 m in radius, so one fits in a tile with water round it */
const ROCK_MIN = 5, ROCK_MAX = 9;
export const BLUE = 0, RED = 1;
/** game.winner when every ship has struck */
export const DRAW = 2;
export const PORT = 0, STARBOARD = 1;

/**
 * @typedef {{
 *   side: number, firing: number, fireAt: number, reloadLeft: number,
 *   aiming: boolean, charge: number, range: number,
 * }} Battery
 *   side: −1 port, +1 starboard. firing: guns still to fire in this ripple.
 *   aiming: the fire button is held. charge: ticks it has been held since
 *   the side was loaded (the guns rise once it's past levelTicks). range: metres this ripple's
 *   balls fly.
 * @typedef {{
 *   id: number, side: number, type: ShipType,
 *   x: number, y: number, vx: number, vy: number, heading: number,
 *   rudder: number, crew: number, maxCrew: number, struck: boolean,
 *   batteries: Battery[], shadowed: boolean, terrain: number,
 * }} Ship
 *   rudder: −100 (hard to port) … +100 (hard to starboard)
 * @typedef {{ x: number, y: number, vx: number, vy: number, life: number, flight: number, peak: number, owner: number }} Ball
 *   life: ticks left before it splashes, of `flight`. peak: the top of its
 *   arc in hull heights (see peakFor).
 * @typedef {{ x: number, y: number, r: number }} Rock
 * @typedef {{
 *   dir: number, speed: number, fromDir: number, fromSpeed: number,
 *   toDir: number, toSpeed: number, ease: number, next: number,
 * }} Wind
 *   dir: where it blows FROM, heading units. speed: knots.
 * @typedef {{
 *   params: Params, rng: import('./rng.js').Rng, tick: number,
 *   W: number, H: number, seaW: number, seaH: number,
 *   corners: Uint8Array, cornersHash: number, wind: Wind,
 *   rocks: Rock[], rockGrid: Int32Array,
 *   ships: Ship[], balls: Ball[], winner: number,
 *   ending: number, quiet: number, lastHit: number, timedOut: boolean,
 *   stats: { fired: number[], hits: number[], rockCrew: number[] },
 * }} Game
 *   corners: W × H, row by row; corner (W, j) is corner (0, j), as the sea wraps.
 *   cornersHash: the terrain's share of stateHash, worked out once (terrain never changes).
 *   rockGrid: W × H tiles, row by row: 1 + the index of the rock in that tile, or 0.
 *   lastHit: the tick a ball last hit a ship (0 until one does). timedOut: the game ended
 *   because none had for drawAfter seconds, so it's a draw.
 * @typedef {{
 *   fired: {ship: number, x: number, y: number, dx: number, dy: number}[],
 *   hits: {ship: number, by: number, x: number, y: number}[],
 *   splashes: {x: number, y: number, land: boolean, wreck?: boolean}[],
 *   struck: number[], bumps: {ship: number, x: number, y: number}[],
 *   rocks: {ship: number, x: number, y: number, kts: number, crew: number}[],
 *   shift: boolean, timedOut: boolean,
 * }} Events
 * @typedef {{ type: 'rudder', value: number } | { type: 'aim', battery: number } | { type: 'fire', battery: number }} Input
 *   aim: a fire button pressed (the guns start to rise). fire: let go, and the
 *   side fires at the range it has reached; a fire with no aim is a tap.
 */

// ---------------------------------------------------------------------------
// Setup

/**
 * @param {Partial<Params>} [overrides]
 * @returns {Game}
 */
export function createGame(overrides = {}) {
  /** @type {Params} */
  const params = { ...DEFAULTS, ...overrides };
  const rng = createRng(params.seed);
  const W = params.width, H = params.height;
  const seaW = W * params.tile, seaH = H * params.tile;
  /** @type {Game} */
  const game = {
    params, rng, tick: 0, W, H, seaW, seaH,
    corners: new Uint8Array(W * H), cornersHash: 0, rocks: [], rockGrid: new Int32Array(W * H),
    wind: { dir: 0, speed: 0, fromDir: 0, fromSpeed: 0, toDir: 0, toSpeed: 0, ease: 0, next: 0 },
    ships: [], balls: [], winner: -1, ending: -1, quiet: 0, lastHit: 0, timedOut: false,
    stats: { fired: [0, 0], hits: [0, 0], rockCrew: [0, 0] },
  };

  // Blue at the bottom (portrait) or left (landscape), red point-symmetric.
  const portrait = seaH >= seaW;
  const cx = seaW / 2, cy = seaH / 2;
  const half = params.startGap / 2, off = params.startOffset;
  const blue = portrait
    ? { x: cx + off, y: cy + half, heading: deg(270) }
    : { x: cx - half, y: cy + off, heading: 0 };
  const starts = [blue, { x: seaW - blue.x, y: seaH - blue.y, heading: (blue.heading + HALF) & MASK }];
  for (let i = 0; i < 2; i++) game.ships.push(makeShip(game, i, i, i === RED && params.target ? FURLED : SHIP_TYPES.frigate, starts[i]));

  const isles = generateIslands(game, starts);
  placeRocks(game, starts, isles);
  game.cornersHash = hashTerrain(game);

  // The wind starts across the line between the ships: neither has the weather gauge.
  const across = portrait ? 0 : QUARTER;
  const dir = (across + (rng.int(2) ? HALF : 0)) & MASK;
  const speed = params.windMin + rng.int(params.windMax - params.windMin + 1);
  Object.assign(game.wind, { dir, speed, fromDir: dir, fromSpeed: speed, toDir: dir, toSpeed: speed });
  game.wind.ease = easeTicks(game);
  game.wind.next = nextShiftTick(game);
  return game;
}

/**
 * @param {Game} game @param {number} id @param {number} side @param {ShipType} type
 * @param {{x: number, y: number, heading: number}} at
 * @returns {Ship}
 */
function makeShip(game, id, side, type, at) {
  const crew = game.params.crewPerGun * type.gunsPerSide * 2;
  const v = type === FURLED ? 0 : game.params.startSpeed;
  return {
    id, side, type, x: at.x, y: at.y,
    vx: icos(at.heading) * v, vy: isin(at.heading) * v, heading: at.heading,
    rudder: 0, crew, maxCrew: crew, struck: false,
    batteries: [-1, 1].map((s) => ({ side: s, firing: 0, fireAt: 0, reloadLeft: 0, aiming: false, charge: 0, range: game.params.gunRange })),
    shadowed: false, terrain: DEEP,
  };
}

/** @param {Game} game */
function easeTicks(game) {
  return Math.max(1, Math.round(game.params.shiftEase * game.params.tickRate));
}
/** @param {Game} game */
function nextShiftTick(game) {
  const p = WIND_PRESETS[/** @type {keyof typeof WIND_PRESETS} */ (game.params.wind)] ?? WIND_PRESETS.shifty;
  if (!p.min) return Infinity;
  return game.tick + (p.min + game.rng.int(p.max - p.min + 1)) * game.params.tickRate;
}

// ---------------------------------------------------------------------------
// The map: terrain at tile corners (see RULES.md, The sea)

/**
 * The shortest way round from one coordinate to another on a sea `size`
 * across: d folded into [−size/2, size/2]. Only − × ÷ and Math.round, so
 * it's exact enough to be deterministic. @param {number} d @param {number} size
 */
export const wrapDelta = (d, size) => d - Math.round(d / size) * size;

/** A coordinate folded back into [0, size). @param {number} v @param {number} size */
const fold = (v, size) => v - Math.round(v / size - 0.5) * size;

/** A whole number folded into [0, n). @param {number} i @param {number} n */
const wrapIndex = (i, n) => ((i % n) + n) % n;

/** Corner (i, j), any whole numbers, as an index into game.corners. @param {Game} game @param {number} i @param {number} j */
const cornerAt = (game, i, j) => wrapIndex(j, game.H) * game.W + wrapIndex(i, game.W);

/** Corner index → index of its 180° mirror image about the centre. @param {Game} game @param {number} k */
const mirrorOf = (game, k) => {
  const i = k % game.W, j = (k - i) / game.W;
  return cornerAt(game, game.W - i, game.H - j);
};

/**
 * Terrain at a point: that of the nearest tile corner. Any point will do:
 * the sea wraps round.
 * @param {Game} game @param {number} x @param {number} y
 */
export function terrainAt(game, x, y) {
  return game.corners[cornerAt(game, Math.round(x / game.params.tile), Math.round(y / game.params.tile))];
}

/**
 * Islands: blobs of land corners, mirrored through the centre, kept clear of
 * the starts. Then diagonal-only tiles are smoothed away and a ring of
 * shallows is laid one tile wide around all land.
 * @param {Game} game @param {{x: number, y: number}[]} starts
 */
function generateIslands(game, starts) {
  const { rng, params, W, H, corners } = game;
  const density = params.islands === 'many' ? params.islandsMany : params.islands === 'some' ? params.islandsSome : 0;
  const blobs = Math.round((density * W * H) / 1000);
  const keepOut = 160; // metres of clear water around each start, beyond the island's radius
  let placed = 0;
  /** @type {{i: number, j: number, r: number}[]} */
  const isles = [];
  for (let tries = 0; placed < blobs && tries < 50 * blobs; tries++) {
    const ci = rng.int(W), cj = rng.int(H);
    const r = (3 + rng.int(6)) / 2; // 1.5 to 4 tiles
    const reach = (r + 1) * params.tile + keepOut;
    let clear = true;
    for (const s of starts) {
      const dx = wrapDelta(ci * params.tile - s.x, game.seaW), dy = wrapDelta(cj * params.tile - s.y, game.seaH);
      if (dx * dx + dy * dy < reach * reach) clear = false;
    }
    // Keep the middle open too, so the ships always meet somewhere.
    const mx = ci - W / 2, my = cj - H / 2;
    if (mx * mx + my * my < (r + 3) * (r + 3)) clear = false;
    if (!clear) continue;
    placed++;
    isles.push({ i: ci, j: cj, r });
    const R = Math.ceil(r + 1);
    for (let j = cj - R; j <= cj + R; j++) {
      for (let i = ci - R; i <= ci + R; i++) {
        const d2 = (i - ci) * (i - ci) + (j - cj) * (j - cj);
        const rr = r + (rng.int(3) - 1) * 0.5;
        if (d2 <= rr * rr) {
          const k = cornerAt(game, i, j);
          corners[k] = LAND;
          corners[mirrorOf(game, k)] = LAND;
        }
      }
    }
  }
  smoothDiagonals(game, LAND);
  // Shallows: every corner within one step of land.
  const land = corners.slice();
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      if (land[k] === LAND) continue;
      let near = false;
      for (let dj = -1; dj <= 1 && !near; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (land[cornerAt(game, i + di, j + dj)] === LAND) { near = true; break; }
        }
      }
      if (near) corners[k] = SHALLOW;
    }
  }
  smoothDiagonals(game, SHALLOW);
  return isles;
}

/**
 * Rocks: reefs of one to three off some islands, a few tiles beyond the
 * shallows, and a few lone ones in open sea. Each has its mirror image.
 * They come from their own random stream, so adding them didn't change the
 * wind of any seed. A rock sits in deep water with deep water all round
 * its tile, at most one to a tile and none in the tiles next to it.
 * @param {Game} game @param {{x: number, y: number}[]} starts
 * @param {{i: number, j: number, r: number}[]} isles
 */
function placeRocks(game, starts, isles) {
  const { params, W, H, corners, rockGrid } = game;
  if (params.islands !== 'some' && params.islands !== 'many') return;
  const rng = createRng((params.seed ^ 0x52c0c4) >>> 0);
  const T = params.tile;
  /** Try to put a rock (and its mirror) in tile (ti, tj). @param {number} ti @param {number} tj */
  const tryAt = (ti, tj) => {
    ti = wrapIndex(ti, W); tj = wrapIndex(tj, H);
    const mi = W - 1 - ti, mj = H - 1 - tj;
    if (Math.abs(wrapDelta(mi - ti, W)) <= 2 && Math.abs(wrapDelta(mj - tj, H)) <= 2) return false;
    for (const [i, j] of [[ti, tj], [mi, mj]]) {
      for (let dj = -1; dj <= 2; dj++) for (let di = -1; di <= 2; di++) {
        if (corners[cornerAt(game, i + di, j + dj)] !== DEEP) return false;
      }
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (rockGrid[wrapIndex(j + dj, H) * W + wrapIndex(i + di, W)]) return false;
      }
      for (const s of starts) {
        const dx = wrapDelta((i + 0.5) * T - s.x, game.seaW), dy = wrapDelta((j + 0.5) * T - s.y, game.seaH);
        if (dx * dx + dy * dy < 200 * 200) return false;
      }
    }
    const r = ROCK_MIN + rng.int(ROCK_MAX - ROCK_MIN + 1);
    const room = T - 2 * r;
    const x = ti * T + r + (rng.int(5) * room) / 4, y = tj * T + r + (rng.int(5) * room) / 4;
    game.rocks.push({ x, y, r }, { x: game.seaW - x, y: game.seaH - y, r });
    rockGrid[tj * W + ti] = game.rocks.length - 1;
    rockGrid[mj * W + mi] = game.rocks.length;
    return true;
  };
  for (const isle of isles) {
    if (rng.int(100) >= params.reefOdds) continue;
    // A reef off one side: rocks a step apart along a line out from the island.
    const a = rng.int(TURN), c = icos(a), s = isin(a);
    const n = 1 + rng.int(3);
    let d = isle.r + 3 + rng.int(3);
    for (let k = 0; k < n; k++, d += 1.5 + rng.int(2)) {
      const side = rng.int(3) - 1;
      tryAt(Math.round(isle.i + c * d - s * side - 0.5), Math.round(isle.j + s * d + c * side - 0.5));
    }
  }
  const lone = Math.round((params.rocksOpen * W * H) / 1000);
  for (let placed = 0, tries = 0; placed < lone && tries < 50 * lone; tries++) {
    if (tryAt(rng.int(W), rng.int(H))) placed++;
  }
}

/**
 * The rock within `margin` metres of a point, if any.
 * @param {Game} game @param {number} x @param {number} y @param {number} [margin]
 * @returns {Rock | null}
 */
export function rockNear(game, x, y, margin = 0) {
  const T = game.params.tile;
  const ti = Math.round(x / T - 0.5), tj = Math.round(y / T - 0.5);
  const reach = Math.ceil(margin / T) + 1;
  for (let dj = -reach; dj <= reach; dj++) {
    for (let di = -reach; di <= reach; di++) {
      const k = game.rockGrid[wrapIndex(tj + dj, game.H) * game.W + wrapIndex(ti + di, game.W)];
      if (!k) continue;
      const rock = game.rocks[k - 1];
      const dx = wrapDelta(rock.x - x, game.seaW), dy = wrapDelta(rock.y - y, game.seaH);
      const m = rock.r + margin;
      if (dx * dx + dy * dy < m * m) return rock;
    }
  }
  return null;
}

/**
 * The tile set has no piece for two opposite corners at a level with the
 * other two below it, so raise one more corner (and its mirror) until no
 * tile looks like that. Every change keeps the map point-symmetric.
 * @param {Game} game @param {number} level
 */
function smoothDiagonals(game, level) {
  const { W, H, corners } = game;
  const up = (/** @type {number} */ k) => corners[k] >= level;
  const raise = (/** @type {number} */ k) => {
    corners[k] = level;
    corners[mirrorOf(game, k)] = level;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const tl = cornerAt(game, i, j), tr = cornerAt(game, i + 1, j);
        const bl = cornerAt(game, i, j + 1), br = cornerAt(game, i + 1, j + 1);
        if (up(tl) && up(br) && !up(tr) && !up(bl)) { raise(tr); changed = true; }
        else if (up(tr) && up(bl) && !up(tl) && !up(br)) { raise(tl); changed = true; }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Inputs

/**
 * Apply a player's (or the CPU's) input to their ship.
 * @param {Game} game @param {number} shipId @param {Input} input
 */
export function applyInput(game, shipId, input) {
  const ship = game.ships[shipId];
  if (!ship || ship.struck || game.winner >= 0) return;
  if (input.type !== 'rudder' && game.ending >= 0) return; // the fight is decided: no new shots
  if (input.type === 'rudder') {
    const v = Math.round(input.value);
    ship.rudder = Math.max(-100, Math.min(100, v || 0));
    return;
  }
  const b = ship.batteries[input.battery];
  if (!b) return;
  if (input.type === 'aim') {
    // Pressed while loading: remembered, and the guns rise once she's loaded.
    if (!b.aiming) { b.aiming = true; b.charge = 0; }
  } else if (input.type === 'fire') {
    const charge = b.aiming ? b.charge : 0;
    b.aiming = false;
    b.charge = 0;
    if (b.reloadLeft > 0 || b.firing > 0) return; // let go before she's loaded: no shot
    b.firing = ship.type.gunsPerSide;
    b.fireAt = game.tick;
    b.range = rangeFor(game.params, charge);
    b.reloadLeft = Math.round(game.params.reload * game.params.tickRate);
  }
}

/** Ticks a loaded side can be held and still fire level. @param {Params} p */
export const levelTicks = (p) => Math.max(0, Math.round(p.levelHold * p.tickRate));

/** Ticks of raising the guns, after levelTicks, for a full charge. @param {Params} p */
export const chargeTicks = (p) => Math.max(1, Math.round(p.chargeTime * p.tickRate));

/** Ticks of holding a loaded side for a full charge, level window included. @param {Params} p */
export const fullHold = (p) => levelTicks(p) + chargeTicks(p);

/**
 * Metres a ripple flies after `charge` ticks of holding a loaded side:
 * tapRange through the level window, then rising evenly to gunRange at a
 * full charge.
 * @param {Params} p @param {number} charge
 */
export function rangeFor(p, charge) {
  const k = Math.min(1, Math.max(0, charge - levelTicks(p)) / chargeTicks(p));
  return p.tapRange + (p.gunRange - p.tapRange) * k;
}

/**
 * The top of a ball's arc, in hull heights, for a shot of `range` metres.
 * There's no physics: a ball's height is peak × 4f(1−f), where f is the
 * share of its flight it has flown, and it can hit a hull only while that's
 * at most 1. At tapRange the peak is 1, so a tap can hit all along its
 * path. At gunRange it's high enough that only the last landWindow metres
 * (and the first) are low enough. In between it rises evenly with range.
 * @param {Params} p @param {number} range
 */
export function peakFor(p, range) {
  if (p.gunRange <= p.tapRange) return 1;
  const f0 = 1 - Math.min(p.landWindow, p.gunRange / 2) / p.gunRange;
  const top = 1 / (4 * f0 * (1 - f0));
  const k = Math.max(0, Math.min(1, (range - p.tapRange) / (p.gunRange - p.tapRange)));
  return 1 + (top - 1) * k;
}

/**
 * A ball's height in hull heights when it has flown share f of its flight.
 * @param {number} peak @param {number} f
 */
export const ballHeight = (peak, f) => peak * 4 * f * (1 - f);

/** Ticks a ball of `range` metres flies. @param {Params} p @param {number} range */
export const flightTicks = (p, range) => Math.max(1, Math.round((range / p.muzzleSpeed) * p.tickRate));

// ---------------------------------------------------------------------------
// Queries shared with the renderer and the CPU

/**
 * The true wind as a velocity (where it blows TO), metres per game second.
 * One wind for the whole sea in the duel; a function of position so a storm
 * could be a patch of different wind later.
 * @param {Game} game @param {number} [_x] @param {number} [_y]
 */
export function windAt(game, _x, _y) {
  const w = game.wind;
  const s = w.speed * KTS;
  return { x: -icos(w.dir) * s, y: -isin(w.dir) * s };
}

/** Unit vector out of a battery's side. @param {Ship} ship @param {number} battery */
export function batteryDir(ship, battery) {
  const sgn = battery === STARBOARD ? 1 : -1;
  return { x: -isin(ship.heading) * sgn, y: icos(ship.heading) * sgn };
}

/**
 * Where gun `g` of a battery sits, and the unit direction it would fire in
 * now (before spread): at the nearest enemy's centre, clamped to its arc.
 * @param {Game} game @param {Ship} ship @param {number} battery @param {number} g
 */
export function aimGun(game, ship, battery, g) {
  const t = ship.type;
  const c = icos(ship.heading), s = isin(ship.heading);
  const sgn = battery === STARBOARD ? 1 : -1;
  const along = t.gunsPerSide > 1 ? t.gunSpan / 2 - (g * t.gunSpan) / (t.gunsPerSide - 1) : 0;
  const rx = -s * sgn, ry = c * sgn; // out of this side
  const x = ship.x + c * along + rx * (t.beam / 2);
  const y = ship.y + s * along + ry * (t.beam / 2);
  let dx = rx, dy = ry;
  const target = nearestEnemy(game, ship, x, y);
  if (target) {
    const tx = wrapDelta(target.x - x, game.seaW), ty = wrapDelta(target.y - y, game.seaH);
    const d = Math.sqrt(tx * tx + ty * ty);
    if (d > 0) {
      const ux = tx / d, uy = ty / d;
      const fwd = ux * c + uy * s; // how far forward of square, as a sine
      const out = ux * rx + uy * ry;
      const tr = deg(game.params.traverse);
      const sinT = isin(tr), cosT = icos(tr);
      if (out > 0 && Math.abs(fwd) <= sinT) {
        dx = ux; dy = uy;
      } else {
        const f = fwd >= 0 ? sinT : -sinT;
        dx = rx * cosT + c * f;
        dy = ry * cosT + s * f;
      }
    }
  }
  return { x, y, dx, dy };
}

/** @param {Game} game @param {Ship} ship @param {number} x @param {number} y */
function nearestEnemy(game, ship, x, y) {
  /** @type {Ship|null} */
  let best = null;
  let bd = Infinity;
  for (const o of game.ships) {
    if (o.side === ship.side || o.struck) continue;
    const dx = wrapDelta(o.x - x, game.seaW), dy = wrapDelta(o.y - y, game.seaH), d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = o; }
  }
  return best;
}

/**
 * Squared distance from a point to a ship's centre line (the capsule's
 * spine). The hull is a capsule `length` long and `beam` wide.
 * @param {Ship} ship @param {number} x @param {number} y
 */
export function hullDistance2(ship, x, y) {
  const half = (ship.type.length - ship.type.beam) / 2;
  const c = icos(ship.heading), s = isin(ship.heading);
  const px = x - ship.x, py = y - ship.y;
  const t = Math.max(-half, Math.min(half, px * c + py * s));
  const ex = px - c * t, ey = py - s * t;
  return ex * ex + ey * ey;
}

/** @param {Ship} ship @param {number} x @param {number} y */
export function hullContains(ship, x, y) {
  const r = ship.type.beam / 2;
  return hullDistance2(ship, x, y) <= r * r;
}

/** Forward speed in m per game second. @param {Ship} ship */
export const forwardSpeed = (ship) => ship.vx * icos(ship.heading) + ship.vy * isin(ship.heading);

// ---------------------------------------------------------------------------
// The tick

/**
 * Advance one tick.
 * @param {Game} game
 * @returns {Events}
 */
export function step(game) {
  /** @type {Events} */
  const ev = { fired: [], hits: [], splashes: [], struck: [], bumps: [], rocks: [], shift: false, timedOut: false };
  if (game.winner >= 0) return ev;
  updateWind(game, ev);
  const prev = game.ships.map((s) => ({ x: s.x, y: s.y, heading: s.heading }));
  for (const ship of game.ships) sail(game, ship);
  for (let i = 0; i < game.ships.length; i++) landCollision(game, game.ships[i], prev[i], ev);
  for (let i = 0; i < game.ships.length; i++) rockCollision(game, game.ships[i], prev[i], ev);
  shipCollisions(game, prev, ev);
  for (const ship of game.ships) { ship.x = fold(ship.x, game.seaW); ship.y = fold(ship.y, game.seaH); }
  for (const ship of game.ships) fireBatteries(game, ship, ev);
  moveBalls(game, ev);

  if (ev.hits.length || ev.rocks.length) {
    for (const ship of game.ships) {
      if (!ship.struck && ship.crew <= 0) {
        ship.struck = true;
        ship.rudder = 0;
        for (const b of ship.batteries) { b.firing = 0; b.aiming = false; b.charge = 0; }
        ev.struck.push(ship.id);
      }
    }
  }
  if (ev.struck.length && game.ending < 0 && liveSides(game).size <= 1) game.ending = game.tick;
  if (ev.hits.length) game.lastHit = game.tick;
  // No hits for drawAfter seconds: a draw. Not while a ball is in the air or
  // a ripple is firing, since one of those could still land and reset it.
  const p = game.params;
  if (game.ending < 0 && p.drawAfter > 0 && game.tick - game.lastHit >= Math.round(p.drawAfter * p.tickRate)
    && !game.balls.length && game.ships.every((s) => s.batteries.every((b) => b.firing <= 0))) {
    game.ending = game.tick;
    game.timedOut = true;
    ev.timedOut = true;
  }
  if (game.ending >= 0) {
    // The fight is decided, but the sea plays on: balls already in the air can
    // still land (and strike the other side too, which makes a draw), and the
    // game is over only once nothing has been fired or in flight for endDelay.
    const quiet = !game.balls.length && game.ships.every((s) => s.batteries.every((b) => b.firing <= 0));
    game.quiet = quiet ? game.quiet + 1 : 0;
    if (game.quiet >= Math.round(game.params.endDelay * game.params.tickRate)) {
      const alive = liveSides(game);
      game.winner = game.timedOut || alive.size === 0 ? DRAW : [...alive][0];
    }
  }
  game.tick++;
  return ev;
}

/**
 * Real seconds left before the game is a draw for want of a hit, or Infinity
 * when there's no limit or the game is already ending.
 * @param {Game} game
 */
export function drawIn(game) {
  const p = game.params;
  if (!p.drawAfter || game.ending >= 0) return Infinity;
  return Math.max(0, p.drawAfter - (game.tick - game.lastHit) / p.tickRate);
}

/**
 * Online rematch: the same sea plays on (map, wind, tick and RNG carry over).
 * Every ship that struck stays where she is as a hulk, and her side gets a
 * fresh ship. The winner keeps her ship as she is, damage and all. With one
 * new ship, she comes in startGap from the other, across the wind so neither
 * has the weather gauge, heading to pass startOffset × 2 beside her. With two
 * (both struck), they start as a new game's do, about the point between the
 * hulks. A timeout draw, where nobody struck, brings red back to startGap
 * from blue in the same way, keeping her crew. Call only once game.winner is
 * set; it does nothing before. Free sailing uses it too, for a new target, or
 * a fresh ship for you.
 * @param {Game} game
 */
export function nextRound(game) {
  if (game.winner < 0) return;
  const p = game.params;
  const blue = game.ships[BLUE], red = game.ships[RED];
  const both = blue.struck && red.struck;
  for (const s of [blue, red]) {
    if (!s.struck) continue;
    const hulk = { ...s, id: game.ships.length, rudder: 0, batteries: s.batteries.map((b) => ({ ...b, firing: 0, aiming: false, charge: 0 })) };
    game.ships.push(hulk);
  }
  const axis = (game.wind.dir + QUARTER) & MASK; // across the wind
  if (both) {
    const mx = fold(blue.x + wrapDelta(red.x - blue.x, game.seaW) / 2, game.seaW);
    const my = fold(blue.y + wrapDelta(red.y - blue.y, game.seaH) / 2, game.seaH);
    const at = respawnSpot(game, { x: mx, y: my }, axis, p.startGap / 2, p.startOffset, true);
    game.ships[BLUE] = makeShip(game, BLUE, BLUE, blue.type, at.blue);
    game.ships[RED] = makeShip(game, RED, RED, red.type, at.red);
  } else {
    // The loser (red in a timeout draw) comes in beside the other ship.
    const lost = red.struck || !blue.struck ? RED : BLUE;
    const stays = game.ships[1 - lost];
    const at = respawnSpot(game, stays, axis, p.startGap, p.startOffset * 2, false, lost);
    const spot = lost === BLUE ? at.blue : at.red;
    if (game.ships[lost].struck) game.ships[lost] = makeShip(game, lost, lost, game.ships[lost].type, spot);
    else {
      const s = game.ships[lost];
      Object.assign(s, { x: spot.x, y: spot.y, heading: spot.heading, rudder: 0,
        vx: icos(spot.heading) * p.startSpeed, vy: isin(spot.heading) * p.startSpeed });
    }
  }
  game.winner = -1;
  game.ending = -1;
  game.quiet = 0;
  game.lastHit = game.tick;
  game.timedOut = false;
  game.balls = [];
  game.stats = { fired: [0, 0], hits: [0, 0], rockCrew: [0, 0] };
}

/**
 * Where nextRound puts new ships. Pair mode (both new): blue and red either
 * side of `c`, `dist` from it along a line across the wind, each `off` to her
 * own side, pointing past each other, blue on the south side. Single mode:
 * the new ship (`lost`) `dist` from the ship at `c` along that line, `off` to
 * one side, pointing back past her; blue prefers the south side, red the
 * north. If that spot is near land, a rock or a ship, it tries the other side, then
 * turns the line 15° at a time, then tries further out; failing everything
 * (a sea of islands), the first spot.
 * @param {Game} game @param {{x: number, y: number}} c @param {number} axis
 * @param {number} dist @param {number} off @param {boolean} pair @param {number} [lost]
 * @returns {{ blue: {x: number, y: number, heading: number}, red: {x: number, y: number, heading: number} }}
 */
function respawnSpot(game, c, axis, dist, off, pair, lost = RED) {
  // Point the line's + end south (screen down for blue), so blue is usually at the bottom.
  const base = isin(axis) >= 0 ? axis : (axis + HALF) & MASK;
  const others = game.ships.filter((s) => pair || s.id !== lost);
  /** @param {number} a @param {number} d @param {number} sign */
  const at = (a, d, sign) => {
    const ux = icos(a), uy = isin(a), wx = -uy, wy = ux; // u along the line, w across it
    const put = (/** @type {number} */ k) => ({
      x: fold(c.x + k * (ux * d + wx * off), game.seaW), y: fold(c.y + k * (uy * d + wy * off), game.seaH),
      heading: k > 0 ? (a + HALF) & MASK : a,
    });
    const near = put(sign), far = put(-sign);
    // sign +1: blue at the + (south) end.
    return pair ? { blue: near, red: far } : lost === BLUE ? { blue: near, red: near } : { blue: far, red: far };
  };
  /** @param {{x: number, y: number}} q */
  const clear = (q) => {
    for (const s of others) {
      const dx = wrapDelta(s.x - q.x, game.seaW), dy = wrapDelta(s.y - q.y, game.seaH);
      if (dx * dx + dy * dy < 200 * 200) return false;
    }
    if (rockNear(game, q.x, q.y, 200)) return false; // as the starts are kept clear of rocks
    for (let r = 0; r <= 160; r += 40) {
      for (let k = 0; k < 16; k++) {
        const a = (k * TURN) / 16;
        if (terrainAt(game, q.x + icos(a) * r, q.y + isin(a) * r) === LAND) return false;
      }
    }
    return true;
  };
  let first = null;
  for (const d of [dist, dist * 1.3, dist * 1.7]) {
    for (let step = 0; step <= 12; step++) {
      for (const turn of step ? [step, -step] : [0]) {
        const a = (base + turn * deg(15)) & MASK;
        for (const sign of [1, -1]) {
          const spot = at(a, d, sign);
          first ??= spot;
          const ok = pair ? clear(spot.blue) && clear(spot.red) : clear(lost === BLUE ? spot.blue : spot.red);
          if (ok) return spot;
        }
      }
    }
  }
  return /** @type {NonNullable<typeof first>} */ (first);
}

/** Sides that still have a ship afloat (not struck). @param {Game} game */
function liveSides(game) {
  return new Set(game.ships.filter((s) => !s.struck).map((s) => s.side));
}

/** @param {Game} game @param {Events} ev */
function updateWind(game, ev) {
  const w = game.wind;
  const p = WIND_PRESETS[/** @type {keyof typeof WIND_PRESETS} */ (game.params.wind)] ?? WIND_PRESETS.shifty;
  if (game.tick >= w.next) {
    const a = deg(p.angle);
    w.fromDir = w.dir;
    w.fromSpeed = w.speed;
    w.toDir = (w.dir + game.rng.int(2 * a + 1) - a) & MASK;
    const ds = game.rng.int(2 * p.speed + 1) - p.speed;
    w.toSpeed = Math.max(game.params.windMin, Math.min(game.params.windMax, w.speed + ds));
    w.ease = 0;
    w.next = nextShiftTick(game);
    ev.shift = true;
  }
  const n = easeTicks(game);
  if (w.ease < n) {
    w.ease++;
    const k = w.ease / n;
    w.dir = (w.fromDir + Math.round(angleDiff(w.fromDir, w.toDir) * k)) & MASK;
    w.speed = w.fromSpeed + (w.toSpeed - w.fromSpeed) * k;
  }
}

/**
 * Is this ship in another ship's wind shadow?
 * @param {Game} game @param {Ship} ship @param {{x: number, y: number}} wind
 */
function inShadow(game, ship, wind) {
  const p = game.params;
  if (!p.shadow) return false;
  const ws = Math.sqrt(wind.x * wind.x + wind.y * wind.y);
  if (ws === 0) return false;
  const ux = wind.x / ws, uy = wind.y / ws;
  const halfCone = deg(p.shadowCone / 2);
  const tanHalf = isin(halfCone) / icos(halfCone);
  for (const o of game.ships) {
    if (o === ship) continue;
    const dx = wrapDelta(ship.x - o.x, game.seaW), dy = wrapDelta(ship.y - o.y, game.seaH);
    const along = dx * ux + dy * uy;
    if (along <= 0 || along > p.shadowRange) continue;
    if (Math.abs(dx * uy - dy * ux) <= along * tanHalf) return true;
  }
  return false;
}

/**
 * The sailing model, RULES.md steps 1–7. Hull drag is applied in closed form
 * (v / (1 + k|v|dt), the exact solution of dv/dt = −k v|v|), which can't
 * overshoot however big the keel drag or the tick.
 * @param {Game} game @param {Ship} ship
 */
function sail(game, ship) {
  const p = game.params, t = ship.type;
  const dt = p.timeScale / p.tickRate;
  let wind = windAt(game, ship.x, ship.y);
  ship.shadowed = inShadow(game, ship, wind);
  if (ship.shadowed) wind = { x: wind.x * p.shadowFactor, y: wind.y * p.shadowFactor };
  const ax = wind.x - ship.vx, ay = wind.y - ship.vy; // apparent wind (blowing to)
  const aw = Math.sqrt(ax * ax + ay * ay);
  const c = icos(ship.heading), s = isin(ship.heading);
  let drive = 0;
  if (aw > 0 && !ship.struck) {
    const cosA = -(ax * c + ay * s) / aw; // 1 head to wind, −1 dead downwind
    const sinA = Math.abs(s * ax - c * ay) / aw;
    drive = Math.max(0, t.lift * sinA - t.drag * cosA) * aw;
  }
  const fx = c * drive + t.windage * ax;
  const fy = s * drive + t.windage * ay;
  let vx = ship.vx + (fx / t.mass) * dt;
  let vy = ship.vy + (fy / t.mass) * dt;

  ship.terrain = terrainAt(game, ship.x, ship.y);
  const mul = ship.terrain === SHALLOW ? p.shallowsDrag : 1;
  let vf = vx * c + vy * s;
  let vs = -vx * s + vy * c;
  vf = vf / (1 + (t.bowDrag * mul * Math.abs(vf) * dt) / t.mass);
  vs = vs / (1 + (t.keelDrag * mul * Math.abs(vs) * dt) / t.mass);
  ship.vx = vf * c - vs * s;
  ship.vy = vf * s + vs * c;

  const steer = Math.max(t.minSteer, Math.min(1, vf / (t.steerSpeed * KTS)));
  const perTick = (t.turnRate * TURN) / 360 / p.tickRate;
  ship.heading = (ship.heading + Math.round((ship.rudder / 100) * perTick * steer)) & MASK;
  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;
}

/**
 * Points around the hull that are checked against land.
 * @param {Ship} ship
 */
function hullPoints(ship) {
  const L = ship.type.length / 2, B = ship.type.beam / 2;
  const c = icos(ship.heading), s = isin(ship.heading);
  /** @type {[number, number][]} */
  const local = [[L, 0], [-L, 0], [L / 2, B * 0.8], [L / 2, -B * 0.8], [0, B], [0, -B], [-L / 2, B * 0.8], [-L / 2, -B * 0.8]];
  return local.map(([a, b]) => ({ x: ship.x + c * a - s * b, y: ship.y + s * a + c * b }));
}

/** @param {Game} game @param {Ship} ship */
function touchesLand(game, ship) {
  return hullPoints(ship).some((q) => terrainAt(game, q.x, q.y) === LAND);
}

/**
 * Touching an island stops a ship dead and pushes her clear, away from
 * where she touched.
 * @param {Game} game @param {Ship} ship @param {{x: number, y: number, heading: number}} prev
 * @param {Events} ev
 */
function landCollision(game, ship, prev, ev) {
  const hit = hullPoints(ship).filter((q) => terrainAt(game, q.x, q.y) === LAND);
  if (!hit.length) return;
  let hx = 0, hy = 0;
  for (const q of hit) { hx += q.x; hy += q.y; }
  hx /= hit.length; hy /= hit.length;
  let ax = ship.x - hx, ay = ship.y - hy;
  const d = Math.sqrt(ax * ax + ay * ay);
  if (d > 0) { ax /= d; ay /= d; }
  // Undo the move but keep the turn (undoing the turn too could pin her
  // against the shore for ever), then nudge her out if she still touches.
  ship.x = prev.x;
  ship.y = prev.y;
  for (let k = 0; k < 6 && touchesLand(game, ship); k++) {
    ship.x += ax;
    ship.y += ay;
  }
  ship.vx = ax * game.params.bounce;
  ship.vy = ay * game.params.bounce;
  ev.bumps.push({ ship: ship.id, x: hx, y: hy });
}

/**
 * The point of a hull's spine nearest (px, py), relative to the ship's
 * centre (px, py are relative to it too).
 * @param {Ship} ship @param {number} px @param {number} py
 */
function nearestOnSpine(ship, px, py) {
  const [ax, ay, bx, by] = spine(ship, 0, 0);
  const ux = bx - ax, uy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * ux + (py - ay) * uy) / (ux * ux + uy * uy)));
  return { x: ax + ux * t, y: ay + uy * t };
}

/** The rock a ship's hull touches, if any. @param {Game} game @param {Ship} ship */
function touchedRock(game, ship) {
  const B = ship.type.beam / 2;
  const reach = Math.ceil((ship.type.length / 2 + ROCK_MAX) / game.params.tile) + 1;
  const T = game.params.tile;
  const ti = Math.round(ship.x / T - 0.5), tj = Math.round(ship.y / T - 0.5);
  for (let dj = -reach; dj <= reach; dj++) {
    for (let di = -reach; di <= reach; di++) {
      const k = game.rockGrid[wrapIndex(tj + dj, game.H) * game.W + wrapIndex(ti + di, game.W)];
      if (!k) continue;
      const rock = game.rocks[k - 1];
      const rx = wrapDelta(rock.x - ship.x, game.seaW), ry = wrapDelta(rock.y - ship.y, game.seaH);
      const q = nearestOnSpine(ship, rx, ry);
      const dx = rx - q.x, dy = ry - q.y, m = rock.r + B;
      if (dx * dx + dy * dy < m * m) return { rock, rx, ry, q };
    }
  }
  return null;
}

/**
 * Striking a rock: her move that tick is undone (her turn isn't), she loses
 * her way toward the rock and some of the rest, and if she struck it faster
 * than rockSafe she loses crew for every knot over (rounded to whole crew).
 * @param {Game} game @param {Ship} ship @param {{x: number, y: number, heading: number}} prev
 * @param {Events} ev
 */
function rockCollision(game, ship, prev, ev) {
  const t = touchedRock(game, ship);
  if (!t) return;
  const p = game.params;
  // Normal from the hull's nearest point to the rock.
  let nx = t.rx - t.q.x, ny = t.ry - t.q.y;
  const d = Math.sqrt(nx * nx + ny * ny);
  if (d > 0) { nx /= d; ny /= d; } else { nx = t.rx; ny = t.ry; const e = Math.sqrt(nx * nx + ny * ny) || 1; nx /= e; ny /= e; }
  const closing = ship.vx * nx + ship.vy * ny; // m per game s, toward the rock
  ship.x = prev.x;
  ship.y = prev.y;
  for (let k = 0; k < 8 && touchedRock(game, ship); k++) {
    ship.x -= nx;
    ship.y -= ny;
  }
  const along = Math.max(0, closing);
  const tx = ship.vx - along * nx, ty = ship.vy - along * ny;
  ship.vx = tx * p.rockKeep - nx * p.bounce;
  ship.vy = ty * p.rockKeep - ny * p.bounce;
  const kts = along / KTS;
  const lost = Math.min(ship.crew, Math.max(0, Math.round(((kts - p.rockSafe) * p.rockCrewPerKt * ship.maxCrew) / 24)));
  ship.crew -= lost;
  game.stats.rockCrew[ship.side] += lost;
  const x = ship.x + t.rx - nx * t.rock.r, y = ship.y + t.ry - ny * t.rock.r;
  ev.bumps.push({ ship: ship.id, x, y });
  ev.rocks.push({ ship: ship.id, x, y, kts, crew: lost });
}

/**
 * Closest distance² between two segments (the hulls' spines).
 * @param {number} ax @param {number} ay @param {number} bx @param {number} by
 * @param {number} cx @param {number} cy @param {number} dx @param {number} dy
 */
function segDist2(ax, ay, bx, by, cx, cy, dx, dy) {
  const ux = bx - ax, uy = by - ay, vx = dx - cx, vy = dy - cy, wx = ax - cx, wy = ay - cy;
  const a = ux * ux + uy * uy, b = ux * vx + uy * vy, c = vx * vx + vy * vy;
  const d = ux * wx + uy * wy, e = vx * wx + vy * wy;
  const den = a * c - b * b;
  let s = den > 1e-9 ? Math.max(0, Math.min(1, (b * e - c * d) / den)) : 0;
  let t = c > 0 ? (b * s + e) / c : 0;
  if (t < 0) { t = 0; s = a > 0 ? Math.max(0, Math.min(1, -d / a)) : 0; }
  else if (t > 1) { t = 1; s = a > 0 ? Math.max(0, Math.min(1, (b - d) / a)) : 0; }
  const px = wx + ux * s - vx * t, py = wy + uy * s - vy * t;
  return px * px + py * py;
}

/** A hull's spine, centred on (x, y). @param {Ship} ship @param {number} x @param {number} y */
function spine(ship, x, y) {
  const half = (ship.type.length - ship.type.beam) / 2;
  const c = icos(ship.heading) * half, s = isin(ship.heading) * half;
  return [x + c, y + s, x - c, y - s];
}

/** Where ship b is, seen from ship a: the shortest way round. @param {Game} game @param {Ship} a @param {Ship} b */
const offset = (game, a, b) => ({ x: wrapDelta(b.x - a.x, game.seaW), y: wrapDelta(b.y - a.y, game.seaH) });

/** @param {Game} game @param {Ship} a @param {Ship} b */
function shipsTouch(game, a, b) {
  const o = offset(game, a, b);
  const [ax, ay, bx, by] = spine(a, 0, 0), [cx, cy, dx, dy] = spine(b, o.x, o.y);
  const r = (a.type.beam + b.type.beam) / 2;
  return segDist2(ax, ay, bx, by, cx, cy, dx, dy) < r * r;
}

/**
 * Ships that touch bounce apart and lose most of their speed.
 * @param {Game} game @param {{x: number, y: number, heading: number}[]} prev @param {Events} ev
 */
function shipCollisions(game, prev, ev) {
  const ships = game.ships;
  for (let i = 0; i < ships.length; i++) {
    for (let j = i + 1; j < ships.length; j++) {
      const a = ships[i], b = ships[j];
      if (!shipsTouch(game, a, b)) continue;
      const nowA = { x: a.x, y: a.y }, nowB = { x: b.x, y: b.y };
      a.x = prev[i].x; a.y = prev[i].y; // undo the moves, keep the turns
      b.x = prev[j].x; b.y = prev[j].y;
      if (shipsTouch(game, a, b)) { Object.assign(a, nowA); Object.assign(b, nowB); } // already tangled: let them drift apart
      const o = offset(game, b, a);
      let nx = o.x, ny = o.y;
      const d = Math.sqrt(nx * nx + ny * ny);
      if (d > 0) { nx /= d; ny /= d; } else { nx = 1; ny = 0; }
      const k = game.params.bounce / 2;
      a.vx = a.vx * 0.2 + nx * k; a.vy = a.vy * 0.2 + ny * k;
      b.vx = b.vx * 0.2 - nx * k; b.vy = b.vy * 0.2 - ny * k;
      ev.bumps.push({ ship: a.id, x: b.x + o.x / 2, y: b.y + o.y / 2 });
    }
  }
}

/** @param {Game} game @param {Ship} ship @param {Events} ev */
function fireBatteries(game, ship, ev) {
  const p = game.params;
  const gap = Math.max(1, Math.round(p.ripple * p.tickRate));
  const perTick = p.muzzleSpeed / p.tickRate;
  const dt = p.timeScale / p.tickRate;
  const spread = deg(p.spread);
  const full = fullHold(p);
  for (let bi = 0; bi < ship.batteries.length; bi++) {
    const b = ship.batteries[bi];
    if (b.reloadLeft > 0) b.reloadLeft--;
    // The guns rise while the button is held and the side is loaded.
    else if (b.aiming && b.firing <= 0 && b.charge < full) b.charge++;
    if (b.firing <= 0 || game.tick < b.fireAt) continue;
    const life = flightTicks(p, b.range);
    const g = ship.type.gunsPerSide - b.firing;
    b.firing--;
    b.fireAt = game.tick + gap;
    const aim = aimGun(game, ship, bi, g);
    const e = game.rng.int(2 * spread + 1) - spread;
    const ce = icos(e), se = isin(e);
    const dx = aim.dx * ce - aim.dy * se, dy = aim.dx * se + aim.dy * ce;
    game.balls.push({
      x: aim.x, y: aim.y,
      vx: dx * perTick + ship.vx * dt, vy: dy * perTick + ship.vy * dt,
      life, flight: life, peak: peakFor(p, b.range), owner: ship.id,
    });
    game.stats.fired[ship.side]++;
    ev.fired.push({ ship: ship.id, x: aim.x, y: aim.y, dx, dy });
  }
}

/** @param {Game} game @param {Events} ev */
function moveBalls(game, ev) {
  const kept = [];
  for (const ball of game.balls) {
    let gone = false;
    // Two samples per tick (a tick is 5 m of flight, a hull 12 m wide).
    for (const f of [0.5, 1]) {
      const x = ball.x + ball.vx * f, y = ball.y + ball.vy * f;
      // Too high to hit a hull or land here: it sails over (or hasn't come down yet).
      const low = ball.peak <= 1 || ballHeight(ball.peak, (ball.flight - ball.life + f) / ball.flight) <= 1;
      for (const ship of game.ships) {
        if (!low) break;
        if (ship.id === ball.owner) continue;
        // The ball as seen from this ship, the shortest way round.
        const hx = ship.x + wrapDelta(x - ship.x, game.seaW), hy = ship.y + wrapDelta(y - ship.y, game.seaH);
        if (!hullContains(ship, hx, hy)) continue;
        gone = true;
        // A struck ship stops the ball, but it's no hit: shooting a hulk
        // mustn't pad the stats or hold off the draw clock.
        if (ship.struck) { ev.splashes.push({ x, y, land: true, wreck: true }); break; }
        if (ship.crew > 0) ship.crew--;
        const by = game.ships[ball.owner];
        if (by) game.stats.hits[by.side]++;
        ev.hits.push({ ship: ship.id, by: ball.owner, x, y });
        break;
      }
      // Land stops a ball only where it's as low as a hull: a tap anywhere,
      // a lofted ball only near the gun and where it comes down.
      if (!gone && low && terrainAt(game, x, y) === LAND) {
        ev.splashes.push({ x, y, land: true });
        gone = true;
      }
      if (gone) break;
    }
    if (gone) continue;
    ball.x = fold(ball.x + ball.vx, game.seaW);
    ball.y = fold(ball.y + ball.vy, game.seaH);
    if (--ball.life <= 0) {
      ev.splashes.push({ x: ball.x, y: ball.y, land: false });
      continue;
    }
    kept.push(ball);
  }
  game.balls = kept;
}

// ---------------------------------------------------------------------------

/**
 * Hash of everything that affects the game's future, for desync checks and
 * determinism tests.
 * @param {Game} game
 */
export function stateHash(game) {
  const f = new Float64Array(1);
  const u = new Uint32Array(f.buffer);
  let h = 0x811c9dc5;
  const mixInt = (/** @type {number} */ v) => { h = Math.imul(h ^ (v >>> 0), 16777619); };
  const mix = (/** @type {number} */ v) => { f[0] = v; mixInt(u[0]); mixInt(u[1]); };
  mixInt(game.tick); mixInt(game.ending); mixInt(game.quiet); mixInt(game.lastHit); mixInt(game.timedOut ? 1 : 0);
  mixInt(game.rng.state());
  mix(game.wind.dir); mix(game.wind.speed);
  for (const s of game.ships) {
    mix(s.x); mix(s.y); mix(s.vx); mix(s.vy); mixInt(s.heading); mixInt(s.rudder); mixInt(s.crew);
    for (const b of s.batteries) { mixInt(b.firing); mixInt(b.reloadLeft); mixInt(b.aiming ? 1 : 0); mixInt(b.charge); mix(b.range); }
  }
  for (const b of game.balls) { mix(b.x); mix(b.y); mix(b.vx); mix(b.vy); mixInt(b.life); mixInt(b.flight); mix(b.peak); }
  mixInt(game.cornersHash);
  return h >>> 0;
}

/** The terrain's fingerprint (corners and rocks), for stateHash. @param {Game} game */
function hashTerrain(game) {
  const { corners } = game;
  let h = 0x811c9dc5;
  for (let i = 0; i < corners.length; i++) h = Math.imul(h ^ corners[i], 16777619);
  for (const r of game.rocks) for (const v of [r.x, r.y, r.r]) h = Math.imul(h ^ Math.round(v * 16), 16777619);
  return h >>> 0;
}
