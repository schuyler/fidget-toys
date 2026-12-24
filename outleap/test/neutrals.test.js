// Neutral systems (from #49): always on, and found by each civ for itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as sim from '../src/sim.js';
import { rotate, axialToIndex, hexDist, ring } from '../src/hex.js';
import { createAI } from '../src/ai.js';

const { createGame, act, jump, endTurn, found, buildOptions, stateHash, GALAXIES, ARM, CORE } = sim;

const at = (game, q, r) => axialToIndex(game.grid, q, r);
const SIZES = Object.keys(GALAXIES);

/** Same plain galaxy as sim.test.js's board(): every non-core hex a known arm hex of potential 3. */
function board({ towns = [], stacks = [], params = {} } = {}) {
  const game = createGame({ seed: 7, ...params });
  const g = game.grid;
  for (let i = 0; i < g.N; i++) {
    if (game.terrain[i] !== CORE) { game.terrain[i] = ARM; game.potential[i] = 3; }
    game.beacon[i] = 0;
    game.dust[i] = 0;
    game.owner[i] = -1;
    game.value[i] = 0;
    for (const civ of game.civs) civ.known[i] = 1;
  }
  for (const [cell, owner, value = 1] of towns) { game.owner[cell] = owner; game.value[cell] = value; }
  game.relics = [];
  game.stacks = stacks.map(([cell, owner, fleets]) => ({ owner, cell, fleets, ready: fleets, idle: fleets, relic: -1 }));
  game.epoch++;
  return game;
}

/** Run a game's d6 rolls from a fixed list, so a test can say what was rolled. */
function rig(game, rolls) {
  const real = game.rng;
  const queue = [...rolls];
  game.rng = { ...real, int: (n) => (n === 6 && queue.length ? queue.shift() - 1 : real.int(n)) };
  return queue;
}

/** A board with no neutrals yet: each test places its own. */
function nboard(opts = {}) {
  const game = board(opts);
  game.neutrals = [];
  return game;
}

/** Put a neutral on a hex (value defaults to the hex's potential, garrison to value + 1). */
function place(game, cell, { value = game.potential[cell], fleets = value + 1, rp = 0, seen = 0 } = {}) {
  const n = { cell, value, fleets, rp, seen };
  game.neutrals.push(n);
  return n;
}

const nbrs = (game, c) => [0, 1, 2, 3, 4, 5].map((d) => game.grid.nbr[c * 6 + d]).filter((x) => x >= 0);
/** Non-core hexes exactly d from a cell, in index order. */
const cellsAt = (game, c, d) => {
  const out = [];
  for (let i = 0; i < game.grid.N; i++) if (hexDist(game.grid, i, c) === d && game.terrain[i] !== CORE) out.push(i);
  return out;
};
/** A landing hex d from the neutral, and a neighbour of it d + 1 away to jump from. */
function route(game, n, d) {
  const land = cellsAt(game, n, d)[0];
  const src = nbrs(game, land).find((x) => hexDist(game.grid, x, n) === d + 1 && game.terrain[x] !== CORE);
  return { land, src };
}
/** Hand the move to civ 1. */
const asCiv1 = (game) => { game.current = 1; game.turn = 1; };

// ---------------------------------------------------------------- placement

test('always on: 4 neutrals on every seed and size, symmetric, on arms, spaced', () => {
  for (const galaxy of SIZES) {
    for (let seed = 1; seed <= 40; seed++) {
      const game = createGame({ galaxy, seed });
      const g = game.grid, p = game.params;
      const label = `${galaxy} seed ${seed}`;
      assert.ok(Array.isArray(game.neutrals), `${label}: game.neutrals exists`);
      assert.equal(game.neutrals.length, 4, `${label}: two pairs`);
      const cells = game.neutrals.map((n) => n.cell);
      assert.equal(new Set(cells).size, 4, `${label}: distinct hexes`);
      for (const n of game.neutrals) {
        assert.ok(cells.includes(rotate(g, n.cell)), `${label}: the mirror of ${n.cell} is a neutral`);
        assert.equal(game.terrain[n.cell], ARM, `${label}: on an arm`);
        assert.equal(game.beacon[n.cell], 0, `${label}: not a beacon`);
        assert.ok(ring(g, n.cell) * 3 > g.R, `${label}: outside the inner third`);
        for (const civ of game.civs) assert.ok(hexDist(g, n.cell, civ.home) >= p.neutralHomeGap, `${label}: >= ${p.neutralHomeGap} from a home`);
        assert.equal(n.value, game.potential[n.cell], `${label}: value is the hex's potential`);
        assert.equal(n.fleets, p.neutralStart, `${label}: no garrison at the start`);
        assert.equal(n.rp, 0);
        assert.equal(n.seen, 0, `${label}: hidden at the start`);
      }
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
        assert.ok(hexDist(g, cells[i], cells[j]) >= p.neutralGap, `${label}: neutrals ${i},${j} >= ${p.neutralGap} apart`);
      }
      // one mirrored pair guards a relic each, on its hex; the other pair guards none
      const guarded = game.neutrals.filter((n) => game.relics.some((r) => r.cell === n.cell));
      assert.equal(guarded.length, 2, `${label}: one guarded pair`);
      assert.equal(guarded[1].cell, rotate(g, guarded[0].cell), `${label}: the guarded two mirror each other`);
    }
  }
});

// ---------------------------------------------------------------- discovery

test('a landing 2 hexes from a neutral reveals it to that civ only, and a landing 3 away does not', () => {
  // 3 away: nothing happens
  const far = nboard();
  const nf = place(far, at(far, 0, 7));
  const rf = route(far, nf.cell, 3);
  far.stacks = [{ owner: 0, cell: rf.src, fleets: 3, ready: 3, idle: 3, relic: -1 }];
  const evFar = jump(far, rf.src, rf.land);
  assert.ok(Array.isArray(evFar));
  assert.equal(nf.seen, 0, 'not revealed from 3 away');
  assert.ok(!evFar.some((e) => e.type === 'reveal'));

  // 1 away also counts: the territory is every hex within 2
  const near = nboard();
  const nn = place(near, at(near, 0, 7));
  const rn = route(near, nn.cell, 1);
  near.stacks = [{ owner: 0, cell: rn.src, fleets: 3, ready: 3, idle: 3, relic: -1 }];
  assert.ok(Array.isArray(jump(near, rn.src, rn.land)));
  assert.equal(nn.seen, 1, 'revealed from 1 away');

  // 2 away, by either civ: revealed to the finder alone
  for (const civ of [0, 1]) {
    const game = nboard();
    const n = place(game, at(game, 0, 7));
    const { land, src } = route(game, n.cell, 2);
    if (civ === 1) asCiv1(game);
    game.stacks = [{ owner: civ, cell: src, fleets: 3, ready: 3, idle: 3, relic: -1 }];
    for (const c of game.civs) c.known[n.cell] = 0;
    const ev = jump(game, src, land);
    assert.ok(Array.isArray(ev), `civ ${civ}: jump allowed`);
    assert.equal(n.seen, 1 << civ, `civ ${civ}: revealed to it, not its rival`);
    assert.deepEqual(ev.filter((e) => e.type === 'reveal'), [{ type: 'reveal', civ, cell: n.cell }]);
    assert.equal(game.civs[civ].known[n.cell], 1, `civ ${civ}: the finder knows the neutral's hex`);
    assert.equal(game.civs[1 - civ].known[n.cell], 0, `civ ${civ}: its rival doesn't`);
    // the rival has to find it for itself
    game.stacks.push({ owner: 1 - civ, cell: src, fleets: 3, ready: 3, idle: 3, relic: -1 });
    game.current = 1 - civ;
    const ev2 = jump(game, src, land);
    assert.ok(Array.isArray(ev2));
    assert.deepEqual(ev2.filter((e) => e.type === 'reveal'), [{ type: 'reveal', civ: 1 - civ, cell: n.cell }]);
    assert.equal(n.seen, 3);
    // a civ that has already found it finds nothing new
    game.current = civ;
    game.stacks.push({ owner: civ, cell: src, fleets: 3, ready: 3, idle: 3, relic: -1 });
    const ev3 = jump(game, src, land);
    assert.ok(Array.isArray(ev3));
    assert.ok(!ev3.some((e) => e.type === 'reveal'), 'revealed only once to each civ');
  }
});

test('finding a neutral finds the relic on its hex, even on a small galaxy where relics are found only 1 hex away', () => {
  const game = nboard({ params: { galaxy: 'small' } });
  const n = place(game, at(game, 0, 5), { fleets: 0 });
  game.relics = [{ start: n.cell, cell: n.cell, held: false, seen: 0 }];
  const { land, src } = route(game, n.cell, 2);
  game.stacks = [{ owner: 0, cell: src, fleets: 2, ready: 2, idle: 2, relic: -1 }];
  const ev = jump(game, src, land);
  assert.ok(ev.some((e) => e.type === 'reveal' && e.cell === n.cell), 'the neutral is found');
  assert.ok(ev.some((e) => e.type === 'find' && e.cell === n.cell), 'and its relic with it');
  assert.equal(game.relics[0].seen, 1, 'by civ 0 only');
});

test('a stack that dies on landing in a territory still reveals the neutral', () => {
  const game = nboard();
  const n = place(game, at(game, 0, 7));
  const { land, src } = route(game, n.cell, 2);
  game.stacks = [
    { owner: 0, cell: src, fleets: 1, ready: 1, idle: 1, relic: -1 },
    { owner: 1, cell: land, fleets: 9, ready: 9, idle: 9, relic: -1 },
  ];
  rig(game, [1, 6, 1, 6]);
  const ev = jump(game, src, land);
  assert.ok(Array.isArray(ev));
  assert.equal(sim.stackAt(game, 0, land), null, 'the landing stack died');
  assert.equal(n.seen, 1);
  assert.ok(ev.some((e) => e.type === 'reveal' && e.civ === 0 && e.cell === n.cell));
});

// ---------------------------------------------------------------- founding

test('founding is refused on every hex of a territory, own hex included, and allowed once the neutral is taken', () => {
  const probe = nboard();
  const N = at(probe, 0, 7);
  const territory = [];
  for (let i = 0; i < probe.grid.N; i++) if (hexDist(probe.grid, i, N) <= 2) territory.push(i);
  assert.equal(territory.length, 19);
  for (const cell of territory) {
    const game = nboard({ stacks: [[cell, 0, 4]] });
    place(game, N, { fleets: cell === N ? 0 : 4, seen: 3 });
    assert.match(buildOptions(game, cell).found ?? '', /territory/i, `hex ${cell} at distance ${hexDist(game.grid, cell, N)}`);
    const r = found(game, cell);
    assert.ok('error' in r, 'found() refuses');
  }
  // 3 away is open ground
  const outside = cellsAt(probe, N, 3)[0];
  const open = nboard({ stacks: [[outside, 0, 4]] });
  place(open, N, { seen: 3 });
  assert.equal(buildOptions(open, outside).found, null);

  // take the neutral for real, then a stack elsewhere in its territory may found
  const game = nboard();
  const n = place(game, N, { fleets: 0, seen: 3 });
  const { land: stayer } = route(game, N, 2);
  const hop = nbrs(game, N)[0];
  game.stacks = [
    { owner: 0, cell: hop, fleets: 3, ready: 3, idle: 3, relic: -1 },
    { owner: 0, cell: stayer, fleets: 4, ready: 4, idle: 4, relic: -1 },
  ];
  assert.ok(buildOptions(game, stayer).found, 'refused before the take');
  rig(game, [6, 6, 6]);
  assert.ok(Array.isArray(jump(game, hop, N)));
  assert.equal(game.owner[N], 0, 'the neutral was taken');
  assert.ok(!game.neutrals.includes(n));
  assert.equal(buildOptions(game, stayer).found, null, 'allowed in the old territory');
  assert.ok(Array.isArray(found(game, stayer)));
});

// ---------------------------------------------------------------- landing on a neutral

test('landing on a neutral fights its garrison, which defends with +1; clearing it leads to the take roll', () => {
  assert.equal(sim.NEUTRAL, -1, 'sim.NEUTRAL is -1');
  const game = nboard();
  const n = place(game, at(game, 0, 7), { fleets: 8, seen: 3 });
  const src = nbrs(game, n.cell)[0];
  game.stacks = [{ owner: 0, cell: src, fleets: 30, ready: 30, idle: 30, relic: -1 }];
  // attacker 6 -> floor(30*6/10) = 18 kills the 8 in one round; garrison (8+1)*6/10 = 5 hits back (4 without the +1, 6 with +2)
  rig(game, [6, 6, 6]);
  const ev = jump(game, src, n.cell);
  assert.ok(Array.isArray(ev));
  const combat = ev.find((e) => e.type === 'combat');
  assert.ok(combat, 'a combat event');
  assert.equal(combat.attacker, 0);
  assert.equal(combat.defender, -1);
  assert.equal(combat.cell, n.cell);
  assert.deepEqual(combat.before, [30, 8]);
  assert.deepEqual(combat.after, [25, 0]);
  assert.equal(combat.rounds, 1);
  const flip = ev.find((e) => e.type === 'flip');
  assert.ok(flip, 'cleared: the take roll follows');
  assert.equal(flip.from, -1);
});

test('taking a cleared neutral: value - 1, founded this turn, tech -1, neutral gone', () => {
  const game = nboard();
  const n = place(game, at(game, 0, 7), { value: 3, fleets: 0, seen: 3 });
  const src = nbrs(game, n.cell)[0];
  game.turn = 4; game.current = 0;
  game.stacks = [{ owner: 0, cell: src, fleets: 3, ready: 3, idle: 3, relic: -1 }];
  rig(game, [6, 6]);
  const ev = jump(game, src, n.cell);
  assert.ok(Array.isArray(ev));
  const flip = ev.find((e) => e.type === 'flip');
  assert.ok(flip, 'a flip event');
  assert.equal(flip.civ, 0);
  assert.equal(flip.from, -1);
  assert.equal(flip.cell, n.cell);
  assert.equal(flip.ok, true);
  assert.equal(flip.tech, -1);
  assert.equal(game.owner[n.cell], 0);
  assert.equal(game.value[n.cell], 2, 'value - 1');
  assert.equal(game.founded[n.cell], game.turn, 'not working until the next turn');
  assert.ok(!game.neutrals.includes(n), 'the neutral is removed');
});

test('a failed take stays and retries at the start of that civ\'s next turn, not the rival\'s', () => {
  const game = nboard();
  const n = place(game, at(game, 0, 7), { value: 3, fleets: 0, seen: 3 });
  const src = nbrs(game, n.cell)[0];
  game.stacks = [{ owner: 0, cell: src, fleets: 1, ready: 1, idle: 1, relic: -1 }];
  // need value 3 + 4 = 7: a 3 and one fleet (4) fails, though it would pass a wrong need of 4; a 6 and one fleet succeeds
  const queue = rig(game, [3, 6]);
  const ev = jump(game, src, n.cell);
  const flip = ev.find((e) => e.type === 'flip');
  assert.ok(flip, 'a take roll was made');
  assert.equal(flip.ok, false);
  assert.equal(flip.need, 6, 'the d6 needed: value + 4 - fleets');
  assert.ok(game.neutrals.includes(n), 'still a neutral');
  assert.ok(sim.stackAt(game, 0, n.cell), 'the stack stays');
  assert.equal(queue.length, 1);

  const ev1 = endTurn(game);                       // civ 1's turn begins: no retry for civ 0
  assert.ok(!ev1.some((e) => e.type === 'flip'));
  assert.equal(queue.length, 1);
  const ev2 = endTurn(game);                       // civ 0's turn begins: the retry
  const retry = ev2.find((e) => e.type === 'flip');
  assert.ok(retry, 'retried at the start of civ 0\'s turn');
  assert.equal(retry.ok, true);
  assert.equal(game.owner[n.cell], 0);
});

// ---------------------------------------------------------------- economy

test('a besieged neutral builds nothing, while a free one grows', () => {
  const game = nboard();
  const besiegedN = place(game, at(game, 0, 7), { fleets: 0 });
  const freeN = place(game, rotate(game.grid, besiegedN.cell), { fleets: 1 });
  game.stacks = [{ owner: 0, cell: besiegedN.cell, fleets: 1, ready: 1, idle: 1, relic: -1 }];
  rig(game, Array(60).fill(1));                    // the siege retries never succeed
  for (let round = 0; round < 4; round++) { endTurn(game); endTurn(game); }
  assert.ok(game.neutrals.includes(besiegedN), 'still a neutral');
  assert.equal(besiegedN.fleets, 0, 'no new fleets');
  assert.equal(besiegedN.rp, 0, 'no income');
  assert.ok(freeN.fleets > 1, 'the unbesieged neutral grew');
});

test('a garrison without fights grows from none to value + 1 and stays there, building at most 1 a round', () => {
  // value 3: income 3, a fleet costs 3, upkeep 1 per fleet beyond 3, so the 4th fleet costs upkeep
  const game = nboard();
  const n = place(game, at(game, 0, 7), { value: 3, fleets: 0 });
  assert.equal(n.value + game.params.neutralCap, 4);
  const seen = [];
  for (let round = 0; round < 8; round++) { endTurn(game); endTurn(game); seen.push(n.fleets); }
  assert.deepEqual(seen, [1, 2, 3, 4, 4, 4, 4, 4], 'one a round, and it stops at value + neutralCap');

  // value 7: plenty of RP, yet exactly one fleet a round until value + neutralCap
  const rich = nboard();
  const r = place(rich, at(rich, 0, 7), { value: 7, fleets: 0 });
  const grown = [];
  for (let round = 0; round < 10; round++) { endTurn(rich); endTurn(rich); grown.push(r.fleets); }
  assert.deepEqual(grown, [1, 2, 3, 4, 5, 6, 7, 8, 8, 8]);
});

test('a relic on a neutral\'s hex: a stack that holds the hex through the rival\'s turn picks it up, taken or not', () => {
  const game = nboard();
  const n = place(game, at(game, 0, 7), { value: 3, fleets: 0, seen: 3 });
  game.relics = [{ start: n.cell, cell: n.cell, held: false, seen: 3 }];
  const src = nbrs(game, n.cell)[0];
  game.stacks = [{ owner: 0, cell: src, fleets: 1, ready: 1, idle: 1, relic: -1 }];
  rig(game, [1, 1]); // both take rolls fail (1 + 1 fleet against value 3 + 4)
  const ev = jump(game, src, n.cell);
  assert.ok(!ev.find((e) => e.type === 'flip')?.ok, 'the take fails');
  assert.ok(!ev.some((e) => e.type === 'pickup'), 'nothing picked up on landing');
  endTurn(game);                                   // the rival's turn
  const ev2 = endTurn(game);                       // civ 0's turn begins: pickup, then the retry
  assert.ok(ev2.some((e) => e.type === 'pickup' && e.civ === 0), 'picked up at the start of its turn');
  assert.equal(ev2.find((e) => e.type === 'flip')?.ok, false, 'the retry fails too');
  assert.equal(sim.stackAt(game, 0, n.cell)?.relic, 0, 'the stack carries it');
  assert.ok(game.neutrals.includes(n), 'still a neutral');
});

// ---------------------------------------------------------------- raids

test('the landing that finds a neutral is not raided that turn, but staying is', () => {
  const game = nboard();
  const n = place(game, at(game, 0, 7), { fleets: 4 });
  const { land, src } = route(game, n.cell, 2);
  game.stacks = [{ owner: 0, cell: src, fleets: 6, ready: 6, idle: 6, relic: -1 }];
  const ev = jump(game, src, land);
  assert.ok(Array.isArray(ev));
  assert.ok(ev.some((e) => e.type === 'reveal'), 'the landing finds it');
  assert.ok(!ev.some((e) => e.type === 'raid' || (e.type === 'combat' && (e.attacker === -1 || e.defender === -1))), 'nothing during the turn');
  assert.equal(sim.stackAt(game, 0, land).fleets, 6, 'unharmed');
  assert.ok(!endTurn(game).some((e) => e.type === 'raid'), 'no raid when the finding turn ends');
  endTurn(game); // the rival's turn
  const next = endTurn(game);
  assert.deepEqual(next.find((e) => e.type === 'raid'), { type: 'raid', cell: n.cell, target: land, civ: 0, n: 3 }, 'raided if it stays');
});

test('landing in a territory already found is raided when the turn ends', () => {
  const game = nboard();
  const n = place(game, at(game, 0, 7), { fleets: 4, seen: 1 });
  const { land, src } = route(game, n.cell, 2);
  game.stacks = [{ owner: 0, cell: src, fleets: 6, ready: 6, idle: 6, relic: -1 }];
  const ev = jump(game, src, land);
  assert.ok(!ev.some((e) => e.type === 'reveal'), 'nothing new to find');
  assert.equal(n.fleets, 4);
  const end = endTurn(game);
  assert.deepEqual(end.find((e) => e.type === 'raid'), { type: 'raid', cell: n.cell, target: land, civ: 0, n: 3 });
});

test('a raid hits the weakest stack of the civ whose turn ends, inside the territory', () => {
  const game = nboard();
  const N = at(game, 0, 7);
  const inner = nbrs(game, N)[0];
  const [a, c, e] = cellsAt(game, N, 2);
  const outside = cellsAt(game, N, 3)[0];
  game.stacks = [
    { owner: 0, cell: a, fleets: 2, ready: 2, idle: 2, relic: -1 },       // the weakest in the territory, though not the nearest
    { owner: 0, cell: inner, fleets: 3, ready: 3, idle: 3, relic: -1 },   // nearer, but stronger
    { owner: 0, cell: c, fleets: 4, ready: 4, idle: 4, relic: -1 },
    { owner: 0, cell: outside, fleets: 1, ready: 1, idle: 1, relic: -1 }, // weaker still, but outside
    { owner: 1, cell: e, fleets: 1, ready: 1, idle: 1, relic: -1 },       // the rival's: not raided on civ 0's turn
  ];
  place(game, N, { fleets: 6, seen: 3 });
  rig(game, Array(40).fill(1));
  const ev = endTurn(game);
  const raids = ev.filter((x) => x.type === 'raid');
  assert.equal(raids.length, 1);
  assert.equal(raids[0].target, a, 'the weakest stack, not the nearest');
  assert.equal(raids[0].civ, 0);
  assert.ok(ev.some((x) => x.type === 'combat' && x.attacker === -1 && x.defender === 0 && x.cell === a));
});

test('raiders sent are all but 1 of the garrison; survivors return to it', () => {
  const game = nboard();
  const n = place(game, at(game, 0, 7), { fleets: 5, seen: 3 });
  const { land } = route(game, n.cell, 2);
  game.stacks = [{ owner: 0, cell: land, fleets: 1, ready: 1, idle: 1, relic: -1 }];
  rig(game, [1, 1, 1, 1]);  // raiders hit for max(1, 4/10) = 1; the lone fleet hits for 1: it dies, 3 raiders live
  const ev = endTurn(game);
  const raid = ev.find((e) => e.type === 'raid');
  assert.ok(raid, 'a raid');
  assert.equal(raid.n, 4, 'garrison - 1 sent');
  const combat = ev.find((e) => e.type === 'combat');
  assert.ok(combat);
  assert.equal(combat.attacker, -1);
  assert.deepEqual(combat.before, [4, 1]);
  assert.deepEqual(combat.after, [3, 0]);
  assert.equal(sim.stackAt(game, 0, land), null, 'the raided stack is gone');
  assert.equal(n.fleets, 1 + 3, 'the kept fleet plus the survivors');
});

test('a raid that destroys a carrier drops its relic where it stood', () => {
  const game = nboard();
  const n = place(game, at(game, 0, 7), { fleets: 5, seen: 1 });
  const { land } = route(game, n.cell, 2);
  game.relics.push({ start: land, cell: -1, held: false, seen: 1 });
  game.stacks = [{ owner: 0, cell: land, fleets: 1, ready: 1, idle: 1, relic: 0 }];
  rig(game, [1, 1, 1, 1]); // as above: the lone fleet dies
  const ev = endTurn(game);
  assert.equal(sim.stackAt(game, 0, land), null);
  assert.ok(ev.some((e) => e.type === 'drop' && e.cell === land));
  assert.deepEqual(game.relics[0], { start: land, cell: land, held: false, seen: 1 }, 'lying there, no new finder');
});

test('a neutral with fewer than raidMin fleets does not raid', () => {
  const run = (fleets, params) => {
    const game = nboard({ params });
    const n = place(game, at(game, 0, 7), { fleets, seen: 3 });
    const { land } = route(game, n.cell, 2);
    game.stacks = [{ owner: 0, cell: land, fleets: 2, ready: 2, idle: 2, relic: -1 }];
    rig(game, Array(40).fill(1));
    return endTurn(game).filter((e) => e.type === 'raid');
  };
  assert.equal(run(2, {}).length, 0, 'raidMin 3: 2 fleets stay home');
  const at3 = run(3, {});
  assert.equal(at3.length, 1, 'raidMin 3: 3 fleets raid');
  assert.equal(at3[0].n, 2);
  assert.equal(run(3, { raidMin: 4 }).length, 0, 'raidMin 4: 3 fleets stay home');
  assert.equal(run(4, { raidMin: 4 }).length, 1, 'raidMin 4: 4 fleets raid');
});

// ---------------------------------------------------------------- determinism and the CPU

/** Play a CPU-vs-CPU game, calling onAct for each action; returns the game. */
function playCpu(galaxy, seed, onAct) {
  const game = createGame({ galaxy, seed });
  const ais = [createAI(0, seed * 3 + 1, { level: 'hard' }), createAI(1, seed * 7 + 2, { level: 'hard' })];
  for (let k = 0; game.winner < 0; k++) {
    assert.ok(k < 20000, `${galaxy} seed ${seed}: the game finishes`);
    const a = ais[game.current].next(game);
    const ev = act(game, a);
    onAct(a, ev, game);
    if ('error' in ev) act(game, { kind: 'end' });
  }
  return game;
}

test('the same seed and CPUs replay to the same states with neutrals on', () => {
  for (const galaxy of SIZES) {
    const seed = 1234;
    const runOnce = () => {
      const hashes = [];
      const game = playCpu(galaxy, seed, (a, ev, g) => hashes.push(stateHash(g)));
      return { hashes, neutrals: game.neutrals };
    };
    const first = runOnce(), second = runOnce();
    assert.ok(Array.isArray(first.neutrals), `${galaxy}: the game has a neutrals list`);
    assert.ok(first.hashes.length > 0);
    assert.deepEqual(second.hashes, first.hashes, `${galaxy}: identical hash sequence`);
    assert.deepEqual(second.neutrals, first.neutrals, `${galaxy}: identical neutrals at the end`);
  }
  // and the game really did start with neutrals
  assert.equal(createGame({ seed: 1234 }).neutrals?.length, 4);
});

test('CPU smoke: a CPU-vs-CPU game with neutrals on finishes with no refused action, on each galaxy size', () => {
  for (const galaxy of SIZES) {
    for (const seed of [1, 2]) {
      assert.equal(createGame({ galaxy, seed }).neutrals?.length, 4, `${galaxy}: neutrals placed`);
      const refused = [];
      const game = playCpu(galaxy, seed, (a, ev) => { if ('error' in ev) refused.push({ a, error: ev.error }); });
      assert.deepEqual(refused, [], `${galaxy} seed ${seed}: no refused actions`);
      assert.ok(game.winner >= 0, `${galaxy} seed ${seed}: finished`);
    }
  }
});
