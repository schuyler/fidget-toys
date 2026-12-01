import test from 'node:test';
import assert from 'node:assert/strict';
import { drawnRods, fuelColor, cutawayView, cutawaySVG } from '../src/cutaway.js';
import { createReactor, setControls, scram, advance } from '../src/sim.js';

const sorted = (a) => [...a].sort((x, y) => y - x);

test('the six drawn rods go in one after another: some fully in, one moving', () => {
  assert.deepEqual(drawnRods(0), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(drawnRods(60), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(sorted(drawnRods(23.75)), [1, 1, 0.375, 0, 0, 0]);
  // Each drawn rod is a tenth of the bank: the total matches.
  for (const r of [0, 7.5, 15, 33.25, 59]) {
    assert.ok(Math.abs(drawnRods(r).reduce((a, b) => a + b) - r / 10) < 1e-9, `${r} rods`);
  }
  // The moving rod isn't always at the edge: the first ten go in away from it.
  const first = drawnRods(5);
  assert.ok(first[0] === 0 && first[5] === 0);
});

test('on a scram, the withdrawn rods all travel together', () => {
  const v = drawnRods(0, { scramming: true, scramFrom: 0.25, scramX: 0.5 });
  assert.deepEqual(sorted(v), [1, 0.75, 0.5, 0.5, 0.5, 0.5]);
  assert.deepEqual(drawnRods(0, { scramming: true, scramFrom: 0.25, scramX: 1 }), [1, 1, 1, 1, 1, 1]);
});

test('the fuel goes from dull red to white with temperature', () => {
  assert.equal(fuelColor(0), '#7a2a1c');
  assert.equal(fuelColor(280), '#7a2a1c');
  assert.equal(fuelColor(1000), '#ff8a1e');
  assert.equal(fuelColor(5000), '#fff6d8');
  const bright = (c) => parseInt(c.slice(1, 3), 16) + parseInt(c.slice(3, 5), 16) + parseInt(c.slice(5, 7), 16);
  for (let t = 300; t < 2200; t += 100) assert.ok(bright(fuelColor(t + 100)) >= bright(fuelColor(t)), `${t} °C`);
});

test('the view follows the reactor, and the scram, without changing it', () => {
  const s = createReactor();
  const before = JSON.stringify(s);
  let v = cutawayView(s);
  assert.equal(JSON.stringify(s), before);
  assert.ok(Math.abs(v.rods.reduce((a, b) => a + b) - (s.rods * s.params.rodCount) / 10) < 1e-9);
  assert.equal(v.meltdown, false);
  setControls(s, { rodsTarget: 60 });
  for (let i = 0; i < 30; i++) advance(s, 0.1);
  assert.ok(cutawayView(s).rods.reduce((a, b) => a + b) > v.rods.reduce((a, b) => a + b), 'inserting rods moves them in');
  scram(s);
  for (let i = 0; i < 20; i++) advance(s, 0.1);
  v = cutawayView(s);
  assert.ok(s.scramX > 0);
  assert.ok(Math.abs(v.rods.reduce((a, b) => a + b) - (6 * (s.scramFrom + (1 - s.scramFrom) * s.scramX))) < 1e-9);
});

test('the drawing has no lettering', () => {
  assert.doesNotMatch(cutawaySVG(), /<text/);
});
