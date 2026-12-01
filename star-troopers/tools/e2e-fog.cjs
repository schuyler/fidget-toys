// Plays a Star Troopers game against the CPU with fog of war (`?fog=on`)
// and checks that the board never shows an enemy out of sight where it
// really is: at every plot, the enemies drawn plainly are exactly those in
// line of sight, the rest only as ghosts where they were last seen. Also
// checks the log keeps the CPU's orders back until the game ends, when the
// fog lifts.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node star-troopers/tools/e2e-fog.cjs [screenshot-dir] [seed]
const { chromium } = require('playwright');
const fs = require('node:fs');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/star-troopers/';
const shots = process.argv[2];
const seed = Number(process.argv[3] ?? 7);
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

(async () => {
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`${BASE}?debug&fog=on&seed=${seed}`);
  await p.click('#start-new');
  await p.waitForTimeout(300);
  const dbg = () => p.evaluate(() => starTroopersDebug());

  let s = await dbg();
  check(s.fog === true, 'fog is on with ?fog=on');
  let shotTaken = false;
  let plots = 0, leaks = 0, hiddenSeen = 0, ghostsSeen = 0, logLeaks = 0;
  for (let n = 0; n < 60 && s.winner < 0; n++) {
    if (s.phase === 'plot') {
      plots++;
      const plain = s.drawn.filter((d) => !d.ghost).map((d) => d.id).sort((a, b) => a - b);
      const seen = [...s.seen].sort((a, b) => a - b);
      if (JSON.stringify(plain) !== JSON.stringify(seen)) { leaks++; console.log('  drawn', plain, 'in sight', seen); }
      const real = new Map(s.enemies.map((e) => [e.id, e.cell]));
      if (s.drawn.some((d) => d.ghost && seen.includes(d.id))) leaks++;
      hiddenSeen += s.enemies.length - seen.length;
      ghostsSeen += s.drawn.filter((d) => d.ghost).length;
      if (shots && !shotTaken && s.drawn.some((d) => d.ghost && real.get(d.id) !== d.cell)) {
        shotTaken = true;
        const g = s.drawn.find((d) => d.ghost && real.get(d.id) !== d.cell);
        await p.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
        await p.screenshot({ path: `${shots}/fog-ghost.png` });
        console.log(`  ghost of ${g.id} at ${g.cell}; really at ${real.get(g.id)}`);
      }
      if (s.turn > 1) {
        await p.click('#btn-log');
        const text = await p.$eval('#log-body', (e) => e.textContent);
        if (/orders/.test(text)) logLeaks++;
        await p.keyboard.press('Escape');
        await p.waitForTimeout(100);
      }
      await p.click('#btn-commit');
      await p.waitForTimeout(100);
      if (await p.$('#confirm[open]')) await p.click('#confirm button[value="idle"]');
    } else if (s.phase === 'playback') {
      await p.mouse.click(195, 400); // skip
    }
    await p.waitForTimeout(250);
    s = await dbg();
  }
  check(plots > 4, `played ${plots} plots`);
  check(leaks === 0, `the board shows exactly the enemies in sight at every plot (${leaks} mismatches)`);
  check(hiddenSeen > 0, `some enemies were out of sight along the way (${hiddenSeen} trooper-plots)`);
  check(ghostsSeen > 0, `some were drawn as ghosts where last seen (${ghostsSeen})`);
  check(logLeaks === 0, 'the log keeps the CPU\'s orders back during the game');
  if (s.winner >= 0) {
    for (let n = 0; n < 10 && s.phase === 'playback'; n++) { await p.mouse.click(195, 400); await p.waitForTimeout(300); s = await dbg(); }
    check(!s.fog && s.drawn.every((d) => !d.ghost) && s.drawn.length === s.enemies.length, 'the fog lifts when the game ends');
    if (shots) await p.screenshot({ path: `${shots}/fog-over.png` });
  }
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
  console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
  process.exit(failures.length ? 1 : 0);
})();
