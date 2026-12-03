// Draws Star Troopers scenes with the real renderer, frame by frame at chosen
// moments, and writes them as PNGs with a contact sheet (index.html): for
// looking at art changes, not a test. With `perf`, it times draw() instead.
//
// A page on the static server imports the real src/render.js and src/sim.js,
// builds each scene by hand (troopers on chosen hexes, orders, bodies, beacon
// owners) and calls draw(scene, now) at set times. draw() takes the time as an
// argument, so an effect fired at T and drawn at T + 50 gives the same frame
// every run.
//
// Needs: the repo served on port 8765 (python3 -m http.server 8765 --bind 127.0.0.1)
// and Playwright (preinstalled in Claude Code cloud sessions).
// Usage: node star-troopers/tools/render-shots.cjs <out-dir> [scene ...] [world=dusk,ice] [flip] [reduced] [scale=2]
//        node star-troopers/tools/render-shots.cjs perf [world=dusk] [throttle=4] [zoomed-out]
// Scenes: fire, miss, kill, red, volley, bomb, beacons, capture, recapture, flare, plans, drop, figures (all by default),
// and captureStill (the capture with reduced motion).
// Worlds: dusk, mars, ice, moon (all by default). `flip` draws the guest's turned board, and
// `reduced` draws with the system's reduce-motion setting on.
// index.html shows the frames from this run (earlier PNGs in the folder stay).
// To compare against another version, serve that checkout on another port and set
// BASE (e.g. BASE=http://127.0.0.1:8766/star-troopers/).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/star-troopers/';
const args = process.argv.slice(2);
const opt = (k, d) => { const a = args.find((x) => x.startsWith(k + '=')); return a ? a.slice(k.length + 1) : d; };
const perf = args[0] === 'perf';
const outDir = perf ? null : args[0];
const ALL_WORLDS = ['dusk', 'mars', 'ice', 'moon'];
const worlds = opt('world', perf ? 'dusk' : ALL_WORLDS.join(',')).split(',');
const flip = args.includes('flip');
const reduced = args.includes('reduced');
const scale = Number(opt('scale', 2));

// The page: the real modules, and helpers the scenes share.
const PAGE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<body style="margin:0;background:#000"><canvas id=c></canvas>
<script type=module>
import { createRenderer } from './src/render.js';
import { createGame, cellAt } from './src/sim.js';
import { worldFor } from './src/sprites.js';
// Older checkouts (BASE) have no beatTimes: the volley scene then fires every shot at once, as they did.
window.beatTimes = (await import('./src/playback.js')).beatTimes ?? null;
window.sim = await import('./src/sim.js');
window.backdrop = await import('./src/backdrop.js');
/** A renderer on a game in a world, and helpers for building scenes. */
window.setup = (world, flip) => {
  let seed = 1;
  while (worldFor(seed) !== world) seed++;
  const c = document.getElementById('c'), R = createRenderer(c), g = createGame({ seed });
  R.setGame(g, flip);
  R.layout({ top: 0, bottom: 0 });
  if ('reducedMotion' in R) R.reducedMotion = !!window.REDUCED;
  const C = (col, row) => cellAt(g.grid, col, row);
  const piece = (cell, o = {}) => ({ id: o.id ?? cell, x: R.centres[cell][0], y: R.centres[cell][1], cell, side: 0, faction: 'terrans',
    shock: 0, pool: 9, leader: false, count: 1, air: 0, ...o });
  const scene = (o = {}) => ({ pieces: [], owners: g.victory.map(() => -1), reach: null, sight: null, plans: [], aim: null, ...o });
  const frames = [];
  /** Keep the frame, or with \`crop\` (a cell), a square round that cell, \`r\` CSS px either way. */
  const grab = (label, crop, r = 70) => {
    if (crop === undefined) { frames.push({ label, url: c.toDataURL('image/png') }); return; }
    const d = devicePixelRatio, [x, y] = R.toScreen(crop), n = Math.round(2 * r * d), o = document.createElement('canvas');
    o.width = o.height = n;
    o.getContext('2d').drawImage(c, Math.round((x - r) * d), Math.round((y - r * 1.15) * d), n, n, 0, 0, n, n);
    frames.push({ label, url: o.toDataURL('image/png') });
  };
  return { R, g, C, piece, scene, grab, frames };
};
window.ready = true;
</script>`;

// Each scene runs in the page: it gets setup() and returns its frames.
const SCENES = {
  /** A shot that hits: muzzle flash, beam, the white flash and the callout. */
  fire: (world, flip) => {
    const { R, C, piece, scene, grab, frames } = setup(world, flip);
    const A = C(5, 19), B = C(8, 17), T = 10000;
    R.home(28, [A, B]);
    const ps = () => [piece(A), piece(B, { side: 1, faction: 'orrin', pool: 12 })];
    R.draw(scene({ pieces: ps() }), T - 16);
    R.effects.shot(A, B, 0, false, T);
    R.effects.text(B, '−5', '#ff8a8a', T + 145);
    for (const ms of [0, 50, 100, 150, 220, 300, 450, 700]) { R.draw(scene({ pieces: ps() }), T + ms); grab(`${ms} ms`); }
    return frames;
  },
  /** A miss: the beam at half strength, beside the target and on past it. */
  miss: (world, flip) => {
    const { R, C, piece, scene, grab, frames } = setup(world, flip);
    const A = C(7, 20), B = C(8, 17), T = 10000;
    R.home(28, [A, B]);
    const ps = () => [piece(A, { leader: true }), piece(B, { side: 1, faction: 'orrin', pool: 12 })];
    R.draw(scene({ pieces: ps() }), T - 16);
    R.effects.shot(A, B, 0, true, T);
    R.effects.text(B, 'miss', '#9aa3c7', T + 145);
    for (const ms of [100, 200, 350, 600]) { R.draw(scene({ pieces: ps() }), T + ms); grab(`${ms} ms`); }
    return frames;
  },
  /** A kill: the fall (flash, kneel, lying), then the body left in the hex. */
  kill: (world, flip) => {
    const { R, g, C, piece, scene, grab, frames } = setup(world, flip);
    const A = C(5, 19), B = C(8, 17), T = 10000, dead = g.troopers.find((t) => t.side === 1);
    R.home(28, [A, B]);
    const ps = (dying) => [piece(A), piece(B, { id: dead.id, side: 1, faction: dead.faction, pool: dead.pool, dying })];
    R.draw(scene({ pieces: ps() }), T - 16);
    R.effects.shot(A, B, 0, false, T);
    for (const ms of [150, 250, 400, 600]) { R.draw(scene({ pieces: ps(ms - 145) }), T + ms); grab(`${ms} ms`); }
    R.draw(scene({ pieces: [piece(A)], bodies: [{ id: dead.id, cell: B }] }), T + 3000);
    grab('the body, later');
    return frames;
  },
  /** The red side firing (a Vell): its beam colour and muzzle on the left. */
  red: (world, flip) => {
    const { R, C, piece, scene, grab, frames } = setup(world, flip);
    const A = C(5, 19), B = C(8, 17), T = 10000;
    R.home(28, [A, B]);
    const ps = () => [piece(A), piece(B, { side: 1, faction: 'vell', pool: 6 })];
    R.draw(scene({ pieces: ps() }), T - 16);
    R.effects.shot(B, A, 1, false, T);
    for (const ms of [50, 120, 200, 300]) { R.draw(scene({ pieces: ps() }), T + ms); grab(`${ms} ms`); }
    return frames;
  },
  /** A busy fire beat: five shots at three targets, timed as playback times them (one a kill, one a miss, one returned). */
  volley: (world, flip) => {
    const { R, C, piece, scene, grab, frames } = setup(world, flip);
    const at = [C(4, 20), C(6, 20), C(8, 20), C(10, 20), C(6, 16), C(8, 15), C(10, 16)], T = 10000;
    const side = [0, 0, 0, 0, 1, 1, 1], faction = ['terrans', 'terrans', 'terrans', 'terrans', 'orrin', 'orrin', 'vell'];
    const pool = side.map((s) => (s ? 9 : 10));
    R.home(28, at);
    // [from, to, shock]: 0 and 2 both hit 4 (2 downs it), 1 misses 5, 3 hits 6, and 6 fires back at 3
    const shots = [[0, 4, 4], [1, 5, 0], [2, 4, 6], [3, 6, 3], [6, 3, 2]].map(([from, to, shock]) => ({ kind: 'fire', from, to, shock, miss: !shock }));
    const before = { cell: at, air: at.map(() => false), shock: at.map(() => 0), down: at.map(() => false), pool, owner: [], victoryCells: [] };
    const times = window.beatTimes ? window.beatTimes(before, [{ kind: 'fire', wave: 'all', shots }], 0, { beam: 145, blast: 260 })
      : { shots: shots.map(() => ({ start: 0, hit: 145 })), falls: new Map([[4, 145]]) };
    const ps = (ms) => at.map((cell, id) => {
      const fall = times.falls.get(id);
      return piece(cell, { id, side: side[id], faction: faction[id], pool: pool[id], dying: fall !== undefined && ms >= fall ? ms - fall : undefined });
    });
    R.draw(scene({ pieces: ps(-16) }), T - 16);
    shots.forEach((sh, i) => {
      const { start, hit } = times.shots[i], line = window.beatTimes ? 0 : i % 3; // older checkouts stacked by hand
      R.effects.shot(at[sh.from], at[sh.to], side[sh.from], sh.miss, T + start);
      R.effects.text(at[sh.to], sh.miss ? 'miss' : `−${sh.shock}`, sh.miss ? '#9aa3c7' : '#ff8a8a', T + hit, line);
    });
    const label = window.beatTimes ? '' : ' (all at once)';
    for (const ms of [60, 180, 300, 420, 560, 750, 1000, 1300]) { R.draw(scene({ pieces: ps(ms) }), T + ms); grab(`${ms} ms${label}`); }
    return frames;
  },
  /** A bomb: the shell in flight, the scatter, the booms, the smoke, and a hit. */
  bomb: (world, flip) => {
    const { R, g, C, piece, scene, grab, frames } = setup(world, flip);
    const A = C(4, 19), AIM = C(8, 17), LAND = C(9, 17);
    R.home(28, [A, AIM]);
    const cells = [LAND, ...[0, 1, 2, 3, 4, 5].map((d) => g.grid.nbr[LAND * 6 + d]).filter((x) => x >= 0)];
    const ps = () => [piece(A), piece(LAND, { side: 1, faction: 'vell', pool: 6 })];
    R.draw(scene({ pieces: ps() }), 9000);
    R.effects.arc(A, AIM, 10000);
    for (const ms of [250, 500, 750]) { R.draw(scene({ pieces: ps() }), 10000 + ms); grab(`in flight, ${ms} ms`); }
    R.effects.arrow(AIM, LAND, 20000);
    R.effects.blast(cells, LAND, 20200);
    R.effects.hit(LAND, 20260);
    for (const ms of [100, 280, 360, 440, 600, 900, 1300]) { R.draw(scene({ pieces: ps() }), 20000 + ms); grab(`blast, ${ms} ms`); }
    return frames;
  },
  /**
   * Bomb craters (the craters parameter): a clear, a forest and a broken hex as they are, then each
   * turned to a crater. Cropped round the hex.
   */
  craters: (world, flip) => {
    const { R, g, scene, grab, frames } = setup(world, flip);
    const nbrs = (c) => [0, 1, 2, 3, 4, 5].map((d) => g.grid.nbr[c * 6 + d]).filter((x) => x >= 0);
    // the hex of a type with the most neighbours of its own type, as near the middle of the board as there is one
    // (near an edge the view can't centre on it)
    const pick = (type) => {
      for (const [r0, r1, k0, k1] of [[10, 14, 5, 11], [8, 16, 4, 12], [6, 18, 3, 13], [0, 99, 0, 99]]) {
        let best = -1, score = -1;
        for (let c = 0; c < g.grid.N; c++) {
          const r = sim.rowOf(g.grid, c), k = sim.colOf(g.grid, c);
          if (r < r0 || r > r1 || k < k0 || k > k1 || g.terrain[c] !== type) continue;
          const s = nbrs(c).filter((n) => g.terrain[n] === type).length;
          if (s > score) { score = s; best = c; }
        }
        if (best >= 0) return best;
      }
      throw new Error('no hex of type ' + type + ' in ' + world);
    };
    const cells = [['clear', sim.CLEAR], ['forest', sim.FOREST], ['broken', sim.BROKEN]].map(([name, t]) => [name, pick(t)]);
    const shoot = (label) => {
      for (const [name, c] of cells) { R.home(28, [c]); R.draw(scene(), 10000); grab(name + ': ' + label, c, 80); }
    };
    shoot('as is');
    for (const [, c] of cells) g.terrain[c] = sim.CRATER;
    R.setGame(g, flip);
    R.layout({ top: 0, bottom: 0 });
    shoot('crater');
    return frames;
  },
  /** The whole board with both squads on it, as the opening shows it. */
  board: (world, flip) => {
    const { R, g, piece, scene, grab, frames } = setup(world, flip);
    R.overview();
    const ps = g.troopers.map((t) => piece(t.cell, { id: t.id, side: t.side, faction: t.faction, pool: t.pool, leader: t.leader, air: t.air ? 1 : 0 }));
    R.draw(scene({ pieces: ps }), 10000);
    grab('the whole board');
    return frames;
  },
  /** The victory sites unowned, held by side 0 and by side 1, through the beacon's four frames. */
  beacons: (world, flip) => {
    const { R, g, scene, grab, frames } = setup(world, flip);
    R.home(20, g.victory.map((v) => v.cell));
    const owners = g.victory.map((_, i) => (i % 3) - 1);
    for (let f = 0; f < 4; f++) { R.draw(scene({ owners }), 60000 + f * 330); grab(`frame ${f} (owners ${owners.join(', ')})`); }
    return frames;
  },
  /** A trooper takes a site no one held: the beacon flares white, then blue, under the "yours" callout. */
  capture: (world, flip) => takeSite(world, flip, [[-1, 0, 'terrans']]),
  /** Recaptures straight across: red to blue (a Terran on it), then blue to red (a Vell). */
  recapture: (world, flip) => takeSite(world, flip, [[1, 0, 'orrin'], [0, 1, 'vell']]),
  /** The flare with nothing on the pad, to see all of it: taken by blue, then by red. */
  flare: (world, flip) => takeSite(world, flip, [[-1, 0, null], [-1, 1, null]]),
  /** The capture with reduced motion: the beacon only holds all lit, in the new colour. */
  captureStill: (world, flip) => takeSite(world, flip, [[-1, 0, 'terrans'], [1, 0, 'orrin']], true),
  /** Plotting: a move that takes off, a fire order, overwatch, and the destination label. */
  plans: (world, flip) => {
    const { R, g, C, piece, scene, grab, frames } = setup(world, flip);
    const A = C(5, 19), D = C(8, 20), W = C(3, 20), E = C(9, 16), target = g.troopers.find((t) => t.side === 1);
    target.cell = E; // presentation only: this game is never played
    R.home(28, [A, D]);
    const plans = [
      { from: A, side: 0, selected: true, air: false, d: { path: [C(5, 18), C(6, 17), C(6, 16)], fire: 0, target: -1, dodge: 0, overwatch: 0, air: true } },
      { from: D, side: 0, selected: false, d: { path: [], fire: 2, target: target.id, dodge: 0, overwatch: 0 } },
      { from: W, side: 0, selected: false, d: { path: [], fire: 0, target: -1, dodge: 0, overwatch: 2 } },
    ];
    const ps = [piece(A, { selected: true }), piece(D), piece(W, { done: true }), piece(E, { side: 1, faction: target.faction, pool: target.pool })];
    R.draw(scene({ pieces: ps, plans, dest: { cell: C(6, 16), label: 'take off · 7 pts · seen by 2' } }), 70000);
    grab('plotting');
    return frames;
  },
  /**
   * The opening drop: the whole board, both sides dropping in a trooper at a
   * time (back rows first, 70 ms apart as in main.js), then the zoom in to the
   * squad. Close-ups follow one trooper from its streak to its dust.
   */
  drop: (world, flip) => {
    const { R, g, piece, scene, grab, frames } = setup(world, flip);
    const DROP_MS = 700, GAP = 70, T = 20000;
    const mine = g.troopers.filter((t) => t.side === 0);
    R.home(24, mine.map((t) => t.cell));
    const to = R.camera(), from = R.overview();
    const midY = R.centres.reduce((s, c) => s + c[1], 0) / R.centres.length;
    const order = [...g.troopers].sort((a, z) => Math.abs(R.centres[z.cell][1] - midY) - Math.abs(R.centres[a.cell][1] - midY) || a.id - z.id);
    const at = new Map(order.map((t, i) => [t.id, i * GAP]));
    for (const t of order) if (!t.air) R.effects.dust(t.cell, T + at.get(t.id) + DROP_MS);
    const ps = (ms) => g.troopers.map((t) => {
      const u = (ms - at.get(t.id)) / DROP_MS;
      return piece(t.cell, { id: t.id, side: t.side, faction: t.faction, pool: t.pool, leader: t.leader, air: t.air ? 1 : 0, drop: u >= 1 ? undefined : Math.max(0, u) });
    });
    const first = order.find((t) => t.side === 0 && !t.air) ?? order[0], f0 = at.get(first.id);
    for (const ms of [100, 250, 400, 550, 700, 850, 1100]) { R.draw(scene({ pieces: ps(f0 + ms) }), T + f0 + ms); grab(`close-up, ${ms} ms into its fall`, first.cell, 60); }
    for (const ms of [200, 500, 900, 1300]) { R.draw(scene({ pieces: ps(ms) }), T + ms); grab(`${ms} ms`); }
    const end = (order.length - 1) * GAP + DROP_MS;
    for (const u of [0, 0.5, 1]) { R.setCamera(R.cameraBetween(from, to, u)); R.draw(scene({ pieces: ps(end + 400) }), T + end + 400); grab(`zoom ${u * 100}%`); }
    return frames;
  },
  /** Figures: a flying leader, a Vell, swarms of three (flying) and two (hurt), through the flame and wobble frames. */
  figures: (world, flip) => {
    const { R, C, piece, scene, grab, frames } = setup(world, flip);
    const F = C(6, 16), V = C(9, 16), S = C(8, 18), S2 = C(10, 18);
    R.home(28, [F, V, S]);
    const ps = () => [piece(F, { faction: 'orrin', air: 1, leader: true }), piece(V, { side: 1, faction: 'vell', pool: 6, id: 3 }),
      piece(S, { side: 1, faction: 'vell', pool: 6, count: 3, id: 5, air: 1 }), piece(S2, { side: 1, faction: 'vell', pool: 6, count: 2, id: 7, shock: 3 })];
    for (const ms of [0, 110, 420, 840, 1260]) { R.draw(scene({ pieces: ps() }), 50000 + ms); grab(`${ms} ms`); }
    R.draw(scene({ pieces: ps(), still: true }), 50000);
    grab('held still (playback)');
    return frames;
  },
};

/**
 * A victory site changing hands, as playback shows it: the scene's owner
 * switches at the capture time and the flare plays over the held-still site,
 * with the callout. \`takes\` is [from, to, faction of who's standing there (null: no one)].
 * Frames are cropped round the site; the last of each is the whole screen.
 */
function takeSite(world, flip, takes, still = false) {
  const { R, g, piece, scene, grab, frames } = setup(world, flip);
  R.reducedMotion = still || !!window.REDUCED;
  const v = g.victory[0].cell, n = g.victory.findIndex((x) => x.cell === v);
  R.home(28, [v]);
  R.reveal(v);
  takes.forEach(([from, to, faction], j) => {
    const T = 10000 + j * 10000, owners = (ms) => g.victory.map((_, i) => (i === n ? (ms >= 0 ? to : from) : -1));
    const ps = faction ? [piece(v, { side: to, faction, pool: faction === 'vell' ? 6 : 9, id: 40 + j })] : [];
    const draw = (ms) => R.draw(scene({ pieces: ps, owners: owners(ms), still: true }), T + ms);
    draw(-100);
    R.effects.capture(v, to, T);
    if (faction) R.effects.text(v, to === 0 ? 'yours' : 'theirs', ['#3d8bff', '#ff4d5e'][to], T, 1);
    const who = from < 0 ? 'no one' : ['blue', 'red'][from];
    for (const ms of [-50, 0, 40, 100, 150, 250, 400, 600]) { draw(ms); grab(`${who} → ${['blue', 'red'][to]}, ${ms} ms`, v); }
    if (j === 0) { draw(100); grab('100 ms, the whole screen'); }
  });
  return frames;
}

/** Busy scenes timed in the page: plotting with every unit's orders, and playback with shots and a bomb. */
function timeDraw(world, zoomedOut) {
  const { R, g, C, scene } = setup(world, false);
  const all = g.troopers.map((t) => ({ id: t.id, x: R.centres[t.cell][0], y: R.centres[t.cell][1], cell: t.cell, side: t.side, faction: t.faction,
    shock: 2, pool: t.pool, leader: t.leader, count: 1, air: t.id % 3 === 0 ? 1 : 0 }));
  const mine = all.filter((p) => p.side === 0), theirs = all.filter((p) => p.side === 1);
  R.home(24, mine.map((p) => p.cell));
  if (zoomedOut) for (let z = 0; z < 20; z++) R.zoom(0.5, 195, 400);
  const plans = mine.map((p, i) => ({ from: p.cell, side: 0, selected: i === 0, air: false,
    d: { path: [p.cell - 17, p.cell - 34, p.cell - 51].filter((c) => c >= 0), fire: i % 2 ? 2 : 0, target: theirs[0].id, dodge: 0, overwatch: i % 3 === 2 ? 2 : 0, air: i === 0 } }));
  const bodies = theirs.slice(0, 2).map((t, i) => ({ id: t.id, cell: C(4 + 8 * i, 12) }));
  const base = { ...scene(), pieces: all, owners: g.victory.map((_, i) => (i % 3) - 1) };
  const time = (fn, n) => { const t0 = performance.now(); for (let i = 0; i < n; i++) fn(i); return (performance.now() - t0) / n; };
  const plot = time((i) => R.draw({ ...base, plans, bodies }, 1000 + i * 16), 120);
  const blast = [C(8, 12), ...[0, 1, 2, 3, 4, 5].map((d) => g.grid.nbr[C(8, 12) * 6 + d])];
  const playback = time((i) => {
    const now = 100000 + i * 16;
    if (i % 44 === 0) {
      for (let s = 0; s < Math.min(4, mine.length, theirs.length); s++) {
        R.effects.shot(mine[s].cell, theirs[s].cell, 0, s === 3, now);
        R.effects.text(theirs[s].cell, '−3', '#ff8a8a', now + 145, s % 3);
      }
      R.effects.blast(blast, C(8, 12), now);
    }
    R.draw({ ...base, bodies, still: true }, now);
  }, 240);
  // the opening drop at its busiest: the whole board, everyone mid-fall with a streak or jets, dust landing
  let drop = null;
  if (R.overview) {
    R.overview();
    drop = time((i) => R.draw({ ...base, pieces: all.map((p, j) => ({ ...p, shock: 0, drop: ((i * 7 + j * 13) % 100) / 100 })) }, 200000 + i * 16), 120);
  }
  return { plot: +plot.toFixed(1), playback: +playback.toFixed(1), drop: drop === null ? '-' : +drop.toFixed(1) };
}

/** The contact sheet: each scene's frames in a row, at their real size divided by the scale. */
function contactSheet(dir, shots) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const rows = shots.map(({ title, files }) => `<h2>${esc(title)}</h2><div class=row>${files.map(({ file, label }) =>
    `<figure><a href="${file}"><img src="${file}" alt="${esc(label)}"></a><figcaption>${esc(label)}</figcaption></figure>`).join('')}</div>`).join('\n');
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><meta charset=utf-8><title>Star Troopers render shots</title>
<style>body{background:#18181c;color:#ddd;font:14px system-ui;margin:16px}h2{font-size:15px;margin:24px 0 8px}
.row{display:flex;gap:8px;overflow-x:auto}figure{margin:0}img{width:${Math.round(390 / 2)}px;image-rendering:pixelated;display:block}
figcaption{font-size:12px;color:#aaa;margin-top:4px}</style>
<p>Drawn with the real renderer. Click a frame for full size.</p>
${rows}`);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: perf ? 3 : scale });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/__render-shots.html', (r) => r.fulfill({ contentType: 'text/html', body: PAGE }));
  await page.goto(BASE + '__render-shots.html');
  await page.waitForFunction(() => window.ready, null, { timeout: 10000 });

  if (perf) {
    const throttle = Number(opt('throttle', 4));
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    const zoomedOut = args.includes('zoomed-out');
    console.log(`draw() in ms per frame, CPU throttled ${throttle}×, ${zoomedOut ? 'zoomed out' : 'opening zoom'} (${BASE})`);
    for (const w of worlds) {
      const r = await page.evaluate(`(${timeDraw})(${JSON.stringify(w)}, ${zoomedOut})`);
      console.log(`  ${w.padEnd(5)} plotting ${r.plot}  playback ${r.playback}  drop ${r.drop}`);
    }
  } else {
    if (!outDir) { console.error('Usage: node star-troopers/tools/render-shots.cjs <out-dir> [scene ...] [world=...] [flip] [scale=2]'); process.exit(2); }
    fs.mkdirSync(outDir, { recursive: true });
    const names = args.slice(1).filter((a) => SCENES[a]);
    const shots = [];
    for (const name of names.length ? names : Object.keys(SCENES)) {
      for (const w of worlds) {
        const frames = await page.evaluate(`window.REDUCED = ${reduced}; window.takeSite = ${takeSite}; (${SCENES[name]})(${JSON.stringify(w)}, ${flip})`);
        const tag = `${flip ? '-flip' : ''}${reduced ? '-reduced' : ''}`;
        const files = frames.map((f, i) => {
          const file = `${name}-${w}${tag}-${String(i).padStart(2, '0')}.png`;
          fs.writeFileSync(path.join(outDir, file), Buffer.from(f.url.split(',')[1], 'base64'));
          return { file, label: f.label };
        });
        shots.push({ title: `${name} · ${w}${flip ? ' · flipped' : ''}${reduced ? ' · reduced motion' : ''}`, files });
        console.log(`${name} ${w}: ${files.length} frames`);
      }
    }
    contactSheet(outDir, shots);
    console.log(`wrote ${path.join(outDir, 'index.html')}`);
  }
  await browser.close();
  if (errors.length) { console.error('page errors:\n  ' + errors.join('\n  ')); process.exit(1); }
})();
