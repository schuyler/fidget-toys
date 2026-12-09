// Plays an online Star Troopers game between two tabs and checks that both
// devices compute the same game: each commits only its own side's orders,
// nothing plays until both are in, the turn clock starts once the other side
// has committed (and commits for you when it runs out), the guest's board
// is turned round, the state hashes match every stage, and the host can
// either player can ask for one.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node star-troopers/tools/e2e-two-tab.cjs
//   Two tabs talk over a BroadcastChannel (?relay=bc). With RELAY=ws://127.0.0.1:8788
//   (node multiplayer/server.js running) they go through that relay instead, in
//   separate browser contexts, and the test also checks that leaving tells the other side.
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/star-troopers/';
const RELAY = process.env.RELAY ?? 'bc';
const MIRRORED = process.env.MIRRORED === '1'; // the host plays with ?mirrored=1

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

(async () => {
  const { POOL } = await import('../src/pool.js');
  const browser = await chromium.launch();
  const errors = [];
  const vp = { width: 390, height: 780 };
  const ctxA = await browser.newContext({ viewport: vp });
  const ctxB = RELAY === 'bc' ? ctxA : await browser.newContext({ viewport: vp });
  const host = await ctxA.newPage();
  const guest = await ctxB.newPage();
  for (const p of [host, guest]) {
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  }
  const dbg = (p) => p.evaluate(() => starTroopersDebug());
  const until = (p, fn, arg, timeout = 8000) => p.waitForFunction(fn, arg, { timeout });
  const room = 'S' + Math.floor(Math.random() * 1000);
  const q = `&debug&relay=${encodeURIComponent(RELAY)}`;
  await host.goto(`${BASE}?room=${room}&host${q}${MIRRORED ? '&mirrored=1' : ''}`);
  await host.waitForFunction(() => typeof starTroopersDebug === 'function');
  await guest.goto(`${BASE}?room=${room}${q}`);

  await Promise.all([host, guest].map((p) => until(p, () => starTroopersDebug().net?.status === 'playing' && starTroopersDebug().phase === 'plot')));
  let [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(a.me === 0 && b.me === 1, `host plays side 0, guest side 1 (${a.me}/${b.me})`);
  check(a.seed === b.seed && a.hash === b.hash, 'both start from the host\'s deal');
  const want = MIRRORED ? 1 : 0;
  check(a.mirror === want && b.mirror === want, `the host's mirrored flag decides the map on both (${a.mirror}/${b.mirror}, wanted ${want})`);
  if (!MIRRORED) check(POOL.includes(a.seed), `the host dealt a pool map (seed ${a.seed})`);
  check(a.net.clockMs === 30000 && b.net.clockMs === 30000, `the default 30 s clock travels in the deal (${a.net.clockMs}/${b.net.clockMs})`);
  check(a.net.clock === null && b.net.clock === null, 'no clock runs before anyone commits');

  // Each player's own squad starts at the bottom of their own screen.
  const lowY = async (p, s) => Math.min(...await Promise.all(s.units.map((u) => p.evaluate((c) => starTroopersCell(c)[1], u.cell))));
  const [ay, by] = [await lowY(host, a), await lowY(guest, b)];
  check(ay > vp.height / 2, `host's squad is in the lower half of the host's screen (y ${Math.round(ay)})`);
  check(by > vp.height / 2, `guest's squad is in the lower half of the guest's screen (y ${Math.round(by)})`);

  /**
   * Commit as the player would: Next to each trooper still without orders,
   * Hold from its popover, then Commit.
   */
  const commit = async (p, touch = false) => {
    const press = (x, y) => (touch ? p.touchscreen.tap(x, y) : p.mouse.click(x, y));
    for (let i = 0; i < 30 && (await p.textContent('#btn-commit')).trim() === 'Next'; i++) {
      await (touch ? p.tap('#btn-commit') : p.click('#btn-commit'));
      await p.waitForTimeout(250);
      const s = await p.evaluate(() => starTroopersDebug());
      const u = s.units.find((x) => x.id === s.selected);
      const [x, y] = await p.evaluate((c) => starTroopersCell(c), u.cell);
      await press(x, y);
      await p.waitForTimeout(40);
      await (touch ? p.tap('#popover button[data-act="hold"]') : p.click('#popover button[data-act="hold"]'));
      await p.waitForTimeout(40);
      await press(x, y); // close the popover
      await p.waitForTimeout(40);
    }
    await (touch ? p.tap('#btn-commit') : p.click('#btn-commit'));
  };
  /** Wait for the next stage to be plottable (or the game over), skipping playback with taps. */
  const nextStage = async (p, stage) => {
    for (let i = 0; i < 200; i++) {
      const s = await dbg(p);
      if (s.winner >= 0 || (s.phase === 'plot' && s.net.stage > stage)) return s;
      if (s.phase === 'playback') await p.mouse.click(vp.width / 2, vp.height / 2);
      await p.waitForTimeout(50);
    }
    return dbg(p);
  };

  // 1. The guest commits first: nothing plays, the host's clock starts.
  await commit(guest);
  await until(host, () => starTroopersDebug().net.theirsIn);
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(b.phase === 'waiting', `the guest waits for the host (${b.phase})`);
  check(a.phase === 'plot' && a.net.clock > 25000 && a.net.clock <= 30000, `the host's clock is running (${a.net.clock} ms left)`);
  check(a.stage === b.stage && a.hash === b.hash, 'nothing has resolved yet');
  const clockText = await host.textContent('#hud-clock');
  check(/⏱ \d+/.test(clockText), `the HUD shows the host's clock (${clockText})`);

  // 2. The host commits: both play the stage and agree.
  await commit(host);
  [a, b] = await Promise.all([nextStage(host, 1), nextStage(guest, 1)]);
  check(a.net.stage === 2 && b.net.stage === 2, `both move on to stage 2 (${a.net.stage}/${b.net.stage})`);
  check(a.hash === b.hash, 'the hashes match after stage 1');
  check(a.net.clock === null, 'the clock stops once the stage resolves');

  // 3. The clock runs out: the host's orders are committed for it.
  await host.evaluate(() => starTroopersDebugClock(1500));
  await commit(guest);
  [a, b] = await Promise.all([nextStage(host, 2), nextStage(guest, 2)]);
  check(a.net.stage === 3 && b.net.stage === 3, `the host's clock ran out and the stage played (${a.net.stage}/${b.net.stage})`);
  check(a.hash === b.hash, 'the hashes match after a timed-out stage');
  await host.evaluate(() => starTroopersDebugClock(30000)); // back to the usual clock: Next and Hold for a whole squad take longer than 1.5 s

  // 4. Play to the end, alternating who commits first.
  let stage = 3;
  for (; stage < 60; stage++) {
    [a] = await Promise.all([dbg(host)]);
    if (a.winner >= 0) break;
    const order = stage % 2 ? [host, guest] : [guest, host];
    for (const p of order) await commit(p);
    [a, b] = await Promise.all([nextStage(host, stage), nextStage(guest, stage)]);
    if (a.hash !== b.hash) { check(false, `hashes differ after stage ${stage}`); break; }
  }
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(a.winner >= 0 && a.winner === b.winner, `the game ends the same on both (winner ${a.winner}/${b.winner}, stage ${stage})`);
  await Promise.all([host, guest].map((p) => until(p, () => !!starTroopersDebug().over)));
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(a.over.button === 'Rematch' && b.over.button === 'Rematch', `end screen: ${a.over.button} / ${b.over.button}`);

  // A declined rematch: the guest asks, the host sees Accept and Decline and declines.
  await guest.click('#over-new');
  await until(host, () => starTroopersDebug().over?.button === 'Accept');
  check(await host.isVisible('#over-decline') && (await dbg(guest)).over.button === 'Waiting…', 'the asker waits; the other player can accept or decline');
  await host.click('#over-decline');
  await until(guest, () => starTroopersDebug().over?.button === 'Rematch');
  check((await guest.textContent('#toast')).includes('Your opponent declined.'), 'the asker is told');
  check(!(await host.isVisible('#over-decline')) && (await dbg(host)).over.button === 'Rematch', 'both are back to Rematch');

  // The host asks and the guest accepts: the host deals.
  await host.click('#over-new');
  await until(guest, () => starTroopersDebug().over?.button === 'Accept');
  await guest.click('#over-new');

  // 5. Rematch.
  await Promise.all([host, guest].map((p) => until(p, () => starTroopersDebug().net?.gameNo === 2 && starTroopersDebug().phase === 'plot')));
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(a.seed === b.seed && a.hash === b.hash && a.mirror === want && b.mirror === want, 'a rematch deals a new game to both, on the same kind of map');
  check(!a.over && !b.over, 'the end screen closes on both');

  // 6. Leaving (only the relay reports it: BroadcastChannel has no peer-left).
  if (RELAY !== 'bc') {
    await guest.click('#btn-menu');
    await guest.click('#pause-leave');
    await until(host, () => starTroopersDebug().net?.status === 'left');
    a = await dbg(host);
    check(a.over?.title === 'Your opponent was disconnected', `the host is told the guest was disconnected (${a.over?.title})`);
    b = await dbg(guest);
    check(b.net === null && b.phase === 'menu', 'the guest is back at the menu');
  }

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
