// Plays Outleap's relic hunt in a browser: taps your homeworld, aims,
// jumps, ends turns and watches the CPU move, in portrait and landscape. Then
// plays a whole game with a CPU at your seat, to check nothing breaks on the
// way to a win, and that the end screen names the winner. On the way it
// checks Next's highlight and the camera at the start of your turn.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node outleap/tools/e2e.cjs [screenshot-dir]
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/outleap/';
const shots = process.argv[2];
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (viewport, flags = '?debug&fast') => {
    const p = await browser.newPage({ viewport });
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(`${BASE}${flags}`);
    await p.click('#start-new');
    await p.waitForTimeout(300);
    return p;
  };
  /** Screen position of a cell, by asking the page. */
  const cellXY = (p, cell) => p.evaluate((c) => {
    const d = window.outleapDebug;
    d.renderer.centerOn(c, { dur: 1 });
    return { x: innerWidth / 2, y: innerHeight / 2 };
  }, cell);

  for (const [name, vp] of [['portrait', { width: 390, height: 780 }], ['landscape', { width: 1000, height: 640 }]]) {
    const p = await open(vp);
    const welcome = await p.textContent('#toast');
    check(/Seven Precursor relics lie hidden/.test(welcome), `${name}: the welcome toast`);
    check((await p.textContent('#hud-you')).includes('◆ 0/4'), `${name}: the top bar counts relics held, out of four`);
    const home = await p.evaluate(() => window.outleapDebug.game.civs[0].home);
    let xy = await cellXY(p, home);
    await p.waitForTimeout(100);
    await p.mouse.click(xy.x, xy.y);
    await p.waitForTimeout(200);
    check(await p.isVisible('#panel'), `${name}: tapping home opens the panel`);
    const title = await p.textContent('#panel h3');
    check(/Homeworld/.test(title), `${name}: the panel's title is your homeworld (${title.replace('×', '').trim()})`);
    check(await p.locator('#panel [aria-label="4 fleets, 4 ready"]').count() === 1, `${name}: the panel shows 4 ready fleets as arrowheads`);
    // aim at a reachable hex two away
    const target = await p.evaluate(() => {
      const d = window.outleapDebug;
      return [...d.view.reach].find((c) => d.game.terrain[c] !== 0) ?? [...d.view.reach][0];
    });
    check(target !== undefined, `${name}: there are hexes in reach`);
    await p.evaluate((t) => { window.outleapDebug.renderer.centerOn(t, { dur: 1 }); }, target);
    await p.waitForTimeout(600);
    const probe = () => p.evaluate(() => { const r = window.outleapDebug.renderer; return [[40, 90], [innerWidth - 40, 90], [innerWidth / 2, innerHeight / 3]].map(([x, y]) => r.cellAtScreen(x, y)).join(); });
    const beforeAim = await probe();
    await p.mouse.click(vp.width / 2, vp.height / 2);
    await p.waitForTimeout(600);
    check(await probe() === beforeAim, `${name}: aiming doesn't move the map`);
    const aimed = await p.evaluate(() => window.outleapDebug.view.preview?.to ?? -1);
    check(aimed === target, `${name}: tapping a reachable hex aims there (${aimed} vs ${target})`);
    const odds = await p.locator('#panel .odd').allTextContents();
    check(odds.length === 3 && /^\d+%On target$/.test(odds[0]) && /^\d+%Scattered$/.test(odds[1]) && /^\d+%Lost$/.test(odds[2]), `${name}: the panel shows On target, Scattered and Lost (${odds.join(' · ')})`);
    check(odds.reduce((n, o) => n + parseInt(o, 10), 0) === 100, `${name}: the three odds add up to 100`);
    if (shots) await p.screenshot({ path: `${shots}/aim-${name}.png` });
    // tapping the aimed hex again cancels the aim; nothing jumps and the map stays put
    // find a spot on the aimed hex that the panel isn't covering
    await p.evaluate((t) => window.outleapDebug.renderer.reveal([t], document.getElementById('panel').getBoundingClientRect().top - 12), target);
    await p.waitForTimeout(500);
    const spot = await p.evaluate(async (t) => {
      const d = window.outleapDebug;
      const top = document.getElementById('panel').getBoundingClientRect().top;
      for (let y = 60; y < top - 4; y += 6) for (let x = 10; x < innerWidth - 10; x += 6) if (d.renderer.cellAtScreen(x, y) === t) return { x, y };
      return null;
    }, target);
    check(spot !== null, `${name}: the aimed hex is visible above the panel`);
    await p.mouse.click(spot.x, spot.y);
    await p.waitForTimeout(200);
    const cancelled = await p.evaluate(() => {
      const d = window.outleapDebug, g = d.game;
      return { preview: d.view.preview, moved: g.stacks.filter((s) => s.owner === 0).length !== 1 || g.stacks.find((s) => s.owner === 0).fleets !== 4 };
    });
    check(cancelled.preview === null && !cancelled.moved, `${name}: tapping the aimed hex again cancels, no jump`);
    await p.mouse.click(spot.x, spot.y);
    await p.waitForTimeout(200);
    // send two, by the stepper
    await p.click('[data-act="less"]');
    await p.click('[data-act="less"]');
    await p.click('[data-act="jump"]');
    await p.waitForTimeout(300);
    const after = await p.evaluate(() => {
      const g = window.outleapDebug.game;
      return { atHome: g.stacks.find((s) => s.owner === 0 && s.cell === g.civs[0].home)?.fleets ?? 0, stacks: g.stacks.filter((s) => s.owner === 0).length };
    });
    check(after.atHome === 2, `${name}: two fleets stayed home (${after.atHome})`);
    // end turn, CPU moves, back to us
    await p.click('#btn-end');
    await p.waitForFunction(() => { const g = window.outleapDebug.game; return g.current === 0 && !document.querySelector('#btn-end').disabled; }, null, { timeout: 15000 });
    const round = await p.textContent('#hud-turn');
    check(/Round 2/.test(round), `${name}: back to you in round 2 (${round})`);
    await p.waitForTimeout(700); // the fit glide
    const unseen = await p.evaluate(() => {
      const d = window.outleapDebug, g = d.game, seen = new Set();
      for (let y = 50; y < innerHeight - 70; y += 5) for (let x = 5; x < innerWidth - 5; x += 5) seen.add(d.renderer.cellAtScreen(x, y));
      const mine = [...g.stacks.filter((s) => s.owner === 0).map((s) => s.cell), ...[...g.owner.keys()].filter((i) => g.owner[i] === 0)];
      return mine.filter((c) => !seen.has(c)).length;
    });
    check(unseen === 0, `${name}: your turn starts with all your settlements and stacks on screen (${unseen} off screen)`);
    check(await p.locator('#hud .ico.coin').count() === 2 && await p.locator('#hud .ico.flask').count() === 2, `${name}: the top bar shows the coin and flask for both sides`);
    // The seed is random, and the CPU doesn't always leave home on its first turn: it may build a fleet
    // and keep them all, or build and send one that is lost in space (four fleets home again, one spent).
    // So look for any sign it acted: stacks away from home, a fleet count other than four, another
    // settlement, a tech, or a fleet that has jumped (ready below fleets). Over 20000 seeds that
    // always holds (and "moved out from home" alone failed on about one in eight).
    const cpuActed = await p.evaluate(() => {
      const g = window.outleapDebug.game;
      const st = g.stacks.filter((s) => s.owner === 1);
      return st.some((s) => s.cell !== g.civs[1].home || s.ready < s.fleets)
        || st.reduce((n, s) => n + s.fleets, 0) !== 4
        || g.owner.some((o, i) => o === 1 && i !== g.civs[1].home)
        || g.civs[1].techs.length > 0;
    });
    check(cpuActed, `${name}: the CPU took its turn (moved, built or settled)`);
    if (shots) await p.screenshot({ path: `${shots}/round2-${name}.png` });
    // settings and rules open
    await p.click('#btn-menu');
    await p.click('#pause-rules');
    check(await p.isVisible('#rules'), `${name}: rules open from the menu`);
    await p.click('#rules button[value="back"]');
    await p.click('#pause-resume');
    await p.close();
  }

  // Next: visits everything open, then End turn pulses while Next stays available and wraps around
  {
    const p = await open({ width: 800, height: 700 });
    check(!(await p.isDisabled('#btn-next')), 'Next is enabled at the start of the turn');
    check(await p.evaluate(() => document.querySelector('#btn-next').classList.contains('primary') && !document.querySelector('#btn-end').classList.contains('primary')), 'Next is highlighted and End turn is not while moves remain');
    const seen = new Set();
    const plain = () => p.evaluate(() => !document.querySelector('#btn-next').classList.contains('primary'));
    const order = [];
    for (let i = 0; i < 30 && !(await plain()); i++) {
      await p.click('#btn-next');
      await p.waitForTimeout(50);
      const c = await p.evaluate(() => window.outleapDebug.view.selected);
      seen.add(c);
      order.push(c);
    }
    check(seen.size >= 1 && await plain() && !(await p.isDisabled('#btn-next')), `Next loses the highlight but stays enabled after visiting everything (${seen.size} cells)`);
    // another lap: Next wraps back to the first cell it showed
    for (let i = 0; i < seen.size; i++) { await p.click('#btn-next'); await p.waitForTimeout(50); }
    check(await p.evaluate(() => window.outleapDebug.view.selected) === order[order.length - 1], 'Next cycles through the same cells again (wraps around)');
    check(await p.evaluate(() => document.querySelector('#btn-end').classList.contains('pulse')), 'End turn pulses when all is handled');
    check(await p.evaluate(() => document.querySelector('#btn-end').classList.contains('primary') && !document.querySelector('#btn-next').classList.contains('primary')), 'End turn is highlighted and Next is not when all is handled');
    await p.click('#btn-end');
    await p.waitForFunction(() => window.outleapDebug.game.current === 0 && !document.querySelector('#btn-end').disabled, null, { timeout: 15000 });
    check(!(await p.isDisabled('#btn-next')), 'Next is enabled again on the next turn');
    await p.close();
  }

  // Next tracks stacks, not hexes, and the turn-start fit and selecting a stack don't fight over the camera (#24)
  await Promise.all([['phone, portrait', { width: 390, height: 780 }], ['phone, landscape', { width: 844, height: 390 }]].map(async ([name, vp]) => {
    const p = await open(vp, '?debug'); // at full pace, so there's time to tap while the rival moves
    /** Which of these buttons has the highlight. */
    const lit = () => p.evaluate(() => ['next', 'end'].filter((b) => document.getElementById(`btn-${b}`).classList.contains('primary')).join());
    const home = await p.evaluate(() => window.outleapDebug.game.civs[0].home);
    /** Tap a cell wherever it is on screen right now. */
    const tapCell = (cell) => p.evaluate((c) => {
      const canvas = document.querySelector('canvas'), r = window.outleapDebug.renderer;
      const top = document.getElementById('panel').hidden ? innerHeight - 70 : document.getElementById('panel').getBoundingClientRect().top - 4;
      for (let y = 50; y < top; y += 5) for (let x = 5; x < innerWidth - 5; x += 5) {
        if (r.cellAtScreen(x, y) !== c) continue;
        const o = { clientX: x, clientY: y, pointerId: 1, bubbles: true };
        canvas.setPointerCapture = () => {}; // a made-up pointer can't be captured
        canvas.dispatchEvent(new PointerEvent('pointerdown', o));
        canvas.dispatchEvent(new PointerEvent('pointerup', o));
        return true;
      }
      return false;
    }, cell);
    /** End turn; resolves in the page as soon as it's your turn again, before the fit has got far. */
    const endTurn = () => p.evaluate(async () => {
      const end = document.getElementById('btn-end');
      end.click();
      while (end.disabled) await new Promise((r) => requestAnimationFrame(r));
    });

    // look at a hex, look at home, then send one fleet from home to that hex
    await p.click('#btn-next');
    await p.waitForTimeout(500);
    const to = await p.evaluate(() => {
      const { view, game, renderer: r } = window.outleapDebug;
      const top = document.getElementById('panel').getBoundingClientRect().top - 4, seen = new Set();
      for (let y = 50; y < top; y += 5) for (let x = 5; x < innerWidth - 5; x += 5) seen.add(r.cellAtScreen(x, y));
      const near = [...view.reach].filter((c) => seen.has(c));
      return near.find((c) => game.terrain[c] !== 0) ?? near[0];
    });
    await p.evaluate((c) => { window.outleapDebug.view.visited.add(c); }, to);
    check(await lit() === 'end', `${name}: with home looked at, End turn has the highlight`);
    check(await tapCell(to), `${name}: a hex in reach can be tapped`);
    for (let i = 0; i < 3; i++) await p.click('[data-act="less"]');
    await p.click('[data-act="jump"]');
    await p.waitForTimeout(100);
    check(await p.evaluate((h) => window.outleapDebug.game.stacks.some((s) => s.owner === 0 && s.cell === h && s.ready === 3), home), `${name}: three ready fleets stayed home`);
    check(await lit() === 'next', `${name}: fleets left behind by a jump are still to do (Next keeps the highlight)`);
    check(await p.evaluate((c) => {
      const { view, game } = window.outleapDebug;
      return !game.stacks.some((s) => s.owner === 0 && s.cell === c) || !view.visited.has(c);
    }, to), `${name}: a stack landing on a hex already looked at is still to do`);
    for (let i = 0; i < 6 && await lit() === 'next'; i++) await p.click('#btn-next');
    check(await lit() === 'end', `${name}: looking at them again hands the highlight to End turn`);

    // selecting during the turn-start glide: the fit finishes (its zoom), then the reveal
    await p.keyboard.press('Escape');
    await endTurn();
    const fitted = await p.evaluate(async (h) => {
      const d = window.outleapDebug, r = d.renderer;
      // the same fit, undisturbed, for its zoom
      const cells = [...d.game.owner.keys()].filter((i) => d.game.owner[i] === 0).concat(d.game.stacks.filter((s) => s.owner === 0).map((s) => s.cell));
      const done = async () => { do await new Promise((k) => requestAnimationFrame(k)); while (r.busy()); };
      await done();
      const z = r.zoom;
      // and again from close in on home, where a tap on it part way has its reach to bring into view
      r.centerOn(h, { zoom: 2.6, dur: 1 });
      await done();
      r.fit(cells, innerHeight - 64);
      await new Promise((k) => setTimeout(k, 120));
      const mid = r.busy();
      return { z, mid };
    }, home);
    check(await tapCell(home), `${name}: home can be tapped mid-glide`);
    await p.waitForFunction(() => !window.outleapDebug.renderer.busy());
    const z = await p.evaluate(() => window.outleapDebug.renderer.zoom);
    check(fitted.mid && Math.abs(z - fitted.z) < 0.001, `${name}: tapping a stack mid-glide doesn't cut the fit short (zoom ${z.toFixed(3)}, the fit's ${fitted.z.toFixed(3)})`);
    const clear = () => p.evaluate((h) => {
      const r = window.outleapDebug.renderer, top = document.getElementById('panel').getBoundingClientRect().top;
      for (let y = 44; y < top; y += 3) for (let x = 2; x < innerWidth; x += 3) if (r.cellAtScreen(x, y) === h) return true;
      return false;
    }, home);
    check(await clear(), `${name}: then the tapped stack is brought clear of the panel`);

    // a stack selected during the rival's turn: your turn starts with it ready to use, and your cells above the panel
    await p.keyboard.press('Escape');
    await p.click('#btn-end');
    check(await p.evaluate(() => document.getElementById('btn-end').disabled) && await tapCell(home), `${name}: home can be tapped while the rival moves`);
    await p.waitForFunction(() => !document.getElementById('btn-end').disabled && !window.outleapDebug.renderer.busy(), null, { timeout: 15000 });
    const start = await p.evaluate((h) => {
      const { view, game, renderer: r } = window.outleapDebug;
      const s = game.stacks.find((x) => x.owner === 0 && x.cell === h);
      const top = document.getElementById('panel').getBoundingClientRect().top;
      const mine = [...game.owner.keys()].filter((i) => game.owner[i] === 0).concat(game.stacks.filter((x) => x.owner === 0).map((x) => x.cell));
      // each cell's center must be above the panel and below the top bar
      const seen = new Set();
      for (let y = 44; y < top; y += 3) for (let x = 2; x < innerWidth; x += 3) seen.add(r.cellAtScreen(x, y));
      return { open: view.selected === h, ready: s?.ready ?? 0, send: view.send, reach: view.reach.size, hidden: mine.filter((c) => !seen.has(c)).length };
    }, home);
    check(start.open && start.hidden === 0, `${name}: with a panel open, your turn starts with your cells clear of it (${start.hidden} hidden)`);
    check(start.ready > 0 && start.send === start.ready && start.reach > 0, `${name}: and the open stack is ready to jump (send ${start.send} of ${start.ready}, ${start.reach} in reach)`);
    await p.close();
  }));

  // How to play: every page fits without scrolling; the compare card opens from the HUD
  for (const vp of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    const p = await open(vp);
    await p.click('#btn-menu');
    await p.click('#pause-rules');
    const total = await p.locator('#rules .page').count();
    check(/^1 \//.test(await p.textContent('#page-num')) && total >= 3, `${vp.width}x${vp.height}: rules open at page 1 of ${total}`);
    const heights = [];
    for (let i = 0; i < total; i++) {
      const m = await p.evaluate(() => { const d = document.getElementById('rules'); return [d.scrollHeight, d.clientHeight]; });
      heights.push(`${m[0]}/${m[1]}`);
      check(m[0] <= m[1], `${vp.width}x${vp.height}: rules page ${i + 1} fits (${m[0]} <= ${m[1]})`);
      if (i < total - 1) await p.click('[aria-label="Next page"]');
    }
    await p.click('#rules button[value="back"]');
    await p.click('#pause-resume');
    await p.click('#civ-cpu');
    check(await p.isVisible('#compare') && /Resources/.test(await p.textContent('#compare')), `${vp.width}x${vp.height}: tapping the HUD opens the compare card`);
    await p.click('#compare button[value="close"]');
    if (shots) await p.screenshot({ path: `${shots}/hud-${vp.width}.png` });
    await p.close();
  }

  // a whole game, with the CPU's own brain playing your side through the page's actions
  {
    const p = await open({ width: 800, height: 700 });
    await p.addScriptTag({ type: 'module', content: `
      import { createAI } from './src/ai.js';
      window.__me = createAI(0, 99, { level: 'hard' });
    ` });
    await p.waitForFunction(() => window.__me);
    const result = await p.evaluate(async () => {
      const d = window.outleapDebug;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let guard = 0; guard < 4000 && d.game.winner < 0; guard++) {
        if (d.game.current !== 0 || document.querySelector('#btn-end').disabled) { await wait(20); continue; }
        const a = window.__me.next(d.game);
        if (a.kind === 'end') d.endTurn();
        else d.act(a);
        await wait(2);
      }
      return { winner: d.game.winner, by: d.game.winBy, rounds: d.game.turn >> 1 };
    });
    check(result.winner >= 0, `a full game finishes (winner ${result.winner} by ${result.by} in ${result.rounds} rounds)`);
    await p.waitForSelector('#over[open]', { timeout: 5000 }).catch(() => {});
    check(await p.isVisible('#over'), 'the game-over card shows');
    const over = { title: await p.textContent('#over-title'), text: await p.textContent('#over-text') };
    const titleOk = result.winner === 0 ? over.title === 'Victory' : result.winner === 1 ? / win$/.test(over.title) : over.title === 'Stalemate';
    check(titleOk && /\d+ rounds\.$/.test(over.text), `the end screen names the winner ("${over.title}: ${over.text}")`);
    if (shots) await p.screenshot({ path: `${shots}/over.png` });
    await p.close();
  }

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  await browser.close();
  if (failures.length) { console.log(`${failures.length} failed`); process.exit(1); }
})();
