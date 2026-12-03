// @ts-check
// Drafting orders in the interface. Everything here is a pure function of
// the game and a draft: nothing mutates the game, and every draft returned
// is a legal order for its trooper (or null, for "can't"). A swarm shot
// spans several troopers' drafts, so its helpers take all the drafts and
// return the ones that change. See RULES.md, Controls.

import {
  living, spendable, moveCost, enterCost, flyCost, los, occupants, idle, defenceOf, meanFireShock, cancelDodge,
  dodgeValue, halfDodge, blastCells, meanBlastShock, landChance, swarmsOf, BLAST, fireAim,
} from './sim.js';
import { hexDist } from './hex.js';

/** @typedef {import('./sim.js').Game} Game */
/** @typedef {import('./sim.js').Trooper} Trooper */
/** @typedef {import('./sim.js').Order} Order */
/**
 * One counter on the board: a trooper (nobody stacks, so one to a cell),
 * where it stands at the start of the stage. `air`: it's flying.
 * @typedef {{ id: number, cell: number, air: boolean }} Unit
 */

/** A side's units, in trooper order. */
export function unitsFor(/** @type {Game} */ game, /** @type {number} */ side) {
  return living(game, side).map((t) => ({ id: t.id, cell: t.cell, air: t.air }));
}

/** Points the unit can spend this stage. */
export function budget(/** @type {Game} */ game, /** @type {Unit} */ u) {
  return spendable(game, game.troopers[u.id]);
}

/** Is this draft part of a swarm shot? */
export const inShot = (/** @type {Order} */ d) => (d.swarmLead ?? -1) >= 0;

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
 * Can the unit move into this cell? Not where anyone else stands.
 * @param {Game} game @param {Unit} u @param {number} cell
 */
function passable(game, u, cell) {
  return occupants(game, cell).every((o) => o.id === u.id);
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
  const r = searchBy(game, u, most, tie, step);
  if (flying) for (let c = 0; c < r.cost.length; c++) if (r.cost[c] >= 0) r.cost[c] = flyCost(game.params, r.cost[c], !u.air);
  return r;
}

/**
 * @param {Game} game @param {Unit} u @param {number} limit @param {(cell: number) => number} tie
 * @param {(from: number, to: number) => number} step
 */
function searchBy(game, u, limit, tie, step) {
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
      if (n < 0 || doneCell[n] || !passable(game, u, n)) continue;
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
  const side = game.troopers[u.id].side;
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
  const side = game.troopers[u.id].side;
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
 * Most points a shot (or a bomb) can take: whatever the unit has left after
 * its move and the other of the two, so the free points plus any in dodge
 * or overwatch, which give way to it (and no more than the shot cap, if
 * there is one).
 * @param {Game} game @param {Unit} u @param {Order} d @param {'fire'|'launch'} key
 */
export function pointsCap(game, u, d, key) {
  const base = { ...d, [key]: 0 };
  const cap = free(game, u, base) + base.dodge + base.overwatch;
  return key === 'fire' && game.params.maxShot > 0 ? Math.min(cap, game.params.maxShot) : cap;
}

/**
 * Set a shot's or a bomb's points, pulled into range. They come from the
 * free points first, then from dodge, then overwatch, as a move's do. Fire
 * needs a target and a launch a cell; a launch never goes under the
 * minimum (cancelling it is a separate act). Not for a swarm shot, whose
 * points change together (adjustShot).
 * @param {Game} game @param {Unit} u @param {Order} d @param {'fire'|'launch'} key @param {number} value
 * @returns {Order}
 */
export function setPoints(game, u, d, key, value) {
  if (key === 'fire' && (d.target < 0 || inShot(d))) return d;
  if (key === 'launch' && (d.launchAt ?? -1) < 0) return d;
  const min = key === 'launch' ? game.params.minLaunch : 0;
  const cap = pointsCap(game, u, d, key);
  if (cap < min) return d;
  const nd = { ...d, [key]: Math.max(min, Math.min(cap, Math.round(value))) };
  let over = Math.max(0, used(game, u, nd) - budget(game, u));
  const fromDodge = Math.min(over, nd.dodge);
  nd.dodge -= fromDodge;
  over -= fromDodge;
  nd.overwatch -= over;
  return nd;
}

/**
 * Step a trooper's dodge or overwatch: from none to every point the move,
 * shot, bomb and the other stance leave over, then down one point a time
 * back to none. The other stance keeps its points. A trooper in a swarm
 * shot can't dodge.
 * @param {Game} game @param {Unit} u @param {Order} d @param {'dodge'|'overwatch'} key
 * @returns {Order}
 */
export function stance(game, u, d, key) {
  if (key === 'dodge' && inShot(d)) return d;
  if (d[key] > 0) return { ...d, [key]: d[key] - 1 };
  return { ...d, [key]: Math.max(0, free(game, u, d)) };
}

/**
 * Aim at an enemy with up to `points`: a shot of its own (out of any swarm
 * shot; see cancelShot), taking points from dodge and overwatch if the free
 * ones aren't enough (setPoints). null if the unit can't see it.
 * @param {Game} game @param {Unit} u @param {Order} d @param {number} target @param {number} points
 * @returns {Order | null}
 */
export function setFire(game, u, d, target, points) {
  if (!visibleEnemies(game, u).includes(target)) return null;
  return setPoints(game, u, plain({ ...d, target, fire: 0 }), 'fire', points);
}

/** A draft without a swarm shot's lead. */
function plain(/** @type {Order} */ d) {
  const out = { ...d };
  delete out.swarmLead;
  return out;
}

/**
 * What a shot would do if the target stood still and didn't dodge: one
 * trooper's, or a swarm shot's (`shooters`, lead first, each putting in
 * `points`: one shot of points x Aim x shooters, from the lead's cell).
 * `cancel` is the dodge that would make the target unhittable.
 * @param {Game} game @param {number[]} shooters @param {number} targetId @param {number} points
 */
export function shotPreview(game, shooters, targetId, points) {
  const lead = game.troopers[shooters[0]];
  const target = game.troopers[targetId];
  const attack = points * fireAim(lead) * shooters.length;
  const defence = defenceOf(game, target, lead.cell, null);
  return { attack, defence, shock: meanFireShock(game.params, attack, defence), cancel: cancelDodge(attack, defence, target.aim) };
}

// ---- Swarm shots (RULES.md, Swarms) ----
// The lead's draft and each mate's carry the same target, the same points
// and `swarmLead` (the lead's id); none of them dodges. Who is in a swarm
// is fixed for the whole of plotting (where everyone stands), and so is
// who can see whom.

/** The Vell in a swarm with this trooper, where they stand (not itself), in id order. */
export function swarmMates(/** @type {Game} */ game, /** @type {number} */ id) {
  const t = game.troopers[id];
  return [...new Set(swarmsOf(game, t).flat())].filter((m) => m !== t).map((m) => m.id).sort((a, b) => a - b);
}

/**
 * The swarm shot a trooper's draft is in: its lead, everyone in it (lead
 * first, then by id), the target and the points each puts in. null if none.
 * @param {Map<number, Order>} drafts @param {number} id
 */
export function shotOf(drafts, id) {
  const d = drafts.get(id);
  if (!d || !inShot(d)) return null;
  const lead = /** @type {number} */ (d.swarmLead);
  const l = drafts.get(lead);
  if (!l || l.swarmLead !== lead) return null;
  const rest = [...drafts].filter(([k, o]) => k !== lead && o.swarmLead === lead).map(([k]) => k).sort((a, b) => a - b);
  return { lead, ids: [lead, ...rest], target: l.target, points: l.fire };
}

/** A draft that does nothing at all: a hold, or one that can go. */
export function empty(/** @type {Unit} */ u, /** @type {Order} */ d) {
  return !d.path.length && !d.fire && !d.dodge && !d.overwatch && !(d.launch ?? 0) && (d.air ?? u.air) === u.air;
}

/**
 * Most points each of these could put into one shot: the free points of the
 * poorest, counting none in fire or dodge (and the shot cap, if any).
 * @param {Game} game @param {number[]} ids @param {Map<number, Order>} drafts @param {number} target
 */
function spare(game, ids, drafts, target) {
  let most = Infinity;
  for (const id of ids) {
    const u = unitOf(game, id);
    most = Math.min(most, free(game, u, { ...(drafts.get(id) ?? idle()), target, fire: 0, dodge: 0 }));
  }
  return game.params.maxShot > 0 ? Math.min(most, game.params.maxShot) : most;
}

const unitOf = (/** @type {Game} */ game, /** @type {number} */ id) => {
  const t = game.troopers[id];
  return { id, cell: t.cell, air: t.air };
};

/**
 * Plot a swarm shot: `ids` (the lead first, two or three of one swarm, every
 * one in sight of the target) each put `points` into one shot at `target`,
 * cut to what the poorest can spare, and stop dodging. Anyone who was in
 * this lead's shot and isn't now loses their shot. Returns the drafts that
 * change (null: that draft goes, having nothing left in it), or a reason it
 * can't: 'swarm' (not all in one swarm), 'sight', 'points'.
 * @param {Game} game @param {Map<number, Order>} drafts @param {number[]} ids @param {number} target @param {number} points
 * @returns {Map<number, Order|null> | 'swarm' | 'sight' | 'points'}
 */
export function swarmShot(game, drafts, ids, target, points) {
  const lead = ids[0];
  const group = ids.map((id) => game.troopers[id]);
  if (ids.length < 2 || ids.length > 3 || new Set(ids).size !== ids.length) return 'swarm';
  if (!swarmsOf(game, group[0]).some((sw) => group.every((m) => sw.includes(m)))) return 'swarm';
  const foe = game.troopers[target];
  if (!foe || foe.down || !group.every((m) => los(game, m.cell, foe.cell, m.air, foe.air))) return 'sight';
  const each = Math.min(points, spare(game, ids, drafts, target));
  if (each < 1) return 'points';
  /** @type {Map<number, Order|null>} */
  const out = new Map();
  for (const id of shotOf(drafts, lead)?.ids ?? []) if (!ids.includes(id)) out.set(id, dropShot(game, id, drafts));
  for (const id of ids) out.set(id, { ...(drafts.get(id) ?? idle()), target, fire: each, dodge: 0, swarmLead: lead });
  return out;
}

/** A trooper's draft with its shot taken out (null if nothing's left in it). */
function dropShot(/** @type {Game} */ game, /** @type {number} */ id, /** @type {Map<number, Order>} */ drafts) {
  const d = plain({ ...(drafts.get(id) ?? idle()), target: -1, fire: 0 });
  return empty(unitOf(game, id), d) ? null : d;
}

/**
 * Add a mate to the lead's shot, or take one out. The shot's points (each
 * one's share, added up) stay the same, split evenly among the shooters
 * now, rounding up. Taking out the last mate leaves the lead firing those
 * points alone. Returns the drafts that change, or why it can't (as
 * swarmShot, or 'target' if the lead has no shot).
 * @param {Game} game @param {Map<number, Order>} drafts @param {number} lead @param {number} mate
 * @returns {Map<number, Order|null> | 'swarm' | 'sight' | 'points' | 'target'}
 */
export function toggleMate(game, drafts, lead, mate) {
  const d = drafts.get(lead);
  if (!d || d.target < 0 || d.fire <= 0) return 'target';
  const shot = shotOf(drafts, lead);
  const ids = shot ? shot.ids : [lead];
  const total = d.fire * ids.length;
  const next = ids.includes(mate) ? ids.filter((id) => id !== mate) : [...ids, mate];
  if (next.length === 1) {
    /** @type {Map<number, Order|null>} */
    const out = new Map([[mate, dropShot(game, mate, drafts)]]);
    const base = plain({ ...d, fire: 0 });
    out.set(lead, { ...base, fire: Math.min(total, free(game, unitOf(game, lead), base)) });
    return out;
  }
  return swarmShot(game, drafts, next, d.target, Math.ceil(total / next.length));
}

/**
 * Each shooter's points in the lead's swarm shot, changed by `delta`: at
 * least 1, at most what the poorest can spare.
 * @param {Game} game @param {Map<number, Order>} drafts @param {number} lead @param {number} delta
 * @returns {Map<number, Order|null>}
 */
export function adjustShot(game, drafts, lead, delta) {
  const shot = shotOf(drafts, lead);
  if (!shot) return new Map();
  const r = swarmShot(game, drafts, shot.ids, shot.target, Math.max(1, shot.points + delta));
  return typeof r === 'string' ? new Map() : r;
}

/** Most points each shooter can put into the lead's swarm shot (0 if it has none). */
export function shotCap(/** @type {Game} */ game, /** @type {Map<number, Order>} */ drafts, /** @type {number} */ lead) {
  const shot = shotOf(drafts, lead);
  return shot ? spare(game, shot.ids, drafts, shot.target) : 0;
}

/**
 * Take a trooper's shot away. The lead of a swarm shot takes everyone's
 * with it; a mate leaves the shot to the others (toggleMate).
 * @param {Game} game @param {Map<number, Order>} drafts @param {number} id
 * @returns {Map<number, Order|null>}
 */
export function cancelShot(game, drafts, id) {
  const shot = shotOf(drafts, id);
  if (shot && shot.lead !== id) {
    const r = toggleMate(game, drafts, shot.lead, id);
    if (typeof r !== 'string') return r;
  }
  return new Map((shot ? shot.ids : [id]).map((m) => [m, dropShot(game, m, drafts)]));
}

/**
 * Aim a trooper at an enemy (tapping it): its own shot of up to `points`,
 * out of any swarm shot it was in (cancelShot). A trooper already in a
 * swarm shot at that enemy stays in it. Returns the drafts that change,
 * or null if it can't see the enemy.
 * @param {Game} game @param {Map<number, Order>} drafts @param {number} id @param {number} target @param {number} points
 * @returns {Map<number, Order|null> | null}
 */
export function fireAt(game, drafts, id, target, points) {
  const shot = shotOf(drafts, id);
  if (shot && shot.target === target) return new Map();
  const u = unitOf(game, id);
  if (!visibleEnemies(game, u).includes(target)) return null;
  const out = shot ? cancelShot(game, drafts, id) : new Map();
  const d = out.has(id) ? out.get(id) ?? idle() : drafts.get(id) ?? idle();
  out.set(id, setFire(game, u, d, target, points));
  return out;
}

/** Where each of a side's troopers will end the stage, by its draft (or where it stands). */
function plannedEnds(/** @type {Game} */ game, /** @type {number} */ side, /** @type {Map<number, Order>} */ drafts) {
  return living(game, side).map((t) => {
    const d = drafts.get(t.id);
    return { t, end: d && d.path.length ? d.path[d.path.length - 1] : t.cell, dodge: d ? d.dodge : 0, half: halfDodge(t, d) };
  });
}

/**
 * A bomb at `cell`: the blast's reach, the chance it lands where aimed
 * (counting the dodge of our own troopers that will end up in the blast;
 * enemy dodge is unknown), the expected loss to enemies standing there now,
 * and whether any of ours will be in the blast.
 * @param {Game} game @param {Unit} u @param {number} cell @param {number} points @param {Map<number, Order>} drafts
 */
export function bombPreview(game, u, cell, points, drafts) {
  const shooter = game.troopers[u.id];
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
 * whatever's left into dodge (left free in a swarm shot, where nobody
 * dodges). null if there aren't enough points for a launch, or it's a
 * heavy-weapons trooper, which never launches.
 * @param {Game} game @param {Unit} u @param {Order} d @param {number} cell
 * @returns {Order | null}
 */
export function bombAt(game, u, d, cell) {
  const base = { ...d, launch: 0, launchAt: cell, dodge: 0 };
  const avail = free(game, u, base);
  const min = game.params.minLaunch;
  if (avail < min || game.troopers[u.id].heavy) return null;
  const aim = game.troopers[u.id].aim;
  const rating = Math.ceil(hexDist(game.grid, u.cell, cell) / 5);
  let k = avail;
  for (let p = min; p <= avail; p++) if (aim * p - rating >= 0) { k = p; break; }
  return { ...base, launch: k, dodge: inShot(d) ? 0 : avail - k };
}

/**
 * Repeat last orders: the same target (if it's still there and in sight),
 * fire, dodge and overwatch, without the move; launch points (and fire at a
 * lost target) go into dodge. A swarm shot comes back as the trooper's own
 * shot. Shrunk to fit: dodge first, then overwatch, then fire.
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
 * Orders for a whole side, indexed by trooper id; null (idle) where there's
 * no draft.
 * @param {Game} game @param {number} side @param {Map<number, Order>} drafts
 * @returns {(Order|null)[]}
 */
export function ordersFor(game, side, drafts) {
  /** @type {(Order|null)[]} */
  const out = game.troopers.map(() => null);
  for (const t of living(game, side)) {
    const d = drafts.get(t.id);
    if (d) out[t.id] = { ...d, path: d.path.slice() };
  }
  return out;
}
