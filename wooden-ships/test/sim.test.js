import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, FURLED, SHIP_TYPES, nextRound, step, applyInput, stateHash, drawIn, isin, icos, angleOf, angleDiff, deg, TURN, KTS,
  forwardSpeed, aimGun, terrainAt, rangeFor, peakFor, ballHeight, chargeTicks, levelTicks, fullHold, wrapDelta, rockNear, LAND, SHALLOW, DEEP, PORT, STARBOARD, BLUE, RED, DRAW,
} from '../src/sim.js';
import { createAI } from '../src/ai.js';

/**
 * Open sea, steady wind from `windDir` (degrees) at `kts`, one ship (or two)
 * placed by hand. Ship 1 is parked far away unless `two` is set.
 */
function sea({ windDir = 0, kts = 14, two = false, ...params } = {}) {
  const game = createGame({ islands: 'none', wind: 'steady', shadow: false, width: 120, height: 120, ...params });
  const d = deg(windDir);
  Object.assign(game.wind, { dir: d, fromDir: d, toDir: d, speed: kts, fromSpeed: kts, toSpeed: kts });
  for (const s of game.ships) Object.assign(s, { vx: 0, vy: 0 });
  Object.assign(game.ships[0], { x: 1300, y: 1300, heading: 0 });
  Object.assign(game.ships[1], { x: two ? 1300 : 200, y: two ? 1150 : 200, heading: 0 });
  return game;
}
const run = (game, ticks) => { for (let i = 0; i < ticks; i++) step(game); };
const speed = (s) => Math.hypot(s.vx, s.vy);

test('sine table matches Math.sin, and angleOf inverts it', () => {
  for (let a = 0; a < TURN; a += 97) {
    assert.ok(Math.abs(isin(a) - Math.sin((a / TURN) * 2 * Math.PI)) < 1e-12, `sin ${a}`);
    assert.ok(Math.abs(icos(a) - Math.cos((a / TURN) * 2 * Math.PI)) < 1e-12, `cos ${a}`);
    const back = angleOf(icos(a) * 50, isin(a) * 50);
    assert.ok(Math.abs(angleDiff(a, back)) <= 1, `angleOf ${a} → ${back}`);
  }
  assert.equal(angleOf(0, 1), TURN / 4); // y down: south is a quarter turn clockwise from east
  assert.ok(Math.abs(angleDiff(deg(350), deg(10)) - deg(20)) <= 1);
  assert.ok(Math.abs(angleDiff(deg(10), deg(350)) + deg(20)) <= 1);
});

test('same seed and inputs give the same game; another seed gives another', () => {
  const play = (seed) => {
    const g = createGame({ seed, islands: 'many' });
    for (let t = 0; t < 900; t++) {
      if (t % 40 === 0) applyInput(g, 0, { type: 'rudder', value: ((t / 40) % 3 - 1) * 70 });
      if (t % 200 === 10) applyInput(g, 1, { type: 'fire', battery: t % 400 < 200 ? PORT : STARBOARD });
      if (t % 300 === 50) applyInput(g, 0, { type: 'aim', battery: STARBOARD });
      if (t % 300 === 70) applyInput(g, 0, { type: 'fire', battery: STARBOARD });
      step(g);
    }
    return stateHash(g);
  };
  assert.equal(play(7), play(7));
  assert.notEqual(play(7), play(8));
});

test('no drive inside the no-go zone: a ship pointing into the wind drifts backwards', () => {
  const g = sea({ windDir: 0 });
  g.ships[0].heading = deg(30); // bow 30° off the wind
  run(g, 120);
  assert.ok(forwardSpeed(g.ships[0]) < 0, `forward speed ${forwardSpeed(g.ships[0])}`);
});

test('a broad reach is faster than dead downwind, and both are slower than a beat is impossible', () => {
  const top = (off) => {
    const g = sea({ windDir: 0 });
    g.ships[0].heading = deg(off);
    run(g, 900);
    return forwardSpeed(g.ships[0]);
  };
  const reach = top(135), run_ = top(180), beam = top(90), close = top(60);
  assert.ok(reach > run_ && run_ > 0, `reach ${reach} run ${run_}`);
  assert.ok(beam > close && close > 0, `beam ${beam} close-hauled ${close}`);
  assert.ok(reach < 14 * KTS * 1.2, 'no faster than about the wind');
});

test('the rudder never reverses, and bites a little even with no way on', () => {
  const swing = (vy) => {
    const g = sea({ kts: 0 });
    const s = g.ships[0];
    s.heading = deg(90);
    s.vy = vy;
    applyInput(g, 0, { type: 'rudder', value: 100 });
    run(g, 5);
    return angleDiff(deg(90), s.heading);
  };
  const stopped = swing(0), astern = swing(-1), ahead = swing(1.5);
  assert.ok(stopped > 0, 'a stopped ship still turns the way the wheel says');
  assert.ok(astern > 0, 'going astern, starboard rudder still swings the bow to starboard');
  assert.ok(ahead > stopped * 3, `with way on she turns much faster: ${ahead} against ${stopped}`);
});

/** Degrees off the wind, 0 (head to wind) to 180, and which side of it (+ clockwise). */
const offWind = (g, s) => (angleDiff(g.wind.dir, s.heading) * 360) / TURN;

test('in irons, holding the wheel the way you want the bow to go gets you out', () => {
  for (const kts of [8, 14, 20]) {
    for (const side of [1, -1]) {
      const g = sea({ windDir: 0, kts });
      const s = g.ships[0];
      s.heading = deg(20 * side);
      applyInput(g, 0, { type: 'rudder', value: 100 * side });
      let t = 0;
      while (!(offWind(g, s) * side >= 60 && forwardSpeed(s) > 3 * KTS) && t < 1000) { run(g, 1); t++; }
      assert.ok(t <= 15 * 30, `${kts} kts, side ${side}: ${t} ticks`);
    }
  }
});

test('from a downwind run, the wheel hard over carries her through the wind', () => {
  for (const kts of [8, 14, 20]) {
    for (const side of [1, -1]) {
      const g = sea({ windDir: 0, kts });
      const s = g.ships[0];
      s.heading = deg(180);
      run(g, 600); // up to speed
      applyInput(g, 0, { type: 'rudder', value: 100 * side });
      // Turning clockwise she comes up to the wind on its anticlockwise side, and through to the other.
      let t = 0, crossed = false;
      while (!(crossed && offWind(g, s) * side >= 60) && t < 2000) {
        run(g, 1); t++;
        const off = offWind(g, s) * side;
        if (off >= 0 && off < 60) crossed = true;
      }
      assert.ok(crossed && t <= 25 * 30, `${kts} kts, side ${side}: ${t} ticks`);
    }
  }
});

test('the CPU, easy or hard, gets itself out of irons wherever the enemy is', () => {
  for (const level of ['easy', 'hard']) {
    for (const kts of [8, 14, 20]) {
      for (const start of [-40, -20, 0, 20, 40]) {
        for (let bearing = 0; bearing < 360; bearing += 45) {
          const g = sea({ windDir: 0, kts, two: true });
          const [s, foe] = g.ships;
          s.heading = deg(start);
          Object.assign(foe, { x: s.x + 600 * icos(deg(bearing)), y: s.y + 600 * isin(deg(bearing)) });
          const ai = createAI(0, 7, { level });
          let t = 0;
          while (!(Math.abs(offWind(g, s)) >= 60 && forwardSpeed(s) > 1.2) && t < 1000) {
            for (const input of ai.think(g)) if (input.type === 'rudder') applyInput(g, 0, input);
            run(g, 1); t++;
          }
          assert.ok(t <= 20 * 30, `${level}, ${kts} kts, ${start}° off the wind, enemy at ${bearing}°: ${t} ticks`);
        }
      }
    }
  }
});

test('the keel kills sideways motion much faster than forward motion', () => {
  const fwd = sea({ kts: 0 }), side = sea({ kts: 0 });
  fwd.ships[0].vx = 4; // heading east, moving east
  side.ships[0].vy = 4; // heading east, moving south: pure leeway
  run(fwd, 60); run(side, 60);
  const leeway = (s) => -s.vx * isin(s.heading) + s.vy * icos(s.heading);
  assert.ok(Math.abs(leeway(side.ships[0])) < forwardSpeed(fwd.ships[0]) / 4, `${leeway(side.ships[0])} vs ${forwardSpeed(fwd.ships[0])}`);
});

test('a hard turn is a brake', () => {
  const straight = sea({ kts: 0 }), turning = sea({ kts: 0 });
  for (const g of [straight, turning]) g.ships[0].vx = 4;
  applyInput(turning, 0, { type: 'rudder', value: 100 });
  run(straight, 60); run(turning, 60);
  assert.ok(speed(turning.ships[0]) < speed(straight.ships[0]) * 0.9, `${speed(turning.ships[0])} vs ${speed(straight.ships[0])}`);
});

/** Ship 0 heading east; target placed relative to ship 0 by (ahead, starboard) metres. */
function gunnery(ahead, starboard, targetHeading = 0, params = {}) {
  const g = sea({ kts: 0, two: true, spread: 0, ...params });
  const [a, b] = g.ships;
  Object.assign(b, { x: a.x + ahead, y: a.y + starboard, heading: deg(targetHeading) });
  return g;
}

test('a broadside lands every ball on a target abeam', () => {
  const g = gunnery(0, 150, 0);
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  run(g, 90);
  assert.equal(g.ships[1].crew, 24 - 4);
  assert.equal(g.stats.fired[BLUE], 4);
});

test('guns cannot bear on a ship dead ahead', () => {
  const g = gunnery(150, 0, 90);
  const aim = aimGun(g, g.ships[0], STARBOARD, 0);
  assert.ok(aim.dy > 0.9, 'clamped to the arc, nearly square to the hull');
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  run(g, 90);
  assert.equal(g.ships[1].crew, 24);
});

test('crossing the T: traverse lands a whole broadside on a narrow end-on target', () => {
  // Target bow-on to us, 120 m off our starboard beam: only 12 m wide from here.
  const g = gunnery(0, 120, 270);
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  run(g, 90);
  assert.equal(g.ships[1].crew, 24 - 4);
  // And she can't reply: we're dead ahead of her.
  const back = aimGun(g, g.ships[1], PORT, 0);
  const tx = g.ships[0].x - back.x, ty = g.ships[0].y - back.y;
  const cos = (back.dx * tx + back.dy * ty) / Math.hypot(tx, ty);
  assert.ok(cos < Math.cos((40 * Math.PI) / 180), 'her guns point well away from us');
});

test('a side reloads on its own; the other side is ready at once', () => {
  const g = gunnery(0, 150, 0);
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  run(g, 20);
  applyInput(g, 0, { type: 'fire', battery: STARBOARD }); // still reloading: ignored
  applyInput(g, 0, { type: 'fire', battery: PORT });
  run(g, 40); // a ripple takes 36 ticks from the first gun to the last
  assert.equal(g.stats.fired[BLUE], 8);
  run(g, 150 - 60);
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  run(g, 40);
  assert.equal(g.stats.fired[BLUE], 12);
});

/** Hold a side's button for `ticks`, then let go. */
function charge(g, ship, battery, ticks) {
  applyInput(g, ship, { type: 'aim', battery });
  run(g, ticks);
  applyInput(g, ship, { type: 'fire', battery });
}

test('charged shots: a tap flies tapRange, a full charge gunRange, and the arc rises evenly in between', () => {
  const p = createGame().params;
  assert.equal(rangeFor(p, 0), p.tapRange);
  assert.equal(rangeFor(p, levelTicks(p)), p.tapRange, 'held through the level window: still level');
  assert.equal(rangeFor(p, fullHold(p)), p.gunRange);
  assert.equal(rangeFor(p, 10 * fullHold(p)), p.gunRange, 'holding longer adds nothing');
  assert.equal(rangeFor(p, levelTicks(p) + chargeTicks(p) / 2), (p.tapRange + p.gunRange) / 2);
  assert.equal(peakFor(p, p.tapRange), 1, 'a tap never rises above a hull');
  // A full-range ball is low enough to hit only in its last landWindow metres.
  const f0 = 1 - p.landWindow / p.gunRange;
  assert.ok(Math.abs(ballHeight(peakFor(p, p.gunRange), f0) - 1) < 1e-9);
  assert.ok(peakFor(p, 250) > 1 && peakFor(p, 250) < peakFor(p, p.gunRange));
  assert.equal(peakFor({ ...p, tapRange: p.gunRange }, p.gunRange), 1, 'tapRange = gunRange: the game without charging');
});

test('charged shots: a tap falls short of a ship 280 m off; a full charge reaches her', () => {
  const tap = gunnery(0, 285, 0);
  applyInput(tap, 0, { type: 'fire', battery: STARBOARD });
  run(tap, 90);
  assert.equal(tap.ships[1].crew, 24, 'a tap splashes at 150 m');
  const full = gunnery(0, 285, 0);
  charge(full, 0, STARBOARD, fullHold(full.params));
  run(full, 120); // the ripple's last ball is 1.2 s behind its first
  assert.equal(full.ships[1].crew, 24 - 4);
  // Without charging, a tap flies the whole way, flat, as it used to.
  const old = gunnery(0, 285, 0, { tapRange: 300 });
  applyInput(old, 0, { type: 'fire', battery: STARBOARD });
  run(old, 120);
  assert.equal(old.ships[1].crew, 24 - 4);
});

test('charged shots: a person\'s tap, held a few ticks, fires level and hits a ship in mid range', () => {
  for (const ticks of [3, 5, 8]) { // 100, 167 and 267 ms: a tap, a slow tap, the end of the window
    const g = gunnery(0, 100, 0);
    charge(g, 0, STARBOARD, ticks);
    assert.equal(g.ships[0].batteries[STARBOARD].range, g.params.tapRange, `${ticks} ticks: level`);
    run(g, 90);
    assert.equal(g.ships[1].crew, 24 - 4, `held ${ticks} ticks, it hits her 100 m off`);
  }
  // Past the window the guns rise, and the ball soon clears a ship that close.
  const raised = gunnery(0, 100, 0);
  charge(raised, 0, STARBOARD, levelTicks(raised.params) + 15);
  assert.ok(raised.ships[0].batteries[STARBOARD].range > raised.params.tapRange);
  run(raised, 90);
  assert.equal(raised.ships[1].crew, 24, 'raised, it sails over her');
});

test('the CPU fires the way a person does: a press and a release, never quicker than a tap', () => {
  const holds = { tap: 0, raised: 0 };
  for (const [seed, level] of [[11, 'hard'], [12, 'easy']]) {
    const g = createGame({ seed });
    const ais = [createAI(0, seed, { level }), createAI(1, seed + 1, { level })];
    /** tick each side's button went down, per ship and battery */
    const down = [[-1, -1], [-1, -1]];
    while (g.winner < 0 && g.tick < 30 * 120) {
      for (const ai of ais) for (const input of ai.think(g)) {
        if (input.type === 'aim') down[ai.ship][input.battery] = g.tick;
        if (input.type === 'fire') {
          const at = down[ai.ship][input.battery];
          assert.ok(at >= 0, 'every fire follows an aim');
          const held = g.tick - at;
          assert.ok(held >= 2, `held ${held} ticks: no quicker than a person's tap`);
          if (held <= levelTicks(g.params)) holds.tap++;
          else holds.raised++;
          down[ai.ship][input.battery] = -1;
        }
        applyInput(g, ai.ship, input);
      }
      step(g);
    }
  }
  assert.ok(holds.tap > 0 && holds.raised > 0, `taps ${holds.tap}, raised ${holds.raised}`);
});

test('charged shots: a long shot sails over a ship in between; a tap at her hits', () => {
  const over = gunnery(0, 150, 0);
  charge(over, 0, STARBOARD, fullHold(over.params));
  run(over, 90);
  assert.equal(over.ships[1].crew, 24, 'at the top of its arc above her');
  assert.equal(over.stats.fired[BLUE], 4);
  // Close under the guns, the ball hasn't risen yet.
  const close = gunnery(0, 25, 0);
  charge(close, 0, STARBOARD, fullHold(close.params));
  run(close, 90);
  assert.equal(close.ships[1].crew, 24 - 4);
});

test('charged shots: a tap stops on an island in the way; a lofted ball passes over it, but not over land where it comes down', () => {
  /** Land across the line of fire, from `near` to `far` metres south of ship 0 (her starboard beam). */
  const island = (g, near, far) => {
    const s = g.ships[0], t = g.params.tile;
    for (let j = Math.ceil((s.y + near) / t); j <= Math.floor((s.y + far) / t); j++) {
      for (let i = Math.round(s.x / t) - 4; i <= Math.round(s.x / t) + 4; i++) g.corners[j * g.W + i] = LAND;
    }
    assert.equal(terrainAt(g, s.x, s.y + (near + far) / 2), LAND);
  };
  const landed = (g, ticks) => {
    let n = 0;
    for (let i = 0; i < ticks; i++) n += step(g).splashes.filter((x) => x.land).length;
    return n;
  };
  const tap = gunnery(0, 180, 0);
  island(tap, 90, 140);
  applyInput(tap, 0, { type: 'fire', battery: STARBOARD });
  assert.equal(landed(tap, 120), 4, 'every ball of the tap hits the island');
  assert.equal(tap.ships[1].crew, 24);
  const lob = gunnery(0, 285, 0);
  island(lob, 90, 140);
  charge(lob, 0, STARBOARD, fullHold(lob.params));
  assert.equal(landed(lob, 120), 0, 'over the top of it');
  assert.equal(lob.ships[1].crew, 24 - 4);
  const beach = gunnery(0, 400, 0);
  island(beach, 260, 320);
  charge(beach, 0, STARBOARD, fullHold(beach.params));
  assert.equal(landed(beach, 120), 4, 'it comes down on the beach');
});

test('charged shots: the guns rise only once loaded; letting go while loading fires nothing', () => {
  const g = gunnery(0, 150, 0);
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  run(g, 20);
  const b = g.ships[0].batteries[STARBOARD];
  applyInput(g, 0, { type: 'aim', battery: STARBOARD }); // pressed while loading
  run(g, 100);
  assert.ok(b.aiming);
  assert.equal(b.charge, 0, 'still loading: the guns have not started to rise');
  const p = g.params, half = levelTicks(p) + chargeTicks(p) / 2;
  run(g, 30 + half); // loaded at 150 ticks, then the level window and half the rise
  assert.equal(b.charge, half);
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  assert.equal(b.range, (p.tapRange + p.gunRange) / 2);
  assert.equal(b.aiming, false);
  run(g, 40);
  assert.equal(g.stats.fired[BLUE], 8);
  // Pressed and let go while loading: no shot, and nothing left held.
  applyInput(g, 0, { type: 'aim', battery: STARBOARD });
  run(g, 10);
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  assert.equal(b.aiming, false);
  run(g, 200);
  assert.equal(g.stats.fired[BLUE], 8);
});

test('a ship with no crew strikes and the other side wins; both at once is a draw', () => {
  const g = gunnery(0, 150, 0);
  g.ships[1].crew = 2;
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  run(g, 90);
  assert.equal(g.ships[1].crew, 0);
  assert.ok(g.ships[1].struck);
  assert.equal(g.winner, -1, 'decided, but not over until the sea is quiet');
  run(g, 3 * 30 + 30);
  assert.equal(g.winner, BLUE);

  const d = gunnery(0, 150, 0);
  d.ships[0].crew = 1; d.ships[1].crew = 1;
  applyInput(d, 0, { type: 'fire', battery: STARBOARD });
  applyInput(d, 1, { type: 'fire', battery: STARBOARD }); // heading east too, so her starboard faces away…
  d.ships[1].heading = deg(180); // …turn her round so her starboard faces us
  run(d, 90 + 3 * 30);
  assert.equal(d.winner, DRAW);
});

test('a broadside fires its guns one `ripple` apart, 0.4 s by default (#139)', () => {
  const gaps = (params) => {
    const g = gunnery(0, 150, 0, params);
    applyInput(g, 0, { type: 'fire', battery: STARBOARD });
    const at = [];
    for (let t = 0; t < 120; t++) for (const f of step(g).fired) if (f.ship === 0) at.push(g.tick);
    return at.slice(1).map((t, i) => t - at[i]);
  };
  assert.deepEqual(gaps({}), [12, 12, 12], 'four guns, 12 ticks (0.4 s at 30 ticks a second) apart');
  assert.deepEqual(gaps({ ripple: 0.1 }), [3, 3, 3], 'the gap follows the parameter');
});

test('the game ends 3 s after the last ball lands, not when the last crew dies', () => {
  const g = gunnery(0, 150, 0);
  g.ships[1].crew = 1; // the first ball of the ripple strikes her; the rest are still on their way or yet to fire
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  let landed = -1;
  while (g.winner < 0 && g.tick < 600) {
    step(g);
    if (g.ending >= 0 && !g.balls.length && landed < 0) landed = g.tick;
  }
  assert.ok(g.ending >= 0 && landed > g.ending, 'balls were still in the air after she struck');
  assert.equal(g.winner, BLUE);
  assert.ok(Math.abs(g.tick - (landed + 90)) <= 1, `over at ${g.tick}, last ball landed at ${landed}`);
});

test('a ball already in the air when she strikes can strike the winner too: a draw', () => {
  const g = gunnery(0, 150, 0);
  g.ships[0].crew = 1; g.ships[1].crew = 1;
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  g.ships[1].heading = deg(180);
  run(g, 3); // her ball is away before ours lands
  applyInput(g, 1, { type: 'fire', battery: STARBOARD });
  run(g, 600);
  assert.ok(g.ships[0].struck && g.ships[1].struck);
  assert.equal(g.winner, DRAW);
});

test('after the fight is decided the loser drifts rudderless, the winner steers on, and nobody fires', () => {
  const g = gunnery(0, 150, 0, { kts: 14 });
  g.ships[1].crew = 1;
  applyInput(g, 1, { type: 'rudder', value: 100 });
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  while (g.ending < 0 && g.tick < 300) step(g);
  assert.ok(g.ending >= 0 && g.winner < 0);
  const [win, lose] = g.ships;
  assert.ok(lose.struck);
  assert.equal(lose.rudder, 0);
  applyInput(g, 1, { type: 'rudder', value: 100 }); // ignored: she has struck
  assert.equal(lose.rudder, 0);
  applyInput(g, 0, { type: 'rudder', value: 40 }); // the winner can still steer
  assert.equal(win.rudder, 40);
  win.batteries[PORT].reloadLeft = 0;
  applyInput(g, 0, { type: 'fire', battery: PORT });
  run(g, 3);
  assert.equal(win.batteries[PORT].firing, 0, 'no new shots once the fight is decided');
  const h = lose.heading, x = lose.x, y = lose.y;
  run(g, 60);
  assert.equal(lose.heading, h, 'a struck ship does not turn');
  assert.ok(Math.hypot(lose.x - x, lose.y - y) > 0, 'but she keeps drifting');
});

test('two minutes without a hit is a draw; every hit resets the clock', () => {
  // Far apart, nobody firing: a draw once 120 s pass, and the end screen 3 s later.
  const g = sea({ two: false });
  assert.equal(drawIn(g), 120);
  run(g, 120 * 30);
  assert.equal(g.ending, -1, 'not yet');
  assert.equal(drawIn(g), 0);
  const ev = step(g); // the tick at 120 s
  assert.ok(ev.timedOut && g.timedOut, 'timed out');
  assert.equal(g.ending, 120 * 30, 'at 120 s');
  assert.equal(drawIn(g), Infinity, 'no clock once the game is ending');
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  assert.equal(g.ships[0].batteries[STARBOARD].firing, 0, 'no new shots after it');
  run(g, 3 * 30 + 1);
  assert.equal(g.winner, DRAW);

  // A broadside that lands at 100 s puts the draw off to 120 s after it.
  const h = gunnery(0, 150, 0);
  run(h, 100 * 30);
  applyInput(h, 0, { type: 'fire', battery: STARBOARD });
  let hitAt = -1;
  for (let t = 0; t < 90; t++) if (step(h).hits.length) hitAt = h.tick - 1;
  assert.equal(h.lastHit, hitAt, 'the last hit restarts the clock');
  assert.ok(Math.abs(drawIn(h) - (120 - (h.tick - hitAt) / 30)) < 1e-9);
  while (h.ending < 0 && h.tick < 400 * 30) step(h);
  assert.equal(h.ending, hitAt + 120 * 30, 'draw 120 s after the last hit');
  assert.ok(h.timedOut && h.ships[1].crew === 24 - 4);

  // Off with drawAfter: 0.
  const off = sea({ drawAfter: 0 });
  run(off, 130 * 30);
  assert.ok(off.ending < 0 && drawIn(off) === Infinity);
});

test('the draw clock waits for balls in the air: one could still land', () => {
  const g = gunnery(0, 150, 0, { gunRange: 300 });
  g.lastHit = -(120 * 30) + 5; // 5 ticks from a draw...
  applyInput(g, 0, { type: 'fire', battery: STARBOARD }); // ...with a ripple on its way
  let timedOut = false;
  for (let t = 0; t < 90 && !timedOut; t++) timedOut = step(g).timedOut;
  assert.ok(!g.timedOut && g.lastHit > 0, 'the broadside landed and reset the clock');
});

test('islands are point-symmetric, ringed by shallows, clear of the starts, with no diagonal-only tiles, across the seam too', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const g = createGame({ seed, islands: 'many', width: 45, height: 90 });
    assert.equal(g.corners.length, g.W * g.H, 'W × H corners: the sea wraps, so corner W is corner 0');
    // Corner (i, j) for any whole i, j: the grid wraps round.
    const at = (i, j) => g.corners[(((j % g.H) + g.H) % g.H) * g.W + (((i % g.W) + g.W) % g.W)];
    let land = 0;
    for (let j = 0; j < g.H; j++) for (let i = 0; i < g.W; i++) {
      assert.equal(at(i, j), at(g.W - i, g.H - j), `symmetry at ${i},${j}`);
      if (at(i, j) === LAND) land++;
    }
    assert.ok(land > 0, 'many islands means some land');
    for (let j = 0; j < g.H; j++) {
      for (let i = 0; i < g.W; i++) {
        if (at(i, j) !== LAND) continue;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          assert.notEqual(at(i + di, j + dj), DEEP, `land next to deep water at ${i},${j}`);
        }
      }
    }
    for (const level of [SHALLOW, LAND]) {
      for (let j = 0; j < g.H; j++) for (let i = 0; i < g.W; i++) {
        const up = (c) => c >= level;
        const tl = at(i, j), tr = at(i + 1, j), bl = at(i, j + 1), br = at(i + 1, j + 1);
        assert.ok(!(up(tl) && up(br) && !up(tr) && !up(bl)) && !(up(tr) && up(bl) && !up(tl) && !up(br)), `diagonal at ${i},${j}`);
      }
    }
    for (const s of g.ships) {
      for (let a = 0; a < TURN; a += TURN / 16) {
        assert.notEqual(terrainAt(g, s.x + icos(a) * 150, s.y + isin(a) * 150), LAND, 'land near a start');
      }
    }
  }
});

test('touching an island stops a ship dead without losing crew; shallows slow her down', () => {
  const g = sea({ windDir: 180 }); // wind from the west: sail east
  const s = g.ships[0];
  const i0 = Math.round(s.x / g.params.tile) + 6, j0 = Math.round(s.y / g.params.tile);
  for (let j = j0 - 3; j <= j0 + 3; j++) for (let i = i0; i <= i0 + 3; i++) g.corners[j * g.W + i] = LAND;
  s.vx = 4;
  let bumped = false;
  for (let t = 0; t < 300 && !bumped; t++) bumped = step(g).bumps.length > 0;
  assert.ok(bumped);
  assert.ok(speed(s) <= g.params.bounce + 1e-9, `speed after bump ${speed(s)}`);
  assert.equal(s.crew, 24);

  const deep = sea({ windDir: 180 }), shoal = sea({ windDir: 180 });
  shoal.corners.fill(SHALLOW);
  run(deep, 600); run(shoal, 600);
  assert.ok(speed(shoal.ships[0]) < speed(deep.ships[0]) * 0.85, `${speed(shoal.ships[0])} vs ${speed(deep.ships[0])}`);
});

/** Put a rock in by hand (one to a tile, as the generator does). */
function putRock(g, x, y, r = 8) {
  g.rocks.push({ x, y, r });
  g.rockGrid[Math.floor(y / g.params.tile) * g.W + Math.floor(x / g.params.tile)] = g.rocks.length;
}
/** Ship 0 sailing east at `v` m/s, a rock dead ahead (or `off` metres to starboard), no wind to drive her. */
function rockAhead({ v = 8, off = 0, gap = 10, ...params } = {}) {
  const g = sea({ kts: 0, ...params });
  const s = g.ships[0];
  s.vx = v;
  putRock(g, s.x + s.type.length / 2 + 8 + gap, s.y + off, 8);
  return g;
}
/** Step until ship 0 first strikes a rock; that strike's event. */
function firstStrike(g, ticks = 300) {
  for (let t = 0; t < ticks; t++) {
    const r = step(g).rocks.find((e) => e.ship === 0);
    if (r) return r;
  }
  return null;
}

test('rocks: none without islands; with them, point-symmetric, in clear deep water, one to a tile, clear of the starts', () => {
  assert.equal(createGame({ seed: 3, islands: 'none' }).rocks.length, 0);
  for (const seed of [1, 2, 3]) {
    const g = createGame({ seed, islands: 'many', width: 96, height: 96, rocksOpen: 2 });
    assert.ok(g.rocks.length > 4, `seed ${seed}: ${g.rocks.length} rocks`);
    const T = g.params.tile;
    for (const r of g.rocks) {
      assert.ok(g.rocks.some((m) => Math.abs(m.x - (g.seaW - r.x)) < 1e-9 && Math.abs(m.y - (g.seaH - r.y)) < 1e-9 && m.r === r.r), 'mirror image');
      assert.ok(r.r >= 5 && r.r <= 9);
      const ti = Math.floor(r.x / T), tj = Math.floor(r.y / T);
      assert.ok(r.x - r.r >= ti * T && r.x + r.r <= (ti + 1) * T && r.y - r.r >= tj * T && r.y + r.r <= (tj + 1) * T, 'inside its tile');
      assert.equal(g.rocks[g.rockGrid[tj * g.W + ti] - 1], r, 'in the grid');
      for (let dj = -1; dj <= 2; dj++) for (let di = -1; di <= 2; di++) {
        assert.equal(terrainAt(g, (ti + di) * T, (tj + dj) * T), DEEP, 'deep water round it');
      }
      for (const s of g.ships) assert.ok(Math.hypot(wrapDelta(r.x - s.x, g.seaW), wrapDelta(r.y - s.y, g.seaH)) > 150, 'near a start');
      assert.equal(rockNear(g, r.x + r.r - 0.5, r.y), r);
      assert.equal(rockNear(g, r.x + r.r + 3, r.y), null);
      assert.equal(rockNear(g, r.x + r.r + 3, r.y, 4), r);
    }
    for (let k = 0; k < g.rockGrid.length; k++) {
      if (!g.rockGrid[k]) continue;
      const i = k % g.W, j = (k - i) / g.W;
      for (const [di, dj] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) assert.equal(g.rockGrid[((j + dj + g.H) % g.H) * g.W + (i + di + g.W) % g.W], 0, 'rocks in neighbouring tiles');
    }
  }
});

test('rocks come from their own random stream: islands and wind are as they were without them', () => {
  for (const seed of [5, 6]) {
    const a = createGame({ seed }), b = createGame({ seed, reefOdds: 0, rocksOpen: 0 });
    assert.ok(a.rocks.length > 0);
    assert.equal(b.rocks.length, 0);
    assert.deepEqual(a.corners, b.corners);
    assert.deepEqual(a.wind, b.wind);
    assert.equal(a.rng.state(), b.rng.state());
    assert.notEqual(a.cornersHash, b.cornersHash, 'rocks are part of the terrain hash');
  }
});

test('striking a rock at speed costs her way toward it and half a crew per knot over 4, rounded', () => {
  const g = rockAhead({ v: 8 }); // about 15.5 kts
  const s = g.ships[0];
  const hit = firstStrike(g);
  assert.ok(hit && hit.kts > 14 && hit.kts < 16, `closing ${hit?.kts}`);
  assert.equal(hit.crew, Math.round((hit.kts - 4) * 0.5));
  assert.equal(s.crew, 24 - hit.crew);
  assert.equal(g.stats.rockCrew[0], hit.crew);
  assert.ok(speed(s) <= g.params.bounce + 1e-9, `head-on, she keeps nothing but the push off: ${speed(s)}`);
  assert.ok(s.vx < 0, 'pushed back off the rock');
  assert.ok(g.balls.length === 0 && g.lastHit === 0, 'a rock is not a hit: the draw clock runs on');
});

test('a slow strike costs no crew, and pressing against a rock costs nothing more', () => {
  const g = rockAhead({ v: 1.5 }); // about 3 kts
  const hit = firstStrike(g);
  assert.ok(hit && hit.kts < 4);
  assert.equal(hit.crew, 0);
  assert.equal(g.ships[0].crew, 24);
  // Fast strike, then the wind keeps pushing her onto it for 10 s: no more crew lost.
  const h = rockAhead({ v: 8, windDir: 180, kts: 14 });
  const first = firstStrike(h);
  const after = h.ships[0].crew;
  assert.equal(after, 24 - first.crew);
  let contacts = 0;
  for (let t = 0; t < 300; t++) contacts += step(h).rocks.length;
  assert.ok(contacts > 0, 'she keeps touching it');
  assert.equal(h.ships[0].crew, after);
});

test('a glancing blow keeps 60% of her way along the rock and costs less than head-on', () => {
  const head = rockAhead({ v: 8 }), glance = rockAhead({ v: 8, off: 11 });
  const a = firstStrike(head), b = firstStrike(glance);
  assert.ok(b.kts < a.kts && b.crew < a.crew, `glancing ${b.kts.toFixed(1)} kts ${b.crew} crew vs ${a.kts.toFixed(1)} kts ${a.crew}`);
  const s = glance.ships[0];
  assert.ok(speed(s) > 2 && speed(s) < 8 * 0.6 + glance.params.bounce, `glancing speed after ${speed(s)}`);
  assert.ok(s.vx > 0, 'still going her way');
});

test('crew lost to a rock scales with the ship\'s crew', () => {
  const g = rockAhead({ v: 8, crewPerGun: 5 }); // 40 crew
  const hit = firstStrike(g);
  assert.equal(g.ships[0].maxCrew, 40);
  assert.equal(hit.crew, Math.round(((hit.kts - 4) * 0.5 * 40) / 24));
});

test('a rock can finish a ship: she strikes and the other side wins', () => {
  const g = rockAhead({ v: 8 });
  g.ships[0].crew = 2;
  const hit = firstStrike(g);
  assert.ok(hit.crew >= 2);
  assert.equal(g.ships[0].crew, 0);
  assert.ok(g.ships[0].struck);
  run(g, 30 * 5);
  assert.equal(g.winner, RED);
});

test('cannon balls fly over rocks', () => {
  const g = sea({ two: true, kts: 0 });
  const [a, b] = g.ships;
  Object.assign(b, { x: a.x + 150, y: a.y, heading: deg(90) });
  // Rocks all along the line of fire between them.
  for (let x = a.x + 30; x < b.x - 20; x += 25) putRock(g, x, a.y, 9);
  Object.assign(a, { heading: deg(270) }); // starboard side faces east
  applyInput(g, 0, { type: 'fire', battery: STARBOARD });
  let hits = 0;
  for (let t = 0; t < 120; t++) hits += step(g).hits.length;
  assert.ok(hits >= 3, `${hits} hits`);
});

test('the CPU, easy or hard, steers round a rock it sees in time', () => {
  for (const level of ['easy', 'hard']) {
    const g = sea({ two: true, windDir: 180 });
    const [me, foe] = g.ships;
    Object.assign(me, { x: 1000, y: 1300, heading: 0, vx: 5, vy: 0 });
    Object.assign(foe, { x: 2200, y: 1300, heading: 0, vx: 0, vy: 0 });
    putRock(g, 1100, 1300, 9);
    const ai = createAI(0, 1, { level });
    let struck = 0;
    for (let t = 0; t < 30 * 4; t++) {
      for (const input of ai.think(g)) if (input.type === 'rudder') applyInput(g, 0, input);
      foe.x = 2200; foe.y = 1300; foe.vx = 0; foe.vy = 0;
      struck += step(g).rocks.length;
    }
    assert.equal(struck, 0, `${level} struck the rock`);
  }
});

test('easy sees rocks late: across rocks in her path it strikes more of them than hard', () => {
  const strikes = { easy: 0, hard: 0 };
  for (const level of ['easy', 'hard']) {
    let n = 0;
    for (const wind of [90, 180, 270]) for (const dist of [80, 120, 180]) for (const off of [-7, 0, 7]) for (const v of [6, 8]) {
      const g = sea({ two: true, windDir: wind, kts: 16, seed: ++n });
      const [me, foe] = g.ships;
      Object.assign(me, { x: 600, y: 1300, heading: 0, vx: v, vy: 0 });
      const at = { x: 1500, y: 1300 + off * 3, heading: deg(90), vx: 0, vy: 0 };
      Object.assign(foe, at);
      putRock(g, 600 + dist, 1300 + off, 8);
      const ai = createAI(0, n, { level });
      for (let t = 0; t < 30 * 8; t++) {
        for (const input of ai.think(g)) if (input.type === 'rudder') applyInput(g, 0, input);
        Object.assign(foe, at);
        if (step(g).rocks.some((r) => r.kts > 1)) { strikes[level]++; break; }
      }
    }
  }
  assert.ok(strikes.hard <= 6, `hard struck ${strikes.hard} of 54`);
  assert.ok(strikes.easy >= strikes.hard + 12, `easy struck ${strikes.easy} of 54, hard ${strikes.hard}`);
});

test('wind shadow: a ship just downwind of another gets less wind', () => {
  const make = (shadow) => {
    const g = sea({ windDir: 270, two: true, shadow }); // wind from the north, blowing south
    Object.assign(g.ships[1], { x: 1300, y: 1200, heading: deg(90) });
    Object.assign(g.ships[0], { x: 1300, y: 1300, heading: deg(90) }); // 100 m downwind, running
    run(g, 60);
    return g;
  };
  const on = make(true), off = make(false);
  assert.ok(on.ships[0].shadowed);
  assert.ok(speed(on.ships[0]) < speed(off.ships[0]));
});

test('the wind starts across the line between the ships, and shifts on schedule', () => {
  const g = createGame({ seed: 3, width: 45, height: 80, wind: 'gusty' });
  const [a, b] = g.ships;
  const from = { x: icos(g.wind.dir), y: isin(g.wind.dir) };
  assert.ok(Math.abs((a.x - b.x) * from.x + (a.y - b.y) * from.y) < 130, 'neither ship well upwind of the other');
  const start = g.wind.dir;
  let shifts = 0;
  for (let t = 0; t < 30 * 60; t++) if (step(g).shift) shifts++;
  assert.ok(shifts >= 3 && shifts <= 6, `${shifts} shifts in a minute of gusty wind`);
  assert.notEqual(g.wind.dir, start);
  const s = createGame({ seed: 3, wind: 'steady' });
  for (let t = 0; t < 30 * 120; t++) assert.equal(step(s).shift, false);
});

test('the sea wraps round: a ship sails off one side and on at the other, unchanged', () => {
  for (const [dx, dy, heading] of [[1, 0, 0], [0, 1, 90], [-1, 0, 180], [0, -1, 270]]) {
    // Two ships on the same course with the same way on, one in the middle
    // and one just short of the edge she's sailing toward. Wind dead astern.
    const g = sea({ windDir: (heading + 180) % 360 });
    const [mid, edge] = g.ships;
    const v = { vx: dx * 4, vy: dy * 4, heading: deg(heading) };
    Object.assign(mid, v, { x: 1300, y: 1300 });
    Object.assign(edge, v, {
      x: dx > 0 ? g.seaW - 10 : dx < 0 ? 10 : 600, y: dy > 0 ? g.seaH - 10 : dy < 0 ? 10 : 600,
    });
    const x0 = edge.x, y0 = edge.y;
    run(g, 150);
    assert.equal(edge.vx, mid.vx, 'same speed after the seam');
    assert.equal(edge.vy, mid.vy);
    assert.ok(edge.x >= 0 && edge.x < g.seaW && edge.y >= 0 && edge.y < g.seaH, `inside the sea: ${edge.x}, ${edge.y}`);
    const moved = Math.hypot(wrapDelta(edge.x - x0, g.seaW), wrapDelta(edge.y - y0, g.seaH));
    assert.ok(Math.abs(moved - Math.hypot(mid.x - 1300, mid.y - 1300)) < 1e-6, 'and as far, the short way round');
    assert.ok(moved > 50, `she crossed the seam (${moved.toFixed(0)} m)`);
  }
});

test('terrain repeats with the sea: the same at x and x + seaW', () => {
  const g = createGame({ seed: 4, islands: 'many', width: 45, height: 90 });
  for (let k = 0; k < 2000; k++) {
    const x = ((k * 7919) % 10007) / 10007 * g.seaW, y = ((k * 104729) % 10009) / 10009 * g.seaH;
    const t = terrainAt(g, x, y);
    assert.equal(terrainAt(g, x + g.seaW, y), t);
    assert.equal(terrainAt(g, x, y - g.seaH), t);
    assert.equal(terrainAt(g, x - g.seaW, y + 2 * g.seaH), t);
  }
});

test('across the seam, wind shadow, collisions and broadsides go the short way round', () => {
  // Wind shadow: wind from the north, red 100 m upwind of blue across the top edge.
  const sh = sea({ windDir: 270, two: true, shadow: true });
  Object.assign(sh.ships[1], { x: 1300, y: sh.seaH - 50, heading: deg(90) });
  Object.assign(sh.ships[0], { x: 1300, y: 50, heading: deg(90) });
  run(sh, 30);
  assert.ok(sh.ships[0].shadowed, 'shadowed from across the seam');

  // Collision: bow to bow across the left edge, and the same in mid-sea.
  const collide = (x) => {
    const co = sea({ kts: 0, two: true });
    Object.assign(co.ships[0], { x: x + 15, y: 1300, heading: deg(180), vx: -3, vy: 0 });
    Object.assign(co.ships[1], { x: x - 15, y: 1300, heading: 0, vx: 3, vy: 0 });
    co.ships[1].x = (co.ships[1].x + co.seaW) % co.seaW;
    let t = 0;
    while (t < 60 && !step(co).bumps.length) t++;
    return { t, v: co.ships.map((s) => s.vx) };
  };
  const seam = collide(0), mid = collide(1300);
  assert.ok(seam.t < 60, 'they collide across the seam');
  assert.equal(seam.t, mid.t, 'on the same tick as in mid-sea');
  seam.v.forEach((v, i) => assert.ok(Math.abs(v - mid.v[i]) < 1e-9, `ship ${i} ends at ${v} m/s, ${mid.v[i]} in mid-sea`));

  // Broadside: a target 150 m to starboard, which is across the bottom edge.
  const gu = sea({ kts: 0, two: true, spread: 0 });
  Object.assign(gu.ships[0], { x: 1300, y: gu.seaH - 60, heading: 0 });
  Object.assign(gu.ships[1], { x: 1300, y: 90, heading: 0 });
  const aim = aimGun(gu, gu.ships[0], STARBOARD, 0);
  assert.ok(aim.dy > 0.9, 'the guns aim the short way, south across the seam');
  applyInput(gu, 0, { type: 'fire', battery: STARBOARD });
  run(gu, 90);
  assert.equal(gu.ships[1].crew, 24 - 4, 'every ball lands');
});

test('the CPU fights across the seam as it does in the middle of the sea', () => {
  // The same game twice, once with the starts moved so the seam runs
  // between the ships. Both should be a fight, not a long chase round.
  for (const seed of [21, 22]) {
    const lengths = [0, 0].map((_, shifted) => {
      const g = createGame({ seed, islands: 'none', width: 120, height: 120 });
      if (shifted) for (const s of g.ships) { s.x = (s.x + g.seaW / 2) % g.seaW; s.y = (s.y + g.seaH / 2) % g.seaH; }
      if (shifted) assert.ok(Math.abs(g.ships[0].y - g.ships[1].y) > g.seaH / 2, 'the seam is between them');
      const ais = [createAI(0, seed), createAI(1, seed + 1)];
      while (g.winner < 0 && g.tick < 30 * 360) {
        for (const ai of ais) for (const input of ai.think(g)) applyInput(g, ai.ship, input);
        step(g);
      }
      assert.ok(g.winner >= 0, `seed ${seed}${shifted ? ', shifted' : ''} unfinished`);
      assert.ok(g.stats.hits[0] + g.stats.hits[1] >= 24, 'a real fight');
      return g.tick / 30;
    });
    assert.ok(lengths[1] < 240, `seed ${seed}: ${lengths[0]} s in the middle, ${lengths[1]} s across the seam`);
  }
});

test('chased, the CPU turns across her pursuer\'s bow and rakes her', () => {
  // Red runs with blue dead astern on the same course. Blue holds it; her
  // guns can't bear on a ship dead ahead. Hard rakes her from any gap in
  // reach with the wind astern, on either quarter or abeam (#137). With
  // the wind ahead she stops, so that's no chase. Easy, a second late, misses from
  // about 200 m, so it's checked closer.
  const cases = [['easy', 160, 180]];
  for (const wind of [180, 135, 225, 90, 270]) for (let gap = 120; gap <= 300; gap += 20) cases.push(['hard', gap, wind]);
  for (const [level, gap, windDir] of cases) {
    const g = sea({ windDir, two: true });
    Object.assign(g.ships[0], { x: 1000, y: 1300, heading: 0, vx: 6, vy: 0 });
    Object.assign(g.ships[1], { x: 1000 + gap, y: 1300, heading: 0, vx: 6, vy: 0 });
    const ai = createAI(1, 5, { level });
    let turned = 0;
    for (let t = 0; t < 30 * 20 && g.ships[0].crew === 24; t++) {
      for (const input of ai.think(g)) applyInput(g, 1, input);
      step(g);
      turned = Math.max(turned, Math.abs(angleDiff(g.ships[0].heading, g.ships[1].heading)));
    }
    const at = `${level}, ${gap} m, wind from ${windDir}°`;
    assert.ok(turned > deg(60), `${at}: red turned ${Math.round(turned * 360 / TURN)}° off blue's course`);
    assert.ok(g.ships[0].crew < 24, `${at}: and raked her within 20 s`);
  }
});

test('chased by a ship that turns to follow, the hard CPU still rakes her', () => {
  // As above, but blue steers for red the whole time, as a player would. Red
  // used to pick its side afresh as she turned, swing back and never fire (#137).
  let hit = 0, runs = 0;
  for (const windDir of [180, 135, 225, 90, 270]) for (let gap = 100; gap <= 300; gap += 20) {
    const g = sea({ windDir, two: true });
    Object.assign(g.ships[0], { x: 1000, y: 1300, heading: 0, vx: 6, vy: 0 });
    Object.assign(g.ships[1], { x: 1000 + gap, y: 1300, heading: 0, vx: 6, vy: 0 });
    const ai = createAI(1, 5);
    for (let t = 0; t < 30 * 20 && g.ships[0].crew === 24; t++) {
      for (const input of ai.think(g)) applyInput(g, 1, input);
      const [blue, red] = g.ships;
      const off = angleDiff(blue.heading, angleOf(red.x - blue.x, red.y - blue.y));
      if (t % 5 === 0) applyInput(g, 0, { type: 'rudder', value: Math.max(-100, Math.min(100, Math.round(off / deg(25) * 100))) });
      step(g);
    }
    runs++;
    if (g.ships[0].crew < 24) hit++;
  }
  assert.ok(hit >= runs * 0.65, `${hit} of ${runs} chases land a hit within 20 s`);
});

/**
 * The CPU starts 240 m from an enemy held still, pointing straight at her.
 * How close it came in 12 s, and the share of its time 100-220 m off that it
 * had her within 20 degrees of square off its side. Angles in degrees: 0 is
 * east, clockwise. The wind is from the west, so east is downwind.
 */
function approach(level, bearing, foeHeading) {
  const g = sea({ two: true, windDir: 180 });
  const [me, foe] = g.ships;
  const c = icos(deg(bearing)), s = isin(deg(bearing));
  Object.assign(me, { x: 1300, y: 1300, heading: deg(bearing), vx: c * 4, vy: s * 4 });
  const at = { x: 1300 + c * 240, y: 1300 + s * 240, heading: deg(foeHeading), vx: 0, vy: 0, crew: foe.crew };
  Object.assign(foe, at);
  const ai = createAI(0, 1, { level });
  let closest = Infinity, near = 0, square = 0;
  for (let t = 0; t < 30 * 12; t++) {
    for (const input of ai.think(g)) applyInput(g, 0, input);
    step(g);
    Object.assign(foe, at);
    const dx = foe.x - me.x, dy = foe.y - me.y, d = Math.hypot(dx, dy);
    closest = Math.min(closest, d);
    if (d <= 100 || d >= 220) continue;
    near++;
    if (Math.abs(Math.abs(angleDiff(me.heading, angleOf(dx, dy))) - deg(90)) < deg(20)) square++;
  }
  return { closest, square: square / near };
}

test('from upwind, the hard CPU stands off broadside to an enemy whose guns bear on it, instead of running in', () => {
  for (const bearing of [-40, 0, 40]) for (const side of [90, 270]) {
    const { closest, square } = approach('hard', bearing, bearing + side);
    const how = `she bears ${bearing}, heading ${bearing + side}`;
    assert.ok(closest > 135, `${how}: ran in to ${closest.toFixed(0)} m`);
    assert.ok(square > 0.4, `${how}: square to her ${(100 * square).toFixed(0)}% of the time`);
  }
});

test('the hard CPU keeps closing on an enemy who is not downwind, or whose guns do not bear', () => {
  // From anywhere but upwind she'd get away while it stood off, and a stern chase never closes.
  const abeam = approach('hard', 90, 0);
  assert.ok(abeam.closest < 130, `not downwind: stood off at ${abeam.closest.toFixed(0)} m`);
  const stern = approach('hard', 0, 0);
  assert.ok(stern.square < 0.5, `stern on: square to her ${(100 * stern.square).toFixed(0)}% of the time`);
});

test('the easy CPU still runs in on an enemy downwind', () => {
  const { closest } = approach('easy', 0, 90);
  assert.ok(closest < 100, `came no closer than ${closest.toFixed(0)} m`);
});

test('CPU vs CPU games finish, and the CPU only acts through inputs', () => {
  for (const seed of [11, 12]) {
    const g = createGame({ seed });
    const ais = [createAI(0, seed), createAI(1, seed + 1, { level: 'easy' })];
    while (g.winner < 0 && g.tick < 30 * 360) {
      for (const ai of ais) for (const input of ai.think(g)) {
        assert.ok(input.type === 'rudder' || input.type === 'aim' || input.type === 'fire');
        applyInput(g, ai.ship, input);
      }
      step(g);
    }
    assert.ok(g.winner === BLUE || g.winner === RED || g.winner === DRAW, `seed ${seed} unfinished`);
  }
});

/** Strike these ships and step until the end screen would show. */
function finish(g, ...losers) {
  for (const id of losers) Object.assign(g.ships[id], { crew: 0, struck: true, rudder: 0 });
  g.ending = g.tick;
  run(g, 4 * 30);
  assert.ok(g.winner >= 0, 'the game is over');
}
/** Shortest distance between two ships, and the line between them as a unit vector. */
function apart(g, a, b) {
  const dx = wrapDelta(b.x - a.x, g.seaW), dy = wrapDelta(b.y - a.y, g.seaH);
  const d = Math.hypot(dx, dy);
  return { d, ux: dx / d, uy: dy / d };
}

test('next match: the loser is a hulk where she struck, a fresh ship comes in across the wind, the winner keeps her damage', () => {
  const g = sea({ two: true, windDir: 90, width: 448, height: 448 });
  Object.assign(g.ships[0], { x: 5000, y: 5000, crew: 7 });
  Object.assign(g.ships[1], { x: 5000, y: 4800, heading: deg(200) });
  g.stats.fired = [12, 9]; g.stats.hits = [17, 5];
  finish(g, RED);
  assert.equal(g.winner, BLUE);
  const blue = { ...g.ships[0] }, was = { ...g.ships[1] }, tick = g.tick;
  nextRound(g);
  assert.equal(g.ships.length, 3);
  const hulk = g.ships[2];
  assert.ok(hulk.struck && hulk.side === RED && hulk.id === 2 && hulk.x === was.x && hulk.y === was.y && hulk.heading === deg(200));
  const red = g.ships[1];
  assert.ok(!red.struck && red.crew === red.maxCrew && red.id === 1 && red.side === RED);
  assert.equal(g.ships[0].crew, 7, 'the winner keeps her damage');
  assert.ok(g.ships[0].x === blue.x && g.ships[0].y === blue.y && g.ships[0].heading === blue.heading, 'and stays where she is');
  const { d, ux, uy } = apart(g, g.ships[0], red);
  assert.ok(Math.abs(d - Math.hypot(700, 120)) < 1, `${d} m apart`);
  // The wind blows from the south (90°), so across it is east-west.
  assert.ok(Math.abs(uy) < 0.2, `the line between them is across the wind (${ux}, ${uy})`);
  // She points back along that line, to pass 120 m off.
  assert.ok(Math.abs(icos(red.heading) * ux + isin(red.heading) * uy + 0.99) < 0.02, 'she heads back toward the winner');
  assert.ok(g.winner === -1 && g.ending === -1 && !g.timedOut && g.lastHit === tick && g.tick === tick);
  assert.deepEqual(g.stats, { fired: [0, 0], hits: [0, 0], rockCrew: [0, 0] });
  run(g, 30);
  assert.equal(g.tick, tick + 30, 'the sea plays on');
  assert.ok(g.ships.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y)));
});

test('next match is deterministic: the same finished game gives the same next one', () => {
  const play = () => {
    const g = createGame({ seed: 4242, islands: 'many' });
    run(g, 60);
    finish(g, BLUE);
    nextRound(g);
    run(g, 200);
    finish(g, RED);
    nextRound(g);
    run(g, 200);
    return g;
  };
  const a = play(), b = play();
  assert.equal(a.ships.length, 4);
  assert.equal(stateHash(a), stateHash(b));
});

test('a ball that hits a hulk stops there, but it is no hit', () => {
  const g = sea({ two: true, windDir: 0 });
  Object.assign(g.ships[1], { struck: true, crew: 0 });
  g.balls.push({ x: 1300, y: 1250, vx: 0, vy: -5, life: 60, flight: 60, peak: 1, owner: 0 });
  let wreck = 0, hits = 0;
  for (let i = 0; i < 60; i++) {
    const ev = step(g);
    wreck += ev.splashes.filter((s) => s.wreck).length;
    hits += ev.hits.length;
  }
  assert.equal(wreck, 1);
  assert.equal(hits, 0);
  assert.equal(g.balls.length, 0);
  assert.deepEqual(g.stats.hits, [0, 0]);
  assert.equal(g.lastHit, 0, 'the draw clock does not restart');
});

test('next match after a draw: both struck, both come in fresh about the hulks; a timeout brings red back beside blue', () => {
  const g = sea({ two: true, windDir: 0, width: 448, height: 448 });
  Object.assign(g.ships[0], { x: 3000, y: 3000 });
  Object.assign(g.ships[1], { x: 3400, y: 3000 });
  finish(g, BLUE, RED);
  assert.equal(g.winner, DRAW);
  nextRound(g);
  assert.equal(g.ships.length, 4);
  assert.ok(g.ships[2].struck && g.ships[3].struck);
  const [blue, red] = g.ships;
  assert.ok(!blue.struck && !red.struck && blue.crew === blue.maxCrew && red.crew === red.maxCrew);
  const { d, ux } = apart(g, blue, red);
  assert.ok(Math.abs(d - Math.hypot(700, 120)) < 1, `${d} m apart`);
  assert.ok(Math.abs(ux) < 0.2, 'across the wind from the east');
  const mx = (blue.x + red.x) / 2, my = (blue.y + red.y) / 2;
  const hx = (g.ships[2].x + g.ships[3].x) / 2, hy = (g.ships[2].y + g.ships[3].y) / 2;
  assert.ok(Math.hypot(mx - hx, my - hy) < 1e-6, 'about the point between the hulks');
  assert.ok(blue.y > red.y, 'blue on the south side');

  const t = sea({ two: true, windDir: 0, width: 448, height: 448 });
  Object.assign(t.ships[0], { x: 3000, y: 3000 });
  Object.assign(t.ships[1], { x: 7000, y: 6000, crew: 5 });
  t.ending = t.tick; t.timedOut = true;
  run(t, 4 * 30);
  assert.equal(t.winner, DRAW);
  nextRound(t);
  assert.equal(t.ships.length, 2, 'no hulks: nobody struck');
  assert.equal(t.ships[1].crew, 5, 'red keeps her crew');
  assert.ok(Math.abs(apart(t, t.ships[0], t.ships[1]).d - Math.hypot(700, 120)) < 1);
});

test('a new ship never comes in on or beside an island or a rock', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const g = createGame({ seed, islands: 'many' });
    finish(g, RED);
    nextRound(g);
    const red = g.ships[1];
    assert.equal(rockNear(g, red.x, red.y, 200), null, `seed ${seed}: no rock within 200 m`);
    for (let r = 0; r <= 160; r += 20) {
      for (let k = 0; k < 32; k++) {
        const a = (k * TURN) / 32;
        assert.notEqual(terrainAt(g, red.x + icos(a) * r, red.y + isin(a) * r), LAND, `seed ${seed}`);
      }
    }
  }
});

test('free sailing: the target has no sails set and only drifts', () => {
  const g = createGame({ seed: 5, islands: 'none', target: true, drawAfter: 0 });
  assert.equal(g.ships[BLUE].type, SHIP_TYPES.frigate);
  assert.equal(g.ships[RED].type, FURLED);
  const at = { x: g.ships[RED].x, y: g.ships[RED].y };
  run(g, 60 * 30);
  const red = g.ships[RED], gone = Math.hypot(wrapDelta(red.x - at.x, g.seaW), wrapDelta(red.y - at.y, g.seaH));
  assert.ok(gone > 10 && gone < 200, `she drifted ${gone} m in a minute`);
  run(g, 120 * 30);
  assert.ok(g.winner === -1 && g.ending === -1, 'and no draw clock runs out');
});

test('free sailing: a sunk target is replaced by another, and a sunk player by a fresh ship under sail', () => {
  const play = () => {
    const g = createGame({ seed: 5, islands: 'some', target: true, drawAfter: 0 });
    run(g, 60);
    finish(g, RED);
    nextRound(g);
    assert.ok(g.ships[RED].type === FURLED && !g.ships[RED].struck && g.ships[2].struck);
    assert.ok(g.ships[RED].vx === 0 && g.ships[RED].vy === 0, 'she has no way on');
    run(g, 60);
    finish(g, BLUE);
    nextRound(g);
    assert.ok(g.ships[BLUE].type === SHIP_TYPES.frigate && g.ships[BLUE].crew === g.ships[BLUE].maxCrew);
    assert.equal(g.ships[RED].type, FURLED);
    run(g, 60);
    return stateHash(g);
  };
  assert.equal(play(), play());
});
