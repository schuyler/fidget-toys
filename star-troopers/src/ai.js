// @ts-check
// The CPU player. Plays under the same rules as a person: it sees the board
// (including enemy shock) but never the other side's orders.
//
// Each turn it gives every trooper a goal (a victory hex to take, or one to
// guard), lists candidate orders (where to end up, and how to split the
// remaining points between shooting, dodging and overwatch), scores each
// one against a guess at what the enemy will do, and then picks at random
// among the best few. Picking at random keeps it from being baited: a CPU
// that always makes the single best reply to its prediction is easy to
// read. It uses its own seeded RNG, so games stay reproducible.

import { createRng } from './rng.js';
import { hexDist, reflect } from './hex.js';
import {
  living, usable, spendable, enterCost, blastCells, meanBlastShock, landChance, dodgeValue, BLAST, los, defenceOf, meanFireShock, held, isCover, coverValue,
  inZone, idle, occupants, canShare, flyCost, halfDodge, holdsFromAir, FACTIONS, fireAim, swarmsOf, swarmDodge, blastCM, orderMoveCost,
} from './sim.js';

// The CPU judges cover, defence and damage with the same functions the
// turn is resolved with (coverValue, defenceOf, meanFireShock), so it sees
// whatever the rules say. Its own guesses are only about what the other
// side will do.

/**
 * Overwatch, as it goes in CPU games: it fires about a quarter of the times
 * it's plotted, and the movers it shoots have a defence of about 8 (7.6 to
 * 10.7 by faction: cover, range, the points they're moving and their
 * dodge). Measured in Hard mirror matches, 60 games a faction.
 */
const OVERWATCH_FIRES = 0.25;
const MOVER_DEFENCE = 8;

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Trooper} Trooper */
/** @typedef {import('./sim.js').Order} Order */
/** Line of sight between two cells, with each end's height. @typedef {(a: number, b: number, airA?: boolean, airB?: boolean) => boolean} See */
/** What the CPU knows about flying (all true unless switched off to measure). @typedef {{ landOnHex: boolean, airDanger: boolean, heightSight: boolean }} Know */

/**
 * How the CPU plays each faction, where it differs from the default. The
 * options (DESIGN.md, Measurements 10): `keep` holds points back from the
 * first stage of two, to dodge with in the second; `stayUp` counts ending
 * a stage on the ground as costing that much, unless it's landing to take
 * its hex. The Vell used `keep: 2, stayUp: 6` until they started the game
 * in the air; with both, they were far too strong (Measurements 11, 12),
 * so neither is used now.
 * An entry's `vs` holds changes for playing against one faction: a player
 * knows whom they face, and the forces, so a `vs` entry's `small` holds
 * changes for when its side fields `upTo` troopers or fewer.
 * `reserveWeight` is what points kept for the second stage are worth
 * against dodge spent now; `caution` scales how much it minds where it
 * could be shot or bombed next stage (threatNextTurn).
 * @typedef {{keep?: number, keepFrom?: number, keepNear?: number, stayUp?: number, margin?: number, swarmBombs?: number, hoverHeld?: number, reserveWeight?: number, caution?: number}} Style
 * @type {Partial<Record<import('./sim.js').FactionKey, Style & {vs?: Partial<Record<import('./sim.js').FactionKey, Style & {small?: Style & {upTo: number}}>>}>>}
 */
export const STYLES = {
  // Points kept for the second stage are worth more to the Vell, whose
  // dodge is their whole defence there; and their foes keep more against
  // them (#100; each measured against the CPU before it).
  vell: { reserveWeight: 1.2 },
  // With Lighter's six Terrans, minding the Vell's next shots less: they
  // were kept off the hexes (DESIGN.md, Measurements 18).
  terrans: { vs: { vell: { reserveWeight: 1.6, small: { upTo: 6, caution: 0.6 } } } },
  orrin: { vs: { vell: { reserveWeight: 0.8 } } },
};

/**
 * How it plays everyone, unless STYLES or opts say otherwise. On Hard it
 * picks at random only among candidates within `margin` (1) of the best:
 * better play than taking any of the top three, however far apart
 * (DESIGN.md, Measurements 10). `swarmBombs` counts a bomb's damage for
 * every member of a swarm, not one (0 = off).
 */
const DEFAULT_STYLE = { keep: 0, keepFrom: 1, keepNear: 0, stayUp: 0, margin: 1, swarmBombs: 0, hoverHeld: 0, reserveWeight: 0.4, caution: 1 };
/** The CPU before styles (style: false). */
const PLAIN_STYLE = { keep: 0, keepFrom: 1, keepNear: 0, stayUp: 0, margin: Infinity, swarmBombs: 0, hoverHeld: 0, reserveWeight: 0.4, caution: 1 };

/** How far from its hex a supporting trooper wants to be, at most. */
const SUPPORT_RANGE = 4;

/**
 * Somewhere a trooper could end the stage: a cell and a height, what it
 * costs to get there, and the path.
 * @typedef {{ cell: number, air: boolean, cost: number, path: number[] }} Spot
 */

/** Map key for a spot. */
const key = (/** @type {number} */ cell, /** @type {boolean} */ air) => cell * 2 + (air ? 1 : 0);

/**
 * @param {number} side
 * @param {number} seed
 * @param {{level?: 'easy'|'hard', bombAware?: boolean, fly?: boolean, landOnHex?: boolean, airDanger?: boolean, heightSight?: boolean,
 *   reserveWeight?: number, bombReserve?: boolean, keep?: number, keepFrom?: number, keepNear?: number, stayUp?: number, focusHexes?: number, margin?: number, swarmBombs?: number, hoverHeld?: number, caution?: number, style?: boolean,
 *   swarmPlan?: number, swarmShots?: number, swarmAssume?: number, swarmPass?: number, swarmJoin?: number, stackRisk?: number, swarmForms?: number, formWeight?: number, anchorKeep?: number, easyStage?: number, easyHold?: number, ties?: number, tieParts?: number,
 *   onDecide?: (info: {trooper: Trooper, goal: number, chosen: any, cands: any[], threatAt: Map<number, number>}) => void}} [opts]
 *   fly: false keeps it on the ground (a walker, as the CPU was before
 *   flight). landOnHex, airDanger and heightSight are on unless switched
 *   off, to measure what each part of flying is worth: knowing only the
 *   ground holds a hex, allowing for halved dodge in its danger estimates,
 *   and knowing sight depends on height. keep, stayUp and margin override
 *   the faction's STYLES entry for every faction it plays; style: false
 *   plays every faction the default way (the CPU before STYLES).
 *   reserveWeight and focusHexes are for experiments. bombReserve (on;
 *   0 for the CPU before it) also values points kept back by the bombs
 *   they'd make scatter next stage (DESIGN.md, Measurements 14). swarmPlan
 *   (on; 0 for the CPU before it) plans swarm formations and swarm shots
 *   whenever the game has swarms (DESIGN.md, Measurements 17); the other
 *   swarm options tune it (#100). easyHold
 *   is how often Easy keeps to a hex its best order holds (0.5; 0 for the
 *   CPU before it); easyStage plays one stage the Easy way, for measuring.
 *   ties (off; for measuring, #185) breaks ties from its own RNG instead of
 *   by cell, direction and trooper order, which are mirror-symmetric
 *   between the sides but not otherwise; tieParts picks which (a mask:
 *   1 the order of spots, candidates and targets, 2 the direction order
 *   of paths, 4 goal ties, 8 the order troopers are planned in; all by
 *   default). onDecide is a debugging hook: it sees every candidate and
 *   the pick.
 */
export function createAI(side, seed, opts = {}) {
  const rng = createRng(seed);
  const level = opts.level ?? 'hard';
  const fly = opts.fly ?? true;
  // (Experimental) how many Meeting hexes to go for (0 = all).
  const bombReserve = opts.bombReserve ?? true;
  const focusHexes = Number(opts.focusHexes ?? 0);
  // Swarms (#100): swarmPlan has the Vell value the dodge they share in
  // swarms, at both levels, whenever the game has them; swarmShots is how many swarm shots to try as
  // whole-side plans (0 = none); swarmPass re-plans the Vell once everyone's
  // plan is known; swarmJoin adds spots that make a swarm with friends;
  // stackRisk is the share of a blast at a friend that a Vell ending in its
  // reach expects to draw; swarmAssume is the points a mate is expected to
  // dodge with next turn.
  const swarmPlan = Number(opts.swarmPlan ?? 1);
  const swarmShots = Number(opts.swarmShots ?? 3);
  const swarmAssume = Number(opts.swarmAssume ?? 2);
  const swarmPass = Number(opts.swarmPass ?? 1);
  const swarmJoin = Number(opts.swarmJoin ?? 1);
  const stackRisk = Number(opts.stackRisk ?? 1);
  // swarmForms: how many swarm formations (three Vell ending in a triangle)
  // to try as whole-side plans; formWeight: what the dodge of the two others
  // in a swarm it ends in is worth next stage, against dodge spent now.
  const swarmForms = Number(opts.swarmForms ?? 3);
  const formWeight = Number(opts.formWeight ?? 0.4);
  // In the first of two stages a formation's anchor keeps at least
  // anchorKeep points (in the air) to dodge for the swarm in the second
  // (the original's Killer Swarm "with one detailed to provide defensive
  // cover", 44.2); 0 = no anchor.
  const anchorKeep = Number(opts.anchorKeep ?? 4);
  // (For measuring) plays that stage of each turn the Easy way, whatever the level.
  const easyStage = Number(opts.easyStage ?? 0);
  // How often Easy keeps to a hex its best order holds (DESIGN.md,
  // Measurements 16; 0 for the CPU before it).
  const easyHold = Number(opts.easyHold ?? 0.5);
  // (For measuring, #185) which ties to break at random: see above.
  const tieParts = opts.ties ? Number(opts.tieParts ?? 15) : 0;
  const tieOrder = !!(tieParts & 1), tieDirs = !!(tieParts & 2), tieGoals = !!(tieParts & 4), tiePlan = !!(tieParts & 8);
  /** Shuffles an array in place from the CPU's RNG. @template T @param {T[]} a @returns {T[]} */
  const shuffle = (a) => {
    for (let i = a.length - 1; i > 0; i--) { const j = rng.int(i + 1); const x = a[i]; a[i] = a[j]; a[j] = x; }
    return a;
  };
  /** A random direction order for one search (tieDirs). */
  const dirOrder = () => (tieDirs ? shuffle([0, 1, 2, 3, 4, 5]) : undefined);
  /** Random numbers drawn once a game, by trooper (-1 - id) and by cell (tieGoals, tiePlan). @type {Map<number, number>} */
  const drawnFor = new Map();
  const drawn = (/** @type {number} */ k) => { let v = drawnFor.get(k); if (v === undefined) { v = rng.int(1 << 30); drawnFor.set(k, v); } return v; };
  /** Its troopers in the order it plans them: by id, or (tiePlan) in an order drawn once a game. @param {Trooper[]} ts */
  const planOrder = (ts) => (tiePlan ? ts.slice().sort((a, b) => drawn(-1 - a.id) - drawn(-1 - b.id)) : ts);
  /**
   * How it plays a faction against another: its STYLES entry and the
   * entry's changes against that foe, and for a small squad (unless
   * style: false), with anything given in opts on top.
   * @param {import('./sim.js').FactionKey} faction @param {import('./sim.js').FactionKey} [foe] @param {number} [size]  its squad at the start
   */
  const styleOf = (faction, foe, size = Infinity) => {
    const entry = STYLES[faction];
    const against = (foe && entry?.vs?.[foe]) ?? {};
    const small = against.small && size <= against.small.upTo ? against.small : {};
    const base = opts.style === false ? PLAIN_STYLE : { ...DEFAULT_STYLE, ...entry, ...against, ...small };
    return {
      reserveWeight: Number(opts.reserveWeight ?? base.reserveWeight),
      keep: Number(opts.keep ?? base.keep),
      keepFrom: Number(opts.keepFrom ?? base.keepFrom),
      keepNear: Number(opts.keepNear ?? base.keepNear),
      stayUp: Number(opts.stayUp ?? base.stayUp),
      margin: Number(opts.margin ?? base.margin),
      swarmBombs: Number(opts.swarmBombs ?? base.swarmBombs),
      hoverHeld: Number(opts.hoverHeld ?? base.hoverHeld),
      caution: Number(opts.caution ?? base.caution),
    };
  };
  /** @type {Know} */
  const know = { landOnHex: opts.landOnHex ?? true, airDanger: opts.airDanger ?? true, heightSight: opts.heightSight ?? true };
  /** Assault attacker: the two victory hexes it means to take, chosen once. */
  let focus = /** @type {number[]|null} */ (null);

  /**
   * Orders for this side's living troopers, indexed by trooper id.
   * @param {Game} game
   * @returns {(Order|null)[]}
   */
  function plan(game) {
    const p = game.params;
    const g = game.grid;
    const mine = living(game, side);
    const foes = living(game, 1 - side);
    /** @type {(Order|null)[]} */
    const orders = game.troopers.map(() => null);
    if (!mine.length || !foes.length) return orders;
    // Its squad as it started (the forces), fallen included.
    const squad = game.troopers.filter((t) => t.side === side).length;

    // Line-of-sight cache for this turn, by the two cells and whether both
    // ends are in the air (the only thing about height that matters to it).
    /** @type {Map<number, boolean>} */
    const losCache = new Map();
    /** @type {See} */
    const see = (a, b, airA = false, airB = false) => {
      const both = know.heightSight && airA && airB;
      const k = (a < b ? a * g.N + b : b * g.N + a) * 2 + (both ? 1 : 0);
      let v = losCache.get(k);
      if (v === undefined) { v = los(game, a, b, both, both); losCache.set(k, v); }
      return v;
    };
    // For each foe, how many of ours it can see now: a shot is split among them.
    const watchers = new Map(foes.map((f) => [f.id, new Set(mine.filter((m) => see(f.cell, m.cell, f.air, m.air)).map((m) => m.id))]));
    /** How many of ours a foe would split its fire between, if `t` were somewhere it can see. */
    const shareOf = (/** @type {Trooper} */ f, /** @type {Trooper} */ t) => {
      const w = /** @type {Set<number>} */ (watchers.get(f.id));
      return Math.max(1, w.size + (w.has(t.id) ? 0 : 1));
    };

    const { goals, takers } = assignGoals(game, mine);
    /** @type {Map<number, Int32Array>} */
    const walkDist = new Map();
    for (const cell of new Set(goals.values())) walkDist.set(cell, costField(game, cell));

    /** @type {Map<number, number[]>} end cell -> friends planned to end there */
    const enders = new Map();
    /** @type {{id: number, start: number, path: number[], air: boolean}[]} */
    const friendPlans = [];                   // moves already planned this turn (air: the height it moves at)
    const allocated = foes.map(() => 0);      // shock we expect friends to deal each foe
    const urgency = 1 + (2 * game.turn) / p.turnLimit;
    /**
     * Each planned trooper's order, where it ends, and the shock it expects
     * to deal each foe (to take back out of `allocated` if it's re-planned).
     * @type {Map<number, {order: Order, end: number, endAir: boolean, alloc: {fi: number, amount: number}[]}>}
     */
    const plans = new Map();
    // swarmPlan: the Vell value the dodge they share in swarms (three that
    // all touch each other; sim.js swarmsOf), now and next stage, and try
    // swarm shots (swarmShots) as whole-side alternatives.
    const swarming = !!p.swarm && swarmPlan > 0;
    const isVell = (/** @type {Trooper} */ t) => !!FACTIONS[t.faction].alwaysInCommand;
    const plannedDodge = (/** @type {Trooper} */ m) => {
      const pl = plans.get(m.id);
      return pl ? dodgeValue(game, m, pl.order.dodge, halfDodge(m, pl.order)) : 0;
    };
    /** Points a friend should have to dodge with next stage (next turn, after the second). */
    const nextRoom = (/** @type {Trooper} */ f) => {
      if (p.stages !== 2) return usable(f);
      if (game.stage !== 1) return Math.min(p.stageCap, usable(f));
      const pl = plans.get(f.id);
      const o = pl ? pl.order : null;
      const used = o ? orderMoveCost(game, f, o) + o.fire + o.dodge + o.overwatch + (o.launch ?? 0) : 0;
      return Math.max(0, Math.min(p.stageCap, usable(f) - used));
    };
    /** The swarms each Vell is in where everyone starts the stage (fire comes in there). */
    const startSwarms = new Map(mine.map((m) => [m.id, swarming ? swarmsOf(game, m) : []]));
    /**
     * Pairs of planned friends that would make a swarm with a Vell ending at
     * `cell`: both planned to end next to it and to each other.
     * @param {Trooper} t @param {number} cell
     */
    const endPairs = (t, cell) => {
      if (!swarming || !isVell(t)) return [];
      const near = [...plans.entries()].filter(([id, pl]) => isVell(game.troopers[id]) && id !== t.id && hexDist(g, pl.end, cell) === 1);
      /** @type {[Trooper, Trooper][]} */
      const out = [];
      for (let i = 0; i < near.length; i++) {
        for (let j = i + 1; j < near.length; j++) {
          if (hexDist(g, near[i][1].end, near[j][1].end) === 1) out.push([game.troopers[near[i][0]], game.troopers[near[j][0]]]);
        }
      }
      return out;
    };
    /** Would t's move and a friend's planned one block each other? */
    const blocks = (/** @type {Trooper} */ t, /** @type {number[]} */ path, /** @type {typeof friendPlans[number]} */ f) => (
      f.id !== t.id && clash(t.cell, path, f.start, f.path));

    /** Records a trooper's plan. */
    const commit = (/** @type {Trooper} */ m, /** @type {any} */ pick, /** @type {{fi: number, amount: number}[]} */ alloc) => {
      const order = pick ? { ...pick.order, path: pick.order.path.slice() } : idle();
      const endCell = pick ? pick.end : m.cell;
      const endAt = pick ? pick.air : m.air;
      orders[m.id] = order;
      plans.set(m.id, { order, end: endCell, endAir: endAt, alloc });
      // With no candidate it stands idle, and claims nothing.
      if (pick) {
        friendPlans.push({ id: m.id, start: m.cell, path: order.path, air: m.air || endAt });
        enders.set(endCell, [...(enders.get(endCell) ?? []), m.id]);
      }
      for (const { fi, amount } of alloc) allocated[fi] += amount;
    };
    /** Takes a trooper's plan back out, to plan it again. */
    const uncommit = (/** @type {Trooper} */ t) => {
      const pl = plans.get(t.id);
      if (!pl) return;
      for (const { fi, amount } of pl.alloc) allocated[fi] -= amount;
      plans.delete(t.id);
      const k = friendPlans.findIndex((f) => f.id === t.id);
      if (k >= 0) friendPlans.splice(k, 1);
      const left = (enders.get(pl.end) ?? []).filter((id) => id !== t.id);
      if (left.length) enders.set(pl.end, left); else enders.delete(pl.end);
    };

    /**
     * A swarm shot being tried: who's in it, its lead, the target and the
     * points each puts in.
     * @typedef {{ids: number[], lead: number, target: number, points: number}} SwarmShot
     */
    /** @type {SwarmShot|null} */
    let forced = null;
    /** @type {Map<number, number>} trooper id -> the cell it must end the stage in (a swarm formation being tried) */
    let forcedEnds = new Map();
    /** The formation's anchor, keeping its points for the second stage (-1 = none). */
    let anchorId = -1;

    /**
     * Plans one trooper.
     * @param {Trooper} t
     */
    const planOne = (t) => {
      const { keep, keepFrom, keepNear, stayUp, margin, hoverHeld, reserveWeight, caution } = styleOf(t.faction, foes[0].faction, squad);
      const inShot = forced && forced.ids.includes(t.id) ? forced : null;
      let budget = spendable(game, t);
      // Keep points back for the second stage, from turn keepFrom on, and
      // (with keepNear) only with an enemy within that many cells.
      const danger = !keepNear || foes.some((f) => hexDist(g, t.cell, f.cell) <= keepNear);
      if (!inShot && keep && p.stages === 2 && game.stage === 1 && game.turn >= keepFrom && danger) budget = Math.max(0, budget - keep);
      const goal = /** @type {number} */ (goals.get(t.id));
      // Guarding a hex it already holds from the air, rather than standing on it.
      const hover = !!hoverHeld && FACTIONS[t.faction].airDodge && game.victory.some((v) => v.cell === goal && v.owner === side);
      const wd = /** @type {Int32Array} */ (walkDist.get(goal));
      /**
       * Points still to spend to stand on the goal from a spot: walking or
       * flying, whichever is cheaper (landing is free).
       */
      const gd = (/** @type {number} */ cell, /** @type {boolean} */ air) => {
        const flight = Math.ceil(hexDist(g, cell, goal) / 2);
        if (air) return flight;
        return fly ? Math.min(wd[cell], p.takeoff + flight) : wd[cell];
      };
      const gdHere = gd(t.cell, t.air);

      // Where it could end the stage, walking or flying, within its points,
      // in an order that's the same for both sides once the map is
      // mirrored, so ties never favour one side.
      const reachable = spots(game, t, budget, [t], fly, dirOrder()).filter((s) => s.cell === t.cell || !enders.has(s.cell))
        .filter((s) => !inShot || budget - s.cost >= inShot.points)
        .filter((s) => !forcedEnds.has(t.id) || s.cell === forcedEnds.get(t.id))
        .filter((s) => t.id !== anchorId || (budget - s.cost >= Math.min(anchorKeep, budget) && (s.air || !FACTIONS[t.faction].airDodge)));
      if (tieOrder) shuffle(reachable);
      const byKey = new Map(reachable.map((s) => [key(s.cell, s.air), s]));

      // Candidate end spots: where it stands, the goal and the cells round
      // it, the spots that make the most progress, and the best cover in
      // reach with a view of the enemy.
      /** @type {Set<Spot>} */
      const ends = new Set();
      const here = byKey.get(key(t.cell, t.air));
      if (here) ends.add(here);
      const progress = (/** @type {Spot} */ s) => gd(s.cell, s.air);
      reachable.slice().sort((a, b) => progress(a) - progress(b) || a.cost - b.cost).slice(0, 6).forEach((s) => ends.add(s));
      reachable.filter((s) => hexDist(g, s.cell, goal) <= 1).forEach((s) => ends.add(s));
      reachable
        .filter((s) => isCover(game, s.cell, s.air) && foes.some((f) => see(s.cell, f.cell, s.air, f.air)))
        .sort((a, b) => coverValue(game, b.cell, b.air) - coverValue(game, a.cell, a.air) || progress(a) - progress(b))
        .slice(0, 4).forEach((s) => ends.add(s));
      // The safest places to be next turn, and cover on the way to the goal.
      /** @type {Map<number, number>} */
      const threatAt = new Map();
      const friendEnds = new Set(friendPlans.map((f) => (f.path.length ? f.path[f.path.length - 1] : f.start)));
      for (const s of reachable) threatAt.set(key(s.cell, s.air), threatNextTurn(game, t, s.cell, s.air, foes, see, shareOf, friendEnds));
      // stackRisk (swarming): the enemy aims its bombs where they'll hit
      // most, so ending where a bomb at a friend would reach draws a share
      // of that blast: stackRisk of it, for each such friend.
      if (swarming && stackRisk > 0 && p.launched && isVell(t)) {
        /** @type {Map<number, number>} cell -> risk from friends' blasts reaching it, per point of blast strength */
        const risk = new Map();
        for (const pl of plans.values()) {
          for (const { cell, dist } of blastCells(game, pl.end)) risk.set(cell * 4 + dist, (risk.get(cell * 4 + dist) ?? 0) + 1);
        }
        for (const s of reachable) {
          let add = 0;
          for (let d = 0; d <= 2; d++) {
            const k = risk.get(s.cell * 4 + d) ?? 0;
            if (k) add += k * stackRisk * meanBlastShock(game, BLAST[d], s.cell, s.air);
          }
          if (add) threatAt.set(key(s.cell, s.air), /** @type {number} */ (threatAt.get(key(s.cell, s.air))) + add);
        }
      }
      const threatOf = (/** @type {Spot} */ s) => /** @type {number} */ (threatAt.get(key(s.cell, s.air)));
      reachable.slice()
        .sort((a, b) => threatOf(a) - threatOf(b) || progress(a) - progress(b))
        .slice(0, 4).forEach((s) => ends.add(s));
      reachable.filter((s) => isCover(game, s.cell, s.air))
        .sort((a, b) => progress(a) - progress(b)).slice(0, 3).forEach((s) => ends.add(s));
      // Support positions: near the goal, with a view of it, as safe as possible.
      const taker = takers.has(t.id);
      if (!taker) {
        reachable.filter((s) => hexDist(g, s.cell, goal) <= SUPPORT_RANGE && see(s.cell, goal, s.air, false))
          .sort((a, b) => threatOf(a) - threatOf(b) || progress(a) - progress(b))
          .slice(0, 4).forEach((s) => ends.add(s));
      }
      // Joining friends: spots that would make a swarm with two planned friends.
      if (swarming && swarmJoin && isVell(t)) {
        reachable.filter((s) => endPairs(t, s.cell).length > 0)
          .sort((a, b) => threatOf(a) - threatOf(b) || progress(a) - progress(b)).slice(0, 4).forEach((s) => ends.add(s));
      }

      // This stage's fire comes in at where everyone starts: in a swarm
      // there, its mates' planned dodge adds to its defence (the best swarm,
      // if it's in two).
      const mySwarms = /** @type {Trooper[][]} */ (startSwarms.get(t.id) ?? []);
      const mateDodge = (/** @type {Trooper[]} */ sw, /** @type {Trooper} */ except) => sw.reduce((a, m) => a + (m === except ? 0 : plannedDodge(m)), 0);
      const extraDef = mySwarms.reduce((best, sw) => Math.max(best, mateDodge(sw, t)), 0);
      // What its own dodge (worth `dv`) saves its mates in those swarms this stage.
      /** @type {Map<number, number>} */
      const mateSaving = new Map();
      const savesMates = (/** @type {number} */ dv) => {
        if (!mySwarms.length || dv <= 0) return 0;
        let v = mateSaving.get(dv);
        if (v === undefined) {
          v = 0;
          const seen = new Set();
          for (const sw of mySwarms) for (const m of sw) {
            if (m === t || seen.has(m.id)) continue;
            seen.add(m.id);
            // The rest of the best swarm m shares with t, without t's dodge.
            const others = (/** @type {Trooper[][]} */ (startSwarms.get(m.id) ?? [])).filter((s) => s.includes(t))
              .reduce((best, s) => Math.max(best, s.reduce((a, x) => a + (x === m || x === t ? 0 : plannedDodge(x)), 0)), 0);
            const pl = plans.get(m.id);
            const o = pl ? pl.order : null;
            v += 1.1 * (1 + (2 * m.shock) / m.pool) * (incomingOn(game, m, o, others, foes, see, shareOf) - incomingOn(game, m, o, others + dv, foes, see, shareOf));
          }
          mateSaving.set(dv, v);
        }
        return v;
      };
      // Bombs aimed at it this stage go off after movement: friends ending
      // in the blast radius add their dodge (rule 10.14), and so do the
      // members of any swarm it ends in (#100).
      const reachHere = new Set(blastCells(game, t.cell).map((b) => b.cell));
      const blastFriends = swarming && isVell(t) ? [...plans.entries()].filter(([, pl]) => reachHere.has(pl.end)).map(([id]) => game.troopers[id]) : [];
      const cmFrom = (/** @type {Spot} */ s) => {
        if (!swarming || !isVell(t)) return 0;
        const set = new Set(blastFriends);
        let bestPair = null, bestDv = 0;
        for (const pair of endPairs(t, s.cell)) {
          const dv = pair.reduce((a, m) => a + (set.has(m) ? 0 : plannedDodge(m)), 0);
          if (dv > bestDv) { bestDv = dv; bestPair = pair; }
        }
        if (bestPair) for (const m of bestPair) set.add(m);
        let cm = 0;
        for (const m of set) cm += plannedDodge(m);
        return cm;
      };
      // What its dodge (worth `dv`) saves friends from bombs aimed at them
      // this stage, ending at `cell`: it counts against a bomb whose blast
      // reaches it (rule 10.14), or reaches a friend it ends in a swarm with.
      const friends = swarming && isVell(t) && p.launched ? mine.filter((m) => m !== t) : [];
      const launchers = foes.filter((f) => !f.heavy && spendable(game, f) >= p.minLaunch);
      const bestLauncher = launchers.length ? launchers.reduce((a, f) => (f.aim > a.aim ? f : a)) : null;
      /** @type {Map<number, number>} */
      const shieldCache = new Map();
      const shields = (/** @type {number} */ cell, /** @type {number} */ dv) => {
        if (!friends.length || !bestLauncher || dv <= 0) return 0;
        const k = cell * 1024 + dv;
        let v = shieldCache.get(k);
        if (v !== undefined) return v;
        v = 0;
        const pts = Math.min(spendable(game, bestLauncher), p.stages === 2 ? p.stageCap : Infinity);
        const swarmWith = new Set(endPairs(t, cell).flat().map((m) => m.id));
        for (const m of friends) {
          const reach = blastCells(game, m.cell);
          // Where m will be when it goes off, if it's planned; else where it is.
          const pl = plans.get(m.id);
          const at = pl ? pl.end : m.cell, atAir = pl ? pl.endAir : m.air;
          const hit = reach.find((b) => b.cell === at);
          if (!hit || !(reach.some((b) => b.cell === cell) || swarmWith.has(m.id))) continue;
          const own = pl ? dodgeValue(game, m, pl.order.dodge, halfDodge(m, pl.order)) : 0;
          const sd = bestLauncher.aim * pts - (Math.ceil(hexDist(g, bestLauncher.cell, m.cell) / 5) + own);
          const blast = meanBlastShock(game, BLAST[hit.dist], at, atAir) * Math.min(1, 0.25 * launchers.length);
          v += 1.1 * (1 + (2 * m.shock) / m.pool) * blast * (landChance(sd) - landChance(sd - dv));
        }
        shieldCache.set(k, v);
        return v;
      };

      // Who can it shoot from where it stands? (Fire happens before moving.)
      const targets = foes.filter((f) => see(t.cell, f.cell, t.air, f.air));
      if (tieOrder) shuffle(targets);

      // The best bomb it could launch from here, if any is worth it.
      const bomb = p.launched && !inShot ? planLaunch(game, t, budget, foes, friendPlans, allocated, tieOrder ? shuffle(foes.slice()) : foes) : null;

      /** @type {{order: Order, score: number, given: number, target: number, dealt: number, end: number, air: boolean, bomb: boolean, mates: number, formation: number, threat: number}[]} */
      const cands = [];
      for (const end of ends) {
        const path = end.path;
        // Two friends stepping into one cell, or swapping, both get blocked.
        if (friendPlans.some((f) => blocks(t, path, f))) continue;
        const left = budget - end.cost;
        /** @type {{fire: number, dodge: number, overwatch: number, reserve?: number, launch?: number}[]} */
        let splits;
        if (t.id === anchorId) {
          // The anchor keeps everything its move leaves.
          splits = [{ fire: 0, dodge: 0, overwatch: 0, reserve: left }];
        } else if (inShot) {
          // In a swarm shot: its share of the shot and no dodge; the rest kept or on overwatch.
          const rest = left - inShot.points;
          splits = [{ fire: inShot.points, dodge: 0, overwatch: 0 }];
          if (rest > 0) splits.push({ fire: inShot.points, dodge: 0, overwatch: rest });
          if (rest > 0 && p.stages === 2 && game.stage === 1) splits.push({ fire: inShot.points, dodge: 0, overwatch: 0, reserve: rest });
        } else {
          splits = splitsFor(left, targets.length > 0, p.maxShot);
          // A bomb, if there's one worth launching and it won't land on us.
          if (bomb && left >= bomb.points && !bomb.reach.has(end.cell)) {
            splits.push({ fire: 0, dodge: left - bomb.points, overwatch: 0, launch: bomb.points });
          }
          // In the first of two stages, points not spent now are there to
          // dodge with in the second: offer versions that hold some back.
          if (p.stages === 2 && game.stage === 1) {
            for (const sp of splits.slice()) {
              if (sp.dodge > 0) splits.push({ ...sp, dodge: Math.floor(sp.dodge / 2), reserve: sp.dodge - Math.floor(sp.dodge / 2) });
              if (sp.dodge > 1) splits.push({ ...sp, dodge: 0, reserve: sp.dodge });
            }
          }
        }
        const threat = threatOf(end);
        // Friends it would make a swarm with next stage, and the dodge they
        // should have for it then: in the first of two stages, what they keep
        // back is theirs to dodge with in the second; otherwise swarmAssume
        // points each next turn.
        const pairs = endPairs(t, end.cell);
        let friendsDodge = 0, nextMates = /** @type {Trooper[]} */ ([]);
        for (const pair of pairs) {
          let dv = 0;
          for (const f of pair) {
            const pl = /** @type {NonNullable<ReturnType<typeof plans.get>>} */ (plans.get(f.id));
            const pts = p.stages === 2 && game.stage === 1 ? nextRoom(f) : Math.min(swarmAssume, nextRoom(f));
            dv += dodgeValue(game, f, pts, halfAt(game, f, pl.endAir, know));
          }
          if (dv > friendsDodge) { friendsDodge = dv; nextMates = pair; }
        }
        const formation = friendsDodge > 0
          ? Math.min(threat, fireSavingAt(game, t, end.cell, end.air, foes, see, friendsDodge) + bombSavingAt(game, end.cell, end.air, foes, friendsDodge))
            * formWeight * (1 + (2 * t.shock) / t.pool)
          : 0;
        const extraCM = cmFrom(end);
        for (const sp of splits) {
          let bestTarget = -1, dealt = 0, killBonus = 0;
          if (inShot) {
            bestTarget = inShot.target;
            if (inShot.lead === t.id) {
              const f = game.troopers[inShot.target];
              const d = expectedShock(game, t, f, sp.fire * inShot.ids.length);
              const fi = foes.indexOf(f);
              const remaining = usable(f) - allocated[fi];
              dealt = Math.min(d, Math.max(0, remaining));
              killBonus = d >= remaining && remaining > 0 ? 4 + f.pool / 3 : 0;
            }
          } else if (sp.fire > 0) {
            for (const f of targets) {
              const d = expectedShock(game, t, f, sp.fire);
              const fi = foes.indexOf(f);
              const remaining = usable(f) - allocated[fi];
              const useful = Math.min(d, Math.max(0, remaining));
              const kb = d >= remaining && remaining > 0 ? 4 + f.pool / 3 : 0;
              if (useful + kb > dealt + killBonus) { bestTarget = f.id; dealt = useful; killBonus = kb; }
            }
            if (bestTarget < 0) continue;
          }
          const launching = (sp.launch ?? 0) > 0 && bomb !== null;
          /** @type {Order} */
          const order = { path, target: bestTarget, fire: bestTarget >= 0 ? sp.fire : 0, dodge: sp.dodge, overwatch: sp.overwatch,
            launch: launching ? sp.launch : 0, launchAt: launching && bomb ? bomb.cell : -1 };
          if (inShot) order.swarmLead = inShot.lead;
          if (end.air !== t.air) order.air = end.air;
          let score = scoreOrder(game, t, order, end, goal, gd, gdHere, foes, see, shareOf, urgency, threat * caution, taker, know, opts.bombAware ?? true, 1, hover, extraDef, extraCM)
            + dealt + killBonus + (launching && bomb ? bomb.value : 0);
          // Points held back for the second stage are worth the fire they
          // could dodge there: each one adds to the defence against every
          // shot at it, up to the danger it will actually be in.
          if (stayUp && !end.air && FACTIONS[t.faction].airDodge && !(taker && end.cell === goal && !hover)) score -= stayUp;
          if (sp.reserve) {
            const saved = Math.min(threat, dodgeSaving(game, t, end, foes, see, sp.reserve, know, bombReserve));
            score += saved * reserveWeight * (1 + (2 * t.shock) / t.pool);
          }
          // What it gives its mates, as against what it gets from them (for
          // comparing whole plans, the gifts are counted once, by the getter).
          let given = 0;
          if (swarming && isVell(t)) {
            const dv = dodgeValue(game, t, order.dodge, halfDodge(t, order));
            given += savesMates(dv) + shields(end.cell, dv);
            score += formation;
            // Points it keeps back, shared with the friends it ends in a swarm with.
            if (sp.reserve && nextMates.length) {
              const rdv = dodgeValue(game, t, sp.reserve, halfAt(game, t, end.air, know));
              for (const f of nextMates) {
                const pl = /** @type {NonNullable<ReturnType<typeof plans.get>>} */ (plans.get(f.id));
                const saved = fireSavingAt(game, f, pl.end, pl.endAir, foes, see, rdv) + bombSavingAt(game, pl.end, pl.endAir, foes, rdv);
                given += saved * reserveWeight * (1 + (2 * f.shock) / f.pool);
              }
            }
            score += given;
          }
          cands.push({ order, score, given, target: bestTarget, dealt, end: end.cell, air: end.air, bomb: launching, mates: nextMates.length, formation, threat });
        }
      }

      if (tieOrder) shuffle(cands);
      cands.sort((a, b) => b.score - a.score);
      const lvl = easyStage && game.stage === easyStage ? 'easy' : level;
      // Easy picks at random among its best few orders, and a trooper with
      // few points left has few ways to split them on one spot, so its best
      // few are mostly elsewhere: it walked off hexes it should hold, the
      // Vell most (their second stage). So when the best order ends on its
      // goal hex on the ground, Easy picks among those, easyHold of the time.
      const holds = easyHold > 0 && lvl === 'easy' && cands.length && cands[0].end === goal && !cands[0].air && game.victory.some((v) => v.cell === goal)
        && (easyHold >= 1 || rng.int(100) < easyHold * 100);
      const pool = holds ? cands.filter((c) => c.end === goal && !c.air) : cands;
      const pick = inShot ? cands[0] : choose(pool, lvl, rng, margin);
      opts.onDecide?.({ trooper: t, goal, chosen: pick, cands, threatAt });
      /** @type {{fi: number, amount: number}[]} */
      const alloc = [];
      if (pick && pick.target >= 0 && pick.dealt > 0) alloc.push({ fi: foes.findIndex((f) => f.id === pick.target), amount: pick.dealt });
      if (pick && pick.bomb && bomb) alloc.push(...bomb.alloc);
      commit(t, pick, alloc);
      scores.set(t.id, pick ? pick.score - pick.given : 0);
    };
    /** @type {Map<number, number>} each trooper's chosen score, less what it gives its mates */
    const scores = new Map();

    /**
     * Plans the whole side, with a swarm shot (or none) fixed, and returns
     * the side's total score, or -Infinity if the swarm shot didn't fit.
     * @param {SwarmShot|null} shot
     * @param {Map<number, number>} [form]  a swarm formation: where each of three Vell must end
     * @param {number} [anchor]  a member of it that keeps its points for the second stage
     */
    const attempt = (shot, form = new Map(), anchor = -1) => {
      enders.clear(); friendPlans.length = 0; allocated.fill(0); plans.clear(); scores.clear(); orders.fill(null);
      forced = shot;
      forcedEnds = form;
      anchorId = anchor;
      // A swarm shot's lead plans first, then the rest of it; then a formation's members.
      if (shot) for (const id of [shot.lead, ...shot.ids.filter((x) => x !== shot.lead)]) planOne(game.troopers[id]);
      for (const id of form.keys()) if (!plans.has(id)) planOne(game.troopers[id]);
      for (const t of planOrder(mine)) if (!plans.has(t.id)) planOne(t);
      // A second look for the Vell, now that every friend's plan is known: a
      // mate that planned first couldn't count on the others' dodge.
      if (swarming && swarmPass > 0) {
        for (const t of planOrder(mine)) {
          if (!isVell(t) || (shot && shot.ids.includes(t.id))) continue;
          uncommit(t);
          planOne(t);
        }
      }
      forced = null;
      forcedEnds = new Map();
      anchorId = -1;
      if (shot && !shot.ids.every((id) => orders[id]?.swarmLead === shot.lead)) return -Infinity;
      for (const [id, cell] of form) if (plans.get(id)?.end !== cell) return -Infinity;
      return mine.reduce((a, t) => a + (scores.get(t.id) ?? 0), 0);
    };

    let bestTotal = attempt(null);
    const plain = bestTotal;
    /** The side's total for the plan now in `orders` (the best so far). */
    const attemptScore = (/** @type {(Order|null)[]} */ _o) => bestTotal;
    // Swarm shots: for each swarm, the best few shots two or three of its
    // members could pool at a foe all of them can see, tried as whole-side
    // plans against the plain one.
    if (swarming && swarmShots > 0 && p.swarmPool) {
      /** @type {{shot: SwarmShot, gain: number}[]} */
      const tries = [];
      const seenSw = new Set();
      for (const t of mine) {
        for (const sw of /** @type {Trooper[][]} */ (startSwarms.get(t.id) ?? [])) {
          const k = sw.map((m) => m.id).join(',');
          if (seenSw.has(k)) continue;
          seenSw.add(k);
          const groups = [sw, [sw[0], sw[1]], [sw[0], sw[2]], [sw[1], sw[2]]];
          for (const grp of groups) {
            const most = Math.min(...grp.map((m) => spendable(game, m)), p.stages === 2 ? p.stageCap : Infinity);
            for (const f of foes) {
              if (!grp.every((m) => see(m.cell, f.cell, m.air, f.air))) continue;
              // The lead is the member nearest the target (range counts from it).
              const lead = grp.reduce((a, m) => (hexDist(g, m.cell, f.cell) < hexDist(g, a.cell, f.cell) ? m : a));
              const remaining = usable(f);
              for (const pts of new Set([2, 3, 4, most])) {
                if (pts < 1 || pts > most) continue;
                const pooled = Math.min(remaining, expectedShock(game, lead, f, pts * grp.length));
                const apart = Math.min(remaining, grp.reduce((a, m) => a + expectedShock(game, m, f, pts), 0));
                const kill = pooled >= remaining ? 4 + f.pool / 3 : 0;
                const gain = pooled + kill - apart;
                if (gain > 0.5) tries.push({ shot: { ids: grp.map((m) => m.id), lead: lead.id, target: f.id, points: pts }, gain });
              }
            }
          }
        }
      }
      if (tieOrder) shuffle(tries);
      tries.sort((a, b) => b.gain - a.gain);
      let best = { total: plain, orders: orders.slice() };
      for (const { shot } of tries.slice(0, swarmShots)) {
        const tot = attempt(shot);
        if (tot > best.total) best = { total: tot, orders: orders.slice() };
      }
      bestTotal = best.total;
      if (tries.length) {
        // Leave orders as the best plan.
        for (let i = 0; i < orders.length; i++) orders[i] = best.orders[i];
      }
    }
    // Swarm formations: three Vell that can all reach a triangle of cells
    // this stage, near their goals (or that are one already, staying put),
    // tried as whole-side plans against the best plan so far.
    if (swarming && swarmForms > 0) {
      const base = attemptScore(orders);
      const vell = mine.filter((m) => isVell(m) && !(orders[m.id]?.swarmLead !== undefined && (orders[m.id]?.swarmLead ?? -1) >= 0));
      /** @type {Map<number, Map<number, number>>} Vell id -> cell -> cheapest cost to end there */
      const reach = new Map();
      /** @type {Map<number, Map<number, number>>} the same, ending in the air (where an anchor keeps its points) */
      const reachAir = new Map();
      for (const m of vell) {
        const r = new Map(), ra = new Map();
        for (const s of spots(game, m, spendable(game, m), [m], fly, dirOrder())) {
          r.set(s.cell, Math.min(r.get(s.cell) ?? Infinity, s.cost));
          if (s.air || !FACTIONS[m.faction].airDodge) ra.set(s.cell, Math.min(ra.get(s.cell) ?? Infinity, s.cost));
        }
        reach.set(m.id, r);
        reachAir.set(m.id, ra);
      }
      const anchored = anchorKeep > 0 && p.stages === 2 && game.stage === 1;
      /** @type {{form: Map<number, number>, anchor: number, rank: number}[]} */
      const forms = [];
      const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
      for (let i = 0; i < vell.length; i++) for (let j = i + 1; j < vell.length; j++) for (let k = j + 1; k < vell.length; k++) {
        const trio = [vell[i], vell[j], vell[k]];
        if (hexDist(g, trio[0].cell, trio[1].cell) > 6 || hexDist(g, trio[0].cell, trio[2].cell) > 6 || hexDist(g, trio[1].cell, trio[2].cell) > 6) continue;
        // Each member in turn as the anchor (in the first of two stages), or none.
        const anchors = anchored ? trio.filter((m) => spendable(game, m) >= anchorKeep).map((m) => m.id) : [-1];
        for (const anchor of anchors) {
          /** Can member q end at `cell`, and at what cost? (An anchor must keep anchorKeep points, in the air.) */
          const costAt = (/** @type {number} */ q, /** @type {number} */ cell) => {
            const m = trio[q];
            if (m.id !== anchor) return reach.get(m.id)?.get(cell);
            const c = reachAir.get(m.id)?.get(cell);
            return c !== undefined && spendable(game, m) - c >= anchorKeep ? c : undefined;
          };
          let best = null, tied = 0;
          const seenTri = new Set();
          const startCells = [...(/** @type {Map<number, number>} */ (anchor >= 0 ? reachAir.get(anchor) : reach.get(trio[0].id))).keys()];
          for (const c of startCells) {
            for (let d = 0; d < 6; d++) {
              const n1 = g.nbr[c * 6 + d], n2 = g.nbr[c * 6 + ((d + 1) % 6)];
              if (n1 < 0 || n2 < 0) continue;
              const tri = [c, n1, n2];
              const tk = tri.slice().sort((x, y) => x - y).join(',');
              if (seenTri.has(tk)) continue;
              seenTri.add(tk);
              for (const pm of PERMS) {
                const cells = pm.map((x) => tri[x]);
                const costs = cells.map((cell, q) => costAt(q, cell));
                if (costs.some((x) => x === undefined)) continue;
                // Near each member's goal, and cheap to get to.
                const rank = cells.reduce((acc, cell, q) => acc + hexDist(g, cell, /** @type {number} */ (goals.get(trio[q].id))) + 0.3 * /** @type {number} */ (costs[q]), 0);
                if (!best || rank < best.rank) { best = { form: new Map(trio.map((m, q) => [m.id, cells[q]])), anchor, rank }; tied = 1; }
                // (tieOrder) an equal rank replaces it one time in however many have tied: a pick at random among them
                else if (tieOrder && rank === best.rank && rng.int(++tied) === 0) best = { form: new Map(trio.map((m, q) => [m.id, cells[q]])), anchor, rank };
              }
            }
          }
          if (best) forms.push(best);
        }
      }
      if (tieOrder) shuffle(forms);
      forms.sort((x, y) => x.rank - y.rank);
      let bestF = { total: base, orders: orders.slice() };
      for (const { form, anchor } of forms.slice(0, swarmForms)) {
        const tot = attempt(null, form, anchor);
        if (tot > bestF.total) bestF = { total: tot, orders: orders.slice() };
      }
      for (let i = 0; i < orders.length; i++) orders[i] = bestF.orders[i];
    }
    return orders;
  }

  /**
   * Gives each trooper a victory hex to head for or guard.
   * @param {Game} game @param {Trooper[]} mine
   * @returns {{goals: Map<number, number>, takers: Set<number>}} goal cell per
   *   trooper id, and which troopers go for the hex itself
   */
  function assignGoals(game, mine) {
    const p = game.params;
    const g = game.grid;
    let hexes = game.victory.map((v) => v.cell);
    if (p.scenario === 'assault' && p.attacker === side) {
      if (!focus) {
        const skip = rng.int(hexes.length);
        focus = hexes.filter((_, i) => i !== skip);
      }
      // Once a focus hex is ours, keep it covered but push for the rest.
      const ours = game.victory.filter((v) => v.owner === side).map((v) => v.cell);
      if (held(game, side) >= 1) {
        const others = hexes.filter((h) => !ours.includes(h));
        hexes = [...ours, ...others];
      } else {
        hexes = focus;
      }
    }
    if (focusHexes && p.scenario === 'meeting' && hexes.length > focusHexes) {
      // The hexes nearest the squad (by total distance), keeping any we hold.
      const near = (/** @type {number} */ h) => mine.reduce((a, t) => a + hexDist(g, t.cell, h), 0);
      const ours = (/** @type {number} */ h) => game.victory.some((v) => v.cell === h && v.owner === side);
      const mirrored0 = (/** @type {number} */ h) => (side === 0 ? h : reflect(g, h));
      hexes = hexes.slice().sort((a, b) => Number(ours(b)) - Number(ours(a)) || near(a) - near(b) || mirrored0(a) - mirrored0(b)).slice(0, focusHexes);
    }
    // Greedy: spread troopers across hexes, nearest first, with a cap per hex.
    const cap = Math.ceil(mine.length / hexes.length);
    const load = new Map(hexes.map((h) => [h, 0]));
    /** @type {Map<number, number>} */
    const goals = new Map();
    const pairs = [];
    for (const t of mine) for (const h of hexes) pairs.push({ t, h, d: hexDist(g, t.cell, h) });
    // Ties go by cell, counted from this side's own edge, so both sides
    // break them the same way on a mirrored map.
    const mirrored = (/** @type {number} */ h) => (side === 0 ? h : reflect(g, h));
    if (tieGoals) pairs.sort((a, b) => a.d - b.d || drawn(-1 - a.t.id) - drawn(-1 - b.t.id) || drawn(a.h) - drawn(b.h));
    else pairs.sort((a, b) => a.d - b.d || a.t.id - b.t.id || mirrored(a.h) - mirrored(b.h));
    for (const { t, h } of pairs) {
      if (goals.has(t.id) || /** @type {number} */ (load.get(h)) >= cap) continue;
      goals.set(t.id, h);
      load.set(h, /** @type {number} */ (load.get(h)) + 1);
    }
    for (const t of mine) if (!goals.has(t.id)) goals.set(t.id, hexes[0]);
    // The nearest trooper to each hex takes it; the rest support it.
    const takers = new Set();
    const taken = new Set();
    for (const { t, h } of pairs) {
      if (goals.get(t.id) !== h || taken.has(h)) continue;
      takers.add(t.id);
      taken.add(h);
    }
    return { goals, takers };
  }

  return { side, plan };
}

/**
 * Where a trooper is after step k of its path (k = -1 is the start).
 * @param {number} start @param {number[]} path @param {number} k
 */
function posAt(start, path, k) {
  if (k < 0 || !path.length) return start;
  return path[Math.min(k, path.length - 1)];
}

/**
 * Would these two friends' moves block each other: the same cell after the
 * same step (including one walking into where the other has stopped), or a
 * swap?
 * @param {number} aStart @param {number[]} aPath @param {number} bStart @param {number[]} bPath
 */
function clash(aStart, aPath, bStart, bPath) {
  const steps = Math.max(aPath.length, bPath.length);
  for (let k = 0; k < steps; k++) {
    const a = posAt(aStart, aPath, k), b = posAt(bStart, bPath, k);
    if (a === b) return true;
    const a0 = posAt(aStart, aPath, k - 1), b0 = posAt(bStart, bPath, k - 1);
    if (a === b0 && b === a0 && a !== a0) return true;
  }
  return false;
}

/**
 * Would these two friends' moves swap cells at some step? (Swarm mates may
 * share a cell on the way; a swap still blocks both.)
 * @param {number} aStart @param {number[]} aPath @param {number} bStart @param {number[]} bPath
 */
function swaps(aStart, aPath, bStart, bPath) {
  const steps = Math.max(aPath.length, bPath.length);
  for (let k = 0; k < steps; k++) {
    const a = posAt(aStart, aPath, k), b = posAt(bStart, bPath, k);
    const a0 = posAt(aStart, aPath, k - 1), b0 = posAt(bStart, bPath, k - 1);
    if (a === b0 && b === a0 && a !== a0) return true;
  }
  return false;
}

/**
 * Fire a trooper should take this stage where it stands: each foe that sees
 * it, a likely shot (guessShot) against its defence with these orders plus
 * `extra` (its swarm mates' dodge), split among those the foe can see.
 * @param {Game} game @param {Trooper} m @param {Order|null} order @param {number} extra
 * @param {Trooper[]} foes @param {See} see @param {(f: Trooper, t: Trooper) => number} shareOf
 */
function incomingOn(game, m, order, extra, foes, see, shareOf) {
  let s = 0;
  for (const f of foes) {
    if (!see(f.cell, m.cell, f.air, m.air)) continue;
    const x = meanFireShock(game.params, guessShot(game, f) * fireAim(f), defenceOf(game, m, f.cell, order) + extra);
    if (x > 0) s += x / shareOf(f, m);
  }
  return s;
}

/**
 * The fire `bonus` defence would save a trooper standing at a cell next
 * stage: a likely shot from each foe that sees it there (half its biggest,
 * as dodgeSaving reckons), with and without.
 * @param {Game} game @param {Trooper} t @param {number} cell @param {boolean} air
 * @param {Trooper[]} foes @param {See} see @param {number} bonus
 */
function fireSavingAt(game, t, cell, air, foes, see, bonus) {
  if (bonus <= 0) return 0;
  let saved = 0;
  for (const f of foes) {
    if (!see(f.cell, cell, f.air, air)) continue;
    const attack = Math.ceil(nextShot(game, f) / 2) * fireAim(f);
    const d = standingDefence(game, t, cell, air, f.cell);
    saved += meanFireShock(game.params, attack, d) - meanFireShock(game.params, attack, d + bonus);
  }
  return saved;
}

/**
 * The most promising guided bomb a trooper could launch this stage: aimed
 * at an enemy's cell, with enough points to land if it can afford them.
 * It's worth the shock it should do to enemies, weighted by how likely
 * they are to still be there after moving (bombs go off after movement),
 * less anything it would do to friends.
 * @param {Game} game @param {Trooper} t @param {number} budget
 * @param {Trooper[]} foes @param {{start: number, path: number[]}[]} friendPlans
 * @param {number[]} allocated  shock friends already expect to deal each foe
 * @param {Trooper[]} [order]  the foes in the order to try them as targets (ties go to the first)
 * @returns {{cell: number, points: number, value: number, reach: Set<number>, alloc: {fi: number, amount: number}[]}|null}
 */
function planLaunch(game, t, budget, foes, friendPlans, allocated, order = foes) {
  const p = game.params;
  if (budget < p.minLaunch || t.heavy) return null;
  // Where friends will be: their planned end cells, or where they stand.
  const friendEnds = new Set(friendPlans.map((f) => (f.path.length ? f.path[f.path.length - 1] : f.start)));
  for (const m of living(game, t.side)) if (m.id !== t.id && !friendPlans.some((f) => f.start === m.cell)) friendEnds.add(m.cell);
  const hexes = new Set(game.victory.map((v) => v.cell));
  let best = null;
  for (const target of order) {
    const reach = blastCells(game, target.cell);
    let value = 0;
    /** @type {Trooper[]} */
    const hitFoes = [];
    /** @type {{fi: number, amount: number}[]} */
    const alloc = [];
    for (const { cell, dist } of reach) {
      const f = foes.find((x) => x.cell === cell);
      const shock = meanBlastShock(game, BLAST[dist], cell, f ? f.air : false);
      if (friendEnds.has(cell)) value -= 1.5 * meanBlastShock(game, BLAST[dist], cell);
      if (!f) continue;
      hitFoes.push(f);
      const fi = foes.indexOf(f);
      const remaining = Math.max(0, usable(f) - allocated[fi]);
      const stay = hexes.has(cell) ? 0.85 : 0.5;
      const useful = Math.min(shock, remaining);
      value += stay * (useful + (shock >= remaining && remaining > 0 ? 4 + f.pool / 3 : 0));
      alloc.push({ fi, amount: stay * useful });
    }
    if (value <= 0) continue;
    // Their countermeasures (rule 10.14), swarms counted whole (#100).
    const cm = blastCM(game, hitFoes, (m) => ownGuess(game, m));
    // Fewest points that should land it; otherwise everything it has.
    const rangeRating = Math.ceil(hexDist(game.grid, t.cell, target.cell) / 5);
    let points = budget;
    for (let k = p.minLaunch; k <= budget; k++) {
      if (t.aim * k - (rangeRating + cm) >= 0) { points = k; break; }
    }
    const sd = t.aim * points - (rangeRating + cm);
    const land = landChance(sd);
    const total = value * land;
    if (total > 0.5 && (!best || total > best.value)) {
      best = { cell: target.cell, points, value: total, reach: new Set(reach.map((r) => r.cell)), alloc: alloc.map((a) => ({ ...a, amount: a.amount * land })) };
    }
  }
  return best;
}

/**
 * Ways to split leftover points between fire, dodge and overwatch.
 * @param {number} left @param {boolean} canFire @param {number} maxShot
 */
function splitsFor(left, canFire, maxShot) {
  /** @type {{fire: number, dodge: number, overwatch: number, reserve?: number, launch?: number}[]} */
  const out = [{ fire: 0, dodge: left, overwatch: 0 }];
  if (left <= 0) return out;
  const cap = maxShot > 0 ? maxShot : left;
  if (canFire) {
    for (const f of new Set([Math.ceil(left / 3), Math.ceil(left / 2), Math.ceil((2 * left) / 3), left])) {
      const fire = Math.min(f, cap);
      if (fire > 0) out.push({ fire, dodge: left - fire, overwatch: 0 });
    }
  }
  const ow = Math.ceil(left / 2);
  out.push({ fire: 0, dodge: left - ow, overwatch: ow });
  return out;
}

/**
 * Expected shock from a shot, guessing the target dodges with about a third
 * of its points and stays put.
 * @param {Game} game @param {Trooper} t @param {Trooper} f @param {number} points
 */
function expectedShock(game, t, f, points) {
  const guess = { path: [], target: -1, fire: 0, dodge: Math.floor(spendable(game, f) / 3), overwatch: 0 };
  // In a swarm, it defends with its mates' (guessed) dodge too (#100).
  const mates = guessedDodge(game, f) - guessedDodge(game, f, false);
  const s = meanFireShock(game.params, points * fireAim(t), defenceOf(game, f, t.cell, guess) + mates);
  return Math.max(0, s);
}

/** A trooper's own dodge value, guessing it dodges with a third of its points. */
const ownGuess = (/** @type {Game} */ game, /** @type {Trooper} */ m) => dodgeValue(game, m, Math.floor(spendable(game, m) / 3), halfDodge(m, null));

/**
 * The dodge a foe should defend with against fire, guessing everyone
 * dodges with a third of their points: its swarm's, if it's in one (and
 * `swarm`), else its own.
 * @param {Game} game @param {Trooper} f
 */
function guessedDodge(game, f, swarm = true) {
  return swarm ? swarmDodge(game, f, (m) => ownGuess(game, m)) : ownGuess(game, f);
}

/**
 * A guess at the points a foe puts into one shot: half what it has, within
 * the shot cap.
 * @param {Game} game @param {Trooper} f
 */
function guessShot(game, f) {
  return Math.ceil(biggestShot(game, f) / 2);
}

/**
 * The most points a foe could put into one shot this stage: what it can
 * spend, within the shot cap if there is one.
 * @param {Game} game @param {Trooper} f
 */
function biggestShot(game, f) {
  const room = spendable(game, f);
  return game.params.maxShot > 0 ? Math.min(room, game.params.maxShot) : room;
}

/**
 * Defence of `t` standing still at `cell` and height `air` against a shot
 * from `from`, with no dodge: the rules' own defence (cover at that
 * height, range, dug in while it stays in its zone).
 * @param {Game} game @param {Trooper} t @param {number} cell @param {boolean} air @param {number} from
 */
function standingDefence(game, t, cell, air, from) {
  const there = { ...t, cell, air, dugIn: t.dugIn && inZone(game, t.side, cell) };
  return defenceOf(game, there, from, null);
}

/**
 * Would a trooper's dodge count half next stage if it stays at this
 * height? (Terrans and Orrin in the air, Vell on the ground.) With
 * airHalfTurn, Terrans and Orrin flying any of the first stage stay halved
 * in the second, wherever they end it (rule 8.23 per game-turn).
 * @param {Game} game @param {Trooper} t @param {boolean} air @param {Know} know
 */
function halfAt(game, t, air, know) {
  if (!know.airDanger) return false;
  if (FACTIONS[t.faction].airDodge) return !air;
  const p = game.params;
  return air || (!!p.airHalfTurn && p.stages === 2 && game.stage === 1 && (t.air || !!t.flew));
}

/**
 * The biggest shot a foe could make next stage: up to a full stage's worth
 * again, within the shot cap.
 * @param {Game} game @param {Trooper} f
 */
function nextShot(game, f) {
  const p = game.params;
  const next = p.stages === 2 ? Math.min(usable(f), p.stageCap) : usable(f);
  return p.maxShot > 0 ? Math.min(next, p.maxShot) : next;
}

/**
 * The expected shock `points` of dodge would save at `cell` next stage:
 * for every foe that can see it, a likely shot (half its biggest, as
 * guessShot guesses) against the defence there, with and without the
 * dodge. Not the biggest shot: on the 1977 table a big enough shot is off
 * the top column whatever the defence, and dodge would look worthless.
 * The dodge counts half where it would next stage (rules 8.23, 23.2).
 * @param {Game} game @param {Trooper} t @param {Spot} end @param {Trooper[]} foes
 * @param {See} see @param {number} points @param {Know} know @param {boolean} [bombs]  count bombs it would make scatter too
 */
function dodgeSaving(game, t, end, foes, see, points, know, bombs = false) {
  const p = game.params;
  let saved = 0;
  const dodge = dodgeValue(game, t, points, halfAt(game, t, end.air, know));
  for (const f of foes) {
    if (!see(f.cell, end.cell, f.air, end.air)) continue;
    const attack = Math.ceil(nextShot(game, f) / 2) * fireAim(f);
    const defence = standingDefence(game, t, end.cell, end.air, f.cell);
    saved += meanFireShock(p, attack, defence) - meanFireShock(p, attack, defence + dodge);
  }
  // And (bombReserve, the default) the bombs it would make scatter. A foe's bomb next
  // stage gets what it has left after a full first stage; the likeliest
  // launcher is the one aiming best, weighted by how many could launch, as
  // threatNextTurn weighs bombs.
  if (bombs) saved += bombSavingAt(game, end.cell, end.air, foes, dodge);
  return saved;
}

/**
 * The blast `cm` more countermeasures would save at a cell next stage, by
 * making a foe's bomb aimed there likelier to scatter (rule 10.14). A foe's
 * bomb next stage gets what it has left after a full first stage; the
 * likeliest launcher is the one aiming best, weighted by how many could
 * launch, as threatNextTurn weighs bombs.
 * @param {Game} game @param {number} cell @param {boolean} air @param {Trooper[]} foes @param {number} cm
 */
function bombSavingAt(game, cell, air, foes, cm) {
  const p = game.params;
  if (!p.launched || cm <= 0) return 0;
  let best = null, launchers = 0;
  for (const f of foes) {
    if (f.heavy) continue;
    const pts = p.stages === 2 ? Math.min(p.stageCap, usable(f) - p.stageCap) : usable(f);
    if (pts < p.minLaunch) continue;
    launchers++;
    if (!best || f.aim * pts > best.aim * best.pts) best = { f, aim: f.aim, pts };
  }
  if (!best) return 0;
  const sd = best.aim * best.pts - Math.ceil(hexDist(game.grid, best.f.cell, cell) / 5);
  const blast = meanBlastShock(game, BLAST[0], cell, air) * Math.min(1, 0.25 * launchers);
  return blast * (landChance(sd) - landChance(sd - cm));
}

/**
 * How badly a trooper could be hurt next turn if it ends this turn at
 * `cell` and height `air`: every foe that can see it there takes the biggest shot it's
 * allowed, split among the troopers it can see, against cover and range
 * only. It's deliberately pessimistic (no dodge): a gentler guess makes
 * most cells look perfectly safe, and then cover and distance stop
 * mattering. Cover, distance and staying out of sight all fall out of
 * this one number.
 * @param {Game} game @param {Trooper} t @param {number} cell @param {boolean} air @param {Trooper[]} foes
 * @param {See} see @param {(f: Trooper, t: Trooper) => number} shareOf  how many of ours a foe splits its fire between
 * @param {Set<number>} friendEnds  where friends planned so far will end up
 */
function threatNextTurn(game, t, cell, air, foes, see, shareOf, friendEnds) {
  const p = game.params;
  let threat = 0;
  for (const f of foes) {
    if (!see(f.cell, cell, f.air, air)) continue;
    const s = meanFireShock(p, nextShot(game, f) * fireAim(f), standingDefence(game, t, cell, air, f.cell));
    if (s > 0) threat += s / shareOf(f, t);
  }
  // Bombs need no line of sight. The more enemies that could launch one,
  // the likelier one lands here, and the harder it hits the less cover
  // there is. Ending up near friends is risky too: one bomb, several hits.
  if (p.launched) {
    const launchers = foes.filter((f) => !f.heavy && usable(f) >= p.minLaunch).length;
    if (launchers > 0) {
      threat += meanBlastShock(game, BLAST[0], cell, air) * Math.min(1, 0.25 * launchers);
      for (const e of friendEnds) {
        const d = hexDist(game.grid, e, cell);
        if (d <= 2) threat += meanBlastShock(game, BLAST[d], cell, air) * 0.15;
      }
    }
  }
  return threat;
}

/**
 * Everything about an order except the damage it deals.
 * @param {Game} game @param {Trooper} t @param {Order} order @param {Spot} end
 * @param {number} goal @param {(cell: number, air: boolean) => number} gd  points still to spend to stand on the goal
 * @param {number} gdHere  that, from where it is now
 * @param {Trooper[]} foes @param {See} see @param {(f: Trooper, t: Trooper) => number} shareOf
 * @param {number} urgency
 * @param {number} threat  expected shock next turn at the end spot
 * @param {boolean} taker  going for the hex itself, rather than supporting
 * @param {Know} know
 * @param {boolean} [bombAware]  weigh bombs launched at it this stage
 * @param {number} [hits]  how many troopers a bomb landing on it would hit (a swarm's size, with swarmBombs)
 * @param {boolean} [hover]  its goal is a hex it already holds, to guard from the air
 * @param {number} [extraDef]  defence its swarm mates' dodge adds against fire this stage
 * @param {number} [extraCM]  dodge of friends ending in the blast radius of a bomb aimed at it
 */
function scoreOrder(game, t, order, end, goal, gd, gdHere, foes, see, shareOf, urgency, threat, taker, know, bombAware = true, hits = 1, hover = false, extraDef = 0, extraCM = 0) {
  const p = game.params;
  const g = game.grid;
  let score = 0;
  // How much it matters to stay alive: more the more hurt it already is.
  const hurt = t.shock / t.pool;
  const care = 1 + 2 * hurt;
  // Its dodge counts half this stage if it flies (Terrans, Orrin) or spends
  // any of it on the ground (Vell), unless it's been told not to know that.
  const judged = know.airDanger ? order : { ...order, halfDodge: false };

  // Fire coming in this turn, at where it starts (fire happens before
  // anyone moves), softened by dodging and by how far it plans to move.
  let incoming = 0;
  for (const f of foes) {
    if (!see(f.cell, t.cell, f.air, t.air)) continue;
    const s = meanFireShock(p, guessShot(game, f) * fireAim(f), defenceOf(game, t, f.cell, judged) + extraDef);
    if (s > 0) incoming += s / shareOf(f, t);
  }
  score -= incoming * 1.1 * care;
  if (t.shock + incoming >= t.pool) score -= 6;

  // Bombs launched at where it stands this stage go off after movement.
  // It escapes by leaving the blast radius, or makes them scatter by
  // dodging: their accuracy is countered by the dodge of everyone in the
  // blast radius (for a swarm, all of its members).
  if (p.launched && bombAware) {
    const launchers = foes.filter((f) => !f.heavy && spendable(game, f) >= p.minLaunch);
    if (launchers.length) {
      const reach = blastCells(game, t.cell).find((b) => b.cell === end.cell);
      if (reach) {
        const best = launchers.reduce((a, f) => (f.aim > a.aim ? f : a));
        const points = Math.min(spendable(game, best), p.stages === 2 ? p.stageCap : Infinity);
        const half = know.airDanger && halfDodge(t, order);
        const sd = best.aim * points - (Math.ceil(hexDist(g, best.cell, t.cell) / 5) + dodgeValue(game, t, order.dodge, half) + extraCM);
        const bombs = meanBlastShock(game, BLAST[reach.dist], end.cell, end.air) * landChance(sd) * Math.min(1, 0.25 * launchers.length);
        score -= bombs * 1.1 * care * hits;
      }
    }
  }

  // Overwatch risk along the way (an airborne move is in the air all the
  // way), and the fire it will draw next turn where it ends up.
  const moveAir = t.air || end.air;
  for (const c of order.path) {
    for (const f of foes) if (hexDist(g, c, f.cell) <= p.overwatchRange && see(c, f.cell, moveAir, f.air)) score -= 0.15;
  }
  score -= threat * 0.4 * care;
  if (t.shock + threat >= t.pool) score -= 4;

  // Progress towards the goal hex, in points still to spend to stand on it.
  // A badly hurt trooper cares less about the objective and more about
  // living to recover. Only a trooper on the ground takes a hex, unless the
  // airHold tuning parameter lets this one take it flying.
  const drive = urgency * (1 - 0.6 * hurt);
  const dg = hexDist(g, end.cell, goal);
  const onGoal = dg === 0 && (hover ? end.air : !end.air || !know.landOnHex || holdsFromAir(p, t));
  if (taker) {
    score += (gdHere - gd(end.cell, end.air)) * 0.9 * drive;
    if (onGoal) score += 3 * drive;
    else if (dg <= 1) score += 1.2 * drive;
  } else {
    // Supporters close in until they can cover the hex, then hold back:
    // one trooper on a hex takes it, and the rest do better shooting at
    // anyone who comes for it from somewhere safe.
    if (hexDist(g, t.cell, goal) > SUPPORT_RANGE) score += (gdHere - gd(end.cell, end.air)) * 0.5 * drive;
    score -= Math.max(0, dg - SUPPORT_RANGE) * 0.6 * drive;
    if (dg <= SUPPORT_RANGE && see(end.cell, goal, end.air, false)) score += 1.2 * drive;
  }
  // Standing next to our own hex stops the enemy taking it.
  for (const v of game.victory) {
    if (hexDist(g, end.cell, v.cell) <= 1 && v.owner === t.side) score += 0.8;
  }

  // Overwatch is worth something if enemies could walk into view.
  if (order.overwatch > 0) {
    const near = foes.filter((f) => hexDist(g, end.cell, f.cell) <= p.overwatchRange + 3).length;
    score += near > 0 ? OVERWATCH_FIRES * meanFireShock(p, order.overwatch * fireAim(t), MOVER_DEFENCE) : -1;
  }

  // A little credit for dodge points, so leftovers aren't thrown away.
  score += order.dodge * 0.05;
  return score;
}

/**
 * Picks among the best candidates at random. Hard keeps to the top three,
 * weighted 3:2:1 (only those within `margin` of the best); easy picks from
 * the top six evenly.
 * @template {{score: number}} T
 * @param {T[]} cands sorted best first
 * @param {'easy'|'hard'} level
 * @param {import('./rng.js').Rng} rng
 * @param {number} [margin]
 * @returns {T|undefined}
 */
function choose(cands, level, rng, margin = Infinity) {
  if (!cands.length) return undefined;
  if (level === 'easy') return cands[rng.int(Math.min(6, cands.length))];
  const top = cands.slice(0, 3).filter((c) => c.score >= cands[0].score - margin);
  const weights = [3, 2, 1].slice(0, top.length);
  let roll = rng.int(weights.reduce((a, b) => a + b, 0));
  for (let i = 0; i < top.length; i++) {
    roll -= weights[i];
    if (roll < 0) return top[i];
  }
  return top[0];
}

/**
 * Everywhere a trooper (or a swarm) could end the stage within its budget,
 * at either height, with the path to each: walking from the ground (paying
 * each cell's terrain value), and flying (3 to take off from the ground,
 * then half a point a cell, rounded up; landing free). Walking only, if it
 * isn't to fly. Cells others stand in are off limits, unless the whole
 * group could share with them at that height (a swarm joining friends).
 * Spots come out in mirrored order for the two sides, so ties don't favour
 * one.
 * @param {Game} game @param {Trooper} t @param {number} budget @param {Trooper[]} group @param {boolean} fly
 * @param {number[]} [dirs]  a direction order to search in instead (ties broken at random)
 * @returns {Spot[]}
 */
function spots(game, t, budget, group, fly, dirs) {
  const g = game.grid;
  const p = game.params;
  /** Can the group move through (or stop in) this cell at this height? */
  const open = (/** @type {number} */ n, /** @type {boolean} */ air) => {
    const others = occupants(game, n).filter((o) => !group.includes(o));
    return !others.length || canShare(game, [...group.map((m) => ({ ...m, air })), ...others]);
  };
  // Mirrored direction order for the top side (NE<->SE, NW<->SW), so
  // equal-cost paths come out as mirror images of each other.
  const dir = (/** @type {number} */ k) => (dirs ? dirs[k] : t.side === 0 ? k : (6 - k) % 6);
  const pathTo = (/** @type {Int32Array} */ prev, /** @type {number} */ end) => {
    const out = [];
    for (let c = end; c !== t.cell; c = prev[c]) out.push(c);
    return out.reverse();
  };
  /** @type {(Spot|null)[]} */
  const ground = new Array(g.N).fill(null), air = new Array(g.N).fill(null);

  if (!t.air) {
    // Walking: a bucket queue, since costs are small whole numbers.
    const cost = new Int32Array(g.N).fill(0x3fffffff);
    const prev = new Int32Array(g.N).fill(-1);
    cost[t.cell] = 0;
    const buckets = Array.from({ length: budget + 7 }, () => /** @type {number[]} */ ([]));
    buckets[0].push(t.cell);
    for (let b = 0; b <= budget; b++) {
      for (let i = 0; i < buckets[b].length; i++) {
        const c = buckets[b][i];
        if (cost[c] !== b) continue;
        for (let k = 0; k < 6; k++) {
          const n = g.nbr[c * 6 + dir(k)];
          if (n < 0 || !open(n, false)) continue;
          const nc = b + enterCost(game, c, n);
          if (nc <= budget && nc < cost[n]) { cost[n] = nc; prev[n] = c; buckets[nc].push(n); }
        }
      }
    }
    for (let c = 0; c < g.N; c++) if (cost[c] <= budget) ground[c] = { cell: c, air: false, cost: cost[c], path: pathTo(prev, c) };
  }
  if (fly || t.air) {
    // Flying: fewest cells, whatever the terrain.
    const takeoff = !t.air;
    let most = 0;
    while (flyCost(p, most + 1, takeoff) <= budget) most++;
    if (flyCost(p, 0, takeoff) <= budget) {
      const steps = new Int32Array(g.N).fill(-1);
      const prev = new Int32Array(g.N).fill(-1);
      steps[t.cell] = 0;
      const queue = [t.cell];
      for (let i = 0; i < queue.length; i++) {
        const c = queue[i];
        if (steps[c] >= most) continue;
        for (let k = 0; k < 6; k++) {
          const n = g.nbr[c * 6 + dir(k)];
          if (n < 0 || steps[n] >= 0 || !open(n, true)) continue;
          steps[n] = steps[c] + 1;
          prev[n] = c;
          queue.push(n);
        }
      }
      for (let c = 0; c < g.N; c++) {
        if (steps[c] < 0) continue;
        const cost = flyCost(p, steps[c], takeoff);
        const path = pathTo(prev, c);
        air[c] = { cell: c, air: true, cost, path };
        // From the air it can also land there, for nothing more.
        if (t.air) ground[c] = { cell: c, air: false, cost, path };
      }
    }
  }
  /** @type {Spot[]} */
  const out = [];
  for (let k = 0; k < g.N; k++) {
    const c = t.side === 0 ? k : reflect(g, k);
    const a = ground[c], b = air[c];
    if (a) out.push(a);
    if (b) out.push(b);
  }
  return out;
}

/**
 * Movement cost from every cell to `goal`, ignoring troopers.
 * @param {Game} game @param {number} goal
 */
function costField(game, goal) {
  const g = game.grid;
  const dist = new Int32Array(g.N).fill(0x3fffff);
  dist[goal] = 0;
  const buckets = [[goal]];
  for (let b = 0; b < buckets.length; b++) {
    for (const c of buckets[b] ?? []) {
      if (dist[c] !== b) continue;
      for (let d = 0; d < 6; d++) {
        const n = g.nbr[c * 6 + d];
        if (n < 0) continue;
        // cost of stepping from n into c, since troopers walk towards the goal
        const nc = b + enterCost(game, n, c);
        if (nc < dist[n]) {
          dist[n] = nc;
          (buckets[nc] ??= []).push(n);
        }
      }
    }
  }
  return dist;
}

