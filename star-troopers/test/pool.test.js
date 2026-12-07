import test from 'node:test';
import assert from 'node:assert/strict';
import { POOL, poolSeed } from '../src/pool.js';

test('the pool is 66 distinct seeds that a deal accepts', () => {
  assert.equal(POOL.length, 66);
  assert.equal(new Set(POOL).size, POOL.length);
  for (const s of POOL) assert.ok(Number.isInteger(s) && s >= 0 && s <= 0xffffffff, `seed ${s}`);
});

test('maps measured as badly skewed are not in the pool', () => {
  for (const s of [102766, 104126, 102744, 102817, 104694, 102859, 103762, 104094, 103800]) assert.equal(POOL.includes(s), false, `seed ${s}`);
});

test('poolSeed picks from the pool, and reaches all of it', () => {
  const seen = new Set();
  for (let i = 0; i < 20000; i++) {
    const s = poolSeed();
    assert.ok(POOL.includes(s));
    seen.add(s);
  }
  assert.equal(seen.size, POOL.length);
});
