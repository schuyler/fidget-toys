// What one heavy-weapons trooper (or, with role=android, one android) is
// worth, in regular troopers of its own faction. For each matchup, side A plays five squads against the same
// side B: one trooper short, its usual size, one and two extra, and its
// usual size with one of them heavy weapons. The first four are the ruler
// (how much a trooper moves the win rate); where the heavy squad falls on
// it is the heavy trooper's worth: 1.0 is one regular trooper, 1.5 half
// again (past n+2 it's extrapolated, marked >).
// Every squad plays the same seeds, half from each side of the map, on
// the browser settings, over worker threads. Also reports what heavy
// weapons troopers did: shock dealt by fire, against A's regular troopers'
// fire and bombs.
//
// Usage: node star-troopers/tools/heavy.js [gamesPerSquad] [key=value ...]
//   role=heavy|android        which special trooper to price (default heavy)
//   k=2                        specials per squad (default 1); more of them is a sharper reading for a cheap one
//   a=terrans,orrin            factions that get the special trooper (default both; all three for androids)
//   b=terrans,orrin,vell       their opponents (default all three)
//   cpu=easy|hard, forces=lighter|standard, terrain=open|some|dense (a comma list sweeps it), swarms=off
//   seed=N                     first seed (default 120000)
//   p=key:v,...                sim parameters, e.g. p=overwatchRange:8
// e.g. node star-troopers/tools/heavy.js 400 terrain=open,some,dense
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createGame, resolveTurn, DRAW } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { paramsFor, DEFAULT_SETTINGS, FORCES } from '../src/settings.js';

/** One game: A fields `size` troopers (`heavy` of them heavy weapons) against B's usual squad. */
function play(/** @type {any} */ job) {
  const { settings, seed, aSide, fa, fb, size, heavy, role, over } = job;
  const s = { ...settings, you: aSide === 0 ? fa : fb, enemy: aSide === 0 ? fb : fa };
  const game = createGame({ ...paramsFor(s, seed, { swarms: settings.swarms !== 'off' }), ...over,
    [`squad${aSide}`]: size, [`${role}${aSide}`]: heavy });
  const ais = [0, 1].map((side) => createAI(side, (seed * 31 + side * 7 + 1) >>> 0, { level: settings.cpu }));
  // A's fire and bomb shock dealt, by heavy and regular troopers.
  const st = { hFire: 0, hOver: 0, hShots: 0, rFire: 0, rBomb: 0, rLaunch: 0, hDown: 0, rDown: 0 };
  while (game.winner < 0) {
    const x = ais[0].plan(game), y = ais[1].plan(game);
    const ev = resolveTurn(game, game.troopers.map((t) => (t.side ? y : x)[t.id]));
    for (const sh of ev.shots) {
      const f = game.troopers[sh.from];
      if (f.side !== aSide) continue;
      if (f[role]) { if (sh.kind === 'overwatch') st.hOver += sh.shock; else st.hFire += sh.shock; if (sh.kind !== 'blast') st.hShots++; }
      else if (sh.kind === 'blast') st.rBomb += sh.shock;
      else st.rFire += sh.shock;
    }
    for (const L of ev.launches) if (game.troopers[L.from].side === aSide) st.rLaunch++;
  }
  for (const t of game.troopers) if (t.side === aSide && t.down) { if (t[role]) st.hDown++; else st.rDown++; }
  const winner = game.winner === DRAW ? 'draw' : game.winner === aSide ? 'a' : 'b';
  return { winner, turns: game.last?.turn ?? 0, st };
}

if (!isMainThread) {
  parentPort?.postMessage(workerData.jobs.map((/** @type {any} */ j) => ({ key: j.key, ...play(j) })));
} else {
  const args = process.argv.slice(2);
  const per = Number(args[0] ?? 200);
  let as = /** @type {string[] | null} */ (null), role = 'heavy', specials = 1, bs = ['terrans', 'orrin', 'vell'], first = 120000, terrains = [DEFAULT_SETTINGS.terrain];
  /** @type {Record<string, any>} */
  let over = {};
  /** @type {Record<string, any>} */
  const settings = { ...DEFAULT_SETTINGS };
  for (const kv of args.slice(1)) {
    const [k, v] = kv.split('=');
    if (k === 'a') as = v.split(',');
    else if (k === 'role') role = v;
    else if (k === 'k') specials = Number(v);
    else if (k === 'b') bs = v.split(',');
    else if (k === 'seed') first = Number(v);
    else if (k === 'terrain') terrains = v.split(',');
    else if (k === 'p') over = Object.fromEntries(v.split(',').map((x) => { const [m, n] = x.split(':'); return [m, Number.isNaN(Number(n)) ? n : Number(n)]; }));
    else settings[k] = v;
  }
  if (role !== 'heavy' && role !== 'android') throw new Error(`role=${role}: heavy or android`);
  const roleFactions = role === 'android' ? ['terrans', 'orrin', 'vell'] : ['terrans', 'orrin'];
  const aList = as ?? roleFactions;
  const forces = FORCES[/** @type {keyof typeof FORCES} */ (settings.forces)];
  const SQUADS = (/** @type {number} */ n) => [
    { tag: `${n - 1}`, size: n - 1, heavy: 0 },
    { tag: `${n}`, size: n, heavy: 0 },
    { tag: `${n + 1}`, size: n + 1, heavy: 0 },
    { tag: `${n + 2}`, size: n + 2, heavy: 0 },
    { tag: `${n - specials}+S`, size: n, heavy: specials },
  ];
  const jobs = [];
  for (const terrain of terrains) for (const fa of aList) for (const fb of bs) {
    const n = /** @type {any} */ (forces)[fa];
    for (const q of SQUADS(n)) for (let g = 0; g < per; g++) {
      jobs.push({ key: `${terrain}|${fa}|${fb}|${q.tag}`, settings: { ...settings, terrain }, seed: first + (g >> 1), aSide: g & 1, fa, fb, size: q.size, heavy: q.heavy, role, over });
    }
  }
  const threads = Math.min(availableParallelism(), 8);
  const chunks = Array.from({ length: threads }, (_, i) => jobs.filter((_, j) => j % threads === i));
  const results = (await Promise.all(chunks.map((c) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: c } });
    w.on('message', resolve);
    w.on('error', reject);
  })))).flat();
  /** @type {Map<string, any[]>} */
  const by = new Map();
  for (const r of /** @type {any[]} */ (results)) { if (!by.has(r.key)) by.set(r.key, []); by.get(r.key)?.push(r); }
  /** A's share of games, draws half, as a percentage. */
  const share = (/** @type {string} */ key) => {
    const r = by.get(key) ?? [];
    return (100 * r.reduce((s, g) => s + (g.winner === 'a' ? 1 : g.winner === 'draw' ? 0.5 : 0), 0)) / r.length;
  };
  console.log(`settings: ${JSON.stringify({ cpu: settings.cpu, forces: settings.forces, swarms: settings.swarms ?? 'on' })}${Object.keys(over).length ? `  p: ${JSON.stringify(over)}` : ''}  ${per} games a squad`);
  /** @type {Record<string, any>} */
  const rows = {}, acts = {};
  for (const terrain of terrains) for (const fa of aList) for (const fb of bs) {
    const n = /** @type {any} */ (forces)[fa];
    const k = (/** @type {string} */ tag) => `${terrain}|${fa}|${fb}|${tag}`;
    const ruler = [n - 1, n, n + 1, n + 2].map((m) => share(k(`${m}`)));
    const h = share(k(`${n - specials}+S`));
    // Where h falls on the ruler, in troopers above n − 1, piecewise linear
    // between its points; past the last step it's extrapolated (marked >).
    let worth = NaN, past = false;
    for (let i = 0; i < 3; i++) {
      const last = i === 2;
      if (h <= ruler[i + 1] || last) {
        const d = ruler[i + 1] - ruler[i];
        worth = d > 0 ? i + (h - ruler[i]) / d : NaN;
        past = last && h > ruler[3];
        break;
      }
    }
    const label = `${terrain} ${fa} v ${fb}`;
    // `worth` is in troopers above n − 1 regulars; the squad is n − specials regulars and `specials` of them,
    // so each special is worth (worth + specials − 1) / specials regular troopers.
    const each = (worth + specials - 1) / specials;
    rows[label] = { 'A n-1': Math.round(ruler[0]), 'A n': Math.round(ruler[1]), 'A n+1': Math.round(ruler[2]), 'A n+2': Math.round(ruler[3]),
      [`A n-${specials} +${specials}S`]: Math.round(h), 'S worth': Number.isFinite(each) ? `${past ? '>' : ''}${each.toFixed(2)}` : '?' };
    const hs = by.get(k(`${n - specials}+S`)) ?? [];
    const sum = (/** @type {string} */ f) => hs.reduce((s, g) => s + g.st[f], 0);
    const regs = (n - specials) * hs.length;
    acts[label] = {
      'S fire/game': +(sum('hFire') / hs.length).toFixed(1),
      'S overwatch/game': +(sum('hOver') / hs.length).toFixed(1),
      'S shots/game': +(sum('hShots') / hs.length).toFixed(1),
      'reg fire/game': +(sum('rFire') / regs).toFixed(1),
      'reg bombs/game': +(sum('rBomb') / regs).toFixed(1),
      'reg launches/game': +(sum('rLaunch') / regs).toFixed(1),
      'S down %': Math.round((100 * sum('hDown')) / hs.length),
      'reg down %': Math.round((100 * sum('rDown')) / regs),
    };
  }
  console.log(`\nA's share of games (draws half), by A's squad (n is its usual size: ${aList.map((f) => `${f} ${/** @type {any} */ (forces)[f]}`).join(', ')}); S worth = each ${role} trooper (S) in regular troopers`);
  console.table(rows);
  console.log(`\nWhat the ${role} troopers (S) did, against one of A's regular troopers in the same games (shock dealt per game)`);
  console.table(acts);
  console.log(`One standard error on a share is about ${Math.round(50 / Math.sqrt(per))} points.`);
}
