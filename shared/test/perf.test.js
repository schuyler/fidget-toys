import test from 'node:test';
import assert from 'node:assert/strict';
import { createPerfStats, formatPerf, MAX_INTERVAL } from '../perf.js';

/** Feed frames at a steady `interval`, each taking `draw` ms. */
function feed(stats, mode, { frames, interval, draw, from = 0 }) {
  for (let i = 0; i < frames; i++) stats.record(mode, from + i * interval, draw, i === 0 && from === 0 ? null : interval);
}

test('a steady 60 Hz run: averages equal the input, nothing dropped, 60 fps', () => {
  const s = createPerfStats();
  feed(s, 'play', { frames: 100, interval: 1000 / 60, draw: 2 });
  const r = s.summary('play');
  assert.equal(r.draw.avg, 2);
  assert.equal(r.draw.worst, 2);
  assert.ok(Math.abs(r.interval.avg - 1000 / 60) < 1e-9);
  assert.equal(r.dropped, 0);
  assert.equal(Math.round(r.fps), 60);
});

test('one slow frame shows as the worst frame, not in the average or the 95th percentile', () => {
  const s = createPerfStats({ windowMs: 5000 });
  feed(s, 'play', { frames: 199, interval: 16, draw: 1 });
  s.record('play', 199 * 16 + 16, 45, 16); // one chunk of island: 45 ms of drawing
  const r = s.summary('play');
  assert.equal(r.draw.worst, 45, 'the worst frame is the spike (#107)');
  assert.equal(r.draw.p95, 1, 'a 95th percentile would hide it');
  assert.ok(r.draw.avg < 1.3, `and so would the average (${r.draw.avg})`);
});

test('dropped means late against this display\'s own median, so 120 Hz and 30 fps are each fair', () => {
  for (const hz of [120, 60, 30]) {
    const iv = 1000 / hz;
    const s = createPerfStats();
    feed(s, 'play', { frames: 60, interval: iv, draw: 1 });
    assert.equal(s.summary('play').dropped, 0, `${hz} Hz steady: none dropped`);
    // every 10th frame arrives two intervals late: it cost one refresh, so 10 missed of 110
    const t = createPerfStats();
    for (let i = 0; i < 100; i++) t.record('play', i * iv, 1, i % 10 === 0 ? iv * 2 : iv);
    assert.ok(Math.abs(t.summary('play').dropped - 10 / 110) < 1e-9, `${hz} Hz with one frame in ten twice as late: 10 of 110 refreshes missed`);
  }
});

test('modes keep separate windows, and a mode the game has left ages out', () => {
  const s = createPerfStats({ windowMs: 1000 });
  feed(s, 'plot', { frames: 10, interval: 16, draw: 8 });
  feed(s, 'playback', { frames: 10, interval: 16, draw: 3 });
  assert.equal(s.summary('plot').draw.avg, 8);
  assert.equal(s.summary('playback').draw.avg, 3);
  assert.deepEqual(s.modes().sort(), ['playback', 'plot']);
  s.record('plot', 5000, 1, 16); // far later, in plot: playback has had no frames for 5 s
  assert.equal(s.summary('plot').n, 1, 'the earlier plot frames are out of the window');
  assert.equal(s.summary('playback'), null, 'and so is playback, though it recorded nothing new');
  assert.deepEqual(s.modes(), ['plot'], 'so the readout stops listing it');
});

test('a long hitch counts as the refreshes it cost, not as one frame', () => {
  const s = createPerfStats({ windowMs: 5000 });
  feed(s, 'play', { frames: 60, interval: 16, draw: 1 });
  s.record('play', 61 * 16 + 200, 1, 200); // a 200 ms stall: about 12 refreshes
  const r = s.summary('play');
  assert.ok(r.dropped > 0.1 && r.dropped < 0.2, `about 12 of 73 refreshes (${r.dropped})`);
});

test('the dropped share is not reported until there are enough intervals', () => {
  const s = createPerfStats();
  feed(s, 'play', { frames: 5, interval: 16, draw: 1 });
  assert.equal(s.summary('play').dropped, null);
  assert.deepEqual(formatPerf('play', s.summary('play'))[3], 'dropped – · peak 1.0 / 16.0');
});

test('the peak never ages out of the window, and reset clears it', () => {
  const s = createPerfStats({ windowMs: 1000 });
  s.record('play', 0, 45, 16); // a chunk of island
  feed(s, 'play', { frames: 200, interval: 16, draw: 1, from: 100 });
  const r = s.summary('play');
  assert.equal(r.draw.worst, 1, 'the spike has left the window');
  assert.equal(r.peak.draw, 45, 'but the peak still has it (#107)');
  s.reset();
  assert.equal(s.summary('play').peak.draw, 0);
});

test('a gap over MAX_INTERVAL (a hidden tab) is not counted as a slow frame', () => {
  const s = createPerfStats({ windowMs: 60000 }); // long enough to hold the frames before and after the gap
  feed(s, 'play', { frames: 20, interval: 16, draw: 1 });
  s.record('play', 20 * 16 + 30000, 1, 30000); // the tab came back after 30 s
  const r = s.summary('play');
  assert.ok(r.interval.worst <= MAX_INTERVAL, `worst interval ${r.interval.worst}`);
  assert.equal(r.dropped, 0);
});

test('no frames: summary is null and the line says so', () => {
  const s = createPerfStats();
  assert.equal(s.summary('play'), null);
  assert.deepEqual(formatPerf('play', null), ['play: no frames']);
});

test('the readout line names the mode and every figure', () => {
  const s = createPerfStats();
  feed(s, 'plot', { frames: 30, interval: 16, draw: 2 });
  const lines = formatPerf('plot', s.summary('plot'));
  assert.deepEqual(lines, ['plot', 'draw 2.0 · p95 2.0 · worst 2.0 ms', 'frame 16.0 ms · 63 fps · worst 16.0', 'dropped 0% · peak 2.0 / 16.0']);
  assert.ok(lines.every((l) => l.length <= 40), 'short enough for a phone');
});
