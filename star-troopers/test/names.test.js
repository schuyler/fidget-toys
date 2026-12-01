import test from 'node:test';
import assert from 'node:assert/strict';
import { trooperName } from '../src/names.js';
import { FORCES } from '../src/settings.js';

test('ranks: leaders and the rest, per faction; the Vell have none', () => {
  assert.equal(trooperName('terrans', 0, 0, true), 'Sgt. Okafor');
  assert.equal(trooperName('terrans', 0, 1, true), 'Lt. Reyes');
  assert.equal(trooperName('terrans', 0, 0, false), 'Pvt. Okafor');
  assert.equal(trooperName('terrans', 0, 1, false), 'Spc. Reyes');
  assert.equal(trooperName('orrin', 0, 0, true), 'Provost Tev-Ar');
  assert.equal(trooperName('orrin', 0, 1, false), 'Guardian Mol-Dae');
  assert.equal(trooperName('vell', 0, 0, false), 'Vell 3A7');
});

test('the same inputs always give the same name', () => {
  assert.equal(trooperName('orrin', 1, 3, false), trooperName('orrin', 1, 3, false));
});

test('names are unique inside every squad the settings can field', () => {
  for (const sizes of Object.values(FORCES)) {
    for (const [faction, n] of Object.entries(sizes)) {
      for (const side of [0, 1]) {
        const names = new Set();
        for (let i = 0; i < n; i++) {
          // rank doesn't change the name part, so check the name without it
          names.add(trooperName(/** @type {any} */ (faction), side, i, false).split(' ').pop());
        }
        assert.equal(names.size, n, `${faction} side ${side} squad of ${n}`);
      }
    }
  }
});

test('Vell squads never share a serial, even in a mirror match', () => {
  const a = new Set(), b = new Set();
  for (let i = 0; i < 9; i++) { a.add(trooperName('vell', 0, i, false)); b.add(trooperName('vell', 1, i, false)); }
  assert.equal(a.size, 9);
  assert.equal(b.size, 9);
  assert.ok([...a].every((s) => !b.has(s)));
});

test('the second side of a mirror match starts halfway down the list', () => {
  assert.notEqual(trooperName('terrans', 0, 0, false), trooperName('terrans', 1, 0, false));
});
