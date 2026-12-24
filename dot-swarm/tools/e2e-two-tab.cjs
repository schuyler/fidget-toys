// Plays a network game between two tabs (BroadcastChannel transport) and
// checks that both devices compute the same game.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node dot-swarm/tools/e2e-two-tab.cjs
const { chromium } = require('playwright');
const os = require('os');
const path = require('path');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/dot-swarm/';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  // The host's settings apply to both: Targets = 3, so a tap can ADD (the default, 1, only moves).
  await ctx.addInitScript(() => localStorage.setItem('dot-swarm-settings-v2', JSON.stringify({ targets: '3' })));
  const errors = [];
  const host = await ctx.newPage();
  const guest = await ctx.newPage();
  for (const p of [host, guest]) p.on('pageerror', (e) => errors.push(e.message));
  const room = 'T' + Math.floor(Math.random() * 1000);
  await host.goto(`${BASE}?room=${room}&host&debug&relay=bc`);
  await host.waitForTimeout(500);
  await guest.goto(`${BASE}?room=${room}&debug&relay=bc`);
  await host.waitForTimeout(4500); // countdown

  // Each player drags their own marker (bottom of their own screen) upward.
  const drag = (page) => page.evaluate(async () => {
    const c = document.getElementById('game');
    const fire = (type, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x, clientY: y, pointerType: 'touch', bubbles: true }));
    fire('pointerdown', 205, 670);
    for (let i = 1; i <= 12; i++) { fire('pointermove', 205 - i * 4, 670 - i * 22); await new Promise((r) => setTimeout(r, 16)); }
    fire('pointerup', 157, 406);
  });
  await drag(host);
  await drag(guest);

  let failures = 0;
  const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

  // Each tab ADDs (tap empty board), MOVEs (drag it) and REMOVEs (tap it) a target,
  // and only its own colour's targets may change. Same screen points on both tabs
  // (each view is its own): far from both players' markers, which sit at the top and bottom.
  const targetsOf = (page) => page.evaluate(() => dotSwarmDebug().targets);
  const gesture = (page, from, to) => page.evaluate(async ([f, t]) => {
    const c = document.getElementById('game');
    const fire = (type, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: 3, clientX: x, clientY: y, pointerType: 'touch', bubbles: true }));
    fire('pointerdown', f[0], f[1]);
    if (t) for (let i = 1; i <= 8; i++) { fire('pointermove', f[0] + (t[0] - f[0]) * i / 8, f[1] + (t[1] - f[1]) * i / 8); await new Promise((r) => setTimeout(r, 16)); }
    fire('pointerup', (t ?? f)[0], (t ?? f)[1]);
  }, [from, to]);
  // Wait until both tabs show the same targets that differ from `before` in colour `own` only.
  const settle = async (before, own, what) => {
    let a, b, prev = '';
    for (let i = 0; i < 40; i++) {
      await host.waitForTimeout(150);
      [a, b] = await Promise.all([targetsOf(host), targetsOf(guest)]);
      const now = JSON.stringify(a);
      // changed, both tabs agree, and unchanged since the last poll (a drag has landed)
      if (JSON.stringify(a[own]) !== JSON.stringify(before[own]) && now === JSON.stringify(b) && now === prev) break;
      prev = now;
    }
    const other = 1 - own;
    check(JSON.stringify(a[own]) !== JSON.stringify(before[own]), `${what}: colour ${own} targets changed (${JSON.stringify(before[own])} -> ${JSON.stringify(a[own])})`);
    check(JSON.stringify(a[other]) === JSON.stringify(before[other]), `${what}: colour ${other} targets untouched`);
    check(JSON.stringify(a) === JSON.stringify(b), `${what}: both tabs agree on targets`);
    return a;
  };
  await host.waitForTimeout(1500); // let the drags above land on both tabs
  for (const [page, own, name] of [[host, 0, 'host'], [guest, 1, 'guest']]) {
    const P1 = [90, 560], P2 = [300, 520];
    let cur = await targetsOf(page);
    await gesture(page, P1);
    cur = await settle(cur, own, `${name} ADD`);
    check(cur[own].length > 1, `${name} ADD: tap on empty board added a target (not moved one)`);
    const before = cur[own];
    await gesture(page, P1, P2);
    cur = await settle(cur, own, `${name} MOVE`);
    const n = cur[own].length;
    check(n === before.length, `${name} MOVE: drag left the target count at ${before.length} (now ${n})`);
    await gesture(page, P2);
    cur = await settle(cur, own, `${name} REMOVE`);
    check(cur[own].length === n - 1, `${name} REMOVE: ${n} -> ${cur[own].length} targets`);
  }

  for (let i = 0; i < 6; i++) {
    await host.waitForTimeout(2500);
    let a, b, tries = 0;
    do {
      [a, b] = await Promise.all([host.evaluate(() => dotSwarmDebug()), guest.evaluate(() => dotSwarmDebug())]);
    } while (a.tick !== b.tick && ++tries < 50);
    const verdict = a.tick !== b.tick ? 'ticks differ' : a.hash === b.hash ? 'MATCH' : 'DIFFERENT';
    if (verdict === 'DIFFERENT' || a.desync >= 0 || b.desync >= 0) failures++;
    console.log(`tick ${a.tick}/${b.tick}  ${verdict}  status ${a.status}/${b.status}  desync ${a.desync}/${b.desync}`);
  }
  // Rematch: either player can ask, the other accepts or declines. End the game on both devices at once.
  await Promise.all([host, guest].map((p) => p.evaluate(() => dotSwarmDebugEnd(0))));
  await Promise.all([host, guest].map((p) => p.waitForFunction(() => dotSwarmDebug().phase === 'over', null, { timeout: 5000 })));
  await host.waitForTimeout(1100); // taps are ignored for a moment after the end
  const sub = (p) => p.evaluate(() => dotSwarmDebug().overlay?.sub ?? '');
  const tap = (p) => p.mouse.click(195, 400);
  check((await sub(host)).includes('tap for a rematch') && (await sub(guest)).includes('tap for a rematch'), 'end screen: both can ask for a rematch');
  await tap(guest);
  await host.waitForFunction(() => dotSwarmDebug().overlay?.sub.includes('your opponent wants a rematch'), null, { timeout: 5000 });
  check((await sub(guest)).includes('waiting for your opponent'), 'the asker waits');
  await host.click('#btn-menu');
  check(await host.isVisible('#pause-decline'), 'the other player can decline from the menu');
  await host.click('#pause-decline');
  await guest.waitForFunction(() => document.getElementById('toast').textContent.includes('Your opponent declined.'), null, { timeout: 5000 });
  check((await sub(guest)).includes('tap for a rematch') && (await sub(host)).includes('tap for a rematch'), 'a decline puts both back to tap for a rematch');
  await tap(host);
  await guest.waitForFunction(() => dotSwarmDebug().overlay?.sub.includes('your opponent wants a rematch'), null, { timeout: 5000 });
  await tap(guest); // accept: the host deals
  await Promise.all([host, guest].map((p) => p.waitForFunction(() => dotSwarmDebug().phase !== 'over' && dotSwarmDebug().winner < 0, null, { timeout: 8000 })));
  const [ha, hb] = await Promise.all([host.evaluate(() => dotSwarmDebug()), guest.evaluate(() => dotSwarmDebug())]);
  check(ha.status === 'playing' && hb.status === 'playing' && ha.hash === hb.hash, 'the rematch deals a fresh game to both');

  // Between games the host can change the settings; New game there goes through the same ask (#265).
  const over = async () => {
    await Promise.all([host, guest].map((p) => p.waitForFunction(() => dotSwarmDebug().phase === 'play', null, { timeout: 8000 })));
    check(await host.isHidden('#over-settings'), 'no Settings button during an online game');
    await host.click('#btn-menu');
    check(await host.isHidden('#pause-settings'), "nor in the host's menu");
    await host.click('#pause-resume');
    await Promise.all([host, guest].map((p) => p.evaluate(() => dotSwarmDebugEnd(0))));
    await host.waitForSelector('#over-settings', { state: 'visible', timeout: 5000 });
    await guest.waitForSelector('#over-replay', { state: 'visible', timeout: 5000 });
  };
  const pick = (name, value) => host.click(`#settings label:has(input[name=${name}][value="${value}"])`);
  const apply = () => host.click('#settings button[value=apply]');
  const says = (p, text) => p.waitForFunction((t) => dotSwarmDebug().overlay?.sub.includes(t), text, { timeout: 5000 });
  /** Both are in a new game, the same one, on a board this many cells across. */
  const dealt = async (width, what) => {
    await Promise.all([host, guest].map((p) => p.waitForFunction(() => ['countdown', 'play'].includes(dotSwarmDebug().phase) && dotSwarmDebug().winner < 0, null, { timeout: 8000 })));
    const [a, b] = await Promise.all([host, guest].map((p) => p.evaluate(() => ({ ...dotSwarmDebug().params, status: dotSwarmDebug().status }))));
    check(a.width === width && a.status === 'playing' && JSON.stringify(a) === JSON.stringify(b), `${what}: both play the same new game, ${a.width}/${b.width} cells across`);
  };
  const width = { small: await host.evaluate(() => dotSwarmDebug().sizes.small), large: await host.evaluate(() => dotSwarmDebug().sizes.large) };

  await over();
  check(await guest.isHidden('#over-settings'), 'the guest has no Settings');
  await host.click('#over-settings');
  check(await host.isHidden('#row-mode') && await host.isVisible('#lbl-size'), 'online, Settings leaves out the CPU');
  await pick('size', 'small');
  await apply();
  await says(guest, 'your opponent wants a rematch');
  check((await sub(host)).includes('waiting for your opponent'), 'New game in Settings asks the guest first');
  await tap(guest);
  await dealt(width.small, 'host asks from Settings');

  await over();
  await tap(guest);
  await says(host, 'your opponent wants a rematch');
  await host.click('#over-settings');
  await pick('size', 'large');
  await apply();
  await dealt(width.large, "New game in Settings accepts the guest's ask");

  await over();
  await tap(host);
  await says(guest, 'your opponent wants a rematch');
  await host.click('#btn-menu'); // the same from the menu
  await host.click('#pause-settings');
  await tap(guest);
  await says(host, 'your opponent wants a rematch');
  check((await host.evaluate(() => dotSwarmDebug().phase)) === 'over', 'the guest accepting while Settings is open deals nothing yet');
  await pick('size', 'small');
  await apply();
  await dealt(width.small, 'New game then deals it');
  check(await host.isHidden('#pause'), "and the menu doesn't come back over it");

  await over();
  await tap(host);
  await says(guest, 'your opponent wants a rematch');
  await host.click('#over-settings');
  await tap(guest);
  await says(host, 'your opponent wants a rematch');
  await host.click('#settings button[value=cancel]');
  await tap(host);
  await dealt(width.small, 'after Cancel, a tap deals it');

  const out = (f) => path.join(os.tmpdir(), f);
  await host.screenshot({ path: out('dot-swarm-net-host.png') });
  await guest.screenshot({ path: out('dot-swarm-net-guest.png') });
  console.log(`screenshots in ${os.tmpdir()}`);

  console.log(errors.length ? `page errors: ${errors.join('; ')}` : 'no page errors');
  await browser.close();
  process.exit(failures || errors.length ? 1 : 0);
})();
