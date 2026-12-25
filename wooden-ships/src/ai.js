// @ts-check
// The CPU captain. It only ever sends the inputs a human can (rudder and the
// two fire buttons), through applyInput, and keeps its own RNG so it never
// disturbs the game's.
//
// Plan (re-made every few ticks): pick a point beside the enemy — on her beam
// to trade broadsides, or across her bow or stern to rake (hard only) — that
// it can reach soonest given the wind; steer for it, beating when it's
// upwind; dodge land; fire a side when a simulated ripple would hit. Hard
// doesn't run down on an enemy whose guns bear on it: it stands off broadside
// to her (STAND_OFF). Chased, with the enemy astern and itself off her bow,
// it turns across her bow to rake her (both levels): otherwise two equal
// ships can follow each other round the sea for ever, each steering for a
// point that moves as fast as she does.

import { createRng } from './rng.js';
import {
  TURN, deg, isin, icos, angleOf, angleDiff, aimGun, forwardSpeed, terrainAt,
  hullDistance2, wrapDelta, rockNear, LAND, SHALLOW, STARBOARD, PORT,
  chargeTicks, levelTicks, fullHold, rangeFor, peakFor, ballHeight, flightTicks,
} from './sim.js';

/** Rough share of top speed at each angle off the true wind (measured headless at 14 kts). */
const POLAR = [[0, 0], [45, 0], [50, 0.06], [55, 0.17], [60, 0.28], [65, 0.37], [70, 0.46], [80, 0.6], [90, 0.74], [110, 0.91], [135, 1], [180, 0.79]];
/** Being chased: the enemy within this many degrees of dead astern... */
const CHASED_ASTERN = deg(40);
/** ...and us within this many degrees of her bow, where her guns can't bear (they swing 20° from square). */
const OFF_HER_BOW = deg(35);
/** ...and within this many metres beyond gun range. */
const CHASE_MARGIN = 60;
/**
 * From this many metres apart or more as a chase starts, square across her
 * course doesn't hit (#137): she slides aft of our beam as we sail off, and
 * our balls, which carry our own way, drift wide of her. Hard turns on past
 * square instead (CHASE_BEARING). Easy turns halfway from there toward
 * square to the line between us.
 */
const CHASE_FAR = 135;
/**
 * How far off its bow hard puts her in a chase that starts CHASE_FAR or more
 * apart. That's forward of where its guns reach (70°), so they fire as far
 * forward as they go and the balls drift on to her with our way.
 */
const CHASE_BEARING = deg(60);
/**
 * Coming down on an enemy whose guns bear on it, or nearly, hard stands off broadside
 * to her while she's between these many metres away, rather than run in bow
 * first, where she can hit it and it can't reply (#320)...
 */
const STAND_OFF = { min: 100, max: 220 };
/**
 * ...but only while she's within this many degrees of dead downwind of it:
 * it can always run down on her from there. From anywhere else she sails
 * off while it stands off, and a stern chase never closes.
 */
const STAND_OFF_DOWNWIND = deg(60);
/** Her guns bear on it, or nearly (they swing 20° from square): it's within this many degrees of square off her side. */
const HER_GUNS_BEAR = deg(40);
/** Forward speed (m/s) it needs to tack, and to count itself out of irons. */
const TACK_SPEED = 1.2;
/**
 * Metres ahead easy looks for rocks (land it sees as far as hard does), so
 * it spots them late and clips some. It samples every 20 m from 30 m, so
 * this only matters in steps: 50 is nearly blind, 90 hardly differs from
 * looking as far as for land.
 */
const EASY_ROCK_LOOK = 70;
/** Ticks between the charges it tries when a tap won't reach. */
const CHARGE_STEP = 3;
/**
 * How long it holds a tap, in ticks, picked evenly: 2–5 is 67–167 ms, about
 * a person's tap (a keypress averages 116 ms, a touchscreen tap 91 ms; see
 * GUNNERY.md). Always inside the level window, so a tap fires level, as a
 * person's does.
 */
const TAP_HOLD = { min: 2, max: 5 };
/**
 * Ticks either way it may be off in how long it holds a fire button to
 * raise the guns (an even spread): at the default 1.25 s rise over 150 m, a
 * tick is about 4 m of range. Taps don't get it: any tap fires level.
 */
const HOLD_ERROR = { hard: 2, easy: 5 };
/** Whether this game has charged shots (tapRange = gunRange turns them off). @param {import('./sim.js').Game} game */
const charging = (game) => game.params.tapRange < game.params.gunRange;
/** Close-hauled: degrees off the wind it beats at. */
const BEAT = 65;
const BEAT_U = deg(BEAT);

/** Square across a ship's line (her heading ± 90°), whichever is nearer our heading. @param {number} hers @param {number} ours */
function across(hers, ours) {
  const a = (hers + TURN / 4) & (TURN - 1), b = (hers - TURN / 4) & (TURN - 1);
  return Math.abs(angleDiff(ours, a)) < Math.abs(angleDiff(ours, b)) ? a : b;
}

/** @param {number} offDeg */
function polar(offDeg) {
  for (let i = 1; i < POLAR.length; i++) {
    const [a1, v1] = POLAR[i], [a0, v0] = POLAR[i - 1];
    if (offDeg <= a1) return v0 + ((v1 - v0) * (offDeg - a0)) / (a1 - a0);
  }
  return POLAR[POLAR.length - 1][1];
}
/** Speed share made good along a bearing `offDeg` off the wind, beating if need be. @param {number} offDeg */
function madeGood(offDeg) {
  if (offDeg >= BEAT) return polar(offDeg);
  return polar(BEAT) * icos(deg(BEAT - offDeg));
}

/**
 * @param {number} shipId
 * @param {number} seed
 * @param {{ level?: 'easy'|'hard', rockLook?: number, holdError?: number }} [opts]
 *   rockLook: metres ahead it looks for rocks (default: as far as for land when hard, EASY_ROCK_LOOK when easy).
 *   holdError: ticks either way it may be off in how long it holds a fire button (default HOLD_ERROR).
 */
export function createAI(shipId, seed, opts = {}) {
  const rng = createRng(seed);
  const hard = opts.level !== 'easy';
  const rockLook = opts.rockLook ?? (hard ? Infinity : EASY_ROCK_LOOK);
  const period = hard ? 5 : 10;
  /** Easy reacts a second late: its inputs wait in this queue. */
  const delay = hard ? 0 : 30;
  const holdError = opts.holdError ?? HOLD_ERROR[hard ? 'hard' : 'easy'];
  /** @type {{at: number, input: import('./sim.js').Input}[]} */
  const queue = [];
  /** Ticks until each battery's queued shot is let go: no new plan for it till then. */
  const busyUntil = [-1, -1];
  /**
   * A side whose guns it's raising, as a person does: watching where the
   * shot would land and letting go when it's on her. pressAt: the tick the
   * press reaches the sim. bias: its hold error, ticks early (−) or late
   * (+). ox, oy: where easy thinks she is, off where she is.
   * @type {({ pressAt: number, bias: number, ox: number, oy: number } | null)[]}
   */
  const raising = [null, null];
  /** Queue an input, keeping the queue in tick order. @param {number} at @param {import('./sim.js').Input} input */
  const later = (at, input) => {
    let i = queue.length;
    while (i > 0 && queue[i - 1].at > at) i--;
    queue.splice(i, 0, { at, input });
  };
  let rudder = 0;
  /** In the middle of the chase turn (see steer). */
  let chasing = false;
  /** This chase started CHASE_FAR or more apart (decided once, as it starts). */
  let chaseFar = false;
  /** The side of her line this chase crosses to: +1 clockwise of her heading, −1 anticlockwise (hard decides once, as it starts). */
  let chaseSide = 1;
  /** Which tack it's on: +1 = heading clockwise of the wind, −1 anticlockwise. */
  let tack = 1;
  let tackSince = 0;
  let wearing = 0; // ticks left of a wear (turning downwind round to the other tack)
  let wearDir = 1;
  /** Getting out of irons: the side of the wind it's turning off to, as `tack`, or 0. */
  let escaping = 0;

  /** @param {import('./sim.js').Game} game */
  function think(game) {
    /** @type {import('./sim.js').Input[]} */
    const out = [];
    const me = game.ships[shipId];
    if (!me || me.struck || game.winner >= 0) return out;
    const foe = game.ships.find((s) => s.side !== me.side && !s.struck);
    if (!foe) { // the fight is won: straighten up and sail on until the end screen
      if (rudder !== 0) { rudder = 0; out.push({ type: 'rudder', value: 0 }); }
      return out;
    }

    for (const b of [PORT, STARBOARD]) if (raising[b]) watch(game, me, foe, b);

    if (game.tick % period === 0) {
      const r = steer(game, me, foe);
      if (r !== rudder) { rudder = r; later(game.tick + delay, { type: 'rudder', value: r }); }
      for (const b of [PORT, STARBOARD]) {
        const bat = me.batteries[b];
        if (bat.reloadLeft > 0 || bat.firing > 0 || game.tick <= busyUntil[b] || raising[b]) continue;
        const plan = chooseCharge(game, me, foe, b);
        if (!plan) continue;
        const at = game.tick + delay;
        // Without charged shots a press fires at once, as it does for a person.
        if (!charging(game)) { later(at, { type: 'fire', battery: b }); busyUntil[b] = at; continue; }
        later(at, { type: 'aim', battery: b });
        if (plan.hold <= levelTicks(game.params)) {
          // A tap: pressed and let go, a few ticks apart.
          later(at + plan.hold, { type: 'fire', battery: b });
          busyUntil[b] = at + plan.hold;
        } else {
          // Raising the guns: let go when it sees the shot will land (watch).
          const bias = holdError ? Math.floor(rng.next() * (2 * holdError + 1)) - holdError : 0;
          raising[b] = { pressAt: at, bias, ox: plan.ox, oy: plan.oy };
          busyUntil[b] = Infinity;
        }
      }
    }
    while (queue.length && queue[0].at <= game.tick) out.push(/** @type {any} */ (queue.shift()).input);
    return out;
  }

  /**
   * @param {import('./sim.js').Game} game
   * @param {import('./sim.js').Ship} me
   * @param {import('./sim.js').Ship} foe
   */
  function steer(game, me, foe) {
    const wf = game.wind.dir; // wind blows FROM here
    const top = Math.max(1, game.wind.speed * 0.5144); // rough top speed, m per game s
    const fc = icos(foe.heading), fs = isin(foe.heading);
    // The sea wraps round: work with the enemy where she is the shortest way from us.
    const fx0 = me.x + wrapDelta(foe.x - me.x, game.seaW), fy0 = me.y + wrapDelta(foe.y - me.y, game.seaH);
    const R = 120;
    /** @type {{x: number, y: number, kind: 'beam'|'rake'}[]} */
    const spots = [
      { x: -fs * R, y: fc * R, kind: 'beam' }, // off her starboard side
      { x: fs * R, y: -fc * R, kind: 'beam' }, // off her port side
    ];
    if (hard) spots.push({ x: fc * R * 1.2, y: fs * R * 1.2, kind: 'rake' }, { x: -fc * R * 1.2, y: -fs * R * 1.2, kind: 'rake' });
    let best = null, bestEta = Infinity;
    for (const s of spots) {
      let gx = fx0 + s.x, gy = fy0 + s.y;
      let eta = 0;
      for (let k = 0; k < 2; k++) { // lead the enemy by our time to get there
        const lead = Math.min(eta, 25);
        const px = fx0 + foe.vx * lead + s.x, py = fy0 + foe.vy * lead + s.y;
        gx = px; gy = py;
        const dx = gx - me.x, dy = gy - me.y;
        const off = Math.abs(angleDiff(wf, angleOf(dx, dy))) * 360 / TURN;
        eta = Math.sqrt(dx * dx + dy * dy) / (top * Math.max(0.05, madeGood(off)));
      }
      // On land: not a real option.
      if (terrainAt(game, gx, gy) === LAND) eta += 1000;
      if (eta < bestEta) { bestEta = eta; best = { x: gx, y: gy, kind: s.kind }; }
    }
    if (!best) return 0;
    const dx = best.x - me.x, dy = best.y - me.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    let want = angleOf(dx, dy);
    if (dist < 50) {
      // Arrived: lie alongside (beam) or across her line (rake).
      if (best.kind === 'beam') want = foe.heading;
      else want = across(foe.heading, me.heading);
    }

    const rx = fx0 - me.x, ry = fy0 - me.y; // her, from us
    // Upwind of her, with her guns bearing: stand off broadside, not bow first (STAND_OFF).
    if (hard) {
      const d2 = rx * rx + ry * ry, los = angleOf(rx, ry);
      const downwind = Math.abs(angleDiff((wf + TURN / 2) & (TURN - 1), los)) < STAND_OFF_DOWNWIND;
      const offHerBow = Math.abs(angleDiff(foe.heading, angleOf(-rx, -ry)));
      if (d2 > STAND_OFF.min * STAND_OFF.min && d2 < STAND_OFF.max * STAND_OFF.max
        && downwind && Math.abs(offHerBow - TURN / 4) < HER_GUNS_BEAR) want = across(los, me.heading);
    }

    // Chased: she's astern of us and we're off her bow, where her guns can't
    // bear and ours can, if we turn. Cross her bow: lie across her line.
    // Once turning, it stops asking whether she's astern: the turn itself
    // takes her off our stern, and asking again ended the turn halfway, so
    // the helm went hard over one way and back every few ticks. It carries
    // on while she's in reach and we're off her bow.
    const reach = game.params.gunRange + CHASE_MARGIN;
    const wasChasing = chasing;
    chasing = rx * rx + ry * ry < reach * reach
      && Math.abs(angleDiff(foe.heading, angleOf(-rx, -ry))) < OFF_HER_BOW
      && (chasing || Math.abs(angleDiff((me.heading + TURN / 2) & (TURN - 1), angleOf(rx, ry))) < CHASED_ASTERN);
    if (chasing && !wasChasing) chaseFar = rx * rx + ry * ry >= CHASE_FAR * CHASE_FAR;
    if (chasing && (!wasChasing || !hard)) {
      // Cross on the side nearer our heading unless that side is too close
      // to the wind to sail: then the other. Turning into the wind, it beat,
      // lost way and lay in irons while she sailed past. Hard keeps the side
      // for the whole chase: picked afresh as she turned to follow, it
      // changed, and it swung back the other way without firing (#137).
      // Easy, a second late, hits a follower less often if it does the same.
      let sq = across(foe.heading, me.heading);
      if (Math.abs(angleDiff(wf, sq)) < BEAT_U) {
        const other = (sq + TURN / 2) & (TURN - 1);
        if (Math.abs(angleDiff(wf, other)) >= BEAT_U) sq = other;
      }
      chaseSide = angleDiff(foe.heading, sq) > 0 ? 1 : -1;
    }
    if (chasing) {
      const sq = (foe.heading + chaseSide * TURN / 4) & (TURN - 1); // square across her line
      want = sq;
      if (chaseFar) {
        const los = angleOf(rx, ry);
        const abeam = across(los, sq); // her square on our beam
        if (hard) {
          want = (los + (angleDiff(los, sq) >= 0 ? CHASE_BEARING : -CHASE_BEARING)) & (TURN - 1);
          if (Math.abs(angleDiff(wf, want)) < BEAT_U) want = abeam;
        } else {
          want = (sq + Math.round(angleDiff(sq, abeam) / 2)) & (TURN - 1);
        }
      }
    }

    const vf = forwardSpeed(me);
    const myOff = angleDiff(wf, me.heading);
    // Beating: the goal is inside the no-go zone, so sail close-hauled on a tack.
    const wantOff = angleDiff(wf, want);
    if (wearing > 0) {
      wearing -= period;
      if (Math.abs(angleDiff(wf, me.heading)) < BEAT_U && Math.sign(myOff) === tack) wearing = 0;
      else return wearDir * 100;
    }
    if (Math.abs(wantOff) < BEAT_U) {
      const here = Math.sign(myOff) || 1;
      if (here !== tack && game.tick - tackSince > 60) tack = here;
      const onTack = (wf + tack * BEAT_U) & (TURN - 1);
      const other = (wf - tack * BEAT_U) & (TURN - 1);
      const gain = Math.abs(angleDiff(onTack, want)) - Math.abs(angleDiff(other, want));
      if (gain > deg(30) && game.tick - tackSince > 90) {
        if (vf > TACK_SPEED) { tack = -tack; tackSince = game.tick; }
        else if (game.tick - tackSince > 300) {
          // Too slow to tack: wear round instead (turn away through downwind).
          tack = -tack; tackSince = game.tick; wearing = 400; wearDir = -tack; escaping = 0;
          return wearDir * 100;
        }
      }
      want = (wf + tack * BEAT_U) & (TURN - 1);
    }

    // In irons (stopped, bow near the wind): bear away to a beam reach on the
    // side it's on, and keep to it until it has way on. Letting go as soon
    // as it moved, it turned back through the wind for an enemy on the other
    // side, stopped again, and could stay there for ever.
    if (!escaping && Math.abs(vf) < 0.3 && Math.abs(myOff) < deg(50)) escaping = Math.sign(myOff) || tack;
    if (vf > TACK_SPEED) escaping = 0;
    if (escaping) want = (wf + escaping * TURN / 4) & (TURN - 1);

    want = clearHeading(game, me, want);
    const diff = angleDiff(me.heading, want);
    let r = Math.max(-100, Math.min(100, Math.round((diff / deg(25)) * 100)));
    if (!hard) r = Math.round(r / 20) * 20; // easy is a little heavy-handed on the helm
    return r;
  }

  /**
   * The nearest heading to `want` that doesn't run onto land or a rock in
   * the next few lengths (hard also avoids shallows when it can; easy only
   * sees rocks close ahead).
   * @param {import('./sim.js').Game} game @param {import('./sim.js').Ship} me @param {number} want
   */
  function clearHeading(game, me, want) {
    const speed = Math.max(2, Math.sqrt(me.vx * me.vx + me.vy * me.vy));
    const look = Math.min(220, 40 + speed * 18);
    const blocked = (/** @type {number} */ h, /** @type {boolean} */ strict) => {
      const c = icos(h), s = isin(h);
      for (let d = 30; d <= look; d += 20) {
        for (const side of [-8, 0, 8]) {
          const x = me.x + c * d - s * side, y = me.y + s * d + c * side;
          const t = terrainAt(game, x, y);
          if (t === LAND || (strict && t === SHALLOW)) return true;
          // Rocks: samples are 20 m apart, so look 12 m round each (half a step, and half a beam).
          if (side === 0 && d <= rockLook && rockNear(game, x, y, 12)) return true;
        }
      }
      return false;
    };
    for (const strict of hard ? [true, false] : [false]) {
      if (!blocked(want, strict)) return want;
      for (let k = 1; k <= 9; k++) {
        for (const sgn of [1, -1]) {
          const h = (want + sgn * k * deg(20)) & (TURN - 1);
          if (!blocked(h, strict)) return h;
        }
      }
    }
    return want;
  }

  /**
   * Whether this side has a shot worth pressing for, and how long it
   * expects to hold: null for none yet. It tries a tap first (TAP_HOLD,
   * level), then raises the guns every CHARGE_STEP ticks past the level
   * window, and takes the shortest that's good enough, so it fires as soon
   * as it can. Without charged shots the hold is 0. A raised shot's hold is
   * only the plan: watch decides when to let go.
   * @param {import('./sim.js').Game} game @param {import('./sim.js').Ship} me
   * @param {import('./sim.js').Ship} foe @param {number} b
   */
  function chooseCharge(game, me, foe, b) {
    const need = hard ? 2 : 1;
    const full = chargeTicks(game.params), level = levelTicks(game.params);
    // Easy misjudges where she is, the same way for every charge it weighs.
    const slop = hard ? 0 : 25;
    const ox = slop ? (rng.next() - 0.5) * 2 * slop : 0, oy = slop ? (rng.next() - 0.5) * 2 * slop : 0;
    const good = (/** @type {number} */ hold) => predictHits(game, me, foe, b, hold, hold, ox, oy) >= need;
    if (!charging(game)) return good(0) ? { hold: 0, ox, oy } : null;
    const tap = Math.min(level, TAP_HOLD.min + Math.floor(rng.next() * (TAP_HOLD.max - TAP_HOLD.min + 1)));
    if (good(tap)) return { hold: tap, ox, oy };
    // Closing so fast she'll be in tap range before a charge could be let
    // go: wait for her, as a person would, rather than raise the guns and
    // have her sail in under the arc.
    const p = game.params, dt = p.timeScale / p.tickRate, n = fullHold(p);
    const rx = wrapDelta(foe.x - me.x, game.seaW) + (foe.vx - me.vx) * dt * n;
    const ry = wrapDelta(foe.y - me.y, game.seaH) + (foe.vy - me.vy) * dt * n;
    if (rx * rx + ry * ry < p.tapRange * p.tapRange) return null;
    for (let c = CHARGE_STEP; ; c = Math.min(full, c + CHARGE_STEP)) {
      if (good(level + c)) return { hold: level + c, ox, oy };
      if (c === full) break;
    }
    return null;
  }

  /**
   * While it raises a side's guns, each tick: let go once the shot would
   * land, as a person lets go when the marker is on her, looking ahead by
   * its reaction delay (a release reaches the sim that much later). Its
   * hold error shifts the moment: early, it lets go while the shot would
   * still fall `bias` ticks short; late, `bias` ticks after it's right.
   * At full with no shot, it holds on unless she's inside the arc.
   * @param {import('./sim.js').Game} game @param {import('./sim.js').Ship} me
   * @param {import('./sim.js').Ship} foe @param {number} b
   */
  function watch(game, me, foe, b) {
    const r = /** @type {{ pressAt: number, bias: number, ox: number, oy: number }} */ (raising[b]);
    const now = game.tick;
    if (now < r.pressAt) return; // the press hasn't reached the sim yet
    // Something let the guns down meanwhile (a new round, the fight over): start afresh.
    if (now > r.pressAt && !me.batteries[b].aiming) { raising[b] = null; busyUntil[b] = -1; return; }
    const ahead = delay + Math.max(0, -r.bias);
    const held = now + ahead - r.pressAt;
    if (held < TAP_HOLD.min) return; // no quicker than a person's tap
    const need = hard ? 2 : 1;
    const right = predictHits(game, me, foe, b, ahead, held, r.ox, r.oy) >= need;
    if (!right) {
      // At full it holds on, as a person would, for her to come into the
      // marker, unless she's come in under the arc, closer than a full
      // charge comes down: then holding is no use, and it lets go to reload.
      const p = game.params;
      if (held < fullHold(p)) return;
      const dx = wrapDelta(foe.x - me.x, game.seaW), dy = wrapDelta(foe.y - me.y, game.seaH);
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > p.gunRange - p.landWindow - foe.type.length) return;
    }
    const release = now + delay + (right ? Math.max(0, r.bias) : 0);
    later(release, { type: 'fire', battery: b });
    busyUntil[b] = release;
    raising[b] = null;
  }

  /**
   * How many balls of a ripple from this side would hit if it were let go
   * `ahead` ticks from now, with the button held `held` ticks by then (the
   * range comes from that): both ships hold their course meanwhile,
   * then the guns aim as the sim aims them, at the range that charge gives,
   * and a ball can hit only while it's low enough.
   * @param {import('./sim.js').Game} game @param {import('./sim.js').Ship} me
   * @param {import('./sim.js').Ship} foe @param {number} b @param {number} ahead @param {number} held
   * @param {number} ox @param {number} oy where easy thinks she is, off where she is
   */
  function predictHits(game, me, foe, b, ahead, held, ox, oy) {
    const p = game.params;
    const dt = p.timeScale / p.tickRate;
    const perTick = p.muzzleSpeed / p.tickRate;
    const range = rangeFor(p, held);
    const life = flightTicks(p, range);
    const peak = peakFor(p, range);
    const gap = Math.max(1, Math.round(p.ripple * p.tickRate));
    const r = foe.type.beam / 2;
    // Both ships where they'll be when it lets go; the enemy the shortest way round from us (the sea wraps).
    const mx = me.x + me.vx * dt * ahead, my = me.y + me.vy * dt * ahead;
    const fx0 = mx + wrapDelta(foe.x - me.x, game.seaW) + foe.vx * dt * ahead;
    const fy0 = my + wrapDelta(foe.y - me.y, game.seaH) + foe.vy * dt * ahead;
    const meThen = { ...me, x: mx, y: my };
    const foeThen = { ...foe, x: fx0, y: fy0 };
    const then = ahead ? { ...game, ships: game.ships.map((s) => (s === me ? meThen : s === foe ? foeThen : s)) } : game;
    let hits = 0;
    for (let g = 0; g < me.type.gunsPerSide; g++) {
      const aim = aimGun(then, meThen, b, g);
      const k0 = g * gap;
      const bx0 = aim.x + me.vx * dt * k0, by0 = aim.y + me.vy * dt * k0;
      const vx = aim.dx * perTick + me.vx * dt, vy = aim.dy * perTick + me.vy * dt;
      for (let k = 1; k <= life; k++) {
        const t = k0 + k;
        const bx = bx0 + vx * k, by = by0 + vy * k;
        if (peak > 1 && ballHeight(peak, k / life) > 1) continue; // overhead: sails over ships and land
        const fx = fx0 + foe.vx * dt * t + ox, fy = fy0 + foe.vy * dt * t + oy;
        if (hullDistance2({ ...foe, x: fx, y: fy }, bx, by) <= r * r) { hits++; break; }
        if (terrainAt(game, bx, by) === LAND) break;
      }
    }
    return hits;
  }

  return { ship: shipId, think };
}
