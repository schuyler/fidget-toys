// Plays an online Wooden Ships game between two tabs and checks that both
// devices compute the same game: each steers and fires only its own ship (a held, charged shot too, with Ranged shots on for the host only),
// a pause on one makes the other wait, and the state hashes match.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node wooden-ships/tools/e2e-two-tab.cjs
//   Two tabs talk over a BroadcastChannel (?relay=bc). With RELAY=ws://127.0.0.1:8788
//   (node multiplayer/server.js running) they go through that relay instead, in
//   separate browser contexts, and the test also checks that leaving tells the other side.
//   The host's page asks for a 5-tick input delay (?delay=5) and the guest's doesn't:
//   the guest must play the host's delay, sent in the start message.
const { chromium } = require('playwright');
const os = require('os');
const path = require('path');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/wooden-ships/';
const RELAY = process.env.RELAY ?? 'bc';

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctxA = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const ctxB = RELAY === 'bc' ? ctxA : await browser.newContext({ viewport: { width: 390, height: 780 } });
  const host = await ctxA.newPage();
  const guest = await ctxB.newPage();
  for (const p of [host, guest]) {
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  }
  const room = 'W' + Math.floor(Math.random() * 1000);
  const q = `&debug&relay=${encodeURIComponent(RELAY)}`;
  // Ranged shots are on only in the host's settings: the guest plays what the host deals.
  await ctxA.addInitScript(() => { if (location.search.includes('host')) localStorage.setItem('wooden-ships-settings-v1', JSON.stringify({ ranged: 'on' })); });
  await host.goto(`${BASE}?room=${room}&host${q}&delay=5`);
  await host.waitForFunction(() => typeof woodenShipsDebug === 'function');
  await guest.goto(`${BASE}?room=${room}${q}`);
  const dbg = (p) => p.evaluate(() => woodenShipsDebug());

  // The countdown says which ship is yours.
  await guest.waitForFunction(() => woodenShipsDebug().phase === 'countdown', null, { timeout: 8000 });
  const [hc, gc] = await Promise.all([dbg(host), dbg(guest)]);
  check(/you are blue/.test(hc.overlay?.sub ?? ''), `host's countdown says blue (${hc.overlay?.sub})`);
  check(/you are red/.test(gc.overlay?.sub ?? ''), `guest's countdown says red (${gc.overlay?.sub})`);
  check(hc.status === 'playing' && gc.status === 'playing', `both sessions playing (${hc.status}/${gc.status})`);
  check(hc.delay === 5 && gc.delay === 5, `the guest plays the host's ?delay=5 (${hc.delay}/${gc.delay})`);
  let a, b;
  await Promise.all([host, guest].map((p) => p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 8000 })));

  // The guest's view is turned round: each player's ship starts in the
  // lower half of their own screen.
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(!a.view.flip && b.view.flip, `only the guest's view is turned round (${a.view.flip}/${b.view.flip})`);
  check(a.screen[0].y > a.size[1] / 2, `host's ship starts in the lower half of the host's screen (y ${Math.round(a.screen[0].y)} of ${a.size[1]})`);
  check(b.screen[1].y > b.size[1] / 2, `guest's ship starts in the lower half of the guest's screen (y ${Math.round(b.screen[1].y)} of ${b.size[1]})`);
  check(b.screen[0].y < b.size[1] / 2, `host's ship is in the upper half of the guest's screen (y ${Math.round(b.screen[0].y)})`);
  const out = (f) => path.join(process.env.SHOTS ?? os.tmpdir(), f);
  await host.screenshot({ path: out('wooden-ships-net-host-start.png') });
  await guest.screenshot({ path: out('wooden-ships-net-guest-start.png') });

  // Each of the guest's fire buttons fires the battery that points to its
  // side of the guest's (turned) screen. Red starts heading south, so an
  // unturned button mapping would get this backwards.
  const rad = (h) => (h * Math.PI * 2) / 65536;
  /** The screen x of a battery's direction (port 0, starboard 1) on this screen. */
  const screenDirX = (d, ship, battery) => {
    const x = -Math.sin(rad(d.ships[ship].heading)) * (battery === 1 ? 1 : -1);
    return d.view.flip ? -x : x;
  };
  for (const [btn, sideName] of [[0, 'left'], [1, 'right']]) {
    const before = await dbg(guest);
    const spot = before.buttons[btn];
    await guest.mouse.click(spot.x, spot.y);
    let fired = -1, d;
    for (let i = 0; i < 30 && fired < 0; i++) {
      await guest.waitForTimeout(100);
      d = await dbg(guest);
      fired = d.ships[1].reload.findIndex((r, k) => r > 0 && before.ships[1].reload[k] === 0);
    }
    const dx = fired >= 0 ? screenDirX(d, 1, fired) : NaN;
    check(fired >= 0 && (btn === 0 ? dx < -0.5 : dx > 0.5),
      `guest's ${sideName} button fires the battery facing screen ${sideName} (battery ${fired}, screen x ${dx.toFixed?.(2)})`);
  }

  // A quarter turn clockwise on the guest's wheel: the guest's view is turned round,
  // but clockwise is still clockwise there, so it's starboard rudder and the bow swings clockwise on screen.
  {
    const d0 = await dbg(guest);
    const w = d0.wheel;
    await guest.mouse.move(w.x, w.y - w.r * 0.8);
    await guest.mouse.down();
    for (let i = 1; i <= 12; i++) {
      const a = -Math.PI / 2 + (Math.PI / 2) * (i / 12);
      await guest.mouse.move(w.x + Math.cos(a) * w.r * 0.8, w.y + Math.sin(a) * w.r * 0.8);
    }
    await guest.waitForTimeout(1500);
    const d1 = await dbg(guest);
    await guest.mouse.up();
    // heading grows clockwise on screen (y is down), in 65,536 to a turn
    const swing = ((d1.ships[1].heading - d0.ships[1].heading + 32768) % 65536 + 65536) % 65536 - 32768;
    check(d1.ships[1].rudder === 100 && swing > 0,
      `guest's wheel turned clockwise gives starboard rudder and swings the bow clockwise on screen (rudder ${d1.ships[1].rudder}, heading ${d0.ships[1].heading} → ${d1.ships[1].heading})`);
    for (let i = 0; i < 20 && (await dbg(guest)).ships[1].rudder !== 0; i++) await guest.waitForTimeout(100);
  }

  // Each steers its own ship: host hard to starboard, guest hard to port.
  // Both tabs must see both rudders, and neither tab's key may move the other ship.
  await host.keyboard.down('ArrowRight');
  await guest.keyboard.down('ArrowLeft');
  for (let i = 0; i < 40; i++) {
    await host.waitForTimeout(100);
    [a, b] = await Promise.all([dbg(host), dbg(guest)]);
    if ([a, b].every((d) => d.ships[0].rudder === 100 && d.ships[1].rudder === -100)) break;
  }
  check(a.ships[0].rudder === 100 && b.ships[0].rudder === 100, `blue's rudder is the host's, on both tabs (${a.ships[0].rudder}/${b.ships[0].rudder})`);
  check(a.ships[1].rudder === -100 && b.ships[1].rudder === -100, `red's rudder is the guest's, on both tabs (${a.ships[1].rudder}/${b.ships[1].rudder})`);
  await host.keyboard.up('ArrowRight');
  await guest.keyboard.up('ArrowLeft');

  // Each fires a broadside (Z): both tabs count a shot for each side.
  const f0 = (await dbg(host)).fired;
  await host.keyboard.press('z');
  await host.waitForTimeout(300);
  for (let i = 0; i < 40; i++) {
    await host.waitForTimeout(100);
    [a, b] = await Promise.all([dbg(host), dbg(guest)]);
    if (a.fired[0] > f0[0] && b.fired[0] > f0[0]) break;
  }
  check(a.fired[0] > f0[0] && b.fired[0] > f0[0] && a.fired[1] === f0[1] && b.fired[1] === f0[1], `host's Z fires blue's guns only, on both tabs (fired ${f0} → ${a.fired}/${b.fired})`);
  // The guest's buttons fired both sides above: wait out the reload.
  await guest.waitForFunction(() => woodenShipsDebug().ships[1].reload.every((r) => r === 0), null, { timeout: 8000 });
  // Held, for a charged shot: both tabs see the guns rise, and the same range.
  const f1 = (await dbg(guest)).fired;
  await guest.keyboard.down('z');
  await guest.waitForTimeout(600);
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  const rising = (d) => d.ships[1].aim.some((t) => t.aiming && t.charge > 0);
  check(rising(a) && rising(b) && a.fired[1] === f1[1], "holding the guest's Z raises red's guns on both tabs, and nothing fires yet");
  await guest.keyboard.up('z');
  for (let i = 0; i < 40; i++) {
    await host.waitForTimeout(100);
    [a, b] = await Promise.all([dbg(host), dbg(guest)]);
    if (a.fired[1] > f1[1] && b.fired[1] > f1[1]) break;
  }
  check(a.fired[1] > f1[1] && b.fired[1] > f1[1], `guest's Z fires red's guns, on both tabs (fired ${f1} → ${a.fired}/${b.fired})`);
  const ranges = (d) => d.ships[1].aim.map((t) => Math.round(t.range)).join('/');
  check(ranges(a) === ranges(b) && a.ships[1].aim.some((t) => t.range > 150 && t.range < 300), `the held shot flies the same charged range on both tabs (${ranges(a)} | ${ranges(b)})`);

  // A pause on the host stops the guest too, with WAITING; resuming carries on.
  await host.click('#btn-menu');
  await host.waitForTimeout(1200);
  const g1 = await dbg(guest);
  await host.waitForTimeout(500);
  const g2 = await dbg(guest);
  check(g2.tick === g1.tick, `guest stalls while the host is paused (tick ${g1.tick} → ${g2.tick})`);
  check(g2.overlay?.lines?.[0] === 'WAITING', `guest shows WAITING (${JSON.stringify(g2.overlay?.lines)})`);
  const hp = await host.evaluate(() => ({ leave: !document.getElementById('pause-leave').hidden, settings: !document.getElementById('pause-settings').hidden }));
  check(hp.leave && !hp.settings, `host's pause menu offers Leave game, not Settings (${JSON.stringify(hp)})`);
  await host.click('#pause-resume');
  await host.waitForTimeout(800);
  const g3 = await dbg(guest);
  check(g3.tick > g2.tick && g3.overlay === null, `guest carries on after the host resumes (tick ${g2.tick} → ${g3.tick})`);

  // Same game on both devices: compare state hashes at the same ticks (the
  // two tabs run a few ticks apart, up to the input delay).
  for (let i = 0; i < 4; i++) {
    await host.waitForTimeout(1500);
    [a, b] = await Promise.all([dbg(host), dbg(guest)]);
    const shared = Object.keys(a.hashes).filter((t) => t in b.hashes);
    const differ = shared.filter((t) => a.hashes[t] !== b.hashes[t]);
    check(shared.length > 20 && differ.length === 0 && a.desync < 0 && b.desync < 0,
      `ticks ${a.tick}/${b.tick}: ${shared.length} shared ticks, ${differ.length} differ${differ.length ? ` (first ${differ[0]})` : ''}, desync ${a.desync}/${b.desync}`);
  }

  await host.screenshot({ path: out('wooden-ships-net-host.png') });
  await guest.screenshot({ path: out('wooden-ships-net-guest.png') });
  console.log(`screenshots in ${process.env.SHOTS ?? os.tmpdir()}`);

  // Matches on the same sea: strike a ship at the same tick on both devices,
  // then each player taps for the next match; the score counts wins.
  const strike = async (id) => {
    const [x, y] = await Promise.all([dbg(host), dbg(guest)]);
    const t = Math.max(x.tick, y.tick) + 30;
    const c = { tick: t, ships: { [id]: { crew: 0, struck: true, rudder: 0 } }, game: { ending: t } };
    await Promise.all([host, guest].map((p) => p.evaluate((c) => woodenShipsDebugAt(c), c)));
    await Promise.all([host, guest].map((p) => p.waitForFunction(() => woodenShipsDebug().phase === 'over', null, { timeout: 10000 })));
    return t;
  };
  /** The game's length on the end screen, in seconds. */
  const shownLength = (d) => { const m = d.overlay?.sub?.match(/(?:(\d+)m )?(\d+)s ·/); return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : NaN; };
  await strike(1);
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(a.overlay?.lines?.[0] === 'VICTORY!' && b.overlay?.lines?.[0] === 'DEFEAT!', `host wins, guest loses (${a.overlay?.lines}/${b.overlay?.lines})`);
  check(JSON.stringify(a.overlay?.score) === '[1,0]' && JSON.stringify(b.overlay?.score) === '[1,0]', `both show BLUE 1 – RED 0 (${a.overlay?.score}/${b.overlay?.score})`);
  check(a.hash === b.hash && a.tick === b.tick, `both end on the same tick and state (${a.tick}/${b.tick})`);
  await host.screenshot({ path: out('wooden-ships-net-host-over.png') });
  await host.waitForTimeout(1000); // the end screen ignores taps for 900 ms
  await host.keyboard.press(' ');
  await host.waitForTimeout(600);
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(a.phase === 'over' && /waiting for red/.test(a.overlay?.sub ?? ''), `one tap isn't enough: host waits for red (${a.overlay?.sub})`);
  check(/blue is ready/.test(b.overlay?.sub ?? ''), `guest sees blue is ready (${b.overlay?.sub})`);
  await guest.screenshot({ path: out('wooden-ships-net-guest-over.png') });
  const match2From = a.tick; // the next match carries on from the tick this one stopped at
  const hulkAt = { x: a.ships[1].x, y: a.ships[1].y };
  await guest.keyboard.press(' ');
  await Promise.all([host, guest].map((p) => p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 8000 })));
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(a.ships.length === 3 && b.ships.length === 3, `the red hulk stays (${a.ships.length}/${b.ships.length} ships)`);
  check(a.ships[2].struck && Math.abs(a.ships[2].x - hulkAt.x) < 50 && Math.abs(a.ships[2].y - hulkAt.y) < 50, 'where she struck');
  check(!a.ships[1].struck && a.ships[1].crew > 0 && !b.ships[1].struck, `red sails a fresh ship (crew ${a.ships[1].crew})`);
  check(a.gameNo === 2 && b.gameNo === 2, `both on match 2 (${a.gameNo}/${b.gameNo})`);
  await host.waitForTimeout(2500);
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  {
    const shared = Object.keys(a.hashes).filter((t) => t in b.hashes);
    const differ = shared.filter((t) => a.hashes[t] !== b.hashes[t]);
    check(shared.length > 20 && differ.length === 0 && a.desync < 0 && b.desync < 0,
      `match 2 in step: ${shared.length} shared ticks, ${differ.length} differ, desync ${a.desync}/${b.desync}`);
  }
  await guest.screenshot({ path: out('wooden-ships-net-guest-match2.png') });
  const match2To = await strike(0);
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  const secs = (match2To - match2From) / 30;
  check([a, b].every((d) => Math.abs(shownLength(d) - secs) <= 1), `match 2's end screen gives its own length, not the time since match 1 began (${shownLength(a)}/${shownLength(b)} s, lasted ${secs.toFixed(1)}; ${(match2To / 30).toFixed(1)} since match 1 began)`);
  check(a.overlay?.lines?.[0] === 'DEFEAT!' && b.overlay?.lines?.[0] === 'VICTORY!', `now the guest wins (${a.overlay?.lines}/${b.overlay?.lines})`);
  check(JSON.stringify(a.overlay?.score) === '[1,1]' && JSON.stringify(b.overlay?.score) === '[1,1]', `both show BLUE 1 – RED 1 (${a.overlay?.score}/${b.overlay?.score})`);
  await guest.screenshot({ path: out('wooden-ships-net-guest-over2.png') });
  await host.waitForTimeout(1000);
  await guest.keyboard.press(' ');
  await host.keyboard.press(' ');
  await Promise.all([host, guest].map((p) => p.waitForFunction(() => woodenShipsDebug().phase !== 'over', null, { timeout: 8000 })))
    .catch(async (e) => { for (const p of [host, guest]) { const d = await dbg(p); console.log(JSON.stringify({ dialog: await p.evaluate(() => document.querySelector('dialog[open]')?.id ?? null), focus: await p.evaluate(() => document.activeElement?.id), phase: d.phase, ready: d.ready, gameNo: d.gameNo, winner: d.winner, sub: d.overlay?.sub })); } throw e; });
  [a, b] = await Promise.all([dbg(host), dbg(guest)]);
  check(a.ships.length === 4 && b.ships.length === 4 && a.gameNo === 3, `match 3 starts with both hulks (${a.ships.length} ships, match ${a.gameNo})`);

  // Through a relay: leaving tells the other side (BroadcastChannel has no such event).
  if (RELAY !== 'bc') {
    await guest.click('#btn-menu');
    await guest.click('#pause-leave');
    await host.waitForTimeout(1500);
    const h = await dbg(host);
    check(h.status === 'left' && h.overlay?.lines?.[0] === 'OPPONENT LEFT', `host sees OPPONENT LEFT (${h.status}, ${JSON.stringify(h.overlay?.lines)})`);
    const g = await guest.evaluate(() => !!document.querySelector('#start[open]'));
    check(g, 'guest is back at the start menu');
  }

  console.log(errors.length ? `page errors: ${errors.join('; ')}` : 'no page errors');
  await browser.close();
  console.log(failures || errors.length ? 'FAIL' : 'PASS');
  process.exit(failures || errors.length ? 1 : 0);
})();
