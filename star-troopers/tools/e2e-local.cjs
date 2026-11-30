// Plays Star Troopers in a browser through taps and drags only, against the
// CPU, and checks the interface along the way.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node star-troopers/tools/e2e-local.cjs [screenshot-dir]
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/star-troopers/';
const shots = process.argv[2];
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (viewport, query = '') => {
    const ctx = await browser.newContext({ viewport, hasTouch: false });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(`${BASE}?debug${query}`);
    return { p, ctx };
  };
  const dbg = (p) => p.evaluate(() => starTroopersDebug());
  const at = (p, cell) => p.evaluate((c) => starTroopersCell(c), cell);
  const onScreen = (vp, [x, y]) => x > 20 && x < vp.width - 20 && y > 60 && y < vp.height - 140;

  // 1. Settings are remembered between visits (R3).
  {
    const { p, ctx } = await open({ width: 390, height: 780 });
    await p.click('#start-settings');
    await p.click('label:has(input[name="you"][value="vell"])');
    await p.click('label:has(input[name="forces"][value="standard"])');
    await p.click('#settings button[value="apply"]');
    await p.waitForTimeout(200);
    const s = await dbg(p);
    check(s.phase === 'plot' && s.units.length === 8, `Vell, Standard forces: 8 units to plot (got ${s.units.length})`);
    await p.reload();
    await p.click('#start-settings');
    const you = await p.$eval('input[name="you"]:checked', (e) => e.value);
    const forces = await p.$eval('input[name="forces"]:checked', (e) => e.value);
    check(you === 'vell' && forces === 'standard', `settings survive a reload (${you}, ${forces})`);
    await p.click('#settings button[value="reset"]');
    await p.waitForTimeout(100);
    await p.click('#settings button[value="apply"]');
    await ctx.close();
  }

  // 2. The map scrolls by dragging empty ground, and zooms out to the whole board (R4).
  {
    const vp = { width: 390, height: 780 };
    const { p, ctx } = await open(vp, '&seed=11');
    await p.click('#start-new');
    await p.waitForTimeout(200);
    // the game opens with the board's whole width in view; zoom in so there's somewhere to scroll
    await p.mouse.move(195, 400);
    for (let i = 0; i < 5; i++) await p.mouse.wheel(0, -400);
    await p.waitForTimeout(100);
    const before = await at(p, 0);
    // drag from the middle of the screen (empty ground or not, a press there that moves pans, unless it's on our trooper)
    const from = [195, 300];
    await p.mouse.move(from[0], from[1]);
    await p.mouse.down();
    await p.mouse.move(from[0] + 30, from[1] + 120, { steps: 6 });
    await p.mouse.up();
    const after = await at(p, 0);
    check(Math.abs(after[1] - before[1]) > 50, `dragging empty ground scrolls the map (${before[1].toFixed(0)} → ${after[1].toFixed(0)})`);
    for (let i = 0; i < 20; i++) await p.mouse.wheel(0, 400);
    await p.waitForTimeout(100);
    const s = await dbg(p);
    const corners = await Promise.all([0, 12, 18 * 13, 18 * 13 + 12].map((c) => at(p, c)));
    check(corners.every(([x, y]) => x > 0 && x < vp.width && y > 0 && y < vp.height), `zoomed out (hex ${s.size.toFixed(1)} px), the whole board is on screen`);
    if (shots) await p.screenshot({ path: `${shots}/zoomed-out.png` });
    for (let i = 0; i < 20; i++) await p.mouse.wheel(0, -400);
    await ctx.close();
  }

  // 2b. A press on the board that does nothing (off the board, or an enemy this trooper can't
  // see) still dismisses the popover. Zoomed out, so both are on screen.
  {
    const vp = { width: 390, height: 780 };
    const { p, ctx } = await open(vp, '&seed=21');
    await p.click('#start-new');
    await p.waitForTimeout(200);
    for (let i = 0; i < 20; i++) await p.mouse.wheel(0, 400);
    await p.waitForTimeout(100);
    const popHidden = () => p.$eval('#popover', (e) => e.hidden);
    const s0 = await dbg(p);
    const u = s0.units[0];
    const openPopover = async () => {
      await p.click(`.unit-chip[data-lead="${u.lead}"]`);
      const pos = await at(p, u.cell);
      await p.mouse.click(pos[0], pos[1]);
      await p.waitForTimeout(30);
      return !(await popHidden());
    };
    // the popover sits near the trooper; only press somewhere it isn't
    const clearOfPopover = async ([x, y]) => {
      const r = await p.$eval('#popover', (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; });
      return !(x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]);
    };
    check(await openPopover(), 'zoomed out: the trooper\'s popover opens');
    const off = [195, 90]; // above the board (below the HUD)
    check(await clearOfPopover(off), 'off-board spot is clear of the popover');
    await p.mouse.click(off[0], off[1]);
    await p.waitForTimeout(30);
    check(await popHidden(), 'pressing off the board closes the popover');
    check((await dbg(p)).selected === -1, 'pressing off the board lets go of the selection');
    const unseen = (await dbg(p)).enemies.find((e) => !e.visible);
    check(!!unseen, 'there is an enemy this trooper cannot see');
    if (unseen) {
      check(await openPopover(), 'popover opens again');
      const fpos = await at(p, unseen.cell);
      check(onScreen(vp, fpos) && await clearOfPopover(fpos), 'the unseen enemy is on screen and clear of the popover');
      await p.mouse.click(fpos[0], fpos[1]);
      await p.waitForTimeout(30);
      check(await popHidden(), 'tapping an enemy it cannot see closes the popover');
    }
    // Empty ground out of reach does nothing: the trooper stays selected.
    {
      await p.click(`.unit-chip[data-lead="${u.lead}"]`);
      const s = await dbg(p);
      const taken = new Set([...s.units.map((x) => x.cell), ...s.enemies.map((x) => x.cell)]);
      const reach = new Set(s.reach);
      let far = -1;
      for (let c = 0; c < 13 * 19 && far < 0; c++) {
        if (reach.has(c) || taken.has(c)) continue;
        if (onScreen(vp, await at(p, c))) far = c;
      }
      check(far >= 0, 'found empty ground out of reach on screen');
      if (far >= 0) {
        const pos = await at(p, far);
        await p.mouse.click(pos[0], pos[1]);
        await p.mouse.click(pos[0], pos[1]);
        await p.waitForTimeout(30);
        check((await dbg(p)).selected === u.lead, 'tapping empty ground out of reach keeps the trooper selected');
      }
    }
    await ctx.close();
  }

  // 3. A whole game, through taps and drags only (R1, R5, R6, R8, R9, R11, R13, R15).
  {
    const vp = { width: 390, height: 780 };
    const { p, ctx } = await open(vp, '&seed=21');
    await p.click('#start-new');
    await p.waitForTimeout(200);
    // A first tap on a trooper (on the board) selects it (R5).
    {
      const s0 = await dbg(p);
      let tapped = false;
      for (const u of s0.units) {
        const pos = await at(p, u.cell);
        if (!onScreen(vp, pos)) continue;
        await p.mouse.click(pos[0], pos[1]);
        await p.waitForTimeout(30);
        const s1 = await dbg(p);
        check(s1.selected === u.lead && s1.reach.length > 0 && s1.pop === null, `tapping a trooper selects it and shows its move range (${s1.reach.length} cells)`);
        // and a popover never outlives a change of selection
        await p.mouse.click(pos[0], pos[1]);
        await p.waitForTimeout(30);
        check((await dbg(p)).pop === 'unit' && !(await p.$eval('#popover', (e) => e.hidden)), 'a second tap opens its popover');
        // a press outside the popover closes it: on the HUD and on the bar
        const popHidden = () => p.$eval('#popover', (e) => e.hidden);
        const reopen = async () => {
          if (await popHidden()) { await p.mouse.click(pos[0], pos[1]); await p.waitForTimeout(30); }
          check(!(await popHidden()), '(popover is open before the next press)');
        };
        await p.click('#hud-turn');
        check(await popHidden(), 'pressing the HUD closes the popover');
        await reopen();
        await p.click('#sel');
        check(await popHidden(), 'pressing the bar closes the popover');
        await reopen();
        await p.mouse.click(pos[0], pos[1]);
        await p.waitForTimeout(30);
        check(await popHidden(), 'tapping the selected trooper again still closes its popover');
        await reopen();
        const other = s0.units.find((x) => x.lead !== u.lead);
        await p.click(`.unit-chip[data-lead="${other.lead}"]`);
        await p.waitForTimeout(30);
        check(await p.$eval('#popover', (e) => e.hidden), 'changing the selection closes the popover');
        tapped = true;
        break;
      }
      check(tapped, 'found a trooper on screen to tap');
    }
    let stages = 0, moved = 0, fired = 0, popovers = 0, dodged = 0, selectedOk = 0;
    while (stages < 40) {
      let s = await dbg(p);
      if (s.phase === 'over') break;
      if (s.phase !== 'plot') { await p.waitForTimeout(150); continue; }
      for (const u of s.units) {
        // select by its chip (which also scrolls it into view), then by tapping it
        await p.click(`.unit-chip[data-lead="${u.lead}"]`);
        await p.waitForTimeout(30);
        s = await dbg(p);
        if (s.selected === u.lead && s.reach.length > 0) selectedOk++;
        const here = await at(p, u.cell);
        // even units: drag to the reachable cell nearest the centre row; odd units: dodge from the popover
        if (u.lead % 2 === 0) {
          let best = null, bestScore = Infinity;
          for (const c of s.reach) {
            if (c === u.cell) continue;
            const pos = await at(p, c);
            if (!onScreen(vp, pos)) continue;
            const score = Math.abs(Math.floor(c / 13) - 9) * 10 + Math.abs((c % 13) - 6);
            if (score < bestScore) { bestScore = score; best = pos; }
          }
          if (best) {
            await p.mouse.move(here[0], here[1]);
            await p.mouse.down();
            await p.mouse.move(best[0], best[1], { steps: 8 });
            await p.mouse.up();
            await p.waitForTimeout(30);
            if ((await dbg(p)).units.find((x) => x.lead === u.lead).done) moved++;
          }
        } else {
          await p.mouse.click(here[0], here[1]); // second tap: its popover
          await p.waitForTimeout(30);
          if ((await dbg(p)).pop === 'unit') {
            popovers++;
            const more = '#popover button[data-adj="dodge"][data-d="1"]';
            if (await p.$(more)) {
              await p.click(more); await p.click(more); // the popover redraws after each
              await p.waitForTimeout(30);
              if ((await dbg(p)).units.find((x) => x.lead === u.lead).done) dodged++;
            }
            await p.mouse.click(here[0], here[1]); // a third tap closes it
            await p.waitForTimeout(30);
          }
        }
        // shoot at the first enemy it can see
        s = await dbg(p);
        if (s.selected !== u.lead) { await p.click(`.unit-chip[data-lead="${u.lead}"]`); s = await dbg(p); }
        const foe = s.enemies.find((e) => e.visible);
        if (foe) {
          const pos = await at(p, foe.cell);
          if (onScreen(vp, pos)) {
            await p.mouse.click(pos[0], pos[1]);
            await p.waitForTimeout(30);
            if ((await dbg(p)).pop === 'fire') {
              fired++;
              if (shots && fired === 1) await p.screenshot({ path: `${shots}/fire-popover.png` });
              await p.click('#popover button[data-act="done"]');
            }
          }
        }
      }
      if (shots && stages === 2) await p.screenshot({ path: `${shots}/plotted.png` });
      await p.click('#btn-commit');
      await p.waitForTimeout(50);
      if (await p.$('#confirm[open]')) await p.click('#confirm button[value="idle"]');
      stages++;
      // watch the first stage play out; skip the rest with a tap
      if (stages === 1) {
        await p.waitForTimeout(400);
        if (shots) await p.screenshot({ path: `${shots}/playback.png` });
        for (let i = 0; i < 100 && (await dbg(p)).phase === 'playback'; i++) await p.waitForTimeout(100);
        // Replay from the log plays the stage again and comes back to plotting
        await p.click('#btn-log');
        await p.click('#log-replay');
        await p.waitForTimeout(100);
        const replaying = (await dbg(p)).phase === 'playback';
        await p.mouse.click(195, 300); // skip
        await p.waitForTimeout(100);
        const back = await dbg(p);
        check(replaying && back.phase === 'plot' && back.turn === 1 && back.stage === 2, `Replay plays the stage again and returns to plotting (${back.phase}, turn ${back.turn}.${back.stage})`);
      } else {
        await p.waitForTimeout(100);
        if ((await dbg(p)).phase === 'playback') await p.mouse.click(195, 300);
      }
    }
    const s = await dbg(p);
    check(selectedOk > 0, `tapping a chip selects its unit and shows its move range (${selectedOk})`);
    check(moved > 0, `dragging a trooper plots a move (${moved})`);
    check(popovers > 0 && dodged > 0, `tapping the selected trooper opens its popover; its Dodge stepper plots orders (${popovers}, ${dodged})`);
    check(fired > 0, `tapping a visible enemy opens the fire popover (${fired})`);
    check(s.phase === 'over' && s.winner >= 0, `the game reaches a result (phase ${s.phase}, winner ${s.winner}, ${stages} stages)`);
    const over = await p.$('#over[open]');
    const statsText = over ? await p.$eval('#over-stats', (e) => e.textContent) : '';
    check(!!over && /Seconds per plot/.test(statsText) && /Taps per plot/.test(statsText), 'the end screen shows plotting stats');
    const subText = over ? await p.$eval('#over-sub', (e) => e.textContent) : '';
    check(/wiped out|took all|Time's up/.test(subText), `the end screen says how the game ended (${subText})`);
    if (shots) await p.screenshot({ path: `${shots}/over.png` });
    // the log has the last stage, with rolls
    await p.click('#over-log');
    const log = await p.$eval('#log-body', (e) => e.textContent);
    check(/CPU's orders/.test(log), 'the log shows the last stage and the CPU\'s orders');
    await ctx.close();
  }

  // 4. Touch: the opening view fits the board's width; wobbly taps are taps;
  // tapping your own trooper while aiming a bomb selects it; How to play
  // opens at the top. (Touch goes through the DevTools protocol, so the game
  // sees real touch pointers.)
  {
    const vp = { width: 375, height: 667 };
    const ctx = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${BASE}?debug&seed=5`);
    await p.click('#start-rules');
    await p.waitForTimeout(150);
    check(await p.$eval('#rules', (d) => d.scrollTop === 0), 'How to play opens at the top');
    const pagesShown = () => p.$$eval('#rules .page', (els) => els.map((e) => !e.hidden));
    check(JSON.stringify(await pagesShown()) === '[true,false,false,false]' && await p.$eval('#page-prev', (b) => b.disabled), 'How to play opens on page 1 of 4');
    await p.click('#page-next');
    check(JSON.stringify(await pagesShown()) === '[false,true,false,false]' && (await p.textContent('#page-num')) === '2 / 4', 'the arrow turns to page 2');
    await p.click('#page-next'); await p.click('#page-next');
    check((await p.textContent('#page-num')) === '4 / 4' && await p.$eval('#page-next', (b) => b.disabled), 'the last page disables the forward arrow');
    await p.keyboard.press('Escape');
    await p.click('#start-new');
    await p.waitForTimeout(200);
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
    const tapAt = async ([x, y], wobble = 0) => {
      await touch('touchStart', [[x, y]]);
      if (wobble) await touch('touchMove', [[x + wobble * 0.6, y + wobble * 0.8]]);
      await touch('touchEnd', []);
      await p.waitForTimeout(80);
    };
    let s = await dbg(p);
    const all = [...s.units.map((u) => u.cell), ...s.enemies.map((e) => e.cell)];
    const pos = await Promise.all(all.map((c) => at(p, c)));
    check(pos.every(([x]) => x > 0 && x < vp.width), `the opening view shows both squads across the whole width (hex ${s.size.toFixed(1)} px)`);
    const [a, b] = s.units;
    const pa = await at(p, a.cell), pb = await at(p, b.cell);
    await tapAt(pa, 12);
    s = await dbg(p);
    check(s.selected === a.lead && !s.units[0].done, 'a tap that wanders 12 px selects the trooper and gives it no orders');
    await tapAt(pa, 12);
    check((await dbg(p)).pop === 'unit', 'a second wobbly tap opens its popover');
    await p.click('#popover button[data-act="bomb"]');
    check((await dbg(p)).aiming && !!(await p.$('#aim-cancel')), 'Bomb… starts aiming, with a Cancel button');
    await tapAt(pb);
    s = await dbg(p);
    check(s.selected === b.lead && !s.aiming && !s.units[0].done, 'tapping another of yours while aiming selects it instead of bombing it');
    await tapAt(pb);
    await p.click('#popover button[data-act="bomb"]');
    await p.click('#aim-cancel');
    s = await dbg(p);
    check(!s.aiming && s.pop === 'unit' && !s.units[1].done, 'Cancel stops aiming and goes back to the popover');
    await ctx.close();
  }

  // 5. Landscape works too.
  {
    const vp = { width: 900, height: 500 };
    const { p, ctx } = await open(vp, '&seed=3');
    await p.click('#start-new');
    await p.waitForTimeout(200);
    const s = await dbg(p);
    check(s.phase === 'plot' && s.units.length > 0, 'a game starts in landscape');
    if (shots) await p.screenshot({ path: `${shots}/landscape.png` });
    await ctx.close();
  }

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  await browser.close();
  if (failures.length) { console.log(`\n${failures.length} failed`); process.exit(1); }
  console.log('\nall passed');
})();
