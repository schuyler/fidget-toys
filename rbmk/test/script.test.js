import test from 'node:test';
import assert from 'node:assert/strict';
import { createReactor } from '../src/sim.js';
import { createShift, updateShift, applyPlan, refuseOrder, canRefuse, ORDER_DEFAULTS } from '../src/orders.js';
import { planShift, SCRIPT_DEFAULTS, TRIGGERS, TIMINGS } from '../src/script.js';
import { createGame, tick } from '../src/shift.js';

const MIN = 60, HOUR = 3600;
const SP = { ...SCRIPT_DEFAULTS, script: 1 };

/** A plan for `seed`, as createGame makes it. */
function plan(seed, sp = SP) {
  const sh = createShift(seed, { startMWe: 500 });
  return { sh, plan: planShift(seed, sh.params, sp, sh.orderRng) };
}

/** Set the output directly (the rating only reads n). */
function setOutput(s, mwe) { s.n = mwe / (s.params.nominalMW * s.params.efficiency); }

test('the same seed gives the same night; different seeds differ', () => {
  assert.deepEqual(plan(4).plan, plan(4).plan);
  assert.notDeepEqual(plan(4).plan, plan(5).plan);
});

test('every night has a pit at low power, at a time the seed picks; orders follow on to handover', () => {
  const starts = new Set();
  for (let seed = 1; seed <= 300; seed++) {
    const { plan: pl } = plan(seed);
    const pit = pl.orders.find((o) => o.kind === 'low');
    assert.ok(pit, `seed ${seed}: a pit`);
    assert.equal(pl.orders.filter((o) => o.kind === 'low').length, 1, 'one pit, no other low holds');
    assert.ok(pit.target >= SP.pitMWe[0] && pit.target <= SP.pitMWe[1]);
    assert.ok(pit.start >= SP.pitFrom * MIN && pit.start < SP.shiftHours * HOUR, `seed ${seed}: pit at ${pit.start / MIN} min`);
    assert.ok(pl.orders[pl.orders.length - 1].end >= SP.shiftHours * HOUR, 'orders reach handover');
    assert.ok(pl.orders.length < 2 || pl.orders[pl.orders.length - 2].end < SP.shiftHours * HOUR, 'no order wholly after handover');
    for (let i = 1; i < pl.orders.length; i++) {
      const [a, b] = [pl.orders[i - 1], pl.orders[i]];
      assert.equal(b.start, a.end, `seed ${seed}: orders follow on`);
      assert.ok(b.deadline >= b.start && b.end > b.deadline, `seed ${seed}: order ${i} ramp then hold`);
    }
    for (const u of pl.upsets) {
      assert.ok(u.at > 0 && u.at < SP.shiftHours * HOUR, 'upsets fall in the night');
      if (u.order >= 0) {
        const o = pl.orders.find((x) => x.index === u.order);
        assert.ok(o && o.kind === 'test' && u.at > o.start && u.at < o.end, `seed ${seed}: a coastdown falls in its test`);
      }
    }
    starts.add(Math.floor(pit.start / HOUR));
  }
  assert.ok(starts.size >= 5, `pits come in ${starts.size} different hours`);
});

test('what happens to the pit, and when, are drawn: each trigger and timing turns up', () => {
  /** @type {Record<string, number>} */
  const seen = {};
  for (let seed = 1; seed <= 600; seed++) {
    const { plan: pl } = plan(seed);
    seen[`${pl.trigger} ${pl.timing}`] = (seen[`${pl.trigger} ${pl.timing}`] ?? 0) + 1;
    const pit = pl.orders.find((o) => o.kind === 'low');
    const what = pl.notes.map((n) => n.what);
    const trig = pl.events.filter((e) => e.role === 'trigger');
    // One trigger, unless a late pit pushed it past handover.
    assert.ok(trig.length <= 1, `seed ${seed}: one trigger event`);
    if (!trig.length) { seen.late = (seen.late ?? 0) + 1; continue; }
    if (pl.trigger === 'test' || pl.trigger === 'postpone') {
      assert.equal(trig[0].kind, 'coast');
      assert.ok(what.includes('scheduled'));
      if (pl.trigger === 'postpone' || pl.timing === 'after') assert.ok(what.includes('postponed'), `seed ${seed}: postponed`);
      // Whatever the plan, the pit order never gives a later test time away.
      const due = /** @type {any} */ (pl.notes.find((n) => n.what === 'scheduled' && n.at === pit.start)).test;
      assert.ok(pit.end <= due, `seed ${seed}: the pit order ends by the announced test time`);
    }
    if (pl.trigger === 'bus') assert.equal(trig[0].kind, 'bus');
    if (pl.trigger === 'urgent') assert.equal(trig[0].kind, 'urgent');
    if (pl.trigger === 'bus' && pl.timing === 'mid') assert.ok(trig[0].at > pit.deadline && trig[0].at < pit.end, 'a bus mid-pit falls in the pit');
    if (pl.timing === 'after' && pl.trigger !== 'none') assert.ok(trig[0].at > pit.end, `seed ${seed}: after the pit`);
  }
  assert.ok((seen.late ?? 0) < 45, `${seen.late} of 600 triggers past handover`);
  for (const t of TRIGGERS) for (const when of t === 'none' ? ['end'] : TIMINGS) {
    assert.ok((seen[`${t} ${when}`] ?? 0) >= 8, `${t} ${when}: ${seen[`${t} ${when}`]}`);
  }
});

test('red herrings: harmless versions of the events, in load following, clear of the pit and its trigger', () => {
  /** @type {Record<string, number>} */
  const kinds = {};
  let nights = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const { plan: pl } = plan(seed);
    const herrings = pl.events.filter((e) => e.role === 'herring');
    if (herrings.length) nights++;
    assert.ok(herrings.length <= SP.herrings[1]);
    const trig = pl.events.find((e) => e.role === 'trigger');
    for (const h of herrings) {
      kinds[h.kind] = (kinds[h.kind] ?? 0) + 1;
      const gap = SP.herringGap * MIN;
      assert.ok(h.at <= pl.pitStart - gap || h.at >= Math.max(pl.pitEnd, trig?.at ?? 0) + gap / 2, `seed ${seed}: herring ${h.kind} at ${h.at / MIN} clear of the pit (${pl.pitStart / MIN}–${pl.pitEnd / MIN})`);
      const o = pl.orders.find((x) => x.start <= h.at && h.at < x.end);
      assert.ok(o && o.target >= 500, `seed ${seed}: a herring comes at high power`);
    }
  }
  for (const k of ['bus', 'coast', 'urgent', 'turbine']) assert.ok((kinds[k] ?? 0) > 20, `${k} herrings: ${kinds[k]}`);
  assert.ok(nights > 200, `${nights} of 300 nights have a red herring`);
});

test('red herrings never stack: an hour apart, and none inside an urgent rise or a test', () => {
  const gap = SP.herringGap * MIN;
  let multi = 0;
  for (let seed = 1; seed <= 1000; seed++) {
    const { plan: pl } = plan(seed);
    const at = pl.events.filter((e) => e.role === 'herring').map((e) => e.at).sort((a, b) => a - b);
    if (at.length > 1) multi++;
    for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= gap, `seed ${seed}: herrings at ${at[i - 1] / MIN} and ${at[i] / MIN} min`);
    for (const u of pl.upsets) {
      if (u.order !== -1) continue; // a bus or turbine trip, not a test's coastdown
      const o = pl.orders.find((x) => (x.kind === 'urgent' || x.kind === 'test') && x.start - gap < u.at && u.at < x.end + gap);
      assert.ok(!o, `seed ${seed}: ${u.kind} at ${u.at / MIN} min, by the ${o?.kind} order at ${o && o.start / MIN}–${o && o.end / MIN}`);
    }
  }
  assert.ok(multi > 300, `${multi} of 1000 nights still have more than one herring`);
});

test('a night that starts in the pit: the evening shift\'s cut, never below the rule', () => {
  let n = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const g = createGame(seed, { script: 1 });
    if (!g.startPit) continue;
    n++;
    const s = g.reactor, o = g.shift.order, rods = s.rods * 60;
    assert.equal(o.kind, 'low', 'the pit is the first order');
    assert.equal(o.target, g.startPit.mwe);
    assert.equal(o.deadline, 0, 'already reached');
    assert.ok(Math.abs(s.n * s.params.nominalMW * s.params.efficiency - o.target) < 1e-6, 'output on the order');
    assert.equal(rods, Math.round(rods * 4) / 4, 'rods on a quarter');
    assert.ok(rods >= SP.startMinRods, `seed ${seed}: ${rods} rods`);
    assert.ok(Math.abs(s.r) < 1e-9 && s.flowTarget > 0.9 && s.flowTarget < 1.1, `seed ${seed}: critical, the pumps moved a little to make it so (${s.flowTarget})`);
    assert.ok(s.flow === s.flowTarget && s.pumpFlow === s.flowTarget && s.P === 70, 'steady: the pumps there already, pressure at the regulator');
    assert.ok(g.startPit.since >= 24 * HOUR - SP.startPitAgo[1] * MIN && g.startPit.since <= 24 * HOUR, 'cut the evening before');
    assert.ok(s.X > 1.2, `seed ${seed}: xenon already climbing (${s.X.toFixed(2)})`);
  }
  assert.ok(n > 70 && n < 130, `${n} of 300 nights start in the pit`);
});

test('a game with the plan starts at half power and ends at handover', () => {
  let seed = 7;
  while (createGame(seed, { script: 1 }).startPit) seed++;
  const g = createGame(seed, { script: 1 });
  // Rods on a quarter (as the controls set them), the power moved to stay critical.
  const rods = g.reactor.rods * 60;
  assert.equal(rods, Math.round(rods * 4) / 4, `rods ${rods}`);
  assert.equal(g.reactor.rodsTarget, g.reactor.rods);
  assert.ok(Math.abs(g.reactor.r) < 1e-9, `r ${g.reactor.r}`);
  assert.ok(Math.abs(g.reactor.n - SP.startPower) < 0.05, `power ${g.reactor.n}`);
  assert.ok(g.dayHours >= SP.dayHours[0] && g.dayHours <= SP.dayHours[1]);
  assert.equal(g.shift.params.startMWe, 500);
  assert.equal(g.shift.endAt, 8 * HOUR);
  // Drive the shift (not the reactor) to the end, on target.
  const sh = createShift(7, { startMWe: 500 }), s = createReactor();
  applyPlan(sh, planShift(7, sh.params, SP, sh.orderRng), SP);
  const ev = [];
  while (sh.status === 'on' && s.clock < 10 * HOUR) {
    setOutput(s, sh.order.target);
    s.clock += 60;
    ev.push(...updateShift(sh, s));
  }
  assert.equal(sh.status, 'done');
  assert.equal(sh.clock, 8 * HOUR, 'counted to handover, not past it');
  assert.equal(ev.filter((e) => e.type === 'handover').length, 1);
});

test('without the plan nothing changes', () => {
  const a = createGame(3), b = createGame(3, { script: 0, refuse: 1 });
  for (let i = 0; i < 2000; i++) { tick(a); tick(b); }
  assert.deepEqual(a.shift.order, b.shift.order);
  assert.equal(a.reactor.n, b.reactor.n);
  assert.equal(a.shift.endAt, 0);
});

test('refusing a test costs rating, holds at the last target and calls off the coastdown', () => {
  let seed = 1;
  while (plan(seed).plan.trigger !== 'test') seed++;
  const sp = { ...SP, refuse: 1 };
  const sh = createShift(seed, { startMWe: 500 }), s = createReactor();
  applyPlan(sh, planShift(seed, sh.params, sp, sh.orderRng), sp);
  assert.ok(!canRefuse(sh), 'an ordinary order cannot be refused');
  assert.deepEqual(refuseOrder(sh), []);
  while (sh.order.kind !== 'test') { setOutput(s, sh.order.target); s.clock += 60; updateShift(sh, s); }
  const pitTarget = sh.prevTarget, rating = sh.rating, index = sh.order.index;
  const others = sh.scripted.filter((u) => u.order !== index).length; // red herrings stay
  assert.equal(sh.scripted.filter((u) => u.order === index).length, 1);
  const ev = refuseOrder(sh);
  assert.equal(ev[0].type, 'refused');
  assert.equal(sh.order.kind, 'hold');
  assert.equal(sh.order.target, pitTarget);
  assert.equal(sh.scripted.filter((u) => u.order === index).length, 0, 'no coastdown');
  assert.equal(sh.scripted.length, others, 'the rest of the night is untouched');
  assert.ok(Math.abs(sh.rating - (rating - sp.refuseCost)) < 1e-9);
  assert.equal(sh.ledger.refused, -sp.refuseCost);
  assert.deepEqual(refuseOrder(sh), [], 'once');
});

test('refusing is off unless the plan allows it', () => {
  let seed = 1;
  while (plan(seed).plan.trigger !== 'urgent') seed++;
  const sh = createShift(seed, { startMWe: 500 }), s = createReactor();
  applyPlan(sh, planShift(seed, sh.params, SP, sh.orderRng), SP);
  while (sh.order.kind !== 'urgent') { setOutput(s, sh.order.target); s.clock += 60; updateShift(sh, s); }
  assert.ok(!canRefuse(sh));
  assert.deepEqual(refuseOrder(sh), []);
  assert.equal(sh.order.kind, 'urgent');
  assert.equal(ORDER_DEFAULTS.startMWe, 990, 'the open-ended game still starts at full power');
});

test('the night keeps its own rating; the open-ended shift keeps the dispatcher\'s; a parameter overrides either', () => {
  const night = createGame(3, { script: 1 }).shift.params, open = createGame(3).shift.params;
  assert.equal(night.startRating, SP.nightStartRating);
  assert.equal(night.holdRate, SP.nightHoldRate);
  assert.equal(night.holdFade, 0, 'no fade in an 8-hour night');
  assert.equal(night.missRate, SP.nightMissRate);
  assert.equal(open.startRating, ORDER_DEFAULTS.startRating);
  assert.equal(open.holdRate, ORDER_DEFAULTS.holdRate);
  assert.equal(open.missRate, ORDER_DEFAULTS.missRate);
  assert.equal(createGame(3, { script: 1, holdRate: 9 }).shift.params.holdRate, 9);
});
