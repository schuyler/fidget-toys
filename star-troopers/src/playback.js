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

/** How long each kind of beat plays, in ms, before its shots are spread out. */
export const DURATION = { fire: 1100, launch: 900, takeoff: 450, step: 380, settle: 450, blast: 1200, end: 1000 };
/** What overwatch adds to a step: time for its beams and callouts. */
const OVERWATCH_MS = 700;
/**
 * Shots in a fire beat or a step go off SHOT_GAP ms apart, so each beam,
 * hit and callout can be told apart; with many shots the gap shrinks so
 * they spread over SHOT_SPREAD ms at most.
 */
export const SHOT_GAP = 120, SHOT_SPREAD = 720;

/** When the i-th of n shots in a beat goes off, in ms from the first. */
export function shotDelay(/** @type {number} */ i, /** @type {number} */ n) {
  return n > 1 ? Math.round(i * Math.min(SHOT_GAP, SHOT_SPREAD / (n - 1))) : 0;
}

/** How long a beat plays, in ms: longer when it has shots to spread out. */
export function beatDuration(/** @type {Beat} */ b) {
  if (b.kind === 'step') return DURATION.step + (b.shots.length ? OVERWATCH_MS : 0) + shotDelay(b.shots.length - 1, b.shots.length);
  if (b.kind === 'fire') return DURATION.fire + shotDelay(b.shots.length - 1, b.shots.length);
  return DURATION[b.kind];
}

/**
 * When beat k's shots are shown, in ms from the start of the beat, and when
 * the troopers it downs start to fall. Shots in a fire beat or a step go off
 * in the order the sim lists them, shotDelay apart, each landing `hit.beam`
 * ms after it goes off; a bomb's all land together, `hit.blast` ms in. A trooper falls
 * when the shot that downs it lands, but not before its own shots in the
 * beat have landed: the beat's fire is simultaneous, so nobody is shown
 * firing from the ground.
 * @param {Before} before @param {Beat[]} beats @param {number} k
 * @param {{ beam: number, blast: number }} hit
 * @param {number[]} [starts]  when each shot goes off, when the camera's plan has its own (beatPlan)
 * @returns {{ shots: { start: number, hit: number }[], falls: Map<number, number> }}
 */
export function beatTimes(before, beats, k, hit, starts) {
  const b = beats[k];
  /** @type {Map<number, number>} */
  const falls = new Map();
  if (!b || !(b.kind === 'fire' || b.kind === 'step' || b.kind === 'blast')) return { shots: [], falls };
  const was = stateAfter(before, beats, k - 1);
  const shots = b.shots.map((_, i) => {
    const start = starts ? starts[i] : b.kind === 'blast' ? 0 : shotDelay(i, b.shots.length);
    return { start, hit: start + (b.kind === 'blast' ? hit.blast : hit.beam) };
  });
  // The shot that downs each trooper, worked out the way stateAfter applies them.
  const shock = was.shock.slice(), down = was.down.slice();
  b.shots.forEach((s, i) => {
    if (s.shock <= 0 || down[s.to]) return;
    shock[s.to] = Math.min(before.pool[s.to], shock[s.to] + s.shock);
    if (shock[s.to] >= before.pool[s.to]) { down[s.to] = true; falls.set(s.to, shots[i].hit); }
  });
  b.shots.forEach((s, i) => {
    const f = falls.get(s.from);
    if (s.kind !== 'blast' && f !== undefined) falls.set(s.from, Math.max(f, shots[i].hit));
  });
  return { shots, falls };
}

// Following the action (#113). A beat's shots, bombs and captures are put in
// groups that each fit on one screen; the camera glides to each group that
// isn't in view and plays it before moving on. The fire is simultaneous, so
// showing it group by group is presentation only.

/** How long the camera takes to glide to a group, in ms. */
export const GLIDE_MS = 300;
/** The next group starts this long after the last shot of the one before goes off: it has landed and its callout is up. */
export const NEXT_GROUP_MS = 500;

/**
 * What a beat's camera follows: each shot (shooter and target), each bomb
 * (where it landed, or was aimed if it went off the map, and whoever it
 * hit), or each capture. `index` is the shot's, the launch's or the
 * capture's place in the beat. Other beats (moving, taking off, launching)
 * have none, so they never move the camera. With fog of war, `shown` says
 * who the player sees in this beat: a bomb's hits on anyone else aren't
 * followed.
 * @param {Before} before @param {Beat[]} beats @param {number} k
 * @param {(id: number) => boolean} [shown]
 * @returns {{ cells: number[], index: number }[]}
 */
export function beatItems(before, beats, k, shown = () => true) {
  const b = beats[k];
  if (!b) return [];
  const at = stateAfter(before, beats, b.kind === 'step' ? k : k - 1);
  if (b.kind === 'fire' || b.kind === 'step') return b.shots.map((s, index) => ({ cells: [at.cell[s.from], at.cell[s.to]], index }));
  if (b.kind === 'blast') {
    return b.launches.map((l, index) => ({
      cells: l.landed < 0 ? [l.aimed] : [l.landed, ...b.shots.filter((s) => s.from === l.from && shown(s.to)).map((s) => at.cell[s.to])], index,
    }));
  }
  if (b.kind === 'end') return b.captures.map((c, index) => ({ cells: [c.cell], index }));
  return [];
}

/**
 * Groups of items (their indices) that each fit on one screen: take the
 * first item not yet shown, add every later one that still fits with it,
 * and repeat. Stable: the same items give the same groups.
 * @param {{ cells: number[] }[]} items @param {(cells: number[]) => boolean} fits
 * @returns {number[][]}
 */
export function clusterItems(items, fits) {
  const groups = [], left = items.map((_, i) => i);
  while (left.length) {
    const g = [/** @type {number} */ (left.shift())], cells = [...items[g[0]].cells];
    for (let j = 0; j < left.length;) {
      const more = [...cells, ...items[left[j]].cells];
      if (fits(more)) { g.push(left[j]); cells.push(...items[left[j]].cells); left.splice(j, 1); } else j++;
    }
    groups.push(g);
  }
  return groups;
}

/**
 * How a beat plays, given its groups and which of them need the camera to
 * move. Each group's shots go off shotDelay apart (a group's bombs or
 * captures together); a group after the first starts NEXT_GROUP_MS after
 * the last shot of the one before goes off, plus GLIDE_MS if the camera
 * moves to it first. If the first group needs a move, the camera glides
 * before the beat starts (`hold`). With one group and no move, this is the
 * beat as it always played.
 * @param {Beat} b @param {{ cells: number[], index: number }[]} items
 * @param {number[][]} groups @param {boolean[]} moves
 * @returns {{ shot: number[], launch: number[], capture: number[], glides: { at: number, group: number }[], hold: boolean, length: number }}
 */
export function beatPlan(b, items, groups, moves) {
  const starts = items.map(() => 0);
  /** @type {{ at: number, group: number }[]} */ const glides = [];
  const staggered = b.kind === 'fire' || b.kind === 'step';
  let cursor = 0, last = 0;
  groups.forEach((g, gi) => {
    if (gi > 0) cursor = last + NEXT_GROUP_MS;
    if (moves[gi]) {
      glides.push({ at: gi > 0 ? cursor : -GLIDE_MS, group: gi });
      if (gi > 0) cursor += GLIDE_MS;
    }
    g.forEach((i, j) => { starts[i] = cursor + (staggered ? shotDelay(j, g.length) : 0); last = Math.max(last, starts[i]); });
  });
  const shots = 'shots' in b ? b.shots : [];
  /** @type {number[]} */ let shot = [];
  /** @type {number[]} */ let launch = [];
  /** @type {number[]} */ let capture = [];
  if (staggered) shot = items.length ? starts : shots.map((_, i) => shotDelay(i, shots.length));
  else if (b.kind === 'blast') {
    launch = b.launches.map((_, j) => starts[j] ?? 0);
    shot = b.shots.map((s) => launch[b.launches.findIndex((l) => l.from === s.from)] ?? 0);
  } else if (b.kind === 'end') capture = b.captures.map((_, j) => starts[j] ?? 0);
  const spread = staggered ? shotDelay(shots.length - 1, shots.length) : 0;
  return { shot, launch, capture, glides, hold: !!moves[0], length: beatDuration(b) + Math.max(0, last - spread) };
}
