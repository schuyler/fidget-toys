import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, cellAt, idle, checkOrder, pathCost, preview, resolveTurn, blastCells, landChance, meanBlastShock, los, spendable,
  coverValue, BLAST, FOREST, URBAN, BROKEN, MOUNTAIN, LAKE, DEFAULTS,
} from '../src/sim.js';
import { createGrid, hexDist } from '../src/hex.js';
import {
  unitsFor, budget, used, free, reachable, route, visibleEnemies, setDestination, setFire, setPoints, pointsCap, stance, shotCap,
  shotPreview, bombPreview, repeatLast, bombAt, ordersFor, setHeight, moveOf, endHeight,
  swarmMates, shotOf, swarmShot, toggleMate, adjustShot, cancelShot, fireAt, inShot,
} from '../src/plot.js';

// The playtest rules (R2), two stages a turn.
const RULES = { command: 1 };
const C = (col, row) => cellAt(createGrid(DEFAULTS.width, DEFAULTS.height), col, row);
const make = (troopers, extra = {}, params = {}) => createGame({ ...RULES, ...params }, { troopers, ...extra });
const unitOf = (game, id) => /** @type {any} */ (unitsFor(game, game.troopers[id].side).find((u) => u.id === id));
const draft = (o = {}) => ({ ...idle(), ...o });

/** The order is legal. */
function legal(game, unit, d) {
  assert.equal(checkOrder(game, game.troopers[unit.id], d), null, `trooper ${unit.id}: ${JSON.stringify(d)}`);
}

/** Every simple path from `start` of up to `n` steps (brute force, for checking route()). */
function allPaths(game, start, n) {
  const out = [];
  const walk = (at, acc) => {
    if (acc.length) out.push(acc.slice());
    if (acc.length === n) return;
    for (let d = 0; d < 6; d++) {
      const c = game.grid.nbr[at * 6 + d];
      if (c < 0 || c === start || acc.includes(c)) continue;
      acc.push(c); walk(c, acc); acc.pop();
    }
  };
  walk(start, []);
  return out;
}
const exposure = (game, path, foes) => path.filter((c) => foes.some((f) => los(game, f.cell, c))).length;

// ---- Units (R12) ----

test('R12: each trooper is its own unit, Vell with swarms on included (nobody stacks, #100)', () => {
  const g = make([
    { side: 0, cell: C(3, 15), faction: 'vell' }, { side: 0, cell: C(4, 15), faction: 'vell' }, { side: 1, cell: C(6, 3) },
  ], {}, { swarm: 1, faction0: 'vell' });
  assert.deepEqual(unitsFor(g, 0), [{ id: 0, cell: C(3, 15), air: false }, { id: 1, cell: C(4, 15), air: false }]);
  assert.deepEqual(unitsFor(g, 1), [{ id: 2, cell: C(6, 3), air: false }]);
});

// ---- Selection: move range and sight (R5) ----

test('R5: walking costs each cell\'s terrain value; other troopers\' cells and cells beyond the budget are out', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 0, cell: C(7, 14) }, { side: 1, cell: C(6, 3) }],
    { terrain: [[C(5, 14), FOREST], [C(6, 13), MOUNTAIN]] });
  const cost = reachable(g, unitOf(g, 0), 6);
  assert.equal(cost[C(6, 14)], 0);
  assert.equal(cost[C(5, 14)], 3);   // forest
  assert.equal(cost[C(6, 13)], 6);   // mountain
  assert.equal(cost[C(7, 14)], -1);  // a friend stands there
  assert.equal(cost[C(4, 14)], 3);   // round the forest, three clear cells
  assert.equal(cost[C(6, 7)], -1);   // seven steps away: beyond 6
  for (let c = 0; c < g.grid.N; c++) if (cost[c] > 6) assert.fail(`cell ${c} costs ${cost[c]}`);
});

test('R5: flying reach: 3 to take off, then half a point a cell over anything; from the air, landing is free', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 0, cell: C(7, 14) }, { side: 1, cell: C(6, 3) }],
    { terrain: [[C(6, 13), MOUNTAIN], [C(6, 12), URBAN]] });
  const u = unitOf(g, 0);
  const up = reachable(g, u, 6, true);
  assert.equal(up[C(6, 14)], 3);     // take off in place
  assert.equal(up[C(6, 13)], 4);     // over the mountain
  assert.equal(up[C(6, 11)], 5);
  assert.equal(up[C(6, 8)], 6);      // six cells
  assert.equal(up[C(6, 7)], -1);
  assert.equal(up[C(7, 14)], -1);    // a friend: can't fly over or into it
  g.troopers[0].air = true;
  const flyer = unitOf(g, 0);
  assert.equal(flyer.air, true);
  const land = reachable(g, flyer, 6, false), stay = reachable(g, flyer, 6, true);
  assert.equal(land[C(6, 2)], 6);    // twelve cells, then down
  assert.equal(stay[C(6, 2)], 6);
  assert.equal(land[C(6, 14)], 0);   // land in place
});

test('R5: visibleEnemies are the foes in line of sight from where the unit stands', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 8) }, { side: 1, cell: C(2, 14) }],
    { terrain: [[C(4, 14), MOUNTAIN]] });
  assert.deepEqual(visibleEnemies(g, unitOf(g, 0)), [1]);
});

// ---- Moving (R6, R7) ----

test('R6: route is the cheapest path, and among the cheapest the one least in enemy sight', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(9, 8) }],
    { terrain: [[C(7, 11), MOUNTAIN], [C(8, 11), MOUNTAIN], [C(7, 12), MOUNTAIN]] });
  const u = unitOf(g, 0);
  const foes = [g.troopers[1]];
  const cost = reachable(g, u, 6);
  for (const dest of [C(6, 12), C(9, 13), C(4, 13)]) {
    const cheapest = allPaths(g, C(6, 14), 4).filter((p) => p[p.length - 1] === dest)
      .map((p) => ({ p, cost: pathCost(g, C(6, 14), p), exp: exposure(g, p, foes) }));
    const min = Math.min(...cheapest.map((x) => x.cost));
    const ties = cheapest.filter((x) => x.cost === min);
    assert.ok(Math.min(...ties.map((x) => x.exp)) < Math.max(...ties.map((x) => x.exp)), 'fixture has a real choice');
    const r = /** @type {number[]} */ (route(g, u, dest));
    assert.equal(r[r.length - 1], dest);
    assert.equal(pathCost(g, C(6, 14), r), min);
    assert.equal(pathCost(g, C(6, 14), r), cost[dest]);
    assert.equal(exposure(g, r, foes), Math.min(...ties.map((x) => x.exp)));
  }
});

test('R6: setDestination plots the route; dropping on the trooper itself clears the move', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 3) }]);
  const u = unitOf(g, 0);
  const d = /** @type {any} */ (setDestination(g, u, draft({ dodge: 1 }), C(6, 12)));
  assert.equal(d.path.length, 2);
  assert.equal(d.path[1], C(6, 12));
  assert.equal(d.dodge, 1);
  legal(g, u, d);
  const back = /** @type {any} */ (setDestination(g, u, d, C(6, 14)));
  assert.deepEqual(back.path, []);
  assert.equal(back.dodge, 1);
});

test('R7: a move that needs more than the free points takes them from dodge first, then watch; fire is untouched', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 8) }]);
  const u = unitOf(g, 0);
  assert.equal(budget(g, u), 6);
  const start = draft({ target: 1, fire: 2, dodge: 2, overwatch: 2 });
  const d = /** @type {any} */ (setDestination(g, u, start, C(6, 11))); // 3 cells of open ground
  assert.deepEqual([d.fire, d.dodge, d.overwatch], [2, 0, 1]);
  assert.equal(used(g, u, d), 6);
  legal(g, u, d);
});

test('R7: a destination costing more than the points not in fire or launch is refused', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 8) }]);
  const u = unitOf(g, 0);
  const start = draft({ target: 1, fire: 2, dodge: 2 });
  assert.equal(setDestination(g, u, start, C(6, 9)), null);   // 5 cells: only 4 points aren't in the shot
  assert.notEqual(setDestination(g, u, start, C(6, 10)), null);
  assert.equal(setDestination(g, u, start, C(0, 0)), null);   // nowhere near
  // a launch is never cut to make room either
  const bomb = draft({ launch: 3, launchAt: C(6, 8), dodge: 1 });
  assert.equal(setDestination(g, u, bomb, C(6, 10)), null);    // 4 cells: only 3 points aren't in the bomb
  const ok = /** @type {any} */ (setDestination(g, u, bomb, C(6, 11)));
  assert.deepEqual([ok.launch, ok.dodge], [3, 0]);
});

// ---- Points (R8, R9) ----

test('R8: setFire aims at a visible enemy, taking points from dodge, then overwatch, once the free ones run out', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 8) }, { side: 1, cell: C(2, 14) }],
    { terrain: [[C(4, 14), MOUNTAIN]] });
  const u = unitOf(g, 0);
  let d = /** @type {any} */ (setFire(g, u, draft({ dodge: 2 }), 1, 3));
  assert.deepEqual([d.target, d.fire, d.dodge], [1, 3, 2]);    // the free points are enough
  d = /** @type {any} */ (setFire(g, u, draft({ dodge: 2, overwatch: 2 }), 1, 5));
  assert.deepEqual([d.fire, d.dodge, d.overwatch], [5, 0, 1]);
  d = /** @type {any} */ (setFire(g, u, draft({ dodge: 2 }), 1, 9));
  assert.deepEqual([d.fire, d.dodge], [6, 0]);                  // no more than it has
  legal(g, u, d);
  assert.equal(setFire(g, u, draft(), 2, 3), null);            // behind the mountain
});

test('R9: stance puts every point left over into dodge or overwatch, then steps it down to none', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 8) }]);
  const u = unitOf(g, 0);
  let d = stance(g, u, draft(), 'dodge');
  assert.deepEqual([d.dodge, d.overwatch], [6, 0]);
  const steps = [];
  for (let i = 0; i < 7; i++) { d = stance(g, u, d, 'dodge'); steps.push(d.dodge); }
  assert.deepEqual(steps, [5, 4, 3, 2, 1, 0, 6]);   // down a point a tap, then round again
  d = stance(g, u, d, 'overwatch');                 // nothing left for overwatch: dodge keeps its points
  assert.deepEqual([d.dodge, d.overwatch], [6, 0]);
  d = stance(g, u, stance(g, u, stance(g, u, d, 'dodge'), 'dodge'), 'overwatch');
  assert.deepEqual([d.dodge, d.overwatch, free(g, u, d)], [4, 2, 0]); // split between the two
  d = stance(g, u, d, 'overwatch');
  assert.deepEqual([d.dodge, d.overwatch, free(g, u, d)], [4, 1, 1]);
  d = stance(g, u, d, 'dodge');                     // stepping down never touches the other
  assert.deepEqual([d.dodge, d.overwatch, free(g, u, d)], [3, 1, 2]);
  legal(g, u, d);
  // the shot keeps its points
  d = stance(g, u, /** @type {any} */ (setFire(g, u, draft(), 1, 4)), 'dodge');
  assert.deepEqual([d.fire, d.dodge], [4, 2]);
  legal(g, u, d);
  // and a later, bigger shot takes them back from dodge
  d = setPoints(g, u, d, 'fire', 6);
  assert.deepEqual([d.fire, d.dodge], [6, 0]);
  legal(g, u, d);
});

test('R9: setPoints keeps a launch between the minimum and what the trooper has, and needs a cell (fire a target)', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 3) }]);
  const u = unitOf(g, 0);
  assert.equal(setPoints(g, u, draft(), 'launch', 4).launch, 0);    // no cell aimed at
  let d = draft({ launchAt: C(6, 8), launch: 3, overwatch: 3 });
  assert.equal(pointsCap(g, u, d, 'launch'), 6);
  d = setPoints(g, u, d, 'launch', 1);
  assert.equal(d.launch, 3);                                        // never under the minimum
  d = setPoints(g, u, d, 'launch', 5);
  assert.deepEqual([d.launch, d.overwatch], [5, 1]);                // overwatch gives way
  legal(g, u, d);
  d = setPoints(g, u, d, 'launch', 99);
  assert.deepEqual([d.launch, d.overwatch], [6, 0]);
  legal(g, u, d);
  // too few points for the minimum: unchanged
  const tired = make([{ side: 0, cell: C(6, 14), shock: 7 }, { side: 1, cell: C(6, 3) }]);
  const tu = unitOf(tired, 0);
  const td = draft({ launchAt: C(6, 8) });
  assert.equal(setPoints(tired, tu, td, 'launch', 3), td);
  // fire needs a target first
  assert.equal(setPoints(g, u, draft(), 'fire', 1).fire, 0);
});

test('cover is the original\'s terrain value: clear 1, forest 3, urban 6, broken 2, mountain 6, lake 2 (1 flying)', () => {
  const g = make([], { terrain: [[C(1, 1), FOREST], [C(2, 1), URBAN], [C(3, 1), BROKEN], [C(4, 1), MOUNTAIN], [C(5, 1), LAKE]] });
  const cells = [C(0, 1), C(1, 1), C(2, 1), C(3, 1), C(4, 1), C(5, 1)];
  assert.deepEqual(cells.map((c) => coverValue(g, c)), [1, 3, 6, 2, 6, 2]);
  assert.deepEqual(cells.map((c) => coverValue(g, c, true)), [1, 3, 6, 2, 6, 1]);
});

// ---- Previews (R8, R9) ----

test('R8: a single trooper\'s shot preview is the sim\'s preview', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 8) }], { terrain: [[C(6, 8), FOREST]] });
  const p = shotPreview(g, [0], 1, 5);
  const s = preview(g, g.troopers[0], g.troopers[1], 5);
  assert.deepEqual(p, s);
});


test('R9: the bomb preview shows the blast footprint, the landing chance counting friendly dodge, and who it hits', () => {
  const g = make([
    { side: 0, cell: C(6, 14) }, { side: 0, cell: C(9, 14) },
    { side: 1, cell: C(6, 8) }, { side: 1, cell: C(7, 8) },
  ]);
  const u = unitOf(g, 0);
  const at = C(6, 8);
  // the friend at (9,14) stays put and dodges 3: not in the footprint, so it doesn't count
  const drafts = new Map([[1, draft({ dodge: 3 })]]);
  const p = bombPreview(g, u, at, 3, drafts);
  assert.deepEqual(p.cells.map((x) => x.cell).sort((a, b) => a - b), blastCells(g, at).map((x) => x.cell).sort((a, b) => a - b));
  const sd = 2 * 3 - Math.ceil(hexDist(g.grid, C(6, 14), at) / 5);
  assert.equal(p.land, landChance(sd));
  assert.deepEqual(p.hits.map((h) => h.id).sort(), [2, 3]);
  assert.equal(p.hits.find((h) => h.id === 2).shock, meanBlastShock(g, BLAST[0], at));
  assert.equal(p.friendly, false);
  // a friend standing next to the target is in the footprint: warned, and its dodge counts against landing
  const g2 = make([{ side: 0, cell: C(6, 14) }, { side: 0, cell: C(6, 9) }, { side: 1, cell: C(6, 8) }]);
  const p2 = bombPreview(g2, unitOf(g2, 0), C(6, 8), 3, new Map([[1, draft({ dodge: 3 })]]));
  assert.equal(p2.friendly, true);
  assert.equal(p2.land, landChance(2 * 3 - Math.ceil(hexDist(g2.grid, C(6, 14), C(6, 8)) / 5) - 3 * 2));
  assert.ok(p2.land < 1);
});

// ---- Bomb at and Repeat last (R10) ----

test('Bomb at: none for a heavy-weapons trooper, whose shot preview is at double Aim', () => {
  const g = make([{ side: 0, cell: C(6, 14), heavy: true }, { side: 1, cell: C(6, 8) }]);
  assert.equal(bombAt(g, unitOf(g, 0), draft(), C(6, 8)), null);
  assert.equal(shotPreview(g, [0], 1, 3).attack, 12);
});

test('R10: Bomb at: the fewest points that land it if nobody dodges, the rest into dodge; none with under 3 points', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 8) }]);
  const u = unitOf(g, 0);
  const d = /** @type {any} */ (bombAt(g, u, draft(), C(6, 8)));
  assert.deepEqual([d.launch, d.launchAt, d.dodge], [3, C(6, 8), 3]); // 3 x Aim 2 = 6 beats range rating 2
  legal(g, u, d);
  // it keeps the move and shot already plotted, and the rest becomes dodge
  const kept = /** @type {any} */ (bombAt(g, u, draft({ path: [C(6, 13)], target: 1, fire: 1, dodge: 1 }), C(6, 8)));
  assert.deepEqual([kept.path.length, kept.fire, kept.launch, kept.dodge], [1, 1, 3, 1]);
  legal(g, u, kept);
  assert.equal(bombAt(g, u, draft({ target: 1, fire: 4 }), C(6, 8)), null); // only 2 points left
  const tired = make([{ side: 0, cell: C(6, 14), shock: 7 }, { side: 1, cell: C(6, 8) }]);
  assert.equal(bombAt(tired, unitOf(tired, 0), draft(), C(6, 8)), null);
});

test('R10: Repeat last: same target, fire, dodge and watch, no move, launch points into dodge, shrunk to fit', () => {
  const g = make([{ side: 0, cell: C(6, 14), shock: 4 }, { side: 1, cell: C(6, 8) }]);
  const u = unitOf(g, 0);
  assert.equal(budget(g, u), 5);
  const last = draft({ path: [C(6, 13)], target: 1, fire: 3, dodge: 1, overwatch: 1, launch: 0 });
  const d = /** @type {any} */ (repeatLast(g, u, last));
  assert.deepEqual([d.path.length, d.target, d.fire, d.dodge, d.overwatch], [0, 1, 3, 1, 1]);
  legal(g, u, d);
  // too big for the budget: dodge goes first, then watch, then fire
  const big = /** @type {any} */ (repeatLast(g, u, draft({ target: 1, fire: 4, dodge: 2, overwatch: 2 })));
  assert.deepEqual([big.fire, big.dodge, big.overwatch], [4, 0, 1]);
  // a launch becomes dodge
  const bomb = /** @type {any} */ (repeatLast(g, u, draft({ launch: 3, launchAt: C(6, 8), dodge: 1 })));
  assert.deepEqual([bomb.launch, bomb.dodge], [0, 4]);
  legal(g, u, bomb);
  // a target that's gone: its fire points go to dodge
  g.troopers[1].down = true;
  const gone = /** @type {any} */ (repeatLast(g, u, last));
  assert.deepEqual([gone.target, gone.fire, gone.dodge, gone.overwatch], [-1, 0, 4, 1]);
});

test('R9: every helper and adjustment produces legal orders, in a busy random position', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const g = createGame({ ...RULES, seed, faction0: 'vell', faction1: 'orrin', squad0: 6, squad1: 4, swarm: seed % 2 });
    for (const u of unitsFor(g, 0)) {
      const foes = visibleEnemies(g, u);
      const ds = [draft({ dodge: 2, overwatch: 2 }), bombAt(g, u, draft(), g.troopers[unitsFor(g, 1)[0].id].cell)];
      if (foes.length) ds.push(setFire(g, u, draft(), foes[0], 99));
      for (const d of ds.filter(Boolean)) {
        legal(g, u, d);
        legal(g, u, stance(g, u, d, 'dodge'));
        legal(g, u, stance(g, u, d, 'overwatch'));
        if (d.target >= 0) legal(g, u, setPoints(g, u, d, 'fire', 2));
        if ((d.launch ?? 0) > 0) legal(g, u, setPoints(g, u, d, 'launch', 99));
        legal(g, u, repeatLast(g, u, d));
      }
    }
  }
});

// ---- Height ----

test('setHeight: taking off keeps the destination if it can be flown to, and takes points from dodge first', () => {
  const g = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 3) }], { terrain: [[C(6, 12), URBAN]] });
  const u = unitOf(g, 0);
  const walk = /** @type {any} */ (setDestination(g, u, draft({ dodge: 2 }), C(6, 11)));
  assert.equal(moveOf(g, u, walk), 3);                    // round the town, not through it
  const up = /** @type {any} */ (setHeight(g, u, draft({ dodge: 4 }), true));
  assert.equal(endHeight(u, up), true);
  assert.deepEqual([up.path.length, up.dodge], [0, 3]);   // take off in place: 3 of the 6
  legal(g, u, up);
  const there = /** @type {any} */ (setDestination(g, u, up, C(6, 8)));
  assert.equal(moveOf(g, u, there), 3 + 3);                // six cells, flying
  assert.equal(there.dodge, 0);
  legal(g, u, there);
  // back to walking: rerouted on foot, or dropped if that's too far
  const down = /** @type {any} */ (setHeight(g, u, there, false));
  assert.equal(down.air, undefined);
  assert.ok(moveOf(g, u, down) <= 6);
  legal(g, u, down);
  const far = /** @type {any} */ (setDestination(g, u, up, C(6, 9)));
  for (let col = 0; col < g.grid.W; col++) g.terrain[C(col, 11)] = URBAN;   // a town right across the way
  assert.deepEqual(/** @type {any} */ (setHeight(g, u, far, false)).path, []);
});

test('setHeight: a flyer lands where it was going, for nothing more; refused if points are in a shot', () => {
  const g = make([{ side: 0, cell: C(6, 14), air: true }, { side: 1, cell: C(6, 10) }]);
  const u = unitOf(g, 0);
  const fly = /** @type {any} */ (setDestination(g, u, draft(), C(6, 12)));
  const land = /** @type {any} */ (setHeight(g, u, fly, false));
  assert.equal(land.air, false);
  assert.deepEqual(land.path, fly.path);
  assert.equal(moveOf(g, u, land), 1);
  legal(g, u, land);
  const onGround = make([{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 10) }]);
  const gu = unitOf(onGround, 0);
  const shot = /** @type {any} */ (setFire(onGround, gu, draft(), 1, 6));
  assert.equal(setHeight(onGround, gu, shot, true), null);  // no points left to take off with
});

test('a flyer sees and shoots over forest at another flyer, not at someone under the trees', () => {
  const g = make([{ side: 0, cell: C(6, 14), air: true }, { side: 1, cell: C(6, 10) }, { side: 1, cell: C(8, 10), air: true }],
    { terrain: [[C(6, 12), FOREST], [C(7, 12), FOREST], [C(7, 13), FOREST], [C(6, 13), FOREST]] });
  assert.deepEqual(visibleEnemies(g, unitOf(g, 0)), [2]);
});

// ---- Swarm shots (RULES.md, Swarms) ----

const G = createGrid(DEFAULTS.width, DEFAULTS.height);
const nbrs = (c) => [0, 1, 2, 3, 4, 5].map((k) => G.nbr[c * 6 + k]).filter((n) => n >= 0);
/** A triangle a, b, c round (6, 12), and d touching b and c (a diamond). */
const TRI = (() => {
  const a = C(6, 12), b = nbrs(a)[0], c = nbrs(a).find((n) => hexDist(G, n, b) === 1);
  const d = nbrs(b).find((n) => n !== a && hexDist(G, n, c) === 1);
  return { a, b, c, d };
})();
/** Four flying Vell in a diamond (0 a, 1 b, 2 c, 3 d) and an Orrin (4) in sight of all of them. */
const swarmGame = (extra = {}, params = {}) => make([
  { side: 0, cell: TRI.a, faction: 'vell', air: true }, { side: 0, cell: TRI.b, faction: 'vell', air: true },
  { side: 0, cell: TRI.c, faction: 'vell', air: true }, { side: 0, cell: TRI.d, faction: 'vell', air: true },
  { side: 1, cell: C(6, 5), faction: 'orrin' },
], extra, { swarm: 1, faction0: 'vell', faction1: 'orrin', ...params });
/** Apply changed drafts (null: the draft goes). */
const apply = (drafts, changes) => {
  assert.equal(typeof changes, 'object', `refused: ${changes}`);
  const out = new Map(drafts);
  for (const [id, d] of changes) if (d) out.set(id, d); else out.delete(id);
  return out;
};
/** Every draft is a legal order, and the swarm shots resolve as plotted. */
const allLegal = (g, drafts) => { for (const [id, d] of drafts) legal(g, unitOf(g, id), d); };

test('swarm shots: swarmMates are the Vell in a swarm with a trooper, where they stand', () => {
  const g = swarmGame();
  assert.deepEqual(swarmMates(g, 0), [1, 2]);
  assert.deepEqual(swarmMates(g, 1), [0, 2, 3]);   // in both swarms of the diamond
  assert.deepEqual(swarmMates(g, 4), []);
  assert.deepEqual(swarmMates(swarmGame({}, { swarm: 0 }), 1), []);
});

test('swarm shots: tapping mates adds them; the shot\'s points split evenly between the shooters, rounding up', () => {
  const g = swarmGame();
  let drafts = new Map([[0, draft({ target: 4, fire: 5, dodge: 1 })]]);
  drafts = apply(drafts, toggleMate(g, drafts, 0, 1));
  // 5 points, two shooters: 3 each, and nobody dodges
  assert.deepEqual(shotOf(drafts, 1), { lead: 0, ids: [0, 1], target: 4, points: 3 });
  assert.deepEqual([drafts.get(0).dodge, drafts.get(0).fire, drafts.get(1).fire, drafts.get(1).swarmLead], [0, 3, 3, 0]);
  allLegal(g, drafts);
  drafts = apply(drafts, toggleMate(g, drafts, 0, 2));
  assert.deepEqual(shotOf(drafts, 0), { lead: 0, ids: [0, 1, 2], target: 4, points: 2 });   // 6 between 3
  allLegal(g, drafts);
  // The sim pools them: one shot of 2 x Aim 4 x 3.
  const played = swarmGame();
  const out = resolveTurn(played, ordersFor(played, 0, drafts)).shots.filter((x) => x.kind === 'fire' && x.to === 4);
  assert.deepEqual(out.map((x) => [x.from, x.attack]), [[0, 24]]);
  // Tapping one again takes it out: 6 between 2.
  drafts = apply(drafts, toggleMate(g, drafts, 0, 1));
  assert.deepEqual(shotOf(drafts, 0), { lead: 0, ids: [0, 2], target: 4, points: 3 });
  assert.equal(drafts.has(1), false, 'a mate with nothing else plotted has no draft left');
  // The last mate out: the lead fires those points alone.
  drafts = apply(drafts, toggleMate(g, drafts, 0, 2));
  assert.equal(shotOf(drafts, 0), null);
  assert.deepEqual([drafts.get(0).fire, inShot(drafts.get(0))], [6, false]);
  allLegal(g, drafts);
});

test('swarm shots: refused for a mate not in one swarm with the others, out of sight, or without points; none without a shot', () => {
  const g = swarmGame({ terrain: [] });
  let drafts = new Map([[1, draft({ target: 4, fire: 4 })]]);
  assert.equal(toggleMate(g, new Map(), 1, 0), 'target');
  drafts = apply(drafts, toggleMate(g, drafts, 1, 0));
  assert.equal(toggleMate(g, drafts, 1, 3), 'swarm');   // a and d don't touch
  assert.equal(swarmShot(g, drafts, [1, 4], 4, 2), 'swarm');
  // A mate already spending its points elsewhere can't join.
  const busy = new Map([...drafts, [2, draft({ overwatch: 6 })]]);
  assert.equal(toggleMate(g, busy, 1, 2), 'points');
  // Out of sight: the mate on the ground behind a forest.
  const hid = swarmGame({ terrain: [[TRI.c, FOREST]] });
  hid.troopers[2].air = false;
  let d2 = new Map([[0, draft({ target: 4, fire: 4 })]]);
  assert.equal(toggleMate(hid, d2, 0, 2), 'sight');
});

test('swarm shots: more or less for each shooter, within what the poorest can spare; the lead cancelling takes everyone\'s shot', () => {
  const g = swarmGame();
  let drafts = new Map([[0, draft({ target: 4, fire: 2 })], [1, draft({ overwatch: 3 })]]);
  drafts = apply(drafts, toggleMate(g, drafts, 0, 1));
  drafts = apply(drafts, toggleMate(g, drafts, 0, 2));
  assert.equal(shotOf(drafts, 0).points, 1);
  drafts = apply(drafts, adjustShot(g, drafts, 0, 5));
  assert.equal(shotOf(drafts, 0).points, 3);     // trooper 1 has 3 in overwatch
  drafts = apply(drafts, adjustShot(g, drafts, 0, -9));
  assert.equal(shotOf(drafts, 0).points, 1);     // at least 1
  assert.equal(shotCap(g, drafts, 0), 3);       // what the slider can reach
  assert.equal(shotCap(g, drafts, 3), 0);       // no shot
  allLegal(g, drafts);
  // dodge and fire can't be changed one trooper at a time
  assert.equal(stance(g, unitOf(g, 1), drafts.get(1), 'dodge'), drafts.get(1));
  assert.equal(setPoints(g, unitOf(g, 1), drafts.get(1), 'fire', 2), drafts.get(1));
  // a mate cancelling leaves the others' shot
  const left = apply(drafts, cancelShot(g, drafts, 2));
  assert.deepEqual(shotOf(left, 0).ids, [0, 1]);
  // the lead cancelling takes everyone's
  const gone = apply(drafts, cancelShot(g, drafts, 0));
  assert.equal(gone.has(0), false);
  assert.equal(gone.has(2), false);
  assert.deepEqual([gone.get(1).fire, gone.get(1).overwatch, inShot(gone.get(1))], [0, 3, false]);
});

test('swarm shots: aiming a shooter elsewhere takes it out of the swarm shot; at the same target it stays', () => {
  const g = swarmGame();
  let drafts = new Map([[0, draft({ target: 4, fire: 6 })]]);
  drafts = apply(drafts, toggleMate(g, drafts, 0, 1));
  drafts = apply(drafts, toggleMate(g, drafts, 0, 2));
  assert.deepEqual(fireAt(g, drafts, 1, 4, 6).size, 0);
  // the target is the only enemy; put a second one in sight
  const g2 = make([...g.troopers.map((t) => ({ side: t.side, cell: t.cell, faction: t.faction, air: t.air })), { side: 1, cell: C(8, 5), faction: 'orrin' }],
    {}, { swarm: 1, faction0: 'vell', faction1: 'orrin' });
  const moved = apply(drafts, fireAt(g2, drafts, 1, 5, 6));
  assert.deepEqual(shotOf(moved, 0).ids, [0, 2]);
  assert.deepEqual([moved.get(1).target, moved.get(1).fire, inShot(moved.get(1))], [5, 6, false]);
  allLegal(g2, moved);
});

test('swarm shots: helpers keep shooters\' orders legal (no dodge from Bomb at, a move, or a height change)', () => {
  const g = swarmGame();
  let drafts = new Map([[0, draft({ target: 4, fire: 2 })]]);
  drafts = apply(drafts, toggleMate(g, drafts, 0, 1));
  const u = unitOf(g, 0);
  const d = drafts.get(0);
  for (const nd of [bombAt(g, u, d, C(6, 5)), setHeight(g, u, d, false), setDestination(g, u, d, C(3, 12)), stance(g, u, d, 'overwatch')]) {
    assert.ok(nd);
    assert.equal(nd.dodge, 0);
    assert.equal(nd.swarmLead, 0);
    legal(g, u, nd);
  }
});
