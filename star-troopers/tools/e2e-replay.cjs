// Checks the end screen's Watch replay in Star Troopers: against the CPU (in
// portrait and landscape, and after a reload and Continue), and online between two tabs.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node star-troopers/tools/e2e-replay.cjs [screenshot-dir]
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/star-troopers/';
const shots = process.argv[2];
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => { p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); return p; };
  const dbg = (p) => p.evaluate(() => starTroopersDebug());
  const until = (p, fn, arg, timeout = 8000) => p.waitForFunction(fn, arg, { timeout });
  const shot = async (p, name) => { if (shots) await p.screenshot({ path: `${shots}/${name}.png` }); };
  /** Play until the end screen (or `stages` more stages). */
  const play = async (ps, stages = 99) => {
    const start = (await dbg(ps[0])).recorded;
    for (let i = 0; i < 1500; i++) {
      const s = await Promise.all(ps.map(dbg));
      if (s.every((x) => x.over) || (s[0].recorded >= start + stages && s[0].phase === 'plot')) return;
      for (const p of ps) await p.evaluate(() => starTroopersDebugPlay());
      await ps[0].waitForTimeout(20);
    }
    throw new Error('the game never ended');
  };
  /** Where on the timeline a stage is, and a press there. */
  const seek = async (p, stage) => {
    const b = await p.locator('#replay-graph').boundingBox(), n = (await dbg(p)).replay.length;
    await p.mouse.click(b.x + (b.width * stage) / n, b.y + b.height / 2);
    await until(p, (at) => starTroopersDebug().replay.at === at, stage);
  };

  // 1. Against the CPU.
  for (const [tag, viewport] of [['portrait', { width: 390, height: 780 }], ['landscape', { width: 844, height: 390 }]]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const p = watch(await ctx.newPage());
    await p.goto(`${BASE}?debug&drop=off&seed=12345&dice=5`);
    await p.click('#start-new');
    if (tag === 'portrait') { // a game picked up again after a reload is replayed whole
      await play([p], 3);
      await p.reload();
      await p.click('#start-continue');
      await until(p, () => starTroopersDebug().phase === 'plot');
      check((await dbg(p)).recorded === 3, `${tag}: Continue keeps the stages before the reload`);
    }
    await play([p]);
    const end = await dbg(p);
    await p.click('#over-log');
    const log = await p.textContent('#log-body');
    await p.click('#log button[value="back"]');
    await p.evaluate(() => document.getElementById('over').showModal());

    await p.click('#over-replay');
    await until(p, () => starTroopersDebug().replay);
    let s = await dbg(p);
    check(s.replay.at === 0 && s.replay.playing && s.replay.length === end.recorded && !s.over, `${tag}: Watch replay starts at the first of ${end.recorded} stages`);
    check(s.replay.orders > 0 && s.replay.sides === 2, `${tag}: both sides' orders show first (${s.replay.orders} troopers)`);
    check(!(await p.isVisible('#bar')) && !(await p.isVisible('#btn-log')) && await p.isVisible('#replay'), `${tag}: its controls take the bar's place`);
    const edge = await p.evaluate(() => { const n = starTroopersDebug(), ys = [0, n.W * n.H - 1].map((c) => starTroopersCell(c)); return { ys, bar: document.getElementById('replay').getBoundingClientRect().top }; });
    check(edge.ys.every(([x, y]) => x > 0 && x < viewport.width && y > 30 && y < edge.bar), `${tag}: the whole board is in view above them`);
    await p.waitForTimeout(500);
    await shot(p, `${tag}-orders`);
    await until(p, () => starTroopersDebug().replay.orders === 0);
    check((await p.textContent('#hud-turn')).startsWith('Turn 1/'), `${tag}: the top bar follows the replay`);
    await until(p, () => starTroopersDebug().replay.at === 1, null, 15000);
    check(true, `${tag}: it goes on to the next stage by itself`);

    // Pause with a tap on the board; nothing moves until the next one.
    await p.mouse.click(viewport.width / 2, viewport.height / 2);
    s = await dbg(p);
    check(!s.replay.playing, `${tag}: a tap on the board pauses`);
    await p.waitForTimeout(1500);
    check((await dbg(p)).replay.orders === s.replay.orders && (await dbg(p)).replay.at === s.replay.at, `${tag}: and it stays put`);
    const mid = Math.floor(end.recorded / 2);
    await seek(p, mid);
    s = await dbg(p);
    check(!s.replay.playing && s.replay.orders > 0, `${tag}: the timeline goes to stage ${mid + 1}, still paused, orders showing`);
    await shot(p, `${tag}-middle`);
    await p.keyboard.press('ArrowRight');
    await until(p, (at) => starTroopersDebug().replay.at === at, mid + 1);
    await seek(p, 1);
    check(true, `${tag}: arrow keys step a stage, and it goes back too`);
    await p.click('#replay-play');
    await until(p, () => starTroopersDebug().replay.at === 1 && starTroopersDebug().replay.orders === 0);
    check((await dbg(p)).replay.playing, `${tag}: play carries on from there`);
    await p.waitForTimeout(600);
    await shot(p, `${tag}-playing`);

    await seek(p, end.recorded - 1);
    await until(p, () => starTroopersDebug().replay.at === starTroopersDebug().replay.length, null, 20000);
    s = await dbg(p);
    check(!s.replay.playing && s.hash === end.hash && s.winner === end.winner, `${tag}: it stops at the end, the finished game untouched`);
    await shot(p, `${tag}-end`);
    await p.click('#replay-play');
    await until(p, () => starTroopersDebug().replay.at === 0 && starTroopersDebug().replay.playing);
    check(true, `${tag}: play at the end starts over`);

    await p.keyboard.press('Escape');
    s = await dbg(p);
    check(!s.replay && s.phase === 'over' && s.over?.title === end.over.title && s.size === end.size && s.hash === end.hash, `${tag}: Escape goes back to the end screen, with the view as it was`);
    check(await p.isVisible('#bar') || !(await p.isVisible('#replay')), `${tag}: the bar is back`);
    await p.click('#over-log');
    check((await p.textContent('#log-body')) === log, `${tag}: Last stage is still the last stage`);
    await p.click('#log button[value="back"]');
    await p.evaluate(() => document.getElementById('over').showModal());

    // From the menu during a replay, a new game starts clean.
    await p.click('#over-replay');
    await p.click('#btn-menu');
    check(!(await dbg(p)).replay.playing, `${tag}: the menu pauses it`);
    await p.click('#pause-new');
    await until(p, () => starTroopersDebug().phase === 'plot');
    s = await dbg(p);
    check(!s.replay && s.recorded === 0 && s.turn === 1 && await p.isVisible('#bar') && !(await p.isVisible('#replay')), `${tag}: New game from there starts clean`);
    await ctx.close();
  }

  // 2. Online, two tabs.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });
    const host = watch(await ctx.newPage()), guest = watch(await ctx.newPage());
    const room = 'R' + Math.floor(Math.random() * 1000), q = '&debug&drop=off&relay=bc';
    await host.goto(`${BASE}?room=${room}&host${q}`);
    await host.waitForFunction(() => typeof starTroopersDebug === 'function');
    await guest.goto(`${BASE}?room=${room}${q}`);
    await Promise.all([host, guest].map((p) => until(p, () => starTroopersDebug().net?.status === 'playing' && starTroopersDebug().phase === 'plot')));
    await play([host, guest]);
    const [a, b] = await Promise.all([dbg(host), dbg(guest)]);
    check(a.recorded === b.recorded && a.hash === b.hash, `online: both have all ${a.recorded} stages`);
    await guest.click('#over-replay');
    await until(guest, () => starTroopersDebug().replay);
    check((await dbg(guest)).replay.sides === 2 && (await dbg(guest)).replay.length === b.recorded, 'online: the guest watches it, both sides\' orders showing');
    await guest.waitForTimeout(400);
    await shot(guest, 'online-guest');
    // The host asks for a rematch: the end screen comes back with Accept.
    await host.click('#over-new');
    await until(guest, () => starTroopersDebug().over?.button === 'Accept');
    check(!(await dbg(guest)).replay, 'online: a rematch asked during the replay brings the end screen back');
    // The host watches while it waits; the guest accepts, and the new game starts.
    await host.click('#over-replay');
    await until(host, () => starTroopersDebug().replay);
    await guest.click('#over-new');
    await Promise.all([host, guest].map((p) => until(p, () => starTroopersDebug().net?.gameNo === 2 && starTroopersDebug().phase === 'plot')));
    const [c, d] = await Promise.all([dbg(host), dbg(guest)]);
    check(!c.replay && !c.over && c.hash === d.hash && c.recorded === 0, 'online: the rematch starts over a replay, the same on both');
    await play([host, guest], 1);
    check((await dbg(host)).hash === (await dbg(guest)).hash, 'online: and plays on in step');
    await ctx.close();
  }

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
