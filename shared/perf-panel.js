// @ts-check
// The ?perf readout and the two calls a toy's frame loop makes. Plain text,
// refreshed about twice a second (and only when it changed), pointer-events:
// none, like multiplayer/netpanel.js, so it stays out of the numbers it shows.
// Nothing is drawn or computed per frame beyond two timestamps and an array
// push. It sits on the left edge, a few lines tall and narrow, so it fits a
// phone's width and stays off the controls along the top and bottom (the
// network panel is top left).
//
// A toy loads this only when the URL has ?perf, with a dynamic import, so a
// normal visit never fetches it:
//   let perf = null;
//   if (query.has('perf')) import('../../shared/perf-panel.js').then((m) => { perf = m.createPerf(query); });

import { createPerfStats, formatPerf } from './perf.js';

/**
 * Returns null unless the URL has ?perf, so a toy can call `perf?.begin(now)`
 * and the game is untouched with the flag off. Also exposes
 * `window.perfSummary(mode)` and `window.perfReset()` (clears the peaks).
 *
 * @param {URLSearchParams} query
 * @returns {{ begin: (now: number) => void, end: (mode: string) => void, stats: ReturnType<typeof createPerfStats> } | null}
 */
export function createPerf(query) {
  if (!query.has('perf')) return null;
  const stats = createPerfStats();
  const div = document.createElement('div');
  div.setAttribute('data-perfpanel', '');
  div.style.cssText = 'position:fixed;left:4px;top:38%;z-index:10;pointer-events:none;white-space:pre;max-width:calc(100vw - 8px);overflow:hidden;'
    + 'font:10px/1.3 ui-monospace,monospace;color:#cfd6e6;background:rgba(0,0,0,0.6);padding:3px 6px;border-radius:4px';
  document.body.append(div);
  const update = () => {
    const text = stats.modes().map((m) => formatPerf(m, stats.summary(m)).join('\n')).join('\n\n') || 'perf: waiting for frames';
    if (text !== div.textContent) div.textContent = text;
  };
  update();
  setInterval(update, 500);
  /** @type {any} */ (window).perfSummary = (/** @type {string} */ mode) => stats.summary(mode);
  /** @type {any} */ (window).perfReset = () => stats.reset();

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
