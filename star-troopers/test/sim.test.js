import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, resolveTurn, checkOrder, squadSizes, los, preview, stateHash, idle, spendable, blastCells,
  fireLoss, meanFireShock, blastLoss, landChance, defenceOf, FIRE_CRT, LW_CRT, inCommand, canShare, swarmsOf, blastCM,
  cellAt, startRow, VICTORY_BAND, VICTORY_SPACING, CLEAR, BROKEN, FOREST, MOUNTAIN, URBAN, LAKE, CRATER, DRAW, DEFAULTS,
  pathCost, moveCost, flyCost, halfDodge, dodgeValue, coverValue, TERRAIN_MIX, TERRAIN_NAMES, orderMoveCost, fireAim,
} from '../src/sim.js';
import { createGrid, reflect, axialToIndex, linePairs, rowOf, hexDist } from '../src/hex.js';
import { createAI, STYLES } from '../src/ai.js';

/**
 * Open 17×25 board with the given troopers (and optional terrain, hexes).
 * One-stage turns unless asked, so each resolveTurn is a whole turn, and
 * the tables' averages instead of dice unless asked, so losses are exact.
 */
function board(troopers, extra = {}, params = {}) {
  return createGame({ stages: 1, combat: 'mean', ...params }, { troopers, ...extra });
}
const C = (col, row) => cellAt(createGrid(DEFAULTS.width, DEFAULTS.height), col, row);
/** Orders: { id: partial order } -> array by id. */
function orders(game, byId) {
  return game.troopers.map((t) => (byId[t.id] ? { ...idle(), ...byId[t.id] } : null));
}
const E = (c) => c + 1; // east neighbour within a row

test('reflecting across the centre row is a symmetry of the grid', () => {
  const g = createGrid(13, 19);
  for (let i = 0; i < g.N; i++) {
    assert.equal(reflect(g, reflect(g, i)), i);
    for (let d = 0; d < 6; d++) {
      const j = g.nbr[i * 6 + d];
      const k = g.nbr[reflect(g, i) * 6 + (6 - d) % 6]; // NE<->SE, NW<->SW
      assert.equal(k, j < 0 ? -1 : reflect(g, j));
    }
  }
});

test('line of sight: a mountain between blocks, cells at either end do not', () => {
  const game = board([], { terrain: [[C(5, 9), MOUNTAIN], [C(9, 9), MOUNTAIN]] });
  assert.equal(los(game, C(3, 9), C(7, 9)), false);
  assert.equal(los(game, C(3, 9), C(7, 9), true, true), false); // even flying
  assert.equal(los(game, C(6, 9), C(9, 9)), true);   // the mountain is the far end
  assert.equal(los(game, C(3, 7), C(7, 7)), true);
});

test('line of sight: forest blocks unless both ends are flying; broken ground and lakes never block', () => {
  const game = board([], { terrain: [[C(5, 9), FOREST], [C(5, 7), BROKEN], [C(5, 5), LAKE]] });
  assert.equal(los(game, C(3, 9), C(7, 9)), false);
  assert.equal(los(game, C(3, 9), C(7, 9), true, false), false);  // flying over trees, at someone under them
  assert.equal(los(game, C(3, 9), C(7, 9), false, true), false);  // the same, the other way round
  assert.equal(los(game, C(3, 9), C(7, 9), true, true), true);
  assert.equal(los(game, C(3, 7), C(7, 7)), true);
  assert.equal(los(game, C(3, 5), C(7, 5)), true);
});

test('towns block line of sight even between flyers, and give cover 6', () => {
  const game = board([{ side: 0, cell: C(8, 9) }, { side: 1, cell: C(5, 9) }],
    { terrain: [[C(4, 9), URBAN], [C(5, 9), URBAN]] });
  assert.equal(los(game, C(3, 9), C(7, 9), true, true), false);
  assert.equal(los(game, C(8, 9), C(5, 9)), true);  // the target's own town cell doesn't block
  assert.equal(preview(game, game.troopers[0], game.troopers[1], 1).defence, 6 + 1);
});

test('cover is the original\'s terrain value, and range adds 1 per ten cells or part of ten', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], { terrain: [[C(6, 8), URBAN]] });
  // target in the open at range 4: cover 1 + range 1
  assert.equal(preview(game, game.troopers[0], game.troopers[1], 1).defence, 1 + 1);
  game.troopers[1].cell = C(6, 8);
  assert.equal(preview(game, game.troopers[0], game.troopers[1], 1).defence, 6 + 1);
  game.troopers[1].cell = C(2, 0);   // 9 cells
  assert.equal(preview(game, game.troopers[0], game.troopers[1], 1).defence, 1 + 1);
  game.troopers[1].cell = C(12, 9);  // 10 cells
  assert.equal(preview(game, game.troopers[0], game.troopers[1], 1).defence, 1 + 1);
  game.troopers[1].cell = C(12, 3);  // more than 10
  assert.equal(preview(game, game.troopers[0], game.troopers[1], 1).defence, 1 + 2);
});

test('victory hexes are buildings (urban) by default, and buildings stand alone', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const game = createGame({ seed });
    for (const v of game.victory) assert.equal(game.terrain[v.cell], URBAN);
    for (let c = 0; c < game.grid.N; c++) {
      if (game.terrain[c] !== URBAN) continue;
      const nbrs = [0, 1, 2, 3, 4, 5].map((d) => game.grid.nbr[c * 6 + d]).filter((n) => n >= 0);
      assert.ok(nbrs.every((n) => game.terrain[n] !== URBAN), `seed ${seed}: building ${c} has another next to it`);
    }
  }
});

test('generated terrain comes in the original map\'s mix, in clumps', () => {
  for (const density of ['open', 'some', 'dense']) {
    const n = [0, 0, 0, 0, 0, 0];
    let total = 0, clumpy = 0, typed = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const game = createGame({ seed, terrain: density });
      const g = game.grid;
      for (let c = 0; c < g.N; c++) {
        const t = game.terrain[c];
        n[t]++;
        total++;
        if (t === CLEAR || t === URBAN) continue;   // buildings stand alone
        typed++;
        // in a clump: at least two neighbours of the same type
        let same = 0;
        for (let d = 0; d < 6; d++) { const x = g.nbr[c * 6 + d]; if (x >= 0 && game.terrain[x] === t) same++; }
        if (same >= 2) clumpy++;
      }
    }
    const mix = TERRAIN_MIX[density];
    for (const [name, want] of Object.entries(mix)) {
      const got = (1000 * n[TERRAIN_NAMES.indexOf(name)]) / total;
      assert.ok(Math.abs(got - want) <= Math.max(10, want * 0.3), `${density} ${name}: ${got.toFixed(0)} per 1000, wanted ${want}`);
    }
    assert.ok(clumpy / typed > 0.7, `${density}: ${(100 * clumpy / typed).toFixed(0)}% of forest, broken ground, mountains and lakes in clumps`);
  }
});

test('the deployment rows are clear', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const game = createGame({ seed, terrain: 'dense' });
    const g = game.grid;
    for (let c = 0; c < g.N; c++) {
      const r = rowOf(g, c);
      if (r <= 2 || r >= g.H - 3) assert.equal(game.terrain[c], CLEAR);
    }
  }
});

test('line of sight along an edge is blocked only if both cells block', () => {
  const g = createGrid(DEFAULTS.width, DEFAULTS.height);
  const a = C(4, 8);
  const b = axialToIndex(g, g.q[a] + 1, g.r[a] + 1); // two steps, straight down an edge
  const [c1, c2] = linePairs(g, a, b)[1];
  assert.notEqual(c1, c2);
  assert.equal(los(board([], { terrain: [[c1, MOUNTAIN]] }), a, b), true);
  assert.equal(los(board([], { terrain: [[c1, MOUNTAIN], [c2, MOUNTAIN]] }), a, b), false);
});

test('line of sight is the same in both directions', () => {
  const game = createGame({ seed: 7, terrain: 'dense' });
  for (let i = 0; i < game.grid.N; i += 7) {
    for (let j = 0; j < game.grid.N; j += 11) {
      assert.equal(los(game, i, j), los(game, j, i));
      assert.equal(los(game, i, j, true, false), los(game, j, i, false, true));
      assert.equal(los(game, i, j, true, true), los(game, j, i, true, true));
    }
  }
});

test('a shot: attack is points x Aim, defence is cover + range + dodge x Aim, the loss is from the table', () => {
  // 3 points at range 4 in the open: attack 6 against 1 + 1 is +4 (5 on average), or +2 (3) if it dodges 1
  for (const [dodge, expected] of [[0, 5], [1, 3]]) {
    const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], {}, { recoverWhenHit: 0 });
    const ev = resolveTurn(game, orders(game, { 0: { target: 1, fire: 3 }, 1: { dodge } }));
    assert.equal(ev.shots[0].attack, 6);
    assert.equal(ev.shots[0].defence, 2 + 2 * dodge);
    assert.equal(game.troopers[1].shock, expected);
  }
});

test('a shot misses when attack is below defence, and the preview says so', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], { terrain: [[C(6, 9), BROKEN]] });
  // attack 2 against cover 2 + range 1 = 3
  assert.deepEqual(preview(game, game.troopers[0], game.troopers[1], 1), { attack: 2, defence: 3, shock: 0, cancel: 0 });
  const ev = resolveTurn(game, orders(game, { 0: { target: 1, fire: 1 } }));
  assert.equal(ev.shots[0].miss, true);
  assert.equal(game.troopers[1].shock, 0);
});

test('heavy weapons shoot at double Aim, and the preview agrees; their jam is plain Aim', () => {
  // 3 points at range 4 in the open: attack 12 against 1 + 1 is +10, so the +9 column (11 on average, capped by the pool)
  const game = board([{ side: 0, cell: C(2, 9), heavy: true }, { side: 1, cell: C(6, 9), heavy: true }], {}, { recoverWhenHit: 0 });
  assert.equal(fireAim(game.troopers[0]), 4);
  assert.equal(preview(game, game.troopers[0], game.troopers[1], 3).attack, 12);
  const ev = resolveTurn(game, orders(game, { 0: { target: 1, fire: 3 }, 1: { dodge: 2 } }));
  assert.equal(ev.shots[0].attack, 12);
  assert.equal(ev.shots[0].defence, 2 + 2 * 2); // the target's jam at Aim 2, not 4
  assert.equal(dodgeValue(game, game.troopers[1], 2), 4);
});

test('heavy weapons overwatch at double Aim', () => {
  const runner = () => board(
    [{ side: 0, cell: C(2, 9), heavy: true }, { side: 1, cell: C(6, 7) }],
    { terrain: [[C(4, 8), MOUNTAIN], [C(5, 8), MOUNTAIN], [C(4, 7), MOUNTAIN], [C(3, 8), MOUNTAIN]] },
  );
  const game = runner();
  const ev = resolveTurn(game, orders(game, { 0: { overwatch: 2 }, 1: { path: [C(6, 8), C(6, 9), C(6, 10)] } }));
  assert.equal(ev.shots[0].kind, 'overwatch');
  assert.equal(ev.shots[0].attack, 8);
});

test('heavy weapons never launch bombs', () => {
  const game = board([{ side: 0, cell: C(2, 9), heavy: true }, { side: 1, cell: C(6, 9) }]);
  assert.equal(checkOrder(game, game.troopers[0], { ...idle(), launch: 5, launchAt: C(6, 9) }), 'heavy weapons never launch');
  assert.equal(checkOrder(game, game.troopers[1], { ...idle(), launch: 5, launchAt: C(2, 9) }), null);
});

test('heavy0 / heavy1 put heavy weapons in Terran and Orrin squads, never on leaders, and never among the Vell', () => {
  assert.ok(createGame({ squad: 5 }).troopers.every((t) => !t.heavy)); // off by default
  const game = createGame({ squad: 5, faction0: 'terrans', faction1: 'orrin', heavy0: 1, heavy1: 2 });
  for (const side of [0, 1]) {
    const heavy = game.troopers.filter((t) => t.side === side && t.heavy);
    assert.equal(heavy.length, side ? 2 : 1);
    assert.ok(heavy.every((t) => !t.leader));
  }
  const vell = createGame({ squad: 5, faction0: 'vell', faction1: 'vell', heavy0: 1, heavy1: 1 });
  assert.ok(vell.troopers.every((t) => !t.heavy));
});

test('with heavy weapons, the CPU never plans a bomb for one', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const game = createGame({ seed, squad: 4, faction0: 'terrans', faction1: 'orrin', heavy0: 2, heavy1: 2 });
    const ais = [createAI(0, seed), createAI(1, seed + 9)];
    while (game.winner < 0 && game.turn <= 6) {
      const x = ais[0].plan(game), y = ais[1].plan(game);
      const all = game.troopers.map((t) => (t.side ? y : x)[t.id]);
      for (const t of game.troopers) if (t.heavy && all[t.id]) assert.ok(!(all[t.id].launch > 0));
      resolveTurn(game, all);
    }
  }
});

test('fire is simultaneous: a trooper that goes down still shoots', () => {
  const game = board([{ side: 0, cell: C(2, 9), faction: 'vell' }, { side: 1, cell: C(4, 9), faction: 'vell' }]);
  const ev = resolveTurn(game, orders(game, { 0: { target: 1, fire: 6 }, 1: { target: 0, fire: 6 } }));
  assert.equal(ev.downs.length, 2);
  assert.equal(game.winner, DRAW);
});

test('two troopers stepping into the same cell are both blocked', () => {
  const game = board([{ side: 0, cell: C(4, 9) }, { side: 1, cell: C(6, 9) }]);
  resolveTurn(game, orders(game, { 0: { path: [C(5, 9), C(5, 8)] }, 1: { path: [C(5, 9)] } }));
  assert.equal(game.troopers[0].cell, C(4, 9));
  assert.equal(game.troopers[1].cell, C(6, 9));
});

test('swapping is blocked, following right behind is not', () => {
  const swap = board([{ side: 0, cell: C(4, 9) }, { side: 0, cell: C(5, 9) }]);
  resolveTurn(swap, orders(swap, { 0: { path: [C(5, 9)] }, 1: { path: [C(4, 9)] } }));
  assert.deepEqual(swap.troopers.map((t) => t.cell), [C(4, 9), C(5, 9)]);

  const follow = board([{ side: 0, cell: C(4, 9) }, { side: 0, cell: C(5, 9) }]);
  resolveTurn(follow, orders(follow, { 0: { path: [C(5, 9), C(6, 9)] }, 1: { path: [C(6, 9), C(7, 9)] } }));
  assert.deepEqual(follow.troopers.map((t) => t.cell), [C(6, 9), C(7, 9)]);
});

test('overwatch shoots the first enemy to move into view, and pins it', () => {
  // A mountain hides the runner until it steps out at (6, 9).
  const game = board(
    [{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 7) }],
    { terrain: [[C(4, 8), MOUNTAIN], [C(5, 8), MOUNTAIN], [C(4, 7), MOUNTAIN], [C(3, 8), MOUNTAIN]] },
  );
  assert.equal(los(game, C(2, 9), C(6, 7)), false);
  const path = [C(6, 8), C(6, 9), C(6, 10), C(6, 11)];
  const ev = resolveTurn(game, orders(game, { 0: { overwatch: 4 }, 1: { path } }));
  assert.equal(ev.shots.length, 1);
  assert.equal(ev.shots[0].kind, 'overwatch');
  assert.ok(ev.shots[0].shock > 0);
  assert.deepEqual(ev.pinned, [1]);
  assert.ok(game.troopers[1].cell !== C(6, 11));
});

test('overwatch ignores enemies standing still and fires once per turn', () => {
  const game = board([
    { side: 0, cell: C(2, 9) },
    { side: 1, cell: C(5, 9) },               // in view, not moving
    { side: 1, cell: C(5, 11) },
    { side: 1, cell: C(7, 11) },
  ]);
  const ev = resolveTurn(game, orders(game, {
    0: { overwatch: 2 },
    2: { path: [C(5, 12), C(5, 13)] },
    3: { path: [C(7, 12), C(7, 13)] },
  }));
  const ow = ev.shots.filter((s) => s.kind === 'overwatch');
  assert.equal(ow.length, 1);
  assert.notEqual(ow[0].to, 1);
});

test('only troopers that were not hit recover (rule 6.31)', () => {
  const game = board([
    { side: 0, cell: C(2, 9), shock: 4 },
    { side: 1, cell: C(6, 9), shock: 4 },
  ]);
  resolveTurn(game, orders(game, { 0: { target: 1, fire: 2 } }));
  assert.equal(game.troopers[0].shock, 1);      // Terrans recovers 3
  assert.equal(game.troopers[1].shock, 4 + 3);  // attack 4 against 2: +2, 3 on average
});

test('the recoverWhenHit knob lets troopers recover even when hit', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9), shock: 4 }], {}, { recoverWhenHit: 1 });
  resolveTurn(game, orders(game, { 0: { target: 1, fire: 2 } }));
  assert.equal(game.troopers[1].shock, 4 + 3 - 3);
});

test('dug in gives +1 defence until the trooper leaves its zone, even if it comes back', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 2), dugIn: true }]);
  const t = game.troopers[1];
  const dug = preview(game, game.troopers[0], t, 4).defence;
  t.dugIn = false;
  assert.equal(preview(game, game.troopers[0], t, 4).defence, dug - 1);
  t.dugIn = true;
  resolveTurn(game, orders(game, { 1: { path: [C(6, 3), C(6, 2)] } }));
  assert.equal(t.cell, C(6, 2));
  assert.equal(t.dugIn, false);
});

test('victory hexes: taken unless an enemy is adjacent, and they stay taken', () => {
  const hex = C(6, 9);
  const game = board(
    [{ side: 0, cell: hex }, { side: 1, cell: E(hex) }, { side: 1, cell: C(2, 2) }],
    // two more hexes far away, so taking this one doesn't end the game
    { victory: [{ cell: hex, owner: -1 }, { cell: C(0, 0), owner: -1 }, { cell: C(12, 18), owner: -1 }] },
  );
  resolveTurn(game, orders(game, {}));
  assert.equal(game.victory[0].owner, -1);    // contested
  resolveTurn(game, orders(game, { 1: { path: [E(E(hex))] } }));
  assert.equal(game.victory[0].owner, 0);
  resolveTurn(game, orders(game, { 0: { path: [C(6, 10)] }, 1: { path: [E(E(E(hex)))] } }));
  assert.equal(game.victory[0].owner, 0);     // sticky
});

test('Meeting: holding all three hexes wins; at the limit more hexes wins', () => {
  const hexes = [C(2, 9), C(6, 9), C(10, 9)];
  const game = board(
    [{ side: 0, cell: hexes[0] }, { side: 0, cell: hexes[1] }, { side: 0, cell: hexes[2] }, { side: 1, cell: C(6, 2) }],
    { victory: hexes.map((cell) => ({ cell, owner: -1 })) },
  );
  resolveTurn(game, orders(game, {}));
  assert.equal(game.winner, 0);

  const late = board(
    [{ side: 0, cell: hexes[0] }, { side: 1, cell: C(6, 2) }],
    { victory: hexes.map((cell) => ({ cell, owner: -1 })) },
    { turnLimit: 1 },
  );
  resolveTurn(late, orders(late, {}));
  assert.equal(late.winner, 0);

  const even = board([{ side: 0, cell: C(6, 15) }, { side: 1, cell: C(6, 2) }],
    { victory: hexes.map((cell) => ({ cell, owner: -1 })) }, { turnLimit: 1 });
  resolveTurn(even, orders(even, {}));
  assert.equal(even.winner, DRAW);
});

test('Assault: the attacker wins on holding two hexes, the defender at the limit', () => {
  const hexes = [C(2, 4), C(6, 4), C(10, 4)];
  const params = { scenario: 'assault', attacker: 0, turnLimit: 2 };
  const game = board(
    [{ side: 0, cell: hexes[0] }, { side: 0, cell: hexes[1] }, { side: 1, cell: C(10, 1) }],
    { victory: hexes.map((cell) => ({ cell, owner: 1 })) }, params,
  );
  resolveTurn(game, orders(game, {}));
  assert.equal(game.winner, 0);

  const held = board([{ side: 0, cell: C(6, 15) }, { side: 1, cell: C(10, 1) }],
    { victory: hexes.map((cell) => ({ cell, owner: 1 })) }, params);
  resolveTurn(held, orders(held, {}));
  assert.equal(held.winner, -1);
  resolveTurn(held, orders(held, {}));
  assert.equal(held.winner, 1);
});

test('orders are checked: points, paths, heights, sight and the shot cap', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }],
    { terrain: [[C(3, 10), URBAN], [C(4, 9), MOUNTAIN]] }, { maxShot: 6 });
  const t = game.troopers[0];
  assert.equal(checkOrder(game, t, { ...idle(), dodge: 9 }), null);
  assert.equal(checkOrder(game, t, { ...idle(), dodge: 10 }), 'not enough points');
  assert.equal(checkOrder(game, t, { ...idle(), path: [C(3, 10)], dodge: 3 }), null);  // walking into town: 6
  assert.equal(checkOrder(game, t, { ...idle(), path: [C(3, 10)], dodge: 4 }), 'not enough points');
  assert.equal(checkOrder(game, t, { ...idle(), path: [C(4, 7)] }), 'illegal path'); // not adjacent
  assert.equal(checkOrder(game, t, { ...idle(), path: [C(4, 7)], air: true }), 'illegal path');
  assert.equal(checkOrder(game, t, /** @type {any} */ ({ ...idle(), air: 1 })), 'bad height');
  assert.equal(checkOrder(game, t, { ...idle(), target: 1, fire: 2 }), 'no line of sight');
  const open = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], {}, { maxShot: 6 });
  assert.equal(checkOrder(open, open.troopers[0], { ...idle(), target: 1, fire: 7 }), 'shot too big');
  assert.throws(() => resolveTurn(game, orders(game, { 0: { dodge: 10 } })));
});

test('the maxSpend knob caps points spent per turn, not the pool', () => {
  const game = board([{ side: 0, cell: C(2, 9), faction: 'orrin' }, { side: 1, cell: C(6, 9) }], {}, { maxSpend: 9 });
  const t = game.troopers[0];
  assert.equal(checkOrder(game, t, { ...idle(), dodge: 9 }), null);
  assert.equal(checkOrder(game, t, { ...idle(), dodge: 10 }), 'not enough points');
  assert.equal(t.pool, 12);
});

test('two stages: at most 6 points a stage, and the second gets what the first left', () => {
  const two = { stages: 2 };
  const game = createGame(two, { troopers: [{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9), faction: 'orrin' }] });
  const [c, o] = game.troopers;
  assert.equal(checkOrder(game, c, { ...idle(), dodge: 7 }), 'not enough points');
  resolveTurn(game, orders(game, { 0: { dodge: 6 }, 1: { dodge: 6 } }));
  assert.equal(game.stage, 2);
  assert.equal(game.turn, 1);
  assert.equal(spendable(game, c), 3);   // Terrans: 9 - 6
  assert.equal(spendable(game, o), 6);   // Orrin: 12 - 6, capped at 6
  resolveTurn(game, orders(game, { 0: { dodge: 3 }, 1: { dodge: 6 } }));
  assert.deepEqual([game.turn, game.stage], [2, 1]);
  assert.equal(spendable(game, c), 6);   // a new game-turn
});

test('two stages: points left unspent in the second stage go into dodge; the first stage is untouched (#73)', () => {
  /** The first shot's defence when the target does nothing, at the given stage, with the knob on or off. */
  const defence = (stage, leftoverDodge) => {
    const game = createGame({ stages: 2, combat: 'mean', leftoverDodge }, { troopers: [{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }] });
    if (stage === 2) resolveTurn(game, orders(game, {})); // everyone idle: nothing spent, so 6 left (9 - 0, capped at 6)
    assert.equal(game.stage, stage);
    const ev = resolveTurn(game, orders(game, { 0: { target: 1, fire: 3 } }));
    return { game, shot: ev.shots[0] };
  };
  const stage1On = defence(1, 1), stage1Off = defence(1, 0);
  assert.equal(stage1On.shot.defence, stage1Off.shot.defence, 'stage 1: leftovers carry over, so nothing is dodged for free');
  const on = defence(2, 1), off = defence(2, 0);
  const target = on.game.troopers[1];
  assert.equal(on.shot.defence - off.shot.defence, dodgeValue(on.game, target, 6, halfDodge(target, null)), 'stage 2: the target\'s 6 unspent points count as dodge');
  assert.ok(on.shot.defence > off.shot.defence);
});

test('two stages: leftover dodge adds only what the orders leave, and not on a swarm shot (#73)', () => {
  const mk = (leftoverDodge) => createGame({ stages: 2, combat: 'mean', leftoverDodge }, { troopers: [{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }] });
  const play = (leftoverDodge, targetOrder) => {
    const game = mk(leftoverDodge);
    resolveTurn(game, orders(game, {}));
    return resolveTurn(game, orders(game, { 0: { target: 1, fire: 3 }, 1: targetOrder })).shots[0].defence;
  };
  // A target that spends all 6 itself defends the same either way: nothing is left to add.
  assert.equal(play(1, { dodge: 6 }), play(0, { dodge: 6 }));
  // One that dodges 2 and leaves 4 over gets all 6 points of dodge with the knob on.
  assert.equal(play(1, { dodge: 2 }), play(0, { dodge: 6 }));
});

test('two stages: a trooper in a swarm shot gets no automatic jam (#73)', () => {
  const { a, b, c } = TRI;
  /** The defence of swarm member 0 against a return shot in stage 2, as its swarm pools a shot at trooper 3. */
  const defence = (leftoverDodge) => {
    const g = board([
      { side: 0, cell: a, faction: V, air: true }, { side: 0, cell: b, faction: V, air: true }, { side: 0, cell: c, faction: V, air: true },
      { side: 1, cell: C(6, 15) },
    ], {}, { ...SW, stages: 2, leftoverDodge });
    resolveTurn(g, orders(g, {})); // stage 1: nothing spent, so the whole 6 is left for stage 2
    const shot = { target: 3, fire: 2, swarmLead: 0 };
    const ev = resolveTurn(g, orders(g, { 0: shot, 1: shot, 2: shot, 3: { target: 0, fire: 3 } }));
    return ev.shots.find((x) => x.to === 0)?.defence;
  };
  assert.ok(defence(0) > 0);
  assert.equal(defence(1), defence(0), 'the swarm shooters keep their leftovers unspent, so their defence is the same');
});

test('two stages: the turn limit counts game-turns, and recovery happens each stage', () => {
  const game = createGame({ stages: 2, turnLimit: 1 }, {
    troopers: [{ side: 0, cell: C(6, 15), shock: 6 }, { side: 1, cell: C(6, 2) }],
    victory: [{ cell: C(6, 9), owner: -1 }, { cell: C(2, 9), owner: -1 }, { cell: C(10, 9), owner: -1 }],
  });
  resolveTurn(game, orders(game, {}));
  assert.equal(game.winner, -1);                 // only stage 1 of turn 1
  assert.equal(game.troopers[0].shock, 3);
  resolveTurn(game, orders(game, {}));
  assert.equal(game.winner, DRAW);               // end of turn 1, nobody holds anything
  assert.equal(game.troopers[0].shock, 0);
});

test('a guided bomb that lands: 30 on the hex, 15 next door, 5 two away, friends included', () => {
  const game = board([
    { side: 0, cell: C(2, 9) },            // launcher
    { side: 1, cell: C(6, 9), faction: 'vell' }, // aimed at: 30 to 1, 8 on average: down
    { side: 1, cell: C(7, 9) },            // adjacent: 15 to 1, 3
    { side: 1, cell: C(8, 9) },            // two away: 5 to 1, 1
    { side: 0, cell: C(5, 9) },            // a friend, adjacent: 3
  ]);
  const ev = resolveTurn(game, orders(game, { 0: { launch: 5, launchAt: C(6, 9) } }));
  assert.deepEqual(ev.launches, [{ from: 0, aimed: C(6, 9), landed: C(6, 9), sd: 10 - 1, die: 0 }]);
  assert.equal(game.troopers[1].down, true);
  assert.deepEqual([2, 3, 4].map((i) => game.troopers[i].shock), [3, 1, 3]);
});

test('a direct hit in the open is 30 to 1, the table\'s top column (26 and up)', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }, { side: 1, cell: C(8, 9) }]);
  resolveTurn(game, orders(game, { 0: { launch: 5, launchAt: C(6, 9) } }));
  assert.equal(game.troopers[1].shock, 8);   // the 26+ column's average
  assert.equal(game.troopers[2].shock, 1);   // 5 to 1: the 1-5 column
});

test('blasts are shielded by forest and towns, and a direct hit in a town is only 5 to 1', () => {
  const game = board([], { terrain: [[C(7, 9), URBAN], [C(5, 9), FOREST]] });
  const reach = blastCells(game, C(6, 9)).map((b) => b.cell);
  assert.ok(!reach.includes(C(7, 9)) && !reach.includes(C(5, 9)));
  const hit = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], { terrain: [[C(6, 9), URBAN]] });
  resolveTurn(hit, orders(hit, { 0: { launch: 5, launchAt: C(6, 9) } }));
  assert.equal(hit.troopers[1].shock, 1);
});

test('bombs go off after movement, so a target that moves away escapes', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }]);
  resolveTurn(game, orders(game, { 0: { launch: 5, launchAt: C(6, 9) }, 1: { path: [C(6, 8), C(6, 7), C(6, 6)] } }));
  assert.equal(game.troopers[1].shock, 0);
});

test('craters (off by default): a bomb leaves one on clear, broken and forest ground, but not on mountain, town or lake', () => {
  const bomb = (at, terrain, params = {}) => {
    const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: at }], { terrain: terrain ? [[at, terrain]] : [] }, params);
    const ev = resolveTurn(game, orders(game, { 0: { launch: 5, launchAt: at } }));
    return { game, ev, at };
  };
  const off = bomb(C(6, 9), CLEAR);
  assert.equal(off.game.terrain[off.at], CLEAR);
  assert.deepEqual(off.ev.craters, []);
  for (const t of [CLEAR, BROKEN, FOREST]) {
    const { game, ev, at } = bomb(C(6, 9), t, { craters: 1 });
    assert.equal(game.terrain[at], CRATER, TERRAIN_NAMES[t]);
    assert.deepEqual(ev.craters, [at]);
  }
  for (const t of [MOUNTAIN, URBAN, LAKE]) {
    const { game, ev, at } = bomb(C(6, 9), t, { craters: 1 });
    assert.equal(game.terrain[at], t, TERRAIN_NAMES[t]);
    assert.deepEqual(ev.craters, []);
  }
});

test('a crater has a lake\'s terrain values, and the hit that makes it is worked out on the old ground', () => {
  const { game, at } = (() => {
    const g = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], {}, { craters: 1 });
    resolveTurn(g, orders(g, { 0: { launch: 5, launchAt: C(6, 9) } }));
    return { game: g, at: C(6, 9) };
  })();
  assert.equal(game.troopers[1].shock, 8);                       // 30 to 1 on clear ground, as with no craters
  assert.equal(coverValue(game, at), 2);                         // now 2 on the ground
  assert.equal(coverValue(game, at, true), 1);                   // and 1 flying
  assert.equal(pathCost(game, C(5, 9), [at]), 2);                // walking in costs 2
  assert.ok(los(game, C(2, 9), C(9, 9)));                        // and it doesn't block sight
});

test('a bomb on a crater leaves it, one crater however many bombs land there', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 0, cell: C(2, 10) }, { side: 1, cell: C(6, 9) }], {}, { craters: 1 });
  const ev = resolveTurn(game, orders(game, { 0: { launch: 5, launchAt: C(6, 9) }, 1: { launch: 5, launchAt: C(6, 9) } }));
  assert.equal(ev.launches.length, 2);
  assert.deepEqual(ev.craters, [C(6, 9)]);
});

test('launch orders are checked, and a blast counts as being hit (no recovery)', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(8, 9), shock: 2 }]);
  const t = game.troopers[0];
  assert.equal(checkOrder(game, t, { ...idle(), launch: 2, launchAt: C(6, 9) }), 'launch too small');
  assert.equal(checkOrder(game, t, { ...idle(), launch: 6, launchAt: C(6, 9), dodge: 4 }), 'not enough points');
  assert.equal(checkOrder(game, t, { ...idle(), launch: 3, launchAt: -1 }), 'bad launch target');
  resolveTurn(game, orders(game, { 0: { launch: 5, launchAt: C(6, 9) } }));
  assert.equal(game.troopers[1].shock, 2 + 1);   // two away (5 to 1), and no recovery
});

test('bombs only scatter when the scatter differential is negative', () => {
  let scattered = 0;
  for (let seed = 1; seed <= 60; seed++) {
    // 3 points at Aim 2 = 6, against range 1 + the target's 9 dodge x 2 = 19: SD -13
    const bad = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], {}, { seed });
    const ev = resolveTurn(bad, orders(bad, { 0: { launch: 3, launchAt: C(6, 9) }, 1: { dodge: 9 } }));
    if (ev.launches[0].landed !== C(6, 9)) scattered++;
    const good = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], {}, { seed });
    assert.equal(resolveTurn(good, orders(good, { 0: { launch: 5, launchAt: C(6, 9) } })).launches[0].landed, C(6, 9));
  }
  assert.equal(scattered, 60);   // at -6 or worse the table always scatters
});

test('the 1977 fire table: averages in mean mode, a column value in dice mode, nothing under +1', () => {
  const mean = createGame({ combat: 'mean' }, { troopers: [] });
  assert.deepEqual([1, 3, 5, 9, 14].map((d) => fireLoss(mean, 10 + d, 10).shock), [1, 4, 6, 9, 9]);
  assert.deepEqual(fireLoss(mean, 10, 10), { shock: 0, miss: true, roll: 0 });
  assert.ok(Math.abs(meanFireShock({ ...DEFAULTS, combat: 'dice' }, 13, 10) - 155 / 36) < 1e-9);
  const dice = createGame({ combat: 'dice', seed: 3 }, { troopers: [] });
  const column = new Set(FIRE_CRT.map((row) => row[2]));
  for (let i = 0; i < 50; i++) assert.ok(column.has(fireLoss(dice, 13, 10).shock));
});

test('the 1977 launched weapons table: odds against the terrain value', () => {
  const g = createGame({ combat: 'mean' }, { troopers: [], terrain: [[C(6, 9), URBAN]] });
  assert.equal(blastLoss(g, 30, C(2, 9)).shock, 8);   // 30 to 1 in the open: average 8.25
  assert.equal(blastLoss(g, 15, C(2, 9)).shock, 3);   // 15 to 1: average 3.2
  assert.equal(blastLoss(g, 30, C(6, 9)).shock, 1);   // 5 to 1 on a building: average 0.67
  assert.equal(blastLoss(g, 5, C(6, 9)).shock, 0);    // under 1 to 1: no effect
});

test('dice mode stuns, and a stunned trooper does not recover', () => {
  let stuns = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9), shock: 2 }],
      { terrain: [[C(6, 9), URBAN]] }, { combat: 'dice', seed });
    const ev = resolveTurn(game, orders(game, { 0: { launch: 6, launchAt: C(6, 9) } }));
    if (ev.stunned.includes(1)) {
      stuns++;
      assert.equal(game.troopers[1].shock, 2);  // no loss, but no recovery either
    }
  }
  assert.ok(stuns >= 8 && stuns <= 32, `stunned ${stuns} of 60, expected about 18`);   // rolls of 6 or 7: 11 in 36
});

test('the 1977 scatter table: landing chances, and scatter of up to three hexes', () => {
  assert.deepEqual([0, -1, -2, -3, -4, -5, -6, -9].map(landChance), [1, 4 / 6, 3 / 6, 2 / 6, 2 / 6, 1 / 6, 0, 0]);
  const far = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const g = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], {}, { seed });
    const ev = resolveTurn(g, orders(g, { 0: { launch: 3, launchAt: C(6, 9) }, 1: { dodge: 9 } }));
    const { landed } = ev.launches[0];
    assert.notEqual(landed, C(6, 9));                // SD -13: always scatters
    if (landed >= 0) far.add(Math.max(Math.abs(g.grid.q[landed] - g.grid.q[C(6, 9)]), Math.abs(g.grid.r[landed] - g.grid.r[C(6, 9)])));
  }
  assert.ok([...far].every((d) => d >= 1 && d <= 3));
});

test('defence: terrain value, 1 per ten hexes of range, 1 per point spent moving', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], { terrain: [[C(6, 9), FOREST]] }, {});
  const t = game.troopers[1];
  assert.equal(defenceOf(game, t, C(2, 9), null), 3 + 1);
  assert.equal(defenceOf(game, t, C(2, 9), { ...idle(), path: [C(7, 9)], moveCost: 1, dodge: 2 }), 3 + 1 + 1 + 4);
});

test('leaders: about 1 in 5 Terrans, 3 in 7 Orrin, no Vell', () => {
  const lead = (f, n) => createGame({ seed: 4, faction0: f, squad0: n }).troopers.filter((t) => t.side === 0 && t.leader).length;
  assert.deepEqual([lead('terrans', 6), lead('terrans', 10), lead('orrin', 4), lead('orrin', 7), lead('vell', 8)], [1, 2, 2, 3, 0]);
});

test('in command: terrain value plus range rating to a leader, within current points', () => {
  const game = board([
    { side: 0, cell: C(2, 2), leader: true },
    { side: 0, cell: C(2, 12) },                 // open (1) + 10 cells (2) = 3 <= 9
    { side: 0, cell: C(6, 18) },                 // building (6) + about 17 cells (4) > 9
    { side: 0, cell: C(2, 17), shock: 5 },       // open (1) + 15 cells (3) = 4 <= 4
    { side: 1, cell: C(10, 10) },                // no leader on its side
    { side: 1, cell: C(11, 10), faction: 'vell' },
  ], { terrain: [[C(6, 18), URBAN]] });
  assert.deepEqual(game.troopers.map((t) => inCommand(game, t)), [true, true, false, true, false, true]);
});

test('with command on, troopers in command fire first, and their hits cut the others\' shots', () => {
  const setup = (command) => board(
    [{ side: 0, cell: C(2, 9), faction: 'vell' }, { side: 1, cell: C(4, 9) }],  // the Terran trooper has no leader
    {}, { command },
  );
  const both = setup(0);
  let ev = resolveTurn(both, orders(both, { 0: { target: 1, fire: 6 }, 1: { target: 0, fire: 6 } }));
  assert.equal(ev.shots.length, 2);
  const cmd = setup(1);
  ev = resolveTurn(cmd, orders(cmd, { 0: { target: 1, fire: 6 }, 1: { target: 0, fire: 6 } }));
  // The Vell's shot (attack 24 against 1) takes 7, more than the 6 the Terrans had in its shot.
  assert.equal(ev.shots.length, 1);
  assert.equal(ev.shots[0].from, 0);
});

test('a trooper hit by fire still gets its launch off in the same part of the stage', () => {
  const game = board([{ side: 0, cell: C(2, 9), faction: 'vell' }, { side: 1, cell: C(4, 9) }, { side: 0, cell: C(9, 3) }]);
  const ev = resolveTurn(game, orders(game, { 0: { target: 1, fire: 6 }, 1: { launch: 3, launchAt: C(9, 3) } }));
  assert.equal(ev.launches.length, 1);
});

const V = 'vell';

test('Assault squads: the attacker fields at least 1.2x the defender\'s value', () => {
  const a = { ...DEFAULTS, scenario: 'assault', attacker: 0 };
  assert.deepEqual(squadSizes({ ...a }), [5, 4]);                                         // 70 vs 56
  assert.deepEqual(squadSizes({ ...a, faction0: 'orrin' }), [5, 4]);                      // 75 vs 56
  assert.deepEqual(squadSizes({ ...a, faction0: 'vell', faction1: 'orrin' }), [6, 4]);    // 84 vs 60
  assert.deepEqual(squadSizes({ ...a, attacker: 1, faction0: 'orrin' }), [4, 6]);         // 84 vs 60 (70 < 72)
  assert.deepEqual(squadSizes({ ...DEFAULTS }), [4, 4]);
});

test('squad0 and squad1 set each side\'s squad size in Meeting', () => {
  assert.deepEqual(squadSizes({ ...DEFAULTS, squad0: 6, squad1: 3 }), [6, 3]);
  const game = createGame({ seed: 2, squad0: 6, squad1: 3 });
  assert.deepEqual([0, 1].map((s) => game.troopers.filter((t) => t.side === s).length), [6, 3]);
});

test('generated Meeting maps are mirror images top to bottom', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const game = createGame({ seed, terrain: 'dense' });
    const g = game.grid;
    for (let i = 0; i < g.N; i++) assert.equal(game.terrain[i], game.terrain[reflect(g, i)]);
    const [s0, s1] = [0, 1].map((s) => game.troopers.filter((t) => t.side === s).map((t) => t.cell));
    assert.deepEqual(s1, s0.map((c) => reflect(g, c)));
    const v = game.victory.map((x) => x.cell);
    assert.deepEqual(v.map((c) => reflect(g, c)).sort((x, y) => x - y), v.slice().sort((x, y) => x - y));
  }
});

test('mirror: 0 (tuning) grows terrain over the whole field, in the same mix; hexes stay mirrored unless mirrorHexes: 0', () => {
  assert.equal(DEFAULTS.mirror, 1);
  assert.equal(DEFAULTS.mirrorHexes, 1);
  const n = [0, 0, 0, 0, 0, 0];
  let total = 0, asymmetric = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const game = createGame({ seed, mirror: 0 });
    const g = game.grid;
    let differs = false;
    for (let c = 0; c < g.N; c++) {
      n[game.terrain[c]]++;
      total++;
      if (game.terrain[c] !== game.terrain[reflect(g, c)]) differs = true;
      const r = rowOf(g, c);
      if (r < 3 || r > g.H - 4) assert.equal(game.terrain[c], CLEAR, 'deployment rows stay clear');
    }
    if (differs) asymmetric++;
    const v = game.victory.map((x) => x.cell);
    assert.deepEqual(v.map((c) => reflect(g, c)).sort((x, y) => x - y), v.slice().sort((x, y) => x - y));
    for (const c of v) assert.equal(game.terrain[c], URBAN);
  }
  assert.equal(asymmetric, 60);
  const mix = TERRAIN_MIX.some;
  for (const [type, key] of [[FOREST, 'forest'], [BROKEN, 'broken'], [MOUNTAIN, 'mountain']]) {
    const share = (1000 * n[type]) / total;
    assert.ok(Math.abs(share - mix[key]) <= 0.3 * mix[key], `${key}: ${share.toFixed(0)} per 1000, want ${mix[key]}`);
  }
  let mirrored = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const game = createGame({ seed, mirror: 0, mirrorHexes: 0 });
    const g = game.grid;
    const v = game.victory.map((x) => x.cell);
    const mid = (g.H - 1) >> 1;
    if (v.map((c) => reflect(g, c)).sort((x, y) => x - y).join() === v.slice().sort((x, y) => x - y).join()) mirrored++;
    for (const c of v) {
      assert.ok(Math.abs(rowOf(g, c) - mid) <= VICTORY_BAND);
      assert.equal(game.terrain[c], URBAN);
      for (const d of v) if (d !== c) assert.ok(hexDist(g, c, d) >= VICTORY_SPACING);
    }
  }
  assert.ok(mirrored < 4, `${mirrored} of 40 happened to be mirror images`);
});

test('troopers start one row in from their own edge', () => {
  const game = createGame({ seed: 7 });
  const g = game.grid;
  for (const t of game.troopers) assert.equal(rowOf(g, t.cell), t.side === 0 ? g.H - 2 : 1);
  assert.equal(startRow(g, 0), g.H - 2);
  assert.equal(startRow(g, 1), 1);
});

test('Meeting victory hexes are random but keep the map a mirror image', () => {
  const layouts = new Set();
  let lines = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const game = createGame({ seed, terrain: 'some' });
    const g = game.grid;
    const cells = game.victory.map((v) => v.cell);
    layouts.add(cells.join());
    const mid = (g.H - 1) >> 1;
    // the set is its own mirror image: one centre hex and a pair, or three centre hexes
    assert.deepEqual(cells.map((c) => reflect(g, c)).sort((x, y) => x - y), cells.slice().sort((x, y) => x - y), `seed ${seed}`);
    if (cells.every((c) => rowOf(g, c) === mid)) lines++;
    for (const c of cells) {
      assert.ok(Math.abs(rowOf(g, c) - mid) <= VICTORY_BAND);
      assert.notEqual(Math.abs(rowOf(g, c) - mid), 1);
      assert.equal(game.terrain[c], URBAN);
      for (const d of cells) if (d !== c) assert.ok(hexDist(g, c, d) >= VICTORY_SPACING);
    }
    assert.ok(game.victory.every((v) => v.owner === -1));
  }
  assert.ok(layouts.size > 60, `${layouts.size} different layouts`);
  assert.ok(lines > 5 && lines < 40, `${lines} all on the centre row`);
});

test('Assault defenders start dug in and owning the hexes', () => {
  const game = createGame({ seed: 3, scenario: 'assault', attacker: 0 });
  assert.ok(game.victory.every((v) => v.owner === 1));
  assert.ok(game.troopers.filter((t) => t.side === 1).every((t) => t.dugIn));
  assert.ok(game.troopers.filter((t) => t.side === 0).every((t) => !t.dugIn));
});

/** Plays a whole CPU-vs-CPU game, returning the game. */
function playOut(params, seeds) {
  const game = createGame(params);
  const ais = [createAI(0, seeds[0]), createAI(1, seeds[1])];
  const trace = [];
  while (game.winner < 0) {
    const a = ais[0].plan(game), b = ais[1].plan(game);
    for (const t of game.troopers) {
      const o = (t.side === 0 ? a : b)[t.id];
      if (o) assert.equal(checkOrder(game, t, o), null);
    }
    resolveTurn(game, game.troopers.map((t) => (t.side === 0 ? a : b)[t.id]));
    trace.push(game.troopers.map((t) => [t.cell, t.shock, t.down]));
  }
  return { game, trace };
}

test('same seeds, same game; and the CPU only gives legal orders', () => {
  for (const scenario of ['meeting', 'assault']) {
    const x = playOut({ seed: 42, scenario }, [5, 6]).game;
    const y = playOut({ seed: 42, scenario }, [5, 6]).game;
    assert.equal(stateHash(x), stateHash(y));
  }
});

test('no side advantage: identical CPUs on a mirrored map play mirror-image games', () => {
  // Without bombs: a scattering bomb picks its direction at random, so with
  // them on, the two sides' games stop being exact mirror images by chance.
  for (const seed of [11, 12, 13]) {
    // And on the tables' averages: dice would differ between the sides too.
    const { game, trace } = playOut({ seed, launched: 0, combat: 'mean' }, [99, 99]);
    const g = game.grid;
    const n = game.troopers.length / 2;
    for (const turn of trace) {
      for (let i = 0; i < n; i++) {
        const [c0, s0, d0] = turn[i], [c1, s1, d1] = turn[i + n];
        assert.equal(c1, reflect(g, c0));
        assert.equal(s1, s0);
        assert.equal(d1, d0);
      }
    }
  }
});

// ---- R14: dice rolls are recorded in the events, without changing the game ----

test('R14: a dice shot that hits records its two-dice roll, and the shock is that row of the table', () => {
  const rolls = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    // 6 points at Aim 2 = 12 against open ground (1) at range 4 (1): differential +10, column +9
    const g = board([{ side: 0, cell: C(6, 12) }, { side: 1, cell: C(6, 8) }], {}, { combat: 'dice', seed });
    const ev = resolveTurn(g, orders(g, { 0: { target: 1, fire: 6 } }));
    const shot = ev.shots[0];
    assert.ok(Number.isInteger(shot.roll) && shot.roll >= 2 && shot.roll <= 12, `roll ${shot.roll}`);
    assert.equal(shot.shock, FIRE_CRT[shot.roll - 2][8]);
    rolls.add(shot.roll);
  }
  assert.ok(rolls.size > 3);
});

test('R14: no dice, no roll: a miss under dice, and any shot on the averages, record roll 0', () => {
  // 1 point at Aim 2 = 2 against open (1) + range (1) + 3 dodge at Aim 2 (6): a miss
  const miss = board([{ side: 0, cell: C(6, 12) }, { side: 1, cell: C(6, 8) }], {}, { combat: 'dice' });
  const ev = resolveTurn(miss, orders(miss, { 0: { target: 1, fire: 1 }, 1: { dodge: 3 } }));
  assert.equal(ev.shots[0].miss, true);
  assert.equal(ev.shots[0].roll, 0);
  const mean = board([{ side: 0, cell: C(6, 12) }, { side: 1, cell: C(6, 8) }]);
  assert.equal(resolveTurn(mean, orders(mean, { 0: { target: 1, fire: 6 } })).shots[0].roll, 0);
});

// ---- #281: the dice seed, apart from the map seed ----

test('#281: one map seed rolls differently under different dice seeds', () => {
  const roll = (params) => {
    const g = board([{ side: 0, cell: C(6, 12) }, { side: 1, cell: C(6, 8) }], {}, { combat: 'dice', ...params });
    return resolveTurn(g, orders(g, { 0: { target: 1, fire: 6 } })).shots[0].roll;
  };
  const byDice = new Set();
  for (let dice = 0; dice < 40; dice++) byDice.add(roll({ seed: 7, dice }));
  assert.ok(byDice.size > 3, 'one map seed, many dice seeds: many rolls');
});

test('#281: the map comes from the map seed alone, whatever the dice seed', () => {
  for (const mirror of [1, 0]) {
    for (let seed = 1; seed <= 10; seed++) {
      const a = createGame({ seed, mirror, dice: 11 });
      const b = createGame({ seed, mirror, dice: 900 + seed });
      assert.deepEqual(a.terrain, b.terrain, `terrain, seed ${seed}`);
      assert.deepEqual(a.victory, b.victory, `victory, seed ${seed}`);
      assert.deepEqual(a.troopers.map((t) => t.cell), b.troopers.map((t) => t.cell), `deployment, seed ${seed}`);
      assert.notEqual(a.rng.state(), b.rng.state(), `dice, seed ${seed}`);
      assert.equal(stateHash(createGame({ seed, mirror, dice: 11 })), stateHash(a), 'same seeds, same game');
    }
  }
});

test('R14: blast shots record their roll and whether they stunned', () => {
  let stuns = 0;
  for (let seed = 1; seed <= 80; seed++) {
    // a direct hit in forest (terrain 3): 30 / 3 = 10 to 1, column 6-10
    const g = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], { terrain: [[C(6, 9), FOREST]] }, { combat: 'dice', seed });
    const ev = resolveTurn(g, orders(g, { 0: { launch: 5, launchAt: C(6, 9) } }));
    const shot = ev.shots.find((s) => s.kind === 'blast' && s.to === 1);
    assert.ok(shot && shot.roll >= 2 && shot.roll <= 12);
    const cell = LW_CRT[shot.roll - 2][1];
    assert.equal(shot.stun, cell === -1);
    assert.equal(shot.shock, cell === -1 ? 0 : cell);
    assert.equal(ev.stunned.includes(1), shot.stun);
    if (shot.stun) stuns++;
  }
  assert.ok(stuns > 0);
});

test('R14: a launch records its scatter die: 1-6 when it needed a roll, 0 when it could not miss', () => {
  const dice = new Set();
  for (let seed = 1; seed <= 30; seed++) {
    const bad = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], {}, { seed });
    const ev = resolveTurn(bad, orders(bad, { 0: { launch: 3, launchAt: C(6, 9) }, 1: { dodge: 9 } }));
    assert.ok(ev.launches[0].sd < 0);
    assert.ok(ev.launches[0].die >= 1 && ev.launches[0].die <= 6);
    dice.add(ev.launches[0].die);
    const good = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], {}, { seed });
    assert.equal(resolveTurn(good, orders(good, { 0: { launch: 5, launchAt: C(6, 9) } })).launches[0].die, 0);
  }
  assert.ok(dice.size > 2);
});

test('R14: recording rolls changes nothing: a seeded CPU game ends in the same state as before', () => {
  const g = createGame({ combat: 'dice', command: 1, faction0: 'terrans', squad0: 6, faction1: 'vell', squad1: 6, swarm: 1, seed: 4242, startAir: 0 });   // startAir: 0 replays the recorded game
  const ais = [createAI(0, 1, { style: false, swarmPlan: 0 }), createAI(1, 2, { style: false, swarmPlan: 0 })];   // the CPU before faction styles and the swarm planner: this checks the dice, not the CPU
  for (let n = 0; n < 9 && g.winner < 0; n++) {
    const o = [];
    for (const ai of ais) ai.plan(g).forEach((x, i) => { if (x) o[i] = x; });
    resolveTurn(g, o);
  }
  assert.equal(stateHash(g), 344497721); // recorded before the change (re-recorded when maps got random victory hexes, when the CPU began judging by the rules, for terrain and flight, and when swarms stopped stacking, #100)
});

test('the preview\'s cancelling dodge: under the tables a shot needs +1 to hurt', () => {
  // Terran (Aim 2) at a Terran in the open 4 cells away: original defence 1 + 1 = 2.
  const dice = board([{ side: 0, cell: C(6, 12) }, { side: 1, cell: C(6, 8) }], {}, { combat: 'dice' });
  const [a, b] = dice.troopers;
  assert.equal(preview(dice, a, b, 1).cancel, 0);   // 2 against 2: already no loss
  assert.equal(preview(dice, a, b, 3).cancel, 2);   // 6 against 2: dodge 2 makes it 6 against 6
  assert.equal(preview(dice, a, b, 2).cancel, 1);   // 4 against 2: dodge 1 is enough
});

// ---- Terrain and flight ----

test('walking costs the terrain value of each cell entered (rule 8.11)', () => {
  const game = board([], { terrain: [[C(3, 9), BROKEN], [C(4, 9), FOREST], [C(5, 9), MOUNTAIN], [C(6, 9), URBAN], [C(7, 9), LAKE]] });
  assert.equal(pathCost(game, C(2, 9), [C(3, 9), C(4, 9), C(5, 9), C(6, 9), C(7, 9), C(8, 9)]), 2 + 3 + 6 + 6 + 2 + 1);
});

test('flying: 3 to take off, half a point a cell rounded up whatever the terrain, landing free', () => {
  const game = board([], { terrain: [[C(3, 9), URBAN], [C(4, 9), MOUNTAIN], [C(5, 9), URBAN]] });
  const path = [C(3, 9), C(4, 9), C(5, 9)];
  assert.equal(moveCost(game, C(2, 9), false, path, true), 3 + 2);   // take off and fly 3
  assert.equal(moveCost(game, C(2, 9), true, path, true), 2);        // fly 3
  assert.equal(moveCost(game, C(2, 9), true, path, false), 2);       // fly 3 and land
  assert.equal(moveCost(game, C(2, 9), true, path.slice(0, 2), true), 1);
  assert.equal(moveCost(game, C(2, 9), false, [], true), 3);         // take off in place
  assert.equal(moveCost(game, C(2, 9), true, [], false), 0);         // land in place
  assert.equal(moveCost(game, C(2, 9), false, path, false), 6 + 6 + 6); // walking
  assert.equal(flyCost(game.params, 12, false), 6);                  // a stage carries a flyer 12 cells
});

test('a trooper flies, stays up and lands as plotted, and the events say when', () => {
  const game = board([{ side: 0, cell: C(2, 15) }, { side: 1, cell: C(14, 1) }]);
  const t = game.troopers[0];
  let ev = resolveTurn(game, orders(game, { 0: { path: [C(2, 14), C(2, 13)], air: true } }));
  assert.equal(t.air, true);
  assert.deepEqual(ev.takeoffs, [0]);
  assert.deepEqual(ev.heights, []);
  assert.equal(t.cell, C(2, 13));
  ev = resolveTurn(game, orders(game, { 0: { path: [C(2, 12), C(2, 11)] } }));   // no height given: stays up
  assert.equal(t.air, true);
  assert.equal(t.spent, 0);   // one-stage turns
  ev = resolveTurn(game, orders(game, { 0: { path: [C(2, 10)], air: false } }));
  assert.equal(t.air, false);
  assert.deepEqual(ev.heights, [{ id: 0, air: false }]);
  ev = resolveTurn(game, orders(game, { 0: { air: true } }));                    // take off in place
  assert.equal(t.air, true);
  assert.deepEqual(ev.heights, [{ id: 0, air: true }]);
});

test('one trooper per cell at either height: a flyer can\'t pass over someone', () => {
  const game = board([{ side: 0, cell: C(4, 9), air: true }, { side: 1, cell: C(5, 9) }]);
  resolveTurn(game, orders(game, { 0: { path: [C(5, 9), C(6, 9)] } }));
  assert.equal(game.troopers[0].cell, C(4, 9));
});

test('a pinned flyer stays in the air, though it plotted a landing', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 5), air: true }]);
  const ev = resolveTurn(game, orders(game, { 0: { overwatch: 6 }, 1: { path: [C(6, 6), C(6, 7), C(6, 8)], air: false } }));
  assert.deepEqual(ev.pinned, [1]);
  assert.equal(game.troopers[1].air, true);
});

test('defence in the air is the cell\'s terrain value, except a lake, which is 1 (rules 8.22, 12.42)', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9) }], { terrain: [[C(6, 9), LAKE], [C(6, 8), FOREST]] });
  const t = game.troopers[1];
  assert.equal(defenceOf(game, t, C(2, 9), null), 2 + 1);
  t.air = true;
  assert.equal(defenceOf(game, t, C(2, 9), null), 1 + 1);
  t.cell = C(6, 8);
  assert.equal(coverValue(game, t.cell, true), 3);
});

test('taking off counts as movement for the movement effect (rule 8.0)', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9), faction: 'vell' }]);
  const t = game.troopers[1];
  // a Vell taking off in place: +3 for the take-off; its dodge in the air is full
  assert.equal(defenceOf(game, t, C(2, 9), { ...idle(), air: true, dodge: 1 }), 1 + 1 + 3 + 4 / 2);
  // ...but it spends the fire phase on the ground, so its dodge is halved this stage
  assert.equal(halfDodge(t, { ...idle(), air: true }), true);
  t.air = true;
  assert.equal(halfDodge(t, { ...idle() }), false);
  assert.equal(defenceOf(game, t, C(2, 9), { ...idle(), path: [C(7, 9)], dodge: 1 }), 1 + 1 + 1 + 4);
});

test('dodge is halved for Terrans and Orrin in the air, and for the Vell on the ground (rules 8.23, 23.2)', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 0, cell: C(2, 11), faction: 'vell' }, { side: 1, cell: C(14, 1) }]);
  const [c, v] = game.troopers;
  assert.equal(halfDodge(c, idle()), false);
  assert.equal(halfDodge(c, { ...idle(), air: true }), true);      // takes off this stage
  assert.equal(halfDodge(v, idle()), true);
  c.air = true; v.air = true;
  assert.equal(halfDodge(c, { ...idle(), air: false }), true);     // lands this stage: still flew
  assert.equal(halfDodge(v, idle()), false);
  assert.equal(halfDodge(v, { ...idle(), air: false }), true);     // lands: some of it on the ground
  assert.equal(dodgeValue(game, c, 3, true), 3);
  assert.equal(dodgeValue(game, v, 3, true), 6);
});

test('halved dodge counts in a shot\'s defence and against a bomb\'s accuracy', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9), air: true }]);
  // A Terran flying, dodging 2: 2 x 2 / 2 = 2
  let ev = resolveTurn(game, orders(game, { 0: { target: 1, fire: 4 }, 1: { dodge: 2 } }));
  assert.equal(ev.shots[0].defence, 1 + 1 + 2);
  const bomb = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9), air: true }]);
  // 3 points at Aim 2 = 6, against range 1 + the target's dodge 4 at half = 4: SD +1
  ev = resolveTurn(bomb, orders(bomb, { 0: { launch: 3, launchAt: C(6, 9) }, 1: { dodge: 4 } }));
  assert.equal(ev.launches[0].sd, 6 - (1 + 4));
});

test('airHalfTurn (tuning): Terrans and Orrin that flew in the first stage dodge at half in the second too (rule 8.23); the Vell keep the per-stage rule (23.2)', () => {
  assert.equal(DEFAULTS.airHalfTurn, 0);
  const play = (/** @type {number} */ airHalfTurn) => {
    // Stage 1: the Terran lands; the Vell flies all of it. Stage 2: the Terran is shot standing on the ground
    const g = board([
      { side: 0, cell: C(2, 9) },
      { side: 1, cell: C(6, 9), air: true },
      { side: 1, cell: C(6, 13), air: true, faction: 'vell' },
    ], {}, { stages: 2, airHalfTurn, leftoverDodge: 0 }); // leftoverDodge off: this is about halving the dodge ordered
    resolveTurn(g, orders(g, { 1: { air: false }, 2: {} }));          // stage 1: the Terran lands, the Vell stays up
    const t = g.troopers[1], v = g.troopers[2];
    const halfT = halfDodge(t, idle()), halfV = halfDodge(v, idle());
    const ev = resolveTurn(g, orders(g, { 0: { target: 1, fire: 3 }, 1: { dodge: 2 }, 2: { dodge: 1 } }));
    resolveTurn(g, orders(g, {}));                                     // a new game-turn: back to full
    return { halfT, halfV, defence: ev.shots[0].defence, after: halfDodge(t, idle()) };
  };
  // Per stage (the default): on the ground all of stage 2, full dodge 2 x 2
  assert.deepEqual(play(0), { halfT: false, halfV: false, defence: 1 + 1 + 4, after: false });
  // Per game-turn: halved to 2 in stage 2; the Vell, up all stage, stays full; next turn it's full again
  assert.deepEqual(play(1), { halfT: true, halfV: false, defence: 1 + 1 + 2, after: false });
});

test('a ground-level blast reaches flyers too (rule 10.34), at their height\'s terrain value', () => {
  const game = board([{ side: 0, cell: C(2, 9) }, { side: 1, cell: C(6, 9), air: true }], { terrain: [[C(6, 9), LAKE]] });
  const ev = resolveTurn(game, orders(game, { 0: { launch: 5, launchAt: C(6, 9) } }));
  const shot = ev.shots.find((s) => s.kind === 'blast');
  assert.equal(shot?.defence, 1);
  assert.equal(game.troopers[1].shock, 8);   // 30 to 1
});

test('only a trooper on the ground takes a victory hex; an enemy next to it at either height contests it', () => {
  const hex = C(8, 12);
  const hexes = [{ cell: hex, owner: -1 }, { cell: C(0, 0), owner: -1 }, { cell: C(16, 24), owner: -1 }];
  const up = board([{ side: 0, cell: hex, air: true }, { side: 1, cell: C(2, 2) }], { victory: hexes });
  resolveTurn(up, orders(up, {}));
  assert.equal(up.victory[0].owner, -1);
  resolveTurn(up, orders(up, { 0: { air: false } }));
  assert.equal(up.victory[0].owner, 0);
  const contested = board([{ side: 0, cell: hex }, { side: 1, cell: E(hex), air: true }], { victory: hexes });
  resolveTurn(contested, orders(contested, {}));
  assert.equal(contested.victory[0].owner, -1);
});

test('airHold (tuning): 1 lets any flyer take a hex, 2 only the Vell; adjacent enemies still contest', () => {
  const hex = C(8, 12);
  const hexes = () => [{ cell: hex, owner: -1 }, { cell: C(0, 0), owner: -1 }, { cell: C(16, 24), owner: -1 }];
  const flyerTakes = (/** @type {string} */ faction, /** @type {number} */ airHold) => {
    const g = board([{ side: 0, cell: hex, air: true, faction }, { side: 1, cell: C(2, 2) }], { victory: hexes() }, { airHold });
    resolveTurn(g, orders(g, {}));
    return g.victory[0].owner;
  };
  assert.equal(DEFAULTS.airHold, 0);
  for (const f of ['terrans', 'orrin', 'vell']) {
    assert.equal(flyerTakes(f, 0), -1, f);
    assert.equal(flyerTakes(f, 1), 0, f);
    assert.equal(flyerTakes(f, 2), f === 'vell' ? 0 : -1, f);
  }
  // still contested by an enemy next to it, at either height
  for (const air of [false, true]) {
    const g = board([{ side: 0, cell: hex, air: true, faction: 'vell' }, { side: 1, cell: E(hex), air }], { victory: hexes() }, { airHold: 2 });
    resolveTurn(g, orders(g, {}));
    assert.equal(g.victory[0].owner, -1);
  }
});

test('airHold (tuning): the CPU counts flying over its hex as taking it, when the variant says so', () => {
  const hex = C(8, 12);
  const hexes = [{ cell: hex, owner: -1 }, { cell: C(2, 12), owner: 1 }, { cell: C(14, 12), owner: 1 }];
  /** The score of its best order ending on the hex in the air. */
  const upOnHex = (/** @type {string} */ faction, /** @type {number} */ airHold) => {
    const g = board([{ side: 0, cell: C(8, 14), air: true, faction }, { side: 1, cell: C(8, 1), faction }], { victory: hexes }, { airHold });
    let best = -Infinity;
    createAI(0, 1, { onDecide: (/** @type {any} */ d) => {
      for (const c of d.cands) if (c.end === hex && c.order.air !== false) best = Math.max(best, c.score);
    } }).plan(g);
    return best;
  };
  for (const faction of ['terrans', 'vell']) {
    const base = upOnHex(faction, 0);
    assert.ok(upOnHex(faction, 1) > base + 1, `${faction}, airHold 1`);
    if (faction === 'vell') assert.ok(upOnHex(faction, 2) > base + 1, 'vell, airHold 2');
    else assert.equal(upOnHex(faction, 2), base);
  }
});

test('startAir: the Vell deploy flying, nobody else does (0 puts everyone on the ground)', () => {
  assert.equal(DEFAULTS.startAir, 1);
  for (const startAir of [0, 1]) {
    const game = createGame({ seed: 3, faction0: 'terrans', faction1: 'vell', startAir });
    for (const t of game.troopers) assert.equal(t.air, startAir === 1 && t.faction === 'vell', `${t.faction}, startAir ${startAir}`);
  }
});

test('startAir: Assault defenders start dug in on the ground, Vell or not', () => {
  for (const attacker of [0, 1]) {
    const game = createGame({ seed: 3, scenario: 'assault', attacker, faction0: 'vell', faction1: 'vell' });
    for (const t of game.troopers) {
      const defending = t.side !== attacker;
      assert.equal(t.air, !defending, `side ${t.side}, attacker ${attacker}`);
      assert.equal(t.dugIn, defending);
    }
  }
});

test('CPU keep: in the first stage it leaves that many points for the second (keep 2)', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const g = board([{ side: 0, cell: C(8, 20), faction: 'vell' }, { side: 1, cell: C(8, 6), faction: 'terrans' }], {
      victory: [{ cell: C(8, 12), owner: -1 }, { cell: C(2, 12), owner: -1 }, { cell: C(14, 12), owner: -1 }],
    }, { stages: 2 });
    const t = g.troopers[0];
    const o = createAI(0, seed, { keep: 2 }).plan(g)[0];
    const spent = orderMoveCost(g, t, o) + o.fire + o.dodge + o.overwatch + (o.launch ?? 0);
    assert.ok(spent <= spendable(g, t) - 2, `seed ${seed}: spent ${spent}`);
  }
});

test('CPU stayUp and margin: a Vell with no points left stays in the air', () => {
  const landings = (/** @type {any} */ opts) => {
    let n = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const g = board([{ side: 0, cell: C(8, 16), faction: 'vell', air: true }, { side: 1, cell: C(8, 4), faction: 'terrans' }], {
        victory: [{ cell: C(8, 12), owner: -1 }, { cell: C(2, 12), owner: -1 }, { cell: C(14, 12), owner: -1 }],
      }, { stages: 2 });
      g.stage = 2;
      g.troopers[0].spent = 6;   // spent everything in the first stage
      if (createAI(0, seed, opts).plan(g)[0].air === false) n++;
    }
    return n;
  };
  // Hard picks among its top three however far apart, so without margin it
  // lands half the time, stayUp or not.
  assert.ok(landings({ style: false }) > 0);
  assert.ok(landings({ style: false, stayUp: 6 }) > 0);
  assert.equal(landings({ style: false, stayUp: 6, margin: 1 }), 0);
  assert.equal(landings({ stayUp: 6 }), 0);   // margin 1 is Hard's default
  // Starting in the air replaced the Vell's keep and stayUp (DESIGN.md, Measurements 12).
  assert.equal(STYLES.vell?.keep, undefined);
  assert.equal(STYLES.vell?.stayUp, undefined);
});

// #100: Vell swarms. Nobody stacks; three Vell whose cells all touch each
// other are a swarm: each member defends against fire with the swarm's
// dodge, a bomb counts it once, and two or three can pool a shot.
const G = createGrid(DEFAULTS.width, DEFAULTS.height);
const nbrs = (c) => [0, 1, 2, 3, 4, 5].map((d) => G.nbr[c * 6 + d]).filter((n) => n >= 0);
const SW = { swarm: 1 };
/** Cells a, b, c in a triangle round C(6, 9), d next to b and c (a diamond), and `line`, in a row with a and b. */
const TRI = (() => {
  const a = C(6, 9), b = nbrs(a)[0], c = nbrs(a).find((n) => hexDist(G, n, b) === 1);
  const d = nbrs(b).find((n) => n !== a && hexDist(G, n, c) === 1);
  const line = nbrs(b).find((n) => hexDist(G, n, a) === 2);
  return { a, b, c, d, line };
})();

test('swarms: nobody stacks; Vell deploy one to a cell and can\'t move into a friend\'s cell', () => {
  const g = createGame({ ...SW, faction0: V, squad0: 7 });
  const cells = g.troopers.filter((t) => t.side === 0).map((t) => t.cell);
  assert.equal(new Set(cells).size, 7);
  assert.equal(canShare(g, g.troopers.slice(0, 2)), false);
  const at = C(4, 9);
  const game = board([{ side: 0, cell: at, faction: V, air: true }, { side: 0, cell: E(at), faction: V, air: true }, { side: 1, cell: C(14, 1) }], {}, SW);
  resolveTurn(game, orders(game, { 1: { path: [at] } }));
  assert.equal(game.troopers[1].cell, E(at));
});

test('swarms: three Vell that all touch each other, at any heights; not a line, a pair, or other factions', () => {
  const { a, b, c, d, line } = TRI;
  const mk = (cells, extra = {}) => board([
    ...cells.map((cell, i) => ({ side: 0, cell, faction: V, air: i !== 1 })),
    { side: 1, cell: C(14, 1) },
  ], {}, { ...SW, ...extra });
  let g = mk([a, b, c]);
  assert.deepEqual(swarmsOf(g, g.troopers[0]).map((sw) => sw.map((m) => m.id)), [[0, 1, 2]]);
  g = mk([a, b, line]);
  assert.equal(swarmsOf(g, g.troopers[1]).length, 0);
  g = mk([a, b]);
  assert.equal(swarmsOf(g, g.troopers[0]).length, 0);
  g = mk([a, b, c, d]);   // a diamond: two swarms, sharing b and c
  assert.deepEqual(swarmsOf(g, g.troopers[1]).map((sw) => sw.map((m) => m.id)), [[0, 1, 2], [1, 2, 3]]);
  assert.equal(swarmsOf(g, g.troopers[0]).length, 1);
  g = mk([a, b, c], { swarm: 0 });
  assert.equal(swarmsOf(g, g.troopers[0]).length, 0);
  const terrans = board([{ side: 0, cell: a }, { side: 0, cell: b }, { side: 0, cell: c }, { side: 1, cell: C(14, 1) }], {}, SW);
  assert.equal(swarmsOf(terrans, terrans.troopers[0]).length, 0);
});

test('swarms are on by default, as in the browser game, so every tool plays them (#232)', () => {
  const { a, b, c } = TRI;
  const g = board([{ side: 0, cell: a, faction: V, air: true }, { side: 0, cell: b, faction: V }, { side: 0, cell: c, faction: V, air: true }, { side: 1, cell: C(14, 1) }]);
  assert.equal(g.params.swarm, 1);
  assert.deepEqual(swarmsOf(g, g.troopers[0]).map((sw) => sw.map((m) => m.id)), [[0, 1, 2]]);
});

test('swarms: each member defends against fire with the whole swarm\'s dodge, each member\'s at its own height', () => {
  const { a, b, c, d, line } = TRI;
  const mk = (cells) => board([
    { side: 0, cell: cells[0], faction: V, air: true }, { side: 0, cell: cells[1], faction: V }, { side: 0, cell: cells[2], faction: V, air: true },
    ...(cells[3] ? [{ side: 0, cell: cells[3], faction: V, air: true }] : []),
    { side: 1, cell: C(6, 3) },
  ], {}, SW);
  const defence = (cells, byId, target = 0) => {
    const g = mk(cells);
    const foe = g.troopers.length - 1;
    return resolveTurn(g, orders(g, { ...byId, [foe]: { target, fire: 6 } })).shots[0].defence;
  };
  const base = defence([a, b, c], {});
  assert.equal(defence([a, b, c], { 0: { dodge: 1 } }), base + 4);
  assert.equal(defence([a, b, c], { 2: { dodge: 1 } }), base + 4);                 // a mate's dodge, in full in the air
  assert.equal(defence([a, b, c], { 1: { dodge: 2 } }), base + 4);                 // on the ground: halved
  assert.equal(defence([a, b, c], { 0: { dodge: 1 }, 1: { dodge: 2 }, 2: { dodge: 1 } }), base + 12);
  assert.equal(defence([a, b, line], { 1: { dodge: 2 } }), base);                  // not a swarm
  // The diamond: the member in two swarms defends with the better one.
  assert.equal(defence([a, b, c, d], { 0: { dodge: 1 }, 3: { dodge: 3 } }, 1), defence([a, b, c, d], {}, 1) + 12);
});

test('swarms: a bomb counts the swarm\'s dodge once, members outside the blast included', () => {
  const { a, b, c } = TRI;
  const g = board([
    { side: 0, cell: a, faction: V, air: true }, { side: 0, cell: b, faction: V, air: true }, { side: 0, cell: c, faction: V, air: true },
    { side: 1, cell: C(14, 1) },
  ], { terrain: [[b, FOREST], [c, FOREST]] }, SW);
  const [x, y, z] = g.troopers;
  const dv = (m) => [4, 8, 12][m.id] ?? 0;
  assert.equal(blastCM(g, [x], dv), 24);       // forest keeps the blast out of b and c, but the swarm counts
  assert.equal(blastCM(g, [x, y, z], dv), 24); // once, not three times
  const off = board([{ side: 0, cell: a, faction: V, air: true }, { side: 0, cell: b, faction: V, air: true }, { side: 0, cell: c, faction: V, air: true }, { side: 1, cell: C(14, 1) }], {}, { swarm: 0 });
  assert.equal(blastCM(off, [off.troopers[0]], dv), 4);
  // And in a turn: a Terran bomb at a, with b and c dodging.
  const game = board([
    { side: 0, cell: a, faction: V, air: true }, { side: 0, cell: b, faction: V, air: true }, { side: 0, cell: c, faction: V, air: true },
    { side: 1, cell: C(6, 3) },
  ], { terrain: [[b, FOREST], [c, FOREST]] }, SW);
  const ev = resolveTurn(game, orders(game, { 1: { dodge: 1 }, 2: { dodge: 2 }, 3: { launch: 6, launchAt: a } }));
  assert.equal(ev.launches[0].sd, 6 * 2 - (Math.ceil(hexDist(G, C(6, 3), a) / 5) + 12));
});

test('swarm shots: two or three of a swarm with one lead pool their points, from the lead\'s cell', () => {
  const { a, b, c, line } = TRI;
  const target = C(6, 19);   // ten or more cells from a, more from b (range attenuation 1 or 2)
  const mk = (third = c, params = {}) => board([
    { side: 0, cell: a, faction: V, air: true }, { side: 0, cell: b, faction: V, air: true }, { side: 0, cell: third, faction: V, air: true },
    { side: 1, cell: target },
  ], {}, { ...SW, ...params });
  const shots = (byId, third, params) => { const g = mk(third, params); return resolveTurn(g, orders(g, byId)).shots.map((x) => [x.from, x.attack, x.defence]); };
  const lone = shots({ 0: { target: 3, fire: 2 } })[0][2];
  const shot = (lead) => ({ target: 3, fire: 2, swarmLead: lead });
  assert.deepEqual(shots({ 0: shot(0), 1: shot(0), 2: shot(0) }), [[0, 24, lone]]);
  assert.deepEqual(shots({ 0: shot(0), 2: shot(0) }), [[0, 16, lone]]);            // a pair of a swarm
  const fromB = shots({ 1: { target: 3, fire: 2 } })[0][2];
  assert.deepEqual(shots({ 0: shot(1), 1: shot(1) }), [[1, 16, fromB]]);           // range from the lead
  // Points that don't match, or a lead that isn't shooting: separate shots.
  assert.deepEqual(shots({ 0: shot(0), 1: { ...shot(0), fire: 3 } }).map((x) => x[1]), [8, 12]);
  assert.deepEqual(shots({ 1: shot(0), 2: shot(0) }).map((x) => x[1]), [8, 8]);
  // Not a swarm: the order is illegal.
  const g = mk(line);
  assert.equal(checkOrder(g, g.troopers[2], { ...idle(), ...shot(1) }), 'not in a swarm with its lead');
});

test('swarm shots: the orders a swarm shot must follow', () => {
  const { a, b, c } = TRI;
  const mk = (params = SW) => board([
    { side: 0, cell: a, faction: V, air: true }, { side: 0, cell: b, faction: V, air: true }, { side: 0, cell: c, faction: V, air: true },
    { side: 1, cell: C(6, 15) },
  ], {}, params);
  const g = mk();
  const t = g.troopers[1];
  const o = (x) => checkOrder(g, t, { ...idle(), target: 3, fire: 2, swarmLead: 0, ...x });
  assert.equal(o({}), null);
  assert.equal(o({ dodge: 1 }), 'dodging in a swarm shot');
  assert.equal(o({ fire: 0 }), 'swarm shot without fire');
  assert.equal(o({ swarmLead: 3 }), 'bad swarm lead');
  assert.equal(o({ swarmLead: 1.5 }), 'bad swarm lead');
  const off = mk({ swarm: 1, swarmPool: 0 });
  assert.equal(checkOrder(off, off.troopers[1], { ...idle(), target: 3, fire: 2, swarmLead: 0 }), 'no swarm shots');
  const none = mk({ swarm: 0 });
  assert.equal(checkOrder(none, none.troopers[1], { ...idle(), target: 3, fire: 2, swarmLead: 0 }), 'no swarm shots');
});

test('the swarm planner (swarmPlan, #100) gives legal orders, the same for the same seed', () => {
  const run = (forces) => {
    const g = createGame({ faction0: V, faction1: 'terrans', ...forces, swarm: 1, seed: 77 });
    const ais = [createAI(0, 5, { swarmPlan: 1 }), createAI(1, 6)];
    const log = [];
    for (let k = 0; k < 10 && g.winner < 0; k++) {
      const x = ais[0].plan(g), y = ais[1].plan(g);
      log.push(JSON.stringify(x));
      resolveTurn(g, g.troopers.map((t) => (t.side ? y : x)[t.id]));   // throws on an illegal order
    }
    return log.join();
  };
  for (const forces of [{ squad0: 5, squad1: 6 }, { squad0: 9, squad1: 10 }]) assert.equal(run(forces), run(forces));
});

test('the CPU plans swarms whenever the game has them, at both levels (#151)', () => {
  const run = (level, opts, swarm = 1) => {
    const g = createGame({ faction0: V, faction1: V, squad0: 8, squad1: 8, swarm, seed: 91 });
    const ais = [createAI(0, 5, { level, ...opts }), createAI(1, 6, { level })];
    const log = [];
    for (let k = 0; k < 8 && g.winner < 0; k++) {
      const x = ais[0].plan(g), y = ais[1].plan(g);
      log.push(JSON.stringify(x));
      resolveTurn(g, g.troopers.map((t) => (t.side ? y : x)[t.id]));
    }
    return log.join();
  };
  for (const level of /** @type {const} */ (['easy', 'hard'])) {
    assert.equal(run(level, {}), run(level, { swarmPlan: 1 }), `${level}: the default is the swarm planner`);
    assert.notEqual(run(level, {}), run(level, { swarmPlan: 0 }), `${level}: which plays differently from the CPU before it`);
    assert.equal(run(level, {}, 0), run(level, { swarmPlan: 0 }, 0), `${level}: without swarms, nothing changes`);
  }
});

test('forest hides a trooper on the ground from flyers, so it can\'t be shot', () => {
  const game = board([{ side: 0, cell: C(2, 9), air: true }, { side: 1, cell: C(6, 9) }], { terrain: [[C(4, 9), FOREST]] });
  assert.equal(checkOrder(game, game.troopers[0], { ...idle(), target: 1, fire: 2 }), 'no line of sight');
  game.troopers[1].air = true;
  assert.equal(checkOrder(game, game.troopers[0], { ...idle(), target: 1, fire: 2 }), null);
});

test('Terrans mind the Vell\'s next shots less with a small squad, and only then (#152)', () => {
  const run = (/** @type {string} */ foe, /** @type {number} */ squad, /** @type {any} */ opts) => {
    const g = createGame({ faction0: 'terrans', faction1: foe, squad0: squad, squad1: 5, seed: 93 });
    const ais = [createAI(0, 5, opts), createAI(1, 6)];
    const log = [];
    for (let k = 0; k < 8 && g.winner < 0; k++) {
      const x = ais[0].plan(g), y = ais[1].plan(g);
      log.push(JSON.stringify(x));
      resolveTurn(g, g.troopers.map((t) => (t.side ? y : x)[t.id]));
    }
    return log.join();
  };
  assert.equal(STYLES.terrans?.vs?.vell?.small?.upTo, 6);
  assert.equal(run(V, 6, {}), run(V, 6, { caution: 0.6 }), 'six Terrans against the Vell: caution 0.6');
  assert.notEqual(run(V, 6, {}), run(V, 6, { caution: 1 }), 'which plays differently');
  assert.equal(run(V, 10, {}), run(V, 10, { caution: 1 }), 'ten Terrans: as before');
  assert.equal(run('orrin', 6, {}), run('orrin', 6, { caution: 1 }), 'against the Orrin: as before');
});

// ---- Androids (rule 22; tuning only, off by default) ----

test('android0 / android1 put androids in a squad, never on leaders or heavy weapons; off by default', () => {
  assert.ok(createGame({ squad: 5 }).troopers.every((t) => !t.android));
  const game = createGame({ squad: 7, faction0: 'orrin', faction1: 'terrans', android0: 2, android1: 3, heavy0: 1, heavy1: 1 });
  for (const side of [0, 1]) {
    const androids = game.troopers.filter((t) => t.side === side && t.android);
    assert.equal(androids.length, side ? 3 : 2);
    assert.ok(androids.every((t) => !t.leader && !t.heavy && t.recovery === 0));
    assert.ok(game.troopers.filter((t) => t.side === side && !t.android).every((t) => t.recovery === (side ? 3 : 1)));
  }
  // The Vell field them too, and androidRecovery sets what they recover.
  const vell = createGame({ squad: 5, faction0: 'vell', faction1: 'vell', android0: 2, androidRecovery: 1 });
  assert.equal(vell.troopers.filter((t) => t.android).length, 2);
  assert.ok(vell.troopers.filter((t) => t.android).every((t) => t.side === 0 && t.recovery === 1));
});

test('an android keeps its shock, and gives no recovery event; a regular trooper beside it recovers', () => {
  const game = board([
    { side: 0, cell: C(2, 9), shock: 4, android: true },
    { side: 0, cell: C(2, 10), shock: 4 },
    { side: 1, cell: C(14, 1) },
  ]);
  const ev = resolveTurn(game, orders(game, {}));
  assert.equal(game.troopers[0].shock, 4);
  assert.equal(game.troopers[1].shock, 1);
  assert.deepEqual(ev.recovered.map((r) => r.id), [1]);
});

test('androids never swarm, and break a swarm of three Vell', () => {
  const { a, b, c } = TRI;
  const mk = (android) => board([
    ...[a, b, c].map((cell, i) => ({ side: 0, cell, faction: V, air: true, android: android === i })),
    { side: 1, cell: C(14, 1) },
  ], {}, SW);
  let g = mk(-1);
  assert.equal(swarmsOf(g, g.troopers[0]).length, 1);
  g = mk(1);
  assert.equal(swarmsOf(g, g.troopers[0]).length, 0);
  assert.equal(swarmsOf(g, g.troopers[1]).length, 0);
});

test('with androids, games still finish and stay in sync from the same seed', () => {
  for (const f of ['terrans', 'orrin', 'vell']) {
    const run = () => {
      const game = createGame({ seed: 5, squad: 5, faction0: f, faction1: f, android0: 2, android1: 2, swarm: 1 });
      const ais = [createAI(0, 5), createAI(1, 14)];
      while (game.winner < 0) {
        const x = ais[0].plan(game), y = ais[1].plan(game);
        resolveTurn(game, game.troopers.map((t) => (t.side ? y : x)[t.id]));
      }
      return stateHash(game);
    };
    assert.equal(run(), run());
  }
});
