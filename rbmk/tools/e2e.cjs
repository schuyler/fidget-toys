// Plays Prompt Critical's test panel in a browser and checks the interface:
// controls reach the reactor, pause, the AZ-5 cover, the end screen, a shift
// left untended until the operator is sacked, and the phone layout.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node rbmk/tools/e2e.cjs [screenshot-dir]
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/rbmk/';
const shots = process.argv[2];
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (viewport, query) => {
    const ctx = await browser.newContext({ viewport });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(`${BASE}?debug&${query}`);
    return { p, ctx };
  };
  const dbg = (p) => p.evaluate(() => promptCriticalDebug());
  const until = async (p, fn, what, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const s = await dbg(p); if (fn(s)) return s; await p.waitForTimeout(50); }
    check(false, `timed out waiting: ${what}`);
    return dbg(p);
  };

  // 1. A shift on a desktop: controls, bypass, pause, AZ-5.
  {
    const { p, ctx } = await open({ width: 1200, height: 860 }, 'seed=7');
    check(await p.isVisible('#start'), 'start dialog shows');
    check((await p.textContent('#start-seed')) === '#7', 'it names the shift from ?seed');
    let s = await dbg(p);
    check(!s.started && s.ticks === 0, 'nothing runs before Start');
    await p.click('#start-go');
    s = await until(p, (x) => x.ticks > 30, 'ticks after Start');
    check(s.running, 'running after Start');
    check((await p.locator('#teletype li').count()) >= 2, 'teletype prints the shift start and the first order');
    if (shots) await p.screenshot({ path: `${shots}/desktop.png` });

    const r0 = Math.round(s.reactor.rodsTarget);
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowDown');
    s = await until(p, (x) => Math.abs(x.reactor.rodsTarget - (r0 + 3)) < 1e-9, '↓ inserts rods');
    check(Math.abs(s.reactor.rodsTarget - (r0 + 3)) < 1e-9, `↓×3: rods target ${r0} → ${s.reactor.rodsTarget}`);
    await p.click('#rods-out');
    s = await until(p, (x) => Math.abs(x.reactor.rodsTarget - (r0 + 2)) < 1e-9, 'the out button withdraws one');
    check(Math.abs(s.reactor.rodsTarget - (r0 + 2)) < 1e-9, 'the out button withdraws one rod');

    await p.locator('#pressure').fill('72');
    s = await until(p, (x) => x.reactor.pTarget === 72, 'pressure slider');
    check(s.reactor.pTarget === 72, 'the pressure slider reaches the reactor');
    await p.keyboard.press('ArrowLeft');
    s = await until(p, (x) => x.reactor.pTarget === 71.5, '← lowers pressure');
    check(s.reactor.pTarget === 71.5, '← lowers pressure half a bar');

    await p.check('#bypass');
    s = await until(p, (x) => x.reactor.tripArmed === false, 'bypass');
    check(!s.reactor.tripArmed && (await p.getAttribute('#l-bypass', 'class')).includes('on'), 'bypass blocks the protection, and its lamp lights');
    await p.uncheck('#bypass');
    s = await until(p, (x) => x.reactor.tripArmed === true, 're-arm');
    check(s.reactor.tripArmed, 'unbypassed: armed again');

    await p.keyboard.press(' ');
    const t1 = (await dbg(p)).ticks;
    await p.waitForTimeout(300);
    const t2 = (await dbg(p)).ticks;
    check(t1 === t2 && !(await dbg(p)).running, 'space pauses');
    await p.keyboard.press(' ');
    await until(p, (x) => x.ticks > t2 + 5, 'space resumes');

    check(await p.isDisabled('#az5'), 'AZ-5 is behind its cover');
    await p.check('#cover');
    check(!(await p.isDisabled('#az5')), 'lifting the cover arms AZ-5');
    await p.click('#az5');
    s = await until(p, (x) => x.reactor.status !== 'running', 'AZ-5 scrams');
    check(s.reactor.status === 'scramming' || s.reactor.status === 'shutdown', `AZ-5: ${s.reactor.status}`);
    check(await p.isDisabled('#rods'), 'controls lock after AZ-5');
    s = await until(p, (x) => x.over, 'shift ends after the scram (rods 8 s, then power decays to 1%: ~35 s)', 60000);
    await p.waitForSelector('#end[open]');
    const title = await p.textContent('#end-title');
    check(title === 'SHUT DOWN', `end screen: ${title}`);
    check((await p.textContent('#end-stats')).includes('#7'), 'end screen names the shift');
    if (shots) await p.screenshot({ path: `${shots}/end.png` });

    await p.click('#end-same');
    s = await until(p, (x) => x.running, 'same shift again');
    check(s.seed === 7 && s.ticks < 200 && s.reactor.status === 'running', 'Same shift again replays seed 7 from the start');
    check(!(await p.isDisabled('#rods')) && (await p.isDisabled('#az5')), 'controls unlocked, AZ-5 covered again');
    await ctx.close();
  }

  // 2. Left alone, the operator is sacked within a few game hours (fast-forwarded).
  {
    const { p, ctx } = await open({ width: 1200, height: 860 }, 'seed=1&speed=60');
    await p.click('#start-go');
    const s = await until(p, (x) => x.over, 'untended shift ends', 30000);
    await p.waitForSelector('#end[open]');
    const title = await p.textContent('#end-title');
    check(s.shift.status === 'sacked' && title === 'SACKED', `untended: ${title} after ${(s.reactor.clock / 3600).toFixed(1)} game h`);
    await ctx.close();
  }

  // 3. Phones: what you watch and what you press stay on screen without
  // scrolling. Heights are what a browser tab leaves after its bars: a small
  // phone (iPhone SE, 375 × 548) and a common one (390 × 664).
  const PINNED = ['#s-order', '#s-status', '#s-mwe', '#s-period', '#s-rods', '#s-last', '#rods-out', '#rods', '#rods-in',
    '#p-down', '#pressure', '#p-up', '#cover', '#az5'];
  for (const [w, h] of [[375, 548], [390, 664]]) {
    const { p, ctx } = await open({ width: w, height: h }, 'seed=3');
    await p.click('#start-go');
    await until(p, (x) => x.ticks > 10, 'phone ticks');
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(wide <= 0, `${w}×${h}: no horizontal scroll (overflow ${wide})`);
    const off = await p.evaluate((sel) => sel.filter((q) => {
      const r = document.querySelector(q).getBoundingClientRect();
      return !(r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth);
    }), PINNED);
    check(off.length === 0, `${w}×${h}: order, output, doubling time and controls all on screen${off.length ? ` (off: ${off.join(' ')})` : ''}`);
    const small = await p.evaluate(() => ['#rods-out', '#rods-in', '#p-down', '#p-up', '#az5']
      .filter((q) => document.querySelector(q).getBoundingClientRect().height < 44));
    check(small.length === 0, `${w}×${h}: tap targets at least 44 px tall${small.length ? ` (short: ${small.join(' ')})` : ''}`);
    const scrolls = await p.evaluate(() => { const m = document.getElementById('panel'); return m.scrollHeight > m.clientHeight; });
    check(scrolls, `${w}×${h}: the instruments scroll between the strip and the dock`);
    check((await p.textContent('#s-last')).includes('DISPATCH'), `${w}×${h}: the strip shows the latest teletype line`);

    // A tap is one rod; holding repeats.
    let s = await dbg(p);
    const before = Math.round(s.want.rodsTarget);
    await p.click('#rods-in');
    s = await until(p, (x) => x.want.rodsTarget === before + 1, 'one click, one rod');
    check(s.want.rodsTarget === before + 1, `${w}×${h}: a click on + in is one rod`);
    const box = await p.locator('#rods-in').boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.waitForTimeout(1000);
    await p.mouse.up();
    s = await dbg(p);
    const held = s.want.rodsTarget - (before + 1);
    check(held >= 4 && held <= 7, `${w}×${h}: holding + in for 1 s repeats (${held} rods)`);
    await p.waitForTimeout(400);
    check((await dbg(p)).want.rodsTarget === s.want.rodsTarget, `${w}×${h}: and stops on release`);
    // The label text no longer presses a button.
    await p.click('#dock .ctl .label >> nth=0');
    check((await dbg(p)).want.rodsTarget === s.want.rodsTarget, `${w}×${h}: tapping the "Rods in" label moves nothing`);
    if (shots) await p.screenshot({ path: `${shots}/phone-${w}x${h}.png` });
    await ctx.close();
  }

  await browser.close();
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  console.log(failures.length ? `\n${failures.length} FAILED` : '\nall ok');
  process.exit(failures.length ? 1 : 0);
})();
