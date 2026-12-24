// Checks the replay on Dot Swarm's end screen: against the CPU both ways up
// (playing, pausing, the timeline, closing), and online (a rematch asked for
// while the other player watches, an opponent who leaves, a lost connection).
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// npm install (it starts a relay of its own, on port 8799), and Playwright
// (preinstalled in Claude Code cloud sessions).
// Usage: node dot-swarm/tools/e2e-replay.cjs   (SHOTS=<dir> also saves screenshots)
const { chromium } = require('playwright');
const path = require('path');
const { spawn } = require('child_process');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/dot-swarm/';
const RELAY_PORT = '8799';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const state = (p) => p.evaluate(() => dotSwarmDebug());
const until = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 15000 });
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
/** Set the timeline as the keyboard would, and wait for the replay to get there. */
const seek = async (p, tick) => {
  await p.evaluate((t) => { const el = document.getElementById('replay-at'); el.value = String(t); el.dispatchEvent(new Event('input', { bubbles: true })); }, tick);
  await until(p, () => !dotSwarmDebug().replay.seeking);
};
const end = async (p) => { await until(p, () => dotSwarmDebug().phase === 'over'); await p.waitForSelector('#over-replay', { state: 'visible' }); };

(async () => {
  const browser = await chromium.launch();
  const relay = spawn(process.execPath, [path.join(__dirname, '../../multiplayer/server.js')], { env: { ...process.env, PORT: RELAY_PORT }, stdio: 'ignore' });
  process.on('exit', () => relay.kill());
  process.on('unhandledRejection', (e) => { console.log(`FAIL ${e}`); process.exit(1); });
  const errors = [];
  const watch = (p) => p.on('pageerror', (e) => errors.push(e.message));

  const offline = async (viewport) => {
    const tag = `${viewport.width}x${viewport.height}`;
    const ctx = await browser.newContext({ viewport });
    const p = await ctx.newPage();
    watch(p);
    await p.goto(`${BASE}?debug`);
    await p.evaluate(() => localStorage.setItem('dot-swarm-settings-v2', JSON.stringify({ targets: '3', speed: 'fast' })));
    await p.reload();
    await p.click('#start-new');
    await until(p, () => dotSwarmDebug().phase === 'play');
    const b0 = (await state(p)).board;
    await p.mouse.click(b0.x + b0.w * 0.4, b0.y + b0.h * 0.5); // a second target, so the replay has a human input to repeat
    await until(p, () => dotSwarmDebug().tick >= 90);
    const live = await state(p);
    check(live.markersFor.every((m) => m === 0), `${tag}: in play only your own markers are drawn`);
    await p.evaluate(() => dotSwarmDebugEnd(0));
    await end(p);
    const over = await state(p);
    await shot(p, `over-${tag}`);
    /** How many of the board's pixels are faintly reddish: red's trails, dimmed by the end screen. */
    const glow = () => p.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const c = document.getElementById('game'), b = dotSwarmDebug().board, d = c.width / innerWidth;
      const px = c.getContext('2d').getImageData(b.x * d, b.y * d, b.w * d, b.h * d).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] - px[i + 1] > 5) sum++;
      return sum;
    });
    const lit = await glow();

    await p.click('#over-replay');
    await until(p, () => dotSwarmDebug().replay?.tick > 5);
    let s = await state(p);
    check(s.phase === 'replay' && s.replay.playing && s.overlay === null, `${tag}: Watch replay plays, with nothing over the board`);
    check(s.markersFor.includes(0) && s.markersFor.includes(1), `${tag}: the replay draws both sides' markers`);
    check(await p.isHidden('#over-buttons'), `${tag}: the end screen's buttons are gone`);
    const bar = await p.locator('#replay').boundingBox();
    const menu = await p.locator('#btn-menu').boundingBox();
    check(s.board.y + s.board.h <= bar.y, `${tag}: the board ends (${Math.round(s.board.y + s.board.h)}) above the controls (${Math.round(bar.y)})`);
    check(bar.y + bar.height <= menu.y || menu.y + menu.height <= bar.y, `${tag}: the controls are clear of the menu button`);
    check(bar.y + bar.height <= viewport.height && bar.x >= 0 && bar.x + bar.width <= viewport.width, `${tag}: the controls are on screen`);

    await p.mouse.click(s.board.x + s.board.w / 2, s.board.y + s.board.h / 2);
    const paused = await state(p);
    await p.waitForTimeout(400);
    s = await state(p);
    check(!s.replay.playing && s.replay.tick === paused.replay.tick, `${tag}: a tap on the board pauses`);

    await seek(p, over.tick);
    s = await state(p);
    check(s.hash === over.hash, `${tag}: the end of the replay is the game as it ended`);
    await shot(p, `replay-${tag}`);
    await seek(p, 60);
    const h60 = (await state(p)).hash;
    await seek(p, 20);
    await seek(p, 60);
    s = await state(p);
    check(s.tick === 60 && s.hash === h60, `${tag}: going back and forward again gives the same moment`);

    // A tap on the timeline goes there; seeking allocates no canvases (iOS limits their memory).
    const t = await p.locator('#replay-timeline').boundingBox();
    await p.evaluate(() => { const make = document.createElement; window.made = 0; document.createElement = function (n) { if (n === 'canvas') window.made++; return make.call(this, n); }; });
    await p.mouse.click(t.x + t.width * 0.5, t.y + 20);
    await until(p, () => !dotSwarmDebug().replay.seeking);
    s = await state(p);
    check(Math.abs(s.replay.tick - over.tick / 2) <= 2, `${tag}: a tap halfway along goes halfway (tick ${s.replay.tick} of ${over.tick})`);
    const clicked = s.replay.tick;
    await p.keyboard.press('ArrowLeft');
    await until(p, (n) => dotSwarmDebug().replay.tick === n - 1, clicked);
    check(true, `${tag}: then an arrow key steps from there`);

    // A real drag along the timeline, back to near the start: playback waits for the release.
    await p.click('#replay-play');
    await p.mouse.move(t.x + t.width * 0.6, t.y + 20);
    await p.mouse.down();
    await p.mouse.move(t.x + t.width * 0.25, t.y + 20, { steps: 8 });
    await until(p, () => !dotSwarmDebug().replay.seeking);
    const held = await state(p);
    await p.waitForTimeout(300);
    s = await state(p);
    check(held.replay.tick < over.tick * 0.4 && s.replay.tick === held.replay.tick, `${tag}: dragging the timeline goes there and holds (tick ${s.replay.tick} of ${over.tick})`);
    check(await p.evaluate(() => window.made) === 0, `${tag}: seeking makes no new canvases`);
    await p.mouse.up();
    await until(p, (n) => dotSwarmDebug().replay.tick > n, held.replay.tick);
    await until(p, () => !dotSwarmDebug().replay.playing);
    s = await state(p);
    check(s.phase === 'replay' && s.replay.tick === s.replay.length && s.hash === over.hash, `${tag}: it plays on to the end and stops there`);
    await p.click('#replay-play');
    await until(p, () => dotSwarmDebug().replay.playing && dotSwarmDebug().replay.tick < 60);
    check(true, `${tag}: play at the end starts over`);

    // Turning the phone doesn't stop it.
    await p.setViewportSize({ width: viewport.height, height: viewport.width });
    const before = (await state(p)).replay.tick;
    await until(p, (n) => dotSwarmDebug().replay.tick > n, before);
    s = await state(p);
    const turned = await p.locator('#replay').boundingBox();
    check(s.overlay === null && s.board.y + s.board.h <= turned.y, `${tag}: turned, it plays on above its controls`);
    await p.setViewportSize(viewport);

    // The menu pauses it and Back returns to it.
    await p.click('#btn-menu');
    check(await p.isVisible('#pause-back') && await p.isHidden('#pause-resume') && !(await state(p)).replay.playing, `${tag}: ☰ pauses the replay and offers Back`);
    await p.click('#pause-back');
    check((await state(p)).phase === 'replay', `${tag}: Back returns to the replay`);

    // Escape and the close button: back to the same end screen, and the tap that closed it starts nothing.
    await p.keyboard.press('Escape');
    s = await state(p);
    check(s.phase === 'over' && s.hash === over.hash && s.overlay.lines[0] === over.overlay.lines[0] && !(await p.isVisible('#pause[open]')), `${tag}: Escape goes back to the end screen, not the menu`);
    const relit = await glow();
    check(relit > lit * 0.9, `${tag}: with its glow (${lit} glowing pixels, then ${relit})`);
    check(JSON.stringify(s.board) === JSON.stringify(over.board), `${tag}: the board is back where it was`);
    await p.waitForSelector('#over-replay', { state: 'visible' });
    await p.click('#over-replay');
    const x = await p.locator('#replay-close').boundingBox();
    await p.mouse.dblclick(x.x + x.width / 2, x.y + x.height / 2);
    s = await state(p);
    check(s.phase === 'over', `${tag}: a double tap on close stays on the end screen`);
    await p.waitForSelector('#over-replay', { state: 'visible' });
    await p.click('#over-replay');
    await p.click('#btn-menu');
    await p.click('#pause-new');
    s = await state(p);
    check(s.phase === 'countdown' && s.replay === null && await p.isHidden('#replay'), `${tag}: New game from the menu ends the replay`);
    await ctx.close();
  };

  const online = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const [host, guest] = [await ctx.newPage(), await ctx.newPage()];
    watch(host); watch(guest);
    const link = `${BASE}?room=R${Math.floor(Math.random() * 1000)}&debug&relay=${encodeURIComponent(`ws://127.0.0.1:${RELAY_PORT}`)}`;
    await host.goto(`${link}&host`);
    await host.waitForTimeout(500);
    await guest.goto(link);
    const both = (fn) => Promise.all([host, guest].map(fn));
    const play = async (ticks) => {
      await both((p) => until(p, (n) => dotSwarmDebug().phase === 'play' && dotSwarmDebug().tick >= n, ticks));
      await both((p) => p.evaluate(() => dotSwarmDebugEnd(0)));
      await both(end);
    };
    await both((p) => until(p, () => dotSwarmDebug().phase === 'play'));
    await both((p) => p.mouse.click(120, 400)); // each moves their target
    await play(40);
    check(await guest.isHidden('#over-settings'), 'online: no Settings on the guest\'s end screen');
    const over = await state(guest);
    await guest.click('#over-replay');
    await seek(guest, over.tick);
    let s = await state(guest);
    check(s.hash === over.hash && s.markersFor.includes(0) && s.markersFor.includes(1), 'online: the replay ends as the game did, showing both sides');
    await shot(guest, 'replay-online-guest');

    // The host asks for a rematch while the guest watches; the guest is told, and it's still there after.
    await host.mouse.click(195, 100);
    await until(guest, () => document.getElementById('toast').textContent.includes('wants a rematch'));
    check((await state(guest)).phase === 'replay', "online: a rematch ask doesn't stop the replay");
    await guest.click('#replay-close');
    check((await state(guest)).overlay.sub.includes('your opponent wants a rematch'), 'online: the ask is on the end screen after the replay');
    await guest.waitForSelector('#over-replay', { state: 'visible' });
    // The host watches while it waits; the guest accepting starts the new game over it.
    await host.click('#over-replay');
    await guest.mouse.click(195, 100);
    await both((p) => until(p, () => dotSwarmDebug().winner < 0 && ['countdown', 'play'].includes(dotSwarmDebug().phase)));
    check(await host.isHidden('#replay') && (await state(host)).replay === null, 'online: an accepted rematch starts over the replay');

    // The opponent leaves while the host watches.
    await play(20);
    const watched = await state(host);
    await host.click('#over-replay');
    await until(host, () => dotSwarmDebug().replay?.tick > 0);
    await guest.click('#btn-menu');
    await guest.click('#pause-leave');
    await until(host, () => dotSwarmDebug().status === 'left');
    s = await state(host);
    check(s.phase === 'replay' && s.overlay === null, 'online: an opponent leaving leaves the replay alone');
    await host.click('#replay-close');
    s = await state(host);
    check(s.overlay.lines[0] === 'VICTORY!' && s.overlay.sub.includes('your opponent left'), `online: the result stays, and says they left (${s.overlay.sub})`);
    await host.waitForSelector('#over-replay', { state: 'visible' });
    await shot(host, 'over-left');
    await host.click('#over-replay');
    await until(host, () => dotSwarmDebug().replay?.tick > 0);
    await seek(host, watched.tick);
    check((await state(host)).hash === watched.hash, 'online: the replay can still be watched after they leave');
    await host.click('#replay-close');
    await host.waitForSelector('#over-replay', { state: 'visible' });
    await host.mouse.click(195, 100);
    check(await host.isVisible('#start[open]'), 'online: then a tap goes to the menu');

    // The opponent leaves while the host has Settings open: they're kept, and nothing starts.
    await host.goto(`${link}&host`.replace('&debug', 'S&debug'));
    await host.waitForTimeout(500);
    await guest.goto(link.replace('&debug', 'S&debug'));
    await play(20);
    await host.click('#over-settings');
    await guest.click('#btn-menu');
    await guest.click('#pause-leave');
    await until(host, () => dotSwarmDebug().status === 'left');
    await host.click('#settings label:has(input[name=size][value=small])');
    await host.click('#settings button[value=apply]');
    s = await state(host);
    const size = await host.evaluate(() => JSON.parse(localStorage.getItem('dot-swarm-settings-v2')).size);
    check(s.phase === 'over' && s.overlay.sub.includes('your opponent left') && size === 'small', 'online: they leave while Settings is open: the settings are kept and no game starts');
    await until(host, () => document.getElementById('over-settings').hidden);
    check(true, 'online: and Settings goes from the end screen');

    // The connection drops while the host watches another game's replay.
    await host.goto(`${link}&host`.replace('&debug', 'X&debug'));
    await host.waitForTimeout(500);
    await guest.goto(link.replace('&debug', 'X&debug'));
    await play(20);
    await host.click('#over-replay');
    relay.kill();
    await until(host, () => dotSwarmDebug().status === 'lost');
    check((await state(host)).phase === 'replay', 'online: a lost connection leaves the replay alone');
    await host.click('#replay-close');
    check((await state(host)).overlay.sub.includes('connection lost'), 'online: the end screen says the connection was lost');
    await guest.waitForSelector('#over-replay', { state: 'visible' });
    check((await state(guest)).overlay.lines[0] === 'DEFEAT!', "online: a lost connection doesn't replace the result");
    await ctx.close();
  };

  await Promise.all([offline({ width: 390, height: 780 }), offline({ width: 844, height: 390 }), online()]);
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  await browser.close();
  console.log(failures.length ? 'FAIL' : 'PASS');
  process.exit(failures.length ? 1 : 0);
})();
