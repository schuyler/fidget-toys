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

test('the other device is told of a desync, and stops too', () => {
  const { net, host, guest, log } = sessions();
  net.flush();
  host.desync();
  net.flush();
  assert.equal(host.status, 'desync');
  assert.equal(guest.status, 'desync');
  assert.ok(log.guest.some((x) => x[0] === 'status' && x[1] === 'desync'));
  host.close();
  guest.close();
});

test('a desync notice for another game is ignored', () => {
  const { net, host, guest } = sessions();
  net.flush();
  net.ts[0].send({ k: 'desync', g: host.gameNo + 1 });
  net.flush();
  assert.equal(guest.status, 'playing');
  host.close();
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

/** sessions() whose host deals a rematch when both want one, and which logs rematch events. */
function rematchSessions() {
  const net = pair();
  const log = { host: [], guest: [] };
  const host = createSession({
    transport: net.ts[0], role: 'host', protocol: 1, checkDeal,
    onReady: () => host.start({ seed: 42 }),
    onStart: (d, g) => log.host.push(['start', g]),
    onMessage: () => {},
    onRematch: (e) => { log.host.push(['rematch', e]); if (e === 'agreed') host.start({ seed: 7 }); },
  });
  const guest = createSession({
    transport: net.ts[1], role: 'guest', protocol: 1, checkDeal,
    onStart: (d, g) => log.guest.push(['start', d.seed, g]),
    onMessage: () => {},
    onRematch: (e) => log.guest.push(['rematch', e]),
  });
  net.flush();
  return { net, host, guest, log };
}

test('rematch: the guest asks, the host accepts and deals game 2', () => {
  const { net, host, guest, log } = rematchSessions();
  guest.askRematch();
  assert.equal(guest.rematch, 'asked');
  net.flush();
  assert.equal(host.rematch, 'asking');
  assert.deepEqual(log.host.filter((x) => x[0] === 'rematch'), [['rematch', 'asked']]);
  host.askRematch(); // accepting
  net.flush();
  assert.equal(host.gameNo, 2);
  assert.equal(guest.gameNo, 2);
  assert.deepEqual(log.guest.at(-1), ['start', 7, 2]);
  assert.equal(host.rematch, 'none');
  assert.equal(guest.rematch, 'none');
});

test('rematch: the host asks, the guest accepts, the host deals', () => {
  const { net, host, guest, log } = rematchSessions();
  host.askRematch();
  net.flush();
  assert.equal(guest.rematch, 'asking');
  assert.deepEqual(log.guest.filter((x) => x[0] === 'rematch'), [['rematch', 'asked']]);
  assert.equal(host.gameNo, 1); // nothing dealt until the guest says yes
  guest.askRematch();
  net.flush();
  assert.equal(host.gameNo, 2);
  assert.equal(guest.gameNo, 2);
});

test('rematch: a decline reaches the asker, who may ask again', () => {
  const { net, host, guest, log } = rematchSessions();
  guest.askRematch();
  net.flush();
  host.declineRematch();
  net.flush();
  assert.deepEqual(log.guest.filter((x) => x[0] === 'rematch'), [['rematch', 'declined']]);
  assert.equal(guest.rematch, 'none');
  assert.equal(host.rematch, 'none');
  assert.equal(host.gameNo, 1);
  guest.askRematch();
  net.flush();
  assert.equal(host.rematch, 'asking');
});

test('rematch: both asking at once is agreement', () => {
  const { net, host, guest } = rematchSessions();
  host.askRematch();
  guest.askRematch();
  net.flush();
  assert.equal(host.gameNo, 2);
  assert.equal(guest.gameNo, 2);
  assert.equal(host.rematch, 'none');
  assert.equal(guest.rematch, 'none');
});

test('rematch: a request from an old game, or after the other left, does nothing', () => {
  const { net, host, guest, log } = rematchSessions();
  net.ts[0].cb({ k: 'rematch', g: 9 }); // not this game's number
  assert.equal(host.rematch, 'none');
  net.ts[0].ev({ type: 'peer-left', seat: 1 });
  net.ts[0].cb({ k: 'rematch', g: 1 });
  assert.equal(host.status, 'left');
  assert.equal(host.rematch, 'none');
  guest.askRematch();
  host.askRematch(); // ended: sends nothing
  assert.equal(log.host.filter((x) => x[0] === 'rematch').length, 0);
});

test('rematch: asking twice, or declining with nothing asked, changes nothing', () => {
  const { net, host, guest } = rematchSessions();
  guest.askRematch();
  guest.askRematch();
  guest.declineRematch();
  net.flush();
  assert.equal(guest.rematch, 'asked');
  assert.equal(host.rematch, 'asking');
});
