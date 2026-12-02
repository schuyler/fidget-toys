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
// worst frame (a chunk of island drawn once shows up as a rare spike that an
// average or a 95th percentile would hide), and the share of dropped frames.
//
// A frame is dropped when its interval is over 1.5 x the window's median
// interval, so a 120 Hz display and a 30 fps Low Power Mode phone are each
// judged against their own refresh, not a fixed 16.7 ms. Intervals over
// MAX_INTERVAL are ignored: that is a hidden tab, not a slow frame.

/** Intervals longer than this (ms) are a hidden tab or a pause, not a slow frame. */
export const MAX_INTERVAL = 500;
/** A frame is dropped when its interval is this many times the median. */
export const DROP_FACTOR = 1.5;

/**
 * @typedef {{ n: number, draw: { avg: number, p95: number, worst: number }, interval: { avg: number, p95: number, worst: number, median: number }, dropped: number, fps: number }} PerfSummary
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
    const late = ints.filter((x) => x > median * DROP_FACTOR).length;
    const avgInt = mean(ints);
    return {
      n: list.length,
      draw: { avg: mean(draws), p95: quantile(draws, 0.95), worst: draws[draws.length - 1] ?? 0 },
      interval: { avg: avgInt, p95: quantile(ints, 0.95), worst: ints[ints.length - 1] ?? 0, median },
      dropped: ints.length ? late / ints.length : 0,
      fps: avgInt > 0 ? 1000 / avgInt : 0,
    };
  }

  /** The modes with frames in the window. */
  const active = () => [...modes.keys()].filter((m) => live(m).length);

  return { record, summary, modes: active };
}

/**
 * The one-line readout for a mode.
 * @param {string} mode @param {PerfSummary|null} s
 */
export function formatPerf(mode, s) {
  if (!s) return `${mode}: no frames`;
  const f = (/** @type {number} */ x) => x.toFixed(1);
  return `${mode} · draw avg ${f(s.draw.avg)} p95 ${f(s.draw.p95)} worst ${f(s.draw.worst)} ms`
    + ` · frame ${f(s.interval.avg)} ms (${Math.round(s.fps)} fps) worst ${f(s.interval.worst)}`
    + ` · dropped ${Math.round(s.dropped * 100)}%`;
}
