// Does the CPU play the 180° mirror of a position the mirrored way, and
// does the sim stay mirrored? For each turn start in real CPU games, this
// builds the mirror (civs swapped, cell i -> N - 1 - i, stacks, relics and
// neutrals in reverse order, as civ 1 sees them), runs fresh CPUs (same
// seed) through that turn in both, and compares actions while the two
// games stay mirrored. Scatter directions aren't mirrored (one d6 picks the
// same direction in both), so a turn's comparison stops at a scatter.
// Expect cpuDiverged: 0 and every simDiverged cause to be 'scatter'.
// Step 4 found the CPU and sim fully mirrored (DESIGN.md, step 4).
//
// Usage: node outleap/tools/mirror.js [small|medium|large] [games]
// test/mirror.test.js runs checkGame() on a few short games.
import { createGame, act, relicsHeld } from '../src/sim.js';
import { rotate } from '../src/hex.js';
import { createAI } from '../src/ai.js';
import { createRng } from '../src/rng.js';
import { pathToFileURL } from 'node:url';

const sw = (/** @type {number} */ c) => (c === 0 ? 1 : c === 1 ? 0 : c);
const swBits = (/** @type {number} */ b) => ((b & 1) << 1) | ((b >> 1) & 1);

export function mirror(/** @type {any} */ G) {
  const g = G.grid, N = g.N, rot = (/** @type {number} */ i) => (i < 0 ? i : rotate(g, i));
  const arr = (/** @type {any} */ a, f = (/** @type {number} */ x) => x) => { const o = new a.constructor(N); for (let i = 0; i < N; i++) o[rot(i)] = f(a[i]); return o; };
  const R = G.relics.length;
  const dust = new Uint8Array(N);
  for (let i = 0; i < N; i++) { let m = 0; for (let d = 0; d < 6; d++) if (G.dust[i] & (1 << d)) m |= 1 << ((d + 3) % 6); dust[rot(i)] = m; }
  return {
    params: G.params, grid: g, rng: createRng(G.rng.state()),
    terrain: arr(G.terrain), potential: arr(G.potential), beacon: arr(G.beacon), dust,
    owner: arr(G.owner, sw), value: arr(G.value), founded: arr(G.founded), grown: arr(G.grown), built: arr(G.built), graced: arr(G.graced),
    relics: G.relics.map((/** @type {any} */ r) => ({ start: rot(r.start), cell: rot(r.cell), held: r.held, seen: swBits(r.seen) })).reverse(),
    stacks: G.stacks.map((/** @type {any} */ s) => ({ ...s, owner: sw(s.owner), cell: rot(s.cell), relic: s.relic < 0 ? -1 : R - 1 - s.relic })).reverse(),
    neutrals: G.neutrals.map((/** @type {any} */ n) => ({ ...n, cell: rot(n.cell), seen: swBits(n.seen) })).reverse(),
    civs: [1, 0].map((c) => { const v = G.civs[c]; return { ...v, techs: [...v.techs], offer: [...v.offer], known: arr(v.known), home: rot(v.home) }; }),
    turn: G.turn, current: sw(G.current), first: sw(G.first), winner: sw(G.winner), winBy: G.winBy,
    epoch: G.epoch + 1, sightCache: [{ key: -1, map: new Uint8Array(N) }, { key: -1, map: new Uint8Array(N) }],
  };
}
export const sig = (/** @type {any} */ G) => JSON.stringify([G.stacks.map((/** @type {any} */ s) => [s.owner, s.cell, s.fleets, s.ready, s.relic < 0 ? -1 : G.relics[s.relic].start]).sort(),
  Array.from(G.owner), Array.from(G.value), G.relics.map((/** @type {any} */ r) => [r.start, r.cell, r.held]).sort(), G.civs.map((/** @type {any} */ c) => c.rp)]);
const mirAct = (/** @type {any} */ g, /** @type {any} */ a) => {
  const o = { ...a };
  for (const k of ['from', 'to', 'cell']) if (k in o) o[k] = rotate(g, o[k]);
  return JSON.stringify(o);
};

/**
 * Plays one CPU game (seed) and, at each turn start, plays that turn in the
 * position and its mirror with fresh CPUs, comparing action by action.
 * @param {string} size @param {number} seed @param {number} [maxTurns]
 */
export function checkGame(size, seed, maxTurns = Infinity) {
  const r = { turns: 0, actions: 0, cpuDiverged: 0, simDiverged: 0, endsOk: 0, endsBad: 0,
    /** @type {any[]} */ examples: [], /** @type {Record<string, number>} */ causes: {}, /** @type {any[]} */ endEx: [] };
  const game = createGame({ galaxy: size, seed });
  if (sig(mirror(mirror(game))) !== sig(game)) throw new Error('mirror is not an involution');
  const ais = [createAI(0, seed * 3 + 1), createAI(1, seed * 7 + 2)];
  let lastTurn = -1;
  while (game.winner < 0 && game.turn < maxTurns) {
    if (game.turn !== lastTurn) {
      lastTurn = game.turn;
      // a test turn in both copies
      const A = mirror(mirror(game)), B = mirror(game), c = A.current;
      const aiA = createAI(c, 99), aiB = createAI(1 - c, 99);
      r.turns++;
      for (let k = 0; k < 60; k++) {
        const a = aiA.next(/** @type {any} */ (A)), b = aiB.next(/** @type {any} */ (B));
        if (mirAct(A.grid, a) !== JSON.stringify(b)) {
          r.cpuDiverged++;
          r.examples.push({ seed, turn: A.turn, civ: c, k, a: JSON.stringify(a), b: JSON.stringify(b), want: mirAct(A.grid, a) });
          break;
        }
        r.actions++;
        const ea = act(/** @type {any} */ (A), a); act(/** @type {any} */ (B), b);
        if (sig(mirror(A)) !== sig(B)) {
          r.simDiverged++;
          if (a.kind === 'end') { r.endsBad++; r.endEx.push({ seed, turn: A.turn, ev: ea.map((/** @type {any} */ e) => e.type).join(',') }); }
          const why = ea.some((/** @type {any} */ e) => e.type === 'jump' && e.scatter) ? 'scatter' : ea.map((/** @type {any} */ e) => e.type).join(',');
          r.causes[why] = (r.causes[why] ?? 0) + 1;
          break;
        }
        if (a.kind === 'end') { r.endsOk++; break; }
      }
    }
    act(game, ais[game.current].next(game));
  }
  return r;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const size = process.argv[2] ?? 'medium', games = Number(process.argv[3] ?? 6);
  let turns = 0, actions = 0, diverged = 0, simDiverged = 0, endsOk = 0, endsBad = 0;
  /** @type {any[]} */ const examples = [], endEx = []; /** @type {Record<string, number>} */ const causes = {};
  for (let n = 0; n < games; n++) {
    const r = checkGame(size, 1000 + n);
    turns += r.turns; actions += r.actions; diverged += r.cpuDiverged; simDiverged += r.simDiverged;
    endsOk += r.endsOk; endsBad += r.endsBad; examples.push(...r.examples); endEx.push(...r.endEx);
    for (const [k, v] of Object.entries(r.causes)) causes[k] = (causes[k] ?? 0) + v;
  }
  console.log({ size, games, turns, actions, cpuDiverged: diverged, simDiverged });
  console.table(examples.slice(0, 12)); console.log(causes, { endsOk, endsBad }); console.table(endEx.slice(0, 10));
}
