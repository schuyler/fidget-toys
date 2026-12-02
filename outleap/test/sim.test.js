import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, preview, jump, found, grow, build, research, endTurn, act, stateHash, buildOptions, researchCost,
  lineOfSight, crossesDust, inSight, stackAt, band, level, seenBy, besieged, GALAXIES, DEFAULTS, DRAW,
  VOID, PERIPHERY, ARM, CORE, TERRAIN_NAMES, isCore, REACH, FOCUS, FORCE, INDUSTRY,
} from '../src/sim.js';
import { createGrid, rotate, axialToIndex, hexDist, ring, dirTo, within } from '../src/hex.js';
import { createAI } from '../src/ai.js';

/** The cell at axial (q, r) in a game's grid. */
const at = (game, q, r) => axialToIndex(game.grid, q, r);

/**
 * A plain galaxy for rule tests: every hex outside the core is a known
 * arm-core hex of potential 3, no dust, no beacons, no stacks, no
 * settlements except the ones given. Civ 0 to move.
 */
function board({ towns = [], stacks = [], params = {} } = {}) {
  const game = createGame({ seed: 7, ...params });
  const g = game.grid;
  for (let i = 0; i < g.N; i++) {
    const t = game.terrain[i];
    if (t !== CORE) { game.terrain[i] = ARM; game.potential[i] = 3; }
    game.beacon[i] = 0;
    game.dust[i] = 0;
    game.owner[i] = -1;
    game.value[i] = 0;
    for (const civ of game.civs) civ.known[i] = 1;
  }
  for (const [cell, owner, value = 1] of towns) { game.owner[cell] = owner; game.value[cell] = value; }
  game.relics = [];
  game.neutrals = [];
  // a stack's 4th entry, if truthy, gives it a relic to carry (found by its owner)
  game.stacks = stacks.map(([cell, owner, fleets, carry = false]) => ({
    owner, cell, fleets, ready: fleets, idle: fleets, relic: carry ? relic(game, cell, { carried: true, seen: 1 << owner }) : -1,
  }));
  game.epoch++;
  return game;
}

/**
 * Put a relic on the board and return its id: lying loose on a hex (the
 * default), carried (place it on a stack yourself), or held in the
 * settlement there. `seen` is the bitmask of civs that have found it.
 */
function relic(game, cell, { seen = 0, carried = false, held = false } = {}) {
  game.relics.push({ start: cell, cell: carried ? -1 : cell, held, seen });
  return game.relics.length - 1;
}
/** Relics held in a civ's settlements. */
const heldBy = (game, c) => game.relics.filter((r) => r.held && game.owner[r.cell] === c).length;
/** Loose relics lying in a hex. */
const looseAt = (game, cell) => game.relics.filter((r) => !r.held && r.cell === cell).length;
/** A stack of ours added by hand, optionally carrying a fresh relic. */
const addStack = (game, owner, cell, fleets, carry = false) => {
  const s = { owner, cell, fleets, ready: fleets, idle: fleets, relic: carry ? relic(game, cell, { carried: true, seen: 1 << owner }) : -1 };
  game.stacks.push(s);
  return s;
};
const SIZES = Object.keys(GALAXIES);

/** Run a game's d6 rolls from a fixed list, so a test can say what was rolled. */
function rig(game, rolls) {
  const real = game.rng;
  const queue = [...rolls];
  game.rng = { ...real, int: (n) => (n === 6 && queue.length ? queue.shift() - 1 : real.int(n)) };
  return queue;
}

test('rotating 180° is a symmetry of the grid', () => {
  const g = createGrid(12);
  assert.equal(g.N, 1 + 3 * 12 * 13);
  for (let i = 0; i < g.N; i++) {
    assert.equal(rotate(g, rotate(g, i)), i);
    for (let d = 0; d < 6; d++) {
      const j = g.nbr[i * 6 + d];
      const k = g.nbr[rotate(g, i) * 6 + (d + 3) % 6];
      assert.equal(k, j < 0 ? -1 : rotate(g, j));
    }
  }
});

test('every galaxy is the same for both civs, turned half a turn', () => {
  for (const galaxy of Object.keys(GALAXIES)) {
    for (const seed of [1, 2, 3]) {
      const game = createGame({ galaxy, seed });
      const g = game.grid;
      for (let i = 0; i < g.N; i++) {
        const j = rotate(g, i);
        assert.equal(game.terrain[i], game.terrain[j]);
        assert.equal(game.potential[i], game.potential[j]);
        assert.equal(game.beacon[i], game.beacon[j]);
        for (let d = 0; d < 6; d++) {
          const n = g.nbr[i * 6 + d];
          if (n < 0) continue;
          const dust = (game.dust[i] >> d) & 1;
          assert.equal((game.dust[j] >> dirTo(g, j, rotate(g, n))) & 1, dust, 'dust is mirrored');
          assert.equal((game.dust[n] >> ((d + 3) % 6)) & 1, dust, 'dust is on both sides of an edge');
        }
      }
      assert.equal(game.civs[1].home, rotate(g, game.civs[0].home));
      assert.ok(ring(g, game.civs[0].home) >= g.R - 3, `${galaxy}: home near the rim`);
      assert.equal(game.owner[game.civs[0].home], 0);
      assert.equal(stackAt(game, 0, game.civs[0].home)?.fleets, DEFAULTS.startFleets);
      assert.equal(game.civs[1].rp, game.civs[0].rp + DEFAULTS.secondRp);
    }
  }
});

test('a hex shows its potential only to a civ that has been there', () => {
  const game = createGame({ seed: 5 });
  const home = game.civs[0].home;
  const far = rotate(game.grid, home);
  assert.equal(game.civs[0].known[home], 1);
  assert.equal(game.civs[0].known[far], 0);
  assert.equal(game.civs[1].known[far], 1);
});

test('a one-hex jump never scatters; longer ones need 2 + distance / 3', () => {
  const a = at(createGame(), 0, 6);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 4]] });
  const one = preview(game, a, at(game, 1, 6));
  assert.equal(one.hits, 6);
  assert.equal(one.outcomes.length, 0);
  const two = preview(game, a, at(game, 2, 6));
  assert.equal(two.need, 2);
  assert.equal(two.hits, 5);           // a 1 misses
  const far = preview(game, a, at(game, 6, 6)); // over range, from a settlement
  assert.equal(far.over, true);
  assert.equal(far.need, 4);
  assert.equal(far.bonus, -2);
  assert.equal(far.hits, 1);           // only a 6
});

test('long jumps only from your own settlement', () => {
  const a = at(createGame(), 0, 6);
  const game = board({ stacks: [[a, 0, 4]] });
  assert.match(preview(game, a, at(game, 5, 6)).error, /Too far/);
  game.owner[a] = 0; game.epoch++;
  assert.ok(!('error' in preview(game, a, at(game, 5, 6))));
});

test('Focus, beacons and aiming at your own settlement all help', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 2, 6);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 4]] });
  assert.equal(preview(game, a, b).bonus, 0);
  game.beacon[b] = 1;
  assert.equal(preview(game, a, b).bonus, 1);
  game.owner[b] = 0; game.epoch++;
  assert.equal(preview(game, a, b).bonus, 2);
  game.civs[0].techs.push(6); // Telesthetic Calibration, a Focus tech
  assert.equal(preview(game, a, b).bonus, 3);
});

test('scatter: the preview lists every outcome, and the real jump lands on one of them', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 0, 8);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 4]] });
  const pv = preview(game, a, b);
  assert.equal(pv.hits, 5);
  assert.equal(pv.outcomes.length, 6);   // a 1, scattering 1 hex in any of six directions
  assert.ok(pv.outcomes.every((o) => o.scatter === 1 && o.losses === 0));
  rig(game, [1]);
  const ev = jump(game, a, b);
  const j = ev.find((e) => e.type === 'jump');
  assert.equal(j.scatter, 1);
  assert.ok(pv.outcomes.some((o) => o.cell === j.landed));
  assert.equal(hexDist(game.grid, j.landed, b), 1);
});

test('scattering into the core, off the map or out of sight loses the stack', () => {
  // into the core: a jump aimed into it that misses is always lost
  const g = createGame().grid;
  const a = at({ grid: g }, 0, 4), core = g.centre;
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 3]] });
  const pv = preview(game, a, game.grid.nbr[game.grid.centre * 6]);
  assert.ok(pv.outcomes.length > 0 && pv.outcomes.every((o) => o.lost));
  void core;
  // out of sight: far from any settlement
  const b = at(game, -8, 8);
  const lone = board({ towns: [[a, 0, 3]], stacks: [[b, 0, 3]] });
  const pv2 = preview(lone, b, at(lone, -8, 10));
  assert.ok(pv2.loseChance > 0);
  assert.ok(pv2.outcomes.every((o) => o.lost));
});

test('a jump aimed at your own settlement is never lost, though it can scatter', () => {
  const a = at(createGame(), 0, 6), rim = at(createGame(), 0, 12);
  const game = board({ towns: [[a, 0, 3], [rim, 0, 1]], stacks: [[a, 0, 9]] });
  const pv = preview(game, a, rim);
  assert.ok(pv.outcomes.length > 0);
  assert.equal(pv.loseChance, 0);
  assert.ok(pv.outcomes.every((o) => o.cell >= 0));
});

test('dust blocks jumps across it, except a one-hex hop or settlement to settlement', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 2, 6);
  const game = board({ stacks: [[a, 0, 4]] });
  const mid = at(game, 1, 6);
  const d = dirTo(game.grid, a, mid);
  game.dust[a] |= 1 << d; game.dust[mid] |= 1 << ((d + 3) % 6);
  assert.equal(crossesDust(game, a, b), true);
  assert.match(preview(game, a, b).error, /Dust/);
  assert.ok(!('error' in preview(game, a, mid)), 'one-hex hop');
  game.owner[a] = 0; game.owner[b] = 0; game.epoch++;
  assert.ok(!('error' in preview(game, a, b)), 'settlement to settlement');
  assert.equal(lineOfSight(game, a, b), false);
});

test('the core blocks sight through it, not into it', () => {
  const game = board();
  const west = at(game, -4, 0), east = at(game, 4, 0);
  assert.equal(lineOfSight(game, west, east), false);
  assert.equal(lineOfSight(game, west, at(game, -2, 0)), true);
});

test('sight: a stack is safe only within sight range of a settlement', () => {
  const a = at(createGame(), 0, 6);
  const game = board({ towns: [[a, 0, 3]] });
  assert.equal(inSight(game, 0, at(game, 0, 6 + DEFAULTS.sight)), true);
  assert.equal(inSight(game, 0, at(game, -6, 6 + DEFAULTS.sight)), false);
  game.civs[0].techs.push(0); // a Reach tech: +1 sight
  assert.equal(inSight(game, 0, at(game, 0, 6 + DEFAULTS.sight + 1)), true);
});

test('chaining: landing on target at your own settlement within safe range lets fleets jump again', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 2, 6), c = at(createGame(), 4, 6);
  const game = board({ towns: [[a, 0, 3], [b, 0, 1]], stacks: [[a, 0, 3]] });
  rig(game, [6]);
  jump(game, a, b);
  assert.equal(stackAt(game, 0, b).ready, 3);
  rig(game, [6]);
  jump(game, b, c);
  assert.equal(stackAt(game, 0, c).ready, 0, 'not a settlement: the move ends');
});

test('relic carriers never chain', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 2, 6);
  const game = board({ towns: [[b, 0, 1]], stacks: [[a, 0, 2, 1]] });
  game.owner[a] = 0; game.epoch++;
  assert.equal(preview(game, a, b).chain, false);
});

test('combat is fought to the finish, and the defender gets +1 at home', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[b, 1, 2]], stacks: [[a, 0, 5], [b, 1, 2]] });
  const ev = jump(game, a, b);
  const fight = ev.find((e) => e.type === 'combat');
  assert.ok(fight);
  assert.ok(fight.after[0] === 0 || fight.after[1] === 0);
  assert.equal(game.stacks.filter((s) => s.cell === b).length, 1);
});

test('hits: strength × d6 / 10, at least 1', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ stacks: [[a, 0, 10], [b, 1, 10]] });
  rig(game, [6, 1, 6, 1]); // attacker rolls 6s, defender 1s: 6 hits then 5; 1 hit each round
  const ev = jump(game, a, b);
  const fight = ev.find((e) => e.type === 'combat');
  assert.deepEqual(fight.before, [10, 10]);
  assert.deepEqual(fight.after, [8, 0]);
  assert.equal(fight.rounds, 2);
});

test('taking a settlement: d6 + fleets + Force >= value + 4; it loses 1 value', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[b, 1, 3], [at(createGame(), 0, -8), 1, 3]], stacks: [[a, 0, 2]] });
  rig(game, [4]); // 4 + 2 = 6 < 7
  const ev = jump(game, a, b);
  assert.equal(ev.find((e) => e.type === 'flip').ok, false);
  assert.equal(game.owner[b], 1);
  endTurn(game);
  assert.match(buildOptions(game, b).build, /Besieged/, 'a besieged settlement builds nothing');
  rig(game, [5, 1]); // the siege goes on at the start of the next turn: 5 + 2 = 7; a 1 copies no tech
  const e2 = endTurn(game);
  const flip = e2.find((e) => e.type === 'flip');
  assert.ok(flip && flip.ok);
  assert.equal(flip.tech, -1);
  assert.equal(game.owner[b], 0);
  assert.equal(game.value[b], 2);
});

test('taking a settlement can copy one of the loser\'s techs', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[b, 1, 0], [at(createGame(), 0, -8), 1, 3]], stacks: [[a, 0, 2]] });
  game.civs[1].techs.push(20);
  rig(game, [6, 6]);
  const flip = jump(game, a, b).find((e) => e.type === 'flip');
  assert.equal(flip.tech, 20);
  assert.ok(game.civs[0].techs.includes(20));
});

test('losing your last settlement knocks you out', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[a, 0, 3], [b, 1, 0]], stacks: [[a, 0, 4], [at(createGame(), 0, -8), 1, 2]] });
  rig(game, [6, 6]);
  const ev = jump(game, a, b);
  assert.ok(ev.some((e) => e.type === 'eliminated' && e.civ === 1));
  assert.equal(game.winner, 0);
  assert.equal(game.winBy, 'elimination');
  assert.equal(game.stacks.some((s) => s.owner === 1), false);
});

test('fleets can found a settlement the turn they arrive, in a hex they have seen', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 4]] });
  game.civs[0].known[b] = 0;
  jump(game, a, b, 2);
  assert.equal(game.civs[0].known[b], 1, 'landing reveals the hex');
  const ev = found(game, b);
  assert.ok(Array.isArray(ev), JSON.stringify(ev));
  assert.equal(game.owner[b], 0);
  assert.equal(game.value[b], 1);
  assert.equal(stackAt(game, 0, b), null, 'both fleets spent');
  assert.match(found(game, game.grid.centre).error, /settlement here|core|Needs/);
});

test('grow, build and their limits', () => {
  const a = at(createGame(), 0, 6);
  const game = board({ towns: [[a, 0, 1]], stacks: [[a, 0, 3]] });
  game.potential[a] = 2;
  game.civs[0].rp = 10;
  assert.ok(Array.isArray(grow(game, a)));
  assert.equal(game.value[a], 2);
  assert.match(build(game, a).error, /Grew this turn/);
  endTurn(game); endTurn(game);
  assert.match(grow(game, a).error, /potential/);
  const rp = game.civs[0].rp;
  assert.ok(Array.isArray(build(game, a)));
  assert.equal(game.civs[0].rp, rp - DEFAULTS.fleetCost);
  assert.match(build(game, a).error, /as many as it can/);
  assert.equal(stackAt(game, 0, a).ready, stackAt(game, 0, a).fleets - 1, 'a new fleet waits a turn');
  game.civs[0].techs.push(12); // an Industry tech
  assert.ok(Array.isArray(build(game, a)));
});

test('research: two techs on offer, cost 2 + techs / 3, less 1 if the rival knows it', () => {
  const a = at(createGame(), 0, 6);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 9]] });
  const offer = [...game.civs[0].offer];
  assert.equal(offer.length, 2);
  assert.notEqual(offer[0], offer[1]);
  assert.equal(researchCost(game, 0, offer[0]), 2);
  game.civs[1].techs.push(offer[0]);
  assert.equal(researchCost(game, 0, offer[0]), 1);
  const ev = research(game, a, 0);
  assert.equal(ev[0].tech, offer[0]);
  assert.deepEqual(game.civs[0].techs, [offer[0]]);
  assert.equal(stackAt(game, 0, a).fleets, 8);
  assert.equal(game.civs[0].offer.length, 2);
  assert.ok(!game.civs[0].offer.includes(offer[0]));
  game.civs[0].techs.push(1, 2);
  assert.equal(researchCost(game, 0, game.civs[0].offer[0]), 3);
});

test('a tech is +1 to its type, and a held relic adds nothing to any type', () => {
  const town = at(board(), 0, 9);
  const game = board({ towns: [[town, 0, 3]] });
  game.civs[0].techs.push(0, 1, 18);
  assert.equal(level(game, 0, REACH), 2);
  assert.equal(level(game, 0, FORCE), 1);
  relic(game, town, { held: true, seen: 1 });
  assert.deepEqual([REACH, FOCUS, INDUSTRY, FORCE].map((t) => level(game, 0, t)), [2, 0, 0, 1]);
});

test('a delivered relic stays in that settlement for good, and leaves tech levels alone', () => {
  const home = at(board(), 0, 9), a = at(board(), 0, 8);
  const game = board({ towns: [[home, 0, 3], [at(board(), 0, -9), 1, 3]], stacks: [[a, 0, 2, true]] });
  game.civs[0].techs.push(0, 6);
  const levels = () => [REACH, FOCUS, INDUSTRY, FORCE].map((t) => level(game, 0, t));
  const before = levels();
  const ev = jump(game, a, home);
  assert.ok(Array.isArray(ev) && ev.some((e) => e.type === 'deliver'), 'delivered');
  const r = game.relics[0];
  assert.equal(r.held, true);
  assert.equal(r.cell, home, 'held in the settlement it was delivered to');
  assert.equal(stackAt(game, 0, home).relic, -1, 'the stack no longer carries it');
  assert.equal(heldBy(game, 0), 1);
  assert.deepEqual(levels(), before);
  // never picked up again: the stack sitting on it doesn't take it back
  endTurn(game);
  const next = endTurn(game);
  assert.ok(!next.some((e) => e.type === 'pickup'));
  assert.equal(stackAt(game, 0, home).relic, -1);
  assert.equal(r.held, true);
  assert.equal(r.cell, home);
});

test('relics: a stack that holds a relic\'s hex through the rival\'s turn picks it up', () => {
  const x = at(board(), 0, 5);
  const game = board({ stacks: [[x, 0, 3]] });
  const id = relic(game, x, { seen: 1 });
  endTurn(game);
  const ev = endTurn(game);
  assert.ok(ev.some((e) => e.type === 'pickup' && e.civ === 0 && e.cell === x));
  assert.equal(stackAt(game, 0, x).relic, id);
  assert.equal(game.relics[id].cell, -1, 'carried');
  assert.equal(looseAt(game, x), 0);
});

test('no respawns: the seven relics placed at the start are all there will ever be', () => {
  const game = createGame({ seed: 3 });
  const id = game.relics.findIndex((r) => !isCore(game, r.start));
  const r = game.relics[id];
  addStack(game, 0, r.start, 3);
  const before = game.relics.map((x) => [x.start, x.cell]);
  const all = [];
  for (let k = 0; k < 20; k++) all.push(...endTurn(game));
  assert.ok(all.some((e) => e.type === 'pickup' && e.cell === r.start), 'picked up');
  assert.ok(!all.some((e) => e.type === 'respawn'));
  assert.equal(game.relics.length, 7);
  game.relics.forEach((x, k) => {
    assert.equal(x.start, before[k][0]);
    if (k !== id) assert.equal(x.cell, before[k][1], 'nothing else moves or appears');
  });
  assert.equal(r.cell, -1, 'still carried');
});

test('a relic lost in space goes back to the hex it was placed on, still found by whoever had found it', () => {
  const from = at(board(), 0, 6), to = at(board(), 0, 8), start = at(board(), 4, -6);
  const game = board({ stacks: [[from, 0, 1]] });
  const id = relic(game, start, { carried: true, seen: 3 });
  stackAt(game, 0, from).relic = id;
  rig(game, [1, 1]); // a 2-hex jump that misses by 1, with no settlement in sight: lost
  const ev = jump(game, from, to);
  assert.ok(ev.find((e) => e.type === 'jump').lost);
  assert.equal(ev.find((e) => e.type === 'return')?.cell, start);
  assert.equal(game.relics[id].cell, start, 'loose on its start hex');
  assert.equal(game.relics[id].held, false);
  assert.equal(game.relics[id].seen, 3, 'found by the same civs as before');
  assert.equal(game.stacks.length, 0);
});

test('the winner of a fight takes a destroyed carrier\'s relic, attacking or defending', () => {
  const a = at(board(), 0, 6), b = at(board(), 1, 6);
  const g1 = board({ stacks: [[a, 0, 9], [b, 1, 1, true]] });
  rig(g1, [6, 1]); // 5 hits to 1: the carrier dies
  const e1 = jump(g1, a, b);
  assert.equal(stackAt(g1, 1, b), null);
  assert.equal(stackAt(g1, 0, b).relic, 0, 'taken at once');
  assert.ok(g1.relics[0].seen & 1, 'and found by the taker');
  assert.equal(looseAt(g1, b), 0);
  assert.ok(e1.some((e) => e.type === 'capture' && e.civ === 0 && e.cell === b));

  const g2 = board({ stacks: [[a, 0, 1, true], [b, 1, 9]] });
  rig(g2, [1, 6]); // 1 hit to 5: the attacking carrier dies
  const e2 = jump(g2, a, b);
  assert.equal(stackAt(g2, 0, b), null);
  assert.equal(stackAt(g2, 1, b).relic, 0, 'the defender takes it');
  assert.ok(g2.relics[0].seen & 2);
  assert.ok(e2.some((e) => e.type === 'capture' && e.civ === 1 && e.cell === b));
});

test('a winner already carrying a relic leaves the other lying in the hex, found by the winner', () => {
  const a = at(board(), 0, 6), b = at(board(), 1, 6);
  const game = board({ stacks: [[a, 0, 9, true], [b, 1, 1, true]] }); // relic 0 is ours, relic 1 theirs
  rig(game, [6, 1]);
  const ev = jump(game, a, b);
  assert.equal(stackAt(game, 0, b).relic, 0, 'keeps its own');
  assert.equal(game.relics[1].cell, b, 'the other lies in the hex');
  assert.equal(game.relics[1].held, false);
  assert.ok(game.relics[1].seen & 1, 'found by the winner standing on it');
  assert.ok(ev.some((e) => e.type === 'drop' && e.cell === b));
});

test('a defender already carrying a relic leaves the attacker\'s lying in the hex, found by the defender', () => {
  const a = at(board(), 0, 6), b = at(board(), 1, 6);
  const game = board({ stacks: [[a, 0, 1, true], [b, 1, 9, true]] }); // relic 0 the attacker's, relic 1 the defender's
  rig(game, [1, 6]);
  const ev = jump(game, a, b);
  assert.equal(stackAt(game, 0, b), null);
  assert.equal(stackAt(game, 1, b).relic, 1, 'keeps its own');
  assert.equal(game.relics[0].cell, b, 'the attacker\'s lies in the hex');
  assert.equal(game.relics[0].held, false);
  assert.ok(game.relics[0].seen & 2, 'found by the defender standing on it');
  assert.ok(ev.some((e) => e.type === 'drop' && e.cell === b));
});

test('two carriers that destroy each other leave both relics lying in the hex, found by nobody new', () => {
  const a = at(board(), 0, 6), b = at(board(), 1, 6);
  const game = board({ stacks: [[a, 0, 1, true], [b, 1, 1, true]] }); // relic 0 the attacker's, relic 1 the defender's
  rig(game, [1, 1]); // each hits for at least 1: both lone fleets die in the first round
  const ev = jump(game, a, b);
  assert.equal(game.stacks.length, 0);
  assert.deepEqual(game.relics.map((r) => [r.cell, r.held, r.seen]), [[b, false, 1], [b, false, 2]]);
  assert.equal(looseAt(game, b), 2);
  assert.equal(ev.filter((e) => e.type === 'drop').length, 2);
  assert.ok(!ev.some((e) => e.type === 'capture'));
});

test('a neutral garrison that destroys a carrier leaves its relic lying on the neutral\'s hex', () => {
  const a = at(board(), 0, 6), n = at(board(), 1, 6);
  const game = board({ stacks: [[a, 0, 1, true]] });
  game.neutrals = [{ cell: n, value: 3, fleets: 6, rp: 0, seen: 1 }];
  rig(game, [1, 6]); // 1 hit to 4: the carrier dies
  const ev = jump(game, a, n);
  assert.equal(stackAt(game, 0, n), null);
  assert.deepEqual(game.relics[0], { start: a, cell: n, held: false, seen: 1 }, 'lying there, no new finder');
  assert.ok(ev.some((e) => e.type === 'drop' && e.cell === n));
});

test('a civ knocked out with a carrier on the board drops its relic where the carrier stood', () => {
  const a = at(board(), 0, 6), b = at(board(), 1, 6), far = at(board(), 0, -8);
  const game = board({ towns: [[a, 0, 3], [b, 1, 0]], stacks: [[a, 0, 4], [far, 1, 2, true]] });
  rig(game, [6, 6]);
  const ev = jump(game, a, b);
  assert.ok(ev.some((e) => e.type === 'eliminated' && e.civ === 1));
  assert.equal(game.stacks.some((s) => s.owner === 1), false);
  assert.deepEqual(game.relics[0], { start: far, cell: far, held: false, seen: 2 });
  assert.ok(ev.some((e) => e.type === 'drop' && e.cell === far));
});

test('a defender that destroys a carrier in its own settlement carries the relic until its turn starts, after the win check', () => {
  const a = at(board(), 0, 6), b = at(board(), 1, 6), ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 3], [b, 1, 1], [theirs, 1, 3]], stacks: [[a, 0, 1, true], [b, 1, 9]] });
  for (let k = 0; k < 3; k++) relic(game, theirs, { held: true, seen: 2 });
  rig(game, [1, 6]); // 1 hit to 6: the attacking carrier dies
  jump(game, a, b);
  assert.equal(stackAt(game, 1, b).relic, 0, 'carried by the defender, not yet held');
  assert.equal(heldBy(game, 1), 3);
  const start = endTurn(game);
  assert.ok(start.some((e) => e.type === 'deliver' && e.civ === 1 && e.cell === b), 'delivered as civ 1\'s turn starts');
  assert.equal(game.relics[0].held, true);
  assert.equal(game.winner, -1, 'the fourth came after the check: not yet');
  endTurn(game);
  endTurn(game);
  assert.equal(game.winner, 1, 'held through civ 0\'s turn: a win');
});

test('taking a settlement takes the relics held there', () => {
  const a = at(board(), 0, 6), b = at(board(), 1, 6), ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 1], [b, 1, 1], [theirs, 1, 1]], stacks: [[a, 0, 9]] });
  for (let k = 0; k < 2; k++) relic(game, ours, { held: true, seen: 1 });
  for (let k = 0; k < 2; k++) relic(game, b, { held: true, seen: 2 });
  rig(game, [6, 1]); // taken; no tech copied
  jump(game, a, b);
  assert.equal(game.owner[b], 0);
  assert.deepEqual(game.relics.slice(2).map((r) => [r.cell, r.held]), [[b, true], [b, true]], 'they stay where they were');
  assert.equal(heldBy(game, 0), 4);
  assert.equal(heldBy(game, 1), 0);
  endTurn(game);
  assert.equal(game.winner, -1, 'held through the rival\'s turn first');
  endTurn(game);
  assert.equal(game.winner, 0);
  assert.equal(game.winBy, 'relics');
});

test('four relics held at the start of your turn win, even in a besieged settlement', () => {
  const ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 3], [theirs, 1, 3]], stacks: [[ours, 1, 1]] }); // a rival fleet besieges it
  for (let k = 0; k < 4; k++) relic(game, ours, { held: true, seen: 1 });
  rig(game, [1]); // its siege roll at the start of civ 1's turn fails
  endTurn(game);
  assert.equal(game.winner, -1, 'checked at the start of your own turn only');
  const ev = endTurn(game);
  assert.equal(game.winner, 0);
  assert.equal(game.winBy, 'relics');
  assert.ok(ev.some((e) => e.type === 'win' && e.civ === 0 && e.by === 'relics'));
});

test('a fourth relic delivered during your turn wins only at the start of your next', () => {
  const ours = at(board(), 0, 9), a = at(board(), 0, 8), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 3], [theirs, 1, 3]], stacks: [[a, 0, 2, true]] });
  for (let k = 0; k < 3; k++) relic(game, ours, { held: true, seen: 1 });
  const ev = jump(game, a, ours);
  assert.ok(ev.some((e) => e.type === 'deliver'));
  assert.equal(game.winner, -1, 'not yet: the rival gets a turn');
  endTurn(game);
  assert.equal(game.winner, -1);
  endTurn(game);
  assert.equal(game.winner, 0);
});

test('the rival can take the fourth relic back before it counts', () => {
  const ours = at(board(), 0, 9), outpost = at(board(), 1, 6), them = at(board(), 0, 6), theirs = at(board(), 0, -9);
  const play = (takeIt) => {
    const game = board({ towns: [[ours, 0, 3], [outpost, 0, 1], [theirs, 1, 3]], stacks: [[them, 1, 9]] });
    for (let k = 0; k < 3; k++) relic(game, ours, { held: true, seen: 1 });
    relic(game, outpost, { held: true, seen: 1 }); // the fourth, delivered this turn
    endTurn(game); // civ 1 to move
    if (takeIt) {
      rig(game, [6, 1]);
      jump(game, them, outpost); // undefended: taken, relic and all
      assert.equal(game.owner[outpost], 1);
    }
    endTurn(game);
    return game.winner;
  };
  assert.equal(play(false), 0, 'left alone, four held at the start of civ 0\'s turn win');
  assert.equal(play(true), -1, 'taken back: three left');
});

test('a carrier waiting at a new settlement delivers after the start-of-turn check, so it counts a turn later', () => {
  const ours = at(board(), 0, 9), a = at(board(), 0, 6), b = at(board(), 1, 6), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 3], [theirs, 1, 3]], stacks: [[a, 0, 3, true]] });
  for (let k = 0; k < 3; k++) relic(game, ours, { held: true, seen: 1 });
  jump(game, a, b);
  assert.ok(Array.isArray(found(game, b)));
  endTurn(game);
  const start = endTurn(game);
  assert.ok(start.some((e) => e.type === 'deliver'), 'delivered at the start of the turn');
  assert.equal(game.winner, -1, 'after the check: not yet');
  endTurn(game);
  endTurn(game);
  assert.equal(game.winner, 0);
});

test('at the turn limit, relics held count first, then settlement value', () => {
  const ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 1], [theirs, 1, 5]], params: { turnLimit: 1 } });
  relic(game, ours, { held: true, seen: 1 });
  endTurn(game);
  endTurn(game);
  assert.equal(game.winner, 0);
  assert.equal(game.winBy, 'score');
});

test('seven relics, placed so that their distances from the two homes balance out', () => {
  for (const galaxy of SIZES) {
    for (let seed = 1; seed <= 25; seed++) {
      const game = createGame({ galaxy, seed });
      const g = game.grid, homes = game.civs.map((c) => c.home), label = `${galaxy} seed ${seed}`;
      assert.equal(game.relics.length, 7, label);
      const cells = game.relics.map((r) => r.start);
      for (const r of game.relics) assert.deepEqual(r, { start: r.start, cell: r.start, held: false, seen: 0 }, `${label}: loose and hidden`);
      for (const i of cells) {
        for (const h of homes) assert.ok(hexDist(g, i, h) >= 4, `${label}: at least 4 from a home`);
        for (const n of game.neutrals) assert.ok(hexDist(g, i, n.cell) > DEFAULTS.neutralRange, `${label}: outside a territory`);
        const settleable = (j) => (game.terrain[j] === ARM || game.terrain[j] === PERIPHERY)
          && game.neutrals.every((n) => hexDist(g, j, n.cell) > DEFAULTS.neutralRange);
        assert.ok(game.terrain[i] === CORE || within(g, i, 2).some(settleable),
          `${label}: in the core or within 2 of an arm or periphery hex outside any territory`);
      }
      for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) assert.ok(hexDist(g, cells[i], cells[j]) >= 3, `${label}: at least 3 apart`);
      const d0 = cells.map((i) => hexDist(g, i, homes[0])), d1 = cells.map((i) => hexDist(g, i, homes[1]));
      const sum = (a) => a.reduce((x, y) => x + y, 0), median = (a) => [...a].sort((x, y) => x - y)[3];
      assert.equal(sum(d0), sum(d1), `${label}: equal mean distance`);
      assert.equal(median(d0), median(d1), `${label}: equal median distance`);
      const adv = d0.map((x, k) => x - d1[k]);
      assert.ok(adv.filter((x) => x <= -3).length < 4 && adv.filter((x) => x >= 3).length < 4, `${label}: the tail check`);
    }
  }
  assert.deepEqual(createGame({ seed: 11 }).relics, createGame({ seed: 11 }).relics, 'the same seed places the same relics');
});

test('a relic is found by the civ whose stack lands within reveal distance: 1 hex on small galaxies, 2 on medium and large', () => {
  for (const [galaxy, reach] of [['small', 1], ['medium', 2], ['large', 2]]) {
    for (const d of [reach, reach + 1]) {
      for (const civ of [0, 1]) {
        const game = board({ params: { galaxy } });
        const cell = at(game, 0, 6);
        const id = relic(game, cell);
        const land = at(game, d, 6), src = at(game, d, 7); // src is d + 1 away
        if (civ === 1) { game.current = 1; game.turn = 1; }
        addStack(game, civ, src, 2);
        const ev = jump(game, src, land);
        const label = `${galaxy}, civ ${civ}, ${d} away`;
        const finds = d <= reach;
        assert.equal(game.relics[id].seen, finds ? 1 << civ : 0, `${label}: ${finds ? 'found, by that civ only' : 'not found'}`);
        assert.equal(ev.some((e) => e.type === 'find' && e.civ === civ && e.cell === cell), finds, `${label}: find event`);
      }
    }
  }
});

test('a stack destroyed on landing still finds a relic; one lost in space does not', () => {
  const game = board();
  const id = relic(game, at(game, 0, 6));
  const land = at(game, 1, 6), src = at(game, 1, 7);
  addStack(game, 0, src, 1);
  addStack(game, 1, land, 9);
  rig(game, [1, 6]);
  jump(game, src, land);
  assert.equal(stackAt(game, 0, land), null, 'destroyed');
  assert.equal(game.relics[id].seen, 1);

  const g2 = board();
  const id2 = relic(g2, at(g2, 0, 6));
  const from = at(g2, 0, 9), to = at(g2, 0, 7); // landing on target would find it
  addStack(g2, 0, from, 1);
  rig(g2, [1, 1]);
  const ev = jump(g2, from, to);
  assert.ok(ev.find((e) => e.type === 'jump').lost);
  assert.equal(g2.relics[id2].seen, 0);
});

test('the state hash covers relics, carriers and who has found what', () => {
  const game = board({ stacks: [[at(board(), 0, 5), 0, 2, true]] });
  const id = relic(game, at(game, 0, 7));
  game.neutrals.push({ cell: at(game, 5, 0), value: 3, fleets: 4, rp: 0, seen: 0 });
  const base = stateHash(game);
  const changes = (label, set, undo) => { set(); assert.notEqual(stateHash(game), base, label); undo(); };
  changes('a relic found', () => { game.relics[id].seen = 2; }, () => { game.relics[id].seen = 0; });
  changes('a neutral found', () => { game.neutrals[0].seen = 1; }, () => { game.neutrals[0].seen = 0; });
  changes('a relic held', () => { game.relics[id].held = true; }, () => { game.relics[id].held = false; });
  changes('a relic moved', () => { game.relics[id].cell = at(game, 0, 8); }, () => { game.relics[id].cell = at(game, 0, 7); });
  changes('a carrier\'s relic', () => { game.stacks[0].relic = id; }, () => { game.stacks[0].relic = 0; });
  assert.equal(stateHash(game), base);
});

test('upkeep: fleets beyond the third in a hex cost 1 RP each, and starve if unpaid', () => {
  const a = at(createGame(), 0, 6);
  const game = board({ towns: [[a, 0, 2], [at(createGame(), 0, -8), 1, 1]], stacks: [[a, 0, 7]] });
  game.civs[0].rp = 0;
  endTurn(game);
  const ev = endTurn(game);
  const inc = ev.find((e) => e.type === 'income');
  assert.equal(inc.rp, 2);
  assert.equal(inc.upkeep, 4);
  assert.equal(inc.starved, 2);
  assert.equal(stackAt(game, 0, a).fleets, 5);
  assert.equal(game.civs[0].rp, 0);
});

test('rival stack sizes show as bands', () => {
  assert.deepEqual([1, 2, 3, 4, 6, 7, 20].map(band), ['1', '2–3', '2–3', '4–6', '4–6', '7+', '7+']);
});

test('the turn limit ends the game on score', () => {
  const game = createGame({ turnLimit: 2 });
  for (let k = 0; k < 4; k++) endTurn(game);
  assert.ok(game.winner === 0 || game.winner === 1 || game.winner === DRAW);
  assert.equal(game.winBy, 'score');
});

test('CPU games are deterministic, finish, and never send a refused action', () => {
  for (const galaxy of Object.keys(GALAXIES)) {
    const run = () => {
      const game = createGame({ galaxy, seed: 42 });
      const ais = [createAI(0, 1), createAI(1, 2, { level: 'easy' })];
      let guard = 0;
      while (game.winner < 0 && guard++ < 20000) {
        const ev = act(game, ais[game.current].next(game));
        assert.ok(Array.isArray(ev), `refused: ${ev.error}`);
      }
      return game;
    };
    const a = run(), b = run();
    assert.ok(a.winner >= 0, `${galaxy}: finished`);
    assert.equal(stateHash(a), stateHash(b));
  }
});

test('the CPU only uses what it may know: it never reads rival stack sizes exactly', async () => {
  // Two games that differ only in the exact size of a rival stack within the
  // same band must get the same CPU decisions.
  const decide = (fleets) => {
    const game = createGame({ seed: 9 });
    const s1 = stackAt(game, 1, game.civs[1].home);
    s1.fleets = s1.ready = s1.idle = fleets;
    const ai = createAI(0, 5);
    const out = [];
    for (let k = 0; k < 6; k++) { const a = ai.next(game); out.push(a); if (a.kind === 'end') break; act(game, a); }
    return JSON.stringify(out);
  };
  assert.equal(decide(4), decide(6));
});

void VOID;

// ---------------------------------------------------------------- playtest batch 1

test('terrain names: void, periphery, arm, core', () => {
  assert.deepEqual(TERRAIN_NAMES, ['Void', 'Periphery', 'Arm', 'Core']);
  assert.deepEqual([VOID, PERIPHERY, ARM, CORE], [0, 1, 2, 3]);
  const game = createGame();
  assert.equal(isCore(game, game.grid.centre), true);
  assert.equal(isCore(game, at(game, 0, DEFAULTS.core)), true);
  assert.equal(isCore(game, at(game, 0, DEFAULTS.core + 1)), false);
});

test('voids are worth nothing and can\'t be settled, but stacks can stand in them', () => {
  for (const seed of [1, 2, 3, 4]) {
    const game = createGame({ seed });
    for (let i = 0; i < game.grid.N; i++) if (game.terrain[i] === VOID) assert.equal(game.potential[i], 0);
  }
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 4]] });
  game.terrain[b] = VOID; game.potential[b] = 0;
  const ev = jump(game, a, b, 2);
  assert.ok(Array.isArray(ev));
  assert.equal(stackAt(game, 0, b).fleets, 2);
  assert.match(found(game, b).error, /void/);
});

test('a settlement founded this turn can\'t build, anchor chain or long jumps, or take a relic', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 2, 6), far = at(createGame(), 0, 12);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 4], [b, 0, 4]] });
  game.civs[0].rp = 10;
  assert.ok(Array.isArray(found(game, b)));
  assert.match(buildOptions(game, b).build, /Founded this turn/);
  assert.match(build(game, b).error, /Founded this turn/);
  assert.equal(preview(game, a, b).chain, false, 'no chaining through it yet');
  assert.match(preview(game, b, far).error, /Too far/, 'no over-range launch from it yet');
  endTurn(game); endTurn(game);
  assert.equal(buildOptions(game, b).build, null);
  assert.equal(preview(game, a, b).chain, true);
  assert.ok(!('error' in preview(game, b, far)));
});

test('a relic lying loose in your own settlement is delivered at the start of your turn (#23)', () => {
  const ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 2], [theirs, 1, 2]] });
  const id = relic(game, ours); // dropped there, nobody has found it
  const theirStart = endTurn(game);
  assert.equal(theirStart.some((e) => e.type === 'deliver'), false, 'not civ 1\'s settlement: civ 1\'s turn delivers nothing');
  assert.equal(looseAt(game, ours), 1, 'it stays loose through their turn');
  const start = endTurn(game);
  const d = start.find((e) => e.type === 'deliver');
  assert.ok(d && d.civ === 0 && d.cell === ours && d.total === 1, 'delivered as civ 0\'s turn starts');
  assert.equal(looseAt(game, ours), 0);
  assert.equal(heldBy(game, 0), 1, 'it counts for the settlement\'s owner');
  assert.equal(game.relics[id].held, true);
  assert.ok(seenBy(game.relics[id], 0), 'and its owner now knows of it');
});

test('a loose relic is not delivered to a besieged settlement, and is once the siege is over (#23)', () => {
  const ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  // both stacks carry a relic, so neither can pick up the loose one lying there
  const game = board({ towns: [[ours, 0, 2], [theirs, 1, 2]], stacks: [[ours, 0, 2, true], [ours, 1, 2, true]] });
  const loose = relic(game, ours, { seen: 1 });
  assert.ok(besieged(game, ours));
  endTurn(game);
  const start = endTurn(game);
  assert.equal(start.some((e) => e.type === 'deliver'), false, 'nothing is delivered into a besieged settlement');
  assert.equal(game.relics[loose].held, false, 'still loose');
  game.stacks = game.stacks.filter((s) => s.owner !== 1);
  endTurn(game);
  const next = endTurn(game);
  assert.ok(next.some((e) => e.type === 'deliver' && e.cell === ours));
  assert.equal(game.relics[loose].held, true, 'delivered once the siege is lifted');
});

test('a loose relic in a rival\'s settlement is delivered to the rival, not to you (#23)', () => {
  const ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 2], [theirs, 1, 2]] });
  relic(game, theirs, { seen: 1 });
  const theirStart = endTurn(game); // civ 1's turn starts
  assert.ok(theirStart.some((e) => e.type === 'deliver' && e.civ === 1 && e.cell === theirs), 'delivered as civ 1\'s turn starts');
  const ourStart = endTurn(game);
  assert.equal(ourStart.some((e) => e.type === 'deliver'), false);
  assert.equal(heldBy(game, 1), 1);
  assert.equal(heldBy(game, 0), 0);
});

test('a fourth relic delivered from the floor wins at your next start, not this one (#23)', () => {
  const ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 3], [theirs, 1, 3]] });
  for (let k = 0; k < 3; k++) relic(game, ours, { held: true, seen: 1 });
  relic(game, ours); // the fourth, lying loose
  endTurn(game);
  assert.equal(game.winner, -1);
  const start = endTurn(game);
  assert.ok(start.some((e) => e.type === 'deliver' && e.total === 4), 'delivered as the turn starts');
  assert.equal(game.winner, -1, 'the win check came first: the rival gets a turn to take it back');
  endTurn(game);
  endTurn(game);
  assert.equal(game.winner, 0);
});

test('a stack holding its own settlement with a loose relic gets a delivery, not a pickup (#23)', () => {
  const ours = at(board(), 0, 9), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 2], [theirs, 1, 2]], stacks: [[ours, 0, 2]] });
  relic(game, ours);
  endTurn(game);
  const start = endTurn(game);
  assert.ok(start.some((e) => e.type === 'deliver' && e.cell === ours));
  assert.equal(start.some((e) => e.type === 'pickup'), false);
  assert.equal(stackAt(game, 0, ours).relic, -1);
  assert.equal(heldBy(game, 0), 1);
});

test('a carrier waits at a settlement founded this turn, and delivers at the start of the next', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 3, 1]] });
  jump(game, a, b);
  const ev = found(game, b);
  assert.ok(Array.isArray(ev));
  assert.equal(ev.some((e) => e.type === 'deliver'), false);
  assert.equal(stackAt(game, 0, b).relic, 0);
  endTurn(game);
  const next = endTurn(game);
  assert.ok(next.some((e) => e.type === 'deliver'));
  assert.equal(heldBy(game, 0), 1);
});

test('a carrier can\'t found or research away its last fleets', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[a, 0, 3]], stacks: [[a, 0, 2, 1]] });
  jump(game, a, b);
  assert.match(found(game, b).error, /relic/);
  // research at a settlement founded this turn, with the fleets that are left
  const c = at(createGame(), 0, 9);
  const g2 = board({ stacks: [[c, 0, 4, 1]] });
  assert.ok(Array.isArray(found(g2, c)));
  const cost = researchCost(g2, 0, g2.civs[0].offer[0]);
  assert.equal(cost, 2);
  assert.match(research(g2, c, 0).error, /relic/);
});

test('a settlement taken this turn isn\'t working until its new owner\'s next turn', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6), far = at(createGame(), 0, 12);
  // one fleet of ours already waits in b (besieging it), so b has a fleet that can still jump
  const game = board({ towns: [[a, 0, 3], [b, 1, 2], [at(createGame(), 0, -8), 1, 1]], stacks: [[a, 0, 12], [b, 0, 1]] });
  game.civs[0].rp = 10;
  rig(game, [6, 1]); // take it, and no tech copied
  jump(game, a, b, 9);
  assert.equal(game.owner[b], 0, 'taken');
  assert.equal(preview(game, a, b).chain, false);
  assert.match(buildOptions(game, b).build, /Founded this turn/);
  assert.match(preview(game, b, far).error, /Too far/, 'no over-range launch from it yet');
  endTurn(game); endTurn(game);
  assert.equal(preview(game, a, b).chain, true);
  assert.ok(!('error' in preview(game, b, far)));
});

test('a carrier that takes a settlement delivers at the start of its next turn', () => {
  const a = at(createGame(), 0, 6), b = at(createGame(), 1, 6);
  const game = board({ towns: [[a, 0, 3], [b, 1, 1], [at(createGame(), 0, -8), 1, 1]], stacks: [[a, 0, 9, 1]] });
  rig(game, [6, 1]);
  const ev = jump(game, a, b);
  assert.equal(game.owner[b], 0, 'taken');
  assert.equal(ev.some((e) => e.type === 'deliver'), false);
  endTurn(game);
  assert.ok(endTurn(game).some((e) => e.type === 'deliver'));
});

test('every fleet that ends its turn in the core rolls a d6 and is lost on a 1', () => {
  const inner = at(createGame(), 0, 2), outer = at(createGame(), 0, 5), theirs = at(createGame(), 2, -2);
  const moved = at(createGame(), 1, 1);
  const game = board({ stacks: [[outer, 0, 3], [inner, 0, 4], [theirs, 1, 3], [at(createGame(), 1, 2), 0, 2]] });
  jump(game, at(game, 1, 2), moved); // a one-hex hop deeper in: moving doesn't excuse it
  rig(game, [1, 6, 1, 6, 1, 1]);
  const ev = endTurn(game);
  const h = ev.find((e) => e.type === 'hazard' && e.cell === inner);
  assert.ok(h, 'a hazard event');
  assert.equal(h.civ, 0);
  assert.equal(h.lost, 2);
  assert.equal(h.left, 2);
  assert.equal(stackAt(game, 0, inner).fleets, 2);
  assert.equal(stackAt(game, 0, moved), null, 'the stack that moved rolled too');
  assert.equal(stackAt(game, 0, outer).fleets, 3, 'outside the core: no roll');
  assert.equal(stackAt(game, 1, theirs).fleets, 3, 'the rival rolls at the end of its own turn');
});

test('the core\'s glare can wipe out a carrier, which drops its relic there', () => {
  const inner = at(createGame(), 0, 2);
  const game = board({ stacks: [[inner, 0, 1, true]] });
  rig(game, [1]);
  const ev = endTurn(game);
  assert.equal(stackAt(game, 0, inner), null);
  assert.ok(ev.some((e) => e.type === 'drop' && e.cell === inner));
  assert.equal(game.relics[0].cell, inner);
  assert.equal(game.relics[0].held, false);
  assert.equal(game.relics[0].seen, 1, 'no new finder');
});

test('a stack picks up one relic at a time and carries only one', () => {
  const x = at(createGame(), 0, 5);
  const game = board({ stacks: [[x, 0, 3]] });
  relic(game, x, { seen: 1 });
  relic(game, x, { seen: 1 });
  endTurn(game); endTurn(game);
  assert.equal(stackAt(game, 0, x).relic, 0);
  assert.equal(looseAt(game, x), 1, 'one left behind');
  endTurn(game); endTurn(game);
  assert.equal(stackAt(game, 0, x).relic, 0, 'a carrier can\'t pick up another');
  assert.equal(looseAt(game, x), 1);
});

test('a jump can\'t bring two relics together, except to be delivered', () => {
  const a = at(createGame(), 0, 5), b = at(createGame(), 0, 6);
  const game = board({ stacks: [[a, 0, 2, true], [b, 0, 2, true]] });
  assert.match(preview(game, a, b).error, /one relic/);
  game.owner[b] = 0; game.value[b] = 1; game.founded[b] = game.turn; game.epoch++;
  assert.match(preview(game, a, b).error, /one relic/, 'founded this turn: nothing is delivered there yet');
  game.founded[b] = -1;
  assert.ok(!('error' in preview(game, a, b)), 'into your own settlement it is delivered');
});

test('a carrier that scatters onto another of yours: the stack there keeps its relic, the arriving one drops', () => {
  const town = at(createGame(), 0, 9), a = at(createGame(), 0, 6), t = at(createGame(), 3, 6);
  const game = board({ towns: [[town, 0, 3]], stacks: [[a, 0, 3, true]] });
  game.civs[0].techs.push(0); // Reach: safe range 3
  const pv = preview(game, a, t);
  assert.equal(pv.need, 3);
  const d = pv.outcomes.slice(0, 6).findIndex((o) => !o.lost && o.cell >= 0 && o.cell !== a);
  assert.ok(d >= 0);
  const land = pv.outcomes[d].cell;
  const resident = addStack(game, 0, land, 2, true).relic;
  rig(game, [1, d + 1]);
  const ev = jump(game, a, t);
  assert.equal(ev.find((e) => e.type === 'jump').landed, land);
  assert.equal(stackAt(game, 0, land).relic, resident, 'the stack already there keeps its own');
  assert.equal(game.relics[0].cell, land, 'the arriving relic lies in the hex');
  assert.equal(game.relics[0].held, false);
  assert.ok(ev.some((e) => e.type === 'drop'));
});

test('the CPU only uses relics it has found', () => {
  // An unfound relic within the CPU's reach must not change what it does,
  // up to and including its first jump (which could find it for real).
  const decide = (near) => {
    const game = createGame({ seed: 9 });
    const g = game.grid, home = game.civs[0].home;
    const close = [];
    for (let i = 0; i < g.N; i++) if (hexDist(g, i, home) === 2 && !isCore(game, i)) close.push(i);
    const far = game.civs[1].home;
    game.relics[0].start = game.relics[0].cell = near ? close[0] : far;
    const ai = createAI(0, 5);
    const out = [];
    for (let k = 0; k < 8; k++) {
      const a = ai.next(game);
      out.push(a);
      if (a.kind === 'end' || a.kind === 'jump') break;
      act(game, a);
    }
    return JSON.stringify(out);
  };
  assert.equal(decide(true), decide(false));
});

// ---------------------------------------------------------------- the CPU plays the hunt

/** Let a CPU play civ 0 against a rival that only ends its turn; onTurn sees the game as each of civ 0's turns starts. */
function playAlone(game, ai, rounds, onTurn = () => {}) {
  let turn = -1;
  for (let k = 0; game.winner < 0 && game.turn < 2 * rounds; k++) {
    assert.ok(k < 20000);
    if (game.current === 0 && game.turn !== turn) { turn = game.turn; onTurn(game); }
    const ev = act(game, game.current === 0 ? ai.next(game) : { kind: 'end' });
    assert.ok(Array.isArray(ev), `refused: ${ev.error}`);
  }
  return game;
}

test('the CPU searches: alone, it finds at least 9 relics by round 16 over four games on each galaxy size', () => {
  for (const galaxy of SIZES) {
    let found = 0;
    for (const seed of [1, 2, 3, 4]) {
      const game = playAlone(createGame({ galaxy, seed }), createAI(0, seed), 16);
      found += game.winner === 0 ? 4 : game.relics.filter((r) => r.seen & 1).length;
    }
    assert.ok(found >= 9, `${galaxy}: found ${found}`);
  }
});

test('at three relics each, the CPU goes for the last one instead of stalling', () => {
  const game = createGame({ seed: 3 });
  const g = game.grid, home = game.civs[0].home, theirs = game.civs[1].home;
  // three held in each home; the last lies 6 hexes from civ 0's home, found by civ 0 only
  game.relics.forEach((r, k) => {
    if (k < 6) { r.cell = r.start = k < 3 ? home : theirs; r.held = true; r.seen = 3; }
  });
  const last = /** @type {number} */ ([...Array(g.N).keys()].find((i) => hexDist(g, i, home) === 6 && hexDist(g, i, theirs) > 10
    && game.terrain[i] === ARM && !game.neutrals.some((n) => hexDist(g, n.cell, i) <= game.params.neutralRange)));
  Object.assign(game.relics[6], { cell: last, start: last, held: false, seen: 1 });
  playAlone(game, createAI(0, 5), 14);
  assert.equal(game.winner, 0, 'it wins');
  assert.equal(game.winBy, 'relics');
});

test('the CPU attacks a rival carrier it can beat, even one carrying a relic it has not found', () => {
  const ours = at(board(), 0, 6), carrier = at(board(), 2, 5), theirs = at(board(), 0, -9); // in safe range: no long jump
  const game = board({ towns: [[ours, 0, 3], [theirs, 1, 3]], stacks: [[ours, 0, 6], [carrier, 1, 1, true]] });
  assert.equal(game.relics[0].seen, 2, 'only the rival has found it');
  const ai = createAI(0, 5);
  let a;
  for (let k = 0; k < 6 && (a = ai.next(game)).kind !== 'jump'; k++) act(game, a);
  assert.equal(a.kind, 'jump');
  assert.equal(a.to, carrier, 'its first jump is at the carrier');
});

test('of two rival settlements alike but for relics, the CPU goes for the one holding them', () => {
  const ours = at(board(), 0, 6), plain = at(board(), 2, 4), rich = at(board(), -2, 8), theirs = at(board(), 0, -9);
  const game = board({ towns: [[ours, 0, 3], [plain, 1, 1], [rich, 1, 1], [theirs, 1, 3]], stacks: [[ours, 0, 8]] });
  assert.equal(hexDist(game.grid, ours, plain), hexDist(game.grid, ours, rich));
  assert.ok(plain < rich, 'the plain one comes first in index order, so a tie would pick it');
  for (let k = 0; k < 2; k++) relic(game, rich, { held: true, seen: 2 });
  const ai = createAI(0, 5);
  let a;
  for (let k = 0; k < 6 && (a = ai.next(game)).kind !== 'jump'; k++) act(game, a);
  assert.equal(a.kind, 'jump');
  assert.equal(a.to, rich);
});

test('with three held, the CPU delivers the fourth where it can be held, not where a rival fleet is waiting', () => {
  const home = at(board(), 0, 10), exposed = at(board(), 1, 5), safe = at(board(), -1, 7), carrier = at(board(), 0, 6), theirs = at(board(), 0, -9);
  const rival = at(board(), 3, 4);
  const game = board({
    towns: [[home, 0, 3], [exposed, 0, 1], [safe, 0, 1], [theirs, 1, 3]],
    stacks: [[carrier, 0, 3, true], [rival, 1, 8]], // a rival 7+ two hexes from the exposed settlement, four from the safe one
  });
  assert.equal(hexDist(game.grid, rival, exposed), 2);
  assert.equal(hexDist(game.grid, rival, safe), 4);
  for (let k = 0; k < 3; k++) relic(game, home, { held: true, seen: 1 });
  assert.equal(hexDist(game.grid, carrier, exposed), 1);
  assert.equal(hexDist(game.grid, carrier, safe), 1);
  assert.ok(exposed < safe, 'the exposed one comes first in index order, so a tie would pick it');
  const ai = createAI(0, 5);
  let a;
  for (let k = 0; k < 6 && (a = ai.next(game)).kind !== 'jump'; k++) act(game, a);
  assert.equal(a.kind, 'jump');
  assert.equal(a.from, carrier);
  assert.equal(a.to, safe);
});

test('the CPU keeps a garrison in a relic settlement that a rival stack could reach', () => {
  const town = at(board(), 0, 6), home = at(board(), 0, 10), lure = at(board(), -4, 7), rival = at(board(), 3, 4), theirs = at(board(), 0, -9);
  const game = board({ towns: [[town, 0, 1], [home, 0, 3], [theirs, 1, 3]], stacks: [[town, 0, 6], [rival, 1, 5]] });
  relic(game, town, { held: true, seen: 1 });
  relic(game, lure, { seen: 1 }); // a found relic lying loose elsewhere, to tempt the garrison away
  const ai = createAI(0, 5);
  for (let a = ai.next(game); a.kind !== 'end'; a = ai.next(game)) assert.ok(Array.isArray(act(game, a)));
  assert.ok(stackAt(game, 0, town).fleets >= 6, 'a 4–6 band two jumps away: at least 6 stay');
});

test('the CPU gathers a force over several turns to take a relic settlement out of reach of any one jump', () => {
  const ours = [at(board(), 0, 8), at(board(), 1, 9), at(board(), -1, 9), at(board(), 2, 8)];
  const target = at(board(), 6, -2), theirs = at(board(), 0, -9);
  const game = board({ towns: [...ours.map((c) => [c, 0, 2]), [target, 1, 1], [theirs, 1, 3]], stacks: [[ours[0], 0, 8], [target, 1, 2]] });
  relic(game, target, { held: true, seen: 2 });
  assert.ok(ours.every((c) => hexDist(game.grid, c, target) > 6), 'no settlement of ours is a long jump away');
  playAlone(game, createAI(0, 5), 16);
  assert.equal(game.owner[target], 0, 'taken, relic and all');
});

test('when the rival is about to win, the CPU attacks a relic settlement even at poor odds', () => {
  // 5 fleets against a 4–6 band defending at home: about a 28% chance, below what the CPU otherwise takes
  const ours = at(board(), 0, 6), target = at(board(), 2, 5), theirs = at(board(), 0, -9);
  const decide = (desperate) => {
    const game = board({ towns: [[ours, 0, 3], [target, 1, 1], [theirs, 1, 3]], stacks: [[ours, 0, 5], [target, 1, 5]] });
    relic(game, target, { held: true, seen: 2 });
    for (let k = 0; k < (desperate ? 3 : 2); k++) relic(game, theirs, { held: true, seen: 2 }); // four held: civ 1 wins as its turn starts
    const ai = createAI(0, 5);
    let a;
    for (let k = 0; k < 6 && (a = ai.next(game)).kind !== 'jump' && a.kind !== 'end'; k++) act(game, a);
    return a;
  };
  const calm = decide(false);
  assert.ok(calm.kind !== 'jump' || calm.to !== target, 'with the rival at three, it does not take that fight');
  const a = decide(true);
  assert.equal(a.kind, 'jump');
  assert.equal(a.to, target);
});

test('the CPU only uses neutrals it has found', () => {
  // An unfound neutral just beyond the CPU's first jumps must not change what it does, up to its first jump.
  const decide = (near) => {
    const game = createGame({ seed: 9 });
    const g = game.grid, home = game.civs[0].home;
    const n = game.neutrals[0];
    if (near) n.cell = /** @type {number} */ ([...Array(g.N).keys()].find((i) => hexDist(g, i, home) === 5 && !isCore(game, i)));
    assert.equal(n.seen, 0);
    const ai = createAI(0, 5);
    const out = [];
    for (let k = 0; k < 8; k++) {
      const a = ai.next(game);
      out.push(a);
      if (a.kind === 'end' || a.kind === 'jump') break;
      act(game, a);
    }
    return JSON.stringify(out);
  };
  assert.equal(decide(true), decide(false));
});
