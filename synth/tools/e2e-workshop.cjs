// Drives the sound workshop (synth/workshop/) in headless Chromium: plays
// sounds in both games, moves sliders, saves, plays and loads a version, runs
// the Wooden Ships bed and a scene, makes a palette (layers, notes, a scene)
// and checks it survives a reload, mixes a palette loop under a Wooden Ships
// gun, and fails on any page error or a silent
// output.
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

  // a sampler scene plays, with the bed following it, and stops by itself or on Stop
  await page.click('.snd[data-s="scene:cannon"] .play');
  await page.waitForTimeout(1500);
  assert.equal(await page.textContent('#sceneGo'), 'Stop');
  assert.match(await page.textContent('#readout'), /peak -?\d/);
  await page.click('#sceneGo');
  assert.equal(await page.textContent('#sceneGo'), 'Play');

  // a palette: a new one has one sound, which plays
  await page.click('[data-g="new"]');
  await page.waitForSelector('#palName');
  assert.equal(await page.inputValue('#palName'), 'New palette');
  await page.fill('#palName', 'Test palette');
  await page.press('#palName', 'Enter');
  await page.click('.snd[data-s="blip"] .play');
  // layers: add a noise layer, turn it into a tone, give the first tone a melody
  await page.click('[data-addlayer="noise"]');
  assert.equal(await page.locator('.layer').count(), 2);
  await page.selectOption('[data-kind="1"]', 'tone');
  assert.equal(await page.locator('[data-row="blip.layers.1.wave"]').count(), 1);
  await page.click('[data-addnote="blip.layers.0"]');
  await page.click('[data-addnote="blip.layers.0"]');
  await page.selectOption('[data-semis="blip.layers.0.notes.1"]', '7');
  assert.equal(await page.locator('[data-semis="blip.layers.0.notes.1"] option:checked').textContent(), '5th');
  await page.locator('[data-row="blip.layers.0.vol"] input[type=number]').fill('0.3');
  // rename the sound, add another, and a scene that plays both
  await page.fill('#rename', 'Alarm Two!');
  await page.press('#rename', 'Enter');
  await page.waitForSelector('.snd[data-s="alarm-two"]');
  await page.click('#newSound');
  await page.waitForSelector('.snd[data-s="sound"]');
  await page.click('#newScene');
  await page.waitForSelector('#addEvent');
  await page.click('#addEvent');
  await page.selectOption('[data-evs="1"]', 'sound');
  await page.click('#sceneGo');
  await page.waitForTimeout(900);
  assert.match(await page.textContent('#readout'), /peak -?\d/);
  // it's all there after a reload
  await page.waitForTimeout(800); // the save waits for a pause
  await page.reload();
  await page.waitForSelector('#palName');
  assert.equal(await page.inputValue('#palName'), 'Test palette');
  await page.click('.snd[data-s="alarm-two"]');
  assert.equal(await page.locator('[data-row="alarm-two.layers.0.vol"] input[type=number]').inputValue(), '0.3');
  assert.equal(await page.locator('[data-semis="alarm-two.layers.0.notes.1"]').inputValue(), '7');
  assert.equal(await page.locator('.layer').count(), 2);
  await page.click('.snd[data-s="scene:scene"]');
  assert.equal(await page.locator('.row.ev').count(), 2);
  // a version of a palette sound holds the whole sound
  await page.click('.snd[data-s="alarm-two"]');
  await page.fill('#vname', 'two layers');
  await page.click('#save');
  await page.waitForSelector('.ver');
  assert.match(await page.textContent('.ver code'), /2 layers/);
  if (shots) await page.screenshot({ path: `${shots}/workshop-palette.png`, fullPage: true });

  // a loop sound: Start and Stop in the editor, then into the mix with a Wooden Ships gun
  await page.click('.snd[data-s="sound"]');
  await page.check('[data-bool="sound.loop"]');
  assert.equal(await page.textContent('#go'), 'Start');
  assert.equal(await page.locator('[data-row="sound.release"]').count(), 1);
  await page.click('#go');
  assert.equal(await page.textContent('#go'), 'Stop');
  await page.click('#go');
  await page.click('#toMix');
  await page.click('[data-g="wooden-ships"]');
  await page.click('.snd[data-s="gun"]');
  await page.click('#toMix');
  assert.equal(await page.locator('.strip').count(), 2);
  const loopStrip = page.locator('.strip').nth(0), gunStrip = page.locator('.strip').nth(1);
  assert.equal(await page.locator('#palbar').isVisible(), false, 'the palette bar hides for a game');
  assert.match(await loopStrip.textContent(), /loop/);
  // the palette's loop plays while Wooden Ships is the source, under the gun
  await loopStrip.locator('[data-strip-play]').click();
  assert.equal(await loopStrip.locator('.play.on').count(), 1);
  await gunStrip.locator('[data-strip-level]').fill('0.5');
  assert.match(await gunStrip.locator('.db').textContent(), /-6\.0 dB/);
  await gunStrip.locator('[data-strip-play]').click();
  await page.waitForTimeout(600);
  assert.match(await page.textContent('#readout'), /peak -?\d/);
  await gunStrip.locator('[data-strip-repeat]').click();
  assert.equal(await gunStrip.locator('[data-strip-repeat]').getAttribute('aria-pressed'), 'true');
  if (shots) await page.screenshot({ path: `${shots}/workshop-mix.png` });
  await page.click('#stopAll');
  assert.equal(await loopStrip.locator('.play.on').count(), 0);
  assert.equal(await gunStrip.locator('[data-strip-repeat]').getAttribute('aria-pressed'), 'false');
  // the mix is kept
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForSelector('.strip');
  assert.equal(await page.locator('.strip').count(), 2);
  assert.equal(await page.locator('.strip').nth(1).locator('[data-strip-level]').inputValue(), '0.5');
  await page.click('.seg .pal');
  await page.waitForSelector('#delPal');

  // delete the palette (two clicks): its strip shows as missing
  await page.click('#delPal');
  await page.click('#delPal');
  await page.waitForSelector('[data-g="dot-swarm"][aria-pressed="true"]');
  assert.equal(await page.locator('.seg .pal').count(), 0);
  assert.equal(await page.locator('.strip.gone').count(), 1);
  await page.locator('.strip.gone [data-strip-del]').click();
  assert.equal(await page.locator('.strip').count(), 1);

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
