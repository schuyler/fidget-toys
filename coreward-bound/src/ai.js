// @ts-check
// The CPU civ, for the relic hunt. It looks at the game the way a player
// would: hex potentials only where it has been, relics and neutrals only
// once its civ has found them, rival stacks as size bands, carriers, and
// how many relics each settlement holds. It acts only through the same
// actions a player sends, and never changes the game itself. Its own RNG
// adds a little variety; the game's RNG is never touched here.
//
// Each action it works out a plan: goals (deliver a relic, pick one up,
// catch a rival carrier, take a settlement holding relics, take a found
// neutral, search for relics, expand), what each is worth, and how many
// turns away each stack is, from a travel-cost map per goal. Stacks are
// handed goals greedily, keep the goal they had last turn when it still
// holds, and gather at a settlement when a target needs more fleets than
// any one jump can bring. The jump itself is chosen with preview(), so
// scatter and loss odds are the real ones; a goal no jump is worth making
// for is dropped for the rest of the turn and the plan redone without it.
// Fight odds are worked out exactly from the dice, not sampled.

import { createRng } from './rng.js';
import {
  preview, stackAt, besieged, bandGuess, neutralAt, territoryOf, seenBy, buildOptions, researchCost, safeRange, level, isCore, working,
  crossesDust, sightMap, techType, GALAXIES, PERIPHERY, ARM, REACH, FOCUS, INDUSTRY, FORCE,
} from './sim.js';
import { hexDist, within } from './hex.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Action} Action */
/** @typedef {import('./sim.js').Stack} Stack */
/** @typedef {import('./sim.js').Neutral} Neutral */

const INF = 0xffff;
/**
 * The CPU's hand-set values, exported so tools/headless.js can sweep them
 * (createAI's `tune` option overrides any of them). Easy has its own
 * relic worth, fight and campaign odds, and uses the rest as they are.
 */
export const TUNING = {
  worthBase: 120,  // what a relic is worth...
  worthStep: 40,   // ...plus this per relic already held (up to 3)
  decay: 0.88,     // a goal's value, per turn of travel away
  stall: 6,        // rounds without any change in relics held, found or left to find before taking more risks
  forceWant: 0.7,  // the chance of winning a campaign gathers fleets for
  lossCost: 25,    // per fleet, weighed by the chance of losing the jump
  keepRest: 2,     // most other settlements without relics keep back (a third of the threat)
  press: 1.5,      // weight on raids on relic settlements when the rival is one relic short
  shadow: 0,       // 1: when the rival is one relic short, gather near its relic settlements even before the
                   // force is enough to strike, so a fourth can be taken back (experimental, off by default)
};
// Not in TUNING because a sweep found they rarely bind (DESIGN.md, "Tuning the CPU"): Hard's least
// chance of winning a fight it starts (fights are nearly always ruled in or out by what they're
// expected to gain first), and the most fleets home keeps back (home nearly always holds relics,
// and then keeps what a relic settlement keeps).
const FIGHT_MIN = 0.4, KEEP_HOME = 4;

/** Exact odds of the attacker winning a fight to the finish, by the dice (see battle in sim.js). */
const oddsMemo = new Map();
/** @param {number} a @param {number} fa @param {number} d @param {number} fd @returns {number} */
function winChance(a, fa, d, fd) {
  if (a <= 0) return 0;
  if (d <= 0) return 1;
  a = Math.min(a, 40); d = Math.min(d, 40);
  const key = ((a * 64 + d) * 16 + fa) * 16 + fd;
  const hit = oddsMemo.get(key);
  if (hit !== undefined) return hit;
  let p = 0;
  for (let ra = 1; ra <= 6; ra++) {
    const ha = Math.max(1, Math.floor(((a + fa) * ra) / 10));
    for (let rd = 1; rd <= 6; rd++) {
      const hd = Math.max(1, Math.floor(((d + fd) * rd) / 10));
      p += winChance(a - hd, fa, d - ha, fd);
    }
  }
  p /= 36;
  oddsMemo.set(key, p);
  return p;
}

/**
 * @typedef {Object} Task
 * @property {'deliver'|'pickup'|'anchor'|'intercept'|'raid'|'neutral'|'rally'|'search'|'expand'} kind
 * @property {number} target   the hex it works toward
 * @property {number} value    what reaching it is worth
 * @property {string} key      identifies the goal across actions and turns
 */

/**
 * @typedef {Object} Order
 * @property {number} cell   the stack it moves
 * @property {number} n      fleets to move
 * @property {Task} task
 */

/**
 * @param {number} civ
 * @param {number} seed
 * @param {{ level?: 'easy' | 'hard', tune?: Partial<typeof TUNING> }} [opts]
 */
export function createAI(civ, seed, opts = {}) {
  const rng = createRng(seed);
  const hard = (opts.level ?? 'hard') === 'hard';
  const T = { ...TUNING, ...opts.tune };
  let turn = -1;
  let actions = 0;
  /** settlements a chaining stack has already passed through this turn */
  let chained = new Set();
  /** hexes stacks have jumped from this turn: nobody jumps back into one */
  let left = new Set();
  /** @type {Map<number, number>} where the stacks that jumped this turn came from, by where they landed */
  let cameFrom = new Map();
  /** the same, last turn: a stack going straight back where it came from costs a little, to damp going back and forth */
  let cameBefore = new Map();
  /** the hunt's state when it last changed, and the half-turn it did (see stalled) */
  let lastSig = '';
  let sigSince = 0;
  /** @type {Set<string>} goals dropped for the rest of the turn: no jump toward them was worth making */
  let vetoed = new Set();
  /** @type {Map<number, string>} the goal a stack in a hex was working on, carried over from last turn */
  let remembered = new Map();
  /** @type {Map<number, string>} the same, this turn */
  let doing = new Map();
  /** the settlement a campaign is gathering at, -1 for none (research and growing leave its fleets alone) */
  let gathering = -1;
  /** @type {Uint8Array | null} hexes near enough a landing of ours that a relic there would have been found */
  let searched = null;
  /** @type {Uint8Array | null} hexes already counted into searched */
  let counted = null;
  /** hexes counted into searched so far, and the coverage worked out from them */
  let newly = 0;
  let lastCoverKey = '';
  /** @type {{cover: Uint8Array, coverMax: number} | null} */ let lastCover = null;
  const nearCache = new Map();
  /** @type {Uint8Array | null} does a line between two hexes cross dust: 0 not looked at yet, 1 no, 2 yes (index a × N + b) */
  let dustCache = null;
  /** @type {Map<string, Uint16Array>} */ let fields = new Map();
  let fieldsKey = '';

  /** @param {Game} game @returns {Action} */
  function next(game) {
    if (game.turn !== turn) {
      turn = game.turn; chained = new Set(); left = new Set(); cameBefore = cameFrom; cameFrom = new Map(); vetoed = new Set(); actions = 0;
      remembered = doing; doing = new Map();
    }
    if (game.winner >= 0 || game.current !== civ || ++actions > 80) return { kind: 'end' };
    const v = look(game);
    return settle(game, v) ?? study(game, v) ?? move(game, v) ?? economy(game, v) ?? { kind: 'end' };
  }

  // ------------------------------------------------------------ looking around

  // The galaxy is the same for both civs turned 180°, which takes cell i to N - 1 - i. So that ties are
  // broken the same way for both, civ 1 looks at cells, stacks and the rest in reverse index order.
  /** Order two cells as this civ sees them. @param {number} a @param {number} b */
  const byFrame = (a, b) => (civ === 0 ? a - b : b - a);
  /** The k-th cell in this civ's order. @param {number} N @param {number} k */
  const frame = (N, k) => (civ === 0 ? k : N - 1 - k);
  /** Our stacks, in this civ's order. @param {Game} game */
  const myStacks = (game) => game.stacks.filter((s) => s.owner === civ).sort((a, b) => byFrame(a.cell, b.cell));

  /** Every cell within r of c, in this civ's order. @param {Game} game @param {number} c @param {number} r */
  function near(game, c, r) {
    const k = c * 32 + r;
    let out = nearCache.get(k);
    if (!out) {
      out = within(game.grid, c, r);
      if (civ === 1) out.reverse();
      nearCache.set(k, out);
    }
    return /** @type {number[]} */ (out);
  }

  /** @type {Uint8Array | null} how far each hex is from the nearest dust edge (a line can only cross dust that near) */
  let dustNear = null;
  /** @param {Game} game @param {number} a @param {number} b */
  function dust(game, a, b) {
    if (!dustNear) {
      const N = game.grid.N;
      dustCache = new Uint8Array(N * N);
      dustNear = new Uint8Array(N).fill(255);
      /** @type {number[]} */ const queue = [];
      for (let i = 0; i < N; i++) if (game.dust[i]) { dustNear[i] = 0; queue.push(i); }
      for (let k = 0; k < queue.length; k++) {
        const c = /** @type {number} */ (queue[k]);
        for (let d = 0; d < 6; d++) {
          const n = game.grid.nbr[c * 6 + d];
          if (n >= 0 && dustNear[n] > dustNear[c] + 1) { dustNear[n] = dustNear[c] + 1; queue.push(n); }
        }
      }
    }
    if (dustNear[a] > hexDist(game.grid, a, b) + 1) return false;
    const cache = /** @type {Uint8Array} */ (dustCache), k = a * game.grid.N + b;
    if (!cache[k]) cache[k] = crossesDust(game, a, b) ? 2 : 1;
    return cache[k] === 2;
  }

  /** @type {Map<number, {nb: Int16Array[], d: Uint8Array[]}>} every hex's neighbours within a radius, and how far each is */
  const tables = new Map();
  /** @param {Game} game @param {number} r */
  function table(game, r) {
    let t = tables.get(r);
    if (!t) {
      const g = game.grid;
      /** @type {Int16Array[]} */ const nb = [];
      /** @type {Uint8Array[]} */ const d = [];
      for (let i = 0; i < g.N; i++) {
        const cells = within(g, i, r).filter((x) => x !== i);
        nb.push(Int16Array.from(cells));
        d.push(Uint8Array.from(cells.map((x) => hexDist(g, i, x))));
      }
      t = { nb, d };
      tables.set(r, t);
    }
    return t;
  }

  const foundNeutral = (/** @type {Neutral | null} */ n) => (n && seenBy(n, civ) ? n : null);
  /** A found neutral's garrison as the CPU guesses it from its band (an empty one is known to be empty). @param {Neutral} n */
  const garrisonGuess = (n) => (n.fleets > 0 ? bandGuess(n.fleets) : 0);

  /**
   * Everything the CPU works from, gathered once per action.
   * @param {Game} game
   */
  function look(game) {
    const g = game.grid, N = g.N, p = game.params, rival = 1 - civ;
    const mine = new Uint8Array(N), works = new Uint8Array(N), heldAt = new Uint8Array(N), landCost = new Uint8Array(N);
    const threat = new Float32Array(N);
    /** @type {number[]} */ const own = [];
    /** @type {number[]} */ const theirs = [];
    for (let k = 0; k < N; k++) {
      const i = frame(N, k);
      if (game.owner[i] === civ) { mine[i] = 1; own.push(i); if (working(game, civ, i)) works[i] = 1; }
      else if (game.owner[i] === rival) theirs.push(i);
    }
    let myHeld = 0, theirHeld = 0, accounted = 0;
    /** @type {Map<number, number>} loose relics this civ has found, by hex */
    const loose = new Map();
    for (const r of [...game.relics].sort((a, b) => byFrame(a.cell, b.cell))) {
      if (r.held) {
        heldAt[r.cell]++; accounted++;
        if (game.owner[r.cell] === civ) myHeld++; else if (game.owner[r.cell] === rival) theirHeld++;
      } else if (r.cell < 0) accounted++; // carried: every carrier is visible
      else if (seenBy(r, civ)) { accounted++; loose.set(r.cell, (loose.get(r.cell) ?? 0) + 1); }
    }
    // our settlements within 1 and within safe range of each hex
    const own1 = new Uint8Array(N), ownR = new Uint8Array(N), r0 = safeRange(game, civ);
    for (const o of own) {
      for (const i of near(game, o, 1)) own1[i]++;
      for (const i of near(game, o, r0)) ownR[i]++;
    }
    // rival fleets that could reach each hex on their next turn (long jumps from their settlements too)
    const rr = safeRange(game, rival) + 1;
    /** @type {Stack[]} */ const carriers = [];
    /** @type {Map<number, Stack>} the rival stack in each hex */ const rivalAt = new Map();
    for (const s of [...game.stacks].sort((a, b) => byFrame(a.cell, b.cell))) {
      if (s.owner === civ) continue;
      rivalAt.set(s.cell, s);
      if (s.relic >= 0) carriers.push(s);
      const reach = working(game, rival, s.cell) ? rr + 2 : rr;
      const est = bandGuess(s.fleets);
      for (const i of near(game, s.cell, reach)) threat[i] += est;
    }
    const sight = sightMap(game, civ);
    for (let i = 0; i < N; i++) {
      const terr = foundNeutral(territoryOf(game, i));
      landCost[i] = (isCore(game, i) ? 3 : 0) + (terr && terr.fleets >= p.raidMin && !mine[i] ? 2 : 0);
    }
    // searched: within reveal distance of every hex this civ knows (every landing makes a hex known)
    const reveal = GALAXIES[p.galaxy].reveal;
    if (!searched || !counted) { searched = new Uint8Array(N); counted = new Uint8Array(N); }
    const known = game.civs[civ].known;
    for (let i = 0; i < N; i++) {
      if (!known[i] || counted[i]) continue;
      counted[i] = 1;
      newly++;
      for (const j of near(game, i, reveal)) searched[j] = 1;
    }
    // where an unfound relic could still be, by the placement rule as far as this civ can tell
    const unfound = Math.max(0, game.relics.length - accounted);
    const coverKey = `${newly}:${unfound}:${game.neutrals.filter((n) => seenBy(n, civ)).length}`;
    if (coverKey !== lastCoverKey || !lastCover) { lastCover = coverage(game, unfound); lastCoverKey = coverKey; }
    const { cover, coverMax } = lastCover;
    // travel costs are worked out once a turn: settlements founded during it can't be jumped from or chained through yet anyway
    const key = `${game.turn}:${game.neutrals.filter((n) => seenBy(n, civ)).length}:${level(game, civ, REACH)}`;
    if (key !== fieldsKey) { fields = new Map(); fieldsKey = key; }
    return {
      mine, works, own, theirs, heldAt, own1, ownR, rivalAt, landCost, threat, sight, loose, carriers, cover, coverMax, unfound,
      myHeld, theirHeld, toWin: p.relicsToWin, fa: level(game, civ, FORCE),
      closing: myHeld >= p.relicsToWin, // four held: hold them through the rival's turn
      stalled: stalled(game, `${myHeld}:${theirHeld}:${unfound}:${loose.size}:${carriers.length}`),
      desperate: theirHeld >= p.relicsToWin, // the rival wins at the start of its turn unless one is taken back now
    };
  }
  /** @typedef {ReturnType<typeof look>} View */

  /**
   * Has nothing changed in the hunt (relics held, found and left to find)
   * for stallRounds rounds? Then the CPU takes more risks to break it.
   * @param {Game} game @param {string} sig
   */
  function stalled(game, sig) {
    if (sig !== lastSig) { lastSig = sig; sigSince = game.turn; }
    return game.turn - sigSince >= 2 * T.stall;
  }

  /**
   * For each hex, how many hexes a stack landing there would search that
   * could still hold an unfound relic, by the placement rule as far as this
   * civ can tell (unfound neutrals can't be ruled out).
   * @param {Game} game @param {number} unfound
   */
  function coverage(game, unfound) {
    const g = game.grid, N = g.N, p = game.params, reveal = GALAXIES[p.galaxy].reveal;
    const homes = game.civs.map((c) => c.home);
    const settleable = (/** @type {number} */ i) => (game.terrain[i] === ARM || game.terrain[i] === PERIPHERY) && !foundNeutral(territoryOf(game, i));
    const cover = new Uint8Array(N);
    let coverMax = 0;
    if (unfound <= 0) return { cover, coverMax };
    const s = /** @type {Uint8Array} */ (searched);
    const cand = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (s[i] || homes.some((h) => hexDist(g, i, h) < p.relicHomeGap) || foundNeutral(territoryOf(game, i))) continue;
      if (isCore(game, i) || near(game, i, 2).some(settleable)) cand[i] = 1;
    }
    for (let i = 0; i < N; i++) {
      let c = 0;
      for (const j of near(game, i, reveal)) c += /** @type {number} */ (cand[j]);
      cover[i] = c;
      if (c > coverMax) coverMax = c;
    }
    return { cover, coverMax };
  }

  /**
   * Travel cost between a hex and every other, in half-jumps: a jump costs
   * 2, or 1 into one of our working settlements (it can chain on), plus
   * extra for landing in the core or in a found neutral's territory, and
   * for a jump longer than a hop that lands out of sight. reverse: the cost from each hex to src; otherwise from src.
   * src -1: from the nearest of our settlements.
   * @param {Game} game @param {View} v @param {number} src @param {boolean} reverse
   */
  function field(game, v, src, reverse) {
    const key = (reverse ? 'r' : 'f') + src;
    const got = fields.get(key);
    if (got) return got;
    const g = game.grid, N = g.N, r = safeRange(game, civ), far = hard ? r + 2 : r;
    const { nb, d: dd } = table(game, r);
    // what landing in each hex costs, by a jump within safe range or by a hop
    const base = new Uint8Array(N), pen = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      base[i] = (v.works[i] ? 1 : 2) + v.landCost[i];
      pen[i] = !v.mine[i] && !v.sight[i] ? 2 : 0; // a jump that could scatter out of sight risks the stack; a hop never scatters
    }
    const works = v.own.filter((i) => v.works[i]);
    dust(game, 0, 0);
    const near1 = /** @type {Uint8Array} */ (dustNear);
    const f = new Uint16Array(N).fill(INF);
    const srcs = src >= 0 ? [src] : v.own;
    /** @type {number[][]} */ const buckets = [[...srcs]];
    for (const i of srcs) f[i] = 0;
    /** @param {number} x @param {number} nc */
    const relax = (x, nc) => {
      if (nc >= f[x]) return;
      f[x] = nc;
      let bucket = buckets[nc];
      if (!bucket) { bucket = []; buckets[nc] = bucket; }
      bucket.push(x);
    };
    for (let c = 0; c < buckets.length; c++) {
      const b = buckets[c];
      if (!b) continue;
      for (let k = 0; k < b.length; k++) {
        const y = /** @type {number} */ (b[k]);
        if (f[y] !== c) continue;
        const ns = /** @type {Int16Array} */ (nb[y]), ds = /** @type {Uint8Array} */ (dd[y]);
        for (let j = 0; j < ns.length; j++) {
          const x = /** @type {number} */ (ns[j]), d = /** @type {number} */ (ds[j]);
          const from = reverse ? x : y, to = reverse ? y : x;
          if (d > 1 && /** @type {number} */ (near1[from]) <= d + 1 && !(v.mine[from] && v.mine[to]) && dust(game, from, to)) continue;
          relax(x, c + /** @type {number} */ (base[to]) + (d > 1 ? /** @type {number} */ (pen[to]) : 0));
        }
        // long jumps, from our working settlements only
        if (far === r) continue;
        /** @param {number} from @param {number} to @param {number} x */
        const long = (from, to, x) => {
          const d = hexDist(g, from, to);
          if (d <= r || d > far || (!(v.mine[from] && v.mine[to]) && dust(game, from, to))) return;
          relax(x, c + 2 + /** @type {number} */ (v.landCost[to]) + /** @type {number} */ (pen[to]));
        };
        if (reverse) for (const x of works) long(x, y, x);
        else if (v.works[y]) for (const x of near(game, y, far)) long(y, x, x);
      }
    }
    fields.set(key, f);
    return f;
  }

  /** Turns for a stack in one hex to reach another (about). @param {Game} game @param {View} v @param {number} from @param {number} to */
  const turnsTo = (game, v, from, to) => {
    const c = field(game, v, to, true)[from];
    return c === INF ? INF : c / 2;
  };

  /** Can a stack in one hex jump straight to another this turn? @param {Game} game @param {View} v @param {number} from @param {number} to */
  function oneJump(game, v, from, to) {
    if (from === to) return true;
    const d = hexDist(game.grid, from, to), r = safeRange(game, civ);
    if (d > r && !(hard && v.works[from] && d <= r + 2)) return false;
    return d <= 1 || (v.mine[from] && v.mine[to]) || !dust(game, from, to);
  }

  /** A quick guess at the turns between two hexes, for ranking goals before any travel costs are worked out. @param {Game} game @param {number} from @param {number} to */
  const turnsGuess = (game, from, to) => Math.ceil(hexDist(game.grid, from, to) / safeRange(game, civ));

  /** What a relic is worth to whoever is about to hold this many. @param {number} held */
  const relicWorth = (held) => (hard ? T.worthBase : 80) + T.worthStep * Math.min(held, 3);

  /**
   * What a stack of n fleets is expected to lose to a found neutral's raid,
   * nothing if the neutral is too small to raid.
   * @param {Game} game @param {Neutral} nb @param {number} n
   */
  function raidLoss(game, nb, n) {
    const g = garrisonGuess(nb);
    if (g < game.params.raidMin) return 0;
    return (1 - winChance(n, level(game, civ, FORCE), g - 1, 0)) * 8 * n;
  }

  /** Chance n fleets standing in a hex outlive the raid of a found neutral whose territory it is. @param {Game} game @param {number} cell @param {number} n */
  function raidSurvival(game, cell, n) {
    const terr = foundNeutral(territoryOf(game, cell));
    if (!terr || terr.cell === cell || game.owner[cell] >= 0) return 1;
    const g = garrisonGuess(terr);
    if (g < game.params.raidMin) return 1;
    return 1 - winChance(g - 1, 0, n, level(game, civ, FORCE));
  }

  /**
   * Fleets to leave behind in a hex: a settlement holding relics is held
   * against everything that could reach it; home and the rest keep a share,
   * since a garrison everywhere would leave nothing to move.
   * @param {Game} game @param {View} v @param {number} cell
   */
  function keep(game, v, cell) {
    if (!v.mine[cell] || v.desperate) return 0; // nothing to keep back when the rival wins as its turn starts
    const t = v.threat[cell];
    if (v.heldAt[cell]) return Math.min(hard ? 10 : 8, Math.max(Math.ceil(v.stalled ? t / 2 : t) + 1, v.closing ? 3 : 1));
    if (cell === game.civs[civ].home) return Math.min(KEEP_HOME, Math.ceil(t / 2));
    return Math.min(T.keepRest, Math.ceil(t / 3));
  }

  /** What a hex is likely worth, from what this civ knows. @param {Game} game @param {number} cell */
  function worth(game, cell) {
    if (game.civs[civ].known[cell]) return game.potential[cell];
    const t = game.terrain[cell];
    return t === ARM ? 4 : t === PERIPHERY ? 2 : 0;
  }

  /** Can a settlement be founded here (as far as this civ can tell before landing)? @param {Game} game @param {number} cell */
  const settleable = (game, cell) => (game.terrain[cell] === ARM || game.terrain[cell] === PERIPHERY)
    && game.owner[cell] < 0 && !foundNeutral(territoryOf(game, cell));

  /** Our settlements within r of a hex. @param {Game} game @param {View} v @param {number} cell @param {number} r */
  function ownNear(game, v, cell, r) {
    let n = 0;
    for (const i of near(game, cell, r)) n += v.mine[i];
    return n;
  }

  // ------------------------------------------------------------ planning

  /**
   * The force a target needs: fleets to win the fight with good odds and
   * still take the settlement or neutral (if there is one) more often than
   * not. 99 if out of reach.
   * @param {Game} game @param {View} v @param {number} est @param {number} fd @param {number} value  -1: no settlement to take
   */
  function forceNeeded(game, v, est, fd, value) {
    const want = v.desperate ? 0.3 : hard ? T.forceWant : 0.8;
    for (let n = 1; n <= 24; n++) {
      if (winChance(n, v.fa, est, fd) < want) continue;
      const left = n - Math.ceil(0.6 * est);
      if (value < 0 || left + v.fa + 3 >= value + 4) return n;
    }
    return 99;
  }

  /** The goals worth working toward this action. @param {Game} game @param {View} v @returns {{task: Task, need: number}[]} */
  function goals(game, v) {
    /** @type {{task: Task, need: number}[]} */ const out = [];
    const rival = 1 - civ;
    const rf = level(game, rival, FORCE);
    // relics lying loose that we've found: hold the hex through the rival's turn
    for (const [cell, k] of v.loose) {
      if (isCore(game, cell) && !v.own.some((o) => hexDist(game.grid, o, cell) <= safeRange(game, civ) + 2)) continue;
      const foe = v.rivalAt.get(cell);
      const t = Math.ceil(v.threat[cell]);
      const onSettleable = settleable(game, cell) && game.civs[civ].known[cell];
      let need = Math.max(1, Math.min(8, t + 1), onSettleable ? game.params.foundCost + 1 : 1);
      while (need < 13 && raidSurvival(game, cell, need) < 0.75) need++; // enough to outlast the raids
      if (need >= 13) continue;
      if (foe) need = Math.max(need, forceNeeded(game, v, bandGuess(foe.fleets), rf + (game.owner[cell] === rival ? 1 : 0), -1) + 1);
      out.push({ task: { kind: 'pickup', target: cell, value: k * relicWorth(v.myHeld), key: `p${cell}` }, need });
    }
    // somewhere to settle near a found relic or a carrier of ours far from home: sight, and a delivery point
    /** @type {[number, number][]} hex, how far to look around it */ const spots = [...v.loose.keys()].map((c) => [c, 2]);
    for (const s of myStacks(game)) if (s.relic >= 0) spots.push([s.cell, 3]);
    for (const [cell, r] of spots) {
      if (ownNear(game, v, cell, r) > 0) continue;
      let best = -1, bc = INF;
      for (const i of near(game, cell, r)) {
        if (!settleable(game, i) || isCore(game, i)) continue;
        const c = field(game, v, -1, false)[i] + 2 * hexDist(game.grid, i, cell) - worth(game, i);
        if (c < bc) { bc = c; best = i; }
      }
      if (best >= 0) out.push({ task: { kind: 'anchor', target: best, value: 0.6 * relicWorth(v.myHeld), key: `a${best}` }, need: game.params.foundCost });
    }
    if (!hard) return out; // Easy never plans an attack: it fights only what it happens to land on
    // rival carriers: destroy one and take its relic
    for (const s of v.carriers) {
      const est = bandGuess(s.fleets);
      const fd = rf + (game.owner[s.cell] === rival ? 1 : 0);
      const value = 0.8 * relicWorth(v.theirHeld) + 0.6 * relicWorth(v.myHeld);
      out.push({ task: { kind: 'intercept', target: s.cell, value, key: `i${s.cell}` }, need: forceNeeded(game, v, est, fd, -1) });
    }
    // rival settlements: those holding relics above all
    for (const cell of v.theirs) {
      const k = v.heldAt[cell];
      const last = v.theirs.length === 1;
      let value = 20 + 8 * game.value[cell] + (last ? 200 : 0);
      if (k) value += k * (relicWorth(v.theirHeld) + 0.6 * relicWorth(v.myHeld)) * (v.desperate ? 3 : v.theirHeld >= v.toWin - 1 ? T.press : 1);
      if (!k && !last) continue; // only relics or a knockout are worth a campaign
      const foe = v.rivalAt.get(cell);
      const est = foe ? bandGuess(foe.fleets) : 0;
      out.push({ task: { kind: 'raid', target: cell, value, key: `s${cell}` }, need: forceNeeded(game, v, est, rf + 1, game.value[cell]) });
    }
    // found neutrals: a prize worth a gathered force, once relics are less pressing
    for (const n of [...game.neutrals].sort((a, b) => byFrame(a.cell, b.cell))) {
      if (!seenBy(n, civ)) continue;
      out.push({ task: { kind: 'neutral', target: n.cell, value: 15 + 8 * n.value, key: `n${n.cell}` }, need: forceNeeded(game, v, garrisonGuess(n), 1, n.value) });
    }
    return out;
  }

  /** The settlement a carrier should take its relic to. @param {Game} game @param {View} v @param {Stack} s @returns {Task} */
  function deliverTask(game, v, s) {
    const value = relicWorth(v.myHeld);
    const fourth = v.myHeld + 1 >= v.toWin;
    let best = -1, bestCost = Infinity;
    const from = field(game, v, s.cell, false);
    for (const cell of v.own) {
      if (besieged(game, cell) || from[cell] === INF) continue;
      const t = from[cell] / 2;
      const garrison = stackAt(game, civ, cell)?.fleets ?? 0;
      const exposed = Math.max(0, v.threat[cell] - garrison - (cell === s.cell ? 0 : s.fleets));
      const cost = 30 * t + exposed * (fourth ? 25 : 8) - (cell === game.civs[civ].home ? 5 : 0);
      if (cost < bestCost) { bestCost = cost; best = cell; }
    }
    if (best < 0) best = game.civs[civ].home;
    return { kind: 'deliver', target: best, value, key: `d${best}` };
  }

  /**
   * Hand out goals to stacks. Carriers deliver. Goals that enough fleets
   * can reach this turn take the stacks nearest them; a pickup or a
   * settlement to found sends the nearest stack big enough even when it's
   * further. Then one campaign gathers at the settlement nearest its target
   * (founding a forward base first if none is a jump away). Then spare
   * fleets search, one per scout, and pairs expand.
   * @param {Game} game @param {View} v @returns {Order[]}
   */
  function plan(game, v) {
    /** @type {Order[]} */ const orders = [];
    gathering = -1;
    /** fleets still free in each of our stacks */
    const free = new Map();
    for (const s of myStacks(game)) {
      if (s.ready <= 0) continue;
      if (s.relic >= 0) { orders.push({ cell: s.cell, n: s.ready, task: deliverTask(game, v, s) }); continue; }
      const avail = Math.min(s.ready, s.fleets - keep(game, v, s.cell));
      if (avail > 0) free.set(s.cell, avail);
    }

    /** @param {number} cell @param {number} n */
    const take = (cell, n) => {
      const left = /** @type {number} */ (free.get(cell)) - n;
      if (left <= 0) free.delete(cell); else free.set(cell, left);
    };

    // shadowing: the rival is one relic short, so a campaign gathers near its relic settlements even before it can strike
    const shadowing = T.shadow > 0 && !v.desperate && v.theirHeld === v.toWin - 1;
    const shadowed = (/** @type {Task} */ t) => shadowing && t.kind === 'raid' && v.heldAt[t.target] > 0;

    // goals that need force, best first
    const gs = goals(game, v).filter((x) => !vetoed.has(x.task.key)).map((x) => {
      let soonest = INF;
      for (const [cell] of free) soonest = Math.min(soonest, turnsGuess(game, cell, x.task.target));
      return { ...x, soonest };
    }).filter((x) => (x.need < 99 || shadowed(x.task)) && x.soonest < INF)
      .sort((a, b) => b.task.value / (1 + b.soonest) - a.task.value / (1 + a.soonest));
    /** goals there wasn't enough force for this turn */
    const waiting = [];
    for (const x of gs) {
      const { task, need } = x;
      const exact = task.kind === 'pickup' || task.kind === 'anchor';
      // stacks that can arrive this turn, nearest first (stacks already on it count)
      const close = [...free].map(([cell, n]) => ({ cell, n, t: hexDist(game.grid, cell, task.target) }))
        .filter((c) => oneJump(game, v, c.cell, task.target)).sort((a, b) => a.t - b.t || b.n - a.n);
      const here = close.reduce((t, c) => t + c.n, 0);
      if (here >= need) {
        let sent = 0;
        for (const c of close) {
          if (sent >= need && exact) break;
          const n = exact ? Math.min(c.n, need - sent) : c.n;
          orders.push({ cell: c.cell, n, task });
          take(c.cell, n);
          sent += n;
        }
      } else if (v.desperate && task.kind === 'raid' && here > 0) {
        // the rival wins as its turn starts: whatever can reach a relic settlement goes, whatever the odds
        for (const c of close) { orders.push({ cell: c.cell, n: c.n, task }); take(c.cell, c.n); }
      } else if (exact) {
        // the nearest stack big enough heads that way (a pickup with too few fleets near still goes, and holds what it can)
        const go = [...free].map(([cell, n]) => ({ cell, n, t: turnsGuess(game, cell, task.target) }))
          .filter((c) => c.n >= need || task.kind === 'pickup').sort((a, b) => a.t - b.t || b.n - a.n)[0];
        if (go && go.t < 8) {
          const n = Math.min(go.n, need);
          orders.push({ cell: go.cell, n, task });
          take(go.cell, n);
        }
      } else waiting.push(x);
    }

    // one campaign at a time: gather at our settlement nearest the best target, from where the strike is one jump
    // A civ still building up doesn't campaign, unless the rival is about to win, or there's nowhere left to settle
    // (then a neutral is the way out).
    let room = 0;
    for (const o of v.own) for (const i of near(game, o, safeRange(game, civ))) if (settleable(game, i) && !isCore(game, i)) room++;
    const pressed = v.desperate || v.theirHeld >= v.toWin - 1; // the rival is one relic short, or about to win
    if (hard && (v.own.length >= 4 || pressed || room === 0)) {
      const army = game.stacks.reduce((t, st) => t + (st.owner === civ ? st.fleets : 0), 0);
      // shadowing goes after the relic settlement nearest a settlement of ours (any one taken back will do)
      /** @param {Task} t */
      const reachCost = (t) => {
        const toT = field(game, v, t.target, true);
        let c = INF;
        for (const cell of v.own) if (v.works[cell] && v.landCost[cell] < 2) c = Math.min(c, /** @type {number} */ (toT[cell]));
        return c;
      };
      const first = (/** @type {{task: Task}} */ x) => (shadowed(x.task) ? INF + 1 - reachCost(x.task) : 0);
      for (const x of waiting.sort((a, b) => first(b) - first(a) || b.task.value / b.need - a.task.value / a.need)) {
        const { task, need } = x;
        if (task.kind === 'neutral' && army < need + 3) continue;
        if (task.kind !== 'neutral' && v.own.length < 4 && !pressed) continue;
        if (need > army && !shadowed(task)) continue;
        const toT = field(game, v, task.target, true);
        let rally = -1, rc = INF;
        for (const cell of v.own) {
          if (!v.works[cell] || v.landCost[cell] >= 2) continue;
          if (toT[cell] < rc) { rc = toT[cell]; rally = cell; }
        }
        if (rally < 0) continue;
        gathering = rally;
        const there = free.get(rally) ?? 0;
        if (!oneJump(game, v, rally, task.target)) {
          // too far to strike from any settlement: found a forward base within a long jump of the target,
          // which the gathered fleets can then reach safely (a jump aimed at your own settlement is never lost)
          const r = safeRange(game, civ) + 2;
          const pending = v.own.some((o) => !v.works[o] && hexDist(game.grid, o, task.target) <= r);
          let base = -1, bc = INF;
          if (!pending) {
            const net = field(game, v, -1, false);
            for (const i of near(game, task.target, r)) {
              if (hexDist(game.grid, i, task.target) < 2 || !settleable(game, i) || isCore(game, i) || net[i] === INF) continue;
              const c = /** @type {number} */ (net[i]) + 2 * v.threat[i];
              if (c < bc) { bc = c; base = i; }
            }
          }
          if (base >= 0) {
            const pair = [...free].filter(([, n]) => n >= game.params.foundCost).map(([cell, n]) => ({ cell, n, t: turnsGuess(game, cell, base) })).filter((c) => c.t <= 4).sort((a, b) => a.t - b.t)[0];
            if (pair) {
              orders.push({ cell: pair.cell, n: game.params.foundCost, task: { kind: 'anchor', target: base, value: 0.5 * task.value, key: `a${base}` } });
              take(pair.cell, game.params.foundCost);
            }
          } else if (!pending && there >= need) {
            // nowhere to found one: march on the target together
            orders.push({ cell: rally, n: there, task });
            free.delete(rally);
            break;
          }
        }
        // gather what the target needs (and a little more), nearest first; those already there wait
        const rallyTask = /** @type {Task} */ ({ kind: 'rally', target: rally, value: 0.5 * task.value, key: `r${rally}` });
        let gathered = there;
        free.delete(rally);
        const pool = [...free].filter(([cell]) => v.mine[cell] && turnsGuess(game, cell, rally) <= 4)
          .sort((a, b) => turnsGuess(game, a[0], rally) - turnsGuess(game, b[0], rally));
        for (const [cell, n] of pool) {
          if (gathered >= need + 2) break;
          orders.push({ cell, n, task: rallyTask });
          free.delete(cell);
          gathered += n;
        }
        break;
      }
    }

    // searching and expanding can't help when the rival wins as its turn starts
    if (v.desperate) return orders;

    // searching: a fleet each, from stacks with fleets to spare
    if (v.unfound > 0 && v.coverMax > 0) {
      const small = v.own.length < 4;
      const want = Math.min(v.unfound, (hard && !small ? 2 + (game.turn < 24 ? 1 : 0) : 1) + (v.stalled ? 1 : 0));
      let scouts = 0;
      const lone = [...free].filter(([cell, n]) => !v.mine[cell] && n <= 2);
      const others = [...free].filter(([cell, n]) => (v.mine[cell] || n > 2) && (!small || n !== game.params.foundCost)).sort((a, b) => b[1] - a[1]);
      for (const [cell, n] of [...lone, ...others]) {
        if (scouts >= want) break;
        const t = searchTask(game, v, cell);
        if (!t) continue;
        const size = v.mine[cell] || n > 2 ? 1 : n;
        orders.push({ cell, n: size, task: t });
        scouts++;
        take(cell, size);
      }
    }

    // the rest: expand nearby, a pair at a time
    for (const [cell, n] of free) {
      if (n >= game.params.foundCost) orders.push({ cell, n: Math.min(n, game.params.foundCost + (n >= 4 ? 1 : 0)), task: { kind: 'expand', target: cell, value: 0, key: 'x' } });
      else if (!v.mine[cell]) orders.push({ cell, n, task: { kind: 'expand', target: cell, value: 0, key: 'x' } }); // a straggler heads home or settles
    }
    return orders;
  }

  /** Where a scout from a hex should search next: much unsearched ground, not too far. @param {Game} game @param {View} v @param {number} from */
  function searchTask(game, v, from) {
    const f = field(game, v, from, false);
    const keyed = remembered.get(from) ?? doing.get(from);
    let best = -1, bs = 0;
    for (let k = 0; k < game.grid.N; k++) {
      const i = frame(game.grid.N, k);
      if (!v.cover[i] || f[i] === INF || vetoed.has(`f${i}`)) continue;
      let s = v.cover[i] / Math.pow(1 + f[i] / 2, 1.5) - (isCore(game, i) ? 3 : 0);
      if (keyed === `f${i}`) s *= 1.3;
      if (s > bs) { bs = s; best = i; }
    }
    return best < 0 ? null : /** @type {Task} */ ({ kind: 'search', target: best, value: 10 * v.cover[best], key: `f${best}` });
  }

  // ------------------------------------------------------------ moving

  /**
   * The value of n fleets on this task standing in a hex: how near the goal
   * it is, plus what landing there does at once.
   * @param {Game} game @param {View} v @param {Task} task @param {number} cell @param {number} n @param {boolean} carrying @param {boolean} staying
   */
  function value(game, v, task, cell, n, carrying, staying) {
    const rival = 1 - civ;
    const f = task.kind === 'expand' ? null : field(game, v, task.target, true);
    let s = 0;
    // how near the goal: staying anywhere but the goal itself costs a turn
    // (when the rival wins as its turn starts there is no next turn: only what happens now counts)
    if (f && f[cell] !== INF && !v.desperate) s += task.value * Math.pow(T.decay, f[cell] / 2 + (staying && f[cell] > 0 ? 1 : 0));
    if (task.kind === 'search') s += 3 * v.cover[cell];
    if (isCore(game, cell)) s -= n;
    const terr = foundNeutral(territoryOf(game, cell));
    if (terr && terr.cell !== cell && !v.mine[cell]) s -= raidLoss(game, terr, n);
    const foe = v.rivalAt.get(cell);
    if (foe && !staying) {
      const est = bandGuess(foe.fleets);
      const fd = level(game, rival, FORCE) + (game.owner[cell] === rival ? 1 : 0);
      const p = winChance(n, v.fa, est, fd);
      const stakes = (foe.relic >= 0 ? relicWorth(v.theirHeld) : 0) + (v.loose.get(cell) ?? 0) * 60 + (game.owner[cell] === rival ? 20 + v.heldAt[cell] * 80 : 0);
      const ev = p * (6 * est + stakes) - (v.desperate ? 0 : (1 - p) * 8 * n);
      if (p < (v.desperate ? 0.05 : hard ? FIGHT_MIN : 0.55) || ev <= 0) return s - 60;
      // the goal's value at the target is only got by winning
      if (f && f[cell] === 0) s = s * p;
      return s + ev;
    }
    const nb = foundNeutral(neutralAt(game, cell));
    if (nb && nb.fleets > 0 && !staying) {
      const est = garrisonGuess(nb);
      const p = winChance(n, v.fa, est, 1);
      const ev = p * 6 * est - (1 - p) * 8 * n;
      if (p < (hard ? FIGHT_MIN : 0.55) || ev <= 0) return s - 60;
      if (f && f[cell] === 0) s = s * p;
      s += ev;
    }
    if (carrying && v.mine[cell] && working(game, civ, cell) && !besieged(game, cell)) s += relicWorth(v.myHeld) * (v.myHeld + 1 >= v.toWin ? holdOdds(game, v, cell, n) : 1);
    if (carrying && v.mine[cell] && !working(game, civ, cell) && staying) s += relicWorth(v.myHeld); // delivers as our next turn starts
    if (!carrying && v.loose.has(cell) && game.owner[cell] !== civ) {
      const t = v.threat[cell];
      s += (t < n + 1 ? 1 : 0.4) * relicWorth(v.myHeld) * (staying ? 1 : 0.6);
    }
    if (game.owner[cell] === rival && !foe) {
      const need = game.value[cell] + 4 - n - v.fa;
      const p = Math.min(6, Math.max(0, 7 - need)) / 6;
      s += (20 + 8 * game.value[cell] + v.heldAt[cell] * relicWorth(v.theirHeld)) * (0.3 + 0.7 * p) + (v.theirs.length === 1 ? 200 * p : 0);
      if (staying) s += 15;
    } else if (nb && staying) s += 15;
    if (v.mine[cell] && !staying) {
      // reinforce a threatened settlement
      const t = v.threat[cell];
      const here = stackAt(game, civ, cell)?.fleets ?? 0;
      if (t > here) s += Math.min(n, t - here + 1) * (6 + 3 * v.heldAt[cell]) + (cell === game.civs[civ].home ? 10 : 0);
    }
    if (s > 0) s *= raidSurvival(game, cell, n); // a stack destroyed by a raid gets none of it
    if (task.kind === 'expand' && !v.mine[cell] && !isCore(game, cell)) {
      // somewhere to settle: better land, near relics or ground still to search
      if (n >= game.params.foundCost && settleable(game, cell)) {
        const crowd = v.own1[cell];
        let anchor = 0;
        for (const [c] of v.loose) if (hexDist(game.grid, c, cell) <= 2) anchor += 10;
        s += (3 * worth(game, cell) + anchor + 0.3 * v.cover[cell]) * (crowd ? 0.4 : 1);
      }
      if (!v.ownR[cell]) s -= 4; // out on a limb
    }
    return s;
  }

  /** Chance a settlement holds against what could reach it, if n more fleets stand there. @param {Game} game @param {View} v @param {number} cell @param {number} n */
  function holdOdds(game, v, cell, n) {
    const t = v.threat[cell];
    if (t <= 0) return 1;
    const garrison = (stackAt(game, civ, cell)?.fleets ?? 0) + n;
    return 1 - winChance(Math.round(t), level(game, 1 - civ, FORCE), garrison, v.fa + 1) * 0.8;
  }

  /** @param {Game} game @param {View} v @returns {Action | null} */
  function move(game, v) {
    if (!hard && rng.int(3) === 0) return null; // Easy loses interest and leaves the rest of its fleets for next turn
    const enough = (/** @type {Task} */ t) => (t.kind === 'expand' ? 2 : 0.5);
    for (let tries = 0; tries < 3; tries++) {
      /** @type {{a: Action & {kind: 'jump'}, s: number, task: Task} | null} */ let best = null;
      /** the best jump for each goal, to drop goals no jump is worth making for */
      const bestFor = new Map();
      for (const o of plan(game, v)) {
        const st = stackAt(game, civ, o.cell);
        if (!st || st.ready <= 0) continue;
        const n = Math.min(o.n, st.ready);
        const carrying = st.relic >= 0;
        if (carrying && n < st.fleets && n < st.ready) continue;
        if (o.cell === o.task.target && o.task.kind !== 'expand') { bestFor.set(o.task.key, Infinity); continue; } // there already: staying is the point
        const stay = value(game, v, o.task, o.cell, n, carrying, true);
        const reach = safeRange(game, civ) + (working(game, civ, o.cell) && hard ? 2 : 0);
        for (const to of near(game, o.cell, reach)) {
          if (to === o.cell) continue;
          if (v.mine[to] && chained.has(to) || left.has(to)) continue;
          const pv = preview(game, o.cell, to, n);
          if ('error' in pv) continue;
          const hit = pv.hits / 6;
          const there = value(game, v, o.task, to, pv.n, carrying, false);
          let lossCost = 0, missValue = 0;
          if (pv.outcomes.length) {
            let fleetsLost = 0, miss = 0;
            for (const out of pv.outcomes) {
              fleetsLost += out.lost ? pv.n : out.losses;
              if (!out.lost) miss += value(game, v, o.task, out.cell, pv.n - out.losses, carrying, false);
            }
            lossCost = (fleetsLost / pv.outcomes.length) * 10;
            missValue = miss / pv.outcomes.length;
          }
          const lose = pv.loseChance / 36;
          if (v.desperate) lossCost = 0; // the game is lost unless this works: fleets lost on the way cost nothing
          let s = hit * there + (1 - hit) * (Math.min(missValue, there) - lossCost) - (v.desperate ? 0 : lose * (T.lossCost * pv.n + (carrying ? relicWorth(v.myHeld) : 0))) - stay;
          if (!hard) s -= rng.int(40);
          if (doing.get(o.cell) === o.task.key || remembered.get(o.cell) === o.task.key) s += 1;
          if (cameBefore.get(o.cell) === to && !v.mine[to]) s -= 4;
          if (s > (bestFor.get(o.task.key) ?? -Infinity)) bestFor.set(o.task.key, s);
          if (!best || s > best.s) best = { a: { kind: 'jump', from: o.cell, to, n: pv.n }, s, task: o.task };
        }
      }
      if (best && best.s > enough(best.task)) {
        const a = best.a;
        if (v.mine[a.to]) { chained.add(a.to); chained.add(a.from); }
        left.add(a.from);
        cameFrom.set(a.to, a.from);
        doing.set(a.to, best.task.key);
        return a;
      }
      // no jump worth making: drop the goals that had none for the rest of the turn, and plan again without them
      let dropped = 0;
      for (const [key, s] of bestFor) if (key !== 'x' && s <= 0.5 && !vetoed.has(key)) { vetoed.add(key); dropped++; }
      if (!dropped) return null;
    }
    return null;
  }

  // ------------------------------------------------------------ building

  /** Found settlements where they anchor a relic, deliver one, or sit on good land. @param {Game} game @param {View} v @returns {Action | null} */
  function settle(game, v) {
    const p = game.params;
    for (const s of myStacks(game)) {
      if (s.owner !== civ || game.owner[s.cell] >= 0 || s.fleets < p.foundCost) continue;
      if (buildOptions(game, s.cell).found) continue;
      const pot = game.potential[s.cell];
      if (s.relic >= 0) {
        // a delivery point here, unless one of ours is close and safe
        const t = deliverTask(game, v, s);
        if (turnsTo(game, v, s.cell, t.target) > 1) return { kind: 'found', cell: s.cell };
        continue;
      }
      if (v.loose.has(s.cell)) {
        if (s.fleets > p.foundCost) return { kind: 'found', cell: s.cell }; // found on it: the pickup is delivered at once
        continue;
      }
      let anchor = remembered.get(s.cell) === `a${s.cell}` || doing.get(s.cell) === `a${s.cell}`;
      for (const [c] of v.loose) if (hexDist(game.grid, c, s.cell) <= 2) anchor = true;
      const alone = !v.ownR[s.cell];
      const crowd = v.own1[s.cell];
      if (anchor && !crowd) return { kind: 'found', cell: s.cell };
      if (crowd) continue;
      if (pot >= 3 || (pot >= 2 && (alone || v.cover[s.cell] >= 3))) return { kind: 'found', cell: s.cell };
    }
    return null;
  }

  /** Research when there are fleets to spare at a settlement. @param {Game} game @param {View} v @returns {Action | null} */
  function study(game, v) {
    const civObj = game.civs[civ];
    const wantTechs = Math.floor(game.turn / (hard ? 8 : 14));
    if (civObj.techs.length >= wantTechs || v.desperate) return null;
    for (const s of myStacks(game)) {
      if (s.owner !== civ || game.owner[s.cell] !== civ || s.cell === gathering) continue;
      const opts = buildOptions(game, s.cell);
      const spare = Math.min(s.idle, s.fleets - keep(game, v, s.cell));
      let pick = -1, bestRank = -1;
      civObj.offer.forEach((t, i) => {
        if (opts.research[i] || researchCost(game, civ, t) > spare) return;
        const rank = techRank(game, t);
        if (rank > bestRank) { bestRank = rank; pick = i; }
      });
      if (pick >= 0) return { kind: 'research', cell: s.cell, pick };
    }
    return null;
  }

  /** @param {Game} game @param {View} v @returns {Action | null} */
  function economy(game, v) {
    const mine = myStacks(game);
    const army = mine.reduce((t, s) => t + s.fleets, 0);
    // build fleets: threatened settlements, relic settlements and gathering points first
    const towns = v.own.filter((i) => !buildOptions(game, i).build);
    if (towns.length) {
      const rally = new Set([...doing.values(), ...remembered.values()].filter((k) => k[0] === 'r').map((k) => Number(k.slice(1))));
      const pri = (/** @type {number} */ i) => v.threat[i] * 3 + v.heldAt[i] * 4 + (rally.has(i) ? 6 : 0) + (i === game.civs[civ].home ? 1 : 0);
      towns.sort((a, b) => pri(b) - pri(a) || byFrame(a, b));
      return { kind: 'build', cell: /** @type {number} */ (towns[0]) };
    }
    // grow settlements with fleets that are standing there, keeping some army
    const minArmy = 3 + Math.floor(game.turn / 5);
    if (army > minArmy && !v.desperate) {
      let bestCell = -1, bestPot = 0;
      for (const s of mine) {
        if (game.owner[s.cell] !== civ || s.cell === gathering || buildOptions(game, s.cell).grow) continue;
        if (s.fleets - 1 < keep(game, v, s.cell)) continue;
        const room = game.potential[s.cell] - game.value[s.cell];
        if (room > bestPot) { bestPot = room; bestCell = s.cell; }
      }
      if (bestCell >= 0) return { kind: 'grow', cell: bestCell };
    }
    return null;
  }

  /** How much the CPU wants a tech. @param {Game} game @param {number} t */
  function techRank(game, t) {
    const type = techType(t);
    const have = level(game, civ, type);
    const base = type === REACH ? 6 : type === FOCUS ? 5 : type === INDUSTRY ? 4 : 4;
    const rivalForce = level(game, 1 - civ, FORCE);
    return base - have + (type === FORCE ? rivalForce : 0) + rng.int(2);
  }

  return { next, civ };
}
