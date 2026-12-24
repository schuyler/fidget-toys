// @ts-check
// Outleap simulation core. Deterministic: integer state plus a
// seeded RNG, with no dependence on wall-clock time or Math.random. See
// RULES.md for the rules this implements.
//
// Every action is a function taking the game and returning a list of
// events (or a refusal); the renderer animates the events, the CPU and the
// player call the same functions.

import { createRng } from './rng.js';
import { createGrid, axialToIndex, DIRS, rotate, hexDist, ring, dirTo, stepFrom, within, lineTraces } from './hex.js';

/** @typedef {import('./hex.js').Grid} Grid */
/** @typedef {import('./rng.js').Rng} Rng */

export const DRAW = 2;

/** Terrain. */
export const VOID = 0, PERIPHERY = 1, ARM = 2, CORE = 3;
export const TERRAIN_NAMES = ['Void', 'Periphery', 'Arm', 'Core'];

/** Tech types. */
export const REACH = 0, FOCUS = 1, INDUSTRY = 2, FORCE = 3;
export const TECH_TYPES = ['Reach', 'Focus', 'Industry', 'Force'];
export const TECH_EFFECTS = ['+1 safe range and sight', '+1 to scatter rolls', '+1 fleet built per settlement per turn', '+1 strength in combat and when taking settlements'];
/** Tech names, six per type; a tech's id is its index here, its type is id / 6. */
export const TECH_NAMES = [
  // Reach
  'Discontinuity Mapping', 'Gnostech Link Refinement', 'Range-Squared Compensation', 'Silverwolf Projection', 'Beacon-Referenced Navigation', 'Tac-Shift Cycling',
  // Focus
  'Telesthetic Calibration', 'Gnostech Telesymbiosis', 'Empathic Coupling', 'Telekinetic Damping', 'Symbol-Set Refinement', 'Phase-Differential Measurement',
  // Industry
  'Standardized Hull Tooling', 'Modular Teleship Assembly', 'Improved Gravity Sleds', 'Bionic Feedstock Cultivation', 'Pseudo-Organic Fabrication', 'Telesthetic Genealogy',
  // Force
  'Heissen Field Modulation', 'Orbital Ground Support', 'Low Energy Assault', 'Active Battle Dress', 'Android Auxiliary', 'Psionic Fist',
];
export const techType = (/** @type {number} */ id) => (id / 6) | 0;

/**
 * Galaxy sizes: map radius, the spiral arm's segment lengths (see
 * makeGalaxy), and how near a stack has to land to find a relic.
 */
export const GALAXIES = {
  small: { radius: 10, arm: [1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4], reveal: 1 },
  medium: { radius: 12, arm: [1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5], reveal: 2 },
  large: { radius: 14, arm: [1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6], reveal: 2 },
};

export const DEFAULTS = {
  galaxy: /** @type {keyof typeof GALAXIES} */ ('medium'),
  core: 2,             // cells up to this far from the centre are core
  beacons: 2,          // beacon pairs (one per arm each)
  dust: 4,             // dust lane pairs
  dustLength: 5,       // cells each dust lane runs along an arm's edge
  voidReach: 2,        // void more than this many hexes from every arm, periphery or core hex is off the map
  safeRange: 2,        // + Reach
  sight: 5,            // a stack is lost if no settlement of yours is in sight (this + Reach) and line of sight
  startFleets: 4,
  startRp: 3,
  secondRp: 1,         // extra RP for whoever goes second
  homeValue: 3,
  homePotential: 5,
  fleetCost: 3,
  foundCost: 2,        // fleets
  foundValue: 1,       // a new settlement's value (or its potential, if lower)
  freeStack: 3,        // fleets in one hex that cost no upkeep
  researchBase: 2,
  relicCount: 7,       // relics placed at the start; there are never any more
  relicsToWin: 4,      // held in your settlements at the start of your turn
  relicGap: 3,         // min distance between relics (2 if no placement fits after relicDraws tries)
  relicHomeGap: 4,     // min distance from either home
  relicTail: 3,        // no civ may have relicsToWin relics this many hexes nearer to it
  relicDraws: 4000,    // placement draws before relaxing the gap
  turnLimit: 60,       // rounds; then the higher score wins
  neutrals: 2,         // mirrored pairs of neutral systems
  neutralRange: 2,     // territory radius (neutralGap and neutralHomeGap must stay above 2× and 1× this plus 1, or territories overlap / reach homes)
  neutralHomeGap: 4,   // min distance from either home
  neutralGap: 5,       // min distance between neutrals
  neutralGarrison: 1,  // starting fleets = value + this
  neutralStart: -1,    // starting fleets, if 0 or more (instead of value + neutralGarrison)
  neutralCap: -1,      // a neutral builds up to value + this, if 0 or more (instead of value + freeStack)
  guardedPairs: 0,     // mirrored pairs of neutrals with one of the relics on their hex
  guardedCap: 0,       // a neutral with a relic lying on its hex builds up to this many fleets more
  guardedUpkeep: 1,    // 0: a neutral with a relic lying on its hex pays no upkeep for its fleets
  raidMin: 3,          // a neutral raids only with at least this many fleets (it keeps 1 home)
  seed: 1,
};

/** @typedef {typeof DEFAULTS} Params */

/**
 * @typedef {Object} Stack
 * @property {number} owner
 * @property {number} cell
 * @property {number} fleets
 * @property {number} ready   fleets that may still jump this turn
 * @property {number} idle    fleets that began this turn here and haven't left: only these can be spent on growing, building and research
 * @property {number} relic   the relic carried (its index in game.relics), -1 for none
 */

/** The neutral side in combat and flip events. */
export const NEUTRAL = -1;

/**
 * @typedef {Object} Neutral
 * @property {number} cell
 * @property {number} value     fixed (= the hex's potential)
 * @property {number} fleets    garrison
 * @property {number} rp        bank, starts at 0
 * @property {number} seen     bit c set once civ c has found it
 */

/**
 * @typedef {Object} Relic
 * @property {number} start   the hex it was placed on; lost in space, it comes back here
 * @property {number} cell    the hex it lies in, or is held in; -1 while carried
 * @property {boolean} held   delivered: it stays in the settlement at cell for good
 * @property {number} seen    bit c set once civ c has found it
 */

/**
 * @typedef {Object} Civ
 * @property {number} rp
 * @property {number[]} techs     tech ids, in the order learned
 * @property {number[]} offer     the two techs on offer to research
 * @property {boolean} alive
 * @property {Uint8Array} known   1 where this civ has seen the hex's potential
 * @property {number} home
 */

/**
 * @typedef {Object} Game
 * @property {Params} params
 * @property {Grid} grid
 * @property {Rng} rng
 * @property {Uint8Array} terrain
 * @property {Uint8Array} potential
 * @property {Uint8Array} beacon
 * @property {Uint8Array} dust      bitmask of dust edges per cell, by direction
 * @property {Int8Array} owner      settlement owner, -1 = none
 * @property {Uint8Array} value     settlement value
 * @property {Int32Array} founded   turn a settlement was founded (or taken), -1: it isn't working until its owner's next turn
 * @property {Int32Array} grown     turn a settlement last grew, -1
 * @property {Uint8Array} built     fleets built at each settlement this turn
 * @property {Relic[]} relics      the relics, in placement order; a relic's id is its index
 * @property {Stack[]} stacks
 * @property {Neutral[]} neutrals   neutral systems; a taken one is removed
 * @property {Uint8Array} graced    hexes where a landing revealed a neutral this turn: the stack there isn't raided when the turn ends
 * @property {Civ[]} civs
 * @property {number} turn          half-turns played: civ turn+0 = first player
 * @property {number} current       civ whose turn it is
 * @property {number} first         civ who moved first
 * @property {number} winner        -1 while playing, a civ, or DRAW
 * @property {string} winBy         'relics' | 'elimination' | 'score' | ''
 * @property {number} epoch         bumped whenever a settlement changes hands (keys the sight cache)
 * @property {{key: number, map: Uint8Array}[]} sightCache  per civ: hexes in sight of its settlements
 */

/**
 * @typedef {{type: 'jump', civ: number, from: number, to: number, n: number, roll: number, need: number,
 *   landed: number, scatter: number, losses: number, lost: boolean, relic: number, chain: boolean}
 * | {type: 'pickup', civ: number, cell: number, relics: number}
 * | {type: 'drop', cell: number}
 * | {type: 'find', civ: number, cell: number}
 * | {type: 'capture', civ: number, cell: number}
 * | {type: 'return', cell: number}
 * | {type: 'hazard', civ: number, cell: number, lost: number, left: number}
 * | {type: 'deliver', civ: number, cell: number, relics: number, total: number}
 * | {type: 'combat', cell: number, attacker: number, defender: number, before: [number, number], after: [number, number], rounds: number}
 * | {type: 'flip', civ: number, from: number, cell: number, roll: number, need: number, ok: boolean, tech: number}
 * | {type: 'reveal', civ: number, cell: number}
 * | {type: 'raid', cell: number, target: number, civ: number, n: number}
 * | {type: 'found', civ: number, cell: number}
 * | {type: 'grow', civ: number, cell: number, value: number}
 * | {type: 'build', civ: number, cell: number}
 * | {type: 'research', civ: number, cell: number, tech: number}
 * | {type: 'income', civ: number, rp: number, upkeep: number, starved: number}
 * | {type: 'turn', civ: number, turn: number}
 * | {type: 'eliminated', civ: number}
 * | {type: 'win', civ: number, by: string}} GameEvent
 */

/** A refused action. @typedef {{ error: string }} Refusal */

// ---------------------------------------------------------------- the galaxy

/**
 * Lay out a two-armed spiral. The arm is a turtle walk out from the
 * centre, turning 30° after each segment (a 30° heading on a hex grid is
 * an alternating zig-zag of the two 60° directions either side). The second
 * arm is the first turned 180°. Integer-only, so every device builds the
 * same galaxy from the same seed.
 * @param {Game} game
 */
function makeGalaxy(game) {
  const { grid: g, params: p, rng } = game;
  /** @type {number[]} */ const spine = [];
  let q = 2, r = 0, h = 2, alt = 0;
  for (const L of GALAXIES[p.galaxy].arm) {
    for (let k = 0; k < L; k++) {
      const d = h % 2 === 0 ? h / 2 : ((alt++ % 2 ? (h + 1) / 2 : (h - 1) / 2) % 6);
      q += DIRS[d][0];
      r += DIRS[d][1];
      const i = axialToIndex(g, q, r);
      if (i < 0) break;
      spine.push(i);
    }
    h = (h + 1) % 12;
  }
  // distance from either arm's spine, by breadth-first search
  const dist = new Int16Array(g.N).fill(999);
  /** @type {number[]} */ const queue = [];
  for (const i of spine) for (const j of [i, rotate(g, i)]) { dist[j] = 0; queue.push(j); }
  for (let k = 0; k < queue.length; k++) {
    const c = /** @type {number} */ (queue[k]);
    for (let d = 0; d < 6; d++) {
      const n = g.nbr[c * 6 + d];
      if (n >= 0 && dist[n] > dist[c] + 1) { dist[n] = dist[c] + 1; queue.push(n); }
    }
  }
  // terrain and potential, generated for one cell of each symmetric pair
  for (let i = 0; i < g.N; i++) {
    const j = rotate(g, i);
    if (j < i) continue;
    let t = VOID;
    if (ring(g, i) <= p.core) t = CORE;
    else if (dist[i] === 0 || (dist[i] === 1 && rng.int(100) < 25)) t = ARM;
    else if (dist[i] === 1 || (dist[i] === 2 && rng.int(100) < 25)) t = PERIPHERY;
    const pot = t === ARM ? 3 + rng.int(3) : t === PERIPHERY ? 1 + rng.int(3) : 0;
    game.terrain[i] = game.terrain[j] = t;
    game.potential[i] = game.potential[j] = pot;
  }
  const home = spine[spine.length - 1];
  game.civs[0].home = home;
  game.civs[1].home = rotate(g, home);

  // beacons: bright arm stars partway along each arm
  const armCells = spine.filter((i) => ring(g, i) >= 4 && hexDist(g, i, home) >= 3);
  /** @type {number[]} */ const beacons = [];
  for (let b = 0; b < p.beacons && armCells.length; b++) {
    for (let tries = 0; tries < 20; tries++) {
      const i = armCells[rng.int(armCells.length)];
      if (beacons.every((x) => hexDist(g, x, i) >= 4)) { beacons.push(i); break; }
    }
  }
  for (const i of beacons) {
    game.beacon[i] = game.beacon[rotate(g, i)] = 1;
    game.terrain[i] = game.terrain[rotate(g, i)] = ARM;
  }

  // dust lanes: walls along an arm's edge, between it and the void
  const bordersVoid = (/** @type {number} */ i) => game.terrain[i] === PERIPHERY && ring(g, i) >= 4
    && [0, 1, 2, 3, 4, 5].some((d) => { const n = g.nbr[i * 6 + d]; return n >= 0 && game.terrain[n] === VOID; });
  const starts = [];
  for (let i = 0; i < g.N; i++) if (bordersVoid(i) && hexDist(g, i, home) >= 3 && hexDist(g, i, rotate(g, home)) >= 3) starts.push(i);
  for (let lane = 0; lane < p.dust && starts.length; lane++) {
    let cur = starts[rng.int(starts.length)];
    for (let step = 0; step < p.dustLength; step++) {
      for (let d = 0; d < 6; d++) {
        const n = g.nbr[cur * 6 + d];
        if (n >= 0 && game.terrain[n] === VOID) {
          setDust(game, cur, d);
          setDust(game, rotate(g, cur), dirTo(g, rotate(g, cur), rotate(g, n)));
        }
      }
      const next = [];
      for (let d = 0; d < 6; d++) {
        const n = g.nbr[cur * 6 + d];
        if (n >= 0 && bordersVoid(n) && !hasAnyDust(game, n)) next.push(n);
      }
      if (!next.length) break;
      cur = next[rng.int(next.length)];
    }
  }
}

/** @param {Game} game @param {number} a @param {number} d */
function setDust(game, a, d) {
  const b = game.grid.nbr[a * 6 + d];
  if (b < 0) return;
  game.dust[a] |= 1 << d;
  game.dust[b] |= 1 << ((d + 3) % 6);
}
const hasAnyDust = (/** @type {Game} */ game, /** @type {number} */ i) => game.dust[i] !== 0;

// ---------------------------------------------------------------- setup

/**
 * A game with nothing placed yet, on the given grid.
 * @param {Params} params @param {Grid} grid @param {Rng} rng @returns {Game}
 */
function emptyGame(params, grid, rng) {
  const N = grid.N;
  /** @returns {Civ} */
  const civ = () => ({ rp: params.startRp, techs: [], offer: [], alive: true, known: new Uint8Array(N), home: -1 });
  return {
    params, grid, rng,
    terrain: new Uint8Array(N), potential: new Uint8Array(N), beacon: new Uint8Array(N), dust: new Uint8Array(N),
    owner: new Int8Array(N).fill(-1), value: new Uint8Array(N),
    founded: new Int32Array(N).fill(-1), grown: new Int32Array(N).fill(-1), built: new Uint8Array(N), graced: new Uint8Array(N),
    relics: [], stacks: [], neutrals: [], civs: [civ(), civ()],
    turn: 0, current: 0, first: 0, winner: -1, winBy: '',
    epoch: 0, sightCache: [{ key: -1, map: new Uint8Array(N) }, { key: -1, map: new Uint8Array(N) }],
  };
}

/**
 * Take the void more than voidReach hexes from every arm, periphery and
 * core hex off the map, carrying the galaxy (terrain, potential, beacons,
 * dust, homes) over to the smaller grid. Runs right after makeGalaxy,
 * before anything else is placed. The rule looks only at terrain, which is
 * the same turned half a turn, so the trimmed map is too.
 * @param {Game} game
 */
function trimVoid(game) {
  const g = game.grid, reach = game.params.voidReach;
  const near = new Int16Array(g.N).fill(-1); // steps to the nearest hex that isn't void
  /** @type {number[]} */ const queue = [];
  for (let i = 0; i < g.N; i++) if (game.terrain[i] !== VOID) { near[i] = 0; queue.push(i); }
  for (let k = 0; k < queue.length; k++) {
    const c = /** @type {number} */ (queue[k]);
    if (near[c] >= reach) continue;
    for (let d = 0; d < 6; d++) {
      const n = g.nbr[c * 6 + d];
      if (n >= 0 && near[n] < 0) { near[n] = near[c] + 1; queue.push(n); }
    }
  }
  const t = createGrid(g.R, (q, r) => near[axialToIndex(g, q, r)] >= 0);
  if (t.N === g.N) return;
  const old = { terrain: game.terrain, potential: game.potential, beacon: game.beacon, dust: game.dust };
  const homes = game.civs.map((c) => c.home);
  Object.assign(game, emptyGame(game.params, t, game.rng));
  for (let i = 0; i < t.N; i++) {
    const j = axialToIndex(g, t.q[i], t.r[i]);
    game.terrain[i] = /** @type {number} */ (old.terrain[j]);
    game.potential[i] = /** @type {number} */ (old.potential[j]);
    game.beacon[i] = /** @type {number} */ (old.beacon[j]);
    let dust = 0;
    for (let d = 0; d < 6; d++) if (t.nbr[i * 6 + d] >= 0) dust |= /** @type {number} */ (old.dust[j]) & (1 << d);
    game.dust[i] = dust;
  }
  homes.forEach((h, c) => { /** @type {Civ} */ (game.civs[c]).home = axialToIndex(t, g.q[h], g.r[h]); });
}

/**
 * @param {Partial<Params>} [opts]
 * @returns {Game}
 */
export function createGame(opts = {}) {
  const params = { ...DEFAULTS, ...opts };
  if (!(params.galaxy in GALAXIES)) params.galaxy = 'medium';
  const rng = createRng(params.seed);
  // lay the galaxy out on the whole hexagon, then drop the void far from it
  const game = emptyGame(params, createGrid(GALAXIES[params.galaxy].radius), rng);
  makeGalaxy(game);
  trimVoid(game);
  const grid = game.grid;
  for (let c = 0; c < 2; c++) {
    const home = game.civs[c].home;
    game.potential[home] = params.homePotential;
    game.terrain[home] = ARM;
    game.owner[home] = c;
    game.value[home] = params.homeValue;
    game.stacks.push({ owner: c, cell: home, fleets: params.startFleets, ready: params.startFleets, idle: params.startFleets, relic: -1 });
    for (const i of within(grid, home, 1)) game.civs[c].known[i] = 1;
    drawOffer(game, c);
  }
  placeNeutrals(game);
  placeRelics(game);
  game.civs[1].rp += params.secondRp;
  return game;
}

/**
 * Mirrored pairs of neutral systems on arm hexes outside the inner third,
 * away from both homes and from each other. Stops early if none fit.
 * @param {Game} game
 */
function placeNeutrals(game) {
  const { grid: g, params: p, rng } = game;
  /** @type {number[]} */ const cands = [];
  for (let i = 0; i < g.N; i++) {
    if (game.terrain[i] !== ARM || game.beacon[i] || ring(g, i) * 3 <= g.R) continue;
    if (game.civs.every((c) => hexDist(g, i, c.home) >= p.neutralHomeGap)) cands.push(i);
  }
  for (let pair = 0; pair < p.neutrals; pair++) {
    for (let i = cands.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [cands[i], cands[j]] = [/** @type {number} */ (cands[j]), /** @type {number} */ (cands[i])];
    }
    const far = (/** @type {number} */ c) => game.neutrals.every((n) => hexDist(g, n.cell, c) >= p.neutralGap);
    const pick = cands.find((c) => far(c) && far(rotate(g, c)));
    if (pick === undefined) break;
    for (const cell of [pick, rotate(g, pick)]) {
      const value = game.potential[cell];
      game.neutrals.push({ cell, value, fleets: p.neutralStart >= 0 ? p.neutralStart : value + p.neutralGarrison, rp: 0, seen: 0 });
    }
  }
}

/**
 * The hexes a relic can be hidden in: away from both homes, outside every
 * neutral's territory, and either in the core or within 2 of an arm or
 * periphery hex that isn't in a territory either (somewhere a settlement
 * could be founded to anchor sight and delivery).
 * @param {Game} game
 */
function relicHexes(game) {
  const { grid: g, params: p } = game;
  const homes = game.civs.map((c) => c.home);
  const settleable = (/** @type {number} */ i) => (game.terrain[i] === ARM || game.terrain[i] === PERIPHERY) && !territoryOf(game, i);
  /** @type {number[]} */ const cand = [];
  for (let i = 0; i < g.N; i++) {
    if (homes.some((h) => hexDist(g, i, h) < p.relicHomeGap) || territoryOf(game, i)) continue;
    if (game.terrain[i] === CORE || within(g, i, 2).some(settleable)) cand.push(i);
  }
  return cand;
}

/**
 * Hide the relics, in the hexes relicHexes gives. A draw picks relicCount of them, spaced apart, every
 * candidate equally likely; it's kept only if the relics' total and median
 * distances to the two homes are equal and neither civ has relicsToWin of
 * them relicTail or more hexes nearer to it. After relicDraws draws the
 * spacing drops to 2, and after as many again the first full draw at that
 * spacing is used anyway, so this always ends.
 * @param {Game} game
 */
function placeRelics(game) {
  const { grid: g, params: p, rng } = game;
  const homes = game.civs.map((c) => c.home);
  const cand = relicHexes(game);
  /** relics on the hexes of guarded neutrals (pairs are mirrored, so they're balanced as a set) */
  const guarded = game.neutrals.slice(0, 2 * Math.min(p.guardedPairs, p.relicCount >> 1)).map((n) => n.cell);
  const count = p.relicCount - guarded.length;
  const median = (/** @type {number[]} */ a) => /** @type {number} */ ([...a].sort((x, y) => x - y)[a.length >> 1]);
  const total = (/** @type {number[]} */ a) => a.reduce((x, y) => x + y, 0);
  /** @param {number} gap */
  const draw = (gap) => {
    /** @type {number[]} */ const pick = [];
    for (let k = 0; k < 80 && pick.length < count; k++) {
      const i = /** @type {number} */ (cand[rng.int(cand.length)]);
      if (pick.every((j) => hexDist(g, i, j) >= gap)) pick.push(i);
    }
    return [...guarded, ...pick];
  };
  /** @param {number[]} pick */
  const balanced = (pick) => {
    const d0 = pick.map((i) => hexDist(g, i, homes[0])), d1 = pick.map((i) => hexDist(g, i, homes[1]));
    if (total(d0) !== total(d1) || median(d0) !== median(d1)) return false;
    const adv = d0.map((x, k) => x - /** @type {number} */ (d1[k]));
    return adv.filter((x) => x <= -p.relicTail).length < p.relicsToWin && adv.filter((x) => x >= p.relicTail).length < p.relicsToWin;
  };
  /** @type {number[] | null} */ let spare = null;
  /** @type {number[]} */ let pick = [];
  let placed = false;
  for (let t = 0; t < 2 * p.relicDraws && !placed; t++) {
    pick = draw(t < p.relicDraws ? p.relicGap : 2);
    if (pick.length < p.relicCount) continue;
    if (t >= p.relicDraws && !spare) spare = pick;
    placed = balanced(pick);
  }
  if (!placed) pick = spare ?? pick;
  for (const cell of pick) game.relics.push({ start: cell, cell, held: false, seen: 0 });
}

// ---------------------------------------------------------------- queries

/** Tech level of a type: the techs of that type a civ knows. Delivered relics don't count. */
export function level(/** @type {Game} */ game, /** @type {number} */ c, /** @type {number} */ type) {
  const civ = game.civs[c];
  let n = 0;
  for (const t of civ.techs) if (techType(t) === type) n++;
  return n;
}

export const safeRange = (/** @type {Game} */ game, /** @type {number} */ c) => game.params.safeRange + level(game, c, REACH);
export const sightRange = (/** @type {Game} */ game, /** @type {number} */ c) => game.params.sight + level(game, c, REACH);
export const buildLimit = (/** @type {Game} */ game, /** @type {number} */ c) => 1 + level(game, c, INDUSTRY);

/** @param {Game} game @param {number} owner @param {number} cell */
export function stackAt(game, owner, cell) {
  return game.stacks.find((s) => s.owner === owner && s.cell === cell) ?? null;
}

/** The enemy stack in a hex, if any. */
export function enemyAt(/** @type {Game} */ game, /** @type {number} */ c, /** @type {number} */ cell) {
  return game.stacks.find((s) => s.owner !== c && s.cell === cell) ?? null;
}

/** Has civ c found this relic or neutral? */
export const seenBy = (/** @type {{seen: number}} */ x, /** @type {number} */ c) => ((x.seen >> c) & 1) === 1;

/** The ids of the relics lying loose in a hex. */
export function relicsAt(/** @type {Game} */ game, /** @type {number} */ cell) {
  /** @type {number[]} */ const out = [];
  game.relics.forEach((r, id) => { if (!r.held && r.cell === cell) out.push(id); });
  return out;
}

/** Relics held in a civ's settlements (besieged ones included). */
export function relicsHeld(/** @type {Game} */ game, /** @type {number} */ c) {
  let n = 0;
  for (const r of game.relics) if (r.held && game.owner[r.cell] === c) n++;
  return n;
}

/** The neutral system on a hex, if any. */
export function neutralAt(/** @type {Game} */ game, /** @type {number} */ cell) {
  return game.neutrals.find((n) => n.cell === cell) ?? null;
}

/** The neutral whose territory (every hex within neutralRange, its own included) holds a hex, if any. */
export function territoryOf(/** @type {Game} */ game, /** @type {number} */ cell) {
  return game.neutrals.find((n) => hexDist(game.grid, n.cell, cell) <= game.params.neutralRange) ?? null;
}

/** A settlement with an enemy stack in it is besieged: it makes nothing and builds nothing. */
export function besieged(/** @type {Game} */ game, /** @type {number} */ cell) {
  const o = game.owner[cell];
  return o >= 0 && enemyAt(game, o, cell) !== null;
}

/** How a rival's stack size looks: '1', '2–3', '4–6' or '7+'. */
export function band(/** @type {number} */ n) {
  return n <= 1 ? '1' : n <= 3 ? '2–3' : n <= 6 ? '4–6' : '7+';
}
/** A guess at a stack's size from its band (the CPU uses this, never the real number). */
export function bandGuess(/** @type {number} */ n) {
  return n <= 1 ? 1 : n <= 3 ? 3 : n <= 6 ? 5 : 8;
}

export const isCore = (/** @type {Game} */ game, /** @type {number} */ i) => game.terrain[i] === CORE;

/** A civ's settlement that counts for jumping and delivery: owned, and not founded or taken this turn. */
export function working(/** @type {Game} */ game, /** @type {number} */ c, /** @type {number} */ cell) {
  return game.owner[cell] === c && game.founded[cell] !== game.turn;
}

/**
 * Does a straight line from a to b cross a dust edge? A line counts as
 * crossing only if both of its traces do, so a line that grazes the end of
 * a lane slips past.
 * @param {Game} game @param {number} a @param {number} b
 */
export function crossesDust(game, a, b) {
  const g = game.grid;
  const traces = lineTraces(g, a, b);
  return traces.every((t) => {
    for (let k = 1; k < t.length; k++) {
      const x = t[k - 1], y = t[k];
      if (x < 0 || y < 0 || x === y) continue;
      const d = dirTo(g, x, y);
      if (d >= 0 && game.dust[x] & (1 << d)) return true;
    }
    return false;
  });
}

/**
 * Clear line of sight: no dust in the way, and the core's glare doesn't
 * lie between (it blocks sight through it, not into or out of it).
 * @param {Game} game @param {number} a @param {number} b
 */
export function lineOfSight(game, a, b) {
  if (crossesDust(game, a, b)) return false;
  const traces = lineTraces(game.grid, a, b);
  const glare = traces.every((t) => t.slice(1, -1).some((i) => i >= 0 && isCore(game, i)));
  return !glare;
}

/** Is a hex in sight of one of a civ's settlements? */
export function inSight(/** @type {Game} */ game, /** @type {number} */ c, /** @type {number} */ cell) {
  return sightMap(game, c)[cell] === 1;
}

/**
 * Every hex in sight of a civ's settlements, cached until a settlement
 * changes hands or the civ's sight range changes.
 * @param {Game} game @param {number} c
 */
export function sightMap(game, c) {
  const range = sightRange(game, c);
  const key = game.epoch * 64 + range;
  const cache = game.sightCache[c];
  if (cache.key === key) return cache.map;
  cache.map.fill(0);
  for (let s = 0; s < game.grid.N; s++) {
    if (game.owner[s] !== c) continue;
    for (const i of within(game.grid, s, range)) if (!cache.map[i] && lineOfSight(game, i, s)) cache.map[i] = 1;
  }
  cache.key = key;
  return cache.map;
}

/**
 * @typedef {Object} Outcome
 * @property {number} cell    where the stack lands, -1 if lost off the map
 * @property {number} scatter hexes from the target
 * @property {number} losses  fleets lost on the way
 * @property {boolean} lost   the whole stack is lost
 * @property {number} weight  chances in 36
 */

/**
 * @typedef {Object} Preview
 * @property {number} from @property {number} to @property {number} n
 * @property {number} dist
 * @property {boolean} over     over safe range
 * @property {number} need
 * @property {number} bonus     added to the d6
 * @property {number} hits      faces of the d6 (of 6) that land on target
 * @property {boolean} chain    landing on target lets the stack jump again
 * @property {Outcome[]} outcomes  every scatter result, by face then direction
 * @property {number} loseChance   chances in 36 that the whole stack is lost
 */

/**
 * Can this jump be made, and what might happen? Returns a refusal or the
 * full odds. The same function decides the real jump, so the preview is
 * never wrong.
 * @param {Game} game @param {number} from @param {number} to @param {number} [n]  fleets to send (default: all ready)
 * @returns {Preview | Refusal}
 */
export function preview(game, from, to, n) {
  const c = game.current;
  const g = game.grid;
  if (game.winner >= 0) return { error: 'The game is over.' };
  const stack = stackAt(game, c, from);
  if (!stack || stack.ready <= 0) return { error: 'No fleets here can jump this turn.' };
  const count = n ?? stack.ready;
  if (count < 1 || count > stack.ready) return { error: 'Not that many fleets are ready.' };
  if (to < 0 || to === from) return { error: 'Pick another hex.' };
  const dist = hexDist(g, from, to);
  const fromOwn = game.owner[from] === c;
  const toOwn = game.owner[to] === c;
  const over = dist > safeRange(game, c);
  if (over && !working(game, c, from)) {
    return { error: fromOwn ? 'Too far. Long jumps from a settlement founded or taken this turn have to wait a turn.' : 'Too far. Long jumps can only start from your own settlement.' };
  }
  if (dist > 1 && crossesDust(game, from, to) && !(fromOwn && toOwn)) {
    return { error: 'Dust in the way. Only a one-hex hop, or a jump between your own settlements, can cross it.' };
  }
  const bonus = level(game, c, FOCUS) + (toOwn ? 1 : 0) + (game.beacon[to] ? 1 : 0) - (over ? 2 : 0);
  if (stack.relic >= 0 && !working(game, c, to) && (stackAt(game, c, to)?.relic ?? -1) >= 0) return { error: 'A stack can carry only one relic.' };
  const need = 2 + Math.floor(dist / 3);
  let hits = 0;
  /** @type {Outcome[]} */ const outcomes = [];
  let loseChance = 0;
  for (let face = 1; face <= 6; face++) {
    if (dist === 1 || face + bonus >= need) { hits++; continue; }
    const k = need - face - bonus;
    for (let d = 0; d < 6; d++) {
      const o = scatterOutcome(game, c, from, to, d, k, count, over);
      outcomes.push(o);
      if (o.lost) loseChance += 1;
    }
  }
  // relic carriers never chain: delivering (or carrying) a relic is the end of the move
  return { from, to, n: count, dist, over, need, bonus, hits, chain: working(game, c, to) && !over && stack.relic < 0, outcomes, loseChance };
}

/**
 * The preview's three ways a jump can go, as whole percentages that add up
 * to 100: landing on target, scattering (the stack survives, possibly short
 * of fleets) and being lost (the whole stack is destroyed).
 * @param {Preview} pv
 * @returns {{land: number, scatter: number, lost: number}}
 */
export function outcomeOdds(pv) {
  const chances = [pv.hits * 6, 0, pv.loseChance]; // of 36
  chances[1] = 36 - chances[0] - chances[2];
  const pct = chances.map((c) => Math.floor((c * 100) / 36));
  // hand the points lost to rounding to the largest remainders; on a tie the worse outcome gets it, so risk is never understated
  const order = [0, 1, 2].sort((a, b) => ((chances[b] * 100) % 36) - ((chances[a] * 100) % 36) || b - a);
  for (let left = 100 - pct[0] - pct[1] - pct[2], i = 0; left > 0; left--, i++) pct[order[i]]++;
  return { land: pct[0], scatter: pct[1], lost: pct[2] };
}

/**
 * Where a stack ends up if it scatters k hexes in direction d from its target.
 * @param {Game} game @param {number} c @param {number} from @param {number} to
 * @param {number} d @param {number} k @param {number} n @param {boolean} over
 * @returns {Outcome}
 */
function scatterOutcome(game, c, from, to, d, k, n, over) {
  const losses = Math.floor(k / 2) * (over ? 2 : 1);
  const viaCore = isCore(game, from) || isCore(game, to);
  if (viaCore) return { cell: -1, scatter: k, losses: n, lost: true, weight: 1 };
  let cell = stepFrom(game.grid, to, d, k);
  if (game.owner[to] === c) {
    // aimed at your own settlement: never lost, so fall short of the edge or the core
    let kk = k;
    while (kk > 0 && (cell < 0 || isCore(game, cell))) cell = stepFrom(game.grid, to, d, --kk);
    return { cell, scatter: kk, losses: Math.min(losses, n), lost: losses >= n, weight: 1 };
  }
  if (cell < 0 || isCore(game, cell) || losses >= n) return { cell, scatter: k, losses: Math.min(losses, n), lost: true, weight: 1 };
  if (!inSight(game, c, cell)) return { cell, scatter: k, losses, lost: true, weight: 1 };
  return { cell, scatter: k, losses, lost: false, weight: 1 };
}

// ---------------------------------------------------------------- actions

/** @param {Game} game @returns {Refusal | null} */
function notYourMove(game) {
  if (game.winner >= 0) return { error: 'The game is over.' };
  return null;
}

/** @param {Game} game @param {number} c */
function rollD6(game, c) { void c; return 1 + game.rng.int(6); }

/**
 * Jump n fleets from one hex to another.
 * @param {Game} game @param {number} from @param {number} to @param {number} [n]
 * @returns {GameEvent[] | Refusal}
 */
export function jump(game, from, to, n) {
  const pv = preview(game, from, to, n);
  if ('error' in pv) return pv;
  const c = game.current;
  /** @type {GameEvent[]} */ const ev = [];
  const stack = /** @type {Stack} */ (stackAt(game, c, from));
  const relic = stack.relic;
  stack.fleets -= pv.n;
  stack.ready -= pv.n;
  stack.idle = Math.min(stack.idle, stack.fleets);
  stack.relic = -1;
  if (stack.fleets <= 0) removeStack(game, stack);

  const roll = pv.dist === 1 ? 0 : rollD6(game, c); // a one-hex hop needs no roll
  const onTarget = pv.dist === 1 || roll + pv.bonus >= pv.need;
  /** @type {GameEvent & {type: 'jump'}} */
  const je = { type: 'jump', civ: c, from, to, n: pv.n, roll, need: pv.need, landed: to, scatter: 0, losses: 0, lost: false, relic, chain: false };
  ev.push(je);
  let fleets = pv.n;
  let cell = to;
  if (!onTarget) {
    const k = pv.need - roll - pv.bonus;
    const d = game.rng.int(6);
    const o = scatterOutcome(game, c, from, to, d, k, pv.n, pv.over);
    je.landed = o.cell;
    je.scatter = o.scatter;
    je.losses = o.losses;
    je.lost = o.lost;
    if (o.lost) {
      if (relic >= 0) returnRelic(game, relic, ev);
      return ev;
    }
    fleets -= o.losses;
    cell = o.cell;
  }
  je.chain = onTarget && pv.chain;
  arrive(game, c, cell, fleets, relic, je.chain, ev);
  checkWin(game, ev);
  return ev;
}

/**
 * A group of fleets arrives in a hex: find what's near, fight, merge,
 * deliver, take.
 * @param {Game} game @param {number} c @param {number} cell @param {number} fleets
 * @param {number} relic  the relic it carries, -1 for none
 * @param {boolean} chain @param {GameEvent[]} ev
 */
function arrive(game, c, cell, fleets, relic, chain, ev) {
  game.civs[c].known[cell] = 1;
  const territory = territoryOf(game, cell);
  if (territory && !seenBy(territory, c)) {
    territory.seen |= 1 << c;
    game.civs[c].known[territory.cell] = 1;
    game.graced[cell] = 1;
    ev.push({ type: 'reveal', civ: c, cell: territory.cell });
  }
  const reach = GALAXIES[game.params.galaxy].reveal;
  for (const r of game.relics) {
    if (r.held || r.cell < 0 || seenBy(r, c) || hexDist(game.grid, r.cell, cell) > reach) continue;
    r.seen |= 1 << c;
    ev.push({ type: 'find', civ: c, cell: r.cell });
  }
  const foe = enemyAt(game, c, cell);
  if (foe) {
    fleets = fight(game, c, fleets, foe, ev, cell);
    const theirs = foe.relic;
    if (foe.fleets <= 0) {
      removeStack(game, foe);
      if (theirs >= 0) {
        if (fleets > 0 && relic < 0) { relic = theirs; capture(game, c, relic, cell, ev); }
        else dropRelic(game, theirs, cell, ev, fleets > 0 ? c : -1);
      }
    }
    if (fleets <= 0) {
      if (relic >= 0) {
        if (foe.fleets > 0 && foe.relic < 0) { foe.relic = relic; capture(game, foe.owner, relic, cell, ev); }
        else dropRelic(game, relic, cell, ev, foe.fleets > 0 ? foe.owner : -1);
      }
      return;
    }
  }
  const garrison = neutralAt(game, cell);
  if (garrison && garrison.fleets > 0) {
    const before = /** @type {[number, number]} */ ([fleets, garrison.fleets]);
    const [a, d, rounds] = battle(game, fleets, level(game, c, FORCE), garrison.fleets, 1);
    fleets = a;
    garrison.fleets = d;
    ev.push({ type: 'combat', cell, attacker: c, defender: NEUTRAL, before, after: [a, d], rounds });
    if (fleets <= 0) {
      if (relic >= 0) dropRelic(game, relic, cell, ev, -1);
      return;
    }
  }
  let mine = stackAt(game, c, cell);
  if (!mine) {
    mine = { owner: c, cell, fleets: 0, ready: 0, idle: 0, relic: -1 };
    game.stacks.push(mine);
  }
  mine.fleets += fleets;
  if (chain) mine.ready += fleets;
  if (relic >= 0) {
    if (mine.relic < 0) mine.relic = relic;
    else dropRelic(game, relic, cell, ev, -1); // only by scatter: the stack already here keeps its own
  }
  deliver(game, mine, ev);
  tryFlip(game, mine, ev);
}

/**
 * Rounds of combat to the finish: the attacker's dice first, then the
 * defender's, each side hitting for (fleets + Force) × d6 / 10, at least 1.
 * @param {Game} game @param {number} a @param {number} fa @param {number} d @param {number} fd
 * @returns {[number, number, number]} the survivors of each side and the rounds fought
 */
function battle(game, a, fa, d, fd) {
  let rounds = 0;
  while (a > 0 && d > 0) {
    rounds++;
    const ha = Math.max(1, Math.floor(((a + fa) * rollD6(game, 0)) / 10));
    const hd = Math.max(1, Math.floor(((d + fd) * rollD6(game, 1)) / 10));
    a = Math.max(0, a - hd);
    d = Math.max(0, d - ha);
  }
  return [a, d, rounds];
}

/**
 * Fight a rival stack to the finish. Returns the attacker's surviving fleets;
 * the caller removes a destroyed foe and settles any relics.
 * @param {Game} game @param {number} c @param {number} fleets @param {Stack} foe
 * @param {GameEvent[]} ev @param {number} cell
 */
function fight(game, c, fleets, foe, ev, cell) {
  const before = /** @type {[number, number]} */ ([fleets, foe.fleets]);
  const fa = level(game, c, FORCE), fd = level(game, foe.owner, FORCE) + (game.owner[cell] === foe.owner ? 1 : 0);
  const [a, d, rounds] = battle(game, fleets, fa, foe.fleets, fd);
  fleets = a;
  foe.fleets = d;
  foe.ready = Math.min(foe.ready, foe.fleets);
  foe.idle = Math.min(foe.idle, foe.fleets);
  ev.push({ type: 'combat', cell, attacker: c, defender: foe.owner, before, after: [fleets, foe.fleets], rounds });
  return fleets;
}

/** @param {Game} game @param {Stack} s @param {GameEvent[]} ev */
function deliver(game, s, ev) {
  if (s.relic < 0 || !working(game, s.owner, s.cell) || besieged(game, s.cell)) return;
  const r = /** @type {Relic} */ (game.relics[s.relic]);
  r.cell = s.cell;
  r.held = true;
  s.relic = -1;
  ev.push({ type: 'deliver', civ: s.owner, cell: s.cell, relics: 1, total: relicsHeld(game, s.owner) });
}

/**
 * A relic lying loose in one of civ c's settlements is delivered at the start
 * of its turn, if the settlement isn't besieged. It gets there when a carrier
 * dies attacking the settlement, or when the core wipes a stack out mid-siege.
 * @param {Game} game @param {number} c @param {GameEvent[]} ev
 */
function deliverLoose(game, c, ev) {
  for (const r of game.relics) {
    if (r.held || r.cell < 0 || !working(game, c, r.cell) || besieged(game, r.cell)) continue;
    r.held = true;
    r.seen |= 1 << c; // it's in your settlement: you know it's there
    ev.push({ type: 'deliver', civ: c, cell: r.cell, relics: 1, total: relicsHeld(game, c) });
  }
}

/** A civ's stack takes the relic of a carrier it destroyed. @param {Game} game @param {number} c @param {number} id @param {number} cell @param {GameEvent[]} ev */
function capture(game, c, id, cell, ev) {
  /** @type {Relic} */ (game.relics[id]).seen |= 1 << c;
  ev.push({ type: 'capture', civ: c, cell });
}

/**
 * Try to take an undefended enemy settlement, or a neutral system with no garrison.
 * @param {Game} game @param {Stack} s @param {GameEvent[]} ev
 */
function tryFlip(game, s, ev) {
  const cell = s.cell, from = game.owner[cell];
  const neutral = neutralAt(game, cell);
  if ((from < 0 && !neutral) || from === s.owner || enemyAt(game, s.owner, cell)) return;
  const roll = rollD6(game, s.owner);
  const need = (neutral ? neutral.value : game.value[cell]) + 4;
  const ok = roll + s.fleets + level(game, s.owner, FORCE) >= need;
  let tech = -1;
  if (ok) {
    game.owner[cell] = s.owner;
    game.epoch++;
    game.value[cell] = Math.max(0, (neutral ? neutral.value : game.value[cell]) - 1);
    game.founded[cell] = game.turn;
    game.civs[s.owner].known[cell] = 1;
    if (neutral) game.neutrals.splice(game.neutrals.indexOf(neutral), 1);
    else if (rollD6(game, s.owner) >= 5) {
      const mine = game.civs[s.owner].techs;
      const theirs = game.civs[from].techs.filter((t) => !mine.includes(t));
      if (theirs.length) {
        tech = theirs[game.rng.int(theirs.length)];
        learn(game, s.owner, tech);
      }
    }
  }
  ev.push({ type: 'flip', civ: s.owner, from, cell, roll, need: need - s.fleets - level(game, s.owner, FORCE), ok, tech });
  if (ok && !neutral) {
    if (!game.owner.some((o) => o === from)) eliminate(game, from, ev);
  }
}

/** @param {Game} game @param {number} c @param {GameEvent[]} ev */
function eliminate(game, c, ev) {
  game.civs[c].alive = false;
  for (const s of game.stacks.filter((x) => x.owner === c)) {
    if (s.relic >= 0) dropRelic(game, s.relic, s.cell, ev, -1);
    removeStack(game, s);
  }
  ev.push({ type: 'eliminated', civ: c });
}

/** @param {Game} game @param {Stack} s */
function removeStack(game, s) {
  const k = game.stacks.indexOf(s);
  if (k >= 0) game.stacks.splice(k, 1);
}

/**
 * A relic left lying where its carrier fell. finder, if not -1, is a civ
 * that finds it there (the winner of the fight, standing on it).
 * @param {Game} game @param {number} id @param {number} cell @param {GameEvent[]} ev @param {number} finder
 */
function dropRelic(game, id, cell, ev, finder) {
  const r = /** @type {Relic} */ (game.relics[id]);
  r.cell = cell;
  r.held = false;
  if (finder >= 0) r.seen |= 1 << finder;
  ev.push({ type: 'drop', cell });
}

/**
 * A relic lost in space turns up in a random hex, hidden again: one a relic
 * could have been hidden in at the start, with no settlement and no stack in
 * it (so it isn't delivered or picked up the moment it lands), and nobody has
 * found it there. If there is no such hex it goes back to where it started.
 * @param {Game} game @param {number} id @param {GameEvent[]} ev
 */
function returnRelic(game, id, ev) {
  const r = /** @type {Relic} */ (game.relics[id]);
  const free = relicHexes(game).filter((i) => game.owner[i] < 0 && !game.stacks.some((s) => s.cell === i));
  r.cell = free.length ? /** @type {number} */ (free[game.rng.int(free.length)]) : r.start;
  r.seen = 0;
  ev.push({ type: 'return', cell: r.cell });
}

/** @param {Game} game @param {number} c @param {number} tech */
function learn(game, c, tech) {
  const civ = game.civs[c];
  if (civ.techs.includes(tech)) return;
  civ.techs.push(tech);
  civ.offer = civ.offer.filter((t) => t !== tech);
  if (civ.offer.length < 2) drawOffer(game, c);
}

/** Two techs this civ doesn't know. @param {Game} game @param {number} c */
function drawOffer(game, c) {
  const civ = game.civs[c];
  const pool = [];
  for (let t = 0; t < TECH_NAMES.length; t++) if (!civ.techs.includes(t)) pool.push(t);
  civ.offer = [];
  while (civ.offer.length < 2 && pool.length) civ.offer.push(pool.splice(game.rng.int(pool.length), 1)[0]);
}

/** Fleets it costs this civ to research a tech. */
export function researchCost(/** @type {Game} */ game, /** @type {number} */ c, /** @type {number} */ tech) {
  const civ = game.civs[c];
  const rivalKnows = game.civs[1 - c].techs.includes(tech);
  return game.params.researchBase + Math.floor(civ.techs.length / 3) - (rivalKnows ? 1 : 0);
}

/**
 * Spend fleets from a stack, the ones that can't jump any more first.
 * @param {Game} game @param {Stack} s @param {number} n
 */
function spend(game, s, n) {
  s.fleets -= n;
  s.idle -= n;
  s.ready = Math.min(s.ready, s.fleets);
  if (s.fleets <= 0) {
    if (s.relic >= 0) dropRelic(game, s.relic, s.cell, [], -1); // can't happen: RELIC_STAYS keeps a fleet with a carrier
    removeStack(game, s);
  }
}

const RELIC_STAYS = 'The relic needs a fleet left to wait here for delivery.';

/**
 * What can be built in a hex right now? Each entry is null if allowed or a reason.
 * @param {Game} game @param {number} cell
 */
export function buildOptions(game, cell) {
  const c = game.current, p = game.params;
  const s = stackAt(game, c, cell);
  const fleets = s ? s.idle : 0;
  const arrived = s && s.fleets > s.idle ? ' (fleets that arrived this turn have to wait a turn)' : '';
  const mine = game.owner[cell] === c;
  const sieged = mine && besieged(game, cell);
  /** @type {{found: string|null, grow: string|null, build: string|null, research: (string|null)[]}} */
  const out = { found: null, grow: null, build: null, research: [] };
  if (game.owner[cell] >= 0) out.found = 'There is a settlement here already.';
  else if (game.terrain[cell] === VOID) out.found = 'Nothing can be settled in the void.';
  else if (isCore(game, cell)) out.found = 'Nothing can be settled in the core.';
  else if (!game.civs[c].known[cell]) out.found = 'Land here first, to see what it is worth.';
  else if (territoryOf(game, cell)) out.found = "Inside a neutral's territory: take it first.";
  else if (!s || s.fleets < p.foundCost) out.found = `Needs ${p.foundCost} fleets here.`;
  else if (s.relic >= 0 && s.fleets <= p.foundCost) out.found = RELIC_STAYS;
  if (!mine) out.grow = out.build = 'Not your settlement.';
  else if (sieged) out.grow = out.build = 'Besieged: drive the enemy out first.';
  else {
    if (game.value[cell] >= game.potential[cell]) out.grow = 'Already at its potential.';
    else if (game.founded[cell] === game.turn) out.grow = 'Founded this turn: grow it next turn.';
    else if (game.built[cell] > 0) out.grow = 'Built a fleet here this turn.';
    else if (fleets < 1) out.grow = `Needs a fleet here${arrived}.`;
    if (game.value[cell] < 1) out.build = 'Grow it to value 1 first.';
    else if (game.founded[cell] === game.turn) out.build = 'Founded this turn: build here next turn.';
    else if (game.grown[cell] === game.turn) out.build = 'Grew this turn.';
    else if (game.built[cell] >= buildLimit(game, c)) out.build = 'Built as many as it can this turn.';
    else if (game.civs[c].rp < p.fleetCost) out.build = `Needs ${p.fleetCost} RP.`;
  }
  for (const t of game.civs[c].offer) {
    const cost = researchCost(game, c, t);
    out.research.push(!mine ? 'Research at one of your settlements.' : sieged ? 'Besieged.' : fleets < cost ? `Needs ${cost} fleets here${arrived}.`
      : s && s.relic >= 0 && s.fleets <= cost ? RELIC_STAYS : null);
  }
  return out;
}

/**
 * Found a settlement with the fleets in a hex.
 * @param {Game} game @param {number} cell @returns {GameEvent[] | Refusal}
 */
export function found(game, cell) {
  const bad = notYourMove(game) ?? reason(buildOptions(game, cell).found);
  if (bad) return bad;
  const c = game.current;
  const s = /** @type {Stack} */ (stackAt(game, c, cell));
  /** @type {GameEvent[]} */ const ev = [];
  game.owner[cell] = c;
  game.epoch++;
  game.value[cell] = Math.min(game.params.foundValue, game.potential[cell]);
  game.founded[cell] = game.turn;
  ev.push({ type: 'found', civ: c, cell });
  // fleets that arrived this turn are spent first, so idle and ready never exceed fleets
  const cost = game.params.foundCost;
  s.idle -= cost - Math.min(cost, s.fleets - s.idle);
  s.fleets -= cost;
  s.ready = Math.min(s.ready, s.fleets);
  if (s.fleets <= 0) removeStack(game, s);
  checkWin(game, ev);
  return ev;
}

/** Spend a fleet to raise a settlement's value by 1. @param {Game} game @param {number} cell @returns {GameEvent[] | Refusal} */
export function grow(game, cell) {
  const bad = notYourMove(game) ?? reason(buildOptions(game, cell).grow);
  if (bad) return bad;
  const c = game.current;
  spend(game, /** @type {Stack} */ (stackAt(game, c, cell)), 1);
  game.value[cell]++;
  game.grown[cell] = game.turn;
  return [{ type: 'grow', civ: c, cell, value: game.value[cell] }];
}

/** Build a fleet for RP. It can't jump until next turn. @param {Game} game @param {number} cell @returns {GameEvent[] | Refusal} */
export function build(game, cell) {
  const bad = notYourMove(game) ?? reason(buildOptions(game, cell).build);
  if (bad) return bad;
  const c = game.current;
  game.civs[c].rp -= game.params.fleetCost;
  game.built[cell]++;
  let s = stackAt(game, c, cell);
  if (!s) { s = { owner: c, cell, fleets: 0, ready: 0, idle: 0, relic: -1 }; game.stacks.push(s); }
  s.fleets++;
  return [{ type: 'build', civ: c, cell }];
}

/**
 * Research one of the two techs on offer, paying in fleets at a settlement.
 * @param {Game} game @param {number} cell @param {number} pick  0 or 1
 * @returns {GameEvent[] | Refusal}
 */
export function research(game, cell, pick) {
  const c = game.current;
  const opts = buildOptions(game, cell);
  if (pick !== 0 && pick !== 1 || pick >= opts.research.length) return { error: 'No such tech on offer.' };
  const bad = notYourMove(game) ?? reason(opts.research[pick]);
  if (bad) return bad;
  const tech = game.civs[c].offer[pick];
  spend(game, /** @type {Stack} */ (stackAt(game, c, cell)), researchCost(game, c, tech));
  learn(game, c, tech);
  return [{ type: 'research', civ: c, cell, tech }];
}

/** @param {string|null} r @returns {Refusal|null} */
function reason(r) { return r ? { error: r } : null; }

/**
 * End the current civ's turn and start the other's: income, upkeep,
 * the core's glare, neutrals' raids and growth, the relic win, sieges pressing on.
 * @param {Game} game @returns {GameEvent[]}
 */
export function endTurn(game) {
  /** @type {GameEvent[]} */ const ev = [];
  if (game.winner >= 0) return ev;
  // the core's glare: every fleet that ends its owner's turn there rolls a d6, and a 1 destroys it
  for (const s of game.stacks.slice()) {
    if (s.owner !== game.current || !isCore(game, s.cell)) continue;
    let lost = 0;
    for (let k = 0; k < s.fleets; k++) if (rollD6(game, s.owner) === 1) lost++;
    if (!lost) continue;
    s.fleets -= lost;
    s.ready = Math.min(s.ready, s.fleets);
    s.idle = Math.min(s.idle, s.fleets);
    ev.push({ type: 'hazard', civ: s.owner, cell: s.cell, lost, left: s.fleets });
    if (s.fleets <= 0) {
      if (s.relic >= 0) dropRelic(game, s.relic, s.cell, ev, -1);
      removeStack(game, s);
    }
  }
  raid(game, ev);
  game.turn++;
  game.current = 1 - game.current;
  const c = game.current, p = game.params;
  // the relic win, before anything else: held through the rival's turn
  if (relicsHeld(game, c) >= p.relicsToWin) {
    win(game, c, 'relics', ev);
    return ev;
  }
  if (game.current === game.first) growNeutrals(game);
  // a carrier that waited at a settlement founded or taken last turn delivers now
  for (const s of game.stacks) if (s.owner === c) deliver(game, s, ev);
  deliverLoose(game, c, ev);
  checkWin(game, ev);
  if (game.winner >= 0) return ev;
  if (game.current === game.first && game.turn >= 2 * p.turnLimit) {
    scoreWin(game, ev);
    return ev;
  }
  ev.push({ type: 'turn', civ: c, turn: game.turn });
  game.built.fill(0);
  const civ = game.civs[c];
  for (const s of game.stacks) if (s.owner === c) s.ready = s.idle = s.fleets;
  // income and upkeep
  let income = 0;
  for (let i = 0; i < game.grid.N; i++) if (game.owner[i] === c && !besieged(game, i)) income += game.value[i];
  let upkeep = 0;
  for (const s of game.stacks) if (s.owner === c) upkeep += Math.max(0, s.fleets - p.freeStack);
  civ.rp += income - upkeep;
  let starved = 0;
  while (civ.rp < 0) {
    const big = game.stacks.filter((s) => s.owner === c).sort((a, b) => b.fleets - a.fleets)[0];
    if (!big || big.fleets <= p.freeStack) { civ.rp = 0; break; }
    spend(game, big, 1);
    starved++;
    civ.rp++;
  }
  ev.push({ type: 'income', civ: c, rp: income, upkeep, starved });
  // relics: a stack with no relic that held a relic's hex through the rival's turn picks one up
  for (const s of game.stacks) {
    if (s.owner !== c || s.relic >= 0) continue;
    const id = relicsAt(game, s.cell)[0];
    if (id === undefined) continue;
    const r = /** @type {Relic} */ (game.relics[id]);
    r.cell = -1;
    r.seen |= 1 << c;
    s.relic = id;
    ev.push({ type: 'pickup', civ: c, cell: s.cell, relics: 1 });
    deliver(game, s, ev);
  }
  // sieges: stacks sitting in enemy settlements try again to take them
  for (const s of game.stacks.slice()) {
    if (s.owner === c && game.stacks.includes(s)) tryFlip(game, s, ev);
  }
  checkWin(game, ev);
  return ev;
}

/**
 * As a civ's turn ends, each neutral with enough fleets raids that civ's
 * weakest stack in its territory (nearer, then lower cell, on a tie),
 * sending all but one fleet. Survivors go home. The stack whose landing
 * revealed a neutral this turn is spared, once.
 * @param {Game} game @param {GameEvent[]} ev
 */
function raid(game, ev) {
  const g = game.grid, c = game.current;
  for (const n of game.neutrals) {
    if (n.fleets < game.params.raidMin) continue;
    const dist = (/** @type {Stack} */ s) => hexDist(g, s.cell, n.cell);
    const target = game.stacks
      .filter((s) => s.owner === c && !game.graced[s.cell] && dist(s) <= game.params.neutralRange)
      .sort((a, b) => a.fleets - b.fleets || dist(a) - dist(b) || a.cell - b.cell)[0];
    if (!target) continue;
    const sent = n.fleets - 1;
    n.fleets = 1;
    ev.push({ type: 'raid', cell: n.cell, target: target.cell, civ: c, n: sent });
    const before = /** @type {[number, number]} */ ([sent, target.fleets]);
    const [a, d, rounds] = battle(game, sent, 0, target.fleets, level(game, c, FORCE));
    target.fleets = d;
    target.ready = Math.min(target.ready, d);
    target.idle = Math.min(target.idle, d);
    n.fleets += a;
    ev.push({ type: 'combat', cell: target.cell, attacker: NEUTRAL, defender: c, before, after: [a, d], rounds });
    if (d <= 0) {
      if (target.relic >= 0) dropRelic(game, target.relic, target.cell, ev, -1);
      removeStack(game, target);
    }
  }
  game.graced.fill(0);
}

/**
 * Once a round, each neutral nobody is besieging earns its value, pays upkeep
 * like a civ and builds a fleet if it can afford one and is below value + freeStack.
 * @param {Game} game
 */
function growNeutrals(game) {
  const p = game.params;
  for (const n of game.neutrals) {
    if (game.stacks.some((s) => s.cell === n.cell)) continue;
    const guarded = game.relics.some((r) => !r.held && r.cell === n.cell);
    n.rp += n.value - (guarded && !p.guardedUpkeep ? 0 : Math.max(0, n.fleets - p.freeStack));
    while (n.rp < 0) {
      if (n.fleets <= p.freeStack) { n.rp = 0; break; }
      n.fleets--;
      n.rp++;
    }
    const cap = n.value + (p.neutralCap >= 0 ? p.neutralCap : p.freeStack)
      + (guarded ? p.guardedCap : 0);
    if (n.rp >= p.fleetCost && n.fleets < cap) { n.rp -= p.fleetCost; n.fleets++; }
  }
}

/** @param {Game} game @param {GameEvent[]} ev */
function checkWin(game, ev) {
  if (game.winner >= 0) return;
  const alive = [0, 1].filter((c) => game.civs[c].alive);
  if (alive.length === 1) win(game, alive[0], 'elimination', ev);
}

/** Score at the turn limit: relics held first, then settlement value. */
export function score(/** @type {Game} */ game, /** @type {number} */ c) {
  let v = 0;
  for (let i = 0; i < game.grid.N; i++) if (game.owner[i] === c) v += game.value[i];
  return relicsHeld(game, c) * 100 + v;
}

/** @param {Game} game @param {GameEvent[]} ev */
function scoreWin(game, ev) {
  const a = score(game, 0), b = score(game, 1);
  if (a === b) { game.winner = DRAW; game.winBy = 'score'; ev.push({ type: 'win', civ: DRAW, by: 'score' }); }
  else win(game, a > b ? 0 : 1, 'score', ev);
}

/** @param {Game} game @param {number} c @param {string} by @param {GameEvent[]} ev */
function win(game, c, by, ev) {
  game.winner = c;
  game.winBy = by;
  ev.push({ type: 'win', civ: c, by });
}

/** A short fingerprint of the game state, for checking two runs agree. */
export function stateHash(/** @type {Game} */ game) {
  let h = 2166136261 >>> 0;
  const mix = (/** @type {number} */ x) => { h = Math.imul(h ^ (x & 0xffff), 16777619) >>> 0; h = Math.imul(h ^ (x >>> 16), 16777619) >>> 0; };
  mix(game.turn); mix(game.current); mix(game.winner); mix(game.rng.state());
  for (let i = 0; i < game.grid.N; i++) { mix(game.owner[i] + 1); mix(game.value[i]); }
  for (const s of game.stacks) { mix(s.owner); mix(s.cell); mix(s.fleets); mix(s.ready); mix(s.idle); mix(s.relic + 1); }
  for (const r of game.relics) { mix(r.start); mix(r.cell + 1); mix(r.held ? 1 : 0); mix(r.seen); }
  for (const civ of game.civs) { mix(civ.rp); for (const t of civ.techs) mix(t); }
  for (let i = 0; i < game.grid.N; i++) mix(game.founded[i] + 1);
  for (const n of game.neutrals) { mix(n.cell); mix(n.value); mix(n.fleets); mix(n.rp); mix(n.seen); }
  return h;
}

/**
 * An action, as the player or the CPU sends it. Network play will send these.
 * @typedef {{kind: 'jump', from: number, to: number, n: number}
 * | {kind: 'found', cell: number} | {kind: 'grow', cell: number} | {kind: 'build', cell: number}
 * | {kind: 'research', cell: number, pick: number} | {kind: 'end'}} Action
 */

/** Apply an action for the current civ. @param {Game} game @param {Action} a @returns {GameEvent[] | Refusal} */
export function act(game, a) {
  switch (a.kind) {
    case 'jump': return jump(game, a.from, a.to, a.n);
    case 'found': return found(game, a.cell);
    case 'grow': return grow(game, a.cell);
    case 'build': return build(game, a.cell);
    case 'research': return research(game, a.cell, a.pick);
    case 'end': return endTurn(game);
  }
  return { error: 'Unknown action.' };
}
