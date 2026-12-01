// What each player is shown (src/knows.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, act } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { visible, shown, foundNeutrals, fourths, heldCounts } from '../src/knows.js';

test('knows: a loose relic shows only to the civ that found it; held relics show to both', () => {
  const game = createGame({ galaxy: 'medium', seed: 5 });
  const [a, b, c] = game.relics;
  for (const r of game.relics) r.seen = 0;
  a.seen = 1; // civ 0 found it
  b.seen = 3; // both
  c.held = true; c.cell = game.civs[1].home; game.owner[c.cell] = 1; c.seen = 2;
  const v0 = visible(game, 0), v1 = visible(game, 1);
  assert.deepEqual([...v0.loose.keys()].sort(), [a.cell, b.cell].sort());
  assert.deepEqual([...v1.loose.keys()], [b.cell]);
  assert.equal(v0.held.get(c.cell), 1);
  assert.equal(v1.held.get(c.cell), 1);
  a.cell = -1; // carried: on a stack, not lying anywhere
  assert.ok(!visible(game, 0).loose.has(a.cell));
});

test('knows: two found relics in one hex count as two', () => {
  const game = createGame({ galaxy: 'small', seed: 9 });
  const [a, b] = game.relics;
  a.seen = b.seen = 1;
  b.cell = a.cell;
  assert.equal(visible(game, 0).loose.get(a.cell), 2);
});

test('knows: neutrals show once found, each civ for itself', () => {
  const game = createGame({ galaxy: 'medium', seed: 3 });
  const [n, m] = game.neutrals;
  n.seen = 1; m.seen = 2;
  assert.deepEqual(visible(game, 0).neutrals, [n]);
  assert.deepEqual(visible(game, 1).neutrals, [m]);
  assert.deepEqual([...foundNeutrals(game, 0)], [n.cell]);
});

test('knows: finds and reveals show only to the finder; raids only from a known neutral', () => {
  const game = createGame({ galaxy: 'medium', seed: 3 });
  const n = game.neutrals[0];
  n.seen = 2;
  const none = new Set();
  assert.equal(shown(game, 0, { type: 'find', civ: 1, cell: 5 }, none), false);
  assert.equal(shown(game, 1, { type: 'find', civ: 1, cell: 5 }, none), true);
  assert.equal(shown(game, 0, { type: 'reveal', civ: 1, cell: n.cell }, none), false);
  const raid = /** @type {const} */ ({ type: 'raid', cell: n.cell, target: 0, civ: 1, n: 2 });
  assert.equal(shown(game, 1, raid, none), true);
  assert.equal(shown(game, 0, raid, none), false);
  // known before the action counts even if it's gone after (taken)
  game.neutrals.splice(0, 1);
  assert.equal(shown(game, 0, raid, new Set([n.cell])), true);
  // public events always show
  assert.equal(shown(game, 0, { type: 'pickup', civ: 1, cell: 5, relics: 1 }, none), true);
  assert.equal(shown(game, 0, { type: 'capture', civ: 1, cell: 5 }, none), true);
});

test('knows: a dropped or returned relic shows only if the viewer has found it', () => {
  const game = createGame({ galaxy: 'medium', seed: 4 });
  const r = game.relics[0];
  r.seen = 2;
  const drop = /** @type {const} */ ({ type: 'drop', cell: r.cell });
  assert.equal(shown(game, 0, drop, new Set()), false);
  assert.equal(shown(game, 1, drop, new Set()), true);
});

test('knows: fourths reached and taken back', () => {
  assert.deepEqual(fourths([3, 2], [4, 2], 4), [{ civ: 0, kind: 'reached', held: 4 }]);
  assert.deepEqual(fourths([4, 2], [2, 4], 4), [{ civ: 0, kind: 'lost', held: 2 }, { civ: 1, kind: 'reached', held: 4 }]);
  assert.deepEqual(fourths([4, 3], [5, 3], 4), []);
});

test('knows: in CPU games, nothing hidden from a civ is ever shown to it', () => {
  for (const seed of [21, 22]) {
    const game = createGame({ galaxy: 'small', seed });
    const ais = [createAI(0, seed), createAI(1, seed + 1)];
    let finds = 0;
    for (let k = 0; k < 600 && game.winner < 0; k++) {
      const before = [foundNeutrals(game, 0), foundNeutrals(game, 1)];
      const ev = act(game, ais[game.current].next(game));
      assert.ok(!('error' in ev));
      for (const e of ev) {
        for (const c of [0, 1]) {
          if (!shown(game, c, e, before[c])) continue;
          if (e.type === 'find') { finds++; assert.equal(e.civ, c); }
          if (e.type === 'raid') assert.ok(before[c].has(e.cell) || game.neutrals.some((n) => n.cell === e.cell && (n.seen >> c) & 1));
        }
      }
      // every loose relic a civ is shown is one it found
      for (const c of [0, 1]) {
        for (const cell of visible(game, c).loose.keys()) {
          assert.ok(game.relics.some((r) => !r.held && r.cell === cell && (r.seen >> c) & 1));
        }
      }
      const [h0, h1] = heldCounts(game);
      assert.ok(h0 + h1 <= game.relics.length);
    }
    assert.ok(finds > 0);
  }
});
