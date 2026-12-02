import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlternating, createSimultaneous, createClock, clockMs } from '../turns.js';

const copy = (m) => JSON.parse(JSON.stringify(m));

test('alternating: actions arrive in order and hashes agree', () => {
  const wire = [];
  const a = createAlternating((m) => wire.push(copy(m)));
  const b = createAlternating(() => {});
  let sa = 0, sb = 0;
  for (const n of [3, 5, 7]) { sa = sa * 31 + n; a.sent({ n }, sa); }
  for (const m of wire) assert.equal(b.receive(m), true);
  assert.equal(b.waiting, 3);
  let m;
  while ((m = b.next())) { sb = sb * 31 + m.a.n; assert.equal(b.check(m, sb), true); }
  assert.equal(b.desyncAt, -1);
});

test('alternating: a different hash is a desync at that action', () => {
  const wire = [];
  const a = createAlternating((m) => wire.push(copy(m)));
  const b = createAlternating(() => {});
  a.sent('x', 1);
  a.sent('y', 2);
  wire.forEach((m) => b.receive(m));
  b.check(b.next(), 1);
  assert.equal(b.check(b.next(), 99), false);
  assert.equal(b.desyncAt, 2);
});

test('alternating: a gap in numbering is refused', () => {
  const b = createAlternating(() => {});
  assert.equal(b.receive({ k: 'a', n: 2, a: 0, h: 0 }), false);
  assert.equal(b.desyncAt, 1);
});

test('simultaneous: ready once both commit, either order, then hashes compare', () => {
  const wires = [[], []];
  const s = [0, 1].map((seat) => createSimultaneous(2, seat, (m) => wires[1 - seat].push(copy(m))));
  const deliver = () => { for (const seat of [0, 1]) while (wires[seat].length) s[seat].receive(1 - seat, wires[seat].shift(), 5); };
  s[1].commit(1, { who: 1 }, 3);
  deliver();
  assert.equal(s[0].committed(1, 1), true);
  assert.equal(s[0].arrivedAt(1, 1), 5);
  assert.equal(s[0].ready(1), false);
  assert.equal(s[0].commit(1, { who: 0 }), true);
  assert.equal(s[0].commit(1, { who: 0 }), false, 'orders lock once');
  deliver();
  for (const x of s) {
    assert.equal(x.ready(1), true);
    assert.deepEqual(x.take(1), [{ who: 0 }, { who: 1 }]);
    assert.equal(x.ready(1), false);
  }
  s[0].resolved(1, 1234);
  s[1].resolved(1, 1234);
  deliver();
  assert.equal(s[0].desyncAt, -1);
  assert.equal(s[1].desyncAt, -1);
  s[0].resolved(2, 1);
  s[1].resolved(2, 2);
  deliver();
  assert.equal(s[0].desyncAt, 2);
  assert.equal(s[1].desyncAt, 2);
});

test('simultaneous: resolved() reports a desync when the other hash came first (#209)', () => {
  const wires = [[], []];
  const s = [0, 1].map((seat) => createSimultaneous(2, seat, (m) => wires[1 - seat].push(copy(m))));
  const deliver = (seat) => { while (wires[seat].length) s[seat].receive(1 - seat, wires[seat].shift()); };
  assert.equal(s[0].resolved(1, 7), true, 'no answer yet is not a disagreement');
  deliver(1);
  assert.equal(s[1].resolved(1, 7), true);
  assert.equal(s[0].resolved(2, 1), true);
  deliver(1); // seat 1 has seat 0's hash before resolving turn 2
  assert.equal(s[1].resolved(2, 2), false);
  assert.equal(s[1].desyncAt, 2);
  assert.equal(s[1].resolved(3, 5), false, 'stays false after');
});

test('simultaneous: orders twice for one turn break the protocol', () => {
  const s = createSimultaneous(2, 0, () => {});
  assert.equal(s.receive(1, { k: 'o', t: 1, o: 'a' }), true);
  assert.equal(s.receive(1, { k: 'o', t: 1, o: 'b' }), false);
});

test('clock', () => {
  const c = createClock(30000);
  assert.equal(c.left(0), null);
  c.start(1000);
  c.start(5000); // already running: keeps its start
  assert.equal(c.left(11000), 20000);
  assert.equal(c.expired(30999), false);
  assert.equal(c.expired(31000), true);
  c.stop();
  assert.equal(c.running, false);
  const off = createClock(0);
  off.start(0);
  assert.equal(off.left(1e9), null);
  assert.equal(off.expired(1e9), false);
  assert.equal(clockMs('30'), 30000);
  assert.equal(clockMs('off'), 0);
  assert.equal(clockMs('nonsense'), 0);
});
