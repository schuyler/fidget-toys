import test from 'node:test';
import assert from 'node:assert/strict';
import { createReactor } from '../src/sim.js';
import { createShift, updateShift, applyPlan, refuseOrder, canRefuse, ORDER_DEFAULTS } from '../src/orders.js';
import { planShift, SCRIPT_DEFAULTS, TRIGGERS } from '../src/script.js';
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

test('every night has a pit at low power, at a time the seed picks, over before handover', () => {
  const starts = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const { plan: pl } = plan(seed);
    const pit = pl.orders.find((o) => o.kind === 'low');
    assert.ok(pit, `seed ${seed}: a pit`);
    assert.equal(pl.orders.filter((o) => o.kind === 'low').length, 1, 'one pit, no other low holds');
    assert.ok(pit.target >= SP.pitMWe[0] && pit.target <= SP.pitMWe[1]);
    assert.ok(pit.start >= SP.pitFrom * MIN, `seed ${seed}: pit at ${pit.start / MIN} min`);
    assert.ok(pl.pitEnd <= SP.shiftHours * HOUR - SP.lastTrigger * MIN, `seed ${seed}: pit ends ${pl.pitEnd / MIN} min`);
    assert.ok(pl.orders[pl.orders.length - 1].end >= SP.shiftHours * HOUR, 'orders reach handover');
    for (let i = 1; i < pl.orders.length; i++) assert.equal(pl.orders[i].start, pl.orders[i - 1].end, 'orders follow on');
    starts.add(Math.round(pit.start / (30 * MIN)));
  }
  assert.ok(starts.size >= 4, 'pits come at different times');
});

test('what ends the pit is drawn from the pool, each with its own upsets and teletype lines', () => {
  /** @type {Record<string, number>} */
  const seen = {};
  for (let seed = 1; seed <= 300; seed++) {
    const { plan: pl } = plan(seed);
    seen[pl.trigger] = (seen[pl.trigger] ?? 0) + 1;
    const kinds = pl.upsets.map((u) => u.kind).join();
    const what = pl.notes.map((n) => n.what).join();
    const pitAt = pl.orders.findIndex((o) => o.kind === 'low');
    const pit = pl.orders[pitAt];
    let after = pl.orders[pitAt + 1];
    if (pl.trigger === 'postpone') {
      // The pit order ends when the test was due; the postponement is news then,
      // with a fresh order to hold the same target.
      const due = pl.notes.find((n) => n.what === 'scheduled');
      assert.equal(pit.end, due?.test, 'the pit order ends at the announced test time');
      assert.equal(pl.notes.find((n) => n.what === 'postponed')?.at, pit.end);
      assert.equal(after.kind, 'hold');
      assert.equal(after.target, pit.target);
      assert.equal(after.end, pl.pitEnd);
      after = pl.orders[pitAt + 2];
    }
    if (pl.trigger === 'test' || pl.trigger === 'postpone') {
      assert.equal(after.kind, 'test');
      assert.equal(kinds, 'coast');
      const u = pl.upsets[0];
      assert.ok(u.at > after.start && u.at < after.end && u.order === after.index, 'the coastdown falls in the test');
      assert.equal(what, pl.trigger === 'test' ? 'scheduled' : 'scheduled,postponed');
    } else {
      assert.notEqual(after.kind, 'test');
      assert.equal(after.kind, pl.trigger === 'urgent' ? 'urgent' : 'follow');
      assert.equal(kinds, pl.trigger === 'bus' ? 'bus' : '');
      assert.ok(what === '' || what === 'scheduled,cancelled', 'a test announced and called off, or nothing');
    }
    if (pl.trigger === 'bus') assert.ok(pl.upsets[0].at > pl.pitStart && pl.upsets[0].at < pl.pitEnd, 'the bus goes in the pit');
  }
  for (const t of TRIGGERS) assert.ok(seen[t] > 30, `${t}: ${seen[t]}`);
});

test('a game with the plan starts at half power and ends at handover', () => {
  const g = createGame(7, { script: 1 });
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
  const pitTarget = sh.prevTarget, rating = sh.rating;
  assert.equal(sh.scripted.length, 1);
  const ev = refuseOrder(sh);
  assert.equal(ev[0].type, 'refused');
  assert.equal(sh.order.kind, 'hold');
  assert.equal(sh.order.target, pitTarget);
  assert.equal(sh.scripted.length, 0, 'no coastdown');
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
