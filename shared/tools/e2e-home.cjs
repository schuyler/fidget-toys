// Escape opens each game's menu (and closes it); every menu has a Home button that
// goes to the site root; online, Home from the lobby and mid-game leaves first.
// Needs the static server on 8765: python3 -m http.server 8765
const { chromium } = require('playwright');
const BASE = 'http://localhost:8765';
let bad = 0;
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; };
const open = (p, id) => p.evaluate((i) => document.getElementById(i).open, id);

(async () => {
  const browser = await chromium.launch();
  const games = [
    { g: 'dot-swarm', start: '#start-new', menus: ['start', 'pause'] },
    { g: 'wooden-ships', start: '#start-new', menus: ['start', 'pause'] },
    { g: 'outleap', start: '#start-new', menus: ['start', 'pause'] },
    { g: 'star-troopers', start: '#start-new', menus: ['start', 'pause'] },
    { g: 'rbmk', start: '#start-go', menus: ['start', 'pause'] },
  ];
  for (const { g, start, menus } of games) {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/${g}/`);
    check(await p.isVisible('#start [data-home]'), `${g}: start menu has Home`);
    await p.click(start);
    await p.waitForTimeout(400);
    await p.keyboard.press('Escape');
    check(await open(p, 'pause'), `${g}: Escape opens the menu`);
    check(await p.isVisible('#pause [data-home]'), `${g}: the menu has Home`);
    await p.keyboard.press('Escape');
    check(!(await open(p, 'pause')), `${g}: Escape closes it`);
    await p.keyboard.press('Escape');
    await Promise.all([p.waitForURL(`${BASE}/`), p.click('#pause [data-home]')]);
    check(p.url() === `${BASE}/`, `${g}: Home goes to the site root`);
    check(!errs.length, `${g}: no page errors ${errs.join('; ')}`);
    await ctx.close();
  }
  // Outleap: Escape deselects before it opens the menu.
  {
    const p = await (await browser.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
    await p.goto(`${BASE}/outleap/?debug`);
    await p.click('#start-new');
    await p.waitForTimeout(400);
    await p.evaluate(() => { const d = window.outleapDebug; d.view.selected = d.game.civs[0].home; d.renderer.markDirty(); });
    await p.keyboard.press('Escape');
    check(!(await open(p, 'pause')) && (await p.evaluate(() => window.outleapDebug.view.selected)) < 0, 'outleap: Escape deselects first');
    await p.keyboard.press('Escape');
    check(await open(p, 'pause'), 'outleap: then opens the menu');
  }
  // Online lobby (BroadcastChannel relay): Home leaves and goes to the root.
  for (const g of ['dot-swarm', 'wooden-ships', 'outleap', 'star-troopers']) {
    const p = await (await browser.newContext()).newPage();
    await p.goto(`${BASE}/${g}/?relay=bc`);
    await p.click('#start-online');
    if (g === 'star-troopers') await p.click('#settings-form button[value=apply]'); // its settings come first
    await p.waitForSelector('#lobby [data-lobby=home]');
    const code1 = await p.textContent('#lobby [data-lobby=code]');
    await Promise.all([p.waitForURL(`${BASE}/`), p.click('#lobby [data-lobby=home]')]);
    check(p.url() === `${BASE}/`, `${g}: the hosting lobby's Home goes to the root`);
    await p.goto(`${BASE}/${g}/?relay=bc`);
    await p.click('#start-join');
    await p.waitForSelector('#lobby [data-lobby=home]');
    check((await p.inputValue('#lobby [data-lobby=input]')) === code1, `${g}: the join field is pre-filled with the last room`);
    await Promise.all([p.waitForURL(`${BASE}/`), p.click('#lobby [data-lobby=home]')]);
    check(p.url() === `${BASE}/`, `${g}: the join lobby's Home goes to the root`);
  }
  // The last room is the next host's room, in any game.
  {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto(`${BASE}/dot-swarm/?relay=bc`);
    await p.click('#start-online');
    const code = await p.textContent('#lobby [data-lobby=code]');
    await p.goto(`${BASE}/wooden-ships/?relay=bc`);
    await p.click('#start-online');
    check((await p.textContent('#lobby [data-lobby=code]')) === code, 'a new room reuses the last key, in another game too');
  }
  await browser.close();
  console.log(bad ? `${bad} FAILED` : 'all ok');
  process.exit(bad ? 1 : 0);
})();
