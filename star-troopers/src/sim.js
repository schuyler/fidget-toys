// @ts-check
// Star Troopers simulation core. Deterministic: integer state plus a seeded
// RNG, with no dependence on wall-clock time or Math.random. See RULES.md
// for the rules this implements; the phases in resolveTurn match "A turn".

import { createRng } from './rng.js';
import { createGrid, hexDist, reflect, rowOf, colOf, cellAt, linePairs } from './hex.js';

/** @typedef {import('./hex.js').Grid} Grid */
/** @typedef {import('./rng.js').Rng} Rng */

export const DRAW = 2;

/** Terrain types. */
export const OPEN = 0, BRUSH = 1, RUINS = 2, HIGH = 3, ROCK = 4, BUILDING = 5;
/** Cover by terrain type. Buildings are the best cover, as urban terrain was in the original. */
export const COVER = [0, 1, 2, 1, 0, 3];
/**
 * The original's terrain values, mapped onto ours: Clear 1 (open),
 * Broken/Crater 2 (ruins), Organic 3 (brush), Urban 6 (buildings). High
 * ground sits between broken ground and the original's mountains (6).
 */
export const COVER_ORIGINAL = [1, 3, 2, 3, 0, 6];

/** Cover value of a cell under the game's settings. */
export function coverValue(/** @type {Game} */ game, /** @type {number} */ cell) {
  const table = game.params.cover === 'original' ? COVER_ORIGINAL : COVER;
  return table[game.terrain[cell]] * game.params.coverScale;
}

/** Does a cell give more cover than open ground? */
export function isCover(/** @type {Game} */ game, /** @type {number} */ cell) {
  const table = game.params.cover === 'original' ? COVER_ORIGINAL : COVER;
  return table[game.terrain[cell]] > table[OPEN];
}

/**
 * The factions. Pool, Aim and Recovery are StarSoldier's own numbers for
 * the species each one pays homage to (see RULES.md); never tune these.
 */
export const FACTIONS = /** @type {const} */ ({
  // leaders: share of a squad that are leaders, from the original's unit
  // chart (a Human squad of 10 has 2; a L'Chal Dah squad of 7 has 3). The
  // Rame have none: as a joint mind, they're always in command.
  terrans: { name: 'Terrans', pool: 9, aim: 2, recovery: 3, leaders: 2 / 10, alwaysInCommand: false },
  orrin: { name: 'Orrin', pool: 12, aim: 2, recovery: 1, leaders: 3 / 7, alwaysInCommand: false },
  vell: { name: 'Vell', pool: 6, aim: 4, recovery: 2, leaders: 0, alwaysInCommand: true },
});

/** @typedef {keyof typeof FACTIONS} FactionKey */

/** A trooper's value: pool + Aim + Recovery (List's Specific Tactical Value). */
export function factionValue(/** @type {FactionKey} */ f) {
  const x = FACTIONS[f];
  return x.pool + x.aim + x.recovery;
}

export const DEFAULTS = {
  width: 13,
  height: 19,
  terrain: 'some',          // 'open' | 'some' | 'dense'
  scenario: 'meeting',      // 'meeting' | 'assault'
  faction0: 'terrans',      // side 0 starts at the bottom
  faction1: 'terrans',      // side 1 starts at the top
  attacker: 0,              // Assault: which side attacks
  squad: 4,
  squad0: 0,                // tuning: side 0's squad size, overriding squad (0 = use squad)
  squad1: 0,                // tuning: side 1's squad size, overriding squad (0 = use squad)
  rangeStep: 2,
  motionStep: 2,
  cover: 'draft',           // tuning knob: 'draft' or 'original' (the 1977 game's terrain values)
  coverScale: 1,            // tuning knob: multiplies every cover value
  damageDivisor: 3,
  stages: 2,                // stages per game-turn: 2 as in the original's Standard Game, or 1
  stageCap: 6,              // most points a trooper spends in one stage (two-stage turns)
  maxShot: 0,               // tuning knob: most points in one shot, 0 = no cap
  maxSpend: 0,              // tuning knob: most points one trooper spends in a game-turn, 0 = no cap
  overwatchRange: 6,
  launched: 1,              // launched weapons (guided bombs) on or off
  minLaunch: 3,             // fewest points a launch takes (rule 10.1)
  blastPer: 2.5,            // stand-in for the LW results table: shock = odds / this
  blastOddsCap: 10,         // stand-in: odds above this count as this (the table's columns top out)
  surplusPct: 120,
  holdToWin: 2,
  turnLimit: 12,
  hexTerrain: 'building',   // what victory hexes stand on: 'building' | 'ruins' | 'brush' | 'open'
  combat: 'formula',        // damage: 'formula' (margin / damageDivisor), 'dice' (the 1977 tables, 2d6) or 'mean' (the tables' averages)
  defence: 'draft',         // 'draft' or 'original' (terrain values, +1 per 10 hexes of range, +1 per point spent moving)
  swarm: 0,                 // Killer Swarm (rule 23.1): 1 = up to 3 Vell share a cell, pooling dodge and fire
  command: 0,               // Command Communication (rule 16): 1 = troopers in command fire and launch first
  noise: 0,
  dodgeAimCap: 0,           // tuning knob: dodge counts at most this much per point (0 = full Aim)
  recoverWhenHit: 0,        // tuning knob: 1 = troopers recover even when hit (the original: only if not hit)
  seed: 1,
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
 * @property {number} shock
 * @property {boolean} down
 * @property {boolean} dugIn    Assault defenders until they leave their zone
 * @property {boolean} leader   a leader: always in command, and keeps nearby troopers in command
 * @property {number} spent    points already spent this game-turn (in its first stage)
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
 * @property {number} [moveCost]  set while resolving: points the path costs (for the movement defence)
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
 * @property {number[]} stunned   troopers stunned by a blast (no recovery this stage)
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
 * @property {{side: number, cell: number, faction?: FactionKey, shock?: number, dugIn?: boolean, leader?: boolean}[]} troopers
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
    }
    game.victory = (layout.victory ?? []).map((v) => ({ ...v }));
  } else {
    generate(game);
  }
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
    cell, shock: 0, down: false, dugIn: false, spent: 0, leader: false,
  };
  game.troopers.push(t);
  return t;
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

/** @param {Game} game */
function generate(game) {
  const { grid, params } = game;
  const mid = (grid.H - 1) >> 1;
  const counts = { open: 3, some: 11, dense: 16 };
  const features = counts[/** @type {keyof typeof counts} */ (params.terrain)] ?? 7;
  const vcols = [Math.round((grid.W - 1) / 6), (grid.W - 1) >> 1, grid.W - 1 - Math.round((grid.W - 1) / 6)];
  const ht = { open: OPEN, brush: BRUSH, ruins: RUINS, building: BUILDING }[/** @type {'open'|'brush'|'ruins'|'building'} */ (params.hexTerrain)] ?? BUILDING;
  /** @type {number[]} */
  let vcells = [];

  for (let attempt = 0; attempt < 30; attempt++) {
    game.terrain.fill(OPEN);
    // Features are grown in the top half (centre row included) and then
    // mirrored, so the whole map is symmetric top-to-bottom.
    for (let f = 0; f < features; f++) {
      const roll = game.rng.int(20);
      const type = roll < 8 ? BRUSH : roll < 14 ? RUINS : roll < 17 ? HIGH : ROCK;
      const size = 2 + game.rng.int(4);
      let cell = cellAt(grid, game.rng.int(grid.W), 3 + game.rng.int(mid - 2));
      for (let k = 0; k < size; k++) {
        const row = rowOf(grid, cell);
        if (row >= 3 && row <= mid) game.terrain[cell] = type;
        const next = grid.nbr[cell * 6 + game.rng.int(6)];
        if (next >= 0) cell = next;
      }
    }
    for (let i = 0; i < grid.N; i++) {
      if (rowOf(grid, i) > mid) game.terrain[i] = game.terrain[reflect(grid, i)];
    }
    if (attempt === 29) for (let i = 0; i < grid.N; i++) if (game.terrain[i] === ROCK) game.terrain[i] = OPEN;
    if (params.scenario === 'assault') {
      vcells = vcols.map((c) => cellAt(grid, c, game.defender === 1 ? 4 : grid.H - 5));
      for (const v of vcells) game.terrain[v] = ht;
    } else {
      // placeVictory leaves the hexes (and their mirror buildings) on the map.
      const placed = placeVictory(game, ht);
      vcells = placed ?? vcols.map((c) => cellAt(grid, c, mid));
      if (!placed) for (const v of vcells) game.terrain[v] = ht;
    }
    if (connected(game, vcells)) break;
  }

  game.victory = vcells.map((cell) => ({ cell, owner: game.defender }));

  const sizes = squadSizes(params);
  for (const side of [0, 1]) {
    const row = startRow(grid, side);
    const n = sizes[side];
    // With swarms on, Vell deploy in stacks of up to three, after the
    // original's Rame swarm of three.
    const stack = params.swarm && FACTIONS[sideFaction(game, side)].alwaysInCommand ? 3 : 1;
    const spots = Math.ceil(n / stack);
    for (let k = 0; k < n; k++) {
      const spot = Math.floor(k / stack);
      const col = Math.min(grid.W - 1, Math.floor(((2 * spot + 1) * grid.W) / (2 * spots)));
      const t = addTrooper(game, side, sideFaction(game, side), cellAt(grid, col, row));
      t.dugIn = side === game.defender;
    }
    // Leaders, spread across the line.
    const squad = game.troopers.filter((t) => t.side === side);
    const rate = FACTIONS[sideFaction(game, side)].leaders;
    const k = rate > 0 ? Math.max(1, Math.round(n * rate)) : 0;
    for (let j = 0; j < k; j++) squad[Math.floor(((2 * j + 1) * n) / (2 * k))].leader = true;
  }
}

/** The row a side's troopers start on: one in from its own edge. */
export function startRow(/** @type {Grid} */ grid, /** @type {number} */ side) {
  return side === 0 ? grid.H - 2 : 1;
}

/**
 * How costly every cell is to reach from a side: for each cell, the sum
 * over every cell of the side's start row of the cheapest path cost from
 * there (brush, ruins, buildings and climbing high ground cost 2; rock is
 * impassable). -1 where a cell can't be reached. Measured from the whole
 * row rather than the troopers so it doesn't depend on squad sizes.
 * @param {Game} game @param {number} side
 * @returns {Int32Array}
 */
export function approachCosts(game, side) {
  const { grid, terrain } = game;
  const row = startRow(grid, side);
  const total = new Int32Array(grid.N);
  const dist = new Int32Array(grid.N);
  const BIG = 1 << 20;
  for (let col = 0; col < grid.W; col++) {
    const src = cellAt(grid, col, row);
    dist.fill(BIG);
    if (terrain[src] === ROCK) continue;
    dist[src] = 0;
    // Steps cost 1 or 2, so a bucket per cost is a complete Dijkstra queue.
    /** @type {number[][]} */
    const buckets = [[src]];
    for (let d = 0; d < buckets.length; d++) {
      for (const c of buckets[d] ?? []) {
        if (dist[c] !== d) continue;
        for (let k = 0; k < 6; k++) {
          const n = grid.nbr[c * 6 + k];
          if (n < 0 || terrain[n] === ROCK) continue;
          const nd = d + (terrain[n] === OPEN ? 1 : terrain[n] === HIGH && terrain[c] === HIGH ? 1 : 2);
          if (nd < dist[n]) { dist[n] = nd; (buckets[nd] ??= []).push(n); }
        }
      }
    }
    for (let i = 0; i < grid.N; i++) total[i] = total[i] < 0 || dist[i] === BIG ? -1 : total[i] + dist[i];
  }
  return total;
}

/** Rows either side of the centre that Meeting victory hexes may sit in. */
export const VICTORY_BAND = 3;
/** Closest two Meeting victory hexes may be. */
export const VICTORY_SPACING = 3;

/**
 * Are these victory hexes fair, with the terrain as it stands? The costs
 * of reaching them from side 0 are the same as from side 1, hex for hex in
 * some order, and both sides can reach all of them.
 * @param {Game} game @param {number[]} cells
 */
export function victoryFair(game, cells) {
  const [c0, c1] = [approachCosts(game, 0), approachCosts(game, 1)];
  const a = cells.map((c) => c0[c]), b = cells.map((c) => c1[c]);
  if (a.some((x) => x < 0) || b.some((x) => x < 0)) return false;
  a.sort((x, y) => x - y); b.sort((x, y) => x - y);
  return a.every((x, i) => x === b[i]);
}

/**
 * Three random Meeting victory hexes, fair as a set: what it costs to reach
 * them, terrain included, is the same from side 0 as from side 1, hex for
 * hex in some order (see victoryFair). With three hexes that means one is
 * equally costly for both sides and the other two swap costs. They needn't
 * be mirror images. Each is set to terrain `ht`, with a plain building of
 * the same kind at its mirror cell so the terrain stays a mirror image;
 * costs are checked with those in place. Null, with the terrain as it was,
 * if no set turns up (the caller falls back to the centre line).
 * @param {Game} game @param {number} ht
 * @returns {number[] | null}
 */
function placeVictory(game, ht) {
  const { grid, rng, terrain } = game;
  const mid = (grid.H - 1) >> 1;
  const base = terrain.slice();
  /** @type {number[]} */
  const band = [];
  for (let row = mid - VICTORY_BAND; row <= mid + VICTORY_BAND; row++) {
    for (let col = 0; col < grid.W; col++) band.push(cellAt(grid, col, row));
  }
  const stamp = (/** @type {number[]} */ cells) => {
    terrain.set(base);
    for (const c of cells) terrain[c] = terrain[reflect(grid, c)] = ht;
  };
  const apart = (/** @type {number} */ c, /** @type {number[]} */ taken) =>
    taken.every((t) => hexDist(grid, c, t) >= VICTORY_SPACING);
  const centre = band.filter((c) => rowOf(grid, c) === mid);
  for (let attempt = 0; attempt < 40; attempt++) {
    const e = centre[rng.int(centre.length)];
    const a = band[rng.int(band.length)];
    if (!apart(a, [e])) continue;
    // Shortlist partners by costs with e and a in place, then check each
    // with its own buildings added, since they can change the costs.
    stamp([e, a]);
    const [c0, c1] = [approachCosts(game, 0), approachCosts(game, 1)];
    if (c0[a] < 0 || c1[a] < 0 || c0[e] !== c1[e]) continue;
    const near = (/** @type {number} */ x, /** @type {number} */ y) => Math.abs(x - y) <= 2 * grid.W;
    const partners = band.filter((b) => b !== a && apart(b, [e, a]) && c0[b] >= 0 && near(c0[b], c1[a]) && near(c1[b], c0[a]));
    for (let tries = 0; tries < 12 && partners.length; tries++) {
      const b = partners.splice(rng.int(partners.length), 1)[0];
      stamp([e, a, b]);
      if (victoryFair(game, [e, a, b])) return [e, a, b];
    }
  }
  terrain.set(base);
  return null;
}

/** Can every victory hex and both deployment zones reach each other? */
function connected(/** @type {Game} */ game, /** @type {number[]} */ vcells) {
  const { grid } = game;
  const start = cellAt(grid, grid.W >> 1, grid.H - 1);
  const seen = new Uint8Array(grid.N);
  const queue = [start];
  seen[start] = 1;
  while (queue.length) {
    const c = /** @type {number} */ (queue.pop());
    for (let d = 0; d < 6; d++) {
      const n = grid.nbr[c * 6 + d];
      if (n >= 0 && !seen[n] && game.terrain[n] !== ROCK) { seen[n] = 1; queue.push(n); }
    }
  }
  for (const v of vcells) if (!seen[v]) return false;
  for (let col = 0; col < grid.W; col++) {
    if (!seen[cellAt(grid, col, 0)] || !seen[cellAt(grid, col, 2)]) return false;
  }
  return true;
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
 * Can these troopers share one cell? One trooper always can; with swarms
 * on, so can up to three Vell of the same side (rule 23.1).
 * @param {Game} game @param {Trooper[]} group
 */
export function canShare(game, group) {
  if (group.length <= 1) return true;
  if (!game.params.swarm || group.length > 3) return false;
  return group.every((t) => FACTIONS[t.faction].alwaysInCommand && t.side === group[0].side);
}

/** The living trooper in a cell, or null. */
export function occupant(/** @type {Game} */ game, /** @type {number} */ cell) {
  for (const t of game.troopers) if (!t.down && t.cell === cell) return t;
  return null;
}

/** Cost to step from one cell into a neighbouring one (Infinity for rock). */
export function enterCost(/** @type {Game} */ game, /** @type {number} */ from, /** @type {number} */ to) {
  const t = game.terrain[to];
  if (t === ROCK) return Infinity;
  if (t === HIGH) return game.terrain[from] === HIGH ? 1 : 2;
  return t === OPEN ? 1 : 2; // brush, ruins and buildings
}

/** Total cost of a path starting from `start`; Infinity if it's not a legal path. */
export function pathCost(/** @type {Game} */ game, /** @type {number} */ start, /** @type {number[]} */ path) {
  let cost = 0, at = start;
  for (const c of path) {
    if (c < 0 || c >= game.grid.N || !isNeighbour(game, at, c)) return Infinity;
    cost += enterCost(game, at, c);
    at = c;
  }
  return cost;
}

function isNeighbour(/** @type {Game} */ game, /** @type {number} */ a, /** @type {number} */ b) {
  for (let d = 0; d < 6; d++) if (game.grid.nbr[a * 6 + d] === b) return true;
  return false;
}

/** Line of sight between two cells (see RULES.md, "Line of sight"). */
export function los(/** @type {Game} */ game, /** @type {number} */ a, /** @type {number} */ b) {
  const high = game.terrain[a] === HIGH || game.terrain[b] === HIGH;
  /** @param {number} c */
  const blocks = (c) => c >= 0 && (game.terrain[c] === ROCK || game.terrain[c] === BUILDING || (game.terrain[c] === RUINS && !high));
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
  const p = game.params;
  const dist = hexDist(game.grid, fromCell, target.cell);
  if (p.defence === 'original') {
    // Rule 9.62: range attenuation is 1 for every ten hexes or part of ten,
    // and the movement effect is 1 per point plotted to be spent moving.
    return COVER_ORIGINAL[game.terrain[target.cell]] * p.coverScale
      + Math.ceil(dist / 10)
      + (order?.moveCost ?? order?.path.length ?? 0)
      + dodgeValue(game, target, order?.dodge ?? 0)
      + (target.dugIn ? 1 : 0);
  }
  return coverValue(game, target.cell)
    + Math.floor(dist / p.rangeStep)
    + Math.floor((order?.path.length ?? 0) / p.motionStep)
    + dodgeValue(game, target, order?.dodge ?? 0)
    + (target.dugIn ? 1 : 0);
}

/** Shock from a shot before noise; -1 means a miss. */
export function baseShock(/** @type {Params} */ p, /** @type {number} */ attack, /** @type {number} */ defence) {
  return attack < defence ? -1 : Math.floor((attack - defence) / p.damageDivisor);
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
 * Points a shot takes, by the game's combat setting. A miss is a shot that
 * can't hurt: attack below defence for the formula, a differential under
 * +1 on the tables.
 * @param {Game} game @param {number} attack @param {number} defence
 * @returns {{shock: number, miss: boolean, roll: number}}  roll: the two dice, or 0 if none were rolled
 */
export function fireLoss(game, attack, defence) {
  const p = game.params;
  if (p.combat !== 'dice' && p.combat !== 'mean') {
    const s = baseShock(p, attack, defence);
    return s < 0 ? { shock: 0, miss: true, roll: 0 } : { shock: s, miss: false, roll: 0 };
  }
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
  if (p.combat !== 'dice' && p.combat !== 'mean') return Math.max(0, baseShock(p, attack, defence));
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
  const attack = points * shooter.aim;
  const still = defenceOf(game, target, shooter.cell, null);
  const shock = meanFireShock(game.params, attack, still);
  return { attack, defence: still, shock, cancel: cancelDodge(game.params, attack, still, target.aim) };
}

/**
 * Dodge points (at the target's Aim) that would leave a shot unable to
 * hurt: attack below defence for the formula, a differential under +1 on
 * the tables.
 * @param {Params} p @param {number} attack @param {number} defence @param {number} aim
 */
export function cancelDodge(p, attack, defence, aim) {
  if (p.combat === 'dice' || p.combat === 'mean') return attack <= defence ? 0 : Math.ceil((attack - defence) / aim);
  return attack < defence ? 0 : Math.floor((attack - defence) / aim) + 1;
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
  return TERRAIN_VALUE[game.terrain[t.cell]] + best <= usable(t);
}

// ---- Launched weapons ----

/** Blast strength by distance from where a bomb explodes (rule 10.3). */
export const BLAST = [30, 15, 5];

/**
 * The original's terrain values (clear 1, broken 2, woods 3, urban 6),
 * used for blasts whatever the cover setting, as in rule 12.3. Rock can't
 * hold a trooper; it's listed as impassable.
 */
export const TERRAIN_VALUE = [1, 3, 2, 3, Infinity, 6];

/**
 * The cells a blast reaches: where it explodes, plus every cell within two
 * points of movement at the terrain's cost (rule 10.3), so it spreads into
 * open ground but not into woods or buildings next door.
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
 * Points a blast of the given strength takes from a trooper in `cell`, and
 * whether it's stunned, by the game's combat setting. The odds are the
 * strength over the original's terrain value (rule 10.3).
 * - formula: a stand-in from before the table was found: odds (capped at
 *   blastOddsCap) over blastPer.
 * - dice: the 1977 table, two dice.
 * - mean: the table column's average, rounded; no stuns.
 * @param {Game} game @param {number} blast @param {number} cell
 * @returns {{shock: number, stun: boolean, roll: number}}  roll: the two dice, or 0 if none were rolled
 */
export function blastLoss(game, blast, cell) {
  const p = game.params;
  const odds = blast / TERRAIN_VALUE[game.terrain[cell]];
  if (p.combat !== 'dice' && p.combat !== 'mean') {
    const capped = p.blastOddsCap > 0 ? Math.min(odds, p.blastOddsCap) : odds;
    return { shock: Math.floor(capped / p.blastPer), stun: false, roll: 0 };
  }
  const col = lwColumn(odds);
  if (col < 0) return { shock: 0, stun: false, roll: 0 };
  if (p.combat === 'mean') return { shock: Math.round(LW_MEAN[col]), stun: false, roll: 0 };
  const roll = roll2d6(game);
  const r = LW_CRT[roll - 2][col];
  return r === S ? { shock: 0, stun: true, roll } : { shock: r, stun: false, roll };
}

/** The shock a blast can be expected to take, before any dice. */
export function meanBlastShock(/** @type {Game} */ game, /** @type {number} */ blast, /** @type {number} */ cell) {
  const p = game.params;
  if (p.combat !== 'dice' && p.combat !== 'mean') return blastLoss(game, blast, cell).shock;
  const col = lwColumn(blast / TERRAIN_VALUE[game.terrain[cell]]);
  if (col < 0) return 0;
  return p.combat === 'mean' ? Math.round(LW_MEAN[col]) : LW_MEAN[col];
}

/** Chance (0-1) that a guided bomb with this scatter differential lands where aimed. */
export function landChance(/** @type {number} */ sd) {
  if (sd >= 0) return 1;
  const col = Math.min(6, -sd) - 1;
  return SCATTER_TABLE.filter((row) => row[col] === 0).length / 6;
}

/** A trooper's dodge (countermeasures) value for the points given. */
export function dodgeValue(/** @type {Game} */ game, /** @type {Trooper} */ t, /** @type {number} */ points) {
  const cap = game.params.dodgeAimCap;
  return points * (cap > 0 ? Math.min(t.aim, cap) : t.aim);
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
  const move = pathCost(game, t.cell, o.path);
  if (move === Infinity) return 'illegal path';
  if (move + o.fire + o.dodge + o.overwatch + o.launch > spendable(game, t)) return 'not enough points';
  if (o.fire > 0) {
    const target = game.troopers[o.target];
    if (!target || target.down || target.side === t.side) return 'bad target';
    if (!los(game, t.cell, target.cell)) return 'no line of sight';
    if (game.params.maxShot > 0 && o.fire > game.params.maxShot) return 'shot too big';
  }
  if (o.launch > 0) {
    if (!game.params.launched) return 'no launched weapons';
    if (o.launch < game.params.minLaunch) return 'launch too small';
    if (!Number.isInteger(o.launchAt) || o.launchAt < 0 || o.launchAt >= game.grid.N) return 'bad launch target';
  }
  return null;
}

/** An order that does nothing. */
export function idle() {
  return { path: [], target: -1, fire: 0, dodge: 0, overwatch: 0, launch: 0, launchAt: -1, moveCost: 0 };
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
  const ord = game.troopers.map((t) => ({ ...idle(), ...(orders[t.id] ?? {}) }));
  for (const t of living(game)) {
    const why = checkOrder(game, t, ord[t.id]);
    if (why) throw new Error(`trooper ${t.id}: ${why}`);
  }
  /** @type {TurnEvents} */
  const ev = { turn: game.turn, stage: game.stage, shots: [], steps: [], blocked: [], pinned: [], downs: [], recovered: [], captures: [], launches: [], stunned: [] };
  for (const t of living(game)) {
    const o = ord[t.id];
    o.moveCost = pathCost(game, t.cell, o.path);
    t.spent += o.moveCost + o.fire + o.dodge + o.overwatch + o.launch;
  }
  const shockBefore = game.troopers.map((t) => t.shock);
  const hit = new Uint8Array(game.troopers.length);

  /**
   * @param {'fire'|'overwatch'} kind @param {Trooper} from @param {Trooper} to
   * @param {number} points @param {number} step @param {number[]} pending
   * @param {number} [shooters]  how many swarm members pooled this shot
   */
  const shoot = (kind, from, to, points, step, pending, shooters = 1) => {
    const attack = points * from.aim * shooters;
    // A swarm pools its dodge: every Vell in the cell counts all of it.
    let defence = defenceOf(game, to, from.cell, ord[to.id]);
    if (p.swarm) {
      for (const m of occupants(game, to.cell)) {
        if (m.id !== to.id && canShare(game, [m, to])) defence += dodgeValue(game, m, ord[m.id].dodge);
      }
    }
    let { shock, miss, roll } = fireLoss(game, attack, defence);
    if (!miss && p.noise > 0) shock = Math.max(0, shock + [-1, 0, 0, 1][game.rng.int(4)] * p.noise);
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
      // Killer Swarm: exactly three Vell in a cell, all putting the same
      // points into a shot at the same target, make one pooled attack.
      if (p.swarm) {
        for (const t of living(game)) {
          const mine = shots.get(t.id);
          if (!mine) continue;
          const mates = occupants(game, t.cell);
          if (mates.length !== 3 || !canShare(game, mates)) continue;
          const same = mates.map((m) => shots.get(m.id));
          if (same.every((x) => x && x.target === mine.target && x.points === mine.points && x.shooters.length === 1)) {
            for (const m of mates) shots.delete(m.id);
            shots.set(t.id, { shooters: mates, target: mine.target, points: mine.points });
          }
        }
      }
      // Direct fire is aimed at a hex and hits everyone in it, each
      // resolved separately (rule 9.35).
      for (const { shooters, target, points } of shots.values()) {
        for (const victim of occupants(game, game.troopers[target].cell)) {
          shoot('fire', shooters[0], victim, points, -1, pending, shooters.length);
        }
      }
      for (const t of game.troopers) taken[t.id] += pending[t.id];
      applyShock(pending, -1);
    }
  }

  // 3. Move: one cell per step, all at once, with overwatch after each step.
  {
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
          if (d > p.overwatchRange || d >= bestD || !los(game, w.cell, e.cell)) continue;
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
  }

  // 3b. Projectiles: each bomb checks whether it scatters, then explodes.
  // All blasts land together.
  if (launches.length) {
    const pending = game.troopers.map(() => 0);
    for (const L of launches) {
      const range = hexDist(game.grid, L.from, L.aimed);
      const rangeRating = Math.ceil(range / 5);
      let cm = 0;
      for (const { cell } of blastCells(game, L.aimed)) {
        for (const occ of occupants(game, cell)) cm += dodgeValue(game, occ, ord[occ.id].dodge);
      }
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
        const { shock, stun, roll } = blastLoss(game, blast, cell);
        pending[occ.id] += shock;
        if (stun) { hit[occ.id] = 1; ev.stunned.push(occ.id); }
        ev.shots.push({ kind: 'blast', from: L.t.id, to: occ.id, attack: blast, defence: TERRAIN_VALUE[game.terrain[cell]],
          shock, miss: false, shockBefore: shockBefore[occ.id], step: -2, roll, stun });
      }
    }
    applyShock(pending, -2);
  }

  // 4. Recovery: troopers that weren't hit shake off some shock.
  for (const t of living(game)) {
    if ((hit[t.id] && !p.recoverWhenHit) || t.shock === 0) continue;
    const amount = Math.min(t.shock, t.recovery);
    t.shock -= amount;
    ev.recovered.push({ id: t.id, amount });
  }

  // 5. Control: a victory hex goes to the side on it, unless an enemy is next to it.
  for (const v of game.victory) {
    const occ = occupant(game, v.cell);
    if (!occ) continue;
    let contested = false;
    for (let d = 0; d < 6; d++) {
      const n = game.grid.nbr[v.cell * 6 + d];
      const o = n >= 0 ? occupant(game, n) : null;
      if (o && o.side !== occ.side) contested = true;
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
      for (const t of game.troopers) t.spent = 0;
    }
  }
  return ev;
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
  for (const t of game.troopers) { mix(t.cell); mix(t.shock); mix(t.down ? 1 : 0); mix(t.dugIn ? 1 : 0); mix(t.spent); }
  for (const v of game.victory) { mix(v.cell); mix(v.owner + 1); }
  for (let i = 0; i < game.terrain.length; i++) mix(game.terrain[i]);
  return h;
}

export { colOf, rowOf, cellAt };
