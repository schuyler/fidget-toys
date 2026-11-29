// Frigate against a variant ship, CPU against CPU, both seats swapped per seed.
// Usage: node exp.mjs games guns crew fireVariant fireFrigate [key=value ...]
//   guns, crew: the variant's guns a side and crew (the frigate is 4 and 24)
//   fire*: the hard CPU's firing rule: abs (as the game), scaled, crew, look, lookcrew
//   v.<field>=N   change a SHIP_TYPES field on the variant (v.length=25 v.beam=8 v.bowDrag=0.1)
//   scale=fast|slow  derive the variant's handling from v.length (see IDEAS.md, Size, speed and turning)
//   aware=1       type-aware steering on both sides; awareV=1 on the variant only
//   noChase=1     no chase turn; keep=1 sail station-keeping, tuned by keepD keepV keepMin keepAng
//   f.<field>=N, fcrew=N  change the other ship (f.gunsPerSide=6 fcrew=18)
//   look=0.8 horizon=45  lookahead tuning; any other key=value is a DEFAULTS override (wind=gusty)
import { createGame, applyInput, step, SHIP_TYPES, DRAW } from './src/sim.js';
import { createAI } from './src/ai.js';
const [games, guns, crew, fireV, fireF, ...rest] = process.argv.slice(2);
const variant = { ...SHIP_TYPES.frigate, gunsPerSide: Number(guns) };
const params = {}, ao = {}; const foeType = { ...SHIP_TYPES.frigate }; let foeCrew = 0; let scaleMode = null;
for (const kv of rest) { const [k, v] = kv.split('='); if (k === 'scale') scaleMode = v; else if (k === 'aware') ao.aware = v === '1'; else if (k === 'noChase') ao.noChase = v === '1'; else if (k.startsWith('keep')) ao[k] = k === 'keep' ? v === '1' : Number(v); else if (k === 'awareV') params.__awareV = v === '1'; else if (k === 'look' || k === 'horizon') ao[k] = Number(v); else if (k.startsWith('v.')) variant[k.slice(2)] = Number(v); else if (k.startsWith('f.')) foeType[k.slice(2)] = Number(v); else if (k === 'fcrew') foeCrew = Number(v); else params[k] = isNaN(Number(v)) ? v : Number(v); }
if (scaleMode) {
  const f = SHIP_TYPES.frigate, sc = variant.length / f.length;
  variant.lift = f.lift * sc * sc; variant.drag = f.drag * sc * sc;
  variant.mass = f.mass * sc ** 3;
  variant.bowDrag = f.bowDrag * (scaleMode === 'fast' ? sc : sc ** 3);
  variant.keelDrag = f.keelDrag * sc * sc; variant.windage = f.windage * sc * sc;
  variant.turnRate = f.turnRate / sc; variant.steerSpeed = f.steerSpeed * Math.sqrt(sc);
}
let spd = [0, 0], stop = [0, 0], ticks = 0;
let vWin = 0, fWin = 0, draw = 0, hits = [0, 0], shots = [0, 0], secs = 0;
const n = Number(games);
for (let g = 0; g < n; g++) {
  const seed = 1000 + (g >> 1), vi = g & 1;
  const { __awareV, ...gp } = params; const game = createGame({ ...gp, seed });
  const s = game.ships[vi]; s.type = variant; s.crew = s.maxCrew = Number(crew);
  const o = game.ships[1 - vi]; o.type = foeType; if (foeCrew) o.crew = o.maxCrew = foeCrew;
  const fires = vi === 0 ? [fireV, fireF] : [fireF, fireV];
  const ais = [0, 1].map((i) => createAI(i, seed * (i ? 7 : 3) + 1 + i, { level: 'hard', fire: fires[i], ...ao, ...(__awareV ? { aware: i === vi } : {}) }));
  const max = 6 * 60 * game.params.tickRate;
  while (game.winner < 0 && game.tick < max) { for (const ai of ais) for (const i of ai.think(game)) applyInput(game, ai.ship, i); step(game); ticks++; for (const sh of game.ships) { const v = Math.hypot(sh.vx, sh.vy), j = sh === game.ships[vi] ? 0 : 1; spd[j] += v; if (v < 0.3) stop[j]++; } }
  if (game.winner === DRAW || game.winner < 0) draw++; else if (game.winner === vi) vWin++; else fWin++;
  secs += game.tick / game.params.tickRate;
  hits[0] += game.stats.hits[vi]; hits[1] += game.stats.hits[1 - vi]; shots[0] += game.stats.fired[vi]; shots[1] += game.stats.fired[1 - vi];
}
const p = (x) => String(Math.round(100 * x / n)).padStart(3) + '%';
const hpm = (i) => (hits[i] / (secs / 60)).toFixed(1);
console.log(`${(guns + 'x' + crew).padEnd(5)} V:${fireV.padEnd(8)} F:${fireF.padEnd(8)} ${rest.join(' ').padEnd(20)} V ${p(vWin)} F ${p(fWin)} D ${p(draw)} | acc ${(100*hits[0]/Math.max(1,shots[0])).toFixed(0)}/${(100*hits[1]/Math.max(1,shots[1])).toFixed(0)}% hits/min ${hpm(0)}/${hpm(1)} speed ${(spd[0]/ticks/0.5144).toFixed(1)}/${(spd[1]/ticks/0.5144).toFixed(1)}kt stopped ${(stop[0]/ticks*100).toFixed(1)}/${(stop[1]/ticks*100).toFixed(1)}%`);
