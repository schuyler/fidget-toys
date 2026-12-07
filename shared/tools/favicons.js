// The toys' favicons, drawn from each game's own art: Wooden Ships' sprite
// sheet, Star Troopers' sprites and palettes, Prompt Critical's seven-segment
// counters, and Dot Swarm's and Outleap's shapes and colors copied from their
// renderers. Loaded in a page on the static server by favicons.cjs.
//
// Each icon draws into a 32 × 32 space on a canvas already scaled to its size.

const load = (/** @type {string} */ src) => new Promise((ok, fail) => {
  const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src;
});

/** @returns {Promise<Record<string, (c: CanvasRenderingContext2D, size: number) => void>>} */
export async function icons() {
  const { seg7 } = await import('/rbmk/src/seg7.js');
  const { SPRITES, WORLDS } = await import('/star-troopers/src/sprites.js');

  const sheet = await load('/wooden-ships/assets/shipsMiscellaneous_sheet.png');
  const xml = new DOMParser().parseFromString(await (await fetch('/wooden-ships/assets/shipsMiscellaneous_sheet.xml')).text(), 'text/xml');
  /** @type {Record<string, number[]>} */
  const atlas = {};
  for (const el of xml.querySelectorAll('SubTexture')) {
    atlas[String(el.getAttribute('name')).replace(/\.png$/, '')] = ['x', 'y', 'width', 'height'].map((k) => Number(el.getAttribute(k)));
  }
  const sprite = (c, name, x, y, w, h) => { const [sx, sy, sw, sh] = atlas[name]; c.drawImage(sheet, sx, sy, sw, sh, x, y, w, h); };

  // Prompt Critical's counter colors (style.css: --digits, --seg-off).
  const digit = await load('data:image/svg+xml,' + encodeURIComponent(seg7('5')
    .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="400" ')
    .replace('>', '><style>.on{fill:#ffb547}.off{fill:rgb(255 181 71 / 0.08)}</style>')));

  const clip = (c, r = 7) => { c.beginPath(); c.roundRect(0, 0, 32, 32, r); c.clip(); };
  const hex = (c, x, y, r) => {
    c.beginPath();
    for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k + Math.PI / 6; c.lineTo(x + r * Math.cos(a), y + r * Math.sin(a)); }
    c.closePath();
  };
  // Dot Swarm's dot: an arrowhead with a notch (render.js).
  const arrow = (c, x, y, r, a) => {
    const ca = Math.cos(a), sa = Math.sin(a);
    const pt = (fx, fy) => [x + fx * ca - fy * sa, y + fx * sa + fy * ca];
    c.beginPath(); c.moveTo(...pt(r * 1.1, 0)); c.lineTo(...pt(-r * 0.75, -r * 0.8));
    c.lineTo(...pt(-r * 0.35, 0)); c.lineTo(...pt(-r * 0.75, r * 0.8)); c.closePath();
  };
  // Outleap's relic sparkle (render.js, star()).
  const sparkle = (c, x, y, r, col) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r * 2.2);
    g.addColorStop(0, 'rgba(255, 250, 220, 0.55)'); g.addColorStop(1, 'rgba(255, 250, 220, 0)');
    c.fillStyle = g; c.fillRect(x - r * 2.2, y - r * 2.2, r * 4.4, r * 4.4);
    c.fillStyle = col; c.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = Math.PI / 4 * k - Math.PI / 2, rr = k % 2 ? r * 0.28 : r;
      c.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    }
    c.closePath(); c.fill();
  };

  return {
    'dot-swarm': (c) => {
      clip(c); c.fillStyle = '#0d1020'; c.fillRect(0, 0, 32, 32);
      const r = 5.6, w = r * Math.sqrt(3);
      for (let row = -1; row < 5; row++) for (let col = -1; col < 5; col++) {
        hex(c, col * w + (row & 1 ? w / 2 : 0), row * r * 1.5, r - 0.6); c.fillStyle = '#141933'; c.fill();
      }
      const glow = (rgb, x, y) => {
        const g = c.createRadialGradient(x, y, 0, x, y, 10);
        g.addColorStop(0, `rgba(${rgb},0.22)`); g.addColorStop(1, `rgba(${rgb},0)`);
        c.fillStyle = g; c.fillRect(x - 10, y - 10, 20, 20);
      };
      glow('61,139,255', 10, 21); glow('255,77,94', 23, 11);
      const up = -Math.PI / 4; // blue faces up and right, red the other way
      c.fillStyle = '#3d8bff';
      for (const [x, y, s] of [[10, 21, 5], [5, 14, 3.6], [17, 26, 3.6]]) { arrow(c, x, y, s, up); c.fill(); }
      c.fillStyle = '#ff4d5e';
      for (const [x, y, s] of [[22, 11, 5], [27, 18, 3.6], [15, 6, 3.6]]) { arrow(c, x, y, s, up + Math.PI); c.fill(); }
    },

    'wooden-ships': (c) => {
      clip(c); c.fillStyle = '#abe3f5'; c.fillRect(0, 0, 32, 32);
      c.fillStyle = 'rgba(150,214,236,0.7)';
      c.beginPath(); c.ellipse(7, 6, 6, 1.3, 0, 0, 7); c.fill();
      c.beginPath(); c.ellipse(26, 27, 5, 1.2, 0, 0, 7); c.fill();
      c.save(); c.translate(16.5, 15.5); c.rotate(Math.PI / 4); // local -y is the bow, toward the top right
      const g = c.createLinearGradient(0, 9, 0, 22);
      g.addColorStop(0, 'rgba(255,255,255,0.85)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.beginPath(); c.moveTo(-2, 9); c.lineTo(2, 9); c.lineTo(3.5, 22); c.lineTo(-3.5, 22); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.55)'; c.beginPath(); c.ellipse(0, 0, 4.6, 12.5, 0, 0, 7); c.fill();
      c.save(); c.rotate(Math.PI); // sprites point their bows down the sheet
      sprite(c, 'hullSmall (1)', -3.6, -11.5, 7.2, 23);
      c.restore();
      // the sail on its yard, a little aft of amidships, its foot toward the bow
      c.translate(0, 1.5); c.rotate(0.25);
      c.fillStyle = 'rgba(11,42,64,0.25)';
      c.save(); c.translate(1.5, 1); c.rotate(Math.PI); c.fillRect(-7.5, 0, 15, 10); c.restore();
      c.rotate(Math.PI); sprite(c, 'sailLarge (5)', -8, -0.5, 16, 11.4);
      c.restore();
    },

    'outleap': (c) => {
      clip(c); c.fillStyle = '#080913'; c.fillRect(0, 0, 32, 32);
      c.fillStyle = 'rgba(210,210,255,0.6)';
      for (const [x, y] of [[3, 5], [28, 4], [5, 27], [29, 26], [15, 2], [2, 16]]) c.fillRect(x, y, 0.8, 0.8);
      hex(c, 16, 16, 14); c.fillStyle = '#3e3566'; c.fill();
      c.strokeStyle = 'rgba(170,150,255,0.6)'; c.lineWidth = 1.2; c.stroke();
      sparkle(c, 16, 16, 7.5, '#fffbe8');
    },

    // Pixel art: the terran trooper on lunar ground, in whole pixels.
    'star-troopers': (c, size) => {
      const pal = WORLDS.moon, sp = SPRITES.terrans, grid = 24;
      const t = document.createElement('canvas'); t.width = t.height = grid;
      const tc = /** @type {CanvasRenderingContext2D} */ (t.getContext('2d'));
      tc.fillStyle = pal.g4; tc.fillRect(0, 0, grid, grid);
      for (const [x, y, k] of [[2, 3, 'g3'], [20, 1, 'm4'], [1, 14, 'm4'], [22, 9, 'g3'], [3, 21, 'g3'], [21, 20, 'm4'], [12, 22, 'g3']]) {
        tc.fillStyle = pal[k]; tc.fillRect(x, y, 1, 1);
      }
      const ox = Math.floor((grid - sp.w) / 2) + 1, oy = Math.floor((grid - sp.h) / 2);
      sp.rows.forEach((row, y) => [...row].forEach((ch, x) => {
        const k = sp.legend[ch];
        if (k && pal[k]) { tc.fillStyle = pal[k]; tc.fillRect(x + ox, y + oy, 1, 1); }
      }));
      clip(c, 6);
      c.setTransform(1, 0, 0, 1, 0, 0);
      // whole device pixels per sprite pixel where there's room; smoothed below that
      const d = size >= grid ? Math.floor(size / grid) * grid : size, o = Math.floor((size - d) / 2);
      c.fillStyle = pal.g4; c.fillRect(0, 0, size, size);
      c.imageSmoothingEnabled = size < grid;
      c.drawImage(t, o, o, d, d);
    },

    'rbmk': (c, size) => {
      clip(c); c.fillStyle = '#262c27'; c.fillRect(0, 0, 32, 32);
      c.beginPath(); c.roundRect(5, 3, 22, 26, 2.5);
      c.fillStyle = '#0a0c0a'; c.fill(); c.strokeStyle = '#2e352f'; c.lineWidth = 1; c.stroke();
      c.shadowColor = 'rgba(255,150,40,0.55)'; c.shadowBlur = 2 * size / 32;
      c.drawImage(digit, 8.5, 5.5, 14.5, 21);
    },
  };
}
