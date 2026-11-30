// @ts-check
// Drafting orders in the interface. Everything here is a pure function of
// the game and a draft: nothing mutates the game, and every draft returned
// is a legal order for each trooper in its unit (or null, for "can't").
// See RULES.md, Controls.

import {
  living, spendable, moveCost, enterCost, flyCost, los, occupants, canShare, idle, defenceOf, meanFireShock, cancelDodge,
  dodgeValue, halfDodge, blastCells, meanBlastShock, landChance, BLAST,
} from './sim.js';
import { hexDist } from './hex.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Trooper} Trooper */
/** @typedef {import('./sim.js').Order} Order */
/**
 * One counter on the board: a trooper, or a Vell swarm sharing a cell, which
 * is plotted once for all its members. `air`: it's flying (a swarm's
 * members are always at one height).
 * @typedef {{ lead: number, ids: number[], cell: number, air: boolean }} Unit
 */

/** A side's units, in trooper order. A swarm is led by its lowest id. */
export function unitsFor(/** @type {Game} */ game, /** @type {number} */ side) {
  const mine = living(game, side);
  /** @type {Unit[]} */
  const out = [];
  const done = new Set();
  for (const t of mine) {
    if (done.has(t.id)) continue;
    const group = game.params.swarm ? mine.filter((m) => m === t || (m.cell === t.cell && canShare(game, [t, m]))) : [t];
    for (const m of group) done.add(m.id);
    out.push({ lead: t.id, ids: group.map((m) => m.id), cell: t.cell, air: t.air });
  }
  return out;
}

const members = (/** @type {Game} */ game, /** @type {Unit} */ u) => u.ids.map((id) => game.troopers[id]);

/** Points the unit can spend this stage: its most-hurt member's. */
export function budget(/** @type {Game} */ game, /** @type {Unit} */ u) {
  return Math.min(...members(game, u).map((t) => spendable(game, t)));
}

/** The height a draft ends the stage at. */
export function endHeight(/** @type {Unit} */ u, /** @type {Order} */ d) {
  return d.air ?? u.air;
}

/** Points a draft's move costs, take-off included (Infinity if its path isn't legal). */
export function moveOf(/** @type {Game} */ game, /** @type {Unit} */ u, /** @type {Order} */ d) {
  return moveCost(game, u.cell, u.air, d.path, endHeight(u, d));
}

/** Points a draft spends. */
export function used(/** @type {Game} */ game, /** @type {Unit} */ u, /** @type {Order} */ d) {
  return moveOf(game, u, d) + d.fire + d.dodge + d.overwatch + (d.launch ?? 0);
}

/** Points a draft leaves unspent. */
export function free(/** @type {Game} */ game, /** @type {Unit} */ u, /** @type {Order} */ d) {
  return budget(game, u) - used(game, u, d);
}

/**
 * Can the unit move into this cell, at the height it moves at? Not where
 * others stand, unless they could all share at that height (a swarm).
 * @param {Game} game @param {Unit} u @param {number} cell @param {boolean} air
 */
function passable(game, u, cell, air) {
  const others = occupants(game, cell).filter((o) => !u.ids.includes(o.id));
  return !others.length || canShare(game, [...members(game, u).map((m) => ({ ...m, air })), ...others]);
}

/**
 * Cheapest paths over the unit's passable cells, ordered by points and then
 * by a tie-break cost per cell entered. Walking pays each cell's terrain
 * value; an airborne move (starting or ending in the air) pays by cells
 * flown, whatever the terrain. `cost` is in points either way.
 * @param {Game} game @param {Unit} u @param {number} limit  most points to spend
 * @param {(cell: number) => number} tie
 * @param {boolean} toAir  the height the move ends at
 */
function search(game, u, limit, tie, toAir) {
  const flying = u.air || toAir;
  const step = flying ? () => 1 : (/** @type {number} */ c, /** @type {number} */ n) => enterCost(game, c, n);
  // Flying, search by cells flown, then turn those into points.
  let most = limit;
  if (flying) {
    if (flyCost(game.params, 0, !u.air) > limit) most = -1;
    else { most = 0; while (most < game.grid.N && flyCost(game.params, most + 1, !u.air) <= limit) most++; }
  }
  const r = searchBy(game, u, most, tie, step, flying);
  if (flying) for (let c = 0; c < r.cost.length; c++) if (r.cost[c] >= 0) r.cost[c] = flyCost(game.params, r.cost[c], !u.air);
  return r;
}

/**
 * @param {Game} game @param {Unit} u @param {number} limit @param {(cell: number) => number} tie
 * @param {(from: number, to: number) => number} step @param {boolean} air  the height it moves at
 */
function searchBy(game, u, limit, tie, step, air) {
  const N = game.grid.N;
  const key = new Float64Array(N).fill(Infinity);
  const cost = new Int32Array(N).fill(-1);
  const prev = new Int32Array(N).fill(-1);
  const doneCell = new Uint8Array(N);
  if (limit < 0) return { cost, prev };
  key[u.cell] = 0;
  cost[u.cell] = 0;
  // Small boards: a linear scan for the next cell is plenty.
  for (;;) {
    let c = -1;
    for (let i = 0; i < N; i++) if (!doneCell[i] && key[i] < Infinity && (c < 0 || key[i] < key[c])) c = i;
    if (c < 0) break;
    doneCell[c] = 1;
    for (let d = 0; d < 6; d++) {
      const n = game.grid.nbr[c * 6 + d];
      if (n < 0 || doneCell[n] || !passable(game, u, n, air)) continue;
      const nc = cost[c] + step(c, n);
      if (nc > limit) continue;
      // points dominate; the tie-break never adds up to a whole point
      const k = nc * 10000 + (key[c] - cost[c] * 10000) + tie(n);
      if (k < key[n]) { key[n] = k; cost[n] = nc; prev[n] = c; }
    }
  }
  return { cost, prev };
}

/**
 * Move cost to every cell within `maxCost` points, ending at height
 * `toAir` (the unit's own height if not given); -1 = out of reach.
 * @param {Game} game @param {Unit} u @param {number} maxCost @param {boolean} [toAir]
 */
export function reachable(game, u, maxCost, toAir = u.air) {
  return search(game, u, Math.max(0, maxCost), () => 0, toAir).cost;
}

/** Is a cell in sight of any living enemy of this unit, if it's there at this height? */
function exposed(/** @type {Game} */ game, /** @type {Unit} */ u, /** @type {number} */ cell, /** @type {boolean} */ air) {
  const side = game.troopers[u.lead].side;
  return living(game, 1 - side).some((f) => los(game, f.cell, cell, f.air, air));
}

/**
 * The route to a cell, ending at height `toAir`: the cheapest by points,
 * and among those the one that spends the fewest cells in enemy sight.
 * null if it can't get there.
 * @param {Game} game @param {Unit} u @param {number} dest @param {boolean} [toAir]
 * @returns {number[] | null}
 */
export function route(game, u, dest, toAir = u.air) {
  if (dest === u.cell) return [];
  const seen = new Map();
  const moving = u.air || toAir;
  const { cost, prev } = search(game, u, Infinity, (c) => {
    if (!seen.has(c)) seen.set(c, exposed(game, u, c, moving) ? 1 : 0);
    return seen.get(c);
  }, toAir);
  if (cost[dest] < 0) return null;
  const path = [];
  for (let c = dest; c !== u.cell; c = prev[c]) path.push(c);
  return path.reverse();
}

/** Enemies the unit can see from where it stands (and so can shoot this stage). */
export function visibleEnemies(/** @type {Game} */ game, /** @type {Unit} */ u) {
  const side = game.troopers[u.lead].side;
  return living(game, 1 - side).filter((f) => los(game, u.cell, f.cell, u.air, f.air)).map((f) => f.id);
}

/**
 * Fit a draft into the unit's points: anything over comes out of dodge,
 * then overwatch. Fire and launch points are never touched, so a draft
 * that needs them is refused (null).
 * @param {Game} game @param {Unit} u @param {Order} d
 * @returns {Order | null}
 */
function fit(game, u, d) {
  const move = moveOf(game, u, d);
  if (move === Infinity || move > budget(game, u) - d.fire - (d.launch ?? 0)) return null;
  const nd = { ...d };
  let over = Math.max(0, used(game, u, nd) - budget(game, u));
  const fromDodge = Math.min(over, nd.dodge);
  nd.dodge -= fromDodge;
  over -= fromDodge;
  nd.overwatch -= over;
  return nd;
}

/**
 * Plot a move to `dest` (the unit's own cell clears the move), ending at
 * the draft's height. A move needing more than the free points takes them
 * from dodge, then overwatch; fire and launch points are never touched, so
 * a move that needs them is refused (null).
 * @param {Game} game @param {Unit} u @param {Order} d @param {number} dest
 * @returns {Order | null}
 */
export function setDestination(game, u, d, dest) {
  const path = route(game, u, dest, endHeight(u, d));
  if (!path) return null;
  return fit(game, u, { ...d, path });
}

/**
 * Change the height the unit ends the stage at: take off or stay down from
 * the ground, land or stay up from the air. The move keeps its destination,
 * rerouted for the new way of moving, or is dropped if it can't be afforded
 * that way. Points come out of dodge, then overwatch, as for a move; null
 * if even standing still at that height needs points that are in a shot or
 * a bomb.
 * @param {Game} game @param {Unit} u @param {Order} d @param {boolean} air
 * @returns {Order | null}
 */
export function setHeight(game, u, d, air) {
  /** @type {Order} */
  const base = { ...d, path: [] };
  if (air === u.air) delete base.air; else base.air = air;
  if (d.path.length) {
    const dest = d.path[d.path.length - 1];
    const path = route(game, u, dest, air);
    const moved = path ? fit(game, u, { ...base, path }) : null;
    if (moved) return moved;
  }
  return fit(game, u, base);
}

/**
 * Aim at an enemy with up to `points`, within the free points. null if the
 * unit can't see it.
 * @param {Game} game @param {Unit} u @param {Order} d @param {number} target @param {number} points
 * @returns {Order | null}
 */
export function setFire(game, u, d, target, points) {
  if (!visibleEnemies(game, u).includes(target)) return null;
  const base = { ...d, target, fire: 0 };
  return { ...base, fire: Math.max(0, Math.min(points, free(game, u, base))) };
}

/**
 * Change one task's points by `delta`, within 0 and the free points. Fire
 * needs a target first; a launch needs a cell, and steps between nothing
 * and the minimum launch.
 * @param {Game} game @param {Unit} u @param {Order} d
 * @param {'fire'|'dodge'|'overwatch'|'launch'} key @param {number} delta
 * @returns {Order}
 */
export function adjust(game, u, d, key, delta) {
  const room = free(game, u, d);
  if (key === 'fire' && d.target < 0) return d;
  if (key === 'launch') {
    const cur = d.launch ?? 0;
    const min = game.params.minLaunch;
    if ((d.launchAt ?? -1) < 0) return d;
    if (delta > 0) {
      if (cur === 0) return room >= min ? { ...d, launch: min } : d;
      return { ...d, launch: cur + Math.min(delta, room) };
    }
    return { ...d, launch: cur + delta < min ? 0 : cur + delta };
  }
  const cur = d[key];
  return { ...d, [key]: Math.max(0, Math.min(cur + room, cur + delta)) };
}

/**
 * What a shot would do if the target stood still and didn't dodge. A swarm
 * of three fires one pooled shot at three times the attack; a pair fires
 * two shots. Fire hits everyone in the target's cell, so the expected loss
 * is summed over them. `cancel` is the dodge that would make the target
 * itself unhittable.
 * @param {Game} game @param {Unit} u @param {number} targetId @param {number} points
 */
export function shotPreview(game, u, targetId, points) {
  const shooter = game.troopers[u.lead];
  const target = game.troopers[targetId];
  const n = u.ids.length;
  const shots = n === 3 ? 1 : n;
  const attack = points * shooter.aim * (n === 3 ? 3 : 1);
  const victims = occupants(game, target.cell);
  let shock = 0;
  for (const v of victims) shock += shots * meanFireShock(game.params, attack, defenceOf(game, v, shooter.cell, null));
  const defence = defenceOf(game, target, shooter.cell, null);
  return { attack, defence, shock, cancel: cancelDodge(attack, defence, target.aim), victims: victims.map((v) => v.id) };
}

/** Where each of a side's troopers will end the stage, by its draft (or where it stands). */
function plannedEnds(/** @type {Game} */ game, /** @type {number} */ side, /** @type {Map<number, Order>} */ drafts) {
  /** @type {{t: Trooper, end: number, dodge: number, half: boolean}[]} */
  const out = [];
  for (const u of unitsFor(game, side)) {
    const d = drafts.get(u.lead);
    const end = d && d.path.length ? d.path[d.path.length - 1] : u.cell;
    for (const t of members(game, u)) out.push({ t, end, dodge: d ? d.dodge : 0, half: halfDodge(t, d) });
  }
  return out;
}

/**
 * A bomb at `cell`: the blast's reach, the chance it lands where aimed
 * (counting the dodge of our own troopers that will end up in the blast;
 * enemy dodge is unknown), the expected loss to enemies standing there now,
 * and whether any of ours will be in the blast.
 * @param {Game} game @param {Unit} u @param {number} cell @param {number} points @param {Map<number, Order>} drafts
 */
export function bombPreview(game, u, cell, points, drafts) {
  const shooter = game.troopers[u.lead];
  const cells = blastCells(game, cell);
  const dist = new Map(cells.map((c) => [c.cell, c.dist]));
  let cm = 0, friendly = false;
  for (const { t, end, dodge, half } of plannedEnds(game, shooter.side, drafts)) {
    if (!dist.has(end)) continue;
    friendly = true;
    cm += dodgeValue(game, t, dodge, half);
  }
  const sd = shooter.aim * points - (Math.ceil(hexDist(game.grid, u.cell, cell) / 5) + cm);
  const hits = living(game, 1 - shooter.side)
    .filter((f) => dist.has(f.cell))
    .map((f) => ({ id: f.id, shock: meanBlastShock(game, BLAST[/** @type {number} */ (dist.get(f.cell))], f.cell, f.air) }));
  return { cells, land: landChance(sd), hits, friendly };
}

/**
 * Bomb at a cell, keeping the move, shot and overwatch already plotted: the
 * fewest points that land it if nobody dodges near it (or all it has), and
 * whatever's left into dodge. null if there aren't enough points for a launch.
 * @param {Game} game @param {Unit} u @param {Order} d @param {number} cell
 * @returns {Order | null}
 */
export function bombAt(game, u, d, cell) {
  const base = { ...d, launch: 0, launchAt: cell, dodge: 0 };
  const avail = free(game, u, base);
  const min = game.params.minLaunch;
  if (avail < min) return null;
  const aim = game.troopers[u.lead].aim;
  const rating = Math.ceil(hexDist(game.grid, u.cell, cell) / 5);
  let k = avail;
  for (let p = min; p <= avail; p++) if (aim * p - rating >= 0) { k = p; break; }
  return { ...base, launch: k, dodge: avail - k };
}

/**
 * Repeat last orders: the same target (if it's still there and in sight),
 * fire, dodge and overwatch, without the move; launch points (and fire at a
 * lost target) go into dodge. Shrunk to fit: dodge first, then overwatch,
 * then fire.
 * @param {Game} game @param {Unit} u @param {Order} last
 * @returns {Order}
 */
export function repeatLast(game, u, last) {
  const keep = last.target >= 0 && last.fire > 0 && visibleEnemies(game, u).includes(last.target);
  const d = {
    ...idle(),
    target: keep ? last.target : -1,
    fire: keep ? last.fire : 0,
    dodge: last.dodge + (keep ? 0 : last.fire) + (last.launch ?? 0),
    overwatch: last.overwatch,
  };
  let over = used(game, u, d) - budget(game, u);
  for (const k of /** @type {const} */ (['dodge', 'overwatch', 'fire'])) {
    const take = Math.max(0, Math.min(over, d[k]));
    d[k] -= take;
    over -= take;
  }
  return d;
}

/**
 * Orders for a whole side, indexed by trooper id: each unit's draft copied
 * to every member; null (idle) where there's no draft.
 * @param {Game} game @param {number} side @param {Map<number, Order>} drafts
 * @returns {(Order|null)[]}
 */
export function ordersFor(game, side, drafts) {
  /** @type {(Order|null)[]} */
  const out = game.troopers.map(() => null);
  for (const u of unitsFor(game, side)) {
    const d = drafts.get(u.lead);
    if (d) for (const id of u.ids) out[id] = { ...d, path: d.path.slice() };
  }
  return out;
}

/**
 * A unit's last committed orders, found by any member (main stores them
 * under every member), so they survive a swarm's lead going down.
 * @param {Map<number, Order>} last @param {Unit} u
 */
export function lastFor(last, u) {
  for (const id of u.ids) {
    const d = last.get(id);
    if (d) return d;
  }
  return undefined;
}
