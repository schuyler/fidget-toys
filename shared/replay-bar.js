// @ts-check
// A replay's controls: play or pause, a timeline to tap or drag, and close.
// Styled by replay-bar.css; the page's own CSS says where the bar goes.

const HTML = `
  <button id="replay-play" aria-label="Pause">
    <svg class="pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>
    <svg class="play" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>
  </button>
  <div id="replay-timeline">
    <canvas id="replay-graph" aria-hidden="true"></canvas>
    <input id="replay-at" type="range" min="0" step="1" aria-label="Time">
  </div>
  <button id="replay-close" aria-label="Close replay">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>
  </button>`;

/**
 * What the timeline shows: length in ticks, and over it, your share of
 * something. share(i): 0..1 after tick i + 1. mine, theirs: colors.
 * @typedef {{ length: number, share: (i: number) => number, mine: string, theirs: string }} Timeline
 */

/**
 * @param {HTMLElement} el  the bar, hidden until open()
 * @param {{ toggle: () => void, seek: (tick: number) => void, hold: (held: boolean) => void, close: () => void }} on
 */
export function createReplayBar(el, on) {
  el.classList.add('replay-bar');
  el.innerHTML = HTML;
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (el.querySelector(`#${id}`));
  const play = $('replay-play'), timeline = $('replay-timeline');
  const at = /** @type {HTMLInputElement} */ ($('replay-at'));
  const graph = /** @type {HTMLCanvasElement} */ ($('replay-graph'));
  /** @type {Timeline | null} */
  let shown = null;
  /** The pointer on the timeline, or -1. */
  let held = -1;

  play.addEventListener('click', on.toggle);
  $('replay-close').addEventListener('click', on.close);
  at.addEventListener('input', () => on.seek(Number(at.value)));

  /** Seek to where a pointer is on the timeline. @param {PointerEvent} e */
  function scrub(e) {
    if (!shown) return;
    const { left, width } = graph.getBoundingClientRect();
    const tick = Math.round(Math.max(0, Math.min(1, (e.clientX - left) / width)) * shown.length);
    at.value = String(tick);
    on.seek(tick);
  }
  // The slider itself takes only keys (replay-bar.css): iOS ignores a tap on a slider's track.
  timeline.addEventListener('pointerdown', (e) => {
    if (!shown || held >= 0 || e.button !== 0) return;
    timeline.setPointerCapture(e.pointerId);
    held = e.pointerId;
    on.hold(true);
    scrub(e);
  });
  timeline.addEventListener('mousedown', (e) => { e.preventDefault(); at.focus({ preventScroll: true }); }); // so arrow keys work after a click
  timeline.addEventListener('pointermove', (e) => { if (held === e.pointerId) scrub(e); });
  timeline.addEventListener('lostpointercapture', (e) => {
    if (held !== e.pointerId) return;
    held = -1;
    on.hold(false);
  });

  /** Draw the timeline's picture, yours at the bottom. Call again when the window changes size. */
  function redraw() {
    if (!shown) return;
    const { length, share, mine, theirs } = shown;
    const dpr = window.devicePixelRatio || 1;
    const w = graph.width = Math.max(1, Math.round(graph.clientWidth * dpr));
    const h = graph.height = Math.max(1, Math.round(graph.clientHeight * dpr));
    const c = /** @type {CanvasRenderingContext2D} */ (graph.getContext('2d'));
    c.fillStyle = theirs;
    c.fillRect(0, 0, w, h);
    c.fillStyle = mine;
    for (let x = 0; x < w && length; x++) {
      const y = Math.round(h * share(Math.floor((x / w) * length)));
      c.fillRect(x, h - y, 1, y);
    }
  }

  return {
    /** @param {Timeline} t */
    open(t) {
      shown = t;
      held = -1;
      at.max = String(t.length);
      el.hidden = false;
      redraw();
      play.focus({ preventScroll: true });
    },
    close() {
      shown = null;
      el.hidden = true;
    },
    redraw,
    /** Show where the replay is. For screen readers, secs: the same in the game's seconds, or text: in words. @param {{ tick: number, secs?: number, text?: string, playing: boolean }} s */
    update({ tick, secs = 0, text = `${Math.round(secs)}s`, playing }) {
      if (held < 0) at.value = String(tick);
      at.setAttribute('aria-valuetext', text);
      el.classList.toggle('playing', playing);
      play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    },
  };
}
