import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSound, newLayer, convertLayer, soundLength, FIELDS, RANGES } from '../patch.js';

test('a new layer has exactly the fields its kind shows, each inside its slider range', () => {
  for (const kind of /** @type {const} */ (['tone', 'noise'])) {
    const l = newLayer(kind);
    assert.deepEqual(Object.keys(l).filter((k) => k !== 'kind').sort(), [...FIELDS[kind]].sort());
    for (const [k, v] of Object.entries(l)) {
      const r = RANGES[k];
      if (r && typeof v === 'number') assert.ok(r.min <= v && v <= r.max, `${kind}.${k}=${v}`);
    }
  }
});

test('converting a layer keeps the shared fields and fills the rest', () => {
  const t = { ...newLayer('tone'), f0: 300, f1: 150, at: 0.2, dur: 0.5, vol: 0.4, jitterPitch: 2 };
  const n = convertLayer(t, 'noise');
  assert.equal(n.kind, 'noise');
  assert.deepEqual([n.f0, n.f1, n.at, n.dur, n.vol, n.jitterPitch], [300, 150, 0.2, 0.5, 0.4, 2]);
  assert.equal(n.color, 'white');
  assert.equal(/** @type {any} */ (n).notes, undefined);
  assert.equal(convertLayer(n, 'tone').wave, 'sine');
});

test('a sound lasts until its last layer ends, melody notes included', () => {
  const s = newSound();
  s.layers[0] = { ...s.layers[0], at: 0.1, attack: 0.01, dur: 0.2, notes: [0, 4, 7], every: 0.15 };
  s.layers.push({ ...newLayer('noise'), at: 0, attack: 0.003, dur: 0.3 });
  assert.equal(Number(soundLength(s).toFixed(3)), Number((0.1 + 2 * 0.15 + 0.21).toFixed(3)));
});
