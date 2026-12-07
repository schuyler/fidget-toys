import test from 'node:test';
import assert from 'node:assert/strict';
import { lastRoom, rememberRoom, hostCode, cleanCode } from '../lobby.js';

const withStorage = (store, fn) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
  try { fn(); } finally { old ? Object.defineProperty(globalThis, 'localStorage', old) : delete globalThis.localStorage; }
};
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };

test('no storage (or storage that throws): no remembered room, a fresh host code, no crash', () => {
  assert.equal(lastRoom(), '');
  rememberRoom('ABCD');
  assert.match(hostCode(), /^[A-Z0-9]{4}$/);
  withStorage({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }, () => {
    assert.equal(lastRoom(), '');
    rememberRoom('ABCD');
    assert.match(hostCode(), /^[A-Z0-9]{4}$/);
  });
});

test('a remembered room pre-fills joining and is the next host code', () => {
  withStorage(memory(), () => {
    assert.equal(lastRoom(), '');
    rememberRoom('K7QZ');
    assert.equal(lastRoom(), 'K7QZ');
    assert.equal(hostCode(), 'K7QZ');
  });
});

test('a stored value is cleaned like a typed code', () => {
  const store = memory();
  store.setItem('fidget-toys-room', ' k7-qz!! ');
  withStorage(store, () => assert.equal(lastRoom(), cleanCode(' k7-qz!! ')));
});
