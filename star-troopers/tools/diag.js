// How each faction spends its points and where its shock comes from, with
// each side's CPU level set separately (from #103; DESIGN.md, Measurements
// 13 and 14), and how swarms play (#100). Plays the browser settings over
// worker threads; half the games swap sides, and each level follows its
// faction.
//
// Usage: node star-troopers/tools/diag.js games f0 f1 lvl0 lvl1 [key=value ...]
//   forces=lighter|standard, terrain=open|some|dense: browser settings; swarms=off: the feature flag
//   seed=N        first seed (default 120000)
//   p=k:v,...     sim parameters over the browser settings (e.g. p=swarmPool:0)
//   squads=vell:8,...  squad sizes by faction, over the forces setting's (as measure.js)
//   aiA=k:v,...   CPU options for f0's side; aiB=... for f1's
//   log=1         print every order and shot of every game instead (one thread)
// e.g. node star-troopers/tools/diag.js 200 vell terrans hard hard aiA=swarmPlan:0
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';
import { createGame, resolveTurn, living, DRAW, orderMoveCost, spendable, halfDodge, endAir, swarmsOf, swarmDodge, dodgeValue } from '../src/sim.js';
import { createAI } from '../src/ai.js';
import { paramsFor, DEFAULT_SETTINGS } from '../src/settings.js';

const blank = () => ({ games: 0, wins: 0, turns: 0, captures: 0,
  s: [1, 2].map(() => ({ n: 0, room: 0, move: 0, fire: 0, dodge: 0, ow: 0, launch: 0, air: 0, half: 0, dodgeHalfPts: 0,
    takeoff: 0, landed: 0, onHex: 0 })),
  took: { fire1: 0, fire2: 0, blast1: 0, blast2: 0, blastAir1: 0, blastAir2: 0, still2: 0, fire: 0, overwatch: 0, blast: 0, fireN: 0, owN: 0, blastN: 0, onHex: 0, offHex: 0, air: 0, ground: 0 },
  dealt: { fire: 0, overwatch: 0, blast: 0, blastFriendly: 0 },
  shots: { n: 0, attack: 0, defence: 0, miss: 0, pts: 0 },
  shotsIn: { n: 0, attack: 0, defence: 0, miss: 0 },
  bombs: { n: 0, pts: 0, exact: 0, off: 0, sd: 0 },
  bombsIn: { n: 0, exact: 0 },
  // Swarms: trooper-stages starting with a swarm mate, and those spent
  // dodging (3+ points) for mates who shoot or bomb, or with mates at all
  // (cover, by stage); pooled shots fired;
  // dodge added by mates to shots taken; bombs that hit 2+ of a side.
  swarm: { stages: 0, shared: 0, detail: 0, cover1: 0, cover2: 0, pooled: 0, shotsIn: 0, mateDodge: 0, multiBlast: 0, multiHits: 0 },
  downs: 0, troopers: 0 });

function play(/** @type {any} */ job) {
  const { seed, f0, f1, l0, l1, settings, over, ai0, ai1, log, squads } = job;
  const sizes = { ...(squads[f0] ? { squad0: squads[f0] } : {}), ...(squads[f1] ? { squad1: squads[f1] } : {}) };
  const game = createGame({ ...paramsFor({ ...DEFAULT_SETTINGS, ...settings, you: f0, enemy: f1 }, seed, { swarms: settings.swarms !== 'off' }), ...sizes, ...over });
  const ais = [0, 1].map((side) => createAI(side, (seed * 31 + side * 7 + 1) >>> 0, { level: side ? l1 : l0, ...(side ? ai1 : ai0) }));
  const st = [blank(), blank()];
  const hexes = new Set(game.victory.map((v) => v.cell));
  for (const t of game.troopers) st[t.side].troopers++;
  const lines = [];
  while (game.winner < 0) {
    const x = ais[0].plan(game), y = ais[1].plan(game);
    const orders = game.troopers.map((t) => (t.side ? y : x)[t.id]);
    const stage = game.stage;
    const startAir = game.troopers.map((t) => t.air);
    const onHexStart = game.troopers.map((t) => hexes.has(t.cell) && !t.air);
    const halfs = game.troopers.map((t) => halfDodge(t, orders[t.id]));
    // Swarm mates where everyone starts the stage (fire uses those places),
    // and the dodge they add to each trooper's defence.
    const mates = game.troopers.map((t) => [...new Set(swarmsOf(game, t).flat())].filter((m) => m !== t));
    const own = (/** @type {any} */ m) => dodgeValue(game, m, orders[m.id]?.dodge ?? 0, halfs[m.id]);
    const mateDodge = game.troopers.map((t) => (t.down ? 0 : swarmDodge(game, t, own) - own(t)));
    if (log) lines.push(`-- turn ${game.turn} stage ${stage}`);
    for (const t of living(game)) {
      const o = orders[t.id];
      const a = st[t.side].s[stage - 1];
      a.n++;
      a.room += spendable(game, t);
      if (t.air) a.air++;
      if (onHexStart[t.id]) a.onHex++;
      const sw = st[t.side].swarm;
      sw.stages++;
      if (mates[t.id].length) {
        sw.shared++;
        if (o && o.dodge >= 3 && mates[t.id].some((m) => (orders[m.id]?.fire ?? 0) > 0 || (orders[m.id]?.launch ?? 0) > 0)) sw.detail++;
        if (o && o.dodge >= 3) sw[stage === 1 ? 'cover1' : 'cover2']++;
      }
      if (!o) continue;
      const mc = orderMoveCost(game, t, o);
      a.move += mc; a.fire += o.fire; a.dodge += o.dodge; a.ow += o.overwatch; a.launch += o.launch ?? 0;
      if (o.dodge > 0 && halfs[t.id]) { a.half++; a.dodgeHalfPts += o.dodge; }
      if (!t.air && endAir(t, o)) a.takeoff++;
      if (t.air && !endAir(t, o)) a.landed++;
      if (log) lines.push(`  ${t.side}:${t.faction[0]}${t.id} ${t.air ? 'A' : 'g'} c${t.cell} sh${t.shock}/${t.pool} room${spendable(game, t)} mv${mc}${o.path.length ? `(${o.path.length}c${endAir(t, o) !== t.air ? (endAir(t, o) ? '^' : 'v') : ''})` : endAir(t, o) !== t.air ? (endAir(t, o) ? '(^)' : '(v)') : ''} f${o.fire}${o.target >= 0 ? '@' + o.target : ''} d${o.dodge}${halfs[t.id] ? '/2' : ''} ow${o.overwatch} L${o.launch ?? 0}${onHexStart[t.id] ? ' HEX' : ''}${mates[t.id].length ? ` mates[${mates[t.id].map((m) => m.id)}]` : ''}`);
    }
    const ev = resolveTurn(game, orders);
    const pooled = new Set();
    /** @type {Map<number, Set<number>>} */
    const blastHits = new Map();
    for (const s of ev.shots) {
      const to = game.troopers[s.to], from = game.troopers[s.from];
      const T = st[to.side], F = st[from.side];
      if (s.kind === 'fire') {
        T.took.fire += s.shock; T.took.fireN++; F.dealt.fire += s.shock; F.shots.n++; F.shots.attack += s.attack; F.shots.defence += s.defence; if (s.miss) F.shots.miss++;
        T.shotsIn.n++; T.shotsIn.attack += s.attack; T.shotsIn.defence += s.defence; if (s.miss) T.shotsIn.miss++;
        const o = orders[s.from];
        if (o && (o.swarmLead ?? -1) === s.from && s.attack > o.fire * from.aim && !pooled.has(s.from)) { pooled.add(s.from); F.swarm.pooled++; }
      } else if (s.kind === 'overwatch') { T.took.overwatch += s.shock; T.took.owN++; F.dealt.overwatch += s.shock; }
      else {
        T.took.blast += s.shock; T.took.blastN++; if (from.side === to.side) F.dealt.blastFriendly += s.shock; else F.dealt.blast += s.shock;
        const k = s.from * 1000 + to.side;
        if (!blastHits.has(k)) blastHits.set(k, new Set());
        /** @type {Set<number>} */ (blastHits.get(k)).add(s.to);
      }
      if (s.kind !== 'blast') { T.swarm.shotsIn++; T.swarm.mateDodge += mateDodge[s.to]; }
      if (s.kind === 'fire') T.took['fire' + stage] += s.shock;
      if (s.kind === 'blast') { T.took['blast' + stage] += s.shock; if (to.air) T.took['blastAir' + stage] += s.shock; if (stage === 2 && !(orders[s.to]?.path?.length)) T.took.still2 += s.shock; }
      if (onHexStart[s.to]) T.took.onHex += s.shock; else T.took.offHex += s.shock;
      const air = s.kind === 'fire' ? startAir[s.to] : to.air;
      if (air) T.took.air += s.shock; else T.took.ground += s.shock;
      if (log) lines.push(`    ${s.kind} ${from.faction[0]}${s.from}->${to.faction[0]}${s.to} ${s.attack} v ${s.defence} roll${s.roll} => ${s.shock}${s.stun ? ' stun' : ''}`);
    }
    for (const [k, ids] of blastHits) if (ids.size >= 2) { const T = st[k % 1000]; T.swarm.multiBlast++; T.swarm.multiHits += ids.size; }
    for (const l of ev.launches) {
      const F = st[game.troopers[l.from].side];
      F.bombs.n++; F.bombs.sd += l.sd; if (l.landed === l.aimed) F.bombs.exact++; if (l.landed < 0) F.bombs.off++;
      const T = st[1 - game.troopers[l.from].side]; T.bombsIn.n++; if (l.landed === l.aimed) T.bombsIn.exact++;
      if (log) lines.push(`    bomb ${l.from} sd${l.sd} die${l.die} ${l.landed === l.aimed ? 'landed' : 'scattered'}`);
    }
    for (const c of ev.captures) st[c.to].captures++;
    for (const d of ev.downs) st[game.troopers[d.id].side].downs++;
  }
  for (const side of [0, 1]) { st[side].games = 1; st[side].turns = game.last?.turn ?? 0; st[side].wins = game.winner === side ? 1 : 0; st[side].draw = game.winner === DRAW ? 1 : 0; }
  // Re-key by role: 'a' is f0's faction at level l0, whichever side it was on.
  return { a: st[job.aSide], b: st[1 - job.aSide], lines };
}

function add(/** @type {any} */ t, /** @type {any} */ s) {
  for (const k of Object.keys(s)) {
    if (typeof s[k] === 'number') t[k] = (t[k] ?? 0) + s[k];
    else if (Array.isArray(s[k])) s[k].forEach((x, i) => add(t[k][i], x));
    else add(t[k], s[k]);
  }
}

if (!isMainThread) {
  parentPort?.postMessage(workerData.jobs.map(play));
} else {
  const args = process.argv.slice(2);
  const [n, fa, fb, la, lb] = [Number(args[0]), args[1], args[2], args[3], args[4]];
  if (!n || !fb || !lb) { console.error('usage: node diag.js games f0 f1 lvl0 lvl1 [key=value ...]'); process.exit(1); }
  const kv = Object.fromEntries(args.slice(5).map((x) => x.split('=')));
  const parse = (/** @type {string|undefined} */ s) => Object.fromEntries((s ?? '').split(',').filter(Boolean).map((x) => { const [k, v] = x.split(':'); return [k, Number.isNaN(Number(v)) ? v : Number(v)]; }));
  const settings = Object.fromEntries(['forces', 'swarms', 'terrain'].filter((k) => kv[k]).map((k) => [k, kv[k]]));
  const first = Number(kv.seed ?? 120000), over = parse(kv.p), aiA = parse(kv.aiA), aiB = parse(kv.aiB);
  const log = Number(kv.log ?? 0);
  const squads = Object.fromEntries((kv.squads ?? '').split(',').filter(Boolean).map((x) => { const [a, b] = x.split(':'); return [a, Number(b)]; }));
  const jobs = [];
  for (let i = 0; i < n; i++) {
    const aSide = i % 2;
    jobs.push(aSide === 0
      ? { seed: first + i, f0: fa, f1: fb, l0: la, l1: lb, ai0: aiA, ai1: aiB, settings, over, aSide, log, squads }
      : { seed: first + i, f0: fb, f1: fa, l0: lb, l1: la, ai0: aiB, ai1: aiA, settings, over, aSide, log, squads });
  }
  const threads = log ? 1 : Math.max(1, Math.min(availableParallelism(), jobs.length));
  const chunks = Array.from({ length: threads }, (_, i) => jobs.filter((_, j) => j % threads === i));
  const res = (await Promise.all(chunks.map((c) => new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: c } });
    w.on('message', ok); w.on('error', no);
  })))).flat();
  if (log) { for (const r of res) console.log(r.lines.join('\n'), '\n'); process.exit(0); }
  const A = blank(), B = blank();
  for (const r of res) { add(A, r.a); add(B, r.b); }
  const pct = (/** @type {number} */ a, /** @type {number} */ b) => `${Math.round((100 * a) / Math.max(1, b))}%`;
  /** @type {Record<string, Record<string, any>>} */
  const out = {};
  for (const [name, X] of /** @type {[string, any][]} */ ([[`${fa}(${la})`, A], [`${fb}(${lb})`, B]])) {
    /** @type {Record<string, any>} */
    const row = {};
    row.win = pct(X.wins, A.wins + B.wins);
    for (const i of [0, 1]) {
      const s = X.s[i], q = (/** @type {number} */ v) => +(v / Math.max(1, s.n)).toFixed(2);
      row[`S${i + 1} room`] = q(s.room); row[`S${i + 1} spent`] = q(s.move + s.fire + s.dodge + s.ow + s.launch);
      row[`S${i + 1} mv/fi/dg/ow/L`] = [s.move, s.fire, s.dodge, s.ow, s.launch].map(q).join('/');
      row[`S${i + 1} air`] = pct(s.air, s.n);
      row[`S${i + 1} dodge½`] = pct(s.dodgeHalfPts, s.dodge);
      row[`S${i + 1} onHex`] = pct(s.onHex, s.n);
    }
    const g = X.games;
    row['took f/ow/bl /game'] = [X.took.fire, X.took.overwatch, X.took.blast].map((v) => (v / g).toFixed(1)).join('/');
    row['took fire S1/S2'] = [X.took.fire1, X.took.fire2].map((v) => (v / g).toFixed(1)).join('/');
    row['took blast S1/S2 (in air)'] = `${(X.took.blast1 / g).toFixed(1)} (${(X.took.blastAir1 / g).toFixed(1)}) / ${(X.took.blast2 / g).toFixed(1)} (${(X.took.blastAir2 / g).toFixed(1)})`;
    row['took blast S2 not moving'] = (X.took.still2 / g).toFixed(1);
    row['took onHex/off'] = [X.took.onHex, X.took.offHex].map((v) => (v / g).toFixed(1)).join('/');
    row['took air/gnd'] = [X.took.air, X.took.ground].map((v) => (v / g).toFixed(1)).join('/');
    row['dealt f/ow/bl /game'] = [X.dealt.fire, X.dealt.overwatch, X.dealt.blast].map((v) => (v / g).toFixed(1)).join('/');
    row['friendly blast'] = (X.dealt.blastFriendly / g).toFixed(2);
    row['shots/game, att v def, miss'] = `${(X.shots.n / g).toFixed(1)}, ${(X.shots.attack / Math.max(1, X.shots.n)).toFixed(1)} v ${(X.shots.defence / Math.max(1, X.shots.n)).toFixed(1)}, ${pct(X.shots.miss, X.shots.n)}`;
    row['bombs/game, exact, sd'] = `${(X.bombs.n / g).toFixed(1)}, ${pct(X.bombs.exact, X.bombs.n)}, ${(X.bombs.sd / Math.max(1, X.bombs.n)).toFixed(1)}`;
    row['swarm: stages shared'] = pct(X.swarm.shared, X.swarm.stages);
    row['swarm: detailed dodgers'] = pct(X.swarm.detail, X.swarm.stages);
    row['swarm: covering S1/S2 (3+ dodge, mates)'] = `${pct(X.swarm.cover1, X.s[0].n)} / ${pct(X.swarm.cover2, X.s[1].n)}`;
    row['swarm: pooled shots/game'] = (X.swarm.pooled / g).toFixed(2);
    row['swarm: mate dodge per shot in'] = (X.swarm.mateDodge / Math.max(1, X.swarm.shotsIn)).toFixed(1);
    row['swarm: bombs hitting 2+/game'] = `${(X.swarm.multiBlast / g).toFixed(2)} (${(X.swarm.multiHits / Math.max(1, X.swarm.multiBlast)).toFixed(1)} each)`;
    row['captures/game'] = (X.captures / g).toFixed(2);
    row['downs/troopers'] = pct(X.downs, X.troopers);
    row.turns = (X.turns / g).toFixed(1);
    out[name] = row;
  }
  console.log(`${n} games, ${JSON.stringify(settings)}${kv.squads ? ' squads=' + kv.squads : ''}${Object.keys(over).length ? ' p=' + JSON.stringify(over) : ''}${kv.aiA ? ' aiA=' + kv.aiA : ''}${kv.aiB ? ' aiB=' + kv.aiB : ''}`);
  const names = Object.keys(out);
  /** @type {Record<string, Record<string, any>>} */
  const T = {};
  for (const m of Object.keys(out[names[0]])) T[m] = Object.fromEntries(names.map((nm) => [nm, out[nm][m]]));
  console.table(T);
}
