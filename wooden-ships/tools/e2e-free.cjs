// Checks Wooden Ships' free sailing in a browser: it starts from the menu with
// a drifting target and no CPU, a sunk target is replaced and a player lost to
// the rocks gets a fresh ship (helm and fire buttons still working), it never
// ends or records a replay, new settings keep it going, and Leave game goes
// back to the start menu, where New game is a duel again.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node wooden-ships/tools/e2e-free.cjs
const { chromium } = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/wooden-ships/';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const run = async (viewport, query) => {
    const name = `${viewport.width}x${viewport.height}${query}`;
    const p = await (await browser.newContext({ viewport })).newPage();
    p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
    const dbg = () => p.evaluate(() => woodenShipsDebug());
    const until = (fn, arg) => p.waitForFunction(fn, arg, { timeout: 30000 });
    const playing = () => until(() => woodenShipsDebug().phase === 'play');
    /** Strike ship `id` with no balls in the air, and wait for the sea to play on. */
    const sink = async (id, ships) => {
      await p.evaluate((i) => {
        woodenShipsDebugSet(i, { crew: 0, struck: true });
        woodenShipsDebugGame({ ending: woodenShipsDebug().tick });
      }, id);
      await until((n) => woodenShipsDebug().ships.length === n, ships);
    };
    await p.goto(`${BASE}?debug&seed=42${query}`);
    await p.waitForSelector('#start[open]');
    await p.click('#start-free');
    await playing();
    const a = await dbg();
    await p.waitForTimeout(1500);
    const b = await dbg();
    check(b.free && b.tick > a.tick && b.ships.length === 2, `${name}: free sailing runs`);
    check(b.ships[1].rudder === 0 && b.fired[1] === 0, `${name}: nobody sails or fights the target`);
    check(Math.hypot(b.ships[1].x - a.ships[1].x, b.ships[1].y - a.ships[1].y) < 10, `${name}: she only drifts`);

    // → held while the target sinks: your ship and helm carry on.
    await p.keyboard.down('ArrowRight');
    await sink(1, 3);
    let d = await dbg();
    check(d.phase === 'play' && d.winner === -1 && !d.overlay, `${name}: a sunk target ends nothing (${d.phase})`);
    check(!d.ships[1].struck && d.ships[1].crew === 24 && d.ships[2].struck, `${name}: a new target comes, and the wreck stays`);
    check(d.ships[0].rudder === 100, `${name}: the helm is still over`);

    // Still held when you are lost: the fresh ship answers it.
    await sink(0, 4);
    await p.waitForTimeout(300);
    d = await dbg();
    check(!d.ships[0].struck && d.ships[0].crew === 24, `${name}: a fresh ship for you`);
    check(d.ships[0].rudder === 100, `${name}: she answers the helm still held (${d.ships[0].rudder})`);
    const at = d.screen[0];
    check(at.x > 0 && at.x < viewport.width && at.y > 0 && at.y < viewport.height, `${name}: and she's on screen`);
    await p.keyboard.up('ArrowRight');
    const spot = d.buttons[0];
    await p.mouse.click(spot.x, spot.y);
    await until(() => woodenShipsDebug().fired[0] === 4);
    check(true, `${name}: her guns fire`);
    check((await dbg()).recorded === 0, `${name}: nothing is recorded`);

    // Settings from the pause menu keep it free sailing.
    await p.click('#btn-menu');
    await p.click('#pause-settings');
    await p.click('#settings input[name=wind][value=steady] + span');
    await p.click('#settings button[value=apply]');
    await playing();
    d = await dbg();
    check(d.free && d.ships.length === 2, `${name}: new settings start free sailing afresh`);

    await p.click('#btn-menu');
    await p.click('#pause-leave');
    await p.waitForSelector('#start[open]');
    await p.click('#start-new');
    await playing();
    d = await dbg();
    await until(() => woodenShipsDebug().recorded > 0);
    check(!d.free, `${name}: New game is a duel again`);
    await p.context().close();
  };
  await Promise.all([run({ width: 390, height: 780 }, ''), run({ width: 844, height: 390 }, '&up=1')]);
  check(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  await browser.close();
  if (failures.length) { console.log(`${failures.length} failed`); process.exit(1); }
  console.log('all ok');
})();
