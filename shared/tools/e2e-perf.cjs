// Checks the shared ?perf overlay in each toy that has it (#174): with ?perf a
// readout appears, fits a phone's width and stays off the ☰ button, fills with
// frame timings for the toy's mode, and exposes window.perfSummary(mode) and
// window.perfReset(); without ?perf there is no readout, no hook, and the
// perf code is not even fetched.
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
      const requested = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('request', (r) => requested.push(r.url()));
      await p.goto(`${ROOT}${toy.name}/?${flag ? 'perf' : 'nope'}`);
      if (toy.start) await p.click(toy.start);
      if (!flag) {
        await p.waitForTimeout(1500);
        const panel = await p.evaluate(() => document.querySelector('[data-perfpanel]') !== null);
        const hook = await p.evaluate(() => typeof window.perfSummary);
        check(!panel && hook === 'undefined', `${toy.name}: without ?perf there is no readout and no hook`);
        check(!requested.some((u) => /\/shared\/perf(-panel)?\.js/.test(u)), `${toy.name}: without ?perf the perf code is not even fetched`);
      } else {
        await p.waitForFunction(() => document.querySelector('[data-perfpanel]')?.textContent?.includes('draw '), null, { timeout: 8000 });
        await p.waitForTimeout(700); // let the readout refresh once more
        const info = await p.evaluate(() => {
          const el = document.querySelector('[data-perfpanel]');
          const r = el.getBoundingClientRect();
          const menu = document.querySelector('#btn-menu')?.getBoundingClientRect() ?? null;
          const hit = (a, b) => !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          return { text: el.textContent, count: document.querySelectorAll('[data-perfpanel]').length, w: innerWidth,
            box: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, overMenu: hit(r, menu) };
        });
        // A mode the game has just left stays listed until it ages out of the window; the current one is last.
        const blocks = info.text.split('\n\n');
        const lines = blocks[blocks.length - 1].split('\n');
        const mode = lines[0];
        check(/^draw [\d.]+ · p95 [\d.]+ · worst [\d.]+ ms$/.test(lines[1] ?? '') && /^frame [\d.]+ ms · \d+ fps · worst [\d.]+$/.test(lines[2] ?? '') && /^dropped (\d+%|–) · peak [\d.]+ \/ [\d.]+$/.test(lines[3] ?? ''),
          `${toy.name}: ?perf shows a readout for '${mode}' (${lines.slice(1).join(' | ').slice(0, 110)})`);
        check(info.box.left >= 0 && info.box.right <= info.w, `${toy.name}: the readout fits a 390 px phone (${Math.round(info.box.left)}–${Math.round(info.box.right)})`);
        check(!info.overMenu, `${toy.name}: the readout is off the ☰ button`);
        check(info.count === 1, `${toy.name}: one readout element`);
        const s = await p.evaluate((m) => window.perfSummary(m), mode);
        check(!!s && s.n > 20 && s.peak.draw >= s.draw.worst, `${toy.name}: window.perfSummary('${mode}') has frames (n=${s?.n}) and a peak`);
        await p.evaluate(() => window.perfReset());
        check((await p.evaluate((m) => window.perfSummary(m).peak.draw, mode)) < 1000, `${toy.name}: perfReset() clears the peaks`);
      }
      check(errors.length === 0, `${toy.name} ${flag ? '?perf' : 'plain'}: no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
      await ctx.close();
    }
  }
  await browser.close();
  process.exit(failures ? 1 : 0);
})();
