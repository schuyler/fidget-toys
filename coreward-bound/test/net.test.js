import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, act, stateHash } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { checkDeal, checkAction } from '../src/net.js';
import { createAlternating } from '../../multiplayer/turns.js';

const wire = (m) => JSON.parse(JSON.stringify(m));

test('checkDeal takes a well-formed deal and refuses anything else', () => {
  assert.deepEqual(checkDeal({ seed: 9, galaxy: 'small', clock: '60' }), { seed: 9, galaxy: 'small', clock: '60' });
  assert.equal(checkDeal({ seed: 9, galaxy: 'huge', clock: '60' }), null);
  assert.equal(checkDeal({ seed: 9, galaxy: 'small', clock: '45' }), null);
  assert.equal(checkDeal({ seed: -3, galaxy: 'small', clock: 'off' }), null);
  assert.equal(checkDeal(null), null);
});

test('checkAction keeps only the fields an action uses, and refuses malformed ones', () => {
  assert.deepEqual(checkAction({ kind: 'jump', from: 1, to: 2, n: 3, extra: 'x' }), { kind: 'jump', from: 1, to: 2, n: 3 });
  assert.deepEqual(checkAction({ kind: 'end' }), { kind: 'end' });
  assert.deepEqual(checkAction({ kind: 'research', cell: 4, pick: 1 }), { kind: 'research', cell: 4, pick: 1 });
  assert.equal(checkAction({ kind: 'jump', from: 1, to: '2', n: 3 }), null);
  assert.equal(checkAction({ kind: 'build' }), null);
  assert.equal(checkAction({ kind: 'teleport' }), null);
});

test('two devices play a whole game, each sending only its own civ\'s actions, and agree throughout', () => {
  const deal = { seed: 31337, galaxy: 'small', clock: '60' };
  const games = [0, 1].map(() => createGame({ galaxy: deal.galaxy, seed: deal.seed }));
  const ais = [0, 1].map((c) => createAI(c, 1000 + c, { level: 'hard' }));
  const wires = [[], []];
  const syncs = [0, 1].map((seat) => createAlternating((m) => wires[1 - seat].push(wire(m))));
  let actions = 0;
  while (games[0].winner < 0 && actions < 20000) {
    const s = games[0].current;
    const o = 1 - s;
    assert.equal(games[o].current, s, 'both devices agree whose turn it is');
    const a = ais[s].next(games[s]);
    const ev = act(games[s], a);
    if ('error' in ev) { act(games[s], { kind: 'end' }); syncs[s].sent({ kind: 'end' }, stateHash(games[s])); } else syncs[s].sent(a, stateHash(games[s]));
    actions++;
    while (wires[o].length) assert.equal(syncs[o].receive(wires[o].shift()), true);
    let m;
    while ((m = syncs[o].next())) {
      const got = checkAction(m.a);
      assert.ok(got, 'a well-formed action');
      const res = act(games[o], got);
      assert.ok(!('error' in res), `the other device refused a move: ${JSON.stringify(res)}`);
      assert.ok(syncs[o].check(m, stateHash(games[o])), `desync after action ${m.n}`);
    }
  }
  assert.ok(games[0].winner >= 0, `the game finished (${actions} actions)`);
  assert.equal(games[1].winner, games[0].winner);
  assert.equal(stateHash(games[1]), stateHash(games[0]));
});
