import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, resolveTurn, stateHash, idle } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';
import { startSave, withStage, restore, readSave, writeSave, clearSave, markOnline, takeOnline, SAVE_KEY, SAVE_FORMAT } from '../src/save.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); }, m };
};

/** Play `stages` stages the way the browser does against the CPU: side 0 plays `human`, the CPU (side 1) plans. Returns the save and the live game. */
function play(settings, seed, stages, human = (g) => g.troopers.map((t) => (t.side === 0 ? idle() : null)), dice = -1) {
  const params = { ...paramsFor(settings, seed), dice };
  const cpuSeed = ((dice < 0 ? seed : dice) ^ 0x5bd1e995) >>> 0;
  const level = settings.cpu;
  const game = createGame(params);
  const cpu = createAI(1, cpuSeed, { level });
  let save = startSave(params, { side: 1, seed: cpuSeed, level });
  const stats = { plots: 0, ms: 0, taps: 0 };
  for (let i = 0; i < stages && game.winner < 0; i++) {
    const mine = human(game);
    const theirs = cpu.plan(game);
    const orders = game.troopers.map((t) => (t.side === 0 ? mine[t.id] : theirs[t.id]));
    resolveTurn(game, orders);
    stats.plots++; stats.ms += 4000 + i; stats.taps += 7;
    save = withStage(save, orders, stats, game);
  }
  return { save, game, cpu };
}

/** Finish a game with the human idle, from a game and its CPU, and say how it went. */
function finish(game, cpu) {
  const hashes = [];
  while (game.winner < 0 && hashes.length < 40) {
    const theirs = cpu.plan(game);
    resolveTurn(game, game.troopers.map((t) => (t.side === 0 ? idle() : theirs[t.id])));
    hashes.push(stateHash(game));
  }
  return { hashes, winner: game.winner };
}

for (const cpu of ['easy', 'hard']) {
  test(`a ${cpu} CPU game saved after 5 stages, put through JSON and restored, plays on exactly as it would have`, () => {
    const settings = { ...DEFAULT_SETTINGS, cpu };
    const { save, game, cpu: liveCpu } = play(settings, 4242, 5);
    assert.equal(save.stages.length, 5);
    const restored = restore(JSON.parse(JSON.stringify(save)));
    assert.ok(restored, 'it restores');
    assert.equal(stateHash(restored.game), stateHash(game), 'the same game after the same stages');
    assert.deepEqual(restored.stats, { plots: 5, ms: 20010, taps: 35 }, 'the end screen\'s figures come back too');
    // From here the live game and the restored one must go the same way, the CPU included.
    assert.deepEqual(finish(restored.game, restored.cpu), finish(game, liveCpu));
  });
}

test('a game with real human orders (paths, shots) restores the same, through JSON', () => {
  const settings = { ...DEFAULT_SETTINGS, cpu: 'hard' };
  const seed = 2024;
  // The human side plays like a person who plots moves and shots: the CPU's planner, run for side 0.
  const planner = createAI(0, 5150, { level: 'hard' });
  const { save, game } = play(settings, seed, 6, (g) => planner.plan(g));
  const shaped = save.stages.flat().filter(Boolean);
  assert.ok(shaped.some((o) => o.path?.length > 0), 'the orders include moves');
  assert.ok(shaped.some((o) => o.fire > 0 && o.target >= 0), 'and shots');
  const restored = restore(JSON.parse(JSON.stringify(save)));
  assert.ok(restored, 'it restores');
  assert.equal(stateHash(restored.game), stateHash(game));
});

test('a save from before any stage restores to a fresh game', () => {
  const { save } = play({ ...DEFAULT_SETTINGS }, 99, 0);
  const r = restore(save);
  assert.ok(r);
  assert.equal(r.game.turn, 1);
  assert.equal(stateHash(r.game), stateHash(createGame(save.params)));
});

test('#281: a save keeps its dice seed', () => {
  const human = (g) => g.troopers.map((t) => (t.side === 0 ? idle() : null));
  const { save, game } = play({ ...DEFAULT_SETTINGS }, 31, 3, human, 8);
  assert.equal(stateHash(restore(JSON.parse(JSON.stringify(save))).game), stateHash(game));
  const fresh = play({ ...DEFAULT_SETTINGS }, 31, 0, human, 8).save;
  const otherDice = play({ ...DEFAULT_SETTINGS }, 31, 0, human, 9).save;
  assert.notEqual(restore(fresh).game.rng.state(), restore(otherDice).game.rng.state());
});

test('step is how a stage is played, so the interface can keep what it draws', () => {
  const { save } = play({ ...DEFAULT_SETTINGS }, 7, 3);
  const seen = [];
  const r = restore(save, (g, orders) => { seen.push([g.turn, g.stage]); resolveTurn(g, orders); });
  assert.ok(r);
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[0], [1, 1]);
});

test('a save is dropped if the same orders no longer give the same game (a rule change)', () => {
  const { save } = play({ ...DEFAULT_SETTINGS }, 4242, 4);
  assert.equal(restore({ ...save, hash: save.hash + 1 }), null);
});

test('a save whose orders are illegal is dropped, not thrown', () => {
  const { save } = play({ ...DEFAULT_SETTINGS }, 4242, 2);
  const bad = structuredClone(save);
  bad.stages[0][0] = { ...idle(), fire: 99 };
  assert.equal(restore(bad), null);
});

test('a save that goes on after the game is over is dropped', () => {
  const { save, game } = play({ ...DEFAULT_SETTINGS }, 4242, 60);
  assert.ok(game.winner >= 0, 'the game was played to its end');
  assert.ok(restore(save), 'a finished game restores as finished');
  assert.equal(restore({ ...save, stages: [...save.stages, save.stages[0]] }), null);
});

test('only well-formed saves are read back', () => {
  const store = memory();
  assert.equal(readSave(store), null, 'nothing saved');
  const { save } = play({ ...DEFAULT_SETTINGS }, 5, 2);
  writeSave(store, save);
  assert.deepEqual(readSave(store), save);
  for (const damaged of [
    'not json', '{}', JSON.stringify({ ...save, format: SAVE_FORMAT + 1 }), JSON.stringify({ ...save, stages: 'x' }),
    JSON.stringify({ ...save, cpu: { side: 1 } }), JSON.stringify({ ...save, cpu: { ...save.cpu, level: 'godlike' } }), JSON.stringify({ ...save, stats: null }), JSON.stringify({ ...save, hash: 'abc' }), 'null',
  ]) {
    store.setItem(SAVE_KEY, damaged);
    assert.equal(readSave(store), null, damaged.slice(0, 40));
  }
});

test('clearing removes the save; storage that throws never throws out', () => {
  const store = memory();
  const { save } = play({ ...DEFAULT_SETTINGS }, 5, 1);
  writeSave(store, save);
  clearSave(store);
  assert.equal(readSave(store), null);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(readSave(broken), null);
  assert.doesNotThrow(() => writeSave(broken, save));
  assert.doesNotThrow(() => clearSave(broken));
});

test('withStage does not change the save it was given', () => {
  const { save } = play({ ...DEFAULT_SETTINGS }, 5, 2);
  const before = JSON.stringify(save);
  const g = createGame(save.params);
  withStage(save, [], { plots: 1, ms: 1, taps: 1 }, g);
  assert.equal(JSON.stringify(save), before);
});

test('#208: the online mark is there until taken, and taking it says whether it was', () => {
  const m = new Map();
  const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); } };
  assert.equal(takeOnline(store), false);
  markOnline(store);
  assert.equal(takeOnline(store), true);
  assert.equal(takeOnline(store), false);
});

test('#208: the online mark never throws out of unavailable storage', () => {
  const boom = () => { throw new Error('no storage'); };
  const store = { getItem: boom, setItem: boom, removeItem: boom };
  markOnline(store);
  assert.equal(takeOnline(store), false);
});
