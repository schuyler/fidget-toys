import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, resolveTurn, stateHash } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';
import { checkDeal, packOrders, unpackOrders } from '../src/net.js';
import { createSimultaneous } from '../../multiplayer/turns.js';

const wire = (m) => JSON.parse(JSON.stringify(m));

test('checkDeal takes a well-formed deal and refuses anything else', () => {
  const deal = { seed: 123, dice: 0xfffffffe, settings: { ...DEFAULT_SETTINGS, you: 'vell', clock: 'off' }, mirrored: false };
  assert.deepEqual(checkDeal(wire(deal)), deal);
  assert.deepEqual(checkDeal(wire({ ...deal, swarms: false })), deal, 'a leftover swarms field is ignored: swarms are always on');
  assert.deepEqual(checkDeal(wire({ ...deal, mirrored: true })), { ...deal, mirrored: true });
  // Each refusal starts from the well-formed deal and breaks one field, so it fails for the reason it names.
  assert.equal(checkDeal(wire({ ...deal, mirrored: undefined })), null, 'the mirrored flag always goes with the deal');
  assert.equal(checkDeal(wire({ ...deal, mirrored: 1 })), null);
  assert.equal(checkDeal(null), null);
  for (const bad of [-1, 1.5, 0x100000000, '7']) assert.equal(checkDeal(wire({ ...deal, seed: bad })), null, `seed ${bad}`);
  assert.equal(checkDeal(wire({ ...deal, settings: { ...deal.settings, you: 'xeno' } })), null);
  assert.equal(checkDeal(wire({ ...deal, settings: { you: 'vell' } })), null, 'missing settings are refused, not defaulted');
  assert.equal(checkDeal(wire({ ...deal, settings: undefined })), null);
  assert.equal(checkDeal(wire({ ...deal, dice: undefined })), null, 'the dice seed always goes with the deal');
  for (const bad of [-1, 1.5, 0x100000000, '7']) assert.equal(checkDeal(wire({ ...deal, dice: bad })), null, `dice ${bad}`);
  assert.deepEqual(checkDeal(wire({ ...deal, dice: 0 })), { ...deal, dice: 0 });
});

test('two devices play a whole game from packed orders and agree every stage', () => {
  const deal = { seed: 2024, settings: { ...DEFAULT_SETTINGS, forces: 'lighter' } };
  const games = [0, 1].map(() => createGame(paramsFor(deal.settings, deal.seed)));
  const ais = [0, 1].map((side) => createAI(side, 99 + side));
  const wires = [[], []];
  const sync = [0, 1].map((seat) => createSimultaneous(2, seat, (m) => wires[1 - seat].push(wire(m))));
  const deliver = () => { for (const s of [0, 1]) while (wires[s].length) assert.equal(sync[s].receive(1 - s, wires[s].shift()), true); };
  let k = 1;
  for (; games[0].winner < 0 && k < 200; k++) {
    // Each device plans for its own side only, then commits.
    for (const s of [0, 1]) sync[s].commit(k, packOrders(games[s], s, ais[s].plan(games[s])));
    deliver();
    for (const s of [0, 1]) {
      assert.ok(sync[s].ready(k));
      const both = sync[s].take(k);
      const sides = [0, 1].map((side) => unpackOrders(games[s], side, both[side]));
      assert.ok(sides[0] && sides[1], `stage ${k}: orders failed their checks`);
      const orders = games[s].troopers.map((t) => sides[t.side][t.id]);
      resolveTurn(games[s], orders);
      sync[s].resolved(k, stateHash(games[s]));
    }
    deliver();
    assert.equal(sync[0].desyncAt, -1, `desync at stage ${k}`);
  }
  assert.ok(games[0].winner >= 0, 'the game finished');
  assert.equal(games[1].winner, games[0].winner);
  assert.equal(stateHash(games[1]), stateHash(games[0]));
});

test('swarm shots travel: two devices play Vell mirrors with swarms on, swarm shots and all, and agree (#100)', () => {
  let shots = 0;
  // Games until one has swarm shots in it (they're rare), every one checked.
  for (let seed = 1; seed <= 40 && !shots; seed++) {
    const deal = { seed, settings: { ...DEFAULT_SETTINGS, you: 'vell', enemy: 'vell', forces: 'standard' } };
    const games = [0, 1].map(() => createGame(paramsFor(deal.settings, deal.seed)));
    const ais = [0, 1].map((side) => createAI(side, 7 + side));
    for (let k = 1; games[0].winner < 0 && k < 200; k++) {
      const packed = [0, 1].map((s) => wire(packOrders(games[s], s, ais[s].plan(games[s]))));
      shots += packed.flatMap((x) => Object.values(x)).filter((o) => o.swarmLead !== undefined).length;
      for (const s of [0, 1]) {
        const sides = [0, 1].map((side) => unpackOrders(games[s], side, packed[side]));
        assert.ok(sides[0] && sides[1], `seed ${seed}, stage ${k}: orders failed their checks`);
        resolveTurn(games[s], games[s].troopers.map((t) => sides[t.side][t.id]));
      }
      assert.equal(stateHash(games[1]), stateHash(games[0]), `seed ${seed}, stage ${k}`);
    }
  }
  assert.ok(shots > 0, 'some swarm shots were sent');
});

test('unpackOrders refuses orders that are malformed, for the wrong side, or illegal', () => {
  const game = createGame(paramsFor(DEFAULT_SETTINGS, 5));
  const mine = game.troopers.find((t) => t.side === 1);
  const theirs = game.troopers.find((t) => t.side === 0);
  const ok = { path: [], target: -1, fire: 0, dodge: 2, overwatch: 0, launch: 0, launchAt: -1, air: false };
  assert.ok(unpackOrders(game, 1, { [mine.id]: ok }));
  assert.ok(unpackOrders(game, 1, { [mine.id]: { ...ok, dodge: 0, air: true } }), 'taking off in place');
  assert.equal(unpackOrders(game, 1, { [mine.id]: { ...ok, dodge: 4, air: true } }), null, 'no points left to take off');
  const { air, ...noHeight } = ok;
  assert.equal(unpackOrders(game, 1, { [mine.id]: noHeight }), null, 'the height is always sent');
  assert.equal(air, false);
  assert.equal(unpackOrders(game, 1, { [theirs.id]: ok }), null, 'the other side\'s trooper');
  assert.equal(unpackOrders(game, 1, { [mine.id]: { ...ok, dodge: 99 } }), null, 'more points than it has');
  assert.equal(unpackOrders(game, 1, { [mine.id]: { ...ok, dodge: '2' } }), null, 'a string');
  assert.equal(unpackOrders(game, 1, { [mine.id]: { ...ok, path: [game.grid.N + 5] } }), null, 'off the board');
  assert.equal(unpackOrders(game, 1, [ok]), null, 'not an object of ids');
  const none = unpackOrders(game, 1, {});
  assert.ok(none && none.every((o) => o === null), 'no orders: everyone idle');
});
