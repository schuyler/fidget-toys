import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, tick, isOver, TICK, byTheBook, warning, wouldMelt, scramVerdict, snapshotGame } from '../src/shift.js';
import { DEFAULTS, startUpset, readouts } from '../src/sim.js';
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
  tick(g, { rodsTarget: 40, pTarget: 72 });
  assert.equal(g.reactor.rodsTarget, 40 / 60);
  assert.equal(g.reactor.pTarget, 72);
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
    const g = createGame(2, { pumpGap: [10, 30] });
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

test('what the authorities make of AZ-5: heroism, the sack, or sabotage', () => {
  const run = (/** @type {number} */ rods, ticks = 60) => {
    const g = createGame(3);
    if (rods) tick(g, { rodsTarget: rods });
    for (let i = 0; i < ticks; i++) tick(g);
    return g;
  };
  const calm = run(0);
  assert.ok(byTheBook(calm) && !warning(calm) && !wouldMelt(calm));
  assert.equal(scramVerdict(calm), 'sabotage', 'a healthy reactor');

  // Rods pulled, but not below the minimum: a runaway inside the rules.
  const surge = run(20);
  assert.ok(byTheBook(surge) && wouldMelt(surge));
  // The same runaway after breaking the rules earlier in the shift: rods
  // below 15 once, or pressure above the relief valves once.
  for (const broke of [{ minRods: 14 }, { maxP: 78.5 }]) {
    const g = snapshotGame(surge);
    Object.assign(g.book, broke);
    assert.ok(!byTheBook(g));
    assert.equal(scramVerdict(g), 'sacked', JSON.stringify(broke));
  }
  const before = JSON.stringify(surge);
  assert.equal(scramVerdict(surge), 'heroic');
  assert.equal(JSON.stringify(surge), before, 'the what-if runs on a copy');
  tick(surge, { scram: true });
  let n = 0;
  while (!isOver(surge) && n++ < 30 * 60) tick(surge);
  assert.equal(surge.reactor.status, 'shutdown', 'and the scram does save it');

  // The book is kept by the game as it runs.
  const g = createGame(3);
  tick(g, { pTarget: 80 });
  for (let i = 0; i < 600; i++) tick(g);
  assert.ok(g.book.maxP > 78 && !byTheBook(g), 'pressure into the relief valves breaks the rules');
});

test('a turbine trip: pressure jumps, the relief valves lift, power dips; left alone it passes, and it isn\'t the operator\'s fault', () => {
  const g = createGame(5, { pumpGap: [1e6, 1e6], busGap: [1e6, 1e6] });
  const s = g.reactor, n0 = s.n, P0 = s.P;
  const ev = startUpset(s, { kind: 'turbine', loss: 0, hold: 15, bar: 9 });
  assert.equal(ev[0].kind, 'turbine');
  let maxP = 0, minN = Infinity, relief = false;
  for (let i = 0; i < 30 * 40; i++) {
    tick(g);
    maxP = Math.max(maxP, s.P); minN = Math.min(minN, s.n);
    relief ||= s.relief;
    if (s.upsets.length) assert.ok(!readouts(s).pumpLamp, 'no pump lamp: flow is untouched');
    assert.equal(s.flow, 1);
  }
  assert.ok(maxP > 78 && relief, `pressure ${maxP.toFixed(1)} bar lifts the relief valves`);
  assert.ok(minN < n0 * 0.97, `power dips (${(minN / n0).toFixed(3)})`);
  assert.equal(s.status, 'running', 'left alone, it passes');
  assert.ok(Math.abs(s.P - P0) < 0.5 && s.upsets.length === 0, 'and pressure comes back');
  assert.equal(s.reliefTime, 0, 'relief time during a trip costs the operator nothing');
  assert.ok(byTheBook(g), 'nor does it break the rules');
});
