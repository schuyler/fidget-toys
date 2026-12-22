// Checks the replay on Wooden Ships' end screen: against the CPU both ways up
// (the map, playing, pausing, the timeline, closing), and online (both
// players' views, the next match starting over a replay, an opponent who
// leaves, a lost connection).
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1),
// npm install (it starts a relay of its own, on port 8798), and Playwright
// (preinstalled in Claude Code cloud sessions).
// Usage: node wooden-ships/tools/e2e-replay.cjs   (SHOTS=<dir> also saves screenshots)
const { chromium } = require('playwright');
const path = require('path');
const { spawn } = require('child_process');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/wooden-ships/';
const RELAY_PORT = '8798';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const state = (p) => p.evaluate(() => woodenShipsDebug());
const until = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 15000 });
const ready = (p) => until(p, () => typeof woodenShipsDebug === 'function');
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, `ws-${name}.png`) }); };
/** Set the timeline as the keyboard would, and wait for the replay to get there. */
const seek = async (p, tick) => {
  await p.evaluate((t) => { const el = document.getElementById('replay-at'); el.value = String(t); el.dispatchEvent(new Event('input', { bubbles: true })); }, tick);
  await until(p, () => !woodenShipsDebug().replay.seeking);
};
/**
 * End the match as a draw for want of a hit, the quickest way. That changes the game behind the
 * recording's back, so a replay is only the same match up to here: returns [match tick, hash] just before.
 */
const endMatch = async (pages, began) => {
  const at = Math.max(...await Promise.all(pages.map(async (p) => (await state(p)).tick))) + 20;
  await Promise.all(pages.map((p) => p.evaluate((tick) => woodenShipsDebugAt({ tick, game: { lastHit: tick - 30 * 120 } }), at)));
  await Promise.all(pages.map((p) => until(p, (t) => woodenShipsDebug().hashes[t], at)));
  const hashes = await Promise.all(pages.map(async (p) => (await state(p)).hashes[at]));
  await Promise.all(pages.map(async (p) => { await until(p, () => woodenShipsDebug().phase === 'over'); await p.waitForSelector('#over-replay', { state: 'visible' }); }));
  return { tick: at - began, hash: hashes[0] };
};
/** How many pixels of the canvas are each side's color: the crew meters, and the tracks. */
const painted = (p) => p.evaluate(async () => {
  const { COLORS } = await import('./src/render.js');
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const c = document.getElementById('game'), px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  return COLORS.players.map((hex) => {
    const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] === r && px[i + 1] === g && px[i + 2] === b) n++;
    return n;
  });
});
/** The middle of the fight is in the middle of the map's area. */
const centred = (s) => Math.hypot(s.replay.boxAt.x - s.view.map.cx, s.replay.boxAt.y - s.view.map.cy) < 1;
const inside = (s, m) => s.x >= m.cx - m.w / 2 - 1 && s.x <= m.cx + m.w / 2 + 1 && s.y >= m.cy - m.h / 2 - 1 && s.y <= m.cy + m.h / 2 + 1;

(async () => {
  const browser = await chromium.launch();
  const relay = spawn(process.execPath, [path.join(__dirname, '../../multiplayer/server.js')], { env: { ...process.env, PORT: RELAY_PORT }, stdio: 'ignore' });
  process.on('exit', () => relay.kill());
  process.on('unhandledRejection', (e) => { console.log(`FAIL ${e}`); process.exit(1); });
  const errors = [];
  const watch = (p) => p.on('pageerror', (e) => errors.push(e.message));

  const offline = async (viewport, extra = '') => {
    const tag = `${viewport.width}x${viewport.height}${extra}`;
    const ctx = await browser.newContext({ viewport });
    const p = await ctx.newPage();
    watch(p);
    await p.goto(`${BASE}?debug&seed=4${extra}`);
    await ready(p);
    await p.click('#start-new');
    await until(p, () => woodenShipsDebug().phase === 'play');
    await p.keyboard.down('ArrowRight'); // some steering and a broadside to repeat
    await p.waitForTimeout(700);
    await p.keyboard.press('x');
    await p.keyboard.up('ArrowRight');
    await until(p, () => woodenShipsDebug().tick >= 150);
    const mark = await endMatch([p], 0);
    const over = await state(p);
    await shot(p, `over-${tag}`);

    // Where the buttons are: on screen, clear of the stats, the wheel and the guns.
    const row = await p.locator('#over-buttons').boundingBox();
    const st = over.overlayBox;
    const clear = (c, reach) => Math.hypot(Math.max(row.x - c.x, 0, c.x - row.x - row.width), Math.max(row.y - c.y, 0, c.y - row.y - row.height)) >= reach;
    check(row.x >= 0 && row.y >= 0 && row.x + row.width <= viewport.width && row.y + row.height <= viewport.height, `${tag}: the end screen's buttons are on screen`);
    check(row.y >= st.bottom || row.x >= st.right, `${tag}: they're clear of the stats`);
    check(clear(over.wheel, over.wheel.r * 1.2) && over.buttons.every((b) => clear(b, b.r)), `${tag}: and of the wheel and fire buttons`);

    // Space on the focused button presses it, rather than sailing again.
    await p.focus('#over-replay');
    await p.keyboard.press(' ');
    await until(p, () => woodenShipsDebug().replay?.tick > 5);
    let s = await state(p);
    check(s.phase === 'replay' && s.replay.playing && s.winner === over.winner, `${tag}: Watch replay plays`);
    const bar = await p.locator('#replay').boundingBox();
    const m = s.view.map;
    check(m.cy + m.h / 2 <= bar.y && bar.y + bar.height <= viewport.height, `${tag}: the map ends (${Math.round(m.cy + m.h / 2)}) above the controls (${Math.round(bar.y)})`);
    check(s.view.up === false && s.view.arrow === null, `${tag}: it's a map, with no enemy arrow`);

    // A tap on the sea pauses.
    await p.mouse.click(viewport.width / 2, viewport.height / 2);
    const paused = await state(p);
    await p.waitForTimeout(300);
    s = await state(p);
    check(!s.replay.playing && s.replay.tick === paused.replay.tick, `${tag}: a tap on the sea pauses`);

    // The whole fight is on the map, and the camera is still.
    const fits = s.replay.box.w <= s.view.w * m.w / viewport.width && s.replay.box.h <= s.view.h * m.h / viewport.height;
    const views = [];
    for (const t of [0, Math.floor(s.replay.length / 2), s.replay.length]) {
      await seek(p, t);
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const v = await p.evaluate(() => { const d = woodenShipsDebug(); return { view: [d.view.x, d.view.y], hash: d.replay.hash }; });
      views.push(v.view.map((n) => n.toFixed(3)).join());
    }
    check(fits && new Set(views).size === 1, `${tag}: the fight (${Math.round(s.replay.box.w)}×${Math.round(s.replay.box.h)} m) fits, and the map stays still`);
    await shot(p, `replay-${tag}`);
    check(centred(await state(p)), `${tag}: with the fight in the middle`);
    const ended = await painted(p);
    await seek(p, 0);
    const began = await painted(p);
    check(ended.every((n, i) => n > began[i] + 30), `${tag}: both ships' tracks are drawn in their colors (${began} pixels at the start, ${ended} at the end)`);

    // The replay is the match that was played.
    await seek(p, mark.tick);
    check((await state(p)).replay.hash === mark.hash, `${tag}: at tick ${mark.tick} it's the match as it was`);
    await seek(p, 30);
    await seek(p, mark.tick);
    check((await state(p)).replay.hash === mark.hash, `${tag}: and again after going back`);

    // Keys and a drag on the timeline.
    const t = await p.locator('#replay-timeline').boundingBox();
    await p.mouse.click(t.x + t.width / 2, t.y + 20);
    await until(p, () => !woodenShipsDebug().replay.seeking);
    const mid = (await state(p)).replay.tick;
    check(Math.abs(mid - s.replay.length / 2) <= 3, `${tag}: a tap halfway along goes halfway (tick ${mid} of ${s.replay.length})`);
    await p.keyboard.press('ArrowLeft');
    await until(p, (n) => woodenShipsDebug().replay.tick === n - 1, mid);
    check(true, `${tag}: then an arrow key steps from there`);

    // Turning the phone fits the map again.
    await p.setViewportSize({ width: viewport.height, height: viewport.width });
    await p.click('#replay-play');
    await until(p, (n) => woodenShipsDebug().replay.tick > n, mid);
    s = await state(p);
    const turned = await p.locator('#replay').boundingBox();
    check(s.view.map.cy + s.view.map.h / 2 <= turned.y && s.view.map.w <= viewport.height, `${tag}: turned, the map fits again above its controls`);
    await p.setViewportSize(viewport);
    await until(p, () => !woodenShipsDebug().replay.playing);
    s = await state(p);
    check(s.phase === 'replay' && s.replay.tick === s.replay.length, `${tag}: it plays on to the end and stops there`);

    // The menu pauses it; Escape goes back to the same end screen.
    await p.click('#replay-play');
    await p.click('#btn-menu');
    check(await p.isVisible('#pause-back') && await p.isHidden('#pause-resume') && !(await state(p)).replay.playing, `${tag}: ☰ pauses the replay and offers Back`);
    await p.click('#pause-back');
    await p.keyboard.press('Escape');
    s = await state(p);
    check(s.phase === 'over' && s.hash === over.hash && s.overlay.sub === over.overlay.sub && s.view.map === null && !(await p.isVisible('#pause[open]')), `${tag}: Escape goes back to the end screen, not the menu`);
    check(s.view.w === over.view.w && s.view.up === over.view.up, `${tag}: with the view it had`);
    await p.waitForSelector('#over-replay', { state: 'visible' });
    await p.click('#over-replay');
    const x = await p.locator('#replay-close').boundingBox();
    await p.mouse.dblclick(x.x + x.width / 2, x.y + x.height / 2);
    check((await state(p)).phase === 'over', `${tag}: a double tap on close stays on the end screen`);
    await p.waitForSelector('#over-replay', { state: 'visible' });
    await p.click('#over-replay');
    await p.click('#btn-menu');
    await p.click('#pause-new');
    s = await state(p);
    check(s.phase === 'countdown' && s.replay === null && await p.isHidden('#replay'), `${tag}: New game from the menu ends the replay`);
    await ctx.close();
  };

  /** A fight too big for the map: the map follows the ships instead. */
  const sprawl = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const p = await ctx.newPage();
    watch(p);
    await p.goto(`${BASE}?debug&seed=4`);
    await ready(p);
    await p.click('#start-new');
    await until(p, () => woodenShipsDebug().phase === 'play');
    // Send blue 3 km off and back. The replay hasn't got that jump, only the track of it, so the map must follow the ships, not the track.
    const { tick, ships: [{ x, y }] } = await state(p);
    await p.evaluate(([t, X, Y]) => { woodenShipsDebugAt({ tick: t + 10, ships: { 0: { x: X + 3000, y: Y + 3000 } } }); woodenShipsDebugAt({ tick: t + 20, ships: { 0: { x: X, y: Y } } }); }, [tick, x, y]);
    await until(p, (t) => woodenShipsDebug().tick > t + 60, tick);
    await endMatch([p], 0);
    await p.click('#over-replay');
    await p.click('#replay-play');
    for (const at of [10, 120]) {
      await seek(p, at);
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const s = await state(p);
      const mid = [0, 1].map((k) => (s.screen[0][k ? 'y' : 'x'] + s.screen[1][k ? 'y' : 'x']) / 2);
      check(s.replay.box.w > 2900 && s.screen.every((q) => inside(q, s.view.map)) && Math.hypot(mid[0] - s.view.map.cx, mid[1] - s.view.map.cy) < 2, `a sprawling fight is followed: both ships on the map at tick ${at}`);
    }
    await ctx.close();
  };

  const online = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const [host, guest] = [await ctx.newPage(), await ctx.newPage()];
    watch(host); watch(guest);
    const both = (fn) => Promise.all([host, guest].map(fn));
    const link = `${BASE}?room=W${Math.floor(Math.random() * 1000)}&debug&relay=${encodeURIComponent(`ws://127.0.0.1:${RELAY_PORT}`)}`;
    await host.goto(`${link}&host&seed=4`);
    await ready(host);
    await guest.goto(link);
    await ready(guest);
    await both((p) => until(p, () => woodenShipsDebug().phase === 'play' && woodenShipsDebug().tick > 60));
    await endMatch([host, guest], 0);

    // The second match, which starts from the first one's end: the replay is of that one.
    await both((p) => p.mouse.click(195, 60));
    await both((p) => until(p, () => woodenShipsDebug().gameNo === 2 && woodenShipsDebug().phase === 'countdown'));
    const began = (await state(host)).tick;
    await both((p) => until(p, (t) => woodenShipsDebug().phase === 'play' && woodenShipsDebug().tick > t + 60, began));
    const mark = await endMatch([host, guest], began);
    check(await guest.isHidden('#over-settings'), 'online: no Settings on the end screen');
    await both(async (p) => { await p.click('#over-replay'); await p.click('#replay-play'); }); // paused, so it stays where it's sent
    await both((p) => seek(p, mark.tick));
    let [h, g] = await both(state);
    check(began > 0 && h.replay.hash === mark.hash && g.replay.hash === mark.hash, 'online: both replays are the second match as it was');
    check(g.view.flip && !h.view.flip && [...h.screen.map((s) => inside(s, h.view.map)), ...g.screen.map((s) => inside(s, g.view.map))].every(Boolean), "online: each side's map is their own way up, with both ships on it");
    check(centred(h) && centred(g), 'online: and the fight in the middle of it');
    await shot(guest, 'replay-guest');

    // A short phone: the button still fits on the screen.
    await guest.click('#replay-close');
    for (const [width, height] of [[375, 553], [320, 480], [568, 320]]) {
      await guest.setViewportSize({ width, height });
      await guest.waitForSelector('#over-replay', { state: 'visible' });
      await guest.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // placed for this size
      const b = await guest.locator('#over-buttons').boundingBox();
      const st = (await state(guest)).overlayBox;
      check(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height && (b.y >= st.bottom || b.x >= st.right), `online: Watch replay is on screen and off the stats at ${width}x${height} (${Math.round(b.x)},${Math.round(b.y)})`);
    }
    await guest.setViewportSize({ width: 390, height: 780 });
    await guest.click('#over-replay');

    // The guest is ready to sail again while the host watches; the host tapping starts the match.
    await guest.click('#replay-close');
    await guest.waitForSelector('#over-replay', { state: 'visible' });
    await guest.mouse.click(195, 60);
    await until(host, () => document.getElementById('replay-note').textContent !== '');
    check((await host.textContent('#replay-note')) === 'red is ready' && (await state(host)).phase === 'replay', "online: the host is told red is ready, and the replay goes on");
    await shot(host, 'replay-ready');
    await guest.click('#over-replay'); // and watches again while waiting
    await host.click('#replay-close');
    await host.waitForSelector('#over-replay', { state: 'visible' });
    await host.mouse.click(195, 60);
    await both((p) => until(p, () => woodenShipsDebug().gameNo === 3 && ['countdown', 'play'].includes(woodenShipsDebug().phase)));
    check(await guest.isHidden('#replay') && (await host.textContent('#replay-note')) === '' && (await state(guest)).replay === null, 'online: the next match starts over a replay');

    // The opponent leaves while the host watches.
    const third = (await state(host)).tick;
    await both((p) => until(p, (t) => woodenShipsDebug().phase === 'play' && woodenShipsDebug().tick > t + 20, third));
    [h, g] = await both(state);
    check(h.desync < 0 && g.desync < 0, 'online: and the two devices agree');
    await endMatch([host, guest], third);
    await host.click('#over-replay');
    await until(host, () => woodenShipsDebug().replay?.tick > 0);
    await guest.click('#btn-menu');
    await guest.click('#pause-leave');
    await until(host, () => woodenShipsDebug().status === 'left');
    check((await state(host)).phase === 'replay', 'online: an opponent leaving leaves the replay alone');
    await host.click('#replay-close');
    let s = await state(host);
    check(s.overlay.lines[0] === 'DRAW!' && s.overlay.sub.includes('red has left'), `online: the result stays, and says they left (${s.overlay.sub})`);
    await host.waitForSelector('#over-replay', { state: 'visible' });
    await shot(host, 'over-left');
    await host.mouse.click(195, 60);
    check(await host.isVisible('#start[open]'), 'online: then a tap goes to the menu');

    // The connection drops while the host watches another match's replay.
    const other = link.replace('&debug', 'X&debug');
    await host.goto(`${other}&host&seed=4`);
    await ready(host);
    await guest.goto(other);
    await ready(guest);
    await both((p) => until(p, () => woodenShipsDebug().phase === 'play' && woodenShipsDebug().tick > 20));
    await endMatch([host, guest], 0);
    await host.click('#over-replay');
    relay.kill();
    await both((p) => until(p, () => woodenShipsDebug().status === 'lost'));
    check((await state(host)).phase === 'replay', 'online: a lost connection leaves the replay alone');
    s = await state(guest);
    check(s.overlay.lines[0] === 'DRAW!' && s.overlay.sub.includes('connection lost'), "online: nor does it replace the result");
    await ctx.close();
  };

  await Promise.all([offline({ width: 390, height: 780 }), offline({ width: 844, height: 390 }, '&up=1'), sprawl(), online()]);
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  await browser.close();
  console.log(failures.length ? 'FAIL' : 'PASS');
  process.exit(failures.length ? 1 : 0);
})();
