// Forces a desync in an online Dot Swarm game and checks that BOTH devices
// end on OUT OF SYNC. Regression for #94: the device whose peer stopped on
// OUT OF SYNC used to stay on WAITING, because it only looked for the desync
// after stepping a tick and, with the peer silent, it never stepped again.
//
// Unlike the Wooden Ships script, this one did NOT fail on the old code: in 14
// timings tried with the per-frame check turned off, Dot Swarm always noticed
// in time. The race may need more latency than two tabs give. It is a smoke
// test that the desync overlay shows on both devices, not proof of the fix.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright. Usage: node dot-swarm/tools/e2e-desync.cjs
//   Two tabs talk over a BroadcastChannel (?relay=bc).
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/dot-swarm/';
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

/** One forced desync, `jitter` ms into the game. */
async function scenario(browser, jitter) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const host = await ctx.newPage();
  const guest = await ctx.newPage();
  const errors = [];
  for (const p of [host, guest]) {
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  }
  const room = 'D' + Math.floor(Math.random() * 1000);
  const q = '&debug&relay=bc';
  await host.goto(`${BASE}?room=${room}&host${q}`);
  await host.waitForFunction(() => typeof dotSwarmDebug === 'function');
  await guest.goto(`${BASE}?room=${room}${q}`);
  await Promise.all([host, guest].map((p) => p.waitForFunction(() => dotSwarmDebug().phase === 'play', null, { timeout: 10000 })));

  // Change the host's game on the host's tab only, so the two games differ. The
  // bug is a race (the peer's hash has to arrive after this device stalls), so
  // `jitter` is how long into the game the games are made to differ.
  await host.waitForTimeout(jitter);
  await host.evaluate(() => dotSwarmDebugDesync());

  const dbg = (p) => p.evaluate(() => { const d = dotSwarmDebug(); return { status: d.status, desync: d.desync, phase: d.phase, sub: d.overlay?.lines?.[0] }; });
  // Give the hash exchange time to happen and the slower device time to notice.
  await host.waitForTimeout(3000);
  const [h, g] = [await dbg(host), await dbg(guest)];
  check(g.status === 'desync' && g.desync >= 0, `[+${jitter} ms] guest ends on desync (${JSON.stringify(g)})`);
  check(h.status === 'desync' && h.desync >= 0, `[+${jitter} ms] host ends on desync, not WAITING (${JSON.stringify(h)})`);
  check(h.sub === 'OUT OF SYNC' && g.sub === 'OUT OF SYNC', `[+${jitter} ms] both show OUT OF SYNC (${h.sub} / ${g.sub})`);
  check(errors.length === 0, `[+${jitter} ms] no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  // The bug (#94) is a race, so one timing can pass by luck. Before the fix the host stayed on
  // WAITING at +37 and +260 ms; +900 ms passed by luck. All three are kept to cover the spread.
  for (const jitter of [37, 260, 900]) await scenario(browser, jitter);
  await browser.close();
  process.exit(failures ? 1 : 0);
})();
