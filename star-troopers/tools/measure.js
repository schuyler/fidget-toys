// How the CPU plays the browser game: faction balance and game length, how
// each faction flies, and how far shots go and how much of each squad is
// in sight. Plays every pairing of factions (mirrors included) on the
// browser settings, half the games from each side, split over worker threads.
//
// Usage: node star-troopers/tools/measure.js [gamesPerPairing] [key=value ...]
//   cpu=easy|hard, forces=lighter|standard, terrain=open|some|dense: browser settings; swarms=off: the feature flag
//   seed=N   first seed (default 70000)
//   ai=opt:v,...   CPU options for both sides (createAI's opts), e.g. ai=fly:0
//   terrans=opt:v,... orrin=... vell=...   CPU options for whichever side plays that faction, over ai=
//   only=vell      play only the pairings that include this faction
//   p=key:v,...    sim parameters over the browser settings (tuning, e.g. p=airHold:2 or p=mirror:0)
//   squads=vell:8,orrin:7   squad sizes by faction, over the forces setting's (FORCES in settings.js)
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createGame, resolveTurn, living, los, DRAW, URBAN, endAir, holdsFromAir } from '../src/sim.js';
import { hexDist as hd } from '../src/hex.js';
import { createAI } from '../src/ai.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';

const PAIRS = [['terrans', 'terrans'], ['orrin', 'orrin'], ['vell', 'vell'], ['orrin', 'terrans'], ['terrans', 'vell'], ['orrin', 'vell']];
const FACTIONS = ['terrans', 'orrin', 'vell'];
const BUCKETS = [[0, 3], [4, 6], [7, 10], [11, 20], [21, 99]];

const blankFaction = () => ({ stages: 0, air: 0, landings: 0, landHex: 0, landTown: 0, takeoffs: 0, captures: 0,
  shockAir: 0, shockGround: 0, stagesAir: 0, stagesGround: 0, seen: 0,
  airCaptures: 0, sitAir: 0, sitGround: 0, sitShockAir: 0, sitShockGround: 0 });

/** One game; returns its tallies. */
function play(/** @type {any} */ job) {
  const { settings, seed, f0, f1, ai, over, byFaction, squads } = job;
  const sizes = { ...(squads[f0] ? { squad0: squads[f0] } : {}), ...(squads[f1] ? { squad1: squads[f1] } : {}) };
  const game = createGame({ ...paramsFor({ ...settings, you: f0, enemy: f1 }, seed, { swarms: settings.swarms !== 'off' }), ...sizes, ...over });
  const ais = [0, 1].map((side) => createAI(side, (seed * 31 + side * 7 + 1) >>> 0, { level: settings.cpu, ...ai, ...(byFaction[side ? f1 : f0] ?? {}) }));
  const fac = Object.fromEntries(FACTIONS.map((f) => [f, blankFaction()]));
  const range = BUCKETS.map(() => ({ shots: 0, attack: 0, defence: 0, miss: 0, shock: 0 }));
  let pairs = 0, seeing = 0;
  const dists = [];
  const hexes = new Set(game.victory.map((v) => v.cell));
  while (game.winner < 0) {
    const x = ais[0].plan(game), y = ais[1].plan(game);
    const orders = game.troopers.map((t) => (t.side ? y : x)[t.id]);
    const startAir = game.troopers.map((t) => t.air);
    // in sight at the start of the stage
    const alive = living(game);
    for (const t of alive) {
      const f = fac[t.faction];
      f.stages++;
      if (t.air) { f.air++; f.stagesAir++; } else f.stagesGround++;
      let seen = false;
      for (const e of alive) {
        if (e.side === t.side) continue;
        const v = los(game, e.cell, t.cell, e.air, t.air);
        if (v) seen = true;
        if (t.side === 0) { pairs++; if (v) { seeing++; dists.push(hd(game.grid, e.cell, t.cell)); } }
      }
      if (seen) f.seen++;
    }
    const cells = game.troopers.map((t) => t.cell);
    // Sitting on a victory hex: starting the stage there and not moving off it.
    const sitting = game.troopers.map((t) => !t.down && hexes.has(t.cell) && !(orders[t.id]?.path?.length) ? (t.air ? 'air' : 'ground') : '');
    const ev = resolveTurn(game, orders);
    const took = game.troopers.map(() => 0);
    for (const s of ev.shots) took[s.to] += s.shock;
    game.troopers.forEach((t, i) => {
      if (!sitting[i]) return;
      const f = fac[t.faction];
      if (sitting[i] === 'air') { f.sitAir++; f.sitShockAir += took[i]; } else { f.sitGround++; f.sitShockGround += took[i]; }
    });
    for (const s of ev.shots) {
      const to = game.troopers[s.to];
      // height when hit: fire at the start, overwatch while moving, blasts at the end
      const air = s.kind === 'fire' ? startAir[s.to] : s.kind === 'overwatch' ? (startAir[s.to] || endAir({ ...to, air: startAir[s.to] }, orders[s.to])) : to.air;
      if (air) fac[to.faction].shockAir += s.shock; else fac[to.faction].shockGround += s.shock;
      if (s.kind === 'blast') continue;
      const from = s.kind === 'fire' ? cells[s.from] : null;
      if (from === null) continue;
      const d = hd(game.grid, from, cells[s.to]);
      const b = range[BUCKETS.findIndex(([lo, hi]) => d >= lo && d <= hi)];
      b.shots++; b.attack += s.attack; b.defence += s.defence; if (s.miss) b.miss++; b.shock += s.shock;
    }
    for (const id of ev.takeoffs) fac[game.troopers[id].faction].takeoffs++;
    for (const h of ev.heights) {
      const t = game.troopers[h.id];
      if (h.air) { fac[t.faction].takeoffs++; continue; }
      const f = fac[t.faction];
      f.landings++;
      if (hexes.has(t.cell)) f.landHex++;
      else if (game.terrain[t.cell] === URBAN) f.landTown++;
    }
    for (const c of ev.captures) {
      const taker = game.troopers.find((t) => !t.down && t.cell === c.cell && (!t.air || holdsFromAir(game.params, t)));
      if (taker) { fac[taker.faction].captures++; if (taker.air) fac[taker.faction].airCaptures++; }
    }
  }
  const allHexes = game.winner !== DRAW && game.victory.every((v) => v.owner === game.winner);
  const wiped = living(game, 0).length === 0 || living(game, 1).length === 0;
  return { key: `${f0}/${f1}`, f0, f1, winner: game.winner, turns: game.last?.turn ?? 0, atLimit: (game.last?.turn ?? 0) >= game.params.turnLimit && !allHexes && !wiped,
    allHexes, wiped, fac, range, pairs, seeing, dists };
}

if (!isMainThread) {
  parentPort?.postMessage(workerData.jobs.map(play));
} else {
  const args = process.argv.slice(2);
  const per = Number(args[0] ?? 100);
  let first = 70000;
  /** @type {Record<string, any>} */
  let ai = {};
  /** @type {Record<string, any>} */
  let over = {};
  /** @type {Record<string, Record<string, any>>} */
  const byFaction = {};
  let only = '';
  /** @type {Record<string, number>} */
  let squads = {};
  const settings = { ...DEFAULT_SETTINGS, cpu: 'hard' };
  for (const kv of args.slice(1)) {
    const [k, v] = kv.split('=');
    if (k === 'seed') first = Number(v);
    else if (k === 'p') over = Object.fromEntries(v.split(',').map((x) => { const [a, b] = x.split(':'); return [a, Number.isNaN(Number(b)) ? b : Number(b)]; }));
    else if (k === 'only') only = v;
    else if (k === 'squads') squads = Object.fromEntries(v.split(',').map((x) => { const [a, b] = x.split(':'); return [a, Number(b)]; }));
    else if (FACTIONS.includes(k)) byFaction[k] = Object.fromEntries(v.split(',').map((x) => { const [a, b] = x.split(':'); return [a, b === '0' ? false : b === '1' ? true : Number.isNaN(Number(b)) ? b : Number(b)]; }));
    else if (k === 'ai') ai = Object.fromEntries(v.split(',').map((x) => { const [a, b] = x.split(':'); return [a, b === '0' ? false : b === '1' ? true : b]; }));
    else /** @type {any} */ (settings)[k] = v;
  }
  const jobs = [];
  const played = PAIRS.filter(([a, b]) => !only || a === only || b === only);
  for (const [a, b] of played) {
    for (let n = 0; n < per; n++) jobs.push({ settings, seed: first + n, f0: n % 2 ? b : a, f1: n % 2 ? a : b, ai, over, byFaction, squads });
  }
  const threads = Math.min(availableParallelism(), 8);
  const chunks = Array.from({ length: threads }, (_, i) => jobs.filter((_, j) => j % threads === i));
  const results = (await Promise.all(chunks.map((c) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: c } });
    w.on('message', resolve);
    w.on('error', reject);
  })))).flat();

  console.log(`settings: ${JSON.stringify({ cpu: settings.cpu, forces: settings.forces, swarms: settings.swarms ?? 'on', terrain: settings.terrain })}${Object.keys(ai).length ? ` ai: ${JSON.stringify(ai)}` : ''}${Object.keys(over).length ? ` p: ${JSON.stringify(over)}` : ''}${Object.keys(byFaction).length ? ` by faction: ${JSON.stringify(byFaction)}` : ''}${Object.keys(squads).length ? ` squads: ${JSON.stringify(squads)}` : ''}`);
  // 1. Balance and game length.
  /** @type {Record<string, any>} */
  const bal = {};
  for (const [a, b] of played) {
    const r = results.filter((g) => g.key === `${a}/${b}` || g.key === `${b}/${a}`);
    let aw = 0, bw = 0, turns = 0, lim = 0, all = 0, wiped = 0;
    for (const g of r) {
      turns += g.turns;
      if (g.atLimit) lim++;
      if (g.allHexes) all++;
      if (g.wiped) wiped++;
      if (g.winner === DRAW) continue;
      const w = g.winner === 0 ? g.f0 : g.f1;
      if (a === b) { if (g.winner === 0) aw++; else bw++; } else if (w === a) aw++; else bw++;
    }
    bal[a === b ? `${a} mirror (side 0's share)` : `${a} v ${b}`] = {
      [`first's share`]: `${Math.round((100 * aw) / Math.max(1, aw + bw))}%`, draws: r.length - aw - bw,
      turns: +(turns / r.length).toFixed(1), 'all three hexes': `${Math.round((100 * all) / r.length)}%`,
      'wiped out': `${Math.round((100 * wiped) / r.length)}%`, 'at the limit': `${Math.round((100 * lim) / r.length)}%`,
    };
  }
  console.log('\nBalance and game length');
  console.table(bal);
  // 2. How each faction flies.
  /** @type {Record<string, any>} */
  const fl = {};
  for (const f of FACTIONS) {
    const t = blankFaction();
    for (const g of results) for (const [k, v] of Object.entries(g.fac[f])) /** @type {any} */ (t)[k] += v;
    fl[f] = {
      'in the air': `${Math.round((100 * t.air) / Math.max(1, t.stages))}%`,
      'take-offs': t.takeoffs, landings: t.landings,
      'on a hex': `${Math.round((100 * t.landHex) / Math.max(1, t.landings))}%`,
      'on a building': `${Math.round((100 * t.landTown) / Math.max(1, t.landings))}%`,
      captures: t.captures, 'flying': t.airCaptures,
      'shock/stage air': +(t.shockAir / Math.max(1, t.stagesAir)).toFixed(2),
      'shock/stage ground': +(t.shockGround / Math.max(1, t.stagesGround)).toFixed(2),
      'in sight': `${Math.round((100 * t.seen) / Math.max(1, t.stages))}%`,
      'sit air': `${Math.round((100 * t.sitAir) / Math.max(1, t.stages))}%`,
      'sit ground': `${Math.round((100 * t.sitGround) / Math.max(1, t.stages))}%`,
      'sit shock air': +(t.sitShockAir / Math.max(1, t.sitAir)).toFixed(2),
      'sit shock ground': +(t.sitShockGround / Math.max(1, t.sitGround)).toFixed(2),
    };
  }
  console.log('\nHow each faction flies (per trooper-stage; landings: where they put down; a hex is a building too, counted once;\n  captures: flying = taken from the air; sit: stages spent on a victory hex without moving, at each height, and shock per such stage)');
  console.table(fl);
  // 3. Range.
  const tot = BUCKETS.map(() => ({ shots: 0, attack: 0, defence: 0, miss: 0, shock: 0 }));
  for (const g of results) g.range.forEach((/** @type {any} */ b, /** @type {number} */ i) => { for (const k of Object.keys(b)) /** @type {any} */ (tot[i])[k] += b[k]; });
  const all = tot.reduce((s, b) => s + b.shots, 0);
  /** @type {Record<string, any>} */
  const rg = {};
  BUCKETS.forEach(([lo, hi], i) => {
    const b = tot[i];
    if (!b.shots) return;
    rg[hi > 50 ? `${lo}+ cells` : `${lo}-${hi} cells`] = {
      'share of shots': `${Math.round((100 * b.shots) / all)}%`,
      'attack vs defence': `${(b.attack / b.shots).toFixed(1)} vs ${(b.defence / b.shots).toFixed(1)}`,
      missed: `${Math.round((100 * b.miss) / b.shots)}%`, 'average shock': +(b.shock / b.shots).toFixed(1),
    };
  });
  console.log('\nDirect fire by range');
  console.table(rg);
  const pairs = results.reduce((s, g) => s + g.pairs, 0), seeing = results.reduce((s, g) => s + g.seeing, 0);
  const dists = results.flatMap((g) => g.dists).sort((x, y) => x - y);
  console.log(`Enemy pairs in sight of each other: ${Math.round((100 * seeing) / pairs)}%, median distance ${dists[dists.length >> 1] ?? '-'} cells.`);
  console.log(`${per} games a pairing (shares good to about ±${Math.round(100 / Math.sqrt(per))} points).`);
}
