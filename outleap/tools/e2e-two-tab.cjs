// Plays an online Outleap game between two tabs and checks that both
// devices compute the same game: each side moves only on its own turn, the
// other watches the moves arrive, the opening turn has no clock and every
// later turn does (and ends itself when it runs out), the state hashes
// match at every turn, and either player can ask for a rematch. Each tab's moves
// come from a CPU playing that seat (outleapDebug.auto, ?debug only).
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node outleap/tools/e2e-two-tab.cjs
//   Two tabs talk over a BroadcastChannel (?relay=bc). With RELAY=ws://127.0.0.1:8788
//   (node multiplayer/server.js running) they go through that relay instead, in
//   separate browser contexts, and the test also checks that leaving tells the other side.
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/outleap/';
const RELAY = process.env.RELAY ?? 'bc';

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const vp = { width: 390, height: 844 };
  const ctxA = await browser.newContext({ viewport: vp });
  const ctxB = RELAY === 'bc' ? ctxA : await browser.newContext({ viewport: vp });
  // The host's settings: a small galaxy keeps the game short.
  await ctxA.addInitScript(() => localStorage.setItem('outleap-settings-v1', JSON.stringify({ level: 'easy', galaxy: 'small', clock: '60' })));
  const host = await ctxA.newPage();
  const guest = await ctxB.newPage();
  for (const p of [host, guest]) {
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  }
  const st = (p) => p.evaluate(() => {
    const d = window.outleapDebug;
    return { you: d.you, busy: d.busy, current: d.game.current, turn: d.game.turn, winner: d.game.winner, hash: d.hash(), net: d.net, over: d.over, galaxy: d.game.params.galaxy };
  });
  const until = (p, fn, arg, timeout = 15000) => p.waitForFunction(fn, arg, { timeout });
  const room = 'C' + Math.floor(Math.random() * 1000);
  const q = `&debug&fast&relay=${encodeURIComponent(RELAY)}`;
  await host.goto(`${BASE}?room=${room}&host${q}`);
  await host.waitForFunction(() => !!window.outleapDebug);
  await guest.goto(`${BASE}?room=${room}${q}`);
  await Promise.all([host, guest].map((p) => until(p, () => window.outleapDebug?.net?.status === 'playing')));

  let [a, b] = await Promise.all([st(host), st(guest)]);
  check(a.you === 0 && b.you === 1, `host plays civ 0, guest civ 1 (${a.you}/${b.you})`);
  check(a.hash === b.hash && b.galaxy === 'small', `both start from the host's deal (galaxy ${b.galaxy})`);
  check(a.net.clockMs === 60000, `the host's 60 s clock travels in the deal (${a.net.clockMs})`);
  check(a.current === 0 && a.net.clock === null, 'the host goes first, with no clock on the opening turn');
  const guestEnd = await guest.evaluate(() => document.querySelector('#btn-end').disabled);
  check(guestEnd, 'the guest can\'t end the host\'s turn');
  const hostToast = await host.textContent('#toast'), guestToast = await guest.textContent('#toast');
  const first = /^(\w+) move first\.$/.exec(guestToast.trim())?.[1];
  check(/You move first\./.test(hostToast) && !!first, `the welcome toasts say who moves first ("${hostToast.trim()}" / "${guestToast.trim()}")`);
  const hud = await guest.textContent('#hud-turn');
  check(hud === `${first} moving…`, `the guest's top bar names the faction moving (${hud})`);

  /** Play `p`'s whole turn with its seat's CPU, then wait for the other side to have caught up. */
  const playTurn = async (p, other) => {
    const me = (await st(p)).you;
    for (let i = 0; i < 400; i++) {
      const s = await st(p);
      if (s.current !== me || s.winner >= 0) break;
      if (!s.busy) await p.evaluate(() => window.outleapDebug.auto());
      await p.waitForTimeout(10);
    }
    await until(other, (m) => { const d = window.outleapDebug; return d.game.winner >= 0 || (d.game.current === m && !d.busy); }, 1 - me, 30000);
  };

  // 1. The host's opening turn arrives on the guest; the guest's clock runs.
  await playTurn(host, guest);
  [a, b] = await Promise.all([st(host), st(guest)]);
  check(a.hash === b.hash, 'the hashes match after the host\'s first turn');
  check(b.current === 1 && b.net.clock > 50000 && b.net.clock <= 60000, `the guest's clock is running (${b.net.clock} ms)`);
  // the clock is drawn once a frame, so give it one
  const clockShows = await until(guest, () => { const el = document.getElementById('hud-clock'); return !el.hidden && /⏱ \d+/.test(el.textContent); }, null, 2000).then(() => true, () => false);
  check(clockShows, 'the guest\'s HUD shows its clock');

  // 2. The guest's clock runs out: its turn ends by itself.
  await guest.evaluate(() => window.outleapDebug.setClock(1500));
  await until(host, () => window.outleapDebug.game.current === 0 && !window.outleapDebug.busy);
  [a, b] = await Promise.all([st(host), st(guest)]);
  check(a.current === 0 && a.hash === b.hash, 'the guest\'s turn ended when its clock ran out, and both agree');
  check(a.net.clock !== null, 'the host\'s clock runs from its second turn on');

  // 3. Play to the end.
  let turns = 0;
  for (; turns < 400; turns++) {
    [a] = await Promise.all([st(host)]);
    if (a.winner >= 0) break;
    if (a.current === 0) await playTurn(host, guest); else await playTurn(guest, host);
    [a, b] = await Promise.all([st(host), st(guest)]);
    if (a.hash !== b.hash && a.winner < 0) { check(false, `hashes differ at turn ${a.turn}`); break; }
  }
  [a, b] = await Promise.all([st(host), st(guest)]);
  check(a.winner >= 0 && a.winner === b.winner, `the game ends the same on both (winner ${a.winner}/${b.winner}, ${a.turn >> 1} rounds)`);
  await Promise.all([host, guest].map((p) => until(p, () => !!window.outleapDebug.over)));
  [a, b] = await Promise.all([st(host), st(guest)]);
  check(a.over.button === 'Rematch' && b.over.button === 'Rematch', `end screen: ${a.over.button} / ${b.over.button}`);

  // A declined rematch: the guest asks, the host sees Accept and Decline and declines.
  await guest.click('#over-new');
  await until(host, () => window.outleapDebug.over?.button === 'Accept');
  check(await host.isVisible('#over-decline') && (await st(guest)).over.button === 'Waiting…', 'the asker waits; the other player can accept or decline');
  await host.click('#over-decline');
  await until(guest, () => window.outleapDebug.over?.button === 'Rematch');
  check((await guest.textContent('#toast')).includes('Your opponent declined.'), 'the asker is told');
  check(!(await host.isVisible('#over-decline')) && (await st(host)).over.button === 'Rematch', 'both are back to Rematch');

  // The host asks and the guest accepts: the host deals.
  await host.click('#over-new');
  await until(guest, () => window.outleapDebug.over?.button === 'Accept');
  await guest.click('#over-new');

  // 4. Rematch.
  const h1 = a.hash;
  await Promise.all([host, guest].map((p) => until(p, () => window.outleapDebug.net?.gameNo === 2)));
  [a, b] = await Promise.all([st(host), st(guest)]);
  check(a.hash === b.hash && a.hash !== h1 && a.turn === 0, 'a rematch deals a fresh game to both');
  check(!a.over && !b.over, 'the end screen closes on both');

  // 5. Leaving (only the relay reports it: BroadcastChannel has no peer-left).
  if (RELAY !== 'bc') {
    await guest.click('#btn-menu');
    await guest.click('#pause-leave');
    await until(host, () => window.outleapDebug.net?.status === 'left');
    a = await st(host);
    check(a.over?.title === 'Your rival left', `the host is told the guest left (${a.over?.title})`);
    b = await st(guest);
    check(b.net === null, 'the guest is back at the menu');
  }

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
