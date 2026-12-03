// Runs CPU-vs-CPU games without a browser, to tune the rules' numbers and
// measure how the relic hunt plays (DESIGN.md, "What would show it works").
//
// Usage: node outleap/tools/headless.js [games] [key=value ...] [-v]
//
// Any sim parameter can be set, and a comma list sweeps it: every
// combination of the listed values gets its own row. `level=easy|hard`
// sets both CPUs; `level0=` and `level1=` set one each. `first=1` makes
// civ 1 move first (the second mover's extra RP goes to civ 0), to tell the
// seat apart from the move order. `galaxy=mix` cycles small, medium and
// large by game.
//
// The CPU's values (TUNING in src/ai.js) are set with `tune=key:v+key:v`
// for both sides. `try=key:v+key:v` plays that variant against the
// default instead, in civ 0's seat in even games and civ 1's in odd ones,
// and the `try` column is the variant's win rate. Games run over worker
// threads; each is fixed by its seed, so the numbers don't depend on how
// many. For example:
//
//   node outleap/tools/headless.js 40 galaxy=small,medium,large
//   node outleap/tools/headless.js 40 level0=hard level1=easy
//   node outleap/tools/headless.js 1000 galaxy=small,medium,large first=0,1
//   node outleap/tools/headless.js 1000 galaxy=mix try=decay:0.84,decay:0.92
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createGame, act, DRAW, score, NEUTRAL, relicsHeld } from '../src/sim.js';
import { ring, hexDist } from '../src/hex.js';
import { createAI, TUNING } from '../src/ai.js';

/** A relic counts as between the civs when its advantage is within this (as in hunt-sim.js). */
const BETWEEN = 3;

/** `key:v+key:v` as an object of numbers. @param {string|number|undefined} spec */
const parseTune = (spec) => Object.fromEntries(String(spec ?? '').split('+').filter(Boolean)
  .map((kv) => kv.split(':')).map(([k, v]) => { if (!(k in TUNING)) throw new Error(`no such CPU value: ${k}`); return [k, Number(v)]; }));

/**
 * One game, measured. trySeat: the seat the `try` variant plays, -1 for none.
 * @param {{params: Record<string, any>, level0: string, level1: string, first: number, seed: number, tunes: Record<string, number>[], trySeat: number}} job
 */
function playGame({ params, level0, level1, first, seed, tunes, trySeat }) {
  const started = Date.now();
  const game = createGame({ ...params, seed });
  const g = game.grid, toWin = game.params.relicsToWin;
  if (first === 1) {
    game.first = game.current = 1;
    game.civs[1].rp -= game.params.secondRp;
    game.civs[0].rp += game.params.secondRp;
  }
  const ais = [createAI(0, seed * 3 + 1, { level: /** @type {any} */ (level0), tune: tunes[0] }),
    createAI(1, seed * 7 + 2, { level: /** @type {any} */ (level1), tune: tunes[1] })];
  // a relic's side, as seen by civ c: 0 its own, 1 between, 2 the rival's
  const homes = game.civs.map((c) => c.home);
  const side = (/** @type {{start: number}} */ r, /** @type {number} */ c) => {
    const adv = hexDist(g, r.start, homes[c]) - hexDist(g, r.start, homes[1 - c]);
    return Math.abs(adv) <= BETWEEN ? 1 : adv < 0 ? 0 : 2;
  };
  const zone = (/** @type {number} */ cell) => (ring(g, cell) * 3 <= g.R ? 0 : ring(g, cell) * 3 <= 2 * g.R ? 1 : 2);
  const o = {
    seed, winner: -1, winBy: '', first, trySeat, rounds: 0, firstRelic: 0, firstDeliverer: -1,
    jumps: 0, scatters: 0, lost: 0, combats: 0, flips: 0, raids: 0, attacks: 0, taken: 0,
    finds: 0, pickups: 0, pickSide: [0, 0, 0], capC: 0, capS: 0, fights: [0, 0, 0],
    leads: 0, visited: 0, fourths: 0, fourthsBack: 0, towns: [0, 0], techs: 0, ms: 0,
    relics: [0, 0], score: [0, 0], fleets: [0, 0], techsBy: [0, 0],
    // resources, sampled per civ-turn: the bank after income and upkeep (start) and what a turn left unspent (end)
    econ: { turns: 0, start: 0, end: 0, endPeak: 0, idle3: 0, idle6: 0, income: 0, upkeep: 0, starved: 0 },
  };
  /** @type {Set<number>} */ const landed = new Set();
  let leader = 0;
  const atFour = [false, false];
  while (game.winner < 0) {
    const a = /** @type {any} */ (ais[game.current]).next(game);
    // loose relics by hex, so a pickup can be traced to the relic it took
    const loose = new Map(game.relics.flatMap((r, id) => (!r.held && r.cell >= 0 ? [[r.cell, id]] : [])));
    const mover = game.current;
    const ev = act(game, a);
    if ('error' in ev) { console.error('refused', a, ev.error); act(game, { kind: 'end' }); continue; }
    if (game.current !== mover && game.winner < 0) {
      // the mover's turn just ended: what it left unspent
      const left = game.civs[mover].rp;
      o.econ.end += left;
      o.econ.endPeak = Math.max(o.econ.endPeak, left);
      if (left >= game.params.fleetCost) o.econ.idle3++;
      if (left >= 2 * game.params.fleetCost) o.econ.idle6++;
    }
    for (const e of ev) {
      if (e.type === 'income') {
        o.econ.turns++;
        o.econ.start += game.civs[e.civ].rp;
        o.econ.income += e.rp; o.econ.upkeep += e.upkeep; o.econ.starved += e.starved;
      }
      if (e.type === 'jump') { o.jumps++; if (e.scatter) o.scatters++; if (e.lost) o.lost++; else landed.add(e.landed); }
      if (e.type === 'combat') {
        o.combats++;
        if (e.attacker === NEUTRAL || e.defender === NEUTRAL) { if (e.defender === NEUTRAL) o.attacks++; }
        else o.fights[zone(e.cell)]++;
      }
      if (e.type === 'flip' && e.ok) {
        o.flips++;
        if (e.from === NEUTRAL) o.taken++;
        else if (e.from >= 0) o.capS += game.relics.filter((r) => r.held && r.cell === e.cell).length;
      }
      if (e.type === 'raid') o.raids++;
      if (e.type === 'deliver' && o.firstDeliverer < 0) { o.firstDeliverer = e.civ; o.firstRelic = game.turn >> 1; }
      if (e.type === 'find') o.finds++;
      if (e.type === 'pickup') {
        o.pickups++;
        const s = game.stacks.find((x) => x.owner === e.civ && x.cell === e.cell);
        const r = game.relics[loose.get(e.cell) ?? (s ? s.relic : -1)];
        if (r) o.pickSide[side(r, e.civ)]++;
      }
      if (e.type === 'capture') o.capC++;
    }
    const held = [relicsHeld(game, 0), relicsHeld(game, 1)];
    const now = Math.sign(held[1] - held[0]);
    if (now && leader && now !== leader) o.leads++;
    if (now) leader = now;
    for (const c of [0, 1]) {
      if (held[c] >= toWin && !atFour[c]) { atFour[c] = true; o.fourths++; }
      if (held[c] < toWin && atFour[c]) { atFour[c] = false; o.fourthsBack++; }
    }
  }
  o.ms = Date.now() - started;
  o.winner = game.winner;
  o.winBy = game.winBy;
  o.rounds = game.turn >> 1;
  o.visited = landed.size / g.N;
  o.towns = [0, 1].map((c) => game.owner.filter((x) => x === c).length);
  o.techsBy = game.civs.map((c) => c.techs.length);
  o.techs = o.techsBy[0] + o.techsBy[1];
  o.relics = [0, 1].map((c) => relicsHeld(game, c));
  o.score = [score(game, 0), score(game, 1)];
  o.fleets = [0, 1].map((c) => game.stacks.filter((s) => s.owner === c).reduce((a, s) => a + s.fleets, 0));
  return o;
}

if (!isMainThread) {
  parentPort?.postMessage(workerData.jobs.map(playGame));
} else {
  const args = process.argv.slice(2);
  const verbose = args.includes('-v');
  const rest = args.filter((a) => a !== '-v');
  const games = Number(rest[0] ?? 20);
  /** @type {Record<string, (string|number)[]>} */
  const axes = {};
  for (const kv of rest.slice(1)) {
    const [k, v] = kv.split('=');
    axes[k] = v.split(',').map((x) => (isNaN(Number(x)) ? x : Number(x)));
  }

  /** Every combination of the swept values. */
  const combos = (/** @type {Record<string, (string|number)[]>} */ ax) => {
    /** @type {Record<string, string|number>[]} */
    let out = [{}];
    for (const [k, vs] of Object.entries(ax)) out = out.flatMap((x) => vs.map((v) => ({ ...x, [k]: v })));
    return out;
  };

  const rowsOf = combos(axes).map((combo) => {
    const { level = 'hard', level0, level1, first = 0, tune, try: variant, ...params } = combo;
    const both = parseTune(tune), alt = parseTune(variant);
    const sizes = ['small', 'medium', 'large'];
    return { label: Object.entries(combo).map(([k, v]) => `${k}=${v}`).join(' ') || 'defaults',
      jobs: Array.from({ length: games }, (_, n) => {
        const trySeat = variant === undefined ? -1 : n % 2;
        const tunes = [0, 1].map((c) => (c === trySeat ? { ...both, ...alt } : both));
        const p = params.galaxy === 'mix' ? { ...params, galaxy: sizes[n % 3] } : params;
        return { params: p, level0: String(level0 ?? level), level1: String(level1 ?? level), first: Number(first), seed: 1000 + n, tunes, trySeat };
      }) };
  });
  const jobs = rowsOf.flatMap((r, k) => r.jobs.map((j) => ({ ...j, row: k })));
  const threads = Math.max(1, Math.min(availableParallelism(), 8, jobs.length));
  const chunks = Array.from({ length: threads }, (_, i) => jobs.filter((_, j) => j % threads === i));
  const t0 = Date.now();
  const results = (await Promise.all(chunks.map((c) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: c } });
    w.on('message', (/** @type {any[]} */ out) => resolve(out.map((o, i) => ({ ...o, row: c[i].row }))));
    w.on('error', reject);
  })))).flat();

  const pct = (/** @type {number} */ x, /** @type {number} */ of) => (of ? Math.round((100 * x) / of) : 0);
  const per = (/** @type {number} */ x, /** @type {number} */ of) => (of ? +(x / of).toFixed(2) : 0);
  const sum = (/** @type {any[]} */ a, /** @type {(o: any) => number} */ f) => a.reduce((s, o) => s + f(o), 0);
  const play = [], hunt = [], econ = [];
  for (const [k, r] of rowsOf.entries()) {
    const gs = /** @type {any[]} */ (results).filter((o) => o.row === k).sort((a, b) => a.seed - b.seed);
    const n = gs.length;
    if (verbose) {
      console.log(r.label);
      console.table(gs.map((o) => ({ seed: o.seed, winner: o.winner === DRAW ? 'draw' : o.winner, by: o.winBy, rounds: o.rounds,
        towns: o.towns.join('/'), relics: o.relics.join('/'), techs: o.techsBy.join('/'), score: o.score.join('/'), fleets: o.fleets.join('/'),
        fights: o.fights.join('/'), leads: o.leads, fourths: `${o.fourthsBack}/${o.fourths}` })));
    }
    const jumps = sum(gs, (o) => o.jumps);
    const delivered = gs.filter((o) => o.firstDeliverer >= 0);
    const decided = gs.filter((o) => o.winner !== DRAW);
    const se = Math.round(50 / Math.sqrt(Math.max(1, n)));
    play.push({
      config: r.label,
      win0: pct(gs.filter((o) => o.winner === 0).length, n), win1: pct(gs.filter((o) => o.winner === 1).length, n),
      draw: pct(n - decided.length, n),
      try: gs[0]?.trySeat >= 0 ? +((100 * sum(gs, (o) => (o.winner === o.trySeat ? 1 : o.winner === DRAW ? 0.5 : 0))) / n).toFixed(1) : '-',
      mover: pct(gs.filter((o) => o.winner === o.first).length, n), '±': se,
      relic: pct(gs.filter((o) => o.winBy === 'relics').length, n), elim: pct(gs.filter((o) => o.winBy === 'elimination').length, n),
      limit: pct(gs.filter((o) => o.winBy === 'score').length, n),
      rounds: per(sum(gs, (o) => o.rounds), n), relic1: delivered.length ? per(sum(delivered, (o) => o.firstRelic), delivered.length) : '-',
      deliverer: pct(delivered.filter((o) => o.winner === o.firstDeliverer).length, delivered.length),
      scatter: pct(sum(gs, (o) => o.scatters), jumps), lost: pct(sum(gs, (o) => o.lost), jumps),
      towns: per(sum(gs, (o) => o.towns[0] + o.towns[1]), n), techs: per(sum(gs, (o) => o.techs), n),
      ms: Math.round(sum(gs, (o) => o.ms) / Math.max(1, n)),
    });
    const fightsOut = (/** @type {any} */ o) => o.fights[1] + o.fights[2];
    const capC = sum(gs, (o) => o.capC), capS = sum(gs, (o) => o.capS);
    hunt.push({
      config: r.label,
      'fights i/m/o': [0, 1, 2].map((z) => per(sum(gs, (o) => o.fights[z]), n).toFixed(1)).join('/'),
      fightsOut: per(sum(gs, fightsOut), n), withOut: pct(gs.filter((o) => fightsOut(o) > 0).length, n),
      found: per(sum(gs, (o) => o.finds), n), pickups: per(sum(gs, (o) => o.pickups), n),
      'own/btw/rival': [0, 1, 2].map((s) => per(sum(gs, (o) => o.pickSide[s]), n).toFixed(1)).join('/'),
      capC: per(capC, n), capS: per(capS, n),
      contested: per(sum(gs, (o) => o.pickSide[1] + o.pickSide[2]) + capC + capS, n),
      leads: per(sum(gs, (o) => o.leads), n),
      fourths: per(sum(gs, (o) => o.fourths), n), back: pct(sum(gs, (o) => o.fourthsBack), sum(gs, (o) => o.fourths)),
      visited: pct(sum(gs, (o) => o.visited), n),
      raids: per(sum(gs, (o) => o.raids), n), attacks: per(sum(gs, (o) => o.attacks), n), taken: per(sum(gs, (o) => o.taken), n),
    });
    const turns = sum(gs, (o) => o.econ.turns);
    econ.push({
      config: r.label,
      income: per(sum(gs, (o) => o.econ.income), turns), upkeep: per(sum(gs, (o) => o.econ.upkeep), turns),
      'starved/game': per(sum(gs, (o) => o.econ.starved), n),
      'bank start': per(sum(gs, (o) => o.econ.start), turns), 'bank end': per(sum(gs, (o) => o.econ.end), turns),
      'peak end': Math.max(0, ...gs.map((o) => o.econ.endPeak)),
      'idle ≥1 fleet': pct(sum(gs, (o) => o.econ.idle3), turns), 'idle ≥2 fleets': pct(sum(gs, (o) => o.econ.idle6), turns),
    });
  }
  console.table(play);
  console.log(`${games} games per row, ${threads} threads, ${((Date.now() - t0) / 1000).toFixed(0)} s.
win0/win1/draw = % of games by seat; try = % won by the try= variant (a draw counts half); mover = % won by whoever moved first (± = one standard error, in points);
relic/elim/limit = how games ended (limit: on score at the turn limit); rounds = game length; relic1 = round
of the first delivery; deliverer = % of those games won by the civ that delivered first; scatter/lost = % of
jumps; towns (at the end) and techs per game; ms per game.`);
  console.table(hunt);
  console.log(`Per game unless marked %. fights i/m/o = civ-vs-civ fights in the inner, middle and outer third
(by ring); fightsOut = outside the inner third, withOut = % of games with one. found = relics found (either civ);
pickups split by the relic's side as the picker sees it (own / between, advantage within ${BETWEEN} / rival's).
capC, capS = relics captured from carriers / with a settlement; contested = pickups between or on the rival's
side plus captures. leads = changes of the civ ahead in relics held. fourths = times a civ reached
four held, back = % of those taken back before they won. visited = % of hexes landed on.
raids by neutrals; attacks on neutral garrisons; neutrals taken.`);
  console.table(econ);
  console.log(`Per civ-turn unless marked. income/upkeep = resources gained and paid at the start of a turn; starved/game = fleets lost
to upkeep per game (both civs). bank start = resources after income and upkeep; bank end = resources a turn left unspent;
peak end = the largest of those in any game; idle >= 1 / 2 fleets = % of turns that ended holding the price of one / two fleets.`);
}
