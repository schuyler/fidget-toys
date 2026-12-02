import test from 'node:test';
import assert from 'node:assert/strict';
import { ICONS, TONES } from '../src/icons.js';

test('every popover icon is a rectangle of known tones, with an outline round its edge pixels', () => {
  for (const [name, rows] of Object.entries(ICONS)) {
    const w = rows[0].length;
    assert.ok(rows.every((r) => r.length === w), `${name}: rows of different lengths`);
    for (const ch of rows.join('')) assert.ok(ch === '.' || ch in TONES, `${name}: unknown pixel '${ch}'`);
    // nothing coloured touches the transparent background directly: the outline is always between
    rows.forEach((r, y) => [...r].forEach((ch, x) => {
      if (ch === '.' || ch === '0') return;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = rows[y + dy]?.[x + dx] ?? '.';
        assert.notEqual(n, '.', `${name}: (${x}, ${y}) has no outline`);
      }
    }));
  }
});
