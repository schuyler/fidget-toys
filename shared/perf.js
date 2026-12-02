// @ts-check
// ?perf: frame timings on a real device, shared by every toy (#174).
//
// Two numbers, because each misses something the other catches:
//   draw      the JavaScript time spent preparing a frame (performance.now()
//             around the draw call). It leaves out the GPU's work, which the
//             browser does later.
//   interval  the gap between one requestAnimationFrame callback and the next.
//             It includes the GPU, but can't say which part was slow.
// Over the last couple of seconds, per mode (a game labels its modes, e.g.
// plotting and playback), it reports the average, the worst 5%, the single
// worst frame and the share of dropped frames. A chunk of island drawn once
// shows up as a rare spike that an average or a 95th percentile would hide,
// and one that has left the window by the time you look would be missed, so
// each mode also keeps a peak (the worst draw and interval since the page
// loaded, or since reset()) that never ages.
//
// Dropped frames are counted against this display's own refresh, not a fixed
// 16.7 ms: the window's median interval is one refresh, an interval of k
// refreshes (k = interval / median, rounded) missed k - 1 of them, and the
// share is missed over total refreshes. So a 120 Hz display and a 30 fps Low
// Power Mode phone are each judged fairly, and a 200 ms hitch counts as the
// dozen frames it cost. The limits: if nearly every frame is late, the median
// is the late interval and nothing reads as dropped (the fps figure still
// shows it), and with fewer than MIN_INTERVALS intervals the share is not
// reported. Intervals over MAX_INTERVAL are ignored: that is a hidden tab,
// not a slow frame.

/** Intervals longer than this (ms) are a hidden tab or a pause, not a slow frame. */
export const MAX_INTERVAL = 500;
/** Fewer intervals than this and the dropped share is not reported (null): the median means nothing yet. */
export const MIN_INTERVALS = 10;

/**
 * @typedef {{ n: number, draw: { avg: number, p95: number, worst: number }, interval: { avg: number, p95: number, worst: number, median: number }, dropped: number|null, fps: number, peak: { draw: number, interval: number } }} PerfSummary
 */

/** @param {number[]} sorted ascending @param {number} q 0..1 */
function quantile(sorted, q) {
  if (!sorted.length) return 0;
  return /** @type {number} */ (sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]);
}
const mean = (/** @type {number[]} */ xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Frame samples per mode, kept for `windowMs`. Pure: it never reads the clock.
 * @param {{ windowMs?: number }} [opts]
 */
export function createPerfStats({ windowMs = 2000 } = {}) {
  /** @type {Map<string, { t: number, draw: number, interval: number }[]>} */
  const modes = new Map();
  /** @type {Map<string, { draw: number, interval: number }>} the worst draw and interval of each mode, never aged */
  const peaks = new Map();
  /** The time of the latest frame of any mode: every window ends here, so a mode the game has left ages out. */
  let latest = -Infinity;

  /** The mode's frames still inside the window. @param {string} mode */
  function live(mode) {
    const cut = latest - windowMs;
    return (modes.get(mode) ?? []).filter((f) => f.t >= cut);
  }

  /**
   * One frame. `interval` is ms since the previous frame's callback, or null for the first.
   * @param {string} mode @param {number} now ms @param {number} draw ms of JS to draw it @param {number|null} interval
   */
  function record(mode, now, draw, interval) {
    let list = modes.get(mode);
    if (!list) modes.set(mode, (list = []));
    list.push({ t: now, draw, interval: interval !== null && interval <= MAX_INTERVAL ? interval : NaN });
    latest = Math.max(latest, now);
    const pk = peaks.get(mode) ?? { draw: 0, interval: 0 };
    pk.draw = Math.max(pk.draw, draw);
    if (interval !== null && interval <= MAX_INTERVAL) pk.interval = Math.max(pk.interval, interval);
    peaks.set(mode, pk);
    const cut = latest - windowMs;
    let drop = 0;
    while (drop < list.length && /** @type {{ t: number }} */ (list[drop]).t < cut) drop++;
    if (drop) list.splice(0, drop);
  }

  /** @param {string} mode @returns {PerfSummary|null} null until the mode has a frame */
  function summary(mode) {
    const list = live(mode);
    if (!list.length) return null;
    const draws = list.map((f) => f.draw).sort((a, b) => a - b);
    const ints = list.map((f) => f.interval).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
    const median = quantile(ints, 0.5);
    let missed = 0, total = 0;
    for (const x of ints) {
      const k = Math.max(1, Math.round(x / median));
      total += k;
      missed += k - 1;
    }
    const avgInt = mean(ints);
    return {
      n: list.length,
      draw: { avg: mean(draws), p95: quantile(draws, 0.95), worst: draws[draws.length - 1] ?? 0 },
      interval: { avg: avgInt, p95: quantile(ints, 0.95), worst: ints[ints.length - 1] ?? 0, median },
      dropped: ints.length >= MIN_INTERVALS && total > 0 ? missed / total : null,
      fps: avgInt > 0 ? 1000 / avgInt : 0,
      peak: { ...(peaks.get(mode) ?? { draw: 0, interval: 0 }) },
    };
  }

  /** The modes with frames in the window. */
  const active = () => [...modes.keys()].filter((m) => live(m).length);

  /** Forget every peak (not the window). */
  const reset = () => peaks.clear();

  return { record, summary, modes: active, reset };
}

/**
 * The readout for a mode: four short lines, so it fits a phone's width.
 * @param {string} mode @param {PerfSummary|null} s
 * @returns {string[]}
 */
export function formatPerf(mode, s) {
  if (!s) return [`${mode}: no frames`];
  const f = (/** @type {number} */ x) => x.toFixed(1);
  return [
    mode,
    `draw ${f(s.draw.avg)} · p95 ${f(s.draw.p95)} · worst ${f(s.draw.worst)} ms`,
    `frame ${f(s.interval.avg)} ms · ${Math.round(s.fps)} fps · worst ${f(s.interval.worst)}`,
    `dropped ${s.dropped === null ? '–' : Math.round(s.dropped * 100) + '%'} · peak ${f(s.peak.draw)} / ${f(s.peak.interval)}`,
  ];
}
