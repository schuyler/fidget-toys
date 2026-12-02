import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clone, diff, apply, rangeFor, leaves, getPath, setPath } from '../params.js';
import { PARAMS as DS } from '../../dot-swarm/src/audio.js';
import { PARAMS as WS } from '../../wooden-ships/src/audio.js';

test('diff is empty for an unchanged copy, and sparse for a change', () => {
  const cur = clone(WS);
  assert.equal(diff(WS, cur), undefined);
  cur.gun.crack.vol = 2;
  cur.gun.pitch = [0.8, 1.2];
  assert.deepEqual(diff(WS, cur), { gun: { crack: { vol: 2 }, pitch: [0.8, 1.2] } });
});

test('apply writes in place and returns what it could not apply', () => {
  const cur = clone(DS);
  const held = cur.capture;
  const skipped = apply(cur, { capture: { vol: 0.2, gone: 1 }, nope: { a: 1 }, go: { wave: 3 } });
  assert.equal(held.vol, 0.2, 'the same object, so a synth holding it hears the change');
  assert.deepEqual(skipped, ['capture.gone', 'nope', 'go.wave']);
  assert.equal(cur.go.wave, 'sine');
});

test('diff then apply round-trips onto fresh defaults', () => {
  const cur = clone(WS);
  cur.end.won = [1, 2];
  cur.hit.knock.wave = 'sine';
  const fresh = clone(WS);
  assert.deepEqual(apply(fresh, /** @type {any} */ (diff(WS, cur))), []);
  assert.deepEqual(fresh, cur);
});

test('rangeFor puts the default inside the range, log for frequencies', () => {
  for (const [path, key, v] of [...leaves(DS), ...leaves(WS)]) {
    if (typeof v !== 'number') continue;
    const r = rangeFor(key, v);
    assert.ok(r.min <= v && v <= r.max, `${path}=${v} in ${r.min}..${r.max}`);
  }
  assert.equal(rangeFor('f0', 660).log, true);
  assert.equal(rangeFor('nearM', 220).log, false);
  assert.equal(rangeFor('max', 3).step, 1);
});

test('leaves, getPath and setPath agree', () => {
  const cur = clone(DS);
  const all = leaves(cur);
  assert.ok(all.some(([p]) => p === 'capture.notes.2'));
  setPath(cur, 'capture.notes.2', 1.4);
  assert.equal(getPath(cur, 'capture.notes.2'), 1.4);
});
