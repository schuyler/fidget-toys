import test from 'node:test';
import assert from 'node:assert/strict';
import { createGrid, cellAt } from '../src/hex.js';
import { cellCenter } from '../src/geom.js';
import { acrossTable, outline, smooth, inside } from '../src/regions.js';
import { createRng } from '../src/rng.js';

const grid = createGrid(9, 9);
const centres = [...Array(grid.N)].map((_, i) => /** @type {[number, number]} */ (cellCenter(grid, i, 1)));
const across = acrossTable(centres);
const C = (col, row) => cellAt(grid, col, row);

test('the cell across each edge is a neighbour, and the table is symmetric', () => {
  const mid = C(4, 4);
  const ns = [...across.slice(mid * 6, mid * 6 + 6)];
  assert.equal(new Set(ns).size, 6);
  for (const n of ns) assert.ok(n >= 0 && [...grid.nbr.slice(mid * 6, mid * 6 + 6)].includes(n));
  for (let i = 0; i < grid.N; i++) for (let k = 0; k < 6; k++) {
    const n = across[i * 6 + k];
    if (n >= 0) assert.equal(across[n * 6 + ((k + 3) % 6)], i, 'the edge seen from the other side');
  }
});

test('one hex is one loop of six corners; two touching hexes, one loop of ten', () => {
  const one = outline(centres, across, (i) => i === C(4, 4));
  assert.equal(one.length, 1);
  assert.equal(one[0].length, 6);
  const n = across[C(4, 4) * 6];
  const two = outline(centres, across, (i) => i === C(4, 4) || i === n);
  assert.equal(two.length, 1);
  assert.equal(two[0].length, 10);
});

test('a ring of six round an empty cell has an outline and a hole', () => {
  const mid = C(4, 4);
  const ring = new Set(across.slice(mid * 6, mid * 6 + 6));
  const loops = outline(centres, across, (i) => ring.has(i));
  assert.equal(loops.length, 2);
  assert.ok(!inside(loops, ...centres[mid]), 'the middle is a hole');
  for (const i of ring) assert.ok(inside(loops, ...centres[i]));
});

test('after smoothing, every cell centre is still on its own side of the outline', () => {
  const rng = createRng(5);
  for (let trial = 0; trial < 20; trial++) {
    const set = new Uint8Array(grid.N).map(() => (rng.int(3) === 0 ? 1 : 0));
    const loops = outline(centres, across, (i) => set[i] === 1).map((l) => smooth(l, 3));
    for (let i = 0; i < grid.N; i++) assert.equal(inside(loops, ...centres[i]), set[i] === 1, `cell ${i}, trial ${trial}`);
  }
});

test('the board edge closes the outline', () => {
  const loops = outline(centres, across, () => true);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, [...across].filter((n) => n < 0).length, 'one corner per edge on the rim');
});
