import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, resolveTurn, los, idle, living, stateHash, checkOrder, MOUNTAIN } from '../src/sim.js';
import { cellAt } from '../src/hex.js';
import { createAI } from '../src/ai.js';
import { buildTimeline } from '../src/playback.js';
import { createMemory, fogView, ghosts, seenIn, snapshot, stageCount, watchStage } from '../src/fog.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';

const W = 17;
const at = (/** @type {number} */ col, /** @type {number} */ row) => row * W + col;
/** A wall of mountains across row 12, with gaps at these columns. */
const wall = (/** @type {number[]} */ gaps = []) => /** @type {[number, number][]} */ (
  Array.from({ length: W }, (_, c) => c).filter((c) => !gaps.includes(c)).map((c) => [at(c, 12), MOUNTAIN]));

function board(/** @type {any[]} */ troopers, gaps = /** @type {number[]} */ ([])) {
  return createGame({ stages: 1, combat: 'mean', fog: 1 }, { troopers, terrain: wall(gaps) });
}

test('a side sees its own troopers and the enemies in line of sight of any of them', () => {
  const game = board([{ side: 0, cell: at(8, 20) }, { side: 0, cell: at(3, 14) }, { side: 1, cell: at(8, 4) }, { side: 1, cell: at(9, 16) }]);
  assert.equal(at(8, 20), cellAt(game.grid, 8, 20), 'cells count along rows');
  const seen = seenIn(game, 0, snapshot(game));
  assert.deepEqual([...seen], [1, 1, 0, 1], 'the wall hides the enemy beyond it');
  assert.deepEqual([...seenIn(game, 1, snapshot(game))], [1, 1, 1, 1], 'sight works both ways: the one this side of the wall sees both');
  game.troopers[1].down = true;
  game.troopers[3].cell = at(9, 10);
  assert.deepEqual([...seenIn(game, 0, snapshot(game))], [1, 0, 0, 0], 'troopers that are down neither see nor are seen');
});

test('fogView: an enemy never seen is left out; one out of sight stands where it was last seen, until it is too old', () => {
  const game = board([{ side: 0, cell: at(8, 14) }, { side: 1, cell: at(8, 16) }, { side: 1, cell: at(8, 4) }]);
  const mem = createMemory(game);
  let view = fogView(game, 0, mem);
  assert.equal(view.troopers[2].down, true, 'never seen: as if down');
  assert.equal(view.troopers[1].cell, at(8, 16));
  assert.equal(game.troopers[2].down, false, 'the game itself is untouched');
  // Ours goes behind the wall, and the enemy it saw moves on unseen.
  game.troopers[0].cell = at(8, 6);
  game.troopers[1].cell = at(8, 18);
  game.troopers[1].shock = 4;
  game.turn++;
  view = fogView(game, 0, mem);
  assert.equal(view.troopers[1].cell, at(8, 16), 'remembered where it was, not where it is');
  assert.equal(view.troopers[1].shock, 0, 'and as hurt as it was then');
  assert.equal(view.troopers[2].cell, at(8, 4), 'the one beyond the wall is in sight now');
  assert.deepEqual([...ghosts(view, 0, mem)], [[1, 1]], 'one ghost, one stage old');
  game.turn += game.params.fogMemory;
  game.troopers[2].cell = at(2, 2);
  view = fogView(game, 0, mem);
  assert.equal(view.troopers[1].down, true, 'too old to keep');
});

test('fogView forgets a sighting once its spot is in sight and the enemy is not there', () => {
  const game = board([{ side: 0, cell: at(8, 14) }, { side: 1, cell: at(8, 16) }]);
  const mem = createMemory(game);
  fogView(game, 0, mem);
  game.troopers[1].cell = at(8, 4); // slips away behind the wall while ours watches the spot
  const view = fogView(game, 0, mem);
  assert.equal(view.troopers[1].down, true);
  assert.equal(mem[1], null);
});

test('watchStage: an enemy crossing a gap is seen as it crosses, and forgotten once the spot is seen empty', () => {
  const game = board([{ side: 0, cell: at(8, 22) }, { side: 1, cell: at(4, 8) }], [8]);
  const path = [at(5, 8), at(6, 8), at(7, 8), at(8, 8), at(9, 8), at(10, 8)];
  const eye = game.troopers[0].cell;
  const sightOf = (/** @type {number} */ c) => los(game, eye, c);
  assert.equal(sightOf(at(4, 8)), false, 'starts out of sight');
  assert.equal(sightOf(path[path.length - 1]), false, 'ends out of sight');
  const glimpsed = path.filter(sightOf);
  assert.ok(glimpsed.length > 0, 'crosses the gap\'s line of sight');
  const mem = createMemory(game);
  fogView(game, 0, mem);
  assert.equal(mem[1], null);
  const before = snapshot(game);
  const n = stageCount(game);
  const ev = resolveTurn(game, [null, { ...idle(), path }]);
  const frames = watchStage(game, 0, mem, before, buildTimeline(before, ev, null), n);
  assert.equal(frames.length, ev.steps.length + 1, 'a frame before the stage and after each beat');
  assert.equal(frames.some((f) => f.seen[1]), true);
  assert.equal(frames[frames.length - 1].seen[1], 0);
  const last = frames.findLastIndex((f) => f.seen[1]);
  assert.equal(frames[last].memory[1]?.cell, glimpsed[glimpsed.length - 1], 'remembered where it was last seen');
  assert.equal(mem[1], null, 'the gap is still in sight, and it isn\'t there any more');
  assert.equal(fogView(game, 0, mem).troopers[1].down, true);
});

test('watchStage: a bomb gives away where it was launched from', () => {
  const game = board([{ side: 0, cell: at(8, 20) }, { side: 1, cell: at(8, 4) }]);
  const mem = createMemory(game);
  const before = snapshot(game);
  const ev = resolveTurn(game, [null, { ...idle(), launch: 3, launchAt: at(8, 20) }]);
  const beats = buildTimeline(before, ev, null);
  const frames = watchStage(game, 0, mem, before, beats, 0);
  const k = beats.findIndex((b) => b.kind === 'launch');
  assert.equal(frames[k + 1].seen[1], 1, 'seen as it launches');
  assert.equal(frames[frames.length - 1].seen[1], 0, 'and only then');
  assert.equal(mem[1]?.cell, at(8, 4));
});

test('the view never puts an unseen enemy where it really is, unless that is where it was seen (CPU games with fog)', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const game = createGame({ ...paramsFor({ ...DEFAULT_SETTINGS, cpu: 'hard', you: 'vell', enemy: 'terrans' }, seed), fog: 1 });
    const ais = [createAI(0, seed, { level: 'hard' }), createAI(1, seed + 9, { level: 'hard' })];
    const mem = createMemory(game);
    while (game.winner < 0) {
      const view = fogView(game, 0, mem);
      const seen = seenIn(game, 0, snapshot(game));
      for (const t of view.troopers) {
        if (t.side === 0) { assert.equal(t, game.troopers[t.id]); continue; }
        if (seen[t.id]) assert.equal(t, game.troopers[t.id]);
        else if (!t.down) assert.equal(t.cell, mem[t.id]?.cell);
      }
      const before = snapshot(game), n = stageCount(game);
      const [a, b] = ais.map((ai) => ai.plan(game));
      for (const t of living(game)) assert.equal(checkOrder(game, t, { ...idle(), ...((t.side ? b : a)[t.id] ?? {}) }), null, 'the CPU only gives orders that are legal');
      const ev = resolveTurn(game, game.troopers.map((t) => (t.side ? b : a)[t.id]));
      watchStage(game, 0, mem, before, buildTimeline(before, ev, null), n);
    }
  }
});

test('a CPU that sees no enemy still heads for the hexes', () => {
  const game = createGame({ ...paramsFor({ ...DEFAULT_SETTINGS }, 3), fog: 1 });
  const ai = createAI(0, 5, { level: 'hard' });
  // Hide the enemy completely: nobody of side 1 is in sight of side 0 at the start.
  const seen = seenIn(game, 0, snapshot(game));
  const hidden = game.troopers.filter((t) => t.side === 1).every((t) => !seen[t.id]);
  if (!hidden) for (const t of game.troopers) if (t.side === 1) t.down = true; // nothing to see at all
  const orders = ai.plan(game);
  assert.ok(living(game, 0).some((t) => (orders[t.id]?.path.length ?? 0) > 0), 'someone moves');
});

test('fog changes nothing the turn resolves: the same orders play the same game, fog or not', () => {
  for (const seed of [11, 12]) {
    const games = [0, 1].map((fog) => createGame({ ...paramsFor(DEFAULT_SETTINGS, seed), fog }));
    const ais = [createAI(0, seed, { level: 'easy' }), createAI(1, seed + 1, { level: 'easy' })];
    while (games[0].winner < 0) {
      const [a, b] = ais.map((ai) => ai.plan({ ...games[0], params: { ...games[0].params, fog: 0 } }));
      const orders = games[0].troopers.map((t) => (t.side ? b : a)[t.id]);
      for (const g of games) resolveTurn(g, orders.map((o) => (o ? { ...o, path: o.path.slice() } : o)));
      assert.equal(stateHash(games[0]), stateHash(games[1]));
    }
  }
});

test('CPU games with fog are deterministic: the same seed plays the same game', () => {
  const play = () => {
    const game = createGame({ ...paramsFor({ ...DEFAULT_SETTINGS, cpu: 'hard' }, 21), fog: 1 });
    const ais = [createAI(0, 1, { level: 'hard' }), createAI(1, 2, { level: 'hard' })];
    while (game.winner < 0) {
      const [a, b] = ais.map((ai) => ai.plan(game));
      resolveTurn(game, game.troopers.map((t) => (t.side ? b : a)[t.id]));
    }
    return stateHash(game);
  };
  assert.equal(play(), play());
});

test('an enemy seen down stays known as down; one that falls out of sight leaves its ghost', () => {
  const game = board([{ side: 0, cell: at(8, 14) }, { side: 1, cell: at(8, 16) }, { side: 1, cell: at(8, 4) }]);
  const mem = createMemory(game);
  fogView(game, 0, mem);
  game.troopers[0].cell = at(8, 6); // ours crosses over; the first enemy is out of sight now
  fogView(game, 0, mem);
  game.troopers[1].down = true; // and it falls there, unseen
  game.troopers[2].down = true; // while this one falls in plain sight
  const view = fogView(game, 0, mem);
  assert.equal(view.troopers[1].down, false, 'nobody saw it fall: still a ghost');
  assert.equal(view.troopers[1].cell, at(8, 16));
  assert.equal(mem[2]?.down, true);
  assert.equal(view.troopers[2].down, true);
  game.troopers[0].cell = at(8, 14); // back to where it can see the body
  fogView(game, 0, mem);
  assert.equal(mem[1]?.down, true, 'its body is found');
  game.troopers[0].cell = at(8, 6);
  fogView(game, 0, mem);
  assert.equal(mem[1]?.down, true, 'and that isn\'t forgotten');
});
