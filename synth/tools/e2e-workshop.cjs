// Drives the sound workshop (synth/workshop/) in headless Chromium: plays
// sounds in both games, moves sliders, saves, plays and loads a version, runs
// the Wooden Ships bed, and fails on any page error or a silent output.
// Needs the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1).
// Usage: node synth/tools/e2e-workshop.cjs [screenshot-dir]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/synth/workshop/';
const shots = process.argv[2];

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  // Dot Swarm: play capture, and hear something
  await page.click('[data-g="dot-swarm"]');
  await page.click('.snd[data-s="capture"] .play');
  await page.waitForTimeout(300);
  const peak = await page.textContent('#readout');
  assert.match(peak, /peak -?\d/, `output should be heard, got "${peak}"`);

  // move the volume slider: the row is marked changed, and so is the sound
  const vol = page.locator('[data-row="capture.vol"] input[type=number]');
  await vol.fill('0.2');
  assert.ok(await page.locator('[data-row="capture.vol"].changed').count(), 'row marked changed');
  assert.ok(await page.locator('.snd.changed[data-s="capture"]').count(), 'sound marked changed');

  // save, then reset, then play and load the saved version
  await page.fill('#vname', 'louder');
  await page.click('#save');
  await page.waitForSelector('.ver');
  assert.match(await page.textContent('.ver code'), /vol 0\.09→0\.2/);
  await page.click('#resetAll');
  assert.equal(await vol.inputValue(), '0.09');
  await page.click('.ver [data-act="play"]');
  await page.click('.ver [data-act="load"]');
  assert.equal(await page.locator('[data-row="capture.vol"] input[type=number]').inputValue(), '0.2');

  // melody notes are semitone dropdowns: the game's 1.26 reads as +4, and
  // picking +5 stores 2^(5/12); picking +4 again restores the exact 1.26
  const note = page.locator('[data-row="capture.notes.1"] select');
  assert.equal(await note.inputValue(), '4');
  await note.selectOption('5');
  assert.equal(await page.textContent('[data-row="capture.notes.1"] [data-ratio]'), '×1.335');
  assert.ok(await page.locator('[data-row="capture.notes.1"].changed').count(), 'note marked changed');
  await note.selectOption('4');
  assert.equal(await page.textContent('[data-row="capture.notes.1"] [data-ratio]'), '×1.26');
  assert.equal(await page.locator('[data-row="capture.notes.1"].changed').count(), 0, 'back to the game value');

  // a log slider (a frequency) moves the value
  await page.click('.snd[data-s="go"]');
  const f0 = page.locator('[data-row="go.f0"] input[type=range]');
  await f0.fill('600');
  const f0v = Number(await page.locator('[data-row="go.f0"] input[type=number]').inputValue());
  assert.ok(f0v > 20 && f0v < 20000 && f0v !== 660, `log slider moved f0 to ${f0v}`);

  // Wooden Ships: a broadside at distance, and the bed
  await page.click('[data-g="wooden-ships"]');
  await page.click('.snd[data-s="broadside"]');
  await page.locator('[data-row="@dist"] input[type=number]').fill('300');
  await page.click('#go');
  await page.waitForTimeout(1200);
  if (shots) await page.screenshot({ path: `${shots}/workshop-desktop.png` });
  await page.click('.snd[data-s="bed"] .play');
  await page.waitForTimeout(800);
  assert.equal(await page.textContent('#go'), 'Stop');
  await page.click('#go');

  // the draft survives a reload
  await page.click('[data-g="dot-swarm"]');
  await page.reload();
  await page.click('.snd[data-s="capture"]');
  assert.equal(await page.locator('[data-row="capture.vol"] input[type=number]').inputValue(), '0.2');

  if (shots) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${shots}/workshop-phone.png`, fullPage: true });
  }
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('workshop e2e: ok');
})().catch((e) => { console.error(e); process.exit(1); });
