// Simulates the relic hunt's placement rule (coreward-bound/DESIGN.md)
// without playing games: where relics land, what real routes do to the
// balance, and an idealised race between two perfectly informed civs
// that never fight.
//
// Usage: node coreward-bound/tools/hunt-sim.js [games] [key=value ...]
//
//   galaxy=small,medium,large   sizes to run (default: all three)
//   balance=hex|jumps|band      hex: the design's rule; jumps: balance on
//                               jump counts instead; band: hex plus at least
//                               two relics within 3 hexes of equidistant
//   weight=uniform|rim          rim: each hex weighted by ring² (core ~never)
//   relics=7 need=4             relics placed, relics to win
//   seed=1                      first seed
//
// Neutral systems aren't on main yet, so this places them itself with
// #49's rule, drawing from the game's RNG in the same order #49 does: the
// galaxies and neutrals match that branch with `neutrals: 2`. Nothing
// here changes the game; it only reads createGame's galaxy.
import { createGame, crossesDust, ARM, PERIPHERY, CORE } from '../src/sim.js';
import { hexDist, within, ring, rotate } from '../src/hex.js';
import { createRng } from '../src/rng.js';

const args = process.argv.slice(2);
const games = Number(args.find((a) => !a.includes('=')) ?? 300);
const opt = Object.fromEntries(args.filter((a) => a.includes('=')).map((a) => a.split('=')));
const galaxies = (opt.galaxy ?? 'small,medium,large').split(',');
const balance = opt.balance ?? 'hex';
const weight = opt.weight ?? 'uniform';
const K = Number(opt.relics ?? 7), NEED = Number(opt.need ?? 4), SEED0 = Number(opt.seed ?? 1);
const SAFE = 2;          // safe jump range with no Reach
const HOLD = 1;          // turns a stack holds a relic's hex before picking it up
const TAIL = 3;          // the tail check: no civ gets NEED relics this many hexes nearer
const NEUTRAL = { pairs: 2, range: 2, homeGap: 4, gap: 5 }; // #49's DEFAULTS

const med = (/** @type {number[]} */ a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const sum = (/** @type {number[]} */ a) => a.reduce((x, y) => x + y, 0);
const mean = (/** @type {number[]} */ a) => (a.length ? sum(a) / a.length : 0);
const pct = (/** @type {number} */ x, /** @type {number} */ n) => `${n ? Math.round((100 * x) / n) : 0}%`;

/** #49's placeNeutrals: mirrored pairs on arm hexes outside the inner third. */
function placeNeutrals(game) {
  const g = game.grid, rng = game.rng, out = [];
  const cands = [];
  for (let i = 0; i < g.N; i++) {
    if (game.terrain[i] !== ARM || game.beacon[i] || ring(g, i) * 3 <= g.R) continue;
    if (game.civs.every((c) => hexDist(g, i, c.home) >= NEUTRAL.homeGap)) cands.push(i);
  }
  for (let pair = 0; pair < NEUTRAL.pairs; pair++) {
    for (let i = cands.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    const far = (c) => out.every((n) => hexDist(g, n, c) >= NEUTRAL.gap);
    const pick = cands.find((c) => far(c) && far(rotate(g, c)));
    if (pick === undefined) break;
    out.push(pick, rotate(g, pick));
  }
  return out;
}

/** Which part of the galaxy a hex is in. */
function zone(game, i) {
  const g = game.grid;
  if (game.terrain[i] === CORE) return 'core';
  return ring(g, i) * 3 <= g.R ? 'inner' : ring(g, i) * 3 <= 2 * g.R ? 'middle' : 'outer';
}

/**
 * Cheapest jumps from one hex to every hex: up to SAFE hexes a jump, dust
 * blocks jumps longer than 1, no stopping in the core on the way (a scatter
 * there is fatal; it can be the destination), and a stop inside a neutral's
 * territory costs 2 for the raid risk. -1 where unreachable (the centre hex,
 * 3 inside the core, needs a core stop or an over-range jump).
 */
function jumpMap(game, inTerritory, from) {
  const g = game.grid, dist = new Int16Array(g.N).fill(-1), best = new Int16Array(g.N).fill(9999);
  const buckets = [[from]];
  best[from] = 0;
  for (let d = 0; d < buckets.length; d++) {
    for (const c of buckets[d] ?? []) {
      if (dist[c] >= 0) continue;
      dist[c] = d;
      if (c !== from && game.terrain[c] === CORE) continue;
      for (const n of within(g, c, SAFE)) {
        if (n === c || dist[n] >= 0) continue;
        if (hexDist(g, c, n) > 1 && crossesDust(game, c, n)) continue;
        const nd = d + (inTerritory[n] ? 2 : 1);
        if (nd < best[n]) { best[n] = nd; (buckets[nd] ??= []).push(n); }
      }
    }
  }
  return dist;
}

/** The design's placement rule. Returns the relic hexes, or null if no draw fits. */
function placeRelics(game, ctx, seed) {
  const g = game.grid, h = ctx.homes;
  const settleable = (i) => game.terrain[i] === ARM || game.terrain[i] === PERIPHERY;
  const cand = [], w = [];
  for (let i = 0; i < g.N; i++) {
    if (h.some((x) => hexDist(g, i, x) < 4) || ctx.inTerritory[i]) continue;
    if (game.terrain[i] !== CORE && !within(g, i, 2).some(settleable)) continue;
    cand.push(i);
    w.push(weight === 'rim' ? ring(g, i) ** 2 : 1);
  }
  const total = sum(w), rng = createRng(seed * 7 + 1);
  const draw = () => {
    if (weight !== 'rim') return cand[rng.int(cand.length)];
    let r = rng.int(total);
    for (let k = 0; k < cand.length; k++) if ((r -= w[k]) < 0) return cand[k];
    return cand[cand.length - 1];
  };
  const J = balance === 'jumps';
  const T = J ? 2 : TAIL;
  for (let t = 0; t < 8000; t++) {
    ctx.draws++;
    const pick = [];
    for (let k = 0; k < 80 && pick.length < K; k++) {
      const i = draw();
      if (pick.every((j) => hexDist(g, i, j) >= 3)) pick.push(i);
    }
    if (pick.length < K) continue;
    const d0 = pick.map((i) => (J ? ctx.jm(h[0])[i] : hexDist(g, i, h[0])));
    const d1 = pick.map((i) => (J ? ctx.jm(h[1])[i] : hexDist(g, i, h[1])));
    if (J && [...d0, ...d1].some((x) => x < 0)) continue;
    if (sum(d0) !== sum(d1) || med(d0) !== med(d1)) continue;
    const adv = d0.map((x, k) => x - d1[k]);
    if (adv.filter((x) => x <= -T).length >= NEED || adv.filter((x) => x >= T).length >= NEED) continue;
    if (balance === 'band' && adv.filter((x) => Math.abs(x) <= 3).length < 2) continue;
    return pick;
  }
  return null;
}

/**
 * Two civs that know where every relic is send `stacks` stacks each. A stack
 * goes for the relic it can reach soonest (1 jump a turn, chaining through
 * its civ's relic settlements on the way out), holds the hex a turn, founds
 * a settlement at the nearest settleable hex and delivers there the turn
 * after. Nobody fights. A relic is contested when the rival could stand on
 * it before the pickup completes.
 */
function race(game, ctx, relics, stacks, st) {
  const g = game.grid, h = ctx.homes;
  const settleable = (i) => (game.terrain[i] === ARM || game.terrain[i] === PERIPHERY) && !ctx.inTerritory[i];
  const cols = [];
  for (let c = 0; c < 2; c++) for (let k = 0; k < stacks; k++) cols.push({ civ: c, free: k }); // a second stack leaves a turn later
  const left = new Set(relics), have = [0, 0], bases = [[h[0]], [h[1]]];
  const arrive = (col, r) => {
    let d = Infinity;
    for (const b of bases[col.civ]) { const x = ctx.jm(b)[r]; if (x >= 0 && x < d) d = x; }
    return col.free + d;
  };
  let contested = false, winner = -1;
  while (left.size && winner < 0) {
    let best = null;
    for (const col of cols) for (const r of left) { const t = arrive(col, r); if (!best || t < best.t) best = { col, r, t }; }
    if (!best || best.t === Infinity) break;
    const civ = best.col.civ;
    const rivalT = Math.min(...cols.filter((x) => x.civ !== civ).map((x) => arrive(x, best.r)));
    if (rivalT <= best.t + HOLD && !contested) {
      contested = true;
      st.firstZone[zone(game, best.r)] = (st.firstZone[zone(game, best.r)] ?? 0) + 1;
    }
    left.delete(best.r);
    let near = best.r, nd = Infinity;
    for (const i of within(g, best.r, 2)) if (settleable(i) && hexDist(g, best.r, i) < nd) { nd = hexDist(g, best.r, i); near = i; }
    const carry = Math.max(0, ctx.jm(best.r)[near]);
    best.col.free = best.t + HOLD + carry + 1; // a new settlement takes delivery next turn
    bases[civ].push(near);
    if (++have[civ] >= NEED) {
      winner = civ;
      st.turns.push(best.col.free);
      st.loserHad.push(have[1 - civ]);
      if (have[1 - civ] === NEED - 1) {
        st.last.push(zone(game, best.r));
        st.lastReach.push(rivalT - best.t);
      }
    }
  }
  st.games++;
  if (contested) st.contested++;
  let close = Infinity;
  for (const a of bases[0].slice(1)) for (const b of bases[1].slice(1)) close = Math.min(close, hexDist(g, a, b));
  if (close <= 5) st.close++;
}

const newRace = () => ({ games: 0, contested: 0, close: 0, firstZone: {}, turns: [], loserHad: [], last: [], lastReach: [] });

console.log(`relic hunt placement: ${games} games per galaxy, ${K} relics, ${NEED} to win, balance=${balance}, weight=${weight}`);
for (const galaxy of galaxies) {
  let placed = 0, failed = 0, coreGames = 0;
  const ctxDraws = [], zones = { core: 0, inner: 0, middle: 0, outer: 0 }, between = [], tail = [0, 0, 0, 0, 0];
  const imbalance = [], rounded = [], totals = [], medJ = [], tailJ = [], unreachable = [];
  const races = { 1: newRace(), 2: newRace() };
  for (let seed = SEED0; seed < SEED0 + games; seed++) {
    const game = createGame({ galaxy, seed });
    const g = game.grid;
    const neutrals = placeNeutrals(game);
    const inTerritory = new Uint8Array(g.N);
    for (let i = 0; i < g.N; i++) if (neutrals.some((n) => hexDist(g, n, i) <= NEUTRAL.range)) inTerritory[i] = 1;
    const cache = new Map();
    const ctx = {
      homes: game.civs.map((c) => c.home), inTerritory, draws: 0,
      jm: (c) => { if (!cache.has(c)) cache.set(c, jumpMap(game, inTerritory, c)); return cache.get(c); },
    };
    const relics = placeRelics(game, ctx, seed);
    ctxDraws.push(ctx.draws);
    if (!relics) { failed++; continue; }
    placed++;
    const h = ctx.homes;
    // where they landed
    if (relics.some((r) => game.terrain[r] === CORE)) coreGames++;
    for (const r of relics) zones[zone(game, r)]++;
    const adv = relics.map((r) => hexDist(g, r, h[0]) - hexDist(g, r, h[1]));
    between.push(adv.filter((a) => Math.abs(a) <= 3).length);
    for (let t = 1; t <= 4; t++) if (adv.filter((a) => a <= -t).length >= NEED || adv.filter((a) => a >= t).length >= NEED) tail[t]++;
    // real routes
    const j0 = relics.map((r) => ctx.jm(h[0])[r]), j1 = relics.map((r) => ctx.jm(h[1])[r]);
    if ([...j0, ...j1].some((x) => x < 0)) {
      unreachable.push(seed);
    } else {
      imbalance.push(Math.abs(sum(j0) - sum(j1)));
      const s0 = relics.map((r) => Math.ceil(hexDist(g, r, h[0]) / SAFE)), s1 = relics.map((r) => Math.ceil(hexDist(g, r, h[1]) / SAFE));
      rounded.push(Math.abs(sum(s0) - sum(s1)));
      totals.push((sum(j0) + sum(j1)) / 2);
      medJ.push(Math.abs(med(j0) - med(j1)));
      const ja = j0.map((x, k) => x - j1[k]);
      tailJ.push(ja.filter((x) => x <= -2).length >= NEED || ja.filter((x) => x >= 2).length >= NEED ? 1 : 0);
    }
    for (const s of [1, 2]) race(game, ctx, relics, s, races[s]);
  }

  const n = placed, zs = sum(Object.values(zones));
  const spread = (a, cuts) => cuts.map(([lo, hi, label]) => `${label} ${pct(a.filter((x) => x >= lo && x <= hi).length, a.length)}`).join('  ');
  console.log(`\n${galaxy}: placed ${n}, failed ${failed}, ${Math.round(mean(ctxDraws))} draws a game`);
  console.log(`  where relics land: ${Object.entries(zones).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join('  ')} (of ${K}); games with a core relic ${pct(coreGames, n)}`);
  console.log(`  roughly between the civs (advantage within 3 hexes): ${mean(between).toFixed(1)} a game`);
  console.log(`  ${NEED}+ relics nearer one civ by 1+ / 2+ / 3+ / 4+ hexes: ${[1, 2, 3, 4].map((t) => pct(tail[t], n)).join(' / ')}`);
  console.log(`  travel cost: each civ's jumps to all ${K} relics ${mean(totals).toFixed(1)}; ${unreachable.length} games left out (centre-hex relic)`);
  console.log(`    totals differ by:      ${spread(imbalance, [[0, 0, '0'], [1, 1, '1'], [2, 2, '2'], [3, 4, '3-4'], [5, 999, '5+']])}`);
  console.log(`    rounding alone:        ${spread(rounded, [[0, 0, '0'], [1, 1, '1'], [2, 2, '2'], [3, 4, '3-4'], [5, 999, '5+']])}`);
  console.log(`    medians differ by:     ${spread(medJ, [[0, 0, '0'], [1, 1, '1'], [2, 999, '2+']])}`);
  console.log(`    ${NEED}+ relics 2+ jumps nearer one civ: ${pct(sum(tailJ), tailJ.length)}`);
  for (const s of [1, 2]) {
    const r = races[s];
    const fz = Object.entries(r.firstZone).map(([k, v]) => `${k} ${pct(v, r.contested)}`).join(', ');
    const last = ['core', 'inner', 'middle', 'outer'].map((z) => `${z} ${pct(r.last.filter((x) => x === z).length, r.last.length)}`).join(', ');
    console.log(`  race, ${s} stack${s > 1 ? 's' : ''} per civ: contest before ${NEED} in ${pct(r.contested, r.games)} (first at ${fz}); ${NEED}th relic home by turn ${mean(r.turns).toFixed(1)}`);
    console.log(`    the other civ held ${NEED - 1} then: ${pct(r.loserHad.filter((x) => x === NEED - 1).length, r.loserHad.length)}; relic settlements within 5 hexes: ${pct(r.close, r.games)}`);
    console.log(`    last relic at ${NEED - 1}-${NEED - 1}: ${last}; rival within 2 / 4 turns of it: ${pct(r.lastReach.filter((x) => x <= 2).length, r.lastReach.length)} / ${pct(r.lastReach.filter((x) => x <= 4).length, r.lastReach.length)}`);
  }
}
