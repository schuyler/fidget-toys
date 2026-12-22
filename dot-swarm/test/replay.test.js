import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, step, stateHash } from '../src/sim.js';
import { createLockstep } from '../src/lockstep.js';
import { createAI } from '../src/ai.js';
import { createRecording, recordInput, recordTick, createPlayer } from '../src/replay.js';

/** Play a CPU-vs-CPU game the way main.js plays one offline, keeping the state hash after every tick. */
function playOffline(overrides = {}) {
  const game = createGame({ seed: 11, width: 24, height: 30, maxTargets: 3, ...overrides });
  const recording = createRecording(game.params);
  const hashes = [stateHash(game)];
  const ais = [createAI(0, 5, { dragSpeed: 2.2 }), createAI(1, 6, { thinkEvery: 16, caution: 8, noise: 14, dragSpeed: 1.1 })];
  // A person can move a target during the countdown, before the first tick,
  // and more than once between two ticks.
  recordInput(recording, game, 0, { op: 'move', index: 0, cell: 100 });
  recordInput(recording, game, 0, { op: 'add', cell: 200 });
  recordInput(recording, game, 0, { op: 'move', index: 1, cell: 210 });
  while (game.winner < 0 && game.tick < 3000) {
    for (const ai of ais) for (const input of ai.think(game)) recordInput(recording, game, ai.player, input);
    step(game);
    recordTick(recording, game);
    hashes.push(stateHash(game));
  }
  assert.ok(game.winner >= 0, 'the game finished');
  return { game, recording, hashes };
}

test('a replay of an offline game is the game that was played, tick by tick', () => {
  for (const lockRelease of [0, 2]) {
    const { game, recording, hashes } = playOffline({ lockRelease });
    const player = createPlayer(recording);
    assert.equal(player.length, game.tick);
    assert.equal(stateHash(player.game), hashes[0]);
    for (let t = 1; t <= player.length; t++) {
      assert.ok(player.step());
      assert.equal(stateHash(player.game), hashes[t], `tick ${t}`);
    }
    assert.equal(player.game.winner, game.winner);
    assert.equal(player.step(), null, 'nothing after the last tick');
    assert.equal(player.game.tick, game.tick);
  }
});

test('an input the game rejects is not recorded', () => {
  const game = createGame({ seed: 1, width: 24, height: 30, maxTargets: 1 });
  const recording = createRecording(game.params);
  assert.equal(recordInput(recording, game, 0, { op: 'add', cell: 5 }), false);
  assert.equal(recording.log.length, 0);
});

test('seeking lands on the state the game was in, forward and back', () => {
  const { recording, hashes } = playOffline();
  const player = createPlayer(recording);
  const end = player.length;
  for (const t of [40, end, 7, 7, 120, 0, end - 1]) {
    assert.equal(player.seek(t), true);
    assert.equal(player.game.tick, t);
    assert.equal(stateHash(player.game), hashes[t], `tick ${t}`);
  }
});

test('a seek that runs out of time carries on from where it stopped', () => {
  const { recording, hashes } = playOffline();
  const player = createPlayer(recording);
  player.seek(player.length);
  let calls = 0;
  while (!player.seek(100, () => player.game.tick % 30 === 0)) assert.ok(++calls < 10, 'makes progress');
  assert.ok(calls > 1, 'took several goes');
  assert.equal(stateHash(player.game), hashes[100]);
});

test('the counts follow both swarms, and are copies', () => {
  const { game, recording } = playOffline();
  assert.equal(recording.counts.length, game.tick);
  assert.deepEqual(recording.counts.at(-1), game.dotCount);
  const player = createPlayer(recording);
  player.seek(50);
  assert.deepEqual(recording.counts[49], player.game.dotCount);
});

test("a replay from the lockstep's log is the online game, on both devices", () => {
  /** @type {any[][]} */
  const inbox = [[], []];
  const devices = [0, 1].map((p) => {
    const game = createGame({ seed: 5, width: 24, height: 30 });
    const ls = createLockstep(game, p, (msg) => inbox[1 - p].push(JSON.parse(JSON.stringify(msg))));
    const recording = createRecording(game.params, ls.log);
    return { game, ls, recording, ai: createAI(p, 155 + p, { dragSpeed: 2.2 }) };
  });
  for (let i = 0; i < 3000 && devices.some((d) => d.game.winner < 0); i++) {
    devices.forEach((d, p) => { for (const m of inbox[p].splice(0)) d.ls.receive(m); });
    for (const d of devices) {
      if (d.game.winner >= 0) continue;
      for (const input of d.ai.think(d.game)) d.ls.queue(input);
      d.ls.pump();
      if (d.ls.ready()) { d.ls.advance(); recordTick(d.recording, d.game); }
    }
  }
  for (const d of devices) {
    assert.ok(d.game.winner >= 0, 'the game finished');
    const player = createPlayer(d.recording);
    player.seek(player.length);
    assert.equal(stateHash(player.game), stateHash(d.game));
    assert.equal(player.game.winner, d.game.winner);
  }
});
