// @ts-check
// Star Troopers simulation core. Deterministic: integer state plus a seeded
// RNG, with no dependence on wall-clock time or Math.random. See RULES.md
// for the rules this implements; the phases in resolveTurn match "A turn".

import { createRng } from './rng.js';
import { createGrid, hexDist, reflect, rowOf, colOf, cellAt, linePairs } from './hex.js';

/** @typedef {import('./hex.js').Grid} Grid */
/** @typedef {import('./rng.js').Rng} Rng */

export const DRAW = 2;

/**
 * Terrain types: the original's (rule 12.6). Every type can be entered,
 * walking or flying.
 */
export const CLEAR = 0, BROKEN = 1, FOREST = 2, MOUNTAIN = 3, URBAN = 4, LAKE = 5, CRATER = 6;
export const TERRAIN_NAMES = ['clear', 'broken', 'forest', 'mountain', 'urban', 'lake', 'crater'];
/**
 * Terrain value on the ground (rule 12.6): the cell's defence, the cost of
 * walking into it (rule 8.11), and what a blast's strength is divided by.
 */
export const TERRAIN_VALUE = [1, 2, 3, 6, 6, 2, 2];
/** Terrain value in the air, at Nap of Earth (rule 8.22): the same, except a lake or crater is 1 (rule 12.42). */
export const AIR_VALUE = [1, 2, 3, 6, 6, 1, 1];

/** A cell's terrain value at a height. */
export function terrainValue(/** @type {Game} */ game, /** @type {number} */ cell, air = false) {
  return (air ? AIR_VALUE : TERRAIN_VALUE)[game.terrain[cell]];
}

/** Cover value of a cell at a height: its terrain value, times the coverScale tuning knob. */
export function coverValue(/** @type {Game} */ game, /** @type {number} */ cell, air = false) {
  return terrainValue(game, cell, air) * game.params.coverScale;
}

/** Does a cell give more cover than clear ground, at this height? */
export function isCover(/** @type {Game} */ game, /** @type {number} */ cell, air = false) {
  return terrainValue(game, cell, air) > TERRAIN_VALUE[CLEAR];
}

/**
 * The factions. Pool, Aim and Recovery are StarSoldier's own numbers for
 * the species each one pays homage to (see RULES.md); never tune these.
 */
export const FACTIONS = /** @type {const} */ ({
  // leaders: share of a squad that are leaders, from the original's unit
  // chart (a Human squad of 10 has 2; a L'Chal Dah squad of 7 has 3). The
  // Rame have none: as a joint mind, they're always in command.
  // airDodge: countermeasures work fully in the air and are halved on the
  // ground, as for the Rame (rule 23.2); everyone else is the reverse (rule 8.23).
  // heavy: fields heavy-weapons troopers (rule 9.5); the Rame have none.
  terrans: { name: 'Terrans', pool: 9, aim: 2, recovery: 3, leaders: 2 / 10, alwaysInCommand: false, airDodge: false, heavy: true },
  orrin: { name: 'Orrin', pool: 12, aim: 2, recovery: 1, leaders: 3 / 7, alwaysInCommand: false, airDodge: false, heavy: true },
  vell: { name: 'Vell', pool: 6, aim: 4, recovery: 2, leaders: 0, alwaysInCommand: true, airDodge: true, heavy: false },
});

/** @typedef {keyof typeof FACTIONS} FactionKey */

/** A trooper's value: pool + Aim + Recovery (List's Specific Tactical Value). */
export function factionValue(/** @type {FactionKey} */ f) {
  const x = FACTIONS[f];
  return x.pool + x.aim + x.recovery;
}

/**
 * The Aim a trooper shoots with, overwatch included: doubled for heavy
 * weapons (rule 9.5). Jam and bomb accuracy use plain `aim`.
 */
export function fireAim(/** @type {Trooper} */ t) {
  return t.heavy ? 2 * t.aim : t.aim;
}

export const DEFAULTS = {
  width: 17,
  height: 25,
  terrain: 'some',          // 'open' | 'some' | 'dense'
  scenario: 'meeting',      // 'meeting' | 'assault'
  faction0: 'terrans',      // side 0 starts at the bottom
  faction1: 'terrans',      // side 1 starts at the top
  attacker: 0,              // Assault: which side attacks
  squad: 4,
  squad0: 0,                // tuning: side 0's squad size, overriding squad (0 = use squad)
  squad1: 0,                // tuning: side 1's squad size, overriding squad (0 = use squad)
  heavy0: 0,                // tuning: heavy-weapons troopers in side 0's squad (Terrans and Orrin only; not leaders)
  heavy1: 0,                // tuning: the same for side 1
  android0: 0,              // tuning: androids in side 0's squad (any faction; never leaders or heavy weapons)
  android1: 0,              // tuning: the same for side 1
  androidRecovery: 0,       // tuning: an android's Recovery (the original's: 0; its self-repairing androids: 1)
  coverScale: 1,            // tuning knob: multiplies every cover value
  stages: 2,                // stages per game-turn: 2 as in the original's Standard Game, or 1
  stageCap: 6,              // most points a trooper spends in one stage (two-stage turns)
  maxShot: 0,               // tuning knob: most points in one shot, 0 = no cap
  maxSpend: 0,              // tuning knob: most points one trooper spends in a game-turn, 0 = no cap
  overwatchRange: 6,
  launched: 1,              // launched weapons (guided bombs) on or off
  craters: 0,               // tuning (prototype): 1 = a bomb leaves a crater where it explodes, except on mountain, urban, lake or crater (rule 10.36)
  minLaunch: 3,             // fewest points a launch takes (rule 10.1)
  takeoff: 3,               // points to take off (rules 8.13, 8.25); landing is free
  surplusPct: 120,
  holdToWin: 2,
  turnLimit: 12,
  hexTerrain: 'urban',      // tuning: what victory hexes stand on: 'urban' | 'broken' | 'forest' | 'clear'
  combat: 'dice',           // damage on the 1977 tables: 'dice' (two dice) or 'mean' (each column's average, rounded; for tests)
  swarm: 1,                 // Killer Swarm (rule 23.1, our way, #100): 1 = three mutually adjacent Vell share dodge and can pool a shot; 0 = no swarms (tuning only: the browser always plays 1)
  command: 0,               // Command Communication (rule 16): 1 = troopers in command fire and launch first
  dodgeAimCap: 0,           // tuning knob: dodge counts at most this much per point (0 = full Aim)
  recoverWhenHit: 0,        // tuning knob: 1 = troopers recover even when hit (the original: only if not hit)
  leftoverDodge: 1,         // two-stage games: 1 = points a trooper leaves unspent in the second stage go into dodge (jam) automatically; 0 = they are wasted (#73)
  mirror: 1,                // tuning: 1 = terrain is a mirror image top to bottom; 0 = grown over the whole field
  mirrorHexes: 1,           // tuning: 1 = Meeting victory hexes are a mirror image; 0 = three anywhere in the centre band
  airHold: 0,               // tuning: who takes and holds a victory hex from the air: 0 = nobody (the ground only), 1 = any flyer, 2 = Vell flyers only
  startAir: 1,              // 1 = the Vell (whose dodge is full only in the air) deploy flying; 0 = everyone on the ground
  swarmPool: 1,             // tuning, with swarms on: 1 = swarm shots allowed (rule 23.12, our way); 0 = shared dodge only
  airHalfTurn: 0,           // tuning: 1 = a Terran or Orrin that flew in the first stage dodges at half strength all game-turn (rule 8.23, read per game-turn); 0 = per stage
  seed: 1,
  dice: -1,                 // the dice seed, rolled from once the map is built; -1 = the dice go on from the map seed
};

/** @typedef {typeof DEFAULTS} Params */

/**
 * @typedef {Object} Trooper
 * @property {number} id
 * @property {number} side      0 or 1
 * @property {FactionKey} faction
 * @property {number} pool
 * @property {number} aim
 * @property {number} recovery
 * @property {number} cell
 * @property {boolean} air     flying at Nap of Earth, rather than on the ground
 * @property {number} shock
 * @property {boolean} down
 * @property {boolean} dugIn    Assault defenders until they leave their zone
 * @property {boolean} leader   a leader: always in command, and keeps nearby troopers in command
 * @property {boolean} heavy    heavy weapons: shoots at double Aim, never launches (rule 9.5; our rule: no bombs)
 * @property {boolean} [android]  an android (rule 22): its faction's pool and Aim, but `androidRecovery` (0) to recover, and never in a swarm
 * @property {number} spent    points already spent this game-turn (in its first stage)
 * @property {boolean} [flew]  spent some of this game-turn's first stage in the air (set only with airHalfTurn)
 */

/**
 * One trooper's orders for a turn. Missing orders mean "do nothing".
 * @typedef {Object} Order
 * @property {number[]} path    cells to step through, not including the start
 * @property {number} target    id of the trooper to shoot, or -1
 * @property {number} fire      points in the shot
 * @property {number} dodge
 * @property {number} overwatch
 * @property {number} [launch]    points put into launching a guided bomb (0 = none)
 * @property {number} [launchAt]  the cell it's aimed at, or -1
 * @property {boolean} [air]     the height to end the stage at: true = in the air (missing = where it is now)
 * @property {number} [swarmLead]  a swarm shot: the id of the Vell leading it (itself, if it leads), or -1 / missing for none
 * @property {number} [moveCost]  set while resolving: points the move costs, take-off included (for the movement defence)
 * @property {boolean} [halfDodge]  set while resolving: its dodge counts half this stage
 */

/**
 * @typedef {Object} Shot
 * @property {'fire'|'overwatch'|'blast'} kind
 * @property {number} from       trooper id
 * @property {number} to         trooper id
 * @property {number} attack
 * @property {number} defence
 * @property {number} shock      0 on a miss
 * @property {boolean} miss      attack < defence
 * @property {number} shockBefore  target's shock at the start of the turn
 * @property {number} step       movement step for overwatch, -1 for fire, -2 for a blast
 * @property {number} roll       the two-dice roll, 2-12; 0 when no dice were rolled
 * @property {boolean} stun      a blast that stunned (no shock, but no recovery either)
 */

/**
 * What happened in a turn, for playback and stats.
 * @typedef {Object} TurnEvents
 * @property {number} turn
 * @property {number} stage    1 or 2 (always 1 with one-stage turns)
 * @property {Shot[]} shots
 * @property {{id: number, from: number, to: number}[][]} steps
 * @property {{id: number, step: number}[]} blocked
 * @property {number[]} pinned
 * @property {{id: number, step: number}[]} downs   step -1 = fire phase
 * @property {{id: number, amount: number}[]} recovered
 * @property {{cell: number, from: number, to: number}[]} captures
 * @property {{from: number, aimed: number, landed: number, sd: number, die: number}[]} launches  landed -1 = off the map; die = the scatter roll, 1-6, or 0 if it needed none
 * @property {number[]} craters   cells a blast turned into craters this stage (rule 10.36; only with the craters parameter)
 * @property {number[]} stunned   troopers stunned by a blast (no recovery this stage)
 * @property {number[]} takeoffs  troopers that left the ground as movement began (to fly a path)
 * @property {{id: number, air: boolean}[]} heights  heights changed as movement ended: landings, and take-offs in place
 */

/**
 * @typedef {Object} Victory
 * @property {number} cell
 * @property {number} owner  0, 1 or -1 (neutral)
 */

/**
 * @typedef {Object} Game
 * @property {Params} params
 * @property {Grid} grid
 * @property {Rng} rng
 * @property {Uint8Array} terrain
 * @property {Trooper[]} troopers   indexed by id; downed troopers stay in the list
 * @property {Victory[]} victory
 * @property {number} turn          the game-turn being played, from 1
 * @property {number} stage         the stage about to be played: 1, or 2 with two-stage turns
 * @property {number} winner        -1 while playing, 0, 1 or DRAW
 * @property {number} defender      Assault: the defending side, else -1
 * @property {TurnEvents|null} last
 */

/**
 * Explicit layout, for tests and hand-made maps. Terrain defaults to open.
 * @typedef {Object} Layout
 * @property {[number, number][]} [terrain]   [cell, type] pairs
 * @property {{side: number, cell: number, faction?: FactionKey, shock?: number, dugIn?: boolean, leader?: boolean, heavy?: boolean, android?: boolean, air?: boolean}[]} troopers
 * @property {Victory[]} [victory]
 */

/**
 * @param {Partial<Params>} [overrides]
 * @param {Layout} [layout]
 * @returns {Game}
 */
export function createGame(overrides = {}, layout) {
  /** @type {Params} */
  const params = { ...DEFAULTS, ...overrides };
  if (!(params.faction0 in FACTIONS) || !(params.faction1 in FACTIONS)) {
    throw new Error(`unknown faction: ${params.faction0} / ${params.faction1}`);
  }
  params.height |= 1; // odd, so the centre row is the mirror line
  const grid = createGrid(params.width, params.height);
  /** @type {Game} */
  const game = {
    params, grid,
    rng: createRng(params.seed),
    terrain: new Uint8Array(grid.N),
    troopers: [],
    victory: [],
    turn: 1,
    stage: 1,
    winner: -1,
    defender: params.scenario === 'assault' ? 1 - params.attacker : -1,
    last: null,
  };
  if (layout) {
    for (const [cell, type] of layout.terrain ?? []) game.terrain[cell] = type;
    for (const t of layout.troopers) {
      const tr = addTrooper(game, t.side, t.faction ?? sideFaction(game, t.side), t.cell);
      tr.shock = t.shock ?? 0;
      tr.dugIn = t.dugIn ?? false;
      tr.leader = t.leader ?? false;
      tr.heavy = t.heavy ?? false;
      if (t.android) makeAndroid(game, tr);
      tr.air = t.air ?? false;
    }
    game.victory = (layout.victory ?? []).map((v) => ({ ...v }));
  } else {
    generate(game);
  }
  if (params.dice >= 0) game.rng = createRng(params.dice);
  return game;
}

/** @returns {FactionKey} */
function sideFaction(/** @type {Game} */ game, /** @type {number} */ side) {
  return /** @type {FactionKey} */ (side === 0 ? game.params.faction0 : game.params.faction1);
}

/**
 * @param {Game} game @param {number} side @param {FactionKey} faction @param {number} cell
 */
function addTrooper(game, side, faction, cell) {
  const f = FACTIONS[faction];
  /** @type {Trooper} */
  const t = {
    id: game.troopers.length, side, faction,
    pool: f.pool, aim: f.aim, recovery: f.recovery,
    cell, air: false, shock: 0, down: false, dugIn: false, spent: 0, leader: false, heavy: false, flew: false,
  };
  game.troopers.push(t);
  return t;
}

/** Turn a trooper into an android (rule 22): same pool and Aim, but it recovers `androidRecovery` (0 by default). */
function makeAndroid(/** @type {Game} */ game, /** @type {Trooper} */ t) {
  t.android = true;
  t.recovery = game.params.androidRecovery;
}

/** Is a cell in a side's deployment zone (the three rows along its edge)? */
export function inZone(/** @type {Game} */ game, /** @type {number} */ side, /** @type {number} */ cell) {
  const row = rowOf(game.grid, cell);
  return side === 0 ? row >= game.grid.H - 3 : row <= 2;
}

/** How many troopers each side fields. */
export function squadSizes(/** @type {Params} */ p) {
  if (p.scenario !== 'assault') return [p.squad0 || p.squad, p.squad1 || p.squad];
  const att = p.attacker, def = 1 - att;
  const fa = /** @type {FactionKey} */ (att === 0 ? p.faction0 : p.faction1);
  const fd = /** @type {FactionKey} */ (def === 0 ? p.faction0 : p.faction1);
  // fewest attackers whose total value is at least surplusPct% of the defender's
  const need = p.surplusPct * p.squad * factionValue(fd);
  const per = 100 * factionValue(fa);
  const n = Math.floor((need + per - 1) / per);
  const sizes = [0, 0];
  sizes[att] = n;
  sizes[def] = p.squad;
  return sizes;
}

// ---- Map generation ----

/**
 * How much of the map each terrain covers, in thousandths, by the Terrain
 * setting. "Some" is the original map's mix, measured from the map by the
 * terrain chart's colours: about 76% clear, 11% forest, 9% broken, 4.5%
 * mountain and 2% lake, with buildings (urban) on about 1.5%. Urban
 * includes the victory hexes, which are always buildings.
 */
export const TERRAIN_MIX = {
  open: { forest: 55, broken: 45, mountain: 20, lake: 10, urban: 10 },
  some: { forest: 110, broken: 90, mountain: 45, lake: 20, urban: 15 },
  dense: { forest: 170, broken: 135, mountain: 70, lake: 25, urban: 20 },
};

/** @param {Game} game */
function generate(game) {
  const { grid, params } = game;
  const vcols = [Math.round((grid.W - 1) / 6), (grid.W - 1) >> 1, grid.W - 1 - Math.round((grid.W - 1) / 6)];
  const vcells = params.scenario === 'assault'
    ? vcols.map((c) => cellAt(grid, c, game.defender === 1 ? 4 : grid.H - 5))
    : placeVictory(game);
  growTerrain(game, vcells);
  game.victory = vcells.map((cell) => ({ cell, owner: game.defender }));

  const sizes = squadSizes(params);
  for (const side of [0, 1]) {
    const row = startRow(grid, side);
    const n = sizes[side];
    const stack = 1;
    const spots = Math.ceil(n / stack);
    for (let k = 0; k < n; k++) {
      const spot = Math.floor(k / stack);
      const col = Math.min(grid.W - 1, Math.floor(((2 * spot + 1) * grid.W) / (2 * spots)));
      const t = addTrooper(game, side, sideFaction(game, side), cellAt(grid, col, row));
      // Assault defenders start dug in, on the ground, whoever they are.
      t.air = !!params.startAir && FACTIONS[t.faction].airDodge && side !== game.defender;
      t.dugIn = side === game.defender;
    }
    // Leaders, spread across the line.
    const squad = game.troopers.filter((t) => t.side === side);
    const rate = FACTIONS[sideFaction(game, side)].leaders;
    const k = rate > 0 ? Math.max(1, Math.round(n * rate)) : 0;
    for (let j = 0; j < k; j++) squad[Math.floor(((2 * j + 1) * n) / (2 * k))].leader = true;
    // Heavy weapons, spread across the rest.
    if (FACTIONS[sideFaction(game, side)].heavy) {
      const rest = squad.filter((t) => !t.leader);
      const h = Math.min(rest.length, side ? params.heavy1 : params.heavy0);
      for (let j = 0; j < h; j++) rest[Math.floor(((2 * j + 1) * rest.length) / (2 * h))].heavy = true;
    }
    // Androids, spread across what's left: never leaders (rule 22.13) and never heavy weapons.
    const plain = squad.filter((t) => !t.leader && !t.heavy);
    const a = Math.min(plain.length, side ? params.android1 : params.android0);
    for (let j = 0; j < a; j++) makeAndroid(game, plain[Math.floor(((2 * j + 1) * plain.length) / (2 * a))]);
  }
}

/** The row a side's troopers start on: one in from its own edge. */
export function startRow(/** @type {Grid} */ grid, /** @type {number} */ side) {
  return side === 0 ? grid.H - 2 : 1;
}

/** Rows either side of the centre that a Meeting pair of victory hexes may sit in. */
export const VICTORY_BAND = 3;
/** Closest two Meeting victory hexes may be. */
export const VICTORY_SPACING = 3;
/** Chance, in quarters, that a Meeting game puts all three hexes on the centre row. */
export const VICTORY_LINE_CHANCE = 1;

/**
 * Three random Meeting victory hexes that keep the map a mirror image, so
 * neither side is favoured. Usually one on the centre row and a mirror pair
 * (2 or 3 rows either side of it, both in one random column); otherwise all
 * three on the centre row. Columns are random, and no two hexes are closer
 * than VICTORY_SPACING.
 * @param {Game} game
 * @returns {number[]}
 */
function placeVictory(game) {
  const { grid, rng } = game;
  const mid = (grid.H - 1) >> 1;
  const apart = (/** @type {number} */ c, /** @type {number[]} */ taken) =>
    taken.every((t) => hexDist(grid, c, t) >= VICTORY_SPACING);
  if (!game.params.mirrorHexes) {
    // Tuning: three anywhere in the centre band, with no matching at all.
    /** @type {number[]} */
    const cells = [];
    while (cells.length < 3) {
      const c = cellAt(grid, rng.int(grid.W), mid - VICTORY_BAND + rng.int(2 * VICTORY_BAND + 1));
      if (apart(c, cells)) cells.push(c);
    }
    return cells;
  }
  const line = rng.int(4) < VICTORY_LINE_CHANCE;
  for (;;) {
    if (line) {
      /** @type {number[]} */
      const cells = [];
      while (cells.length < 3) {
        const c = cellAt(grid, rng.int(grid.W), mid);
        if (apart(c, cells)) cells.push(c);
        else if (cells.length && rng.int(8) === 0) cells.length = 0; // start over if boxed in
      }
      return cells;
    }
    const e = cellAt(grid, rng.int(grid.W), mid);
    const off = 2 + rng.int(VICTORY_BAND - 1);
    const a = cellAt(grid, rng.int(grid.W), mid - off);
    if (apart(a, [e])) return [e, a, reflect(grid, a)];
  }
}

/**
 * Terrain as on the original map: a few large forests, medium patches of
 * broken ground with mountains in them or against them, zero to two lakes,
 * and buildings standing alone, one hex each, never next to another. Each
 * victory hex is a building (a base), wherever it falls. Everything is
 * grown in the top half (centre row included, deployment rows left clear)
 * and then mirrored, so the map is symmetric top to bottom. With the
 * `mirror` tuning parameter at 0 it's grown over the whole field instead,
 * with twice as many clumps, so the mix comes out the same.
 * @param {Game} game @param {number[]} vcells
 */
function growTerrain(game, vcells) {
  const { grid, params, rng, terrain } = game;
  const mid = (grid.H - 1) >> 1;
  const mirror = !!params.mirror;
  const halves = mirror ? 1 : 2;
  const mix = TERRAIN_MIX[/** @type {keyof typeof TERRAIN_MIX} */ (params.terrain)] ?? TERRAIN_MIX.some;
  // Cells of each type to grow (in the top half when mirrored), so the whole map comes out at the mix.
  const want = (/** @type {number} */ k) => Math.round((k * grid.N * halves) / 2000);
  /** How many clumps: `base` plus up to `spread` - 1 more, for each half grown. */
  const clumps = (/** @type {number} */ base, /** @type {number} */ spread) => {
    let n = 0;
    for (let h = 0; h < halves; h++) n += base + rng.int(spread);
    return n;
  };
  const inHalf = (/** @type {number} */ c) => { const r = rowOf(grid, c); return r >= 3 && r <= (mirror ? mid : grid.H - 4); };
  const nbrs = (/** @type {number} */ c) => {
    const out = [];
    for (let d = 0; d < 6; d++) { const n = grid.nbr[c * 6 + d]; if (n >= 0) out.push(n); }
    return out;
  };
  const touches = (/** @type {number} */ c, /** @type {number[]} */ types) => nbrs(c).some((n) => types.includes(terrain[n]));
  /** A random cell in the top half of one of the `from` types meeting a test, or -1. */
  const pick = (/** @type {(c: number) => boolean} */ ok, from = [CLEAR]) => {
    const cands = [];
    for (let c = 0; c < grid.N; c++) if (inHalf(c) && from.includes(terrain[c]) && ok(c)) cands.push(c);
    return cands.length ? cands[rng.int(cands.length)] : -1;
  };
  /**
   * Grow a clump of `type` from `seed` over cells of the `over` types,
   * `size` cells big, preferring cells with more of the clump round them,
   * so it comes out round rather than stringy. Returns how many cells it took.
   */
  const grow = (/** @type {number} */ seed, /** @type {number} */ type, /** @type {number} */ size, over = [CLEAR]) => {
    if (seed < 0) return 0;
    const mine = new Uint8Array(grid.N);
    terrain[seed] = type;
    mine[seed] = 1;
    let n = 1;
    while (n < size) {
      /** @type {number[]} */
      const frontier = [];
      const weights = [];
      let total = 0;
      for (let c = 0; c < grid.N; c++) {
        if (!inHalf(c) || !over.includes(terrain[c]) || mine[c]) continue;
        let k = 0;
        for (const x of nbrs(c)) k += mine[x];
        if (!k) continue;
        // only cells next to this clump; k*k keeps it compact
        frontier.push(c);
        weights.push(k * k);
        total += k * k;
      }
      if (!frontier.length) break;
      let roll = rng.int(total);
      let i = 0;
      while (roll >= weights[i]) roll -= weights[i++];
      terrain[frontier[i]] = type;
      mine[frontier[i]] = 1;
      n++;
    }
    return n;
  };
  /** Split `total` cells into `parts` random clumps of at least `min`. */
  const split = (/** @type {number} */ total, /** @type {number} */ parts, min = 2) => {
    if (parts <= 0 || total <= 0) return [];
    const cuts = Array.from({ length: parts }, () => 1 + rng.int(3));
    const sum = cuts.reduce((x, y) => x + y, 0);
    return cuts.map((c) => Math.max(min, Math.round((total * c) / sum)));
  };

  terrain.fill(CLEAR);
  // The bases first, so nothing grows over them.
  const ht = { clear: CLEAR, broken: BROKEN, forest: FOREST, urban: URBAN }[/** @type {'clear'|'broken'|'forest'|'urban'} */ (params.hexTerrain)] ?? URBAN;
  const bases = [...new Set(vcells.map((c) => (mirror && rowOf(grid, c) > mid ? reflect(grid, c) : c)))];
  for (const c of bases) terrain[c] = ht;
  // A few large forests.
  for (const size of split(want(mix.forest), clumps(2, 2), 4)) grow(pick(() => true), FOREST, size);
  // Medium patches of broken ground (with extra for the mountains that grow over some of it)...
  for (const size of split(want(mix.broken + mix.mountain / 2), clumps(3, 2), 3)) grow(pick(() => true), BROKEN, size);
  // ...with mountains in them or against them, over broken ground or clear.
  for (const size of split(want(mix.mountain), clumps(1, 2))) {
    grow(pick((x) => terrain[x] === BROKEN || touches(x, [BROKEN]), [CLEAR, BROKEN]), MOUNTAIN, size, [CLEAR, BROKEN]);
  }
  // Zero to two lakes, in open ground: one on the centre row (its own
  // mirror image) or a mirrored pair. A quarter of maps have none, so the
  // others' lakes are bigger to make up the mix, and a centre lake bigger again.
  // Unmirrored, the same odds: none, one big lake anywhere, or two.
  const lakes = rng.int(4);
  if (lakes > 0) {
    const centre = lakes === 1;
    const open = (/** @type {number} */ x) => !touches(x, [URBAN, BROKEN, MOUNTAIN, FOREST]) && (!centre || !mirror || rowOf(grid, x) === mid);
    if (mirror) grow(pick(open), LAKE, Math.max(2, Math.round(want(mix.lake) * (centre ? 2 : 1.4))));
    else for (let k = centre ? 1 : 2; k > 0; k--) grow(pick(open), LAKE, Math.max(2, Math.round(want(mix.lake) * (centre ? 1 : 0.7))));
  }
  // Buildings, one hex each, never next to another (the bases count), on
  // clear or broken ground. A building on the centre row is its own mirror
  // image and counts once.
  let urban = want(mix.urban) - bases.length;
  for (let tries = 0; urban > 0 && tries < 200; tries++) {
    const c = pick((x) => !touches(x, [URBAN]), [CLEAR, BROKEN]);
    if (c < 0) break;
    terrain[c] = URBAN;
    urban--;
  }
  if (mirror) {
    for (let i = 0; i < grid.N; i++) {
      if (rowOf(grid, i) > mid) terrain[i] = terrain[reflect(grid, i)];
    }
  }
  for (const v of vcells) terrain[v] = ht;
}

// ---- Queries ----

/** Usable task points this turn. */
export function usable(/** @type {Trooper} */ t) {
  return t.pool - t.shock;
}

/**
 * Points a trooper can spend in the stage being plotted. With two-stage
 * turns (the original's rules 15.21-15.24), that's its usable points less
 * whatever it spent in the first stage, and never more than six in one
 * stage. Points it can't spend still count towards staying power, since
 * shock comes out of the pool.
 * @param {Game} game @param {Trooper} t
 */
export function spendable(game, t) {
  const p = game.params;
  const two = p.stages === 2;
  let room = usable(t) - (two ? t.spent : 0);
  if (two) room = Math.min(room, p.stageCap);
  if (p.maxSpend > 0) room = Math.min(room, p.maxSpend - (two ? t.spent : 0));
  return Math.max(0, room);
}

/** Troopers still in the game. */
export function living(/** @type {Game} */ game, side = -1) {
  return game.troopers.filter((t) => !t.down && (side < 0 || t.side === side));
}

/** Every living trooper in a cell (more than one only for a Vell swarm). */
export function occupants(/** @type {Game} */ game, /** @type {number} */ cell) {
  return game.troopers.filter((t) => !t.down && t.cell === cell);
}

/**
 * Can these troopers share one cell? Only one trooper can: nobody stacks
 * (the Vell's swarms are neighbours, not a stack; #100).
 * @param {Game} game @param {Trooper[]} group
 */
export function canShare(game, group) {
  return group.length <= 1;
}

// ---- Swarms (#100) ----
// With swarms on, three living Vell of one side whose cells all touch each
// other (a triangle; heights don't matter) are a swarm. A Vell can be in
// more than one (four in a diamond make two). Who is in a swarm is decided
// by where everyone is at that moment: where they started the stage for
// fire, where they are for overwatch, where they ended for bombs.

/** Can this trooper be in a swarm at all? */
export function swarms(/** @type {Game} */ game, /** @type {Trooper} */ t) {
  return !!game.params.swarm && !t.down && !t.android && !!FACTIONS[t.faction].alwaysInCommand;
}

/**
 * The swarms (each three troopers, in id order) that `t` is in, with
 * everyone where `cellOf` puts them (default: where they are now).
 * @param {Game} game @param {Trooper} t @param {(m: Trooper) => number} [cellOf]
 * @returns {Trooper[][]}
 */
export function swarmsOf(game, t, cellOf = (m) => m.cell) {
  if (!swarms(game, t)) return [];
  const g = game.grid;
  const c = cellOf(t);
  const near = game.troopers.filter((m) => m.id !== t.id && m.side === t.side && swarms(game, m) && hexDist(g, cellOf(m), c) === 1);
  /** @type {Trooper[][]} */
  const out = [];
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      if (hexDist(g, cellOf(near[i]), cellOf(near[j])) === 1) out.push([t, near[i], near[j]].sort((a, b) => a.id - b.id));
    }
  }
  return out;
}

/**
 * The dodge `t` defends with against fire: in a swarm, the swarm's total
 * (every member's own dodge value, added up; the best swarm, if it's in two),
 * else its own. `dodgeOf` gives a trooper's own dodge value.
 * @param {Game} game @param {Trooper} t @param {(m: Trooper) => number} dodgeOf @param {(m: Trooper) => number} [cellOf]
 */
export function swarmDodge(game, t, dodgeOf, cellOf) {
  let best = dodgeOf(t);
  for (const sw of swarmsOf(game, t, cellOf)) best = Math.max(best, sw.reduce((a, m) => a + dodgeOf(m), 0));
  return best;
}

/**
 * Countermeasures against a bomb whose blast reaches these troopers (rule
 * 10.14): everyone's own dodge, counting each trooper once, and for any of
 * them in a swarm, every member of the swarm, wherever it is (#100).
 * @param {Game} game @param {Trooper[]} inBlast @param {(m: Trooper) => number} dodgeOf
 */
export function blastCM(game, inBlast, dodgeOf) {
  const all = new Set(inBlast);
  for (const t of inBlast) for (const sw of swarmsOf(game, t)) for (const m of sw) all.add(m);
  let cm = 0;
  for (const m of all) cm += dodgeOf(m);
  return cm;
}

/** The living trooper in a cell, or null. */
export function occupant(/** @type {Game} */ game, /** @type {number} */ cell) {
  for (const t of game.troopers) if (!t.down && t.cell === cell) return t;
  return null;
}

/** Cost to walk from one cell into a neighbouring one: the terrain value of the cell entered (rule 8.11). */
export function enterCost(/** @type {Game} */ game, /** @type {number} */ from, /** @type {number} */ to) {
  return TERRAIN_VALUE[game.terrain[to]];
}

/** Walking cost of a path starting from `start`; Infinity if it's not a path of neighbouring cells. */
export function pathCost(/** @type {Game} */ game, /** @type {number} */ start, /** @type {number[]} */ path) {
  let cost = 0, at = start;
  for (const c of path) {
    if (c < 0 || c >= game.grid.N || !isNeighbour(game, at, c)) return Infinity;
    cost += enterCost(game, at, c);
    at = c;
  }
  return cost;
}

/** Points to fly `cells` cells: half a point a cell, rounded up, whatever the terrain (rule 8.21), plus a take-off from the ground. */
export function flyCost(/** @type {Params} */ p, /** @type {number} */ cells, /** @type {boolean} */ takeoff) {
  return (takeoff ? p.takeoff : 0) + ((cells + 1) >> 1);
}

/**
 * Points a move costs: starting at `start` at height `fromAir`, along
 * `path`, ending at height `toAir`. A move is airborne if it starts or ends
 * in the air (take off and fly, fly, or fly and land); otherwise it's a
 * walk. Infinity if the path isn't a path of neighbouring cells.
 * @param {Game} game @param {number} start @param {boolean} fromAir @param {number[]} path @param {boolean} toAir
 */
export function moveCost(game, start, fromAir, path, toAir) {
  if (!fromAir && !toAir) return pathCost(game, start, path);
  let at = start;
  for (const c of path) {
    if (c < 0 || c >= game.grid.N || !isNeighbour(game, at, c)) return Infinity;
    at = c;
  }
  return flyCost(game.params, path.length, !fromAir);
}

/** The height a trooper ends the stage at under these orders. */
export function endAir(/** @type {Trooper} */ t, /** @type {Order|null|undefined} */ order) {
  return order?.air ?? t.air;
}

/** What a trooper's orders cost to move, take-off included. */
export function orderMoveCost(/** @type {Game} */ game, /** @type {Trooper} */ t, /** @type {Order} */ order) {
  return moveCost(game, t.cell, t.air, order.path, endAir(t, order));
}

/**
 * Does a trooper's dodge count half this stage? Terrans and Orrin dodge at
 * half strength if they spend any of the stage in the air (rule 8.23); the
 * Vell, the reverse, if they spend any of it on the ground (rule 23.2).
 * With the airHalfTurn tuning parameter, Terrans and Orrin that flew in the
 * first stage stay halved in the second (`t.flew`), as 8.23 reads per
 * game-turn; the Vell keep the per-stage rule.
 * @param {Trooper} t @param {Order|null|undefined} order
 */
export function halfDodge(t, order) {
  const end = endAir(t, order);
  return FACTIONS[t.faction].airDodge ? !t.air || !end : t.air || end || !!t.flew;
}

function isNeighbour(/** @type {Game} */ game, /** @type {number} */ a, /** @type {number} */ b) {
  for (let d = 0; d < 6; d++) if (game.grid.nbr[a * 6 + d] === b) return true;
  return false;
}

/**
 * Line of sight between two cells, with the height of whoever is at each
 * end (see RULES.md, "Line of sight"). Mountains and towns block it always;
 * forest blocks it unless both ends are in the air. It's the same both ways.
 * @param {Game} game @param {number} a @param {number} b
 */
export function los(game, a, b, airA = false, airB = false) {
  const high = airA && airB;
  /** @param {number} c */
  const blocks = (c) => {
    if (c < 0) return false;
    const t = game.terrain[c];
    return t === MOUNTAIN || t === URBAN || (t === FOREST && !high);
  };
  const pairs = linePairs(game.grid, a, b);
  for (let i = 1; i < pairs.length - 1; i++) {
    const [c1, c2] = pairs[i];
    if (c1 === c2 ? blocks(c1) : blocks(c1) && blocks(c2)) return false;
  }
  return true;
}

/**
 * Defence of `target` against a shot from `fromCell`, given its orders.
 * @param {Game} game @param {Trooper} target @param {number} fromCell
 * @param {Order|undefined|null} order  the target's orders this turn
 */
export function defenceOf(game, target, fromCell, order) {
  const dist = hexDist(game.grid, fromCell, target.cell);
  // Rule 9.62: range attenuation is 1 for every ten hexes or part of ten,
  // and the movement effect is 1 per point plotted to be spent moving
  // (taking off counts: rule 8.0 counts changing height as movement).
  let move = 0;
  if (order) {
    move = order.moveCost ?? orderMoveCost(game, target, order);
    if (move === Infinity) move = order.path.length;
  }
  return coverValue(game, target.cell, target.air)
    + Math.ceil(dist / 10)
    + move
    + dodgeValue(game, target, order?.dodge ?? 0, order?.halfDodge ?? halfDodge(target, order))
    + (target.dugIn ? 1 : 0);
}

// ---- The 1977 results tables ----
// Transcribed from the StarSoldier charts (rules 26.1, 26.2 and 10.4).

/** Chance of each two-dice total, indexed by total (2-12), in 36ths. */
const TWO_DICE = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];

/**
 * 26.1 Standard Game Fire Combat: points lost, by two-dice roll (rows 2-12)
 * and attack differential (+1 to +9; more than +9 counts as +9).
 */
export const FIRE_CRT = [
  [8, 10, 12, 12, 12, 12, 12, 12, 12],
  [6, 8, 10, 12, 12, 12, 12, 12, 12],
  [4, 6, 8, 10, 11, 12, 12, 12, 12],
  [2, 4, 6, 7, 8, 9, 10, 11, 12],
  [1, 3, 5, 6, 7, 8, 9, 10, 11],
  [0, 2, 4, 5, 6, 7, 8, 9, 10],
  [0, 1, 3, 4, 5, 6, 7, 8, 9],
  [0, 0, 2, 3, 4, 5, 6, 7, 8],
  [0, 0, 1, 2, 3, 4, 5, 6, 7],
  [0, 0, 0, 1, 2, 2, 3, 3, 3],
  [0, 0, 0, 0, 0, 0, 0, 0, 0],
];

/** Stun on the launched weapons table. */
const S = -1;

/**
 * 26.2 Standard Game Launched Weapons: points lost (S = stunned), by
 * two-dice roll (rows 2-12) and odds (1-5, 6-10, 11-15, 16-20, 21-25, 26+ to 1).
 */
export const LW_CRT = [
  [6, 8, 10, 12, 12, 12],
  [4, 6, 8, 11, 12, 12],
  [2, 4, 6, 8, 10, 12],
  [1, 3, 5, 7, 9, 11],
  [S, 2, 4, 6, 8, 10],
  [S, 1, 3, 5, 7, 9],
  [0, S, 2, 4, 6, 8],
  [0, S, 1, 3, 5, 7],
  [0, 0, S, 2, 3, 3],
  [0, 0, 0, S, S, S],
  [0, 0, 0, 0, 0, 0],
];

/**
 * 10.4 Scatter: for a negative scatter differential (columns -1 to -6 or
 * less) and a die roll (rows 1-6), how many hexes a guided bomb scatters.
 * 0 = it lands where it was aimed.
 */
export const SCATTER_TABLE = [
  [0, 0, 0, 0, 0, 1],
  [0, 0, 0, 0, 1, 1],
  [0, 0, 1, 1, 1, 2],
  [0, 1, 1, 1, 2, 2],
  [1, 1, 1, 2, 2, 3],
  [1, 2, 2, 2, 3, 3],
];

/** Average of a table column over two dice, counting stuns as no loss. */
function columnMean(/** @type {number[][]} */ table, /** @type {number} */ col) {
  let sum = 0;
  for (let roll = 2; roll <= 12; roll++) sum += TWO_DICE[roll] * Math.max(0, table[roll - 2][col]);
  return sum / 36;
}
const FIRE_MEAN = FIRE_CRT[0].map((_, c) => columnMean(FIRE_CRT, c));
const LW_MEAN = LW_CRT[0].map((_, c) => columnMean(LW_CRT, c));

/** Two dice, from the game's RNG. */
function roll2d6(/** @type {Game} */ game) {
  return game.rng.int(6) + game.rng.int(6) + 2;
}

/**
 * Points a shot takes on the 1977 fire table (26.1). A miss is a shot that
 * can't hurt: a differential under +1.
 * @param {Game} game @param {number} attack @param {number} defence
 * @returns {{shock: number, miss: boolean, roll: number}}  roll: the two dice, or 0 if none were rolled
 */
export function fireLoss(game, attack, defence) {
  const p = game.params;
  const diff = attack - defence;
  if (diff < 1) return { shock: 0, miss: true, roll: 0 };
  const col = Math.min(diff, 9) - 1;
  if (p.combat === 'dice') {
    const roll = roll2d6(game);
    return { shock: FIRE_CRT[roll - 2][col], miss: false, roll };
  }
  return { shock: Math.round(FIRE_MEAN[col]), miss: false, roll: 0 };
}

/**
 * The shock a shot can be expected to take, before any dice: what the CPU
 * and the preview go by.
 * @param {Params} p @param {number} attack @param {number} defence
 */
export function meanFireShock(p, attack, defence) {
  const diff = attack - defence;
  if (diff < 1) return 0;
  const m = FIRE_MEAN[Math.min(diff, 9) - 1];
  return p.combat === 'mean' ? Math.round(m) : m;
}

/**
 * The preview from RULES.md: shock if the target neither dodges nor moves,
 * and the dodge points that would cancel the shot completely.
 * @param {Game} game @param {Trooper} shooter @param {Trooper} target @param {number} points
 */
export function preview(game, shooter, target, points) {
  const attack = points * fireAim(shooter);
  const still = defenceOf(game, target, shooter.cell, null);
  const shock = meanFireShock(game.params, attack, still);
  return { attack, defence: still, shock, cancel: cancelDodge(attack, still, target.aim) };
}

/**
 * Dodge points (at the target's Aim) that would leave a shot unable to
 * hurt: a differential under +1 on the table.
 * @param {number} attack @param {number} defence @param {number} aim
 */
export function cancelDodge(attack, defence, aim) {
  return attack <= defence ? 0 : Math.ceil((attack - defence) / aim);
}

/**
 * Is a trooper in command (rule 16.0)? Leaders always are, and so are
 * factions that are always in command (the Vell, after the Rame). Anyone
 * else is if the terrain value of its cell plus the range rating to the
 * nearest friendly leader (1 per 5 cells) is no more than its current
 * points. With no leader left, nobody else is.
 * @param {Game} game @param {Trooper} t
 */
export function inCommand(game, t) {
  if (t.leader || FACTIONS[t.faction].alwaysInCommand) return true;
  let best = Infinity;
  for (const l of game.troopers) {
    if (l.down || !l.leader || l.side !== t.side) continue;
    best = Math.min(best, Math.ceil(hexDist(game.grid, t.cell, l.cell) / 5));
  }
  return terrainValue(game, t.cell, t.air) + best <= usable(t);
}

// ---- Launched weapons ----

/** Blast strength by distance from where a bomb explodes (rule 10.3). */
export const BLAST = [30, 15, 5];

/**
 * The cells a blast reaches: where it explodes, plus every cell within two
 * points of movement at the terrain's walking cost (rule 10.3), so it
 * spreads into clear and broken ground but not into forest or towns next
 * door. A ground-level blast reaches both heights (rule 10.34).
 * @param {Game} game @param {number} at
 * @returns {{cell: number, dist: number}[]}
 */
export function blastCells(game, at) {
  const out = [{ cell: at, dist: 0 }];
  const best = new Map([[at, 0]]);
  const frontier = [{ cell: at, cost: 0 }];
  while (frontier.length) {
    const { cell, cost } = /** @type {{cell: number, cost: number}} */ (frontier.shift());
    for (let d = 0; d < 6; d++) {
      const n = game.grid.nbr[cell * 6 + d];
      if (n < 0) continue;
      const c = cost + TERRAIN_VALUE[game.terrain[n]];
      if (c > 2 || (best.get(n) ?? Infinity) <= c) continue;
      if (!best.has(n)) out.push({ cell: n, dist: hexDist(game.grid, at, n) });
      best.set(n, c);
      frontier.push({ cell: n, cost: c });
    }
  }
  return out;
}

/** The odds column (0-5) on the launched weapons table, or -1 for under 1 to 1. */
function lwColumn(/** @type {number} */ odds) {
  if (odds < 1) return -1;
  return Math.min(5, Math.floor((Math.floor(odds) - 1) / 5));
}

/**
 * Points a blast of the given strength takes from a trooper in `cell` at
 * height `air`, and whether it's stunned, by the game's combat setting. The
 * odds are the strength over the cell's terrain value (rule 10.3).
 * - dice: the 1977 table, two dice.
 * - mean: the table column's average, rounded; no stuns.
 * @param {Game} game @param {number} blast @param {number} cell @param {boolean} [air]
 * @returns {{shock: number, stun: boolean, roll: number}}  roll: the two dice, or 0 if none were rolled
 */
export function blastLoss(game, blast, cell, air = false) {
  const p = game.params;
  const odds = blast / terrainValue(game, cell, air);
  const col = lwColumn(odds);
  if (col < 0) return { shock: 0, stun: false, roll: 0 };
  if (p.combat === 'mean') return { shock: Math.round(LW_MEAN[col]), stun: false, roll: 0 };
  const roll = roll2d6(game);
  const r = LW_CRT[roll - 2][col];
  return r === S ? { shock: 0, stun: true, roll } : { shock: r, stun: false, roll };
}

/** The shock a blast can be expected to take, before any dice. */
export function meanBlastShock(/** @type {Game} */ game, /** @type {number} */ blast, /** @type {number} */ cell, air = false) {
  const p = game.params;
  const col = lwColumn(blast / terrainValue(game, cell, air));
  if (col < 0) return 0;
  return p.combat === 'mean' ? Math.round(LW_MEAN[col]) : LW_MEAN[col];
}

/** Chance (0-1) that a guided bomb with this scatter differential lands where aimed. */
export function landChance(/** @type {number} */ sd) {
  if (sd >= 0) return 1;
  const col = Math.min(6, -sd) - 1;
  return SCATTER_TABLE.filter((row) => row[col] === 0).length / 6;
}

/** A trooper's dodge (countermeasures) value for the points given, halved (rounded down) if `half`. */
export function dodgeValue(/** @type {Game} */ game, /** @type {Trooper} */ t, /** @type {number} */ points, half = false) {
  const cap = game.params.dodgeAimCap;
  const v = points * (cap > 0 ? Math.min(t.aim, cap) : t.aim);
  return half ? Math.floor(v / 2) : v;
}

// ---- Orders ----

/**
 * Checks one trooper's orders. Returns null if they're legal, otherwise
 * a reason.
 * @param {Game} game @param {Trooper} t @param {Order} order
 */
export function checkOrder(game, t, order) {
  const o = { ...idle(), ...order };
  if (t.down) return 'trooper is down';
  for (const k of /** @type {const} */ (['fire', 'dodge', 'overwatch', 'launch'])) {
    if (!Number.isInteger(o[k]) || /** @type {number} */ (o[k]) < 0) return `bad ${k}`;
  }
  if (o.air !== undefined && typeof o.air !== 'boolean') return 'bad height';
  const move = orderMoveCost(game, t, o);
  if (move === Infinity) return 'illegal path';
  if (move + o.fire + o.dodge + o.overwatch + o.launch > spendable(game, t)) return 'not enough points';
  if (o.fire > 0) {
    const target = game.troopers[o.target];
    if (!target || target.down || target.side === t.side) return 'bad target';
    if (!los(game, t.cell, target.cell, t.air, target.air)) return 'no line of sight';
    if (game.params.maxShot > 0 && o.fire > game.params.maxShot) return 'shot too big';
  }
  const lead = o.swarmLead ?? -1;
  if (lead !== -1) {
    // A swarm shot: two or three Vell of one swarm, each putting the same
    // points into the same target, none of them dodging (#100). Whether the
    // group as a whole holds together is settled when the stage is played.
    if (!Number.isInteger(lead) || lead < 0) return 'bad swarm lead';
    if (!game.params.swarm || !game.params.swarmPool || !swarms(game, t)) return 'no swarm shots';
    if (o.fire <= 0) return 'swarm shot without fire';
    if (o.dodge > 0) return 'dodging in a swarm shot';
    const l = game.troopers[lead];
    if (!l || l.down || l.side !== t.side) return 'bad swarm lead';
    if (l.id !== t.id && !swarmsOf(game, t).some((sw) => sw.includes(l))) return 'not in a swarm with its lead';
  }
  if (o.launch > 0) {
    if (!game.params.launched) return 'no launched weapons';
    if (t.heavy) return 'heavy weapons never launch';
    if (o.launch < game.params.minLaunch) return 'launch too small';
    if (!Number.isInteger(o.launchAt) || o.launchAt < 0 || o.launchAt >= game.grid.N) return 'bad launch target';
  }
  return null;
}

/** An order that does nothing (and stays at the height it's at). */
export function idle() {
  return { path: [], target: -1, fire: 0, dodge: 0, overwatch: 0, launch: 0, launchAt: -1 };
}

// ---- The turn ----

/**
 * Plays one turn from both sides' orders, indexed by trooper id. Throws on
 * illegal orders: callers check them first.
 * @param {Game} game
 * @param {(Order|null|undefined)[]} orders
 * @returns {TurnEvents}
 */
export function resolveTurn(game, orders) {
  if (game.winner >= 0) throw new Error('game is over');
  const p = game.params;
  /** @type {Required<Order>[]} */
  const ord = game.troopers.map((t) => {
    const o = { ...idle(), ...(orders[t.id] ?? {}) };
    return { ...o, air: endAir(t, o), moveCost: 0, halfDodge: false, swarmLead: o.swarmLead ?? -1 };
  });
  for (const t of living(game)) {
    const why = checkOrder(game, t, ord[t.id]);
    if (why) throw new Error(`trooper ${t.id}: ${why}`);
  }
  // Points left over at the end of the second stage would be wasted, so they
  // go into dodge instead (#73): the CPU already plots them there. Orders are
  // fixed at plot time, so the dodge counts against every shot of the stage.
  // A swarm shot can't dodge (checkOrder), so those troopers keep theirs unspent.
  if (p.leftoverDodge && p.stages === 2 && game.stage === 2) {
    for (const t of living(game)) {
      const o = ord[t.id];
      if (o.swarmLead >= 0) continue;
      const free = spendable(game, t) - (orderMoveCost(game, t, o) + o.fire + o.dodge + o.overwatch + o.launch);
      if (free > 0) o.dodge += free;
    }
  }
  /** @type {TurnEvents} */
  const ev = { turn: game.turn, stage: game.stage, shots: [], steps: [], blocked: [], pinned: [], downs: [], recovered: [], captures: [], launches: [], craters: [], stunned: [], takeoffs: [], heights: [] };
  for (const t of living(game)) {
    const o = ord[t.id];
    o.moveCost = orderMoveCost(game, t, o);
    o.halfDodge = halfDodge(t, o);
    t.spent += o.moveCost + o.fire + o.dodge + o.overwatch + o.launch;
    // Rule 8.23 per game-turn: an airborne move in the first stage keeps the
    // second stage's dodge halved too.
    if (p.airHalfTurn && p.stages === 2 && game.stage === 1) t.flew = t.air || o.air;
  }
  const shockBefore = game.troopers.map((t) => t.shock);
  const hit = new Uint8Array(game.troopers.length);

  /**
   * @param {'fire'|'overwatch'} kind @param {Trooper} from @param {Trooper} to
   * @param {number} points @param {number} step @param {number[]} pending
   * @param {number} [shooters]  how many swarm members pooled this shot
   */
  const shoot = (kind, from, to, points, step, pending, shooters = 1) => {
    const attack = points * fireAim(from) * shooters;
    // In a swarm it defends with the swarm's dodge, not just its own.
    const own = (/** @type {Trooper} */ m) => dodgeValue(game, m, ord[m.id].dodge, ord[m.id].halfDodge);
    const defence = defenceOf(game, to, from.cell, ord[to.id]) - own(to) + swarmDodge(game, to, own);
    const { shock, miss, roll } = fireLoss(game, attack, defence);
    pending[to.id] += shock;
    ev.shots.push({ kind, from: from.id, to: to.id, attack, defence, shock, miss, shockBefore: shockBefore[to.id], step, roll, stun: false });
  };

  /** @param {number[]} pending @param {number} step */
  const applyShock = (pending, step) => {
    for (const t of game.troopers) {
      if (pending[t.id] <= 0 || t.down) continue;
      t.shock += pending[t.id];
      hit[t.id] = 1;
      if (t.shock >= t.pool) {
        t.shock = t.pool;
        t.down = true;
        ev.downs.push({ id: t.id, step });
      }
    }
  };

  // 2. Fire and launch. Everyone shoots and launches from where they
  // started the stage. With Command Communication, troopers in command go
  // first (fire, then launch), and the shock they cause lands before the
  // independent troopers' turn: a trooper downed then does nothing, and one
  // that's hurt loses those points from its shot first, then its launch
  // (rule 11.21; the original lets the player choose which tasks lose
  // points). Within each part, fire and launches are simultaneous: a
  // trooper hit in the same part still shoots and launches.
  /** @type {{t: Trooper, from: number, aimed: number, points: number}[]} */
  const launches = [];
  {
    const first = game.troopers.map((t) => !t.down && (!p.command || inCommand(game, t)));
    const taken = game.troopers.map(() => 0);
    for (const commandPart of [true, false]) {
      const pending = game.troopers.map(() => 0);
      /** @type {Map<number, {shooters: Trooper[], target: number, points: number}>} */
      const shots = new Map();
      for (const t of living(game)) {
        if (first[t.id] !== commandPart) continue;
        const o = ord[t.id];
        let lost = taken[t.id];
        const fire = Math.max(0, o.fire - lost);
        lost -= o.fire - fire;
        const launch = Math.max(0, o.launch - lost);
        if (fire > 0) shots.set(t.id, { shooters: [t], target: o.target, points: fire });
        if (launch > 0 && launch >= p.minLaunch) launches.push({ t, from: t.cell, aimed: o.launchAt, points: launch });
      }
      // Swarm shots: Vell plotting the same points at the same target, with
      // the same lead, pool them when they're two or three of one swarm and
      // the lead is one of them: one shot of points x Aim x shooters, from
      // the lead's cell. Otherwise each fires its own shot as plotted.
      if (p.swarm && p.swarmPool) {
        /** @type {Map<number, Trooper[]>} */
        const byLead = new Map();
        for (const t of living(game)) {
          const lead = ord[t.id].swarmLead;
          if (lead >= 0 && shots.has(t.id)) byLead.set(lead, [...(byLead.get(lead) ?? []), t]);
        }
        for (const [lead, group] of byLead) {
          const first = /** @type {{shooters: Trooper[], target: number, points: number}} */ (shots.get(lead));
          if (!first || group.length < 2 || group.length > 3 || !group.some((m) => m.id === lead)) continue;
          if (!group.every((m) => { const x = shots.get(m.id); return x && x.target === first.target && x.points === first.points; })) continue;
          const together = swarmsOf(game, game.troopers[lead]).some((sw) => group.every((m) => sw.includes(m)));
          if (!together) continue;
          for (const m of group) shots.delete(m.id);
          shots.set(lead, { shooters: [game.troopers[lead], ...group.filter((m) => m.id !== lead)], target: first.target, points: first.points });
        }
      }
      for (const { shooters, target, points } of shots.values()) {
        shoot('fire', shooters[0], game.troopers[target], points, -1, pending, shooters.length);
      }
      for (const t of game.troopers) taken[t.id] += pending[t.id];
      applyShock(pending, -1);
    }
  }

  // 3. Move: one cell per step, all at once, with overwatch after each step.
  // A trooper with an airborne move to make is in the air for all of it:
  // it takes off as movement begins and lands, if it's landing, as it ends.
  {
    for (const t of living(game)) {
      const o = ord[t.id];
      if (o.path.length && !t.air && o.air) { t.air = true; ev.takeoffs.push(t.id); }
      // flying and landing: still in the air until the end of the move
    }
    const stopped = new Uint8Array(game.troopers.length);
    const watched = new Uint8Array(game.troopers.length); // overwatch already fired
    const longest = Math.max(0, ...living(game).map((t) => ord[t.id].path.length));
    for (let s = 0; s < longest; s++) {
      /** @type {Map<number, number>} trooper id -> cell it wants */
      const want = new Map();
      for (const t of living(game)) {
        if (!stopped[t.id] && ord[t.id].path.length > s) want.set(t.id, ord[t.id].path[s]);
      }
      // Knock out blocked moves until nothing changes: two movers into one
      // cell, a swap, or a cell held by someone who isn't leaving it.
      let changed = true;
      while (changed) {
        changed = false;
        // Who would be in each cell after this step: those staying put,
        // plus those moving in. It has to be a group that can share.
        /** @type {Map<number, Trooper[]>} */
        const after = new Map();
        for (const t of living(game)) {
          const c = want.get(t.id) ?? t.cell;
          after.set(c, [...(after.get(c) ?? []), t]);
        }
        for (const [id, cell] of want) {
          const crowded = !canShare(game, /** @type {Trooper[]} */ (after.get(cell)));
          const swap = occupants(game, cell).some((o) => want.get(o.id) === game.troopers[id].cell);
          if (crowded || swap) {
            want.delete(id);
            stopped[id] = 1;
            ev.blocked.push({ id, step: s });
            changed = true;
          }
        }
      }
      /** @type {{id: number, from: number, to: number}[]} */
      const moves = [];
      for (const [id, cell] of want) {
        const t = game.troopers[id];
        moves.push({ id, from: t.cell, to: cell });
        t.cell = cell;
        if (t.dugIn && !inZone(game, t.side, cell)) t.dugIn = false;
      }
      ev.steps.push(moves);

      // Overwatch: shoot the nearest enemy that moved this step, in sight
      // and in range. Each trooper's overwatch fires once per stage.
      const pending = game.troopers.map(() => 0);
      for (const w of living(game)) {
        if (ord[w.id].overwatch <= 0 || watched[w.id]) continue;
        let best = null, bestD = Infinity;
        for (const m of moves) {
          const e = game.troopers[m.id];
          if (e.side === w.side) continue;
          const d = hexDist(game.grid, w.cell, e.cell);
          if (d > p.overwatchRange || d >= bestD || !los(game, w.cell, e.cell, w.air, e.air)) continue;
          best = e; bestD = d;
        }
        if (best) {
          watched[w.id] = 1;
          shoot('overwatch', w, best, ord[w.id].overwatch, s, pending);
        }
      }
      for (const t of game.troopers) {
        if (pending[t.id] > 0 && !t.down) { stopped[t.id] = 1; ev.pinned.push(t.id); }
      }
      applyShock(pending, s);
    }
    // Movement ends: troopers settle at the height they plotted (landing, or
    // taking off in place). One stopped short (blocked or pinned) stays in
    // the air.
    const final = game.troopers.map((t) => (stopped[t.id] && t.air ? true : ord[t.id].air));
    for (const t of living(game)) {
      if (t.air !== final[t.id]) { t.air = final[t.id]; ev.heights.push({ id: t.id, air: t.air }); }
    }
  }

  // 3b. Projectiles: each bomb checks whether it scatters, then explodes.
  // All blasts land together.
  if (launches.length) {
    const pending = game.troopers.map(() => 0);
    for (const L of launches) {
      const range = hexDist(game.grid, L.from, L.aimed);
      const rangeRating = Math.ceil(range / 5);
      const inBlast = blastCells(game, L.aimed).flatMap(({ cell }) => occupants(game, cell));
      const cm = blastCM(game, inBlast, (m) => dodgeValue(game, m, ord[m.id].dodge, ord[m.id].halfDodge));
      const sd = L.t.aim * L.points - (rangeRating + cm);
      let landed = L.aimed, die = 0;
      if (sd < 0) {
        die = game.rng.int(6) + 1;
        const hexes = SCATTER_TABLE[die - 1][Math.min(6, -sd) - 1];
        if (hexes > 0) {
          const dir = game.rng.int(6);
          for (let k = 0; k < hexes && landed >= 0; k++) landed = game.grid.nbr[landed * 6 + dir];
        }
      }
      ev.launches.push({ from: L.t.id, aimed: L.aimed, landed, sd, die });
      if (landed < 0) continue;
      for (const { cell, dist } of blastCells(game, landed)) for (const occ of occupants(game, cell)) {
        const blast = BLAST[dist];
        const { shock, stun, roll } = blastLoss(game, blast, cell, occ.air);
        pending[occ.id] += shock;
        if (stun) { hit[occ.id] = 1; ev.stunned.push(occ.id); }
        ev.shots.push({ kind: 'blast', from: L.t.id, to: occ.id, attack: blast, defence: terrainValue(game, cell, occ.air),
          shock, miss: false, shockBefore: shockBefore[occ.id], step: -2, roll, stun });
      }
    }
    applyShock(pending, -2);
    // Craters form after every blast has landed, so the order of bombs in a
    // stage never changes how another one spreads (rule 10.36).
    if (p.craters) {
      for (const l of ev.launches) {
        if (l.landed < 0) continue;
        const t = game.terrain[l.landed];
        if (t === MOUNTAIN || t === URBAN || t === LAKE || t === CRATER) continue;
        game.terrain[l.landed] = CRATER;
        ev.craters.push(l.landed);
      }
    }
  }

  // 4. Recovery: troopers that weren't hit shake off some shock.
  for (const t of living(game)) {
    if ((hit[t.id] && !p.recoverWhenHit) || t.shock === 0) continue;
    const amount = Math.min(t.shock, t.recovery);
    if (amount === 0) continue; // an android: nothing to show
    t.shock -= amount;
    ev.recovered.push({ id: t.id, amount });
  }

  // 5. Control: a victory hex goes to the side on the ground on it (or,
  // with airHold, flying over it), unless an enemy is next to it, at
  // either height.
  for (const v of game.victory) {
    const occ = occupants(game, v.cell).find((t) => !t.air || holdsFromAir(p, t));
    if (!occ) continue;
    let contested = false;
    for (let d = 0; d < 6; d++) {
      const n = game.grid.nbr[v.cell * 6 + d];
      if (n >= 0 && occupants(game, n).some((o) => o.side !== occ.side)) contested = true;
    }
    if (!contested && v.owner !== occ.side) {
      ev.captures.push({ cell: v.cell, from: v.owner, to: occ.side });
      v.owner = occ.side;
    }
  }

  // 6. Win check.
  game.winner = winCheck(game);
  game.last = ev;
  if (game.winner < 0) {
    if (p.stages === 2 && game.stage === 1) {
      game.stage = 2;
    } else {
      game.stage = 1;
      game.turn++;
      for (const t of game.troopers) { t.spent = 0; t.flew = false; }
    }
  }
  return ev;
}

/**
 * Whether this trooper takes and holds a victory hex while flying over it
 * (the airHold tuning parameter: 0 nobody, 1 any flyer, 2 Vell only).
 * @param {Params} p @param {Trooper} t
 */
export function holdsFromAir(p, t) {
  return p.airHold === 1 || (p.airHold === 2 && !!FACTIONS[t.faction].airDodge);
}

/** Victory hexes held by a side. */
export function held(/** @type {Game} */ game, /** @type {number} */ side) {
  return game.victory.filter((v) => v.owner === side).length;
}

/** @param {Game} game */
function winCheck(game) {
  const p = game.params;
  // The turn limit counts whole game-turns, so it only bites after the last stage.
  const atLimit = game.turn >= p.turnLimit && (p.stages !== 2 || game.stage === 2);
  const a0 = living(game, 0).length, a1 = living(game, 1).length;
  if (a0 === 0 && a1 === 0) return DRAW;
  if (a0 === 0) return 1;
  if (a1 === 0) return 0;
  const h0 = held(game, 0), h1 = held(game, 1);
  if (p.scenario === 'assault') {
    const att = p.attacker;
    if (held(game, att) >= p.holdToWin) return att;
    if (atLimit) return 1 - att;
    return -1;
  }
  const n = game.victory.length;
  if (n > 0 && h0 === n) return 0;
  if (n > 0 && h1 === n) return 1;
  if (atLimit) return h0 > h1 ? 0 : h1 > h0 ? 1 : DRAW;
  return -1;
}

/** Hash of the whole game state, for determinism tests. */
export function stateHash(/** @type {Game} */ game) {
  let h = 2166136261 >>> 0;
  /** @param {number} x */
  const mix = (x) => { h = Math.imul(h ^ (x & 0xffff), 16777619) >>> 0; h = Math.imul(h ^ (x >>> 16), 16777619) >>> 0; };
  mix(game.turn); mix(game.stage); mix(game.winner + 1); mix(game.rng.state());
  for (const t of game.troopers) { mix(t.cell); mix(t.air ? 1 : 0); mix(t.shock); mix(t.down ? 1 : 0); mix(t.dugIn ? 1 : 0); mix(t.spent); if (game.params.airHalfTurn) mix(t.flew ? 1 : 0); }
  for (const v of game.victory) { mix(v.cell); mix(v.owner + 1); }
  for (let i = 0; i < game.terrain.length; i++) mix(game.terrain[i]);
  return h;
}

export { colOf, rowOf, cellAt };
