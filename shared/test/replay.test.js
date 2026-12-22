import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer, createPlayback } from '../replay.js';

/** A toy game: its value is changed by inputs and doubled-ish every tick. It starts at tick 100, as a later match does. */
const start = () => ({ tick: 100, value: 1 });
const applyInput = (g, seat, input) => { g.value += input * (seat ? -1 : 1); };
const step = (g) => { g.tick++; g.value = (g.value * 3 + 1) % 1009; return { tick: g.tick }; };
const log = [[101, 0, 5], [101, 1, 2], [104, 0, 7], [110, 1, 9]];
const make = () => createPlayer({ start, log, length: 20, applyInput, step, tick: (g) => g.tick });

/** The value after each tick, played straight through. */
const values = (() => {
  const g = start(), out = [g.value];
  for (let t = 1; t <= 20; t++) {
    for (const [at, seat, input] of log) if (at === 100 + t) applyInput(g, seat, input);
    step(g);
    out.push(g.value);
  }
  return out;
})();

test('a player repeats a game that started part-way through the clock, and seeks both ways', () => {
  const p = make();
  for (let t = 1; t <= 20; t++) { assert.deepEqual(p.step(), { tick: 100 + t }); assert.equal(p.game.value, values[t]); }
  assert.equal(p.step(), null);
  for (const t of [3, 17, 0, 20, 10]) { assert.ok(p.seek(t)); assert.equal(p.at, t); assert.equal(p.game.value, values[t]); }
});

/** A playback over the toy game that notes what it was asked to show. */
function playing(opts = {}) {
  const player = make();
  const shown = [], ticks = [];
  const pb = createPlayback(player, { speed: 2, show: (g) => shown.push(g), onTick: (ev) => ticks.push(ev && ev.tick - 100), ...opts });
  return { player, pb, shown, ticks };
}

test('playback starts at the beginning, runs at its speed and stops at the end', () => {
  const { player, pb, shown, ticks } = playing();
  assert.equal(pb.advance(0, 100), true);
  assert.deepEqual([player.at, shown.length], [0, 1]);
  pb.advance(0.1, 100); // 100 ms at 2× and 100 ms a tick
  assert.equal(player.at, 3, 'the first tick, which was already shown complete, and two more');
  for (let i = 0; i < 20; i++) pb.advance(0.1, 100);
  assert.equal(player.at, 20);
  assert.equal(pb.playing, false);
  assert.equal(pb.alpha(100), 1, 'the last tick is shown complete');
  assert.deepEqual(ticks, Array.from({ length: 20 }, (_, i) => i + 1));
  pb.toggle();
  pb.advance(0, 100);
  assert.deepEqual([player.at, pb.playing], [0, true], 'play at the end starts over');
});

test('paused or held, playback stays put, but a seek still lands', () => {
  const { player, pb } = playing();
  pb.advance(0, 100);
  pb.toggle();
  pb.advance(1, 100);
  assert.equal(player.at, 0);
  pb.seek(12);
  assert.equal(pb.seeking, true);
  pb.advance(1, 100);
  assert.deepEqual([player.at, pb.seeking, pb.alpha(100)], [12, false, 1]);
  pb.toggle();
  pb.held = true;
  pb.advance(1, 100);
  assert.equal(player.at, 12);
});

test('a seek leads in quietly, and tells the renderer only when it jumps', () => {
  const { player, pb, shown, ticks } = playing({ lead: 4 });
  pb.advance(0, 100);
  pb.toggle();
  pb.seek(15);
  pb.advance(0, 100);
  assert.deepEqual(ticks, [null, null, null, null], 'four quiet ticks up to it');
  assert.equal(shown.length, 2);
  pb.seek(18); // near enough to run to
  pb.advance(0, 100);
  assert.deepEqual([player.at, shown.length, ticks.length], [18, 2, 7]);
  pb.seek(5);
  pb.advance(0, 100);
  assert.deepEqual([player.at, shown.length], [5, 3]);
});

test('a long seek is spread over frames, and nothing is shown until it lands', () => {
  const slow = (g) => { const end = performance.now() + 3; while (performance.now() < end); return step(g); };
  const player = createPlayer({ start, log, length: 20, applyInput, step: slow, tick: (g) => g.tick });
  let shown = 0, frames = 1;
  const pb = createPlayback(player, { speed: 2, show: () => shown++, onTick: () => {} });
  pb.seek(20);
  for (; !pb.advance(0, 100); frames++) assert.ok(shown === 0 && pb.seeking && frames < 20);
  assert.ok(frames > 2, `took ${frames} frames`);
  assert.deepEqual([shown, player.at, player.game.value], [1, 20, values[20]]);
});
