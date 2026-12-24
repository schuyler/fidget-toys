// The replay: a recorded hunt played again is the same hunt, and shows everything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, stateHash, relicsHeld } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { visible, everything } from '../src/knows.js';
import { createRecording, recordAct, openRecording, relicShare } from '../src/replay.js';

/** A whole CPU game, recorded, with the state hash after each action. */
function played(seed) {
  const game = createGame({ galaxy: 'small', seed });
  const rec = createRecording(game);
  const ais = [createAI(0, seed + 1, { level: 'hard' }), createAI(1, seed + 2, { level: 'easy' })];
  const hashes = [stateHash(game)];
  while (game.winner < 0) {
    if ('error' in recordAct(rec, game, ais[game.current].next(game))) recordAct(rec, game, { kind: 'end' });
    hashes.push(stateHash(game));
  }
  return { game, rec, hashes };
}

test('a replay passes through every state of the game, and leaves the game alone', () => {
  const { game, rec, hashes } = played(3);
  const end = stateHash(game);
  const player = openRecording(rec);
  assert.equal(player.length, rec.actions.length);
  assert.equal(stateHash(player.game.game), hashes[0]);
  for (let i = 1; player.step(); i++) assert.equal(stateHash(player.game.game), hashes[i], `after action ${i}`);
  assert.equal(player.at, player.length);
  assert.equal(player.game.game.winner, game.winner);
  assert.equal(stateHash(game), end);
  for (const at of [40, 7, player.length, 0]) {
    player.seek(at);
    assert.equal(stateHash(player.game.game), hashes[at], `sought to ${at}`);
  }
});

test('a refused action is not recorded', () => {
  const game = createGame({ galaxy: 'small', seed: 1 });
  const rec = createRecording(game);
  assert.ok('error' in recordAct(rec, game, { kind: 'jump', from: -1, to: 0, n: 1 }));
  assert.equal(rec.actions.length, 0);
  recordAct(rec, game, { kind: 'end' });
  assert.equal(rec.actions.length, 1);
  assert.equal(rec.held.length, 1);
});

test('a replay shows every relic and neutral from the start', () => {
  const game = createGame({ galaxy: 'medium', seed: 5 });
  const all = everything(game);
  const lying = [...all.loose.values()].reduce((a, b) => a + b, 0);
  assert.equal(lying, game.relics.length);
  assert.deepEqual(all.neutrals, game.neutrals);
  assert.ok(visible(game, 0).loose.size < all.loose.size, 'which a player does not see');
});

test('the timeline: even at the start, and leaning to whoever holds more relics', () => {
  const { game, rec } = played(3);
  assert.equal(relicShare(rec, 0, 0), 0.5);
  const last = rec.held.length - 1;
  assert.deepEqual(rec.held[last], [relicsHeld(game, 0), relicsHeld(game, 1)]);
  for (let i = 0; i <= last; i++) {
    const s = relicShare(rec, 0, i), [a, b] = rec.held[i];
    assert.ok(s >= 0 && s <= 1 && Math.sign(s - 0.5) === Math.sign(a - b));
    assert.equal(s + relicShare(rec, 1, i), 1);
  }
});
