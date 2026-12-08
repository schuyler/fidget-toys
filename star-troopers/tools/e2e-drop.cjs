// Checks what happens when a player drops out of an online Star Troopers game
// (#208): the one who stays is told, and the one who dropped is told on their next
// visit that the game ended, once. Leaving on purpose leaves no such note.
//
// Needs the repo served on port 8765 and a relay (node multiplayer/server.js,
// on port 8788); two browser contexts, so the two players don't share storage.
// Usage: RELAY=ws://127.0.0.1:8788 node star-troopers/tools/e2e-drop.cjs
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/star-troopers/';
const RELAY = process.env.RELAY ?? 'ws://127.0.0.1:8788';
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const vp = { width: 390, height: 780 };
  const hostCtx = await browser.newContext({ viewport: vp });
  const guestCtx = await browser.newContext({ viewport: vp });
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return p;
  };
  const q = `&debug&relay=${encodeURIComponent(RELAY)}`;
  const marked = (p) => p.evaluate(() => localStorage.getItem('star-troopers-online-v1') !== null);
  const until = (p, fn, timeout = 8000) => p.waitForFunction(fn, null, { timeout });
  const playing = (p) => until(p, () => starTroopersDebug().net?.status === 'playing' && starTroopersDebug().phase === 'plot');
  const noteShown = (p) => p.evaluate(() => !document.getElementById('start-note').hidden && document.getElementById('start').open);

  async function startGame() {
    const room = 'D' + Math.floor(Math.random() * 10000);
    const host = watch(await hostCtx.newPage());
    await host.goto(`${BASE}?room=${room}&host${q}`);
    await host.waitForFunction(() => typeof starTroopersDebug === 'function');
    const guest = watch(await guestCtx.newPage());
    await guest.goto(`${BASE}?room=${room}${q}`);
    await Promise.all([playing(host), playing(guest)]);
    return { host, guest };
  }

  // 1. A page that just goes away: no Leave, no goodbye.
  let { host, guest } = await startGame();
  check(await marked(host) && await marked(guest), 'both devices note an online game under way');
  await guest.close();
  await until(host, () => starTroopersDebug().over?.title);
  let over = await host.evaluate(() => starTroopersDebug().over.title);
  check(over === 'Your opponent was disconnected', `the player who stays is told (${over})`);
  check(!await marked(host), 'and has nothing to be told next visit');
  const back = watch(await guestCtx.newPage());
  await back.goto(`${BASE}?${q.slice(1)}`);
  await back.waitForFunction(() => typeof starTroopersDebug === 'function');
  check(await noteShown(back), 'the player who dropped is told the game ended');
  await back.reload();
  await back.waitForFunction(() => typeof starTroopersDebug === 'function');
  check(!await noteShown(back), 'and only once');
  await back.close();
  await host.close();

  // 2. Leaving on purpose: the other side wins, and no note follows.
  ({ host, guest } = await startGame());
  await guest.click('#btn-menu');
  await guest.click('#pause-leave');
  await until(host, () => starTroopersDebug().over?.title);
  over = await host.evaluate(() => starTroopersDebug().over.title);
  check(over === 'Your opponent was disconnected', `leaving on purpose tells the other side the same (${over})`);
  check(!await marked(guest), 'leaving on purpose leaves no mark');
  await guest.reload();
  await guest.waitForFunction(() => typeof starTroopersDebug === 'function');
  check(!await noteShown(guest), 'so there is no note on the next visit');

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  await browser.close();
  process.exit(failures ? 1 : 0);
})();
