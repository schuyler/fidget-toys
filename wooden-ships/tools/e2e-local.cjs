// Checks Wooden Ships in a browser: menus, a CPU game in portrait and
// landscape, steering (keys and the wheel), the screen-relative fire
// buttons (firing on press, and with Ranged shots on holding them for charged shots, with the aim marker showing only once the guns rise), the camera (an enemy at gun range stays in view in portrait) and its off-screen arrow (across the seam of the
// wrapped sea too), the draw clock, the end screen and its Settings button,
// Back in the ☰ menu, and Reduce Motion (no screen shake when a rock strike
// would shake it).
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node wooden-ships/tools/e2e-local.cjs
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/wooden-ships/';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = async (viewport, query = '', settings = null, opts = {}) => {
    const ctx = await browser.newContext({ viewport, ...opts });
    if (settings) await ctx.addInitScript((s) => localStorage.setItem('wooden-ships-settings-v1', s), JSON.stringify(settings));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(`${BASE}?debug${query}`);
    await p.waitForFunction(() => typeof woodenShipsDebug === 'function' && document.querySelector('#start[open]'));
    return p;
  };
  const dbg = (p) => p.evaluate(() => woodenShipsDebug());

  // 1. Settings offer the six presets (steering isn't one: it's the wheel).
  {
    const p = await page({ width: 390, height: 780 });
    await p.click('#start-settings');
    const groups = await p.$$eval('#settings-form .opts', (els) => els.map((e) => [...e.querySelectorAll('input')].map((i) => `${i.name}=${i.value}`).join(',')));
    check(groups.length === 6, `six settings rows (got ${groups.length})`);
    check(groups[0] === 'mode=cpu-easy,mode=cpu', `opponents are CPU easy and hard (got ${groups[0]})`);
  }

  // 2. A game runs in portrait and landscape, on the same sea.
  for (const vp of [{ width: 390, height: 780 }, { width: 900, height: 480 }]) {
    const p = await page(vp, '&seed=42');
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    const a = await dbg(p);
    await p.waitForTimeout(1500);
    let b = await dbg(p);
    // Easy steers in coarse steps, so heading straight for its goal it can hold the helm still for a while.
    const acted = (d) => d.ships[1].rudder !== 0 || d.ships[1].heading !== a.ships[1].heading || d.fired[1] > 0;
    for (let i = 0; i < 150 && !acted(b); i++) { // up to 30 s more: they start bow-on, so the guns can't bear until they meet
      await p.waitForTimeout(200);
      b = await dbg(p);
    }
    check(a.sea[0] === 9856 && a.sea[1] === 9856, `${vp.width}x${vp.height}: sea is 448 × 448 tiles whatever the screen (got ${a.sea.join('×')} m)`);
    check(b.tick > a.tick + 30, `${vp.width}x${vp.height}: game advances (${a.tick} → ${b.tick})`);
    check(acted(b), `${vp.width}x${vp.height}: CPU steers or fires`);

    const before = await dbg(p);

    // → on the keyboard is always starboard (clockwise), whichever way she heads.
    await p.keyboard.down('ArrowRight');
    await p.waitForTimeout(150);
    const keyed = await dbg(p);
    await p.keyboard.up('ArrowRight');
    await p.waitForTimeout(150);
    check(keyed.ships[0].rudder === 100 && (await dbg(p)).ships[0].rudder === 0, `${vp.width}x${vp.height}: → is starboard rudder (got ${keyed.ships[0].rudder}), and centres on release`);

    const spots = before.buttons;
    check(spots.every((b) => b.x - b.r >= 0 && b.x + b.r <= vp.width && b.y + b.r <= vp.height), `${vp.width}x${vp.height}: both fire buttons are on screen`);

    // Left fire button fires the battery facing screen left.
    const pre = await dbg(p);
    await p.mouse.click(spots[0].x, spots[0].y);
    await p.waitForTimeout(200);
    const post = await dbg(p);
    const bat = pre.leftIsStarboard ? 1 : 0;
    check(post.ships[0].reload[bat] > 0 && post.ships[0].reload[1 - bat] === pre.ships[0].reload[1 - bat], `${vp.width}x${vp.height}: left button fires the ${bat ? 'starboard' : 'port'} side (facing screen left)`);
  }

  // 2b. Wheel steering: drag round the wheel; clockwise is starboard whichever
  // way she heads, and it centres when let go. Dragging the sea does nothing.
  // In portrait, landscape and on a desktop.
  for (const vp of [{ width: 1280, height: 720 }, { width: 390, height: 780 }, { width: 900, height: 480 }]) {
    const p = await page(vp, '&seed=42', { mode: 'cpu-easy', islands: 'some', wind: 'shifty', shadow: 'on', crew: '3' });
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    const d0 = await dbg(p);
    const w = d0.wheel;
    check(!!w && Math.abs(w.x - vp.width / 2) < 1, `${vp.width}x${vp.height}: wheel at bottom-centre`);
    const b = d0.buttons;
    check(b[0].x < w.x && b[1].x > w.x && b[0].x + b[0].r < w.x - w.r && b[1].x - b[1].r > w.x + w.r, `${vp.width}x${vp.height}: cannons either side of the wheel, clear of it`);
    check(b[0].x - b[0].r >= 0 && b[1].x + b[1].r <= vp.width, `${vp.width}x${vp.height}: cannons on screen`);
    const turn = async (from, to) => { // drag round the wheel's rim from one angle to another (radians, screen)
      for (let i = 0; i <= 12; i++) {
        const a = from + ((to - from) * i) / 12;
        await p.mouse.move(w.x + Math.cos(a) * w.r * 0.8, w.y + Math.sin(a) * w.r * 0.8);
      }
      await p.waitForTimeout(150);
      return (await dbg(p)).ships[0].rudder;
    };
    for (const heading of [49152, 16384]) { // up the screen, then down it
      await p.evaluate((h) => woodenShipsDebugSet(0, { heading: h, vx: 0, vy: 0 }), heading);
      const top = -Math.PI / 2;
      await p.mouse.move(w.x, w.y - w.r * 0.8);
      await p.mouse.down();
      const cw = await turn(top, top + Math.PI / 2);
      const past = await turn(top + Math.PI / 2, top + Math.PI); // past full lock: stays at full lock
      const back = await turn(top + Math.PI, top + Math.PI / 2 - 0.0001);
      const ccw = await turn(top + Math.PI / 2, top + Math.PI / 4); // neutral is now a quarter round, where "back" left it
      await p.mouse.up();
      await p.waitForTimeout(150);
      const after = (await dbg(p)).ships[0].rudder;
      const dir = heading === 49152 ? 'up' : 'down';
      check(cw === 100 && past === 100, `${vp.width}x${vp.height}, heading ${dir}: a quarter turn clockwise is full starboard (${cw}, ${past})`);
      check(back === 0 && ccw === -50, `${vp.width}x${vp.height}, heading ${dir}: turning back undoes it (${back}), and an eighth anticlockwise is half port (${ccw})`);
      check(after === 0, `${vp.width}x${vp.height}, heading ${dir}: let go and the wheel centres (got ${after})`);
    }
    // Dragging the open sea doesn't steer.
    await p.mouse.move(vp.width / 2, vp.height / 3);
    await p.mouse.down();
    await p.mouse.move(vp.width / 2 + 80, vp.height / 3, { steps: 5 });
    await p.waitForTimeout(150);
    const sea = (await dbg(p)).ships[0].rudder;
    await p.mouse.up();
    check(sea === 0, `${vp.width}x${vp.height}: dragging the sea doesn't steer (got ${sea})`);
    // The left cannon fires the side facing screen left.
    const pre = await dbg(p);
    await p.mouse.click(b[0].x, b[0].y);
    await p.waitForTimeout(200);
    const post = await dbg(p);
    const bat = pre.leftIsStarboard ? 1 : 0;
    check(post.ships[0].reload[bat] > 0, `${vp.width}x${vp.height}: left cannon fires the ${bat ? 'starboard' : 'port'} side`);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/wheel-${vp.width}x${vp.height}.png` });
  }

  // 2c. An old ?steer=drag link just gives the wheel: dragging the sea doesn't steer.
  {
    const p = await page({ width: 390, height: 780 }, '&seed=42&steer=drag');
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    check(!!(await dbg(p)).wheel, '?steer=drag still gets the wheel');
    await p.mouse.move(195, 260);
    await p.mouse.down();
    await p.mouse.move(275, 260, { steps: 5 });
    await p.waitForTimeout(150);
    const sea = (await dbg(p)).ships[0].rudder;
    await p.mouse.up();
    check(sea === 0, `?steer=drag: dragging the sea doesn't steer (got ${sea})`);
  }

  // 2b'. With Ranged shots off there are no charged shots: pressing a cannon fires
  // there and then, flat to full range, and nothing is held.
  {
    const p = await page({ width: 390, height: 780 }, '&seed=42', { mode: 'cpu-easy', islands: 'none', wind: 'shifty', shadow: 'on', crew: '3' });
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    const d0 = await dbg(p);
    const left = d0.leftIsStarboard ? 1 : 0;
    await p.mouse.move(d0.buttons[0].x, d0.buttons[0].y);
    await p.mouse.down();
    await p.waitForTimeout(250);
    const held = await dbg(p);
    check(held.ships[0].reload[left] > 0 && !held.ships[0].aim[left].aiming, 'Ranged shots off: pressing a cannon fires at once, nothing is held');
    check(held.ships[0].aim[left].range === 300, `Ranged shots off: every shot flies full range (${held.ships[0].aim[left].range} m)`);
    await p.mouse.up();
    await p.keyboard.down('z');
    await p.waitForTimeout(100);
    check((await dbg(p)).ships[0].aim.every((t) => !t.aiming), 'Ranged shots off: holding Z raises no guns');
    await p.keyboard.up('z');
  }

  // 2c. Charged shots (Ranged shots on): hold a cannon to raise the guns, let go to fire farther.
  // A click is a tap; holding a fire key works the same way. The buttons swap
  // sides as she turns, so letting go fires the side that was pressed.
  {
    const vp = { width: 390, height: 780 };
    const p = await page(vp, '&seed=42', { mode: 'cpu-easy', islands: 'none', wind: 'shifty', shadow: 'on', crew: '3', ranged: 'on' });
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    const d0 = await dbg(p);
    const b = d0.buttons;
    const left = d0.leftIsStarboard ? 1 : 0;
    await p.mouse.move(b[0].x, b[0].y);
    await p.mouse.down();
    await p.waitForTimeout(100);
    const early = await dbg(p);
    check(early.ships[0].aim[left].aiming && early.aimShown[left] === 0, `no aim marker inside the level window (charge ${early.ships[0].aim[left].charge}, shown ${early.aimShown[left]})`);
    await p.waitForTimeout(400);
    const mid = await dbg(p);
    check(mid.aimShown[left] === 1, `the aim marker shows once the guns rise (shown ${mid.aimShown[left]})`);
    check(mid.ships[0].aim[left].aiming && mid.ships[0].aim[left].charge > 5, `holding the left cannon raises the ${left ? 'starboard' : 'port'} guns (charge ${mid.ships[0].aim[left].charge})`);
    check(mid.ships[0].reload[left] === 0 && mid.fired[0] === d0.fired[0], 'nothing fires while it is held');
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/charging.png` });
    // Turn her round while it's held: the cannons swap sides, the held one doesn't.
    await p.evaluate((h) => woodenShipsDebugSet(0, { heading: h }), (d0.ships[0].heading + 32768) & 65535);
    await p.waitForTimeout(150);
    await p.mouse.move(b[0].x + 200, b[0].y - 300); // let go off the button: it still fires
    await p.mouse.up();
    await p.waitForTimeout(250);
    const shot = await dbg(p);
    check(shot.ships[0].reload[left] > 0 && shot.ships[0].reload[1 - left] === 0, 'letting go fires the side that was pressed, after she turned');
    check(shot.ships[0].aim[left].range > 150 && !shot.ships[0].aim[left].aiming, `a held shot flies past tap range (${Math.round(shot.ships[0].aim[left].range)} m)`);
    if (process.env.SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: `${process.env.SHOTS}/lofted.png` }); }
    // A click is a tap.
    const other = 1 - left;
    const spots = (await dbg(p)).buttons;
    const lefty = (await dbg(p)).leftIsStarboard ? 1 : 0;
    const btn = lefty === other ? 0 : 1;
    await p.mouse.click(spots[btn].x, spots[btn].y);
    await p.waitForTimeout(250);
    const tap = await dbg(p);
    check(tap.ships[0].reload[other] > 0 && tap.ships[0].aim[other].range === 150, `a click is a level 150 m tap (${tap.ships[0].aim[other].range} m)`);
    // Held during reload: the guns aren't rising, so no marker. Letting go fires nothing.
    await p.mouse.move(spots[btn].x, spots[btn].y);
    await p.mouse.down();
    await p.waitForTimeout(500);
    const early2 = await dbg(p);
    await p.mouse.up();
    check(early2.ships[0].reload[other] > 0 && early2.ships[0].aim[other].aiming && early2.aimShown[other] === 0, `no aim marker while held during reload (shown ${early2.aimShown[other]})`);
    // A slow click, held a fifth of a second, is still level: inside the window.
    await p.waitForFunction(() => woodenShipsDebug().ships[0].reload.every((r) => r === 0), null, { timeout: 8000 });
    const spots2 = (await dbg(p)).buttons;
    await p.mouse.move(spots2[0].x, spots2[0].y);
    await p.mouse.down();
    await p.waitForTimeout(200);
    await p.mouse.up();
    await p.waitForTimeout(250);
    const slow = await dbg(p);
    const sb = slow.ships[0].reload.findIndex((r) => r > 0);
    check(sb >= 0 && slow.ships[0].aim[sb].range === 150, `a slow click (200 ms) still fires level (${sb >= 0 ? slow.ships[0].aim[sb].range : '-'} m)`);
    // Keys: hold for a full charge once loaded.
    await p.waitForFunction(() => woodenShipsDebug().ships[0].reload.every((r) => r === 0), null, { timeout: 8000 });
    await p.keyboard.down('z');
    await p.waitForTimeout(1800);
    await p.keyboard.up('z');
    await p.waitForTimeout(250);
    const key = await dbg(p);
    const kb = key.ships[0].reload.findIndex((r) => r > 0);
    check(kb >= 0 && key.ships[0].aim[kb].range === 300, `holding Z for 1.8 s fires at full range (${kb >= 0 ? key.ships[0].aim[kb].range : '-'} m)`);
  }

  // 2d. Gun range fits the view: in portrait, an enemy 300 m off either beam
  // (square, or at the 20° traverse) is on screen above the controls once the
  // camera settles. (In landscape she can be off the top or behind the wheel:
  // see RULES.md, Charged shots.)
  {
    const p = await page({ width: 390, height: 780 }, '&seed=42', { mode: 'cpu-easy', islands: 'none', wind: 'steady', shadow: 'off', crew: '3' });
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    for (const hd of [270, 90]) for (const side of [-1, 1]) for (const off of [-20, 0, 20]) {
      const r = await p.evaluate(async ({ hd, side, off }) => {
        const me = woodenShipsDebug().ships[0];
        const H = (hd * Math.PI) / 180, B = H + (side * Math.PI) / 2 + (off * Math.PI) / 180;
        const heading = Math.round((hd / 360) * 65536) & 65535, vx = 5 * Math.cos(H), vy = 5 * Math.sin(H);
        for (let i = 0; i < 25; i++) { // hold them there while the camera settles
          woodenShipsDebugSet(0, { x: me.x, y: me.y, heading, vx, vy });
          woodenShipsDebugSet(1, { x: me.x + 300 * Math.cos(B), y: me.y + 300 * Math.sin(B), heading, vx, vy });
          await new Promise((res) => setTimeout(res, 100));
        }
        const d = woodenShipsDebug(), e = d.screen[1];
        const top = Math.min(d.buttons[0].y - d.buttons[0].r - 14, d.wheel.y - d.wheel.r * 1.2);
        return { x: e.x, y: e.y, ok: e.x >= 0 && e.x <= d.size[0] && e.y >= 0 && e.y <= top };
      }, { hd, side, off });
      check(r.ok, `portrait: enemy 300 m off the ${side < 0 ? 'port' : 'starboard'} beam (${off >= 0 ? '+' : ''}${off}°), heading ${hd === 270 ? 'up' : 'down'} the screen, is on screen (${Math.round(r.x)},${Math.round(r.y)})`);
    }
  }

  // 3. The camera follows your ship; an arrow points at the CPU when it's off
  // screen. The sea wraps round, so "in view" and distances go the short way.
  {
    const p = await page({ width: 390, height: 844 }, '&seed=5');
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    const wrap = (v, size) => v - Math.round(v / size) * size;
    const inView = (d, s) => Math.abs(wrap(s.x - (d.view.x + d.view.w / 2), d.sea[0])) < d.view.w / 2
      && Math.abs(wrap(s.y - (d.view.y + d.view.h / 2), d.sea[1])) < d.view.h / 2;
    let d = await dbg(p);
    check(Math.abs(d.view.w - 450) < 1, `zoomed: 450 m across the short side (got ${Math.round(d.view.w)})`);
    check(d.view.w < d.sea[0] || d.view.h < d.sea[1], 'the sea is bigger than the screen');
    await p.evaluate(() => { const s = woodenShipsDebug().sea; woodenShipsDebugSet(1, { x: 150, y: 150 }); woodenShipsDebugSet(0, { x: s[0] / 2, y: s[1] / 2 + 2000 }); });
    await p.waitForTimeout(2500);
    d = await dbg(p);
    check(inView(d, d.ships[0]), 'camera has followed your ship across the sea');
    check(!inView(d, d.ships[1]) && !!d.view.arrow, `arrow shows the off-screen CPU (${d.view.arrow && d.view.arrow.dist} m)`);
    await p.evaluate(() => { const s = woodenShipsDebug().ships[0]; woodenShipsDebugSet(1, { x: s.x - 120, y: s.y - 150 }); });
    await p.waitForTimeout(1500);
    d = await dbg(p);
    check(inView(d, d.ships[1]) && !d.view.arrow, 'no arrow once the CPU is on screen');

    // Across the seam: the CPU 600 m west of you, the short way, over the left edge.
    await p.evaluate(() => { const s = woodenShipsDebug().sea; woodenShipsDebugSet(0, { x: 200, y: s[1] / 2 }); woodenShipsDebugSet(1, { x: s[0] - 400, y: s[1] / 2 }); });
    await p.waitForTimeout(2500);
    d = await dbg(p);
    check(!!d.view.arrow && Math.abs(d.view.arrow.dist - 600) <= 20 && d.view.arrow.x < d.size[0] / 2,
      `arrow points west across the seam, 600 m (got ${d.view.arrow && Math.round(d.view.arrow.x)} px, ${d.view.arrow && d.view.arrow.dist} m)`);

    // Sailing over the seam: she stays on screen and the camera doesn't whip across the sea.
    // The CPU is parked well east of her (not half a sea away, where "toward
    // the enemy" would flip as she crosses and swing the camera's lead).
    await p.evaluate(() => { const s = woodenShipsDebug().sea; woodenShipsDebugSet(1, { x: 1500, y: s[1] / 2 - 1500 }); woodenShipsDebugSet(0, { x: 80, y: s[1] / 2, heading: 32768, vx: -10, vy: 0 }); });
    await p.waitForTimeout(1200); // let the camera settle on her (she was 120 m east)
    let last = await dbg(p), always = true, biggest = 0, crossed = false;
    for (let i = 0; i < 40 && !(crossed && i > 30); i++) {
      await p.waitForTimeout(120);
      d = await dbg(p);
      if (!inView(d, d.ships[0])) always = false;
      // the camera keeps step with her: no lurch, and no flight the long way round
      const lurch = Math.abs(wrap(d.view.x - last.view.x, d.sea[0]) - wrap(d.ships[0].x - last.ships[0].x, d.sea[0]));
      biggest = Math.max(biggest, lurch);
      if (d.ships[0].x > d.sea[0] / 2) crossed = true;
      last = d;
    }
    check(crossed, `she sailed over the left edge (x now ${Math.round(d.ships[0].x)})`);
    check(always, 'she stays in view all the way over the seam');
    check(biggest < 20, `the camera keeps step with her over the seam (largest lurch ${biggest.toFixed(1)} m)`);
  }

  // 4. Pause menu pauses and resumes.
  {
    const p = await page({ width: 390, height: 780 }, '&seed=3');
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    await p.click('#btn-menu');
    const t0 = (await dbg(p)).tick;
    await p.waitForTimeout(600);
    const t1 = (await dbg(p)).tick;
    check(t0 === t1, `paused game holds still (${t0} → ${t1})`);
    await p.click('#pause-resume');
    await p.waitForTimeout(600);
    check((await dbg(p)).tick > t1, 'resumed game moves again');
  }

  // 5. A game ends with a winner and the end screen. Blue is down to 2 crew and
  // the CPU alongside on the same course: on the big sea, a blue ship nobody
  // steers can otherwise sail away from it for minutes (see RULES.md, Notes).
  {
    const p = await page({ width: 390, height: 780 }, '&seed=9', { mode: 'cpu', islands: 'some', wind: 'shifty', shadow: 'on', crew: '3' });
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    await p.evaluate(() => {
      const s = woodenShipsDebug().ships[0];
      woodenShipsDebugSet(0, { crew: 2, vx: 0, vy: -3 });
      woodenShipsDebugSet(1, { x: s.x + 150, y: s.y, heading: s.heading, vx: 0, vy: -3 });
    });
    const done = await p.waitForFunction(() => woodenShipsDebug().phase === 'over', null, { timeout: 60000 }).then(() => true, () => false);
    const d = await dbg(p);
    check(done && d.winner >= 0, `game finishes against the hard CPU with nobody steering blue (winner ${d.winner}, ${Math.round(d.tick / 30)} s)`);
  }

  // 6. Two minutes without a hit: a countdown for the last minute, then a draw.
  {
    const p = await page({ width: 390, height: 780 }, '&seed=4');
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    let d = await dbg(p);
    check(d.view.clock === null, `no draw countdown at the start (got ${d.view.clock})`);
    await p.evaluate(() => woodenShipsDebugGame({ lastHit: woodenShipsDebug().tick - 30 * 65 }));
    await p.waitForTimeout(300);
    d = await dbg(p);
    check(/^Draw in 0:5\d$/.test(d.view.clock ?? ''), `countdown shows in the last minute (got ${d.view.clock})`);
    await p.screenshot({ path: '/tmp/wooden-ships-draw-clock.png' });
    await p.evaluate(() => woodenShipsDebugGame({ lastHit: woodenShipsDebug().tick - 30 * 120 }));
    const over = await p.waitForFunction(() => woodenShipsDebug().phase === 'over', null, { timeout: 8000 }).then(() => true, () => false);
    d = await dbg(p);
    check(over && d.winner === 2 && d.timedOut, `no hits for two minutes ends in a draw (phase ${d.phase}, winner ${d.winner}, timed out ${d.timedOut})`);
  }

  // 7. Reduce Motion: striking a rock hard shakes the screen, unless the
  // system's Reduce Motion setting is on. The setting is followed live.
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const p = await page({ width: 390, height: 780 }, '&seed=42', null, { reducedMotion });
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    let d = await dbg(p);
    const reduce = reducedMotion === 'reduce';
    check(d.motion.reduced === reduce, `${reducedMotion}: renderer's Reduce Motion is ${reduce} (got ${d.motion.reduced})`);
    // Blue 25 m from the nearest rock, heading straight at it at 8 m/s (16 kts): a strike that costs crew.
    const me = d.ships[0];
    const rock = d.rocks.reduce((a, r) => (Math.hypot(r.x - me.x, r.y - me.y) < Math.hypot(a.x - me.x, a.y - me.y) ? r : a));
    const ang = Math.random() * Math.PI * 2;
    const x = rock.x - Math.cos(ang) * 25, y = rock.y - Math.sin(ang) * 25;
    const heading = Math.round(ang / (2 * Math.PI) * 65536) & 65535;
    await p.evaluate(([x, y, heading, vx, vy]) => woodenShipsDebugSet(0, { x, y, heading, vx, vy, rudder: 0 }), [x, y, heading, Math.cos(ang) * 8, Math.sin(ang) * 8]);
    const struck = await p.waitForFunction(() => woodenShipsDebug().rockCrew[0] > 0, null, { timeout: 5000 }).then(() => true, () => false);
    await p.waitForTimeout(300);
    d = await dbg(p);
    check(struck, `${reducedMotion}: blue strikes the rock and loses crew (lost ${d.rockCrew[0]})`);
    check(reduce ? d.motion.planksLaid > 0 && d.motion.planksFlown === 0 : d.motion.planksFlown > 0 && d.motion.planksLaid === 0,
      `${reducedMotion}: planks ${reduce ? 'are laid on the water, none fly' : 'fly'} (${d.motion.planksFlown} flew, ${d.motion.planksLaid} laid)`);
    if (reduce) check(d.motion.shook === 0, `reduce: the screen doesn't shake (${d.motion.shook} frames shaken)`);
    else check(d.motion.shook > 0, `no-preference: the screen shakes (${d.motion.shook} frames shaken)`);
    await p.emulateMedia({ reducedMotion: reduce ? 'no-preference' : 'reduce' });
    // the change event arrives asynchronously
    const followed = await p.waitForFunction((want) => woodenShipsDebug().motion.reduced === want, !reduce, { timeout: 2000 }).then(() => true, () => false);
    d = await dbg(p);
    check(followed, `${reducedMotion}: changing the setting mid-game is followed (now ${d.motion.reduced})`);
  }

  // 8. The end screen's Settings button (after a draw, the quickest ending),
  // in portrait and on a short landscape screen, and ☰ → Back there.
  for (const vp of [{ width: 390, height: 780 }, { width: 844, height: 390 }]) {
    const tag = `${vp.width}x${vp.height}`;
    const p = await page(vp, '&seed=4');
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    check(await p.isHidden('#over-settings'), `${tag}: no Settings button during play`);
    await p.evaluate(() => woodenShipsDebugGame({ lastHit: woodenShipsDebug().tick - 30 * 120 }));
    await p.waitForFunction(() => woodenShipsDebug().phase === 'over', null, { timeout: 8000 });
    check(await p.isHidden('#over-settings'), `${tag}: Settings button waits before showing`);
    await p.waitForSelector('#over-settings', { state: 'visible', timeout: 3000 });
    const box = await p.locator('#over-settings').boundingBox();
    const d = await dbg(p);
    const st = d.overlayBox;
    check(box.y >= st.bottom || box.x >= st.right, `${tag}: Settings button is clear of the stats (button at ${Math.round(box.x)},${Math.round(box.y)}; stats end at x ${Math.round(st.right)}, y ${Math.round(st.bottom)})`);
    // Nearest point of the button to each control's centre, against the control's reach (the wheel's handles stick out past its rim).
    const clear = (c, reach) => Math.hypot(Math.max(box.x - c.x, 0, c.x - box.x - box.width), Math.max(box.y - c.y, 0, c.y - box.y - box.height)) >= reach;
    check(clear(d.wheel, d.wheel.r * 1.2) && d.buttons.every((b) => clear(b, b.r)), `${tag}: Settings button is clear of the wheel and fire buttons`);
    check(box.x >= 0 && box.x + box.width <= vp.width, `${tag}: Settings button is on screen`);
    // The game's length, in minutes and seconds once there's a minute (119.6 s rounds up to 2m 00s, not 1m 60s).
    const lengths = await p.evaluate(() => [45, 60, 119.6, 125].map((s) => {
      woodenShipsDebugGame({ ending: Math.round(s * 30) });
      return woodenShipsDebug().overlay.sub.match(/(?:\d+m )?\d+s(?= · tap)/)?.[0];
    }).join());
    check(lengths === '45s,1m 00s,2m 00s,2m 05s', `${tag}: the end screen gives the game's length in minutes and seconds (${lengths})`);
    await p.screenshot({ path: `/tmp/wooden-ships-end-${tag}.png` });

    await p.click('#over-settings');
    check(await p.isVisible('#settings[open]'), `${tag}: Settings button opens Settings`);
    check((await dbg(p)).phase === 'over', `${tag}: opening Settings didn't start a game`);
    await p.click('#settings-form button[value=cancel]');
    check(!(await p.isVisible('#settings[open]')) && (await dbg(p)).phase === 'over', `${tag}: Cancel goes back to the end screen`);

    await p.click('#btn-menu');
    check(await p.isHidden('#pause-resume') && await p.isVisible('#pause-back'), `${tag}: ☰ on the end screen offers Back, not Resume`);
    await p.click('#pause-back');
    check(!(await p.isVisible('#pause[open]')) && (await dbg(p)).phase === 'over', `${tag}: Back closes the menu and leaves the end screen`);

    await p.click('#over-settings');
    await p.click('#settings-form button[value=apply]');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'countdown' || woodenShipsDebug().phase === 'play', null, { timeout: 3000 });
    check(await p.isHidden('#over-settings'), `${tag}: New game from Settings starts a game and hides the button`);
  }

  // 9. During play ☰ offers Resume and no Back; in the online lobby, Back.
  {
    const p = await page({ width: 390, height: 780 }, '&seed=3');
    await p.click('#start-new');
    await p.waitForFunction(() => woodenShipsDebug().phase === 'play', null, { timeout: 6000 });
    await p.click('#btn-menu');
    check(await p.isVisible('#pause-resume') && await p.isHidden('#pause-back'), 'during play ☰ offers Resume, not Back');
    await p.click('#pause-resume');

    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const q = await ctx.newPage();
    q.on('pageerror', (e) => errors.push(e.message));
    await q.goto(`${BASE}?debug&room=BACK&host&relay=bc`);
    await q.waitForFunction(() => typeof woodenShipsDebug === 'function' && woodenShipsDebug().status === 'lobby');
    await q.click('#btn-menu');
    check(await q.isVisible('#pause-back'), 'in the online lobby ☰ offers Back');
    await q.click('#pause-back');
    check(!(await q.isVisible('#pause[open]')) && (await q.evaluate(() => woodenShipsDebug().status)) === 'lobby', 'Back closes the menu and stays in the lobby');
    check(await q.isHidden('#over-settings'), 'no Settings button online');
  }

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  if (failures.length) { console.log(`\n${failures.length} failed`); process.exit(1); }
  console.log('\nall passed');
})();
