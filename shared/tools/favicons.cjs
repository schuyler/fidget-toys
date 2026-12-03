// Draws each toy's favicon (favicon.png, 32 px) and home-screen icon
// (apple-touch-icon.png, 180 px) into its directory, from the game's own art
// (favicons.js). The site root reuses Dot Swarm's, as the menu's backdrop is
// Dot Swarm's swarms.
//
// Usage: node shared/tools/favicons.cjs [sheet.png]
// Needs the static server on port 8765. With a path, also writes a contact
// sheet of every icon at 16, 32 and 180 px on light and dark tab strips.

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = 'http://localhost:8765/';
const ROOT = path.resolve(__dirname, '../..');
const SIZES = { 'favicon.png': 32, 'apple-touch-icon.png': 180 };
const HUB = 'dot-swarm';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(BASE);
  const pngs = await page.evaluate(async (sizes) => {
    const { icons } = await import('/shared/tools/favicons.js');
    const all = await icons();
    const out = {};
    for (const [name, draw] of Object.entries(all)) for (const size of sizes) {
      const cv = document.createElement('canvas'); cv.width = cv.height = size;
      const c = cv.getContext('2d');
      c.scale(size / 32, size / 32);
      draw(c, size);
      out[`${name}/${size}`] = cv.toDataURL('image/png');
    }
    return out;
  }, [16, ...Object.values(SIZES)]);

  const bytes = (key) => Buffer.from(pngs[key].split(',')[1], 'base64');
  const names = [...new Set(Object.keys(pngs).map((k) => k.split('/')[0]))];
  for (const name of names) for (const [file, size] of Object.entries(SIZES)) {
    fs.writeFileSync(path.join(ROOT, name, file), bytes(`${name}/${size}`));
    if (name === HUB) fs.writeFileSync(path.join(ROOT, file), bytes(`${name}/${size}`));
  }
  console.log(`wrote ${Object.keys(SIZES).join(' and ')} for ${names.join(', ')} and the site root`);

  const sheet = process.argv[2];
  if (sheet) {
    const strip = (name, bg) => `<div style="background:${bg};padding:10px;display:flex;gap:14px;align-items:end">${
      [[16, 16], [32, 32], [180, 90]].map(([s, w]) => `<img src="${pngs[`${name}/${s}`]}" width=${w} height=${w}>`).join('')}</div>`;
    await page.setViewportSize({ width: 600, height: 400 });
    await page.setContent(`<body style="margin:0;font:13px system-ui"><table cellspacing=0>${
      names.map((n) => `<tr><td style="padding:0 12px">${n}</td><td>${strip(n, '#dee1e6')}</td><td>${strip(n, '#202124')}</td></tr>`).join('')}</table>`);
    await page.screenshot({ path: sheet, fullPage: true });
    console.log(`wrote ${sheet}`);
  }
  await browser.close();
})();
