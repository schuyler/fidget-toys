// A device that arrives by a ?room= link remembers the code, so Join with code offers it
// after leaving (#261). Each online game, BroadcastChannel relay, no server.
// Needs the static server on 8765: python3 -m http.server 8765
const { chromium } = require('playwright');
const BASE = 'http://localhost:8765';
let bad = 0;
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; };

(async () => {
  const browser = await chromium.launch();
  for (const g of ['dot-swarm', 'wooden-ships', 'outleap', 'star-troopers']) {
    const p = await (await browser.newContext()).newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/${g}/?room=L${g.length}7Q&relay=bc`);
    await p.waitForTimeout(300);
    check(await p.evaluate(() => localStorage.getItem('fidget-toys-room')) === `L${g.length}7Q`, `${g}: a link join remembers the code`);
    check(!errs.length, `${g}: no page errors ${errs.join('; ')}`);
  }
  await browser.close();
  console.log(bad ? 'FAIL' : 'PASS');
  process.exit(bad ? 1 : 0);
})();
