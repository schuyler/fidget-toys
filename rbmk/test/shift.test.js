import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, tick, isOver, TICK } from '../src/shift.js';
import { DEFAULTS } from '../src/sim.js';
import { upsetSchedule } from '../src/upsets.js';

test('parameters go to the reactor or the dispatcher; unknown ones are refused', () => {
  const g = createGame(1, { xenonWorth: 6, tolMin: 10, busLoss: [50, 55] });
  assert.equal(g.reactor.params.xenonWorth, 6);
  assert.equal(g.shift.params.tolMin, 10);
  assert.deepEqual(g.upsets.params.busLoss, [50, 55]);
  assert.throws(() => createGame(1, { nonsense: 1 }), /unknown parameter/);
});

test('at full speed every tick advances the same physics time, and the shift keeps up', () => {
  const g = createGame(1);
  for (let i = 0; i < 300; i++) tick(g);
  assert.equal(g.ticks, 300);
  assert.ok(Math.abs(g.reactor.clock - 300 * TICK * DEFAULTS.xenonScale) < 1e-6);
  assert.equal(g.shift.clock, g.reactor.clock);
});

test('input reaches the reactor only through setControls and scram', () => {
  const g = createGame(1);
  tick(g, { rodsTarget: 40, pTarget: 72, tripArmed: false });
  assert.equal(g.reactor.rodsTarget, 40 / 60);
  assert.equal(g.reactor.pTarget, 72);
  assert.equal(g.reactor.tripArmed, false);
  tick(g, { scram: true });
  assert.equal(g.reactor.status, 'scramming');
  let n = 0;
  while (!isOver(g) && n++ < 30 * 60) tick(g);
  assert.equal(g.reactor.status, 'shutdown');
  assert.deepEqual(tick(g, { rodsTarget: 0 }), { sim: [], shift: [] }, 'nothing happens after the end');
});

test('the same seed and inputs give the same shift', () => {
  const play = () => {
    const g = createGame(5);
    for (let i = 0; i < 3000; i++) tick(g, i === 100 ? { rodsTarget: 34 } : i === 1500 ? { pTarget: 66 } : {});
    return g;
  };
  assert.deepEqual(play(), play());
});

test('upsets reach the reactor on schedule, whatever the operator does', () => {
  const seen = (input) => {
    const g = createGame(2, { pumpGap: [10, 30], tripDoubling: 0 });
    const out = [];
    for (let i = 0; i < 30 * 60 && !isOver(g); i++) {
      for (const e of tick(g, i % 90 === 0 ? input(i) : {}).sim) if (e.type === 'upset') out.push([e.kind, e.loss, g.reactor.clock]);
    }
    return out;
  };
  const a = seen(() => ({})), b = seen((i) => ({ rodsTarget: 28 + (i % 4), pTarget: 66 + (i % 7) }));
  const due = upsetSchedule(2, 30 * 60 * TICK * DEFAULTS.xenonScale, { pumpGap: [10, 30] });
  assert.ok(a.length >= 3);
  assert.deepEqual(a.map(([k, l]) => [k, l]), b.map(([k, l]) => [k, l]));
  assert.deepEqual(a.map(([k, l]) => [k, l]), due.map((u) => [u.kind, u.loss]));
  // Handed over at the first tick at or after its start (a tick is 4 game seconds).
  a.forEach(([, , at], i) => assert.ok(at >= due[i].at && at < due[i].at + 2 * TICK * DEFAULTS.xenonScale));
});
