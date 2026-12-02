import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, NO_HOST_MS } from '../session.js';

/** Two transports joined back to back; messages wait in a queue until flush(). */
function pair() {
  const queue = [];
  const mk = (me) => {
    const t = {
      cb: () => {}, ev: () => {}, sent: [], closed: false,
      send(msg) { if (!t.closed) { t.sent.push(msg); queue.push({ to: 1 - me, msg: JSON.parse(JSON.stringify(msg)) }); } },
      onMessage(f) { t.cb = f; },
      onEvent(f) { t.ev = f; },
      stats: () => ({ state: 'open', rtt: null, sent: t.sent.length, received: 0, close: null }),
      close() { t.closed = true; },
    };
    return t;
  };
  const ts = [mk(0), mk(1)];
  return {
    ts,
    flush() {
      let guard = 0;
      while (queue.length && guard++ < 100) {
        const { to, msg } = queue.shift();
        if (!ts[to].closed) ts[to].cb(msg);
      }
    },
  };
}

const checkDeal = (d) => (d && Number.isInteger(d.seed) ? { seed: d.seed } : null);

function sessions(protocols = [1, 1]) {
  const net = pair();
  const log = { host: [], guest: [] };
  const host = createSession({
    transport: net.ts[0], role: 'host', protocol: protocols[0], checkDeal,
    onReady: () => { log.host.push('ready'); host.start({ seed: 42 }); },
    onStart: (d, g) => log.host.push(['start', d.seed, g]),
    onMessage: (m) => log.host.push(['msg', m]),
    onStatus: (s) => log.host.push(['status', s]),
  });
  const guest = createSession({
    transport: net.ts[1], role: 'guest', protocol: protocols[1], checkDeal,
    onStart: (d, g) => log.guest.push(['start', d.seed, g]),
    onMessage: (m) => log.guest.push(['msg', m]),
    onStatus: (s) => log.guest.push(['status', s]),
  });
  return { net, host, guest, log };
}

test('hello, start and game messages', () => {
  const { net, host, guest, log } = sessions();
  net.flush();
  assert.equal(host.status, 'playing');
  assert.equal(guest.status, 'playing');
  assert.deepEqual(log.guest, [['status', 'playing'], ['start', 42, 1]]);
  assert.deepEqual(log.host.filter((x) => x[0] === 'start'), [['start', 42, 1]]);
  host.send({ hi: 1 });
  guest.send({ there: 2 });
  net.flush();
  assert.deepEqual(log.guest.at(-1), ['msg', { hi: 1 }]);
  assert.deepEqual(log.host.at(-1), ['msg', { there: 2 }]);
  guest.close();
  host.close();
});

test('a rematch starts game 2 and drops game-1 stragglers', () => {
  const { net, host, guest, log } = sessions();
  net.flush();
  guest.send({ old: true }); // in flight when the host deals again
  host.start({ seed: 7 });
  net.flush();
  assert.equal(guest.gameNo, 2);
  assert.deepEqual(log.guest.at(-1), ['start', 7, 2]);
  assert.ok(!log.host.some((x) => x[0] === 'msg'), 'a game-1 message reached game 2');
  guest.close();
  host.close();
});

test('a protocol mismatch ends with version on the guest', () => {
  const { net, host, guest } = sessions([2, 1]);
  net.flush();
  assert.equal(guest.status, 'version');
  assert.equal(host.status, 'lobby');
  guest.close();
  host.close();
});

test('a malformed deal is a version problem', () => {
  const net = pair();
  const guest = createSession({ transport: net.ts[1], role: 'guest', protocol: 1, checkDeal, onStart: () => assert.fail(), onMessage: () => {} });
  net.ts[1].cb({ k: 'start', g: 1, v: 1, deal: { seed: 'x' } });
  assert.equal(guest.status, 'version');
  guest.close();
});

test('peer-left mid-game ends the session; before the game it leaves the host waiting', () => {
  const a = sessions();
  a.net.ts[0].ev({ type: 'peer-left', seat: 1 });
  assert.equal(a.host.status, 'lobby');
  a.net.flush();
  a.net.ts[0].ev({ type: 'peer-left', seat: 1 });
  assert.equal(a.host.status, 'left');
  assert.ok(a.net.ts[0].closed);
  a.guest.close();
});

test('close events say why', () => {
  const full = sessions();
  full.net.ts[1].ev({ type: 'closed', code: 4409, reason: '', opened: true });
  assert.equal(full.guest.status, 'full');
  full.net.ts[1].ev({ type: 'closed', code: 1006, reason: '', opened: true });
  assert.equal(full.guest.status, 'full', 'the first problem is the one shown');
  const down = sessions();
  down.net.ts[1].ev({ type: 'closed', code: 1006, reason: '', opened: false });
  assert.equal(down.guest.status, 'unreachable');
  for (const s of [full, down]) { s.host.close(); s.guest.close(); }
});

test('desync is reported once and stops game messages', () => {
  const { net, host, guest, log } = sessions();
  net.flush();
  guest.desync();
  assert.equal(guest.status, 'desync');
  host.send({ late: 1 });
  net.flush();
  assert.ok(!log.guest.some((x) => x[0] === 'msg'));
  host.close();
  guest.close();
});

test('a desync ends the other device too, and a late notice changes nothing (#209)', () => {
  const { net, host, guest, log } = sessions();
  net.flush();
  guest.desync();
  net.flush();
  assert.equal(host.status, 'desync', 'the host hears about it');
  assert.deepEqual(log.host.filter((x) => x[0] === 'status'), [['status', 'playing'], ['status', 'desync']]);
  host.desync(); // both noticing at once: neither re-reports
  net.flush();
  assert.equal(log.guest.filter((x) => x[0] === 'status' && x[1] === 'desync').length, 1);
  assert.equal(net.ts[0].sent.filter((m) => m.k === 'bye').length, 0, 'an ended session sends no notice');
  host.close();
  guest.close();
});

test('a desync notice before the game starts is ignored', () => {
  const net = pair();
  const statuses = [];
  const guest = createSession({ transport: net.ts[1], role: 'guest', protocol: 1, checkDeal, onStart: () => {}, onMessage: () => {}, onStatus: (s) => statuses.push(s) });
  net.ts[1].cb({ k: 'bye', why: 'desync' });
  assert.equal(guest.status, 'lobby');
  assert.deepEqual(statuses, []);
  guest.close();
});

test('noHost after a while with no answer', () => {
  const net = pair();
  let t = 1000;
  const guest = createSession({ transport: net.ts[1], role: 'guest', protocol: 1, checkDeal, onStart: () => {}, onMessage: () => {}, now: () => t });
  assert.equal(guest.noHost(), false);
  t += NO_HOST_MS + 1;
  assert.equal(guest.noHost(), true);
  guest.close();
});
