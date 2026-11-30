import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, resolveTurn, inCommand, living, idle, cellAt, DEFAULTS } from '../src/sim.js';
import { createGrid } from '../src/hex.js';
import { createAI } from '../src/ai.js';
import { buildTimeline, stateAfter, bodiesAfter, beatTimes, beatDuration, shotDelay, DURATION, SHOT_GAP, SHOT_SPREAD,
  beatItems, clusterItems, beatPlan, GLIDE_MS, NEXT_GROUP_MS } from '../src/playback.js';

const C = (col, row) => cellAt(createGrid(DEFAULTS.width, DEFAULTS.height), col, row);

/** What playback starts from: by trooper id, and by victory hex. */
function snapshot(game) {
  return {
    cell: game.troopers.map((t) => t.cell),
    air: game.troopers.map((t) => t.air),
    shock: game.troopers.map((t) => t.shock),
    down: game.troopers.map((t) => t.down),
    pool: game.troopers.map((t) => t.pool),
    owner: game.victory.map((v) => v.owner),
    victoryCells: game.victory.map((v) => v.cell),
  };
}
const commandSet = (game) => (game.params.command ? new Set(living(game).filter((t) => inCommand(game, t)).map((t) => t.id)) : null);

/** Plays CPU-vs-CPU stages, calling back with what playback sees for each. */
function eachStage(params, stages, fn) {
  const g = createGame(params);
  const ais = [createAI(0, params.seed * 3 + 1), createAI(1, params.seed * 7 + 2)];
  for (let n = 0; n < stages && g.winner < 0; n++) {
    const before = snapshot(g);
    const cmd = commandSet(g);
    const o = [];
    for (const ai of ais) ai.plan(g).forEach((x, i) => { if (x) o[i] = x; });
    const ev = resolveTurn(g, o);
    fn({ game: g, before, ev, beats: buildTimeline(before, ev, cmd), cmd });
  }
}

const PLAYTEST = { command: 1 };

test('R13: after the last beat, playback shows exactly the game the stage left behind', () => {
  let stages = 0;
  for (const extra of [{ faction0: 'terrans', faction1: 'orrin', squad0: 6, squad1: 4 }, { faction0: 'vell', faction1: 'terrans', squad0: 6, squad1: 6, swarm: 1 }]) {
    for (let seed = 1; seed <= 8; seed++) {
      eachStage({ ...PLAYTEST, ...extra, seed }, 30, ({ game, before, beats }) => {
        stages++;
        const end = stateAfter(before, beats, beats.length - 1);
        assert.deepEqual(end.cell, game.troopers.map((t) => t.cell));
        assert.deepEqual(end.air, game.troopers.map((t) => t.air));
        assert.deepEqual(end.shock, game.troopers.map((t) => t.shock));
        assert.deepEqual(end.down, game.troopers.map((t) => t.down));
        assert.deepEqual(end.owner, game.victory.map((v) => v.owner));
        const start = stateAfter(before, beats, -1);
        assert.deepEqual([start.cell, start.air, start.shock, start.down, start.owner], [before.cell, before.air, before.shock, before.down, before.owner]);
      });
    }
  }
  assert.ok(stages > 100);
});

test('R13: beats come in order: fire, launches, take-offs, each movement step, landings, bombs, then the end of the stage', () => {
  const rank = { fire: 0, launch: 1, takeoff: 2, step: 3, settle: 4, blast: 5, end: 6 };
  const seen = new Set();
  for (let seed = 1; seed <= 6; seed++) {
    eachStage({ ...PLAYTEST, faction0: 'terrans', faction1: 'orrin', squad0: 6, squad1: 4, seed }, 30, ({ beats }) => {
      for (let i = 1; i < beats.length; i++) assert.ok(rank[beats[i - 1].kind] <= rank[beats[i].kind], beats.map((b) => b.kind).join(','));
      const steps = beats.filter((b) => b.kind === 'step');
      steps.forEach((b, i) => { if (i) assert.ok(b.index > steps[i - 1].index); });
      for (const b of beats) {
        seen.add(b.kind);
        if (b.kind === 'fire') assert.ok(b.shots.length > 0, 'no empty beats');
        if (b.kind === 'launch' || b.kind === 'blast') assert.ok(b.launches.length > 0, 'no empty beats');
        if (b.kind === 'takeoff') assert.ok(b.ids.length > 0, 'no empty beats');
        if (b.kind === 'settle') assert.ok(b.heights.length > 0, 'no empty beats');
      }
    });
  }
  for (const k of Object.keys(rank)) assert.ok(seen.has(k), `saw a ${k} beat`);
});

test('R13: with command on, troopers in command fire in their own wave, first', () => {
  let split = 0;
  for (let seed = 1; seed <= 20; seed++) { // split waves are rare: enough seeds to see some
    eachStage({ ...PLAYTEST, faction0: 'terrans', faction1: 'orrin', squad0: 8, squad1: 6, seed }, 30, ({ ev, beats, cmd }) => {
      const fire = beats.filter((b) => b.kind === 'fire');
      const all = ev.shots.filter((s) => s.kind === 'fire');
      assert.deepEqual(fire.flatMap((b) => b.shots), all);
      for (const b of fire) {
        assert.ok(b.wave === 'command' || b.wave === 'rest');
        for (const s of b.shots) assert.equal(cmd.has(s.from), b.wave === 'command');
      }
      if (fire.length === 2) { split++; assert.equal(fire[0].wave, 'command'); }
    });
  }
  assert.ok(split > 0);
});

test('R13: without command, all fire is one wave', () => {
  eachStage({ faction0: 'terrans', faction1: 'orrin', seed: 3 }, 20, ({ beats }) => {
    for (const b of beats) if (b.kind === 'fire') assert.equal(b.wave, 'all');
    assert.ok(beats.filter((b) => b.kind === 'fire').length <= 1);
  });
});

test('R13: each step\'s overwatch shots, and the troopers they pinned, belong to that step', () => {
  // A watcher and a runner crossing its view.
  const g = createGame({ stages: 1 }, { troopers: [{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(2, 10) }] });
  const before = snapshot(g);
  const orders = [{ ...idle(), overwatch: 6 }, { ...idle(), path: [C(3, 10), C(4, 10), C(5, 10)] }];
  const ev = resolveTurn(g, orders);
  const beats = buildTimeline(before, ev, null);
  const steps = beats.filter((b) => b.kind === 'step');
  const ow = ev.shots.find((s) => s.kind === 'overwatch');
  assert.ok(ow && ow.shock > 0, 'fixture: overwatch hits');
  const at = steps.find((b) => b.index === ow.step);
  assert.deepEqual(at.shots, [ow]);
  assert.deepEqual(at.pinned, [1]);
  for (const b of steps) if (b !== at) { assert.deepEqual(b.shots, []); assert.deepEqual(b.pinned, []); }
});

test('R13: a stage where nobody does anything has no fire, launch, step or blast beats', () => {
  const g = createGame({ stages: 1 }, { troopers: [{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 3) }] });
  const before = snapshot(g);
  const beats = buildTimeline(before, resolveTurn(g, []), null);
  assert.ok(beats.every((b) => b.kind === 'end'));
});

test('R13: a flyer is shown in the air from its take-off beat, through its steps, until it lands', () => {
  const g = createGame({ stages: 1 }, { troopers: [{ side: 0, cell: C(6, 14) }, { side: 1, cell: C(6, 3), air: true }] });
  const before = snapshot(g);
  const ev = resolveTurn(g, [{ ...idle(), path: [C(6, 13), C(6, 12)], air: true }, { ...idle(), path: [C(6, 4)], air: false }]);
  const beats = buildTimeline(before, ev, null);
  assert.deepEqual(beats.map((b) => b.kind), ['takeoff', 'step', 'step', 'settle']);
  assert.deepEqual(stateAfter(before, beats, -1).air, [false, true]);
  assert.deepEqual(stateAfter(before, beats, 0).air, [true, true]);
  assert.deepEqual(stateAfter(before, beats, 2).air, [true, true]);   // the lander is still up while it moves
  assert.deepEqual(stateAfter(before, beats, 3).air, [true, false]);
});

// ---- Bodies (presentation: where the fallen lie) ----

const twoTroopers = (air = [false, false]) => ({ cell: [5, 9], air, shock: [0, 0], down: [false, false], pool: [3, 3], owner: [], victoryCells: [] });
const kill = (to) => ({ kind: 'fire', wave: 'all', shots: [{ kind: 'fire', from: 1 - to, to, shock: 3 }] });
const step = (id, from, to) => ({ kind: 'step', index: 0, moves: [{ id, from, to }], shots: [], blocked: [], pinned: [] });

test('a trooper downed leaves a body in its hex, from the beat it falls', () => {
  const before = twoTroopers(), beats = [kill(1)];
  assert.deepEqual(bodiesAfter([], before, beats, -1), []);
  assert.deepEqual(bodiesAfter([], before, beats, 0), [{ id: 1, cell: 9 }]);
});

test('walking into a hex clears its bodies; flying over leaves them', () => {
  const beats = [kill(1), step(0, 5, 9)];
  assert.deepEqual(bodiesAfter([], twoTroopers(), beats, 1), []);
  assert.deepEqual(bodiesAfter([], twoTroopers([true, false]), beats, 1), [{ id: 1, cell: 9 }]);
});

test('landing in a hex clears its bodies', () => {
  const before = twoTroopers([true, false]);
  const beats = [kill(1), step(0, 5, 9), { kind: 'settle', heights: [{ id: 0, air: false }] }];
  assert.deepEqual(bodiesAfter([], before, beats, 1), [{ id: 1, cell: 9 }]);
  assert.deepEqual(bodiesAfter([], before, beats, 2), []);
});

test('bodies from earlier stages stay until someone walks in', () => {
  const old = [{ id: 7, cell: 9 }, { id: 8, cell: 40 }];
  assert.deepEqual(bodiesAfter(old, twoTroopers(), [step(0, 5, 9)], 0), [{ id: 8, cell: 40 }]);
});

test('over CPU games, bodies are only of the downed, each where it fell', () => {
  for (const seed of [3, 11, 29]) {
    let bodies = [];
    const fell = new Map();
    eachStage({ ...PLAYTEST, seed }, 60, ({ game, before, beats }) => {
      bodies = bodiesAfter(bodies, before, beats, beats.length - 1);
      for (const t of game.troopers) if (t.down && !before.down[t.id]) fell.set(t.id, t.cell);
      for (const d of bodies) {
        assert.ok(game.troopers[d.id].down, `body of a living trooper ${d.id}`);
        assert.equal(d.cell, fell.get(d.id));
      }
      assert.equal(new Set(bodies.map((d) => d.id)).size, bodies.length);
    });
    assert.ok(fell.size > 0, 'someone fell');
  }
});

// Shots in a beat, one after another (#113)

const HIT = { beam: 145, blast: 260 };
/** Four troopers in a row of hexes, 10 TP each; shots are [from, to, shock]. */
function volley(shots, kind = 'fire') {
  const before = { cell: [10, 11, 12, 13], air: [false, false, false, false], shock: [0, 0, 0, 0], down: [false, false, false, false],
    pool: [10, 10, 10, 10], owner: [], victoryCells: [] };
  const list = shots.map(([from, to, shock]) => ({ kind: kind === 'step' ? 'overwatch' : kind, from, to, shock, miss: shock === 0, step: 0 }));
  const beat = kind === 'fire' ? { kind, wave: 'all', shots: list }
    : kind === 'step' ? { kind, index: 0, moves: [], shots: list, blocked: [], pinned: [] }
    : { kind, launches: [], shots: list };
  return { before, beats: [beat] };
}

test('shots in a beat go off SHOT_GAP apart, closer when there are many, never spreading past SHOT_SPREAD', () => {
  assert.equal(shotDelay(0, 1), 0);
  assert.deepEqual([0, 1, 2].map((i) => shotDelay(i, 3)), [0, SHOT_GAP, 2 * SHOT_GAP]);
  for (const n of [2, 5, 8, 9, 20]) {
    const t = Array.from({ length: n }, (_, i) => shotDelay(i, n));
    for (let i = 1; i < n; i++) assert.ok(t[i] > t[i - 1], `shot ${i} of ${n} after the one before`);
    assert.ok(t[n - 1] <= SHOT_SPREAD, `${n} shots spread over ${t[n - 1]} ms`);
  }
});

test('a fire beat or a step plays longer the more shots it has to spread out; a blast does not', () => {
  const one = volley([[0, 2, 3]]), five = volley([[0, 2, 3], [1, 2, 3], [0, 3, 3], [1, 3, 3], [2, 0, 3]]);
  assert.equal(beatDuration(one.beats[0]), DURATION.fire);
  assert.equal(beatDuration(five.beats[0]), DURATION.fire + 4 * SHOT_GAP);
  assert.equal(beatDuration(volley([[0, 2, 3], [1, 2, 3]], 'step').beats[0]) - beatDuration(volley([[0, 2, 3]], 'step').beats[0]), SHOT_GAP);
  assert.equal(beatDuration(volley([[0, 2, 3], [1, 2, 3], [1, 3, 3]], 'blast').beats[0]), DURATION.blast);
});

test('each shot is shown in the order the sim lists it, its hit landing after its beam', () => {
  const { before, beats } = volley([[0, 2, 3], [1, 2, 3], [0, 3, 0]]);
  const { shots } = beatTimes(before, beats, 0, HIT);
  assert.deepEqual(shots.map((s) => s.start), [0, SHOT_GAP, 2 * SHOT_GAP]);
  assert.deepEqual(shots.map((s) => s.hit - s.start), [HIT.beam, HIT.beam, HIT.beam]);
});

test('a bomb\'s hits all land together, as it goes off', () => {
  const { before, beats } = volley([[0, 2, 3], [0, 3, 12]], 'blast');
  const t = beatTimes(before, beats, 0, HIT);
  assert.deepEqual(t.shots.map((s) => [s.start, s.hit]), [[0, HIT.blast], [0, HIT.blast]]);
  assert.deepEqual([...t.falls], [[3, HIT.blast]]);
});

test('a trooper falls when the shot that downs it lands, not an earlier one, and only after its own shots have landed', () => {
  // 0 hurts 2, then 1 downs it with shot 2; 2 downs 3 with shot 1, but 3 still fires shot 3
  const { before, beats } = volley([[0, 2, 4], [2, 3, 12], [1, 2, 8], [3, 0, 1]]);
  const { shots, falls } = beatTimes(before, beats, 0, HIT);
  assert.equal(falls.get(2), shots[2].hit, 'falls to the shot that downs it, not the first to hit it');
  assert.equal(falls.get(3), shots[3].hit, 'downed by shot 1, but its own shot 3 lands first');
  assert.deepEqual([...falls.keys()].sort(), [2, 3]);
});

test('over CPU games, a beat\'s falls are exactly its downed, each between the first hit and the end of the beat', () => {
  let checked = 0;
  for (const seed of [11, 12, 13, 14, 15, 16]) {
    eachStage({ ...PLAYTEST, seed }, 12, ({ before, beats }) => {
      beats.forEach((b, k) => {
        const was = stateAfter(before, beats, k - 1), will = stateAfter(before, beats, k);
        const { shots, falls } = beatTimes(before, beats, k, HIT);
        const downed = will.down.flatMap((d, id) => (d && !was.down[id] ? [id] : []));
        assert.deepEqual([...falls.keys()].sort((a, c) => a - c), downed);
        for (const ms of falls.values()) {
          assert.ok(ms >= Math.min(...shots.map((s) => s.hit)));
          assert.ok(ms + 330 <= beatDuration(b), `fall at ${ms} ms in a ${beatDuration(b)} ms ${b.kind} beat`);
        }
        checked += falls.size;
      });
    });
  }
  assert.ok(checked > 0, 'some troopers were downed');
});

// Following the action: groups that fit on screen, played one after another (#113)

test('the camera follows shots (shooter and target), bombs (where they land and whom they hit) and captures, nothing else', () => {
  const { before, beats } = volley([[0, 2, 3], [1, 3, 0]]);
  assert.deepEqual(beatItems(before, beats, 0), [{ cells: [10, 12], index: 0 }, { cells: [11, 13], index: 1 }]);
  const blast = { kind: 'blast', launches: [{ from: 0, aimed: 40, landed: 41 }, { from: 1, aimed: 50, landed: -1 }], shots: [{ kind: 'blast', from: 0, to: 3, shock: 2 }] };
  assert.deepEqual(beatItems(before, [blast], 0), [{ cells: [41, 13], index: 0 }, { cells: [50], index: 1 }]);
  assert.deepEqual(beatItems(before, [{ kind: 'end', recovered: [{ id: 0, amount: 1 }], captures: [{ cell: 60, to: 0 }] }], 0), [{ cells: [60], index: 0 }]);
  assert.deepEqual(beatItems(before, [{ kind: 'step', index: 0, moves: [{ id: 0, from: 10, to: 20 }], shots: [], blocked: [], pinned: [] }], 0), []);
  assert.deepEqual(beatItems(before, [{ kind: 'takeoff', ids: [0] }], 0), []);
});

test('items are grouped greedily in order: each group takes every later item that still fits with it', () => {
  // cells are positions on a line; a group fits if it spans 10 or less
  const fits = (cells) => Math.max(...cells) - Math.min(...cells) <= 10;
  const items = [[0, 4], [30, 32], [2, 9], [35, 40], [60, 61], [8, 1]].map((cells) => ({ cells }));
  assert.deepEqual(clusterItems(items, fits), [[0, 2, 5], [1, 3], [4]]);
  assert.deepEqual(clusterItems(items.slice(0, 1), fits), [[0]]);
  assert.deepEqual(clusterItems([], fits), []);
});

test('with one group and no camera move, a beat plays as it always did', () => {
  const five = volley([[0, 2, 3], [1, 2, 3], [0, 3, 3], [1, 3, 3], [2, 0, 3]]);
  const items = beatItems(five.before, five.beats, 0);
  const p = beatPlan(five.beats[0], items, [[0, 1, 2, 3, 4]], [false]);
  assert.deepEqual(p.shot, [0, 1, 2, 3, 4].map((i) => shotDelay(i, 5)));
  assert.equal(p.length, beatDuration(five.beats[0]));
  assert.equal(p.hold, false);
  assert.deepEqual(p.glides, []);
  const none = beatPlan(five.beats[0], items, [items.map((_, i) => i)], []);
  assert.deepEqual(none.shot, p.shot);
});

test('a later group plays after the one before has landed, after a glide if the camera moves; a move to the first is before the beat', () => {
  const { before, beats } = volley([[0, 2, 3], [1, 3, 3], [2, 0, 3], [3, 1, 3]]);
  const items = beatItems(before, beats, 0);
  const p = beatPlan(beats[0], items, [[0, 2], [1], [3]], [true, true, false]);
  const second = SHOT_GAP + NEXT_GROUP_MS + GLIDE_MS, third = second + NEXT_GROUP_MS;
  assert.deepEqual(p.shot, [0, second, SHOT_GAP, third]);
  assert.equal(p.hold, true);
  assert.deepEqual(p.glides, [{ at: -GLIDE_MS, group: 0 }, { at: SHOT_GAP + NEXT_GROUP_MS, group: 1 }]);
  assert.equal(p.length, DURATION.fire + third);
  // falls follow the plan's own timing
  const t = beatTimes(before, beats, 0, HIT, p.shot);
  assert.deepEqual(t.shots.map((x) => x.start), p.shot);
});

test('a bomb\'s hits land with its group, and captures play by group', () => {
  const { before } = volley([]);
  const blast = { kind: 'blast', launches: [{ from: 0, aimed: 40, landed: 41 }, { from: 1, aimed: 70, landed: 70 }],
    shots: [{ kind: 'blast', from: 0, to: 3, shock: 2 }, { kind: 'blast', from: 1, to: 2, shock: 1 }, { kind: 'blast', from: 0, to: 1, shock: 1 }] };
  const items = beatItems(before, [blast], 0);
  const p = beatPlan(blast, items, [[0], [1]], [false, true]);
  assert.deepEqual(p.launch, [0, NEXT_GROUP_MS + GLIDE_MS]);
  assert.deepEqual(p.shot, [0, NEXT_GROUP_MS + GLIDE_MS, 0]);
  assert.equal(p.length, DURATION.blast + NEXT_GROUP_MS + GLIDE_MS);
  const end = { kind: 'end', recovered: [], captures: [{ cell: 60, to: 0 }, { cell: 90, to: 1 }] };
  assert.deepEqual(beatPlan(end, beatItems(before, [end], 0), [[0], [1]], [false, false]).capture, [0, NEXT_GROUP_MS]);
});

test('beats the camera doesn\'t follow keep their length', () => {
  for (const b of [{ kind: 'takeoff', ids: [0] }, { kind: 'launch', launches: [] }, { kind: 'settle', heights: [] }]) {
    const p = beatPlan(b, [], [], []);
    assert.equal(p.length, beatDuration(b));
    assert.equal(p.hold, false);
  }
});
