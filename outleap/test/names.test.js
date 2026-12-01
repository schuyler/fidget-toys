import test from 'node:test';
import assert from 'node:assert/strict';
import { CIV_NAMES, SINGULAR, civNames, neutralNames } from '../src/names.js';

test('two different names from the list, the same for the same seed', () => {
  for (let seed = 0; seed < 200; seed++) {
    const [a, b] = civNames(seed);
    assert.ok(CIV_NAMES.includes(a) && CIV_NAMES.includes(b));
    assert.notEqual(a, b);
    assert.deepEqual(civNames(seed), [a, b]);
  }
});

test('every name turns up as seeds vary', () => {
  const seen = new Set();
  for (let seed = 0; seed < 200; seed++) for (const n of civNames(seed)) seen.add(n);
  assert.equal(seen.size, CIV_NAMES.length);
});

test('neutrals get the names the civs leave, each once, the same for the same seed', () => {
  for (let seed = 0; seed < 200; seed++) {
    const civs = civNames(seed), ns = neutralNames(seed, 4);
    assert.equal(new Set([...civs, ...ns]).size, CIV_NAMES.length);
    assert.deepEqual(neutralNames(seed, 4), ns);
  }
});

test('every name has a singular', () => {
  for (const n of CIV_NAMES) assert.ok(SINGULAR[n]);
});
