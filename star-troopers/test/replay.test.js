import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, stateHash } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';
import { packOrders, unpackOrders } from '../src/net.js';
import { stateAfter, bodiesAfter } from '../src/playback.js';
import { snapshot, playStage, film } from '../src/replay.js';

/** Play a game to the end, recording it as main.js does. online: the orders go through net.js's packing. */
function record(seed, dice, online) {
  const params = { ...paramsFor(DEFAULT_SETTINGS, seed), mirror: 0, dice };
  const game = createGame(params), ais = [createAI(0, 11, { level: 'hard' }), createAI(1, 12, { level: 'hard' })];
  const recording = { params, stages: [] }, live = [];
  let bodies = [];
  while (game.winner < 0) {
    let sides = ais.map((a) => a.plan(game));
    if (online) sides = sides.map((o, side) => unpackOrders(game, side, JSON.parse(JSON.stringify(packOrders(game, side, o)))));
    const orders = game.troopers.map((t) => sides[t.side][t.id]);
    const stage = playStage(game, orders);
    recording.stages.push(orders);
    live.push({ before: stage.before, bodies0: bodies, after: snapshot(game) });
    bodies = bodiesAfter(bodies, stage.before, stage.beats, stage.beats.length - 1);
  }
  return { game, recording, live };
}

for (const online of [false, true]) {
  test(`a replay is the game that was played, stage by stage (${online ? 'online' : 'against the CPU'})`, () => {
    const { game, recording, live } = record(2024, 7, online);
    const hash = stateHash(game), kept = JSON.stringify(recording);
    const { reel, game: again } = film(recording);
    assert.equal(stateHash(again), hash);
    assert.equal(again.winner, game.winner);
    assert.equal(reel.length, live.length);
    reel.forEach((s, i) => {
      assert.deepEqual(s.before, live[i].before, `stage ${i} starts the same`);
      assert.deepEqual(s.bodies0, live[i].bodies0, `the fallen lie the same at stage ${i}`);
      const { cell, down, owner } = stateAfter(s.before, s.beats, s.beats.length);
      assert.deepEqual({ cell, down, owner }, { cell: live[i].after.cell, down: live[i].after.down, owner: live[i].after.owner }, `stage ${i} plays out to where it ended`);
    });
    assert.equal(JSON.stringify(recording), kept, 'the recording is left alone');
    assert.equal(stateHash(game), hash, 'and so is the finished game');
  });
}

test('a game with nothing played has nothing to replay', () => {
  assert.deepEqual(film({ params: paramsFor(DEFAULT_SETTINGS, 1), stages: [] }).reel, []);
});
