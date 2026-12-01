import test from 'node:test';
import assert from 'node:assert/strict';
import { seg7 } from '../src/seg7.js';

/** The lit segments of each digit cell, as counts. */
const litPerDigit = (svg) => svg.split('<g ').slice(1).map((g) => (g.match(/<polygon class="on"/g) ?? []).length);
const width = (svg) => svg.match(/width:([\d.]+)em/)[1];

test('each digit lights its segments; a space lights none', () => {
  assert.deepEqual(litPerDigit(seg7('8 10')), [7, 0, 2, 6]);
  assert.deepEqual(litPerDigit(seg7('-')), [1]);
  // Every cell draws all seven segments, lit or not (the unlit ones are the ghosts).
  assert.equal((seg7('8 10').match(/<polygon /g) ?? []).length, 28);
});

test('a counter keeps its width while its digits change', () => {
  assert.equal(width(seg7(' 508')), width(seg7('1200')));
  assert.equal(width(seg7('00:06')), width(seg7('23:59')));
  assert.equal(width(seg7(' 5.00')), width(seg7('23.75')));
});

test('the colon and a decimal point are lit', () => {
  assert.equal((seg7('03:12').match(/<circle class="on"/g) ?? []).length, 2);
  const svg = seg7('23.75');
  assert.equal(litPerDigit(svg).length, 4, 'the point belongs to a digit, not a cell of its own');
  assert.equal((svg.match(/<circle class="on"/g) ?? []).length, 1);
  assert.ok(Number(width(svg)) > Number(width(seg7('2375'))), 'the point gets room of its own');
});
