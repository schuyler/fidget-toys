// Checks Dot Swarm's local (vs CPU) play after the removal of the shared-screen
// two-player mode, the end screen's Settings button, and Resume or Back in ☰.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node dot-swarm/tools/e2e-local.cjs
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/dot-swarm/';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = async (viewport, init) => {
    const ctx = await browser.newContext({ viewport });
    if (init) await ctx.addInitScript(init);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${BASE}?debug`);
    return p;
  };

  // 1. Settings offers only CPU opponents.
  {
    const p = await page({ width: 390, height: 780 });
    const modes = await p.$$eval('input[name="mode"]', (els) => els.map((e) => e.value));
    check(JSON.stringify(modes) === JSON.stringify(['cpu-easy', 'cpu']), `settings opponents are cpu-easy, cpu (got ${modes})`);
  }

  // 2. A stored shared-screen setting falls back to Easy CPU.
  {
    const p = await page({ width: 390, height: 780 }, () => {
      localStorage.setItem('dot-swarm-settings-v2', JSON.stringify({ mode: '2p', size: 'medium', speed: 'average', spawns: 'some', obstacles: 'none' }));
    });
    await p.click('#start-settings');
    const checked = await p.$eval('input[name="mode"]:checked', (e) => e.value).catch(() => null);
    check(checked === 'cpu-easy', `stored mode 2p shows as cpu-easy (got ${checked})`);
  }

  // 3. A CPU game runs in portrait and landscape, and the CPU moves red's marker.
  for (const vp of [{ width: 390, height: 780 }, { width: 900, height: 500 }]) {
    const p = await page(vp);
    await p.click('#start-new');
    await p.waitForTimeout(4000); // countdown
    const a = await p.evaluate(() => dotSwarmDebug());
    let b = a, moved = false;
    for (let i = 0; i < 25 && !moved; i++) { // poll up to 5 s for the CPU to move
      await p.waitForTimeout(200);
      b = await p.evaluate(() => dotSwarmDebug());
      moved = Array.isArray(b.targets) && JSON.stringify(b.targets[1]) !== JSON.stringify(a.targets?.[1]);
    }
    if (moved) { await p.waitForTimeout(500); b = await p.evaluate(() => dotSwarmDebug()); }
    check(b.tick > a.tick, `${vp.width}x${vp.height}: game advances (${a.tick} → ${b.tick})`);
    check(moved, `${vp.width}x${vp.height}: CPU moves red's target`);
  }

  // 4. In portrait, a tap on empty board in the top half places a blue target
  // there: the top half no longer belongs to red. With the default Targets = 1
  // the tap moves blue's only target; with Targets = 3 it adds one.
  for (const targets of ['1', '3']) {
    const init = targets === '1' ? undefined : new Function(`localStorage.setItem('dot-swarm-settings-v2', JSON.stringify({ targets: '${targets}' }))`);
    const p = await page({ width: 390, height: 780 }, init);
    await p.click('#start-new');
    await p.waitForTimeout(3500);
    const before = await p.evaluate(() => JSON.stringify(dotSwarmDebug().targets?.[0]));
    await p.evaluate(() => {
      const c = document.getElementById('game');
      const fire = (type) => c.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: 300, clientY: 150, pointerType: 'touch', bubbles: true }));
      fire('pointerdown'); fire('pointerup');
    });
    await p.waitForTimeout(300);
    const after = await p.evaluate(() => JSON.stringify(dotSwarmDebug().targets?.[0]));
    const [nb, na] = [JSON.parse(before).length, JSON.parse(after).length];
    if (targets === '1') check(nb === 1 && na === 1 && before !== after, `Targets 1: top-half tap moves the only blue target (${before} → ${after})`);
    else {
      check(na === nb + 1, `Targets 3: top-half tap adds a blue target (${before} → ${after})`);
      const { tints } = await p.evaluate(() => dotSwarmDebug());
      check(String(tints.markers) === '0,1' && String(tints.dots[0]) === '0,1', `Targets 3: the new target and its dots get their own tint (markers ${tints.markers}, dots ${tints.dots[0]})`);
    }
  }

  // 5. Layout: in portrait the board starts near the top (no empty band where a
  // second HUD used to be) and ends above the HUD and ☰; landscape is unchanged.
  {
    const p = await page({ width: 390, height: 844 });
    await p.click('#start-new');
    await p.waitForTimeout(500);
    const b = await p.evaluate(() => dotSwarmDebug().board);
    const menuTop = await p.evaluate(() => document.getElementById('btn-menu').getBoundingClientRect().top);
    check(!!b && b.y <= 12, `portrait: board top ${b?.y?.toFixed(1)} is at most 12 px (was ~34)`);
    check(!!b && b.y + b.h <= menuTop, `portrait: board bottom ${(b?.y + b?.h)?.toFixed(1)} is above ☰ (${menuTop})`);
  }
  {
    const cw = 844, ch = 390;
    const p = await page({ width: cw, height: ch });
    await p.click('#start-new');
    await p.waitForTimeout(500);
    const b = await p.evaluate(() => dotSwarmDebug().board);
    const near = (x, y) => Math.abs(x - y) < 0.01;
    // Before: fitted into (cw - 20) × (ch - 56), centred horizontally, and
    // vertically in the space below the 38 px HUD strip.
    const fits = !!b && b.w <= cw - 20 + 0.01 && b.h <= ch - 56 + 0.01 && (near(b.w, cw - 20) || near(b.h, ch - 56));
    const placed = !!b && near(b.x, (cw - b.w) / 2) && near(b.y, 38 + (ch - 38 - b.h) / 2);
    check(fits && placed, `landscape: board placed as before (${JSON.stringify(b)})`);
  }

  // 6. The end screen's Settings button, in portrait and on a phone on its
  // side: it waits until a tap would count, sits under the stats (never
  // beside them) and off the spawn bar, opens Settings without leaving the end screen, and New game
  // there starts a game and hides it.
  for (const vp of [{ width: 390, height: 780 }, { width: 844, height: 390 }]) {
    const tag = `${vp.width}x${vp.height}`;
    const p = await page(vp);
    await p.click('#start-new');
    await p.waitForFunction(() => dotSwarmDebug().phase === 'play', null, { timeout: 6000 });
    check(await p.isHidden('#over-settings'), `${tag}: no Settings button during play`);
    await p.evaluate(() => dotSwarmDebugEnd(0));
    await p.waitForFunction(() => dotSwarmDebug().phase === 'over', null, { timeout: 3000 });
    check(await p.isHidden('#over-settings'), `${tag}: Settings button waits before showing`);
    await p.waitForTimeout(500);
    check(await p.isHidden('#over-settings'), `${tag}: Settings button still hidden 500 ms in`);
    await p.waitForSelector('#over-settings', { state: 'visible', timeout: 3000 });
    const box = await p.locator('#over-settings').boundingBox();
    const st = (await p.evaluate(() => dotSwarmDebug())).overlayBox;
    check(!!st && box.y >= st.bottom, `${tag}: Settings button is under the stats (button top ${Math.round(box.y)}; stats end at y ${Math.round(st?.bottom)})`);
    const row = await p.locator('#over-buttons').boundingBox();
    check(Math.abs(row.x + row.width / 2 - vp.width / 2) <= 2 && row.x >= 0 && row.x + row.width <= vp.width, `${tag}: the end screen's buttons are centered (center x ${Math.round(row.x + row.width / 2)} of ${vp.width})`);
    check(box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width && box.y + box.height <= vp.height, `${tag}: Settings button is on screen`);
    // The spawn bar (render.js hudBar): 10 px tall, centred at y = ch - 20 in portrait, 22 in landscape.
    const barY = vp.height > vp.width ? vp.height - 20 : 22;
    check(box.y >= barY + 5 || box.y + box.height <= barY - 5, `${tag}: Settings button is off the spawn bar (button y ${Math.round(box.y)}–${Math.round(box.y + box.height)}, bar at ${barY})`);
    await p.screenshot({ path: `/tmp/dot-swarm-end-${tag}.png` });

    await p.click('#over-settings');
    check(await p.isVisible('#settings[open]'), `${tag}: Settings button opens Settings`);
    check((await p.evaluate(() => dotSwarmDebug())).phase === 'over', `${tag}: opening Settings didn't start a game`);
    await p.click('#settings-form button[value=cancel]');
    check(!(await p.isVisible('#settings[open]')) && (await p.evaluate(() => dotSwarmDebug())).phase === 'over', `${tag}: Cancel goes back to the end screen`);

    await p.click('#over-settings');
    await p.click('#settings-form button[value=apply]');
    await p.waitForFunction(() => ['countdown', 'play'].includes(dotSwarmDebug().phase), null, { timeout: 3000 });
    const hid = await p.waitForSelector('#over-settings', { state: 'hidden', timeout: 1000 }).then(() => true, () => false);
    check(hid, `${tag}: New game from Settings starts a game and hides the button`);
  }

  // 7. In the ☰ menu: Resume during play, no Back; on the end screen Back, no Resume,
  // and Back closes the menu and leaves the end screen (#131).
  {
    const p = await page({ width: 390, height: 780 });
    await p.click('#start-new');
    await p.waitForFunction(() => dotSwarmDebug().phase === 'play', null, { timeout: 6000 });
    await p.click('#btn-menu');
    check(await p.isVisible('#pause-resume') && await p.isHidden('#pause-back'), 'during play ☰ offers Resume, not Back');
    await p.click('#pause-resume');
    check(!(await p.isVisible('#pause[open]')) && (await p.evaluate(() => dotSwarmDebug())).phase === 'play', 'Resume closes the menu and the game goes on');
    await p.evaluate(() => dotSwarmDebugEnd(0));
    await p.waitForFunction(() => dotSwarmDebug().phase === 'over', null, { timeout: 3000 });
    await p.click('#btn-menu');
    check(await p.isHidden('#pause-resume') && await p.isVisible('#pause-back'), 'on the end screen ☰ offers Back, not Resume');
    await p.click('#pause-back');
    check(!(await p.isVisible('#pause[open]')) && (await p.evaluate(() => dotSwarmDebug())).phase === 'over', 'Back closes the menu and leaves the end screen');
    // Escape closes it too, as before.
    await p.click('#btn-menu');
    await p.keyboard.press('Escape');
    check(!(await p.isVisible('#pause[open]')) && (await p.evaluate(() => dotSwarmDebug())).phase === 'over', 'Escape closes the menu and leaves the end screen');
  }

  // 8. Spawns sets how many neutral spawns there are, and a Large board gets more (RULES.md, Settings).
  for (const [size, want] of Object.entries({ small: '4:50 6:65 10:80', medium: '4:50 6:65 10:80', large: '6:65 8:73 10:80' })) {
    const got = [];
    for (const spawns of ['few', 'some', 'many']) {
      const p = await page({ width: 390, height: 780 }, new Function(`localStorage.setItem('dot-swarm-settings-v2', JSON.stringify({ size: '${size}', spawns: '${spawns}' }))`));
      const d = await p.evaluate(() => dotSwarmDebug());
      got.push(`${d.neutralSpawns}:${d.extraSpawnRate}`);
      await p.context().close();
    }
    check(got.join(' ') === want, `${size} board: neutral spawns and extraSpawnRate for Few, Some, Many are ${want} (got ${got.join(' ')})`);
  }

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  await browser.close();
  console.log(failures.length ? 'FAIL' : 'PASS');
  process.exit(failures.length ? 1 : 0);
})();
