// Plays Prompt Critical's test panel in a browser and checks the interface:
// controls reach the reactor, the short-period warning (and that nothing presses
// AZ-5 for you), pause, the AZ-5 cover, the end screen, a shift left untended
// until the operator is sacked, a meltdown, the cutaway (where it sits in each
// layout, and that it follows the rods), and the phone layouts (portrait and landscape).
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
  // Settings are stored in localStorage. The scenarios below were written for
  // the open-ended shift at today's tuning (Hard), so they pin it; pass null
  // for a fresh browser (the defaults).
  const OPEN_HARD = { shift: 'open', level: 'hard' };
  const open = async (viewport, query, settings = OPEN_HARD) => {
    const ctx = await browser.newContext({ viewport });
    if (settings) await ctx.addInitScript((v) => { if (!localStorage.getItem('prompt-critical-settings-v1')) localStorage.setItem('prompt-critical-settings-v1', v); }, JSON.stringify(settings));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(`${BASE}?debug&${query}`);
    return { p, ctx };
  };
  const dbg = (p) => p.evaluate(() => promptCriticalDebug());
  // The cutaway's six drawn rods: how far down each is drawn (translate y, 72 out to 158 in).
  const drawn = (p) => p.evaluate(() => [...document.querySelectorAll('#cutaway .cw-rod')]
    .sort((a, b) => a.dataset.rod - b.dataset.rod)
    .map((g) => Number(g.getAttribute('transform').match(/translate\(0 ([\d.]+)\)/)[1])));
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const rect = (p, q) => p.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; }, q);
  const until = async (p, fn, what, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const s = await dbg(p); if (fn(s)) return s; await p.waitForTimeout(50); }
    check(false, `timed out waiting: ${what}`);
    return dbg(p);
  };

  // 1. A shift on a desktop: controls, the warning, pause, AZ-5.
  {
    const { p, ctx } = await open({ width: 1200, height: 860 }, 'seed=7');
    check(await p.isVisible('#start'), 'start dialog shows');
    check((await p.textContent('#start-seed')) === '#7 · Open · Hard', 'it names the shift from ?seed, and the settings');
    let s = await dbg(p);
    check(!s.started && s.ticks === 0, 'nothing runs before Start');
    await p.click('#start-go');
    s = await until(p, (x) => x.ticks > 30, 'ticks after Start');
    check(s.running, 'running after Start');
    check((await p.locator('#teletype li').count()) >= 2, 'teletype prints the shift start and the first order');
    if (shots) await p.screenshot({ path: `${shots}/desktop.png` });
    // The cutaway sits above the teletype, in its column, and draws the rods where they are.
    const cw = await rect(p, '#cutaway'), tt = await rect(p, '.teletype');
    check(cw.height > 150 && cw.bottom <= tt.top && Math.abs(cw.left - tt.left) < 1 && Math.abs(cw.width - tt.width) < 1,
      `desktop: the cutaway is above the teletype (${Math.round(cw.width)}×${Math.round(cw.height)})`);
    // Paused, so the drawing and the reactor are the same moment.
    const drawnTenths = async () => sum((await drawn(p)).map((v) => (v - 72) / 86));
    const pausedRods = async () => { await p.keyboard.press('p'); await p.waitForTimeout(100); const r = (await dbg(p)).reactor.rods; const d = await drawnTenths(); await p.keyboard.press('p'); return [r, d]; };
    let [rodsNow, tenths] = await pausedRods();
    check(Math.abs(tenths - rodsNow / 10) < 0.02, `the cutaway draws the rods in: ${rodsNow.toFixed(2)} rods, ${tenths.toFixed(3)} drawn rods`);

    const r0 = Math.round(s.reactor.rodsTarget);
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowDown');
    s = await until(p, (x) => Math.abs(x.reactor.rodsTarget - (r0 + 0.75)) < 1e-9, '↓ inserts rods');
    check(Math.abs(s.reactor.rodsTarget - (r0 + 0.75)) < 1e-9, `↓×3: three quarter rods, target ${r0} → ${s.reactor.rodsTarget}`);
    await p.click('#rods-out');
    s = await until(p, (x) => Math.abs(x.reactor.rodsTarget - (r0 + 0.5)) < 1e-9, 'the out button withdraws a quarter');
    check(Math.abs(s.reactor.rodsTarget - (r0 + 0.5)) < 1e-9, 'the out button withdraws a quarter rod');

    await p.locator('#pressure').fill('72');
    s = await until(p, (x) => x.reactor.pTarget === 72, 'pressure slider');
    check(s.reactor.pTarget === 72, 'the pressure slider reaches the reactor');
    await p.keyboard.press('ArrowLeft');
    s = await until(p, (x) => x.reactor.pTarget === 71.5, '← lowers pressure');
    check(s.reactor.pTarget === 71.5, '← lowers pressure half a bar');

    // Yank 10 rods: the warning lights and the diamond turns red, but nothing
    // presses AZ-5. Putting the rods back in brings it down.
    await p.locator('#rods').fill(String(r0 - 10));
    await p.waitForSelector('#l-period.on:not(.amber)', { timeout: 5000 });
    check((await p.getAttribute('#p-ghost', 'class')).includes('bad'), 'a power surge lights the warning and turns the diamond red');
    s = await dbg(p);
    check(s.reactor.status === 'running', 'nothing presses AZ-5 for you');
    [rodsNow, tenths] = await pausedRods();
    check(rodsNow < r0 - 1 && Math.abs(tenths - rodsNow / 10) < 0.02, `the cutaway's rods follow a withdrawal: ${rodsNow.toFixed(2)} rods, ${tenths.toFixed(3)} drawn`);
    await p.locator('#rods').fill(String(r0 + 5));
    await p.waitForSelector('#l-period:not(.on), #l-period.amber', { timeout: 10000 });
    s = await dbg(p);
    check(s.reactor.status === 'running', 'inserting rods brings the runaway down');

    await p.keyboard.press('p');
    const t1 = (await dbg(p)).ticks;
    await p.waitForTimeout(300);
    const t2 = (await dbg(p)).ticks;
    check(t1 === t2 && !(await dbg(p)).running, 'P pauses');
    await p.keyboard.press('p');
    await until(p, (x) => x.ticks > t2 + 5, 'P resumes');

    // The annunciator tiles never change size, whatever is lit.
    const tiles = await p.evaluate(() => {
      const box = () => document.querySelector('.lamps').getBoundingClientRect().height;
      const before = box();
      document.querySelectorAll('.lamps .lamp').forEach((l) => l.classList.add('on'));
      document.getElementById('l-pump').textContent = 'Pump trip: flow 63% and a long line';
      const after = box();
      document.getElementById('l-pump').textContent = 'Pump trip';
      return [before, after];
    });
    check(tiles[0] === tiles[1], `the lamp grid keeps its size when lamps light (${tiles.join(' → ')})`);

    check(await p.isDisabled('#az5'), 'AZ-5 is behind its cover');
    await p.click('#cover');
    check(await p.isDisabled('#az5'), 'a double tap on the cover can\'t reach AZ-5');
    await p.waitForTimeout(500);
    check(!(await p.isDisabled('#az5')), 'opening the cover arms AZ-5');
    await p.click('#cover');
    check(await p.isDisabled('#az5'), 'closing the cover disarms AZ-5');
    // The keyboard: Space lifts the cover, Enter presses, Escape closes. A
    // focused button doesn't also take the key.
    await p.focus('#rods-in');
    const rodsBefore = (await dbg(p)).want.rodsTarget;
    await p.keyboard.press(' ');
    await p.keyboard.press('Enter');
    check(await p.evaluate(() => document.getElementById('cover').classList.contains('open')), 'Space lifts the cover');
    check((await dbg(p)).reactor.status === 'running', 'Space then Enter at once can\'t scram (the arming delay)');
    check((await dbg(p)).want.rodsTarget === rodsBefore, 'a focused button doesn\'t take Space or Enter');
    await p.keyboard.press('Escape');
    const te = (await dbg(p)).ticks;
    await p.waitForTimeout(300);
    check(!(await dbg(p)).running && (await dbg(p)).ticks === te, 'Escape pauses');
    await p.keyboard.press('Escape');
    await until(p, (x) => x.running, 'Escape resumes');
    await p.keyboard.press(' ');
    check(await p.isDisabled('#az5'), 'Space again closes the cover');
    await p.keyboard.press(' ');
    await p.waitForTimeout(500);
    await p.keyboard.press('Enter');
    s = await until(p, (x) => x.reactor.status !== 'running', 'AZ-5 scrams');
    check(s.reactor.status === 'scramming' || s.reactor.status === 'shutdown', `AZ-5: ${s.reactor.status}`);
    await p.waitForTimeout(1500);
    const mid = await drawn(p);
    // The rods that were fully out move as one (the one part-way in is ahead of them).
    const outY = Math.min(...mid);
    check(mid.filter((y) => Math.abs(y - outY) < 0.05).length >= 2 && outY > 73 && outY < 157,
      `on AZ-5 the withdrawn rods travel together (${mid.map((y) => y.toFixed(1)).join(' ')})`);
    check(await p.isDisabled('#rods'), 'controls lock after AZ-5');
    s = await until(p, (x) => x.over, 'shift ends once the rods are in (~8 s)', 20000);
    await p.waitForSelector('#end[open]');
    check((await drawn(p)).every((y) => Math.abs(y - 158) < 0.05), 'after AZ-5, the cutaway shows every rod in');
    const title = await p.textContent('#end-title');
    const want = { heroic: 'DECORATED FOR HEROISM', sacked: 'SACKED', sabotage: 'PUT ON TRIAL FOR SABOTAGE' }[s.verdict];
    check(Boolean(want) && title === want, `end screen: ${title} (verdict ${s.verdict})`);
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

  // 2a. A meltdown: every rod pulled at once. The cutaway's lid lifts before the end screen.
  {
    const { p, ctx } = await open({ width: 1200, height: 860 }, 'seed=7');
    await p.click('#start-go');
    await until(p, (x) => x.ticks > 30, 'ticks');
    await p.locator('#rods').fill('0');
    const s = await until(p, (x) => x.reactor.status === 'meltdown', 'a meltdown with every rod out', 40000);
    check(s.reactor.status === 'meltdown', `pulling every rod melts the reactor (${s.reactor.cause})`);
    await p.waitForTimeout(1100); // the lid's transition
    const lid = await p.evaluate(() => [document.querySelector('#cutaway svg').classList.contains('melt'), getComputedStyle(document.querySelector('#cutaway .cw-lid')).transform]);
    check(lid[0] && !['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(lid[1]), `the cutaway's lid lifts on a meltdown (${lid[1]})`);
    await p.click('#end-new');
    await until(p, (x) => x.running, 'a new shift');
    check(!(await p.evaluate(() => document.querySelector('#cutaway svg').classList.contains('melt'))), 'a new shift puts the lid back');
    await ctx.close();
  }

  // 2b. Settings: the defaults in a fresh browser, changing them from the start
  // screen, Cancel and Defaults, and that they're kept.
  {
    const { p, ctx } = await open({ width: 375, height: 548 }, 'seed=5', null);
    let s = await dbg(p);
    check(s.settings.shift === 'night' && s.settings.level === 'easy', `defaults: ${s.settings.shift}, ${s.settings.level}`);
    check((await p.textContent('#start-seed')) === '#5 · Night · Easy', 'the start screen names the settings');
    check(s.shift.endAt === 8 * 3600 && s.reactor.xenonScale === 60, `Night, Easy: handover at 08:00, xenonScale ${s.reactor.xenonScale}`);
    await p.click('#start-settings');
    await p.waitForSelector('#settings[open]');
    check(await p.isChecked('#settings input[name=shift][value=night]') && await p.isChecked('#settings input[name=level][value=easy]'), 'the dialog shows the settings in force');
    const fits = await p.evaluate(() => { const d = document.getElementById('settings'); return d.scrollHeight <= d.clientHeight && d.getBoundingClientRect().bottom <= innerHeight; });
    check(fits, '375×548: the settings dialog fits without scrolling');
    if (shots) await p.screenshot({ path: `${shots}/settings.png` });
    await p.click('#settings label:has(input[value=open])');
    await p.click('#settings label:has(input[value=hard])');
    await p.click('#settings button[value=cancel]');
    s = await dbg(p);
    check(s.settings.shift === 'night' && s.settings.level === 'easy', 'Cancel changes nothing');
    await p.click('#start-settings');
    await p.click('#settings label:has(input[value=open])');
    await p.click('#settings label:has(input[value=normal])');
    await p.click('#settings button[value=apply]');
    s = await dbg(p);
    check(!(await p.isVisible('#settings')) && await p.isVisible('#start'), 'Save goes back to the start screen');
    check(s.settings.shift === 'open' && s.settings.level === 'normal' && s.seed === 5, 'Save keeps the shift number and applies the settings');
    check(s.shift.endAt === 0 && s.reactor.xenonScale === 96, `Open, Normal: no handover, xenonScale ${s.reactor.xenonScale}`);
    check((await p.textContent('#start-seed')) === '#5 · Open · Normal', 'the start screen shows the new settings');
    await p.reload();
    s = await dbg(p);
    check(s.settings.shift === 'open' && s.settings.level === 'normal', 'settings are kept after a reload');
    await p.click('#start-settings');
    await p.click('#settings button[value=reset]');
    s = await dbg(p);
    check(s.settings.shift === 'night' && s.settings.level === 'easy' && s.shift.endAt === 8 * 3600, 'Defaults puts back Night and Easy');
    await p.evaluate(() => localStorage.setItem('prompt-critical-settings-v1', '{"shift":"x","level":"toString"}'));
    await p.reload();
    s = await dbg(p);
    check(s.settings.shift === 'night' && s.settings.level === 'easy', 'unknown stored values fall back to the defaults');
    await ctx.close();
  }

  // 2c. The night: the start line from the day shift, the plan's teletype
  // notes, and the handover end screen, scored by the rating. ?handover=1 ends
  // the night at 01:00 instead of 08:00. Seed 41 announces a test at 00:48.
  {
    const { p, ctx } = await open({ width: 1200, height: 860 }, 'seed=41&speed=40&handover=1', { shift: 'night', level: 'hard' });
    let s = await dbg(p);
    check(Number.isInteger(s.reactor.rodsTarget * 4), `the night starts with the rods on a quarter (${s.reactor.rodsTarget})`);
    await p.click('#start-go');
    const first = await p.textContent('#teletype li');
    check(/^00:00 SHIFT 41 BEGINS\. UNIT AT HALF POWER SINCE \d\d:00, [\d.]+ RODS IN\.$/.test(first), `start line: ${first}`);
    s = await until(p, (x) => x.over, 'the night reaches handover', 40000);
    await p.waitForSelector('#end[open]');
    const lines = await p.$$eval('#teletype li', (els) => els.map((e) => e.textContent));
    check(lines.some((l) => /^00:48 TURBINE 8 RUNDOWN TEST SCHEDULED FOR \d\d:\d\d\.$/.test(l)), 'the test is announced on the teletype');
    check(lines.some((l) => /HOLD TO HANDOVER\.$/.test(l)), 'an order past handover holds to handover');
    check(lines[lines.length - 1] === '01:00 HANDED OVER TO THE MORNING SHIFT.', `last line: ${lines[lines.length - 1]}`);
    check(s.shift.status === 'done' && (await p.textContent('#end-title')) === 'SHIFT HANDED OVER', `handover: ${await p.textContent('#end-title')}`);
    const stats = await p.$$eval('#end-stats dt, #end-stats dd', (els) => els.map((e) => e.textContent));
    check(stats[stats.indexOf('Score') + 1] === String(Math.round(s.shift.rating)), `the score is the rating at handover (${stats[stats.indexOf('Score') + 1]})`);
    check(!stats.includes('Rating'), 'no separate rating row on the night');
    if (shots) await p.screenshot({ path: `${shots}/handover.png` });
    await ctx.close();
  }
  // A night that starts in the pit (seed 2 on Hard: the evening shift cut to 260 MWe at 23:09);
  // on Easy the same seed starts at half power.
  {
    const { p, ctx } = await open({ width: 1200, height: 860 }, 'seed=2', { shift: 'night', level: 'hard' });
    await p.click('#start-go');
    const first = await p.textContent('#teletype li');
    check(/^00:00 SHIFT 2 BEGINS\. UNIT AT 260 MWe SINCE 23:09, [\d.]+ RODS IN\.$/.test(first), `pit start line: ${first}`);
    const s = await dbg(p);
    check(s.shift.order.kind === 'low' && s.shift.order.target === 260, 'the first order holds the pit');
    await ctx.close();
    const easy = await open({ width: 1200, height: 860 }, 'seed=2', { shift: 'night', level: 'easy' });
    await easy.p.click('#start-go');
    const line = await easy.p.textContent('#teletype li');
    check(line.includes('UNIT AT HALF POWER SINCE'), `on Easy the night starts at half power: ${line}`);
    await easy.ctx.close();
  }
  // A night that ends early scores 0: AZ-5 from a healthy reactor.
  {
    const { p, ctx } = await open({ width: 1200, height: 860 }, 'seed=11', { shift: 'night', level: 'easy' });
    await p.click('#start-go');
    await until(p, (x) => x.ticks > 30, 'night ticks');
    await p.click('#cover');
    await p.waitForTimeout(500);
    await p.click('#az5');
    const s = await until(p, (x) => x.over, 'the scram ends the night', 20000);
    await p.waitForSelector('#end[open]');
    const stats = await p.$$eval('#end-stats dt, #end-stats dd', (els) => els.map((e) => e.textContent));
    check(s.verdict === 'sabotage' && stats[stats.indexOf('Score') + 1] === '0', `a sabotage AZ-5 scores 0 on the night (${s.verdict}, ${stats[stats.indexOf('Score') + 1]})`);
    await ctx.close();
  }

  // 3. Phones: what you watch and what you press stay on screen without
  // scrolling. Heights are what a browser tab leaves after its bars: a small
  // phone (iPhone SE, 375 × 548) and a common one (390 × 664).
  const PINNED = ['#clock', '#order', '#rating', '#mwe', '#power-meter', '#trend', '#s-last', '#rods-out', '#rods', '#rods-in',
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
    check(off.length === 0, `${w}×${h}: clock, order, rating, output and controls all on screen${off.length ? ` (off: ${off.join(' ')})` : ''}`);
    const small = await p.evaluate(() => ['#rods-out', '#rods-in', '#p-down', '#p-up', '#az5']
      .filter((q) => document.querySelector(q).getBoundingClientRect().height < 44));
    check(small.length === 0, `${w}×${h}: tap targets at least 44 px tall${small.length ? ` (short: ${small.join(' ')})` : ''}`);
    const scrolls = await p.evaluate(() => { const m = document.getElementById('panel'); return m.scrollHeight > m.clientHeight; });
    check(scrolls, `${w}×${h}: the instruments scroll between the pinned order and the dock`);
    check((await p.textContent('#s-last')).includes('DISPATCH'), `${w}×${h}: the ticker shows the latest teletype line`);
    // The cutaway scrolls with the instruments, below the lamps and above the teletype, full width.
    const [cw, lamps, tt, panel] = [await rect(p, '#cutaway'), await rect(p, '.lamps'), await rect(p, '.teletype'), await rect(p, '#panel')];
    check(cw.top >= lamps.bottom && cw.bottom <= tt.top && cw.width >= panel.width - 30 && cw.height > 100,
      `${w}×${h}: the cutaway is below the lamps, above the teletype (${Math.round(cw.width)}×${Math.round(cw.height)})`);

    // How to play is pages that never scroll, and opens on the first.
    await p.click('#btn-rules');
    const pagesSeen = [];
    for (;;) {
      pagesSeen.push(await p.evaluate(() => { const d = document.getElementById('rules'); return d.scrollHeight <= d.clientHeight; }));
      if (await p.isDisabled('#page-next')) break;
      await p.click('#page-next');
    }
    check(pagesSeen.length > 1 && pagesSeen.every(Boolean), `${w}×${h}: How to play fits on each of its ${pagesSeen.length} pages without scrolling`);
    await p.click('#rules menu button');
    await p.click('#btn-rules');
    check((await p.textContent('#page-num')).startsWith('1 /') && await p.isDisabled('#page-prev'), `${w}×${h}: How to play opens on the first page`);
    await p.click('#rules menu button');
    await until(p, (x) => x.running, 'closing How to play resumes');

    // A tap is a quarter rod; holding repeats, speeding up to whole rods.
    let s = await dbg(p);
    const before = Math.round(s.want.rodsTarget);
    await p.click('#rods-in');
    s = await until(p, (x) => x.want.rodsTarget === before + 0.25, 'one click, a quarter rod');
    check(s.want.rodsTarget === before + 0.25, `${w}×${h}: a click on + in is a quarter rod`);
    const box = await p.locator('#rods-in').boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.waitForTimeout(2000);
    await p.mouse.up();
    s = await dbg(p);
    const held = s.want.rodsTarget - (before + 0.25);
    check(held >= 4 && held <= 10, `${w}×${h}: holding + in for 2 s repeats and speeds up (${held} rods)`);
    await p.waitForTimeout(400);
    check((await dbg(p)).want.rodsTarget === s.want.rodsTarget, `${w}×${h}: and stops on release`);
    // The label text no longer presses a button.
    await p.click('#dock .ctl .label >> nth=0');
    check((await dbg(p)).want.rodsTarget === s.want.rodsTarget, `${w}×${h}: tapping the "Control rods" label moves nothing`);
    if (shots) await p.screenshot({ path: `${shots}/phone-${w}x${h}.png` });
    await ctx.close();
  }

  // 4. Phones held sideways: one screen, nothing scrolls, everything you watch
  // and press is on it, and so is each dialog. Heights are a guess at what a
  // browser leaves sideways: a small phone (667 × 320) and a common one (844 × 340).
  const SIDEWAYS = [...PINNED, '#l-period', '#l-pump', '#l-low', '#l-high', '#g-temp', '#g-steam', '#g-flow'];
  const CONTROLS = ['#rods-out', '#rods', '#rods-in', '#p-down', '#pressure', '#p-up'];
  for (const [w, h] of [[667, 320], [844, 340]]) {
    const { p, ctx } = await open({ width: w, height: h }, 'seed=3');
    const fits = (id) => p.evaluate((id) => { const d = document.getElementById(id); return d.scrollHeight <= d.clientHeight; }, id);
    check(await fits('start'), `${w}×${h}: the start dialog fits without scrolling`);
    await p.click('#start-settings');
    check(await fits('settings'), `${w}×${h}: the settings dialog fits without scrolling`);
    await p.click('#settings menu button[value=cancel]');
    await p.click('#start-rules');
    const pagesSeen = [];
    for (;;) {
      pagesSeen.push(await fits('rules'));
      if (await p.isDisabled('#page-next')) break;
      await p.click('#page-next');
    }
    check(pagesSeen.length > 1 && pagesSeen.every(Boolean), `${w}×${h}: How to play fits on each of its ${pagesSeen.length} pages without scrolling`);
    await p.click('#rules menu button');
    await p.click('#start-go');
    await until(p, (x) => x.ticks > 10, 'sideways ticks');
    const over = await p.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]);
    check(over[0] <= 0 && over[1] <= 0, `${w}×${h}: the page doesn't scroll (overflow ${over.join(' × ')})`);
    const off = await p.evaluate((sel) => sel.filter((q) => {
      const r = document.querySelector(q).getBoundingClientRect();
      return !(r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth);
    }), SIDEWAYS);
    check(off.length === 0, `${w}×${h}: order, output, gauges, lamps and controls all on screen${off.length ? ` (off: ${off.join(' ')})` : ''}`);
    const small = await p.evaluate(() => ['#rods-out', '#rods-in', '#p-down', '#p-up', '#az5']
      .filter((q) => document.querySelector(q).getBoundingClientRect().height < 44));
    check(small.length === 0, `${w}×${h}: tap targets at least 44 px tall${small.length ? ` (short: ${small.join(' ')})` : ''}`);
    const slider = await p.evaluate(() => document.getElementById('rods').getBoundingClientRect().width);
    check(slider >= 100, `${w}×${h}: the rods slider is at least 100 px wide (${Math.round(slider)})`);
    check(!(await p.isVisible('#cutaway')), `${w}×${h}: no cutaway sideways`);
    check((await p.textContent('#s-last')).includes('DISPATCH'), `${w}×${h}: the ticker shows the latest teletype line`);
    // The opened AZ-5 cover lies flat in empty space, never over a control.
    await p.click('#cover');
    await p.waitForTimeout(500); // AZ-5 arms ARM_DELAY (400 ms) after the cover opens
    check(!(await p.isDisabled('#az5')), `${w}×${h}: opening the cover arms AZ-5`);
    const under = await p.evaluate((sel) => {
      const c = document.getElementById('cover').getBoundingClientRect();
      return sel.filter((q) => {
        const r = document.querySelector(q).getBoundingClientRect();
        return r.left < c.right && c.left < r.right && r.top < c.bottom && c.top < r.bottom;
      });
    }, CONTROLS);
    const coverOn = await p.evaluate(() => { const r = document.getElementById('cover').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    check(under.length === 0 && coverOn, `${w}×${h}: the open cover covers no control and stays on screen${under.length ? ` (over: ${under.join(' ')})` : ''}`);
    await p.click('#cover');
    if (shots) await p.screenshot({ path: `${shots}/sideways-${w}x${h}.png` });
    await ctx.close();
  }

  await browser.close();
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  console.log(failures.length ? `\n${failures.length} FAILED` : '\nall ok');
  process.exit(failures.length ? 1 : 0);
})();
