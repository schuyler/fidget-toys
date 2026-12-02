// Checks the shared ?perf overlay in each toy that has it (#174): with ?perf a
// readout appears, fills with frame timings for the toy's mode, and exposes
// window.perfSummary(mode); without ?perf there is no readout and no hook.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright. Usage: node shared/tools/e2e-perf.cjs
const { chromium } = require('playwright');

const ROOT = process.env.ROOT ?? 'http://127.0.0.1:8765/';
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

// Each toy: its page, and what to press to get the frame loop running (if it isn't already).
// The mode the frames are filed under is read from the readout itself.
const TOYS = [
  { name: 'dot-swarm', start: '#start-new' },
  { name: 'star-troopers', start: null },
  { name: 'outleap', start: null },
  { name: 'rbmk', start: '#start-go' },
  { name: 'wooden-ships', start: '#start-new' },
].filter((t) => !process.env.ONLY || process.env.ONLY.split(',').includes(t.name));

(async () => {
  const browser = await chromium.launch();
  for (const toy of TOYS) {
    for (const flag of [true, false]) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(`${ROOT}${toy.name}/?${flag ? 'perf' : 'nope'}`);
      if (toy.start) await p.click(toy.start).catch(() => {});
      await p.waitForTimeout(2500);
      const panel = await p.evaluate(() => document.querySelector('[data-perfpanel]')?.textContent ?? null);
      const hook = await p.evaluate(() => typeof window.perfSummary);
      if (!flag) {
        check(panel === null && hook === 'undefined', `${toy.name}: without ?perf there is no readout and no hook`);
      } else {
        const modes = await p.evaluate(() => [...document.querySelectorAll('[data-perfpanel]')]);
        check(panel !== null && /draw avg [\d.]+ p95 [\d.]+ worst [\d.]+ ms · frame [\d.]+ ms \(\d+ fps\)/.test(panel), `${toy.name}: ?perf shows a readout (${(panel ?? '').split('\n')[0].slice(0, 110)})`);
        const mode = (panel ?? '').split(' · ')[0];
        const s = await p.evaluate((m) => window.perfSummary(m), mode);
        check(!!s && s.n > 20, `${toy.name}: window.perfSummary('${mode}') has frames (n=${s?.n})`);
        check(modes.length === 1, `${toy.name}: one readout, not several`);
      }
      check(errors.length === 0, `${toy.name} ${flag ? '?perf' : 'plain'}: no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
      await ctx.close();
    }
  }
  await browser.close();
  process.exit(failures ? 1 : 0);
})();
