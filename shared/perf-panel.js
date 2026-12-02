// @ts-check
// The ?perf readout and the two calls a toy's frame loop makes. Plain text,
// refreshed about twice a second, pointer-events: none, like
// multiplayer/netpanel.js, so it stays out of the numbers it shows. Nothing is
// drawn or computed per frame beyond two timestamps and a small buffer.

import { createPerfStats, formatPerf } from './perf.js';

/**
 * Returns null unless the URL has ?perf, so a toy can call `perf?.begin(now)`
 * and the game is untouched with the flag off. Also exposes
 * `window.perfSummary(mode)` for browser tests.
 *
 * @param {URLSearchParams} query
 * @returns {{ begin: (now: number) => void, end: (mode: string) => void, stats: ReturnType<typeof createPerfStats> } | null}
 */
export function createPerf(query) {
  if (!query.has('perf')) return null;
  const stats = createPerfStats();
  const div = document.createElement('div');
  div.setAttribute('data-perfpanel', '');
  div.style.cssText = 'position:fixed;top:4px;right:4px;z-index:10;pointer-events:none;white-space:pre;text-align:right;'
    + 'font:11px/1.3 ui-monospace,monospace;color:#cfd6e6;background:rgba(0,0,0,0.55);padding:3px 6px;border-radius:4px';
  document.body.append(div);
  const update = () => { div.textContent = stats.modes().map((m) => formatPerf(m, stats.summary(m))).join('\n') || 'perf: waiting for frames'; };
  update();
  setInterval(update, 500);
  /** @type {any} */ (window).perfSummary = (/** @type {string} */ mode) => stats.summary(mode);

  /** @type {number|null} */ let last = null;
  /** @type {number|null} */ let interval = null;
  let t0 = 0;
  return {
    stats,
    /** Call just before the draw call, with the frame's requestAnimationFrame timestamp. @param {number} now */
    begin(now) {
      interval = last === null ? null : now - last;
      last = now;
      t0 = performance.now();
    },
    /** Call just after the draw call, naming the mode ('plot', 'playback', 'play'...). @param {string} mode */
    end(mode) {
      const t1 = performance.now();
      stats.record(mode, t1, t1 - t0, interval);
    },
  };
}
