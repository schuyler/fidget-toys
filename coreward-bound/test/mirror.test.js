// The CPU and the sim are seat-blind: a position turned 180° (civs swapped,
// cell i -> N - 1 - i) plays out the mirrored way. tools/mirror.js has the
// check and runs it over more games; DESIGN.md ("Seat and move order") has
// why it matters. A few short games a size keep this to a few seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGame } from '../tools/mirror.js';

for (const [size, seed] of [['small', 1000], ['medium', 1001], ['large', 1002]]) {
  test(`mirror: the CPU and sim play a ${size} galaxy turned 180° the mirrored way`, () => {
    const r = checkGame(size, seed, 30);
    assert.ok(r.turns >= 20 && r.endsOk >= 10, `too few turns compared: ${JSON.stringify(r)}`);
    assert.equal(r.cpuDiverged, 0, `CPU chose a different action: ${JSON.stringify(r.examples[0])}`);
    // Scatter directions aren't mirrored (one d6 picks the same direction in
    // both games), so a turn's comparison stops there. Nothing else may differ.
    assert.deepEqual(Object.keys(r.causes).filter((k) => k !== 'scatter'), [], JSON.stringify(r.causes));
    assert.equal(r.endsBad, 0);
  });
}
