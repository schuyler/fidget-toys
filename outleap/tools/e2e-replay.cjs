// Plays whole Outleap games, offline and online between two tabs, and watches
// them again from the end screen: the replay shows everything, ends as the
// game did, seeks, pauses, and gives the end screen back.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions). No relay.
// Usage: node outleap/tools/e2e-replay.cjs [dir for screenshots]
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/outleap/';
const shots = process.argv[2];
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const small = () => localStorage.setItem('outleap-settings-v1', JSON.stringify({ level: 'easy', galaxy: 'small', clock: 'off' }));
  const context = async (viewport) => { const c = await browser.newContext({ viewport }); await c.addInitScript(small); return c; };
  const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); };
  const until = (p, fn, arg, timeout = 15000) => p.waitForFunction(fn, arg, { timeout });
  const replay = (p) => p.evaluate(() => window.outleapDebug.replay);
  /** Play this tab's seat with a CPU until the game is over. */
  const finish = (p) => p.evaluate(async () => {
    const d = window.outleapDebug;
    while (d.game.winner < 0) {
      if (d.game.current === d.you && !d.busy) d.auto();
      await new Promise((r) => setTimeout(r, 2));
    }
  });
  const over = (p) => p.waitForSelector('#over[open]', { timeout: 10000 });
  /** Tap the timeline this far along. */
  const seek = async (p, at) => {
    const b = await p.locator('#replay-graph').boundingBox();
    await p.mouse.click(b.x + Math.min(b.width - 0.5, b.width * at), b.y + b.height / 2);
  };
  const shot = (p, name) => shots && p.screenshot({ path: `${shots}/${name}.png` });

  const offline = async (viewport) => {
    const tag = `${viewport.width}x${viewport.height}`;
    const ctx = await context(viewport);
    const p = await ctx.newPage();
    watch(p);
    await p.goto(`${BASE}?debug&fast`);
    await p.click('#start-new');
    await finish(p);
    await over(p);
    await shot(p, `over-${tag}`);
    const hash = await p.evaluate(() => window.outleapDebug.hash());
    const title = await p.textContent('#over-title');
    await p.click('#over-replay');
    await until(p, () => window.outleapDebug.replay?.at > 3);
    let r = await replay(p);
    check(r.playing && r.all && !(await p.isVisible('#over')) && !(await p.isVisible('#bar')), `${tag}: Watch replay plays from the start, with nothing hidden`);
    check((await p.textContent('#toast')) === '', `${tag}: without the game's last messages over it`);
    const bar = await p.locator('#replay').boundingBox();
    check(bar.x >= 0 && bar.x + bar.width <= viewport.width && bar.y + bar.height <= viewport.height, `${tag}: its controls are on the screen`);
    check(/^Round \d+$/.test(await p.textContent('#hud-turn')), `${tag}: the top bar counts rounds`);
    await shot(p, `replay-start-${tag}`);

    // A tap on the galaxy pauses; another goes on.
    await p.mouse.click(viewport.width / 2, viewport.height / 2);
    r = await replay(p);
    await p.waitForTimeout(600);
    check(!r.playing && (await replay(p)).at === r.at && !(await p.isVisible('#panel')), `${tag}: a tap pauses it, and opens no panel`);
    await p.keyboard.press('n');
    check(!(await p.isVisible('#panel')), `${tag}: the game's keys do nothing`);
    await p.mouse.click(viewport.width / 2, viewport.height / 2);
    await until(p, (at) => window.outleapDebug.replay.at > at, r.at);

    // The menu and the compare card hold it, and closing them lets it go on.
    for (const [open, close] of [['#btn-menu', '#pause-resume'], ['#civ-you', '#compare button']]) {
      await p.click(open);
      check(!(await replay(p)).playing, `${tag}: ${open} holds it`);
      await p.click(close);
      await until(p, () => window.outleapDebug.replay.playing);
    }

    await seek(p, 0.5);
    await until(p, () => Math.abs(window.outleapDebug.replay.at / window.outleapDebug.replay.length - 0.5) < 0.1);
    await shot(p, `replay-middle-${tag}`);
    await seek(p, 1);
    await until(p, () => window.outleapDebug.replay.at === window.outleapDebug.replay.length && !window.outleapDebug.replay.playing);
    r = await replay(p);
    check(r.hash === hash && (await p.textContent('#hud-turn')) === 'Game over', `${tag}: it ends as the game did, and stops there`);
    await shot(p, `replay-end-${tag}`);
    await p.click('#replay-play');
    await until(p, () => window.outleapDebug.replay.playing && window.outleapDebug.replay.at < 40);
    check(true, `${tag}: play at the end starts over`);

    await p.keyboard.press('Escape');
    check(await p.isVisible('#over') && !(await p.isVisible('#pause')) && !(await p.isVisible('#replay')) && (await replay(p)) === null, `${tag}: Escape goes back to the end screen`);
    const after = await p.evaluate(() => ({ hash: window.outleapDebug.hash(), all: window.outleapDebug.renderer.replaying }));
    check(after.hash === hash && !after.all && (await p.textContent('#over-title')) === title, `${tag}: with the finished game as it was, seen as before`);
    await p.click('#over-replay');
    await p.click('#replay-close');
    check(await p.isVisible('#over'), `${tag}: so does the close button`);

    // New game: from the end screen, and from the menu over a replay.
    await p.click('#over-replay');
    await p.click('#btn-menu');
    await p.click('#pause-new');
    const fresh = await p.evaluate(() => ({ turn: window.outleapDebug.game.turn, replay: window.outleapDebug.replay, all: window.outleapDebug.renderer.replaying }));
    check(fresh.turn === 0 && fresh.replay === null && !fresh.all && await p.isVisible('#bar'), `${tag}: New game from the menu ends the replay`);
    await finish(p);
    await over(p);
    await p.click('#over-new');
    check(!(await p.isVisible('#over')) && await p.evaluate(() => window.outleapDebug.game.turn === 0), `${tag}: New game on the end screen starts one`);
    await ctx.close();
  };

  const online = async () => {
    const ctx = await context({ width: 390, height: 844 });
    const [host, guest] = [await ctx.newPage(), await ctx.newPage()];
    watch(host); watch(guest);
    const room = `${BASE}?room=R${Math.floor(Math.random() * 1000)}&debug&fast&relay=bc`;
    await host.goto(`${room}&host`);
    await host.waitForFunction(() => !!window.outleapDebug);
    await guest.goto(room);
    const both = (fn) => Promise.all([host, guest].map(fn));
    await both((p) => until(p, () => window.outleapDebug?.net?.status === 'playing'));
    await both(finish);
    await both(over);
    const hash = await guest.evaluate(() => window.outleapDebug.hash());
    await both((p) => p.click('#over-replay'));
    await both((p) => seek(p, 1));
    await both((p) => until(p, () => window.outleapDebug.replay.at === window.outleapDebug.replay.length));
    const [a, b] = await both(replay);
    check(a.hash === hash && b.hash === hash, 'online: both devices replay the same game to its end');

    // The host leaves its replay and asks for a rematch; the guest, still watching, gets the end screen back.
    await seek(guest, 0.2);
    await host.click('#replay-close');
    await host.click('#over-new');
    await until(guest, () => window.outleapDebug.over?.button === 'Accept');
    check((await replay(guest)) === null && await guest.isVisible('#over'), 'online: a rematch ask brings the end screen back');
    await host.click('#over-replay'); // the asker can watch while it waits
    await guest.click('#over-new');
    await both((p) => until(p, () => window.outleapDebug.net?.gameNo === 2));
    const s = await both((p) => p.evaluate(() => ({ replay: window.outleapDebug.replay, turn: window.outleapDebug.game.turn, hash: window.outleapDebug.hash() })));
    check(s.every((x) => x.replay === null && x.turn === 0) && s[0].hash === s[1].hash && !(await host.isVisible('#replay')), 'online: an accepted rematch starts over the replay');
    await ctx.close();
  };

  const results = await Promise.allSettled([offline({ width: 390, height: 844 }), offline({ width: 844, height: 390 }), offline({ width: 1280, height: 720 }), online()]);
  for (const r of results) if (r.status === 'rejected') check(false, String(r.reason));
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  await browser.close();
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
