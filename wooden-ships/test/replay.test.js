import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, nextRound, step, stateHash, wrapDelta, BLUE, RED } from '../src/sim.js';
import { createLockstep } from '../src/net.js';
import { createAI } from '../src/ai.js';
import { cloneGame, createRecording, recordInput, recordTick, createPlayer, tracks } from '../src/replay.js';

/** Play a match to its end the way main.js plays one against the CPU, noting the hash after every tick. */
function play(game, seed = 3) {
  const recording = createRecording(game);
  const hashes = [stateHash(game)];
  const ais = [createAI(BLUE, seed, { level: 'hard' }), createAI(RED, seed + 1, { level: 'easy' })];
  for (let i = 0; i < 15000 && game.winner < 0; i++) {
    for (const ai of ais) for (const input of ai.think(game)) recordInput(recording, game, ai.ship, input);
    step(game);
    recordTick(recording, game);
    hashes.push(stateHash(game));
  }
  assert.ok(game.winner >= 0, 'the match finished');
  return { recording, hashes };
}

function same(recording, hashes, game) {
  const stats = structuredClone(game.stats);
  const p = createPlayer(recording);
  assert.equal(p.length, hashes.length - 1);
  assert.equal(stateHash(p.game), hashes[0]);
  for (let t = 1; t <= p.length; t++) { p.step(); if (stateHash(p.game) !== hashes[t]) assert.fail(`differs at tick ${t}`); }
  assert.equal(p.game.winner, game.winner);
  assert.deepEqual(p.game.stats, stats);
  assert.deepEqual(game.stats, stats, "the match's own stats haven't moved");
  return p;
}

test('a replay is the match that was played, tick by tick, and so is the next match on the same sea', () => {
  const game = createGame({ seed: 6, islands: 'some', wind: 'gusty' }); // charged shots on
  const first = play(game);
  same(first.recording, first.hashes, game);
  const before = structuredClone(first.recording.frames);
  nextRound(game);
  assert.ok(game.tick > 0 && game.ships.length > 2, 'carries on the clock, with a hulk');
  const second = play(game, 9);
  const p = same(second.recording, second.hashes, game);
  for (const t of [200, 50, p.length, 0, 120]) { p.seek(t); assert.equal(stateHash(p.game), second.hashes[t], `sought ${t}`); }
  assert.deepEqual(first.recording.frames, before);
  assert.equal(stateHash(createPlayer(first.recording).game), first.hashes[0], "the first match's start is untouched");
});

test('a clone plays on by itself', () => {
  const game = createGame({ seed: 2, islands: 'none' });
  const ai = createAI(BLUE, 1, { level: 'hard' });
  // Far enough in for balls in the air, ripples and reloads.
  for (let i = 0; i < 5000 && !game.balls.length; i++) { for (const n of ai.think(game)) recordInput(createRecording(game), game, 0, n); step(game); }
  assert.ok(game.balls.length > 0);
  const hash = stateHash(game), copy = cloneGame(game);
  assert.equal(stateHash(copy), hash);
  for (let i = 0; i < 400; i++) step(copy);
  assert.equal(stateHash(game), hash, 'the original has not moved');
  for (let i = 0; i < 400; i++) step(game);
  assert.equal(stateHash(game), stateHash(copy));
});

test("a replay from the lockstep's log is the online match, on both devices", () => {
  /** @type {any[][]} */
  const inbox = [[], []];
  const devices = [0, 1].map((seat) => {
    const game = createGame({ seed: 8, islands: 'none' });
    const recording = createRecording(game);
    const ls = createLockstep(game, seat, (m) => inbox[1 - seat].push(JSON.parse(JSON.stringify(m))));
    recording.log = ls.log;
    return { game, recording, ls, ai: createAI(seat, 20 + seat, { level: 'hard' }) };
  });
  for (let i = 0; i < 20000 && devices.some((d) => d.game.winner < 0); i++) {
    devices.forEach((d, s) => { for (const m of inbox[s].splice(0)) d.ls.receive(m); });
    for (const d of devices) {
      if (d.game.winner >= 0) continue;
      for (const n of d.ai.think(d.game)) d.ls.queue(n);
      d.ls.pump();
      if (d.ls.ready()) { d.ls.advance(); recordTick(d.recording, d.game); }
    }
  }
  for (const d of devices) {
    assert.ok(d.game.winner >= 0, 'the match finished');
    const p = createPlayer(d.recording);
    p.seek(p.length);
    assert.equal(stateHash(p.game), stateHash(d.game));
  }
});

test('frames keep the crews and where the ships were', () => {
  const game = createGame({ seed: 6, islands: 'none' });
  const { recording } = play(game);
  const [b, r] = game.ships;
  assert.deepEqual(recording.frames.at(-1), [b.crew, r.crew, b.x, b.y, r.x, r.y]);
});

test('tracks run unbroken across the seam, red placed the short way from blue, inside their box', () => {
  const start = createGame({ seed: 1, islands: 'none' });
  const { seaW, seaH } = start;
  // Blue sails east over the seam; red starts just the other side of it.
  start.ships[0].x = seaW - 50; start.ships[0].y = 500;
  start.ships[1].x = 100; start.ships[1].y = 700;
  const frames = Array.from({ length: 23 }, (_, i) => [9, 9, (seaW - 50 + 10 * (i + 1)) % seaW, 500, 100, (700 - 5 * (i + 1) + seaH) % seaH]);
  const t = tracks({ start, log: [], frames });
  assert.equal(t.every, 5);
  const [blue, red] = t.ships;
  assert.deepEqual(blue.xs, [0, 5, 10, 15, 20].map((k) => seaW - 50 + 10 * k));
  assert.deepEqual(red.xs, [0, 0, 0, 0, 0].map(() => seaW + 100));
  assert.deepEqual(red.ys, [0, 5, 10, 15, 20].map((k) => 700 - 5 * k));
  for (const s of t.ships) {
    s.xs.forEach((x, k) => {
      assert.ok(Math.abs(x - t.box.x) <= t.box.w / 2 && Math.abs(s.ys[k] - t.box.y) <= t.box.h / 2);
    });
  }
  // The box also holds the last ticks, which fall between samples.
  assert.ok(Math.abs(wrapDelta(frames.at(-1)[2] - t.box.x, seaW)) <= t.box.w / 2);
});
