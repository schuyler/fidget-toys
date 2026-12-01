// @ts-check
// The page side of a game's sound: the AudioContext can only start after a
// user gesture, so call unlock() from a pointer handler. Holds the master
// gain, mute (kept in localStorage under the game's own key) and the synth
// the game builds on the context. Presentation only.

/**
 * @template S
 * @param {{ key: string, volume?: number, make: (ctx: AudioContext, out: AudioNode) => S }} opts
 *   key: the localStorage key for mute. volume: master gain, 0–1 (default 0.7).
 *   make: builds the game's synth on the new context, sending it to `out`.
 */
export function createPageAudio({ key, volume = 0.7, make }) {
  /** @type {AudioContext|null} */
  let ctx = null;
  /** @type {GainNode|null} */
  let master = null;
  /** @type {S|null} */
  let synth = null;
  let muted = false;
  try { muted = localStorage.getItem(key) === '1'; } catch { /* storage unavailable */ }

  function unlock() {
    if (ctx) { if (ctx.state !== 'running') ctx.resume(); return; }
    const AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!AC) return;
    ctx = /** @type {AudioContext} */ (new AC());
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    master.connect(ctx.destination);
    synth = make(ctx, master);
    // a hidden tab stops drawing frames, but would go on playing a bed
    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (document.hidden) ctx.suspend(); else ctx.resume();
    });
  }

  return {
    unlock,
    get muted() { return muted; },
    /** @param {boolean} m */
    setMuted(m) {
      muted = m;
      if (master) master.gain.value = m ? 0 : volume;
      try { localStorage.setItem(key, m ? '1' : '0'); } catch { /* ignore */ }
    },
    /** The context, once unlocked. */
    get ctx() { return ctx; },
    /** The synth, once unlocked, whatever the state of the context. */
    get synth() { return synth; },
    /** The synth, when a one-off sound can play now: unlocked, not muted, running. */
    on() { return synth && !muted && ctx?.state === 'running' ? synth : null; },
  };
}
