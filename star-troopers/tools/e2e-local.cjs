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

/**
 * Drag a popover slider to `value` with real mouse events. Returns whether
 * the slider was still the same element at the end of the drag (rebuilding
 * the popover mid-drag would replace it and drop the thumb).
 */
async function dragSlider(p, key, value) {
  const sel = `#popover input[data-slide="${key}"]`;
  const r = await p.$eval(sel, (e) => {
    window.__slider = e;
    const b = e.getBoundingClientRect();
    return { x: b.left, y: b.top + b.height / 2, w: b.width, min: Number(e.min), max: Number(e.max), v: Number(e.value) };
  });
  const thumb = 24;
  const xAt = (v) => r.x + thumb / 2 + (r.max === r.min ? 0 : (v - r.min) / (r.max - r.min)) * (r.w - thumb);
  await p.mouse.move(xAt(r.v), r.y);
  await p.mouse.down();
  await p.mouse.move(xAt(value), r.y, { steps: 8 });
  const same = await p.$eval(sel, (e) => e === window.__slider);
  await p.mouse.up();
  await p.waitForTimeout(40);
  return same;
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  // Games start plotting at once (drop=off) except in the test of the opening drop, which asks for it.
  const open = async (viewport, query = '', ctxOpts = {}) => {
    if (!query.includes('drop=')) query += '&drop=off';
    const ctx = await browser.newContext({ viewport, hasTouch: false, ...ctxOpts });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(`${BASE}?debug${query}`);
    return { p, ctx };
  };
  const dbg = (p) => p.evaluate(() => starTroopersDebug());
  /**
   * Commit as the player would: Next to each trooper still without orders,
   * Hold from its popover, then Commit.
   */
  const commitAll = async (p, touch = false) => {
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

  // 1b. Settings show only what matters: no turn clock for a CPU game, no CPU
  // level online, where the dialog's button makes the room.
  {
    const { p, ctx } = await open({ width: 390, height: 780 });
    const shown = (name) => p.$eval(`#lbl-${name}`, (e) => !e.closest('.row').hidden);
    const button = () => p.$eval('#settings button[value="apply"]', (e) => e.textContent);
    await p.click('#start-settings');
    check(await shown('cpu') && !(await shown('clock')) && (await button()) === 'New game', 'CPU game settings: CPU shown, no turn clock, New game');
    await p.click('#settings button[value="cancel"]');
    await p.waitForTimeout(100);
    check(await p.$('#start[open]') !== null, 'Cancel goes back to the start menu');
    await p.click('#start-online');
    check(!(await shown('cpu')) && await shown('clock') && (await button()) === 'Play online', 'online settings: turn clock shown, no CPU, Play online');
    await p.click('label:has(input[name="clock"][value="60"])');
    await p.click('#settings button[value="apply"]');
    await p.waitForTimeout(300);
    check(await p.$('#lobby[open]') !== null, 'Play online in settings opens the lobby');
    await ctx.close();
  }

  // 2. The map scrolls by dragging empty ground, and zooms out to the whole board (R4).
  {
    const vp = { width: 390, height: 780 };
    const { p, ctx } = await open(vp, '&seed=11');
    await p.click('#start-new');
    await p.waitForTimeout(200);
    // the game opens zoomed in, at the bottom of the map: there's somewhere to scroll
    const before = await at(p, 0);
    // drag from the middle of the screen (a press that moves pans, whatever it starts on)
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
    const corners = await Promise.all([0, s.W - 1, (s.H - 1) * s.W, s.H * s.W - 1].map((c) => at(p, c)));
    check(corners.every(([x, y]) => x > 0 && x < vp.width && y > 0 && y < vp.height), `zoomed out (hex ${s.size.toFixed(1)} px), the whole board is on screen`);
    if (shots) await p.screenshot({ path: `${shots}/zoomed-out.png` });
    for (let i = 0; i < 20; i++) await p.mouse.wheel(0, -400);
    await ctx.close();
  }

  // 2a. The opening drop: a new game opens on the whole board while both sides drop in, then zooms in to
  // the squad and plotting starts; a tap skips it, and with reduced motion there's none.
  {
    const vp = { width: 390, height: 780 };
    const wholeBoard = async (p) => {
      const s = await dbg(p);
      const corners = await Promise.all([0, s.W - 1, (s.H - 1) * s.W, s.H * s.W - 1].map((c) => at(p, c)));
      return corners.every(([x, y]) => x > 0 && x < vp.width && y > 0 && y < vp.height);
    };
    let { p, ctx } = await open(vp, '&seed=11&drop=on');
    await p.click('#start-new');
    await p.waitForTimeout(300);
    check((await dbg(p)).phase === 'drop' && await wholeBoard(p), 'a new game opens on the whole board, dropping in');
    check(await p.$eval('#sel', (e) => e.textContent) === '', 'no text in the bar during the drop');
    await p.waitForTimeout(3200);
    const s = await dbg(p);
    check(s.phase === 'plot' && !(await wholeBoard(p)), `then zooms in and plotting starts (${s.phase}, hex ${s.size.toFixed(1)} px)`);
    await ctx.close();
    ({ p, ctx } = await open(vp, '&seed=11&drop=on'));
    await p.click('#start-new');
    await p.waitForTimeout(500);
    await p.mouse.click(195, 400);
    await p.waitForTimeout(100);
    const sk = await dbg(p);
    check(sk.phase === 'plot' && sk.selected < 0 && !(await wholeBoard(p)), `a tap skips the drop, selecting nothing (${sk.phase})`);
    await ctx.close();
    ({ p, ctx } = await open(vp, '&seed=11&drop=on', { reducedMotion: 'reduce' }));
    await p.click('#start-new');
    await p.waitForTimeout(200);
    check((await dbg(p)).phase === 'plot', 'with reduced motion there is no drop');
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
      await p.click(`.unit-chip[data-id="${u.id}"]`);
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
      await p.click(`.unit-chip[data-id="${u.id}"]`);
      const s = await dbg(p);
      const taken = new Set([...s.units.map((x) => x.cell), ...s.enemies.map((x) => x.cell)]);
      const reach = new Set(s.reach);
      let far = -1;
      for (let c = 0; c < s.W * s.H && far < 0; c++) {
        if (reach.has(c) || taken.has(c)) continue;
        if (onScreen(vp, await at(p, c))) far = c;
      }
      check(far >= 0, 'found empty ground out of reach on screen');
      if (far >= 0) {
        const pos = await at(p, far);
        await p.mouse.click(pos[0], pos[1]);
        await p.mouse.click(pos[0], pos[1]);
        await p.waitForTimeout(30);
        check((await dbg(p)).selected === u.id, 'tapping empty ground out of reach keeps the trooper selected');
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
    // Zoomed all the way out, so enemies are on screen to be tapped.
    await p.mouse.move(195, 400);
    for (let i = 0; i < 20; i++) await p.mouse.wheel(0, 400);
    await p.waitForTimeout(100);
    const { W, H } = await dbg(p);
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
        check(s1.selected === u.id && s1.reach.length > 0 && s1.pop === null, `tapping a trooper selects it and shows its move range (${s1.reach.length} cells)`);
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
        // tapping reachable ground outside the popover only closes it: no move is ordered
        {
          const s = await dbg(p);
          const taken = new Set([...s.units.map((x) => x.cell), ...s.enemies.map((x) => x.cell)]);
          const box = await p.$eval('#popover', (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; });
          let dest = -1, dpos = null;
          for (const c of s.reach) {
            if (taken.has(c)) continue;
            const q = await at(p, c);
            if (onScreen(vp, q) && (q[0] < box[0] - 30 || q[0] > box[2] + 30 || q[1] < box[1] - 30 || q[1] > box[3] + 30)) { dest = c; dpos = q; break; }
          }
          check(dest >= 0, 'found reachable ground on screen, clear of the popover');
          if (dest >= 0) {
            await p.mouse.click(dpos[0], dpos[1]);
            await p.waitForTimeout(30);
            const s2 = await dbg(p);
            check(await popHidden() && !s2.units.find((x) => x.id === u.id).done, 'tapping reachable ground with the popover open only closes it: no move is ordered');
            await p.mouse.click(dpos[0], dpos[1]);
            await p.waitForTimeout(30);
            check((await dbg(p)).units.find((x) => x.id === u.id).done, 'and the next tap there does order the move');
            await p.mouse.click(pos[0], pos[1]); // reopen for the steps below
            await p.waitForTimeout(30);
            await reopen();
          }
        }
        const other = s0.units.find((x) => x.id !== u.id);
        await p.click(`.unit-chip[data-id="${other.id}"]`);
        await p.waitForTimeout(30);
        check(await p.$eval('#popover', (e) => e.hidden), 'changing the selection closes the popover');
        tapped = true;
        break;
      }
      check(tapped, 'found a trooper on screen to tap');
    }
    let stages = 0, moved = 0, fired = 0, popovers = 0, dodged = 0, selectedOk = 0, cancelled = false, cancelledPop = false;
    while (stages < 40) {
      let s = await dbg(p);
      if (s.phase === 'over') break;
      if (s.phase !== 'plot') { await p.waitForTimeout(150); continue; }
      for (const u of s.units) {
        // select by its chip (which also scrolls it into view), then by tapping it
        await p.click(`.unit-chip[data-id="${u.id}"]`);
        await p.waitForTimeout(30);
        s = await dbg(p);
        if (s.selected === u.id && s.reach.length > 0) selectedOk++;
        const here = await at(p, u.cell);
        // even units: tap the reachable cell nearest the centre row; odd units: dodge from the popover
        if (u.id % 2 === 0) {
          let best = null, bestScore = Infinity;
          for (const c of s.reach) {
            if (c === u.cell) continue;
            const pos = await at(p, c);
            if (!onScreen(vp, pos)) continue;
            const score = Math.abs(Math.floor(c / W) - (H >> 1)) * 10 + Math.abs((c % W) - (W >> 1));
            if (score < bestScore) { bestScore = score; best = pos; }
          }
          if (best) {
            await p.mouse.click(best[0], best[1]);
            await p.waitForTimeout(30);
            if ((await dbg(p)).units.find((x) => x.id === u.id).done) {
              moved++;
              if (moved === 1) {
                // tapping the destination again cancels the move; tapping it once more plots it again
                await p.mouse.click(best[0], best[1]);
                await p.waitForTimeout(30);
                cancelled = !(await dbg(p)).units.find((x) => x.id === u.id).done;
                await p.mouse.click(best[0], best[1]);
                await p.waitForTimeout(30);
                // and so does Cancel orders in its popover
                await p.mouse.click(here[0], here[1]);
                await p.waitForTimeout(30);
                const btn = await p.$('#popover button[data-act="nomove"]');
                if (btn && !(await btn.isDisabled())) {
                  await btn.click();
                  await p.waitForTimeout(30);
                  cancelledPop = !(await dbg(p)).units.find((x) => x.id === u.id).done
                    && !!(await p.$('#popover button[data-act="nomove"][disabled]'));
                }
                await p.mouse.click(here[0], here[1]); // close the popover
                await p.waitForTimeout(30);
                await p.mouse.click(best[0], best[1]);
                await p.waitForTimeout(30);
              }
            }
          }
        } else {
          await p.mouse.click(here[0], here[1]); // second tap: its popover
          await p.waitForTimeout(30);
          if ((await dbg(p)).pop === 'unit') {
            popovers++;
            const jam = '#popover button[data-stance="dodge"]:not([disabled])';
            if (await p.$(jam)) {
              await p.click(jam);
              await p.waitForTimeout(30);
              if ((await dbg(p)).units.find((x) => x.id === u.id).done && await p.$('#popover button[data-stance="dodge"][aria-pressed="true"]')) dodged++;
            }
            await p.mouse.click(here[0], here[1]); // a third tap closes it
            await p.waitForTimeout(30);
          }
        }
        // shoot at the first enemy it can see
        s = await dbg(p);
        if (s.selected !== u.id) { await p.click(`.unit-chip[data-id="${u.id}"]`); s = await dbg(p); }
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
      await commitAll(p);
      await p.waitForTimeout(50);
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
    check(moved > 0, `tapping a shaded cell plots a move (${moved})`);
    check(cancelled, 'tapping the destination again cancels the move');
    check(cancelledPop, 'Cancel orders in the popover cancels the move, then is disabled');
    check(popovers > 0 && dodged > 0, `tapping the selected trooper opens its popover; its Dodge button plots orders (${popovers}, ${dodged})`);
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

  // 4. Touch: the opening view is at a comfortable zoom, on your squad; wobbly taps are taps;
  // tapping your own trooper while aiming a bomb selects it; How to play
  // opens at the top. (Touch goes through the DevTools protocol, so the game
  // sees real touch pointers.)
  {
    const vp = { width: 375, height: 667 };
    const ctx = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${BASE}?debug&seed=5&drop=off`);
    await p.click('#start-rules');
    await p.waitForTimeout(150);
    check(await p.$eval('#rules', (d) => d.scrollTop === 0), 'How to play opens at the top');
    const pagesShown = () => p.$$eval('#rules .page', (els) => els.map((e) => !e.hidden));
    check(JSON.stringify(await pagesShown()) === '[true,false,false,false,false]' && await p.$eval('#page-prev', (b) => b.disabled), 'How to play opens on page 1 of 5');
    await p.click('#page-next');
    check(JSON.stringify(await pagesShown()) === '[false,true,false,false,false]' && (await p.textContent('#page-num')) === '2 / 5', 'the arrow turns to page 2');
    await p.click('#page-next'); await p.click('#page-next'); await p.click('#page-next');
    check((await p.textContent('#page-num')) === '5 / 5' && await p.$eval('#page-next', (b) => b.disabled), 'the last page disables the forward arrow');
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
    const mine = await Promise.all(s.units.map((u) => at(p, u.cell)));
    const mid = mine.reduce((x, [px]) => x + px, 0) / mine.length;
    // zoom moves in whole-pixel steps: the opening one is the step nearest a 24 px radius (half a step is 6.9 px at 1×)
    check(Math.abs(s.size - 24) <= 7 && Math.abs(mid - vp.width / 2) < 40 && mine.every(([, y]) => y > 40 && y < vp.height - 100),
      `the opening view is at the comfortable zoom (hex ${(s.size * Math.sqrt(3)).toFixed(0)} px across), on your squad`);
    const near = s.units.filter((u, i) => mine[i][0] > 30 && mine[i][0] < vp.width - 30);
    check(near.length >= 2, `at least two of your troopers on screen to tap (${near.length})`);
    const [a, b] = near;
    const pa = await at(p, a.cell), pb = await at(p, b.cell);
    await tapAt(pa, 12);
    s = await dbg(p);
    check(s.selected === a.id && !s.units.find((u) => u.id === a.id).done, 'a tap that wanders 12 px selects the trooper and gives it no orders');
    await tapAt(pa, 12);
    check((await dbg(p)).pop === 'unit', 'a second wobbly tap opens its popover');
    await p.click('#popover button[data-act="bomb"]');
    check((await dbg(p)).aiming && !!(await p.$('#aim-cancel')), 'Bomb… starts aiming, with a Cancel button');
    await tapAt(pb);
    s = await dbg(p);
    check(s.selected === b.id && !s.aiming && !s.units.find((u) => u.id === a.id).done, 'tapping another of yours while aiming selects it instead of bombing it');
    await tapAt(pb);
    await p.click('#popover button[data-act="bomb"]');
    await p.click('#aim-cancel');
    s = await dbg(p);
    check(!s.aiming && s.pop === 'unit' && !s.units.find((u) => u.id === b.id).done, 'Cancel stops aiming and goes back to the popover');
    // a drag that starts on a trooper scrolls the map; it doesn't move the trooper
    const pa0 = await at(p, a.cell);
    await touch('touchStart', [pa0]);
    for (let k = 1; k <= 8; k++) await touch('touchMove', [[pa0[0], pa0[1] + 10 * k]]); // down: the view opens at the bottom edge
    await touch('touchEnd', []);
    await p.waitForTimeout(80);
    const pa1 = await at(p, a.cell);
    s = await dbg(p);
    check(pa1[1] - pa0[1] > 50 && !s.units.find((u) => u.id === a.id).done, `a drag starting on a trooper scrolls the map and gives it no orders (moved ${(pa1[1] - pa0[1]).toFixed(0)} px)`);
    await ctx.close();
  }

  // 4b. iPhone SE sizes (2nd/3rd gen and 1st gen): the opening zoom, the
  // popover fits, and a trooper takes off, flies and lands, all by touch.
  for (const vp of [{ width: 375, height: 667 }, { width: 320, height: 568 }]) {
    const tag = `${vp.width}x${vp.height}`;
    const ctx = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${BASE}?debug&seed=8&drop=off`);
    await p.click('#start-new');
    await p.waitForTimeout(250);
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
    const tapAt = async ([x, y]) => { await touch('touchStart', [[x, y]]); await touch('touchEnd', []); await p.waitForTimeout(80); };
    let s = await dbg(p);
    check(Math.abs(s.size - 24) <= 3.5, `${tag}: opens with hexes ${(s.size * Math.sqrt(3)).toFixed(0)} px across`);
    if (shots) await p.screenshot({ path: `${shots}/se-${tag}-open.png` });
    // select by chip (it scrolls into view), then tap it for the popover
    const u = s.units[Math.floor(s.units.length / 2)];
    await p.tap(`.unit-chip[data-id="${u.id}"]`);
    await p.waitForTimeout(60);
    const walkReach = (await dbg(p)).reach.length;
    await tapAt(await at(p, u.cell));
    s = await dbg(p);
    check(s.pop === 'unit', `${tag}: tapping the selected trooper opens its popover`);
    const box = await p.$eval('#popover', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
    check(box[0] >= 0 && box[2] <= vp.width && box[1] >= 0 && box[3] <= vp.height, `${tag}: the popover fits on screen (${box.map((x) => x.toFixed(0)).join(', ')})`);
    if (shots) await p.screenshot({ path: `${shots}/se-${tag}-popover.png` });
    await p.tap('#popover button[data-height="1"]');
    await p.waitForTimeout(60);
    s = await dbg(p);
    const me = s.units.find((x) => x.id === u.id);
    check(me.draftAir === true && s.reach.length > 0, `${tag}: Take off makes it end in the air (flying reach ${s.reach.length} cells, walking ${walkReach})`);
    await tapAt([vp.width / 2, 70]);   // off the board: close the popover, keep the selection? (off-board lets go)
    await p.tap(`.unit-chip[data-id="${u.id}"]`);
    await p.waitForTimeout(60);
    s = await dbg(p);
    // tap the reachable cell farthest up the screen that's on screen
    let best = null;
    for (const c of s.reach) {
      const pos = await at(p, c);
      if (pos[0] < 20 || pos[0] > vp.width - 20 || pos[1] < 60 || pos[1] > vp.height - 150) continue;
      if (!best || pos[1] < best[1]) best = pos;
    }
    check(!!best, `${tag}: a flying destination on screen`);
    if (best) await tapAt(best);
    s = await dbg(p);
    check(s.units.find((x) => x.id === u.id).done, `${tag}: tapping a cell plots the flyer's flight`);
    if (shots) await p.screenshot({ path: `${shots}/se-${tag}-flight.png` });
    await commitAll(p, true);
    await p.waitForTimeout(80);
    // Wait for the stage to start before waiting for it to finish.
    await p.waitForFunction(() => starTroopersDebug().phase !== 'plot', null, { timeout: 3000 }).catch(() => {});
    for (let i = 0; i < 100 && (await dbg(p)).phase !== 'plot'; i++) await p.waitForTimeout(100);
    s = await dbg(p);
    const after = s.units.find((x) => x.id === u.id);
    check(!!after && after.air, `${tag}: after the stage it's in the air`);
    if (after) {
      await p.tap(`.unit-chip[data-id="${after.id}"]`);
      await p.waitForTimeout(60);
      await tapAt(await at(p, after.cell));
      const landBtn = await p.$('#popover button[data-height="0"]');
      check(!!landBtn && (await landBtn.getAttribute('aria-label')) === 'Land' && !(await p.$('#popover button[data-height="1"]')), `${tag}: a flyer's popover offers Land (and only that)`);
      if (landBtn) await landBtn.tap();
      await p.waitForTimeout(60);
      check((await dbg(p)).units.find((x) => x.id === after.id).draftAir === false, `${tag}: Land plots a landing`);
      if (shots) await p.screenshot({ path: `${shots}/se-${tag}-land.png` });
      await commitAll(p, true);
      await p.waitForTimeout(80);
      await p.waitForFunction(() => starTroopersDebug().phase !== 'plot', null, { timeout: 3000 }).catch(() => {});
      for (let i = 0; i < 100 && (await dbg(p)).phase !== 'plot' && (await dbg(p)).phase !== 'over'; i++) await p.waitForTimeout(100);
      const landed = (await dbg(p)).units.find((x) => x.id === after.id);
      check(!landed || !landed.air, `${tag}: and then it's on the ground`);
    }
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

  // 5b. Maps: a game is on a curated pool map, unmirrored, unless the URL says mirrored=1.
  {
    const { POOL } = await import('../src/pool.js');
    const stateOf = async (query) => {
      const { p, ctx } = await open({ width: 390, height: 780 }, query);
      const s = await dbg(p);
      await ctx.close();
      return s;
    };
    let s = await stateOf('');
    check(s.mirror === 0 && POOL.includes(s.seed), `a plain game is on a pool map, unmirrored (seed ${s.seed}, mirror ${s.mirror})`);
    s = await stateOf('&seed=12345');
    check(s.mirror === 0 && s.seed === 12345, `?seed=N is that seed, unmirrored (${s.seed}, mirror ${s.mirror})`);
    s = await stateOf('&mirrored=1&seed=12345');
    check(s.mirror === 1 && s.seed === 12345, `?mirrored=1&seed=N is that seed, mirrored (${s.seed}, mirror ${s.mirror})`);
    s = await stateOf('&mirrored=1');
    check(s.mirror === 1, `?mirrored=1 alone plays a mirrored map (mirror ${s.mirror})`);
  }

  // 6. A swarm shot (RULES.md, Swarms): two Vell fly in beside a third to make a
  // triangle, and next stage the first aims at an enemy all three can see,
  // chooses Swarm shot and taps the other two in.
  {
    const vp = { width: 390, height: 780 };
    const { p, ctx } = await open(vp, '&mirrored=1&seed=3&dice=3');   // a mirrored map, its dice and the CPU's play: the plan below is worked out on them
    await p.click('#start-settings');
    await p.click('label:has(input[name="you"][value="vell"])');
    await p.click('#settings button[value="apply"]');
    await p.waitForTimeout(200);
    for (let i = 0; i < 20; i++) await p.mouse.wheel(0, 400);   // zoomed out: everything on screen
    await p.waitForTimeout(100);
    let s = await dbg(p);
    // Where to fly them, worked out on the same game here (the plot helpers are pure).
    const sim = await import('../src/sim.js');
    const plot = await import('../src/plot.js');
    const { paramsFor, DEFAULT_SETTINGS } = await import('../src/settings.js');
    const g = sim.createGame(paramsFor({ ...DEFAULT_SETTINGS, you: 'vell' }, s.seed));
    const units = plot.unitsFor(g, 0);
    const nb = (c) => [0, 1, 2, 3, 4, 5].map((k) => g.grid.nbr[c * 6 + k]).filter((n) => n >= 0);
    const free = (c) => !sim.living(g).some((t) => t.cell === c);
    let plan = null;
    for (const A of units) for (const B of units) for (const C of units) {
      if (plan || A === B || A === C || B.id >= C.id) continue;
      for (const b of nb(A.cell)) for (const c of nb(A.cell)) {
        if (plan || b === c || !free(b) || !free(c) || !nb(b).includes(c)) continue;
        if (plot.setDestination(g, B, sim.idle(), b) && plot.setDestination(g, C, sim.idle(), c)) plan = { A: A.id, B: B.id, C: C.id, b, c };
      }
    }
    check(!!plan, 'two Vell can fly in beside a third this stage');
    if (plan) {
      for (const [id, cell] of [[plan.B, plan.b], [plan.C, plan.c]]) {
        await p.click(`.unit-chip[data-id="${id}"]`);
        await p.waitForTimeout(30);
        const [x, y] = await at(p, cell);
        await p.mouse.click(x, y);
        await p.waitForTimeout(30);
      }
      s = await dbg(p);
      check(s.units.find((u) => u.id === plan.B).done && s.units.find((u) => u.id === plan.C).done, 'both flights plotted');
      await commitAll(p);
      await p.waitForTimeout(80);
      await p.waitForFunction(() => starTroopersDebug().phase !== 'plot', null, { timeout: 3000 }).catch(() => {});
      for (let i = 0; i < 150 && (await dbg(p)).phase !== 'plot'; i++) await p.waitForTimeout(100);
      s = await dbg(p);
      const mates = s.units.find((u) => u.id === plan.A)?.mates ?? [];
      check(mates.includes(plan.B) && mates.includes(plan.C), `after the stage the three are a swarm (mates ${JSON.stringify(mates)})`);
      // An enemy all three can see.
      const seen = [];
      for (const id of [plan.A, plan.B, plan.C]) {
        await p.click(`.unit-chip[data-id="${id}"]`);
        await p.waitForTimeout(30);
        seen.push((await dbg(p)).enemies.filter((e) => e.visible).map((e) => e.id));
      }
      const foe = (await dbg(p)).enemies.find((e) => seen.every((ids) => ids.includes(e.id)));
      check(!!foe, 'an enemy in sight of the whole swarm');
      if (foe) {
        await p.click(`.unit-chip[data-id="${plan.A}"]`);
        await p.waitForTimeout(30);
        const tapCell = async (cell) => { const [x, y] = await at(p, cell); await p.mouse.click(x, y); await p.waitForTimeout(40); };
        await tapCell(foe.cell);
        const pool = await p.$('#popover button[data-act="pool"]');
        check(!!pool && (await pool.getAttribute('aria-label')) === 'Swarm shot…', 'the fire popover offers Swarm shot');
        if (pool) await pool.click();
        await p.waitForTimeout(30);
        s = await dbg(p);
        check(s.pop === 'fire' && s.shot === null, 'choosing Swarm shot keeps the popover open, with nobody added yet');
        const fire0 = await p.$eval('#popover .val', (e) => Number(e.textContent));
        await tapCell(s.units.find((u) => u.id === plan.B).cell);
        s = await dbg(p);
        check(s.shot && s.shot.ids.join() === [plan.A, plan.B].join() && s.shot.points === Math.ceil(fire0 / 2),
          `tapping a mate adds it: ${fire0} TP split two ways, rounding up (${JSON.stringify(s.shot)})`);
        await tapCell(s.units.find((u) => u.id === plan.C).cell);
        s = await dbg(p);
        check(s.shot && s.shot.ids.length === 3 && s.pop === 'fire', `and the third (${JSON.stringify(s.shot)})`);
        if (shots) await p.screenshot({ path: `${shots}/swarm-shot.png` });
        await tapCell(s.units.find((u) => u.id === plan.B).cell);
        s = await dbg(p);
        check(s.shot && s.shot.ids.length === 2 && !s.shot.ids.includes(plan.B), 'tapping a mate again takes it out');
        await tapCell(s.units.find((u) => u.id === plan.B).cell);
        // The slider changes each shooter's points: down to 1, then up to what the poorest can spare.
        const before = (await dbg(p)).shot.points;
        const most = Number(await p.$eval('#popover input[data-slide="fire"]', (e) => e.max));
        const kept1 = await dragSlider(p, 'fire', 1);
        const less = (await dbg(p)).shot.points;
        const kept2 = await dragSlider(p, 'fire', most);
        s = await dbg(p);
        check(less === 1 && s.shot.points === most, `the slider changes each shooter's points (${before} → ${less} → ${s.shot.points} of ${most})`);
        check(kept1 && kept2, 'the slider is not replaced while it is dragged');
        check(Number(await p.$eval('#popover .val', (e) => e.textContent)) === most, 'the number beside the slider follows it');
        await p.click('#popover button[data-act="done"]');
        await commitAll(p);
        await p.waitForTimeout(80);
        await p.waitForFunction(() => starTroopersDebug().phase !== 'plot', null, { timeout: 3000 }).catch(() => {});
        check((await dbg(p)).phase !== 'plot', 'the swarm shot commits');
      }
    }
    await ctx.close();
  }

  // 7. A game against the CPU survives a reload (#57): play two stages, reload, Continue,
  // and the same game comes back at the same point; a game that has ended doesn't.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${BASE}?debug&seed=31337&drop=off`);
    check(await p.isHidden('#start-continue'), 'a first visit has nothing to continue');
    await p.click('#start-new');
    await p.waitForFunction(() => starTroopersDebug().phase === 'plot', null, { timeout: 5000 });
    const commit = async () => {
      await commitAll(p);
      await p.waitForTimeout(150);
    };
    await commit();
    await p.waitForFunction(() => starTroopersDebug().phase === 'plot' && starTroopersDebug().stage === 2, null, { timeout: 30000 });
    await commit();
    await p.waitForFunction(() => starTroopersDebug().phase === 'plot' && starTroopersDebug().turn === 2, null, { timeout: 30000 });
    const before = await dbg(p);
    await p.reload();
    await p.waitForFunction(() => typeof starTroopersDebug === 'function');
    check(await p.isVisible('#start-continue'), 'after a reload the start dialog offers Continue');
    await p.click('#start-continue');
    await p.waitForFunction(() => starTroopersDebug().phase === 'plot', null, { timeout: 5000 });
    const after = await dbg(p);
    check(after.hash === before.hash && after.turn === before.turn && after.stage === before.stage, `Continue brings back the same game (turn ${before.turn}.${before.stage}, hash ${before.hash} → ${after.hash})`);
    check(after.stats.plots === before.stats.plots && after.me === before.me, `and the plotting figures (${after.stats.plots} plots)`);
    check(!(await p.isVisible('#start[open]')), 'the start dialog is gone');
    // New game replaces the save; a corrupt save is dropped without a trace.
    await p.reload();
    await p.click('#start-new');
    await p.waitForFunction(() => starTroopersDebug().phase === 'plot', null, { timeout: 5000 });
    await p.reload();
    await p.evaluate(() => localStorage.setItem('star-troopers-save-v1', '{"format":1,"params":{}}'));
    await p.reload();
    check(await p.isHidden('#start-continue'), 'a damaged save is not offered');
    await ctx.close();
  }

  // Next steps through the troopers without orders, wrapping round; Commit once all have some.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${BASE}?debug&seed=4242&drop=off`);
    await p.click('#start-new');
    await p.waitForFunction(() => starTroopersDebug().phase === 'plot', null, { timeout: 5000 });
    let s = await dbg(p);
    const ids = s.units.map((u) => u.id);
    check(s.button === 'Next', `with no orders the button reads Next (${s.button})`);
    await p.click('#btn-commit');
    s = await dbg(p);
    check(s.selected === ids[0] && s.phase === 'plot', 'Next selects the first trooper without orders');
    // give the second one orders: Next passes it by
    await p.click(`.unit-chip[data-id="${ids[1]}"]`);
    const [x, y] = await at(p, s.units[1].cell);
    await p.mouse.click(x, y);
    await p.click('#popover button[data-stance="dodge"]');
    await p.mouse.click(x, y);
    await p.click(`.unit-chip[data-id="${ids[0]}"]`);
    await p.click('#btn-commit');
    check((await dbg(p)).selected === ids[2], 'Next skips a trooper with orders');
    await p.click(`.unit-chip[data-id="${ids[ids.length - 1]}"]`);
    await p.click('#btn-commit');
    check((await dbg(p)).selected === ids[0], 'and wraps round to the first');
    // orders for all but one: still Next, then Commit
    for (let i = 0; i < 20 && (await dbg(p)).units.filter((u) => !u.done).length > 1; i++) {
      await p.click('#btn-commit');
      await p.waitForTimeout(200);
      const t = await dbg(p);
      const [ux, uy] = await at(p, t.units.find((u) => u.id === t.selected).cell);
      await p.mouse.click(ux, uy);
      await p.click('#popover button[data-stance="dodge"]');
      await p.mouse.click(ux, uy);
    }
    check((await dbg(p)).button === 'Next', 'one trooper without orders: still Next');
    // Hold gives orders to do nothing; tapped again, it takes them away
    await p.click('#btn-commit');
    s = await dbg(p);
    const last = s.units.find((u) => u.id === s.selected);
    const [hx, hy] = await at(p, last.cell);
    await p.mouse.click(hx, hy);
    await p.click('#popover button[data-act="hold"]');
    s = await dbg(p);
    check(s.units.find((u) => u.id === last.id).done && s.button === 'Commit'
      && !!(await p.$('#popover button[data-act="hold"][aria-pressed="true"]')), 'Hold counts as orders, and the button reads Commit');
    await p.click('#popover button[data-act="hold"]');
    s = await dbg(p);
    check(!s.units.find((u) => u.id === last.id).done && s.button === 'Next', 'Hold again takes the orders away');
    await p.mouse.click(hx, hy);
    await commitAll(p);
    await p.waitForFunction(() => starTroopersDebug().phase !== 'plot', null, { timeout: 3000 }).catch(() => {});
    check((await dbg(p)).phase !== 'plot', 'with orders for all, the button commits');
    check(!(await p.$('#confirm')), 'there is no "without orders" dialog');
    // Next straight after playback: the camera's glide home doesn't scroll the trooper away again
    for (let i = 0; i < 300 && (await dbg(p)).phase !== 'plot'; i++) await p.waitForTimeout(50);
    await p.click(`.unit-chip[data-id="${ids[ids.length - 1]}"]`);
    await p.click('#btn-commit');
    await p.waitForTimeout(500);
    s = await dbg(p);
    const [nx, ny] = await at(p, s.units.find((u) => u.id === s.selected).cell);
    check(nx > 0 && nx < 390 && ny > 60 && ny < 640, `Next right after playback leaves the trooper in view (${Math.round(nx)}, ${Math.round(ny)})`);
    await ctx.close();
  }

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  await browser.close();
  if (failures.length) { console.log(`\n${failures.length} failed`); process.exit(1); }
  console.log('\nall passed');
})();
