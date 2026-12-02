// Forces a desync in an online Outleap game and checks that BOTH devices end
// on Out of step. Regression for #209: only the device that receives a move
// checks its hash, so the device that sent it used to stay on its rival's
// turn, forever with the turn clock off.
//
// Each case changes one tab's bank behind the game's back, then ends that
// tab's turn: the end-turn message carries a hash the other tab can't match.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright. Usage: node outleap/tools/e2e-desync.cjs
//   Two tabs talk over a BroadcastChannel (?relay=bc).
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/outleap/';
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

/** @param {'host'|'guest'} sender the tab whose move doesn't match */
async function scenario(browser, sender) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // The host's settings apply to both: no turn clock, so nothing else ends the wait.
  await ctx.addInitScript(() => localStorage.setItem('outleap-settings-v1', JSON.stringify({ level: 'easy', galaxy: 'small', clock: 'off' })));
  const host = await ctx.newPage();
  const guest = await ctx.newPage();
  const errors = [];
  for (const p of [host, guest]) {
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  }
  const room = 'D' + Math.floor(Math.random() * 1000);
  const q = '&debug&fast&relay=bc';
  await host.goto(`${BASE}?room=${room}&host${q}`);
  await host.waitForFunction(() => !!window.outleapDebug);
  await guest.goto(`${BASE}?room=${room}${q}`);
  await Promise.all([host, guest].map((p) => p.waitForFunction(() => window.outleapDebug?.net?.status === 'playing', null, { timeout: 10000 })));

  const myTurn = (p) => p.waitForFunction(() => { const d = window.outleapDebug; return d.you === d.game.current && !d.busy; }, null, { timeout: 10000 });
  // The host moves first. For the guest's case, the host ends a clean turn first.
  if (sender === 'guest') {
    await myTurn(host);
    await host.evaluate(() => window.outleapDebug.endTurn());
  }
  const bad = sender === 'host' ? host : guest;
  await myTurn(bad);
  await bad.evaluate(() => { const d = window.outleapDebug; d.game.civs[d.you].rp += 1; d.endTurn(); });

  const st = (p) => p.evaluate(() => ({ status: window.outleapDebug.net?.status, over: window.outleapDebug.over?.title }));
  for (const [name, p] of [['host', host], ['guest', guest]]) {
    const role = p === bad ? 'sent the move' : 'received it';
    await p.waitForFunction(() => window.outleapDebug.net?.status === 'desync', null, { timeout: 5000 }).catch(() => {});
    const s = await st(p);
    check(s.status === 'desync' && s.over === 'Out of step', `[${sender}'s move] the ${name}, which ${role}, ends on Out of step (${JSON.stringify(s)})`);
  }
  check(errors.length === 0, `[${sender}'s move] no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  for (const sender of /** @type {const} */ (['host', 'guest'])) await scenario(browser, sender);
  await browser.close();
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
