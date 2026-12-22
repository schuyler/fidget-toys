// Checks that ships, cannonballs and the aim marks glide between the game's 30
// ticks a second rather than jumping from one to the next: it looks at where
// each frame drew them.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node wooden-ships/tools/e2e-motion.cjs
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/wooden-ships/';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

/** Each frame for a while: when it was, the tick, and where things were drawn. */
const film = (p, frames) => p.evaluate((n) => new Promise((done) => {
  const out = [];
  const look = (at) => {
    const d = woodenShipsDebug();
    out.push({ at, tick: d.tick, ...structuredClone(d.drawn) });
    if (out.length < n) requestAnimationFrame(look); else done(out);
  };
  requestAnimationFrame(look);
}), frames);

/** The share of frames in which something moving stood still, and its longest step over its usual one. `at` picks it from a frame, or gives null. */
function motion(shots, at) {
  const steps = [];
  for (let i = 1; i < shots.length; i++) {
    const a = at(shots[i - 1]), b = at(shots[i]), ms = shots[i].at - shots[i - 1].at;
    if (a && b && ms > 12 && ms < 21) steps.push(Math.hypot(b.x - a.x, b.y - a.y)); // ordinary frames only
  }
  const sorted = [...steps].sort((x, y) => x - y), usual = sorted[Math.floor(steps.length / 2)];
  return { n: steps.length, still: steps.filter((s) => s < usual * 0.1 || s < 1e-6).length / steps.length, jump: sorted[Math.floor(steps.length * 0.95)] / usual };
}
const report = (m) => `${m.n} frames, ${Math.round(m.still * 100)}% standing still, steps up to ${m.jump.toFixed(1)}× the usual`;
const smooth = (m) => m.n > 20 && m.still < 0.1 && m.jump < 1.6;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await ctx.addInitScript(() => localStorage.setItem('wooden-ships-settings-v1', JSON.stringify({ islands: 'none', wind: 'steady', ranged: 'on' })));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}?debug&seed=4`);
  await p.click('#start-new');
  await p.waitForFunction(() => woodenShipsDebug().phase === 'play' && woodenShipsDebug().tick > 60);

  const sailing = await film(p, 60);
  for (const [i, who] of [[0, 'blue'], [1, 'red']]) {
    const m = motion(sailing, (f) => f.ships[i]);
    check(smooth(m), `${who} glides (${report(m)})`);
  }

  // Pausing part-way through a tick leaves her where she was drawn, short of where the tick puts her.
  let between = 0;
  for (let i = 0; i < 8; i++) {
    await p.waitForTimeout(37);
    await p.click('#btn-menu');
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (await p.evaluate(() => { const d = woodenShipsDebug(); return d.paused && Math.hypot(d.drawn.ships[0].x - d.ships[0].x, d.drawn.ships[0].y - d.ships[0].y) > 0.02; })) between++;
    await p.click('#pause-resume');
  }
  check(between > 0, `pausing doesn't hop her on to the next tick (${between} of 8 pauses fell between ticks)`);

  // Guns at full height: the rings only move with the ship.
  await p.keyboard.down('x');
  await p.waitForFunction(() => { const s = woodenShipsDebug().ships[0]; const a = s.aim[1].aiming ? s.aim[1] : s.aim[0]; const before = window.lastCharge; window.lastCharge = a.charge; return a.charge > 0 && before === a.charge && woodenShipsDebug().drawn.ring; }, null, { polling: 100 });
  const aiming = await film(p, 60);
  const ring = motion(aiming, (f) => f.ring);
  check(smooth(ring), `the aim marks glide with her (${report(ring)})`);

  // Under full rudder they swing round with the hull.
  await p.keyboard.down('ArrowRight');
  await p.waitForTimeout(700);
  const turning = motion(await film(p, 60), (f) => f.ring);
  await p.keyboard.up('ArrowRight');
  check(smooth(turning), `and swing with her in a turn (${report(turning)})`);

  // A broadside: several balls at once, the first to land dropping out of the list ahead of the rest.
  await p.keyboard.up('x');
  await p.waitForFunction(() => woodenShipsDebug().drawn.balls.length > 0);
  const firing = await film(p, 200);
  // Follow each ball by nearness: from one frame to the next it goes about 3 m, and the ripple keeps them farther apart than that.
  let moved = 0, stuck = 0, far = 0;
  for (let i = 1; i < firing.length; i++) {
    const ms = firing[i].at - firing[i - 1].at;
    if (ms < 12 || ms > 21) continue;
    if (firing[i].balls.length > firing[i - 1].balls.length) continue; // one just fired, with nothing to come from
    for (const b of firing[i].balls) {
      const step = Math.min(...firing[i - 1].balls.map((a) => Math.hypot(a.x - b.x, a.y - b.y)));
      moved++;
      if (step < 0.3) stuck++;
      if (step > 5) far++;
    }
  }
  const most = Math.max(...firing.map((f) => f.balls.length));
  check(most > 1 && firing.at(-1).balls.length < most, `a broadside flew, ${most} balls at once, and some landed`);
  check(moved > 40 && stuck / moved < 0.1 && far / moved < 0.05, `the balls glide (${moved} steps, ${Math.round((100 * stuck) / moved)}% standing still, ${Math.round((100 * far) / moved)}% jumping)`);

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  await browser.close();
  console.log(failures.length ? 'FAIL' : 'PASS');
  process.exit(failures.length ? 1 : 0);
})();
