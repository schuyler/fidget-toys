import test from 'node:test';
import assert from 'node:assert/strict';
import { UNIT_COST, OFFERED, leaderCount, rosterCost, rosterLabel, rosters, validRoster } from '../src/costs.js';
import { createGame } from '../src/sim.js';

test('every faction has a regular price, and the Terran regular is the 10 the scale is built on', () => {
  assert.equal(UNIT_COST.terrans.regular, 10);
  for (const f of Object.keys(UNIT_COST)) assert.ok(Number.isInteger(UNIT_COST[f].regular) && UNIT_COST[f].regular > 0, f);
  // The Vell field no heavy weapons (sim.js FACTIONS), so there is no price for one.
  assert.equal(UNIT_COST.vell.heavy, undefined);
  for (const f of Object.keys(OFFERED)) for (const role of OFFERED[f]) assert.ok(UNIT_COST[f][role] > 0, `${f} ${role}`);
});

test('a roster costs the sum of its troopers, and NaN if it has a role with no price', () => {
  assert.equal(rosterCost('terrans', { regular: 3, android: 1, heavy: 1 }), 30 + 9 + 21);
  assert.ok(Number.isNaN(rosterCost('vell', { regular: 2, android: 0, heavy: 1 })));
  assert.equal(rosterLabel({ regular: 4, android: 1, heavy: 1 }), '4R+1H+1A');
  assert.equal(rosterLabel({ regular: 6, android: 0, heavy: 0 }), '6R');
});

test('leaderCount is what createGame picks, and validRoster keeps androids and heavies off the leaders', () => {
  for (const faction of ['terrans', 'orrin', 'vell']) {
    for (let n = 2; n <= 10; n++) {
      const game = createGame({ squad: n, faction0: faction, faction1: faction });
      assert.equal(game.troopers.filter((t) => t.side === 0 && t.leader).length, leaderCount(faction, n), `${faction} ${n}`);
    }
  }
  assert.ok(!validRoster('terrans', { regular: 0, android: 3, heavy: 0 }));  // a Terran squad has a leader
  assert.ok(validRoster('vell', { regular: 0, android: 3, heavy: 0 }));      // the Vell have none
});

test('a valid roster is fielded as written: sizes, heavies and androids come out as asked', () => {
  for (const faction of ['terrans', 'vell']) {
    for (const r of rosters(faction, 100, { all: true })) {
      const n = r.regular + r.android + r.heavy;
      const game = createGame({ squad: n, faction0: faction, faction1: faction, android0: r.android, heavy0: r.heavy });
      const mine = game.troopers.filter((t) => t.side === 0);
      assert.equal(mine.length, n);
      assert.equal(mine.filter((t) => t.android).length, r.android, rosterLabel(r));
      assert.equal(mine.filter((t) => t.heavy).length, r.heavy, rosterLabel(r));
    }
  }
});

test('rosters: every one fits the budget with at most `slack` unspent, and the Orrin offer regulars only', () => {
  for (const faction of ['terrans', 'orrin', 'vell']) {
    for (const budget of [60, 100]) {
      for (const r of rosters(faction, budget, { slack: 5 })) {
        const c = rosterCost(faction, r);
        assert.ok(c <= budget && c >= budget - 5, `${faction} ${rosterLabel(r)} ${c}`);
      }
    }
  }
  assert.ok(rosters('orrin', 100).every((r) => !r.heavy && !r.android));
  assert.ok(rosters('orrin', 100, { all: true }).some((r) => r.heavy || r.android));
  // Terran Standard: ten regulars is there, and so is a roster with a heavy.
  const t = rosters('terrans', 100).map(rosterLabel);
  assert.ok(t.includes('10R') && t.some((l) => l.includes('H')));
});
