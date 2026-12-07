import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitize, paramsFor, flagsFrom, DEFAULT_SETTINGS, CHOICES, FORCES, FLAGS } from '../src/settings.js';
import { squadSizes, DEFAULTS } from '../src/sim.js';

test('R2: every settings choice plays the 1977 rules (the defaults), with command, Meeting', () => {
  for (const you of ['terrans', 'orrin', 'vell']) for (const swarms of [true, false]) {
    const p = paramsFor({ ...DEFAULT_SETTINGS, you }, 7, { swarms });
    assert.equal(p.combat ?? DEFAULTS.combat, 'dice');
    assert.equal(p.command, 1);
    assert.equal(p.scenario, 'meeting');
    assert.equal(p.seed, 7);
  }
});

test('R3: forces come from the FORCES table, by each side\'s faction', () => {
  for (const forces of /** @type {const} */ (['lighter', 'standard'])) {
    for (const you of ['terrans', 'orrin', 'vell']) for (const enemy of ['terrans', 'orrin', 'vell']) {
      const p = paramsFor({ ...DEFAULT_SETTINGS, you, enemy, forces }, 1);
      assert.equal(p.faction0, you);
      assert.equal(p.faction1, enemy);
      assert.deepEqual(squadSizes({ ...DEFAULTS, ...p }), [FORCES[forces][you], FORCES[forces][enemy]]);
    }
  }
  assert.deepEqual(FORCES.lighter, { orrin: 4, terrans: 6, vell: 5 });
  assert.deepEqual(FORCES.standard, { orrin: 7, terrans: 10, vell: 8 });
});

test('R3: six settings; the defaults: you Terrans, enemy Orrin, CPU Easy, Lighter forces, some terrain, 30 s clock', () => {
  assert.deepEqual(Object.keys(CHOICES), ['you', 'enemy', 'cpu', 'forces', 'terrain', 'clock']);
  assert.deepEqual(DEFAULT_SETTINGS, { you: 'terrans', enemy: 'orrin', cpu: 'easy', forces: 'lighter', terrain: 'some', clock: '30' });
});

test('R3: terrain maps onto the sim parameters', () => {
  for (const terrain of ['open', 'some', 'dense']) assert.equal(paramsFor({ ...DEFAULT_SETTINGS, terrain }, 1).terrain, terrain);
});

test('swarms are part of the game (#151): on unless the URL\'s feature flag says swarms=off', () => {
  assert.deepEqual(FLAGS, { swarms: true, mirrored: false });
  assert.equal(paramsFor(DEFAULT_SETTINGS, 1).swarm, 1);
  assert.equal(paramsFor(DEFAULT_SETTINGS, 1, { swarms: false }).swarm, 0);
  const q = (s) => flagsFrom(new URLSearchParams(s));
  assert.deepEqual(q(''), { swarms: true, mirrored: false });
  assert.deepEqual(q('?debug&swarms=off'), { swarms: false, mirrored: false });
  assert.deepEqual(q('?swarms=on'), { swarms: true, mirrored: false });
  assert.deepEqual(q('?swarms=no'), { swarms: true, mirrored: false }, 'only "off" turns them off');
  // A stored setting from before is dropped, not obeyed.
  assert.equal('swarms' in sanitize({ swarms: 'off' }), false);
});

test('the mirrored flag is on only for mirrored=1, and is a flag, not a setting', () => {
  const q = (s) => flagsFrom(new URLSearchParams(s));
  assert.equal(q('?mirrored=1').mirrored, true);
  assert.deepEqual(q('?mirrored=1&swarms=off'), { swarms: false, mirrored: true });
  assert.equal(q('?mirrored=0').mirrored, false, 'only "1" turns it on');
  assert.equal(q('?mirrored').mirrored, false);
  assert.equal('mirrored' in sanitize({ mirrored: 1 }), false, 'a flag is not a setting');
});

test('R3: stored settings are sanitized: junk and partial values fall back to the defaults', () => {
  assert.deepEqual(sanitize(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitize('nope'), DEFAULT_SETTINGS);
  assert.deepEqual(sanitize({ you: 'xeno', cpu: 'brutal', forces: 3 }), DEFAULT_SETTINGS);
  const s = sanitize({ you: 'vell', enemy: 'terrans', cpu: 'hard', forces: 'standard', terrain: 'dense', clock: 'off', extra: 1 });
  assert.deepEqual(s, { you: 'vell', enemy: 'terrans', cpu: 'hard', forces: 'standard', terrain: 'dense', clock: 'off' });
  assert.equal(sanitize({ clock: '45' }).clock, '30');
  assert.deepEqual(sanitize({ you: 'orrin' }), { ...DEFAULT_SETTINGS, you: 'orrin' });
});
