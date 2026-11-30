import test from 'node:test';
import assert from 'node:assert/strict';
import { WORLDS, SPRITES } from '../src/sprites.js';
import { skyKeys, siteKeys } from '../src/backdrop.js';

const worlds = Object.entries(WORLDS);

test('every world has the same palette keys', () => {
  const keys = Object.keys(WORLDS.dusk).sort();
  for (const [name, pal] of worlds) assert.deepEqual(Object.keys(pal).sort(), keys, name);
});

test('every sprite pixel maps to a key every world has, and rows are one width', () => {
  for (const [name, s] of Object.entries(SPRITES)) {
    assert.ok(s.rows.every((r) => r.length === s.w), `${name}: rows of one width`);
    for (const ch of new Set(s.rows.join(''))) {
      if (ch === '.') continue;
      const key = s.legend[ch];
      assert.ok(key, `${name}: '${ch}' has no legend entry`);
      for (const [w, pal] of worlds) assert.ok(pal[key], `${name}: key ${key} missing in ${w}`);
    }
  }
});

test('the sites and the sky use only palette keys', () => {
  for (const owner of [-1, 0, 1]) for (let f = 0; f < 4; f++) {
    for (const k of siteKeys(f, owner).buf) if (k) assert.ok(WORLDS.dusk[k], `site key ${k}`);
  }
  const sky = skyKeys(64, 1);
  assert.equal(sky.length, 64 * 64);
  for (const k of new Set(sky)) assert.ok(WORLDS.dusk[k], `sky key ${k}`);
});

test("an owned site's lights are the owner's colour; an unowned one's white", () => {
  const has = (owner, key) => siteKeys(0, owner).buf.includes(key);
  assert.ok(has(-1, 'x4') && !has(-1, 'cy'));
  assert.ok(has(0, 'A3') && !has(0, 'E3') && !has(0, 'cy'));
  assert.ok(has(1, 'E3') && !has(1, 'A3'));
});
