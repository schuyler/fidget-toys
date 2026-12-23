import test from 'node:test';
import assert from 'node:assert/strict';
import { tintInput, createTints } from '../src/tints.js';
import { createGame, step } from '../src/sim.js';
import { createRecording, recordInput } from '../src/replay.js';

test('a target keeps its tint when an earlier one is removed, and the spare tint is used next', () => {
  const t = [0];
  tintInput(t, { op: 'add', cell: 1 });
  tintInput(t, { op: 'add', cell: 2 });
  assert.deepEqual(t, [0, 1, 2]);
  tintInput(t, { op: 'move', index: 1, cell: 9 });
  assert.deepEqual(t, [0, 1, 2]);
  tintInput(t, { op: 'remove', index: 0 });
  assert.deepEqual(t, [1, 2]);
  tintInput(t, { op: 'add', cell: 3 });
  assert.deepEqual(t, [1, 2, 0]);
});

test('the only target left is plain again', () => {
  const t = [0];
  tintInput(t, { op: 'add', cell: 1 });
  tintInput(t, { op: 'remove', index: 0 });
  assert.deepEqual(t, [0]);
});

test('tints follow the log tick by tick, per player, and after a seek back', () => {
  const game = createGame({ seed: 3 });
  const rec = createRecording(game.params);
  const tints = createTints(rec.log);
  recordInput(rec, game, 0, { op: 'add', cell: 500 }); // takes effect on tick 1
  assert.deepEqual(tints.at(game.tick), [[0], [0]], 'not before the dots follow it');
  step(game);
  assert.deepEqual(tints.at(game.tick), [[0, 1], [0]]);
  recordInput(rec, game, 1, { op: 'add', cell: 700 });
  recordInput(rec, game, 0, { op: 'add', cell: 900 });
  recordInput(rec, game, 0, { op: 'remove', index: 0 });
  step(game);
  assert.deepEqual(tints.at(2), [[1, 2], [0, 1]]);
  for (const p of [0, 1]) assert.equal(tints.at(2)[p].length, game.targets[p].length);
  assert.deepEqual(tints.at(1), [[0, 1], [0]]);
  assert.deepEqual(tints.at(2), [[1, 2], [0, 1]]);
});
