// Where the time and the hits go, for a frigate-hulled variant with another bowDrag.
// Usage: node why.mjs games bowDrag [aware=1] [noChase=1] [keep=1 keepD=6 keepV=100 keepMin=0 keepAng=120] [shadow=false]
import { createGame, applyInput, step, SHIP_TYPES, DRAW, isin, icos, angleOf, angleDiff, deg, wrapDelta } from './src/sim.js';
import { createAI } from './src/ai.js';
const [games, bd, ...rest] = process.argv.slice(2);
const ao = { level: 'hard', fire: 'abs' }; const gp = {};
for (const kv of rest) { const [k, v] = kv.split('='); if (k === 'shadow') { gp.shadow = v === 'true'; continue; } ao[k] = k.startsWith('keep') && k !== 'keep' ? Number(v) : v === '1'; }
const variant = { ...SHIP_TYPES.frigate, bowDrag: Number(bd) };
const A = () => ({ ticks: 0, hard: 0, inArc: 0, ahead: 0, close: 0, raked: 0, hitsTaken: 0, broadHit: 0, firedRipples: 0, wins: 0, first: 0, early: 0, firstWins: 0, fired: 0, hits: 0, shadowed: 0, spd: 0, relSpdAlong: 0, alongside: 0 });
const st = [A(), A()]; // 0 = variant (slow/fast), 1 = frigate
const n = Number(games);
for (let g = 0; g < n; g++) {
  const seed = 1000 + (g >> 1), vi = g & 1;
  const game = createGame({ seed, ...gp });
  game.ships[vi].type = variant;
  const ais = [0, 1].map((i) => createAI(i, seed * (i ? 7 : 3) + 1 + i, ao));
  const max = 6 * 60 * game.params.tickRate; let firstBy = -1, t0 = -1; const early = [0, 0];
  while (game.winner < 0 && game.tick < max) {
    for (const ai of ais) for (const i of ai.think(game)) applyInput(game, ai.ship, i);
    const ev = step(game);
    for (let j = 0; j < 2; j++) {
      const me = game.ships[j], foe = game.ships[1 - j], S = st[j === vi ? 0 : 1];
      const dx = wrapDelta(foe.x - me.x, game.seaW), dy = wrapDelta(foe.y - me.y, game.seaH), r = Math.sqrt(dx * dx + dy * dy);
      const rel = Math.abs(angleDiff(me.heading, angleOf(dx, dy))); // foe's bearing off my bow, 0..half turn
      S.ticks++; if (me.shadowed) S.shadowed++; S.spd += Math.sqrt(me.vx * me.vx + me.vy * me.vy);
      if (Math.abs(me.rudder) >= 80) S.hard++;
      if (r <= 300) {
        S.close++;
        if (Math.abs(rel - deg(90)) <= deg(20)) S.inArc++;
        if (rel > deg(110)) S.ahead++; // foe is abaft my beam: I'm ahead of her
        if (Math.abs(angleDiff(me.heading, foe.heading)) < deg(30) && Math.abs(rel - deg(90)) <= deg(30)) S.alongside++;
      }
    }
    for (const f of ev.fired ?? []) { }
    for (const h of ev.hits) {
      if (firstBy < 0) { firstBy = h.by; t0 = game.tick; }
      if (game.tick - t0 <= 20 * 30) early[h.by === vi ? 0 : 1]++;
      const tgt = game.ships[h.ship], by = game.ships[h.by], S = st[h.ship === vi ? 0 : 1];
      S.hitsTaken++;
      const dx = wrapDelta(by.x - tgt.x, game.seaW), dy = wrapDelta(by.y - tgt.y, game.seaH);
      const rel = Math.abs(angleDiff(tgt.heading, angleOf(dx, dy))); // shooter's bearing off target's bow
      if (rel < deg(35) || rel > deg(145)) S.raked++; else S.broadHit++;
    }
  }
  for (let j = 0; j < 2; j++) { const S = st[j === vi ? 0 : 1]; S.fired += game.stats.fired[j]; S.hits += game.stats.hits[j]; }
  if (firstBy >= 0) { const F = st[firstBy === vi ? 0 : 1]; F.first++; if (game.winner === game.ships[firstBy].side) F.firstWins++; }
  st[0].early += early[0]; st[1].early += early[1];
  if (game.winner >= 0 && game.winner !== DRAW) st[game.winner === game.ships[vi].side ? 0 : 1].wins++;
}
const pc = (a, b) => (100 * a / Math.max(1, b)).toFixed(0).padStart(3) + '%';
console.log(`bowDrag ${bd} ${rest.join(' ')} (${n} games)`);
for (const [name, S] of [['variant', st[0]], ['frigate', st[1]]]) {
  console.log(`  ${name}: wins ${pc(S.wins, n)}  speed ${(S.spd / S.ticks / 0.5144).toFixed(1)} kt  hard rudder ${pc(S.hard, S.ticks)}  | within 300 m: foe in my arc ${pc(S.inArc, S.close)}, I'm ahead ${pc(S.ahead, S.close)}, alongside ${pc(S.alongside, S.close)}  | hits taken ${(S.hitsTaken / n).toFixed(1)}/game, ${pc(S.raked, S.hitsTaken)} from end-on | balls fired ${(S.fired / n).toFixed(1)}/game, accuracy ${pc(S.hits, S.fired)}, shadowed ${pc(S.shadowed, S.ticks)}\n           lands first hit ${pc(S.first, n)} (wins ${pc(S.firstWins, S.first)} of those), hits landed in first 20 s of fighting ${(S.early / n).toFixed(1)}/game`);
}
