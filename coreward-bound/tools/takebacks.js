// Taking back a fourth relic (DESIGN.md, "Taking back a fourth"): at each
// turn start with the rival one relic short or holding four (the last turn
// before it wins), how much of the civ's army could strike a rival
// settlement holding relics, the best chance of taking one (every fleet in
// reach, true sizes: an upper bound), and how often a fourth was taken back.
// Reach is approximate: a safe-range jump, two more from a working settlement.
//
// Usage: node coreward-bound/tools/takebacks.js [games]
import { createGame, act, safeRange, working, level, FORCE, relicsHeld } from '../src/sim.js';
import { hexDist } from '../src/hex.js';
import { createAI } from '../src/ai.js';

// distribution of the attacker's survivors in battle(a, fa, d, fd), as a Map survivors -> chance
const memo = new Map();
function survivors(a, fa, d, fd) {
  const key = `${a},${fa},${d},${fd}`;
  if (memo.has(key)) return memo.get(key);
  const out = new Map();
  if (a <= 0) out.set(0, 1);
  else if (d <= 0) out.set(a, 1);
  else for (let ra = 1; ra <= 6; ra++) for (let rd = 1; rd <= 6; rd++) {
    const ha = Math.max(1, Math.floor(((a + fa) * ra) / 10)), hd = Math.max(1, Math.floor(((d + fd) * rd) / 10));
    for (const [k, p] of survivors(Math.max(0, a - hd), fa, Math.max(0, d - ha), fd)) out.set(k, (out.get(k) ?? 0) + p / 36);
  }
  memo.set(key, out);
  return out;
}
/** Chance n fleets landing on a settlement (garrison g, value v) take it this turn. */
function takeChance(n, fa, g, fd, v) {
  let p = 0;
  for (const [k, q] of survivors(Math.min(n, 30), fa, Math.min(g, 30), fd)) {
    if (k <= 0) continue;
    const need = v + 4 - k - fa; // d6 >= need
    p += q * Math.min(1, Math.max(0, (7 - Math.max(1, need)) / 6));
  }
  return p;
}

const games = Number(process.argv[2] ?? 300);
const sizes = ['small', 'medium', 'large'];
const B = { short: {}, last: {} };
const bump = (o, k, by = 1) => (o[k] = (o[k] ?? 0) + by);
let lastTurns = 0, takenBack = 0;
const shortShare = [0, 0, 0, 0]; // turns where 0%, <25%, 25-50%, 50%+ of our fleets could strike a relic settlement
for (let n = 0; n < games; n++) {
  const seed = 1000 + n;
  const game = createGame({ galaxy: sizes[n % 3], seed });
  const toWin = game.params.relicsToWin;
  const ais = [createAI(0, seed * 3 + 1), createAI(1, seed * 7 + 2)];
  let watching = null; // {c, bucket} for a last turn in progress
  while (game.winner < 0) {
    const ev = act(game, ais[game.current].next(game));
    for (const e of ev) {
      if ((e.type === 'turn' || e.type === 'win') && watching) {
        const back = relicsHeld(game, 1 - watching.c) < toWin;
        bump(B.last, watching.bucket); if (back) { bump(B.last, `${watching.bucket} -> taken back`); takenBack++; }
        watching = null;
      }
      if (e.type !== 'turn') continue;
      const c = e.civ, rival = 1 - c, g = game.grid, r = safeRange(game, c), held = relicsHeld(game, rival);
      if (held < toWin - 1) continue;
      const fa = level(game, c, FORCE), fd = level(game, rival, FORCE) + 1;
      const targets = [];
      for (let i = 0; i < g.N; i++) if (game.owner[i] === rival && game.relics.some((x) => x.held && x.cell === i)) targets.push(i);
      let army = 0, inReach = 0, best = 0, nearest = 99;
      const reachable = new Set();
      for (const m of game.stacks) {
        if (m.owner !== c) continue;
        army += m.fleets;
        for (const t of targets) {
          const d = hexDist(g, m.cell, t);
          nearest = Math.min(nearest, d);
          if (d <= r || (working(game, c, m.cell) && d <= r + 2)) reachable.add(m);
        }
      }
      for (const m of reachable) inReach += m.fleets;
      for (const t of targets) {
        let force = 0;
        for (const m of game.stacks) if (m.owner === c) { const d = hexDist(g, m.cell, t); if (d <= r || (working(game, c, m.cell) && d <= r + 2)) force += m.fleets; }
        const gar = game.stacks.find((s) => s.owner === rival && s.cell === t)?.fleets ?? 0;
        best = Math.max(best, takeChance(force, fa, gar, fd, game.value[t]));
      }
      const bucket = best === 0 ? `none in reach (nearest ${nearest <= 6 ? '<=6' : '>6'})` : best < 0.3 ? 'best chance <30%' : best < 0.6 ? 'best chance 30-60%' : 'best chance 60%+';
      if (held >= toWin) { lastTurns++; watching = { c, bucket }; }
      else {
        bump(B.short, bucket);
        const share = army ? inReach / army : 0;
        shortShare[share === 0 ? 0 : share < 0.25 ? 1 : share < 0.5 ? 2 : 3]++;
      }
    }
  }
}
const tot = (o) => Object.entries(o).filter(([k]) => !k.includes('->')).reduce((a, [, v]) => a + v, 0);
console.log({ games, lastTurns, takenBack, takenBackPct: Math.round((100 * takenBack) / lastTurns) });
console.log('\nour turns with the rival one relic short:', tot(B.short), `(${(tot(B.short) / games).toFixed(1)} a game)`);
console.table(Object.entries(B.short).sort().map(([k, v]) => ({ k, pct: Math.round((100 * v) / tot(B.short)) })));
console.log('share of our fleets within a strike of a relic settlement, those turns: 0% / <25% / 25-50% / 50%+ =', shortShare.map((x) => Math.round((100 * x) / tot(B.short)) + '%').join(' / '));
console.log('\nour last turn (rival holds four):');
console.table(Object.entries(B.last).sort().map(([k, v]) => ({ k, n: v })));
