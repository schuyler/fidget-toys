import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpsets, dueUpsets, upsetSchedule, snapshotUpsets, UPSET_DEFAULTS } from '../src/upsets.js';

const MIN = 60, HOUR = 3600;
const P = UPSET_DEFAULTS;

test('the same seed gives the same upsets; different seeds differ', () => {
  assert.deepEqual(upsetSchedule(7, 96 * HOUR), upsetSchedule(7, 96 * HOUR));
  assert.notDeepEqual(upsetSchedule(7, 96 * HOUR), upsetSchedule(8, 96 * HOUR));
});

test('upsets are in range, in start order, at whole minutes', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const all = upsetSchedule(seed, 96 * HOUR);
    for (let i = 0; i < all.length; i++) {
      const u = all[i];
      if (i > 0) assert.ok(u.at >= all[i - 1].at);
      assert.equal(u.at % MIN, 0);
      const [lo, hi] = P[`${u.kind}Loss`], [hlo, hhi] = P[`${u.kind}Hold`];
      assert.ok(u.loss >= lo / 100 && u.loss <= hi / 100, `${u.kind} loss ${u.loss}`);
      assert.ok(Number.isInteger(u.hold) && u.hold >= hlo && u.hold <= hhi);
    }
  }
});

test('pump trips come every few hours, bus faults about once a day', () => {
  let pumps = 0, buses = 0;
  const seeds = 500, hours = 96;
  for (let seed = 1; seed <= seeds; seed++) {
    for (const u of upsetSchedule(seed, hours * HOUR)) u.kind === 'pump' ? pumps++ : buses++;
  }
  const pumpGap = seeds * hours / pumps, busGap = seeds * hours / buses;
  assert.ok(pumpGap > 3.5 && pumpGap < 4.5, `pump every ${pumpGap} h`);
  assert.ok(busGap > 21 && busGap < 27, `bus every ${busGap} h`);
});

test('each kind has its own stream: retuning one leaves the other alone', () => {
  const pumps = (params) => upsetSchedule(3, 96 * HOUR, params).filter((u) => u.kind === 'pump');
  assert.deepEqual(pumps({}), pumps({ busGap: [1, 60], busLoss: [10, 20] }));
});

test('taking the schedule in pieces gives the same upsets as all at once', () => {
  const u = createUpsets(11);
  const pieces = [];
  for (let t = 0; t <= 48 * HOUR; t += 7 * MIN) pieces.push(...dueUpsets(u, t));
  assert.deepEqual(pieces, upsetSchedule(11, 48 * HOUR));
});

test('a snapshot of the schedule replays identically', () => {
  const u = createUpsets(4);
  dueUpsets(u, 10 * HOUR);
  const copy = snapshotUpsets(u);
  assert.deepEqual(dueUpsets(u, 60 * HOUR), dueUpsets(copy, 60 * HOUR));
});
