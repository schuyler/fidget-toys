// @ts-check
// Turns one stage's events into beats to play back, in the order things
// happened (RULES.md, "A turn"): fire (troopers in command first, when
// Command is on), launches, take-offs, movement step by step with
// overwatch, landings, bombs, then recovery and captures. Pure: no DOM, no
// game state.

/** @typedef {import('./sim.js').TurnEvents} TurnEvents */
/** @typedef {import('./sim.js').Shot} Shot */

/**
 * The state playback starts from, taken just before resolveTurn.
 * @typedef {{ cell: number[], air: boolean[], shock: number[], down: boolean[], pool: number[], owner: number[], victoryCells: number[] }} Before
 */

/**
 * @typedef {{ kind: 'fire', wave: 'command'|'rest'|'all', shots: Shot[] }
 *   | { kind: 'launch', launches: TurnEvents['launches'] }
 *   | { kind: 'takeoff', ids: number[] }
 *   | { kind: 'settle', heights: TurnEvents['heights'] }
 *   | { kind: 'step', index: number, moves: TurnEvents['steps'][number], shots: Shot[], blocked: TurnEvents['blocked'], pinned: number[] }
 *   | { kind: 'blast', launches: TurnEvents['launches'], shots: Shot[] }
 *   | { kind: 'end', recovered: TurnEvents['recovered'], captures: TurnEvents['captures'] }} Beat
 */

/**
 * @param {Before} before
 * @param {TurnEvents} ev
 * @param {Set<number> | null} commandIds  troopers in command at the start of the stage, or null with Command off
 * @returns {Beat[]}
 */
export function buildTimeline(before, ev, commandIds) {
  /** @type {Beat[]} */
  const beats = [];
  const fire = ev.shots.filter((s) => s.kind === 'fire');
  if (commandIds) {
    // The sim resolves the command part first, so its shots come first.
    const first = fire.filter((s) => commandIds.has(s.from));
    const rest = fire.filter((s) => !commandIds.has(s.from));
    if (first.length) beats.push({ kind: 'fire', wave: 'command', shots: first });
    if (rest.length) beats.push({ kind: 'fire', wave: 'rest', shots: rest });
  } else if (fire.length) {
    beats.push({ kind: 'fire', wave: 'all', shots: fire });
  }
  if (ev.launches.length) beats.push({ kind: 'launch', launches: ev.launches });
  if (ev.takeoffs.length) beats.push({ kind: 'takeoff', ids: ev.takeoffs });
  ev.steps.forEach((moves, index) => {
    const shots = ev.shots.filter((s) => s.kind === 'overwatch' && s.step === index);
    const blocked = ev.blocked.filter((b) => b.step === index);
    // ev.pinned has no step: a trooper is pinned by the overwatch that hurt it.
    const pinned = [...new Set(shots.filter((s) => s.shock > 0).map((s) => s.to))];
    if (moves.length || shots.length || blocked.length) beats.push({ kind: 'step', index, moves, shots, blocked, pinned });
  });
  if (ev.heights.length) beats.push({ kind: 'settle', heights: ev.heights });
  if (ev.launches.length) beats.push({ kind: 'blast', launches: ev.launches, shots: ev.shots.filter((s) => s.kind === 'blast') });
  if (ev.recovered.length || ev.captures.length) beats.push({ kind: 'end', recovered: ev.recovered, captures: ev.captures });
  return beats;
}

/**
 * The board after beat k (k = -1: before the stage).
 * @param {Before} before @param {Beat[]} beats @param {number} k
 */
export function stateAfter(before, beats, k) {
  const cell = before.cell.slice(), air = before.air.slice(), shock = before.shock.slice(), down = before.down.slice(), owner = before.owner.slice();
  /** @param {Shot[]} shots */
  const hurt = (shots) => {
    for (const s of shots) {
      if (s.shock <= 0 || down[s.to]) continue;
      shock[s.to] = Math.min(before.pool[s.to], shock[s.to] + s.shock);
      if (shock[s.to] >= before.pool[s.to]) down[s.to] = true;
    }
  };
  for (let i = 0; i <= k && i < beats.length; i++) {
    const b = beats[i];
    if (b.kind === 'fire' || b.kind === 'blast') hurt(b.shots);
    else if (b.kind === 'takeoff') for (const id of b.ids) air[id] = true;
    else if (b.kind === 'settle') for (const h of b.heights) air[h.id] = h.air;
    else if (b.kind === 'step') {
      for (const m of b.moves) cell[m.id] = m.to;
      hurt(b.shots);
    } else if (b.kind === 'end') {
      for (const r of b.recovered) shock[r.id] -= r.amount;
      for (const c of b.captures) owner[before.victoryCells.indexOf(c.cell)] = c.to;
    }
  }
  return { cell, air, shock, down, owner };
}

/**
 * A body left where a trooper fell, until someone walks in or lands there.
 * @typedef {{ id: number, cell: number }} Body
 */

/**
 * The bodies on the board after beat k (k = -1: before the stage), from the
 * ones there when it started. A trooper downed in a beat leaves a body in the
 * hex it was in; a trooper on the ground entering a hex (walking in or
 * through it, or landing in it) clears the bodies there; flying over leaves
 * them. Several in one hex are kept in the order they fell.
 * @param {Body[]} bodies @param {Before} before @param {Beat[]} beats @param {number} k
 * @returns {Body[]}
 */
export function bodiesAfter(bodies, before, beats, k) {
  let out = bodies.slice();
  let prev = stateAfter(before, beats, -1);
  for (let i = 0; i <= k && i < beats.length; i++) {
    const b = beats[i], now = stateAfter(before, beats, i);
    if (b.kind === 'step') {
      const entered = new Set(b.moves.filter((m) => !prev.air[m.id]).map((m) => m.to));
      out = out.filter((d) => !entered.has(d.cell));
    } else if (b.kind === 'settle') {
      const landed = new Set(b.heights.filter((h) => !h.air).map((h) => now.cell[h.id]));
      out = out.filter((d) => !landed.has(d.cell));
    }
    for (let id = 0; id < now.down.length; id++) if (now.down[id] && !prev.down[id]) out.push({ id, cell: now.cell[id] });
    prev = now;
  }
  return out;
}
