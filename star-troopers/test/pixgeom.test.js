import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGrid } from '../src/hex.js';
import { pixLayout, cellAtPixel, HALF, HH } from '../src/pixgeom.js';

test('hexes tile exactly: every pixel inside the board belongs to one cell', () => {
  const g = createGrid(17, 25);
  const L = pixLayout(g);
  let count = 0;
  for (const c of L.cellAt) if (c >= 0) count++;
  // each hex's area, with no overlaps (an overlap would lose pixels from the count)
  const area = HALF.reduce((s, h) => s + 2 * h, 0);
  assert.equal(count, g.N * area);
  // a pixel between two rows' hexes, inside the board, belongs to someone
  const a = 3 * 17 + 5, b = g.nbr[a * 6 + 1] >= 0 ? g.nbr[a * 6 + 1] : g.nbr[a * 6];
  const mx = (L.cx[a] + L.cx[b]) >> 1, my = (L.cy[a] + L.cy[b]) >> 1;
  assert.ok(cellAtPixel(L, mx, my) === a || cellAtPixel(L, mx, my) === b);
});

test('each centre maps back to its own cell, flipped or not', () => {
  const g = createGrid(17, 25);
  for (const flip of [false, true]) {
    const L = pixLayout(g, flip);
    for (let i = 0; i < g.N; i++) assert.equal(cellAtPixel(L, L.cx[i], L.cy[i]), i);
  }
});

test('flipped, the board is turned round: the first cell is at the bottom right', () => {
  const g = createGrid(17, 25);
  const L = pixLayout(g), F = pixLayout(g, true);
  assert.equal(F.cx[0], L.W - L.cx[0]);
  assert.equal(F.oy[0], L.H - L.oy[0] - HH);
  assert.equal(cellAtPixel(L, -1, 5), -1);
  assert.equal(cellAtPixel(L, L.W + 3, 5), -1);
});

test('neighbours are next to each other on screen', () => {
  const g = createGrid(17, 25);
  const L = pixLayout(g);
  for (let i = 0; i < g.N; i++) for (let d = 0; d < 6; d++) {
    const n = g.nbr[i * 6 + d];
    if (n < 0) continue;
    const dist = Math.hypot(L.cx[n] - L.cx[i], L.cy[n] - L.cy[i]);
    assert.ok(dist > 23 && dist < 25, `cells ${i} and ${n} are ${dist} px apart`);
  }
});
