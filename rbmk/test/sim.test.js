import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createReactor, step, advance, slowFactor, setControls, scram, readouts, snapshot, reactivity, rodShape,
  xenonStep, xenonEquilibrium, margin, startUpset, voidWorth, DEFAULTS,
} from '../src/sim.js';

const HOUR = 3600;
/** Step for `seconds` of physics time in frame-sized chunks; collect events. */
function run(s, seconds, dt = 0.02) {
  const events = [];
  for (let t = 0; t < seconds - 1e-9 && (s.status === 'running' || s.status === 'scramming'); t += dt) {
    events.push(...step(s, dt));
  }
  return events;
}
/** Physics without feedback or xenon: power follows the rods alone. */
const bare = { voidWorth: 0, dopplerWorth: 0, xenonScale: 0 };

test('a reactor at full power stays put', () => {
  const s = createReactor();
  assert.equal(margin(s), 30);
  assert.ok(Math.abs(reactivity(s)) < 1e-12);
  run(s, 60);
  assert.ok(Math.abs(s.n - 1) < 1e-6, `power ${s.n}`);
  assert.ok(Math.abs(s.X - 1) < 1e-6, `xenon ${s.X}`);
});

test('steady state at any power has r = 0 and more rods in at lower power', () => {
  let last = 0;
  for (const power of [1, 0.5, 0.2, 0.06]) {
    const s = createReactor({}, { power });
    assert.ok(Math.abs(reactivity(s)) < 1e-12, `power ${power}`);
    assert.ok(margin(s) > last, `margin ${margin(s)} at ${power}`);
    last = margin(s);
  }
});

test('with fewer than 15 rods in, steam is worth more', () => {
  const s = createReactor();
  assert.equal(voidWorth(s), DEFAULTS.voidWorth, 'healthy margin: the base worth');
  s.rods = 15 / 60;
  assert.equal(voidWorth(s), DEFAULTS.voidWorth);
  s.rods = 7.5 / 60;
  assert.ok(Math.abs(voidWorth(s) - DEFAULTS.voidWorth * (1 + DEFAULTS.voidLowGain / 2)) < 1e-12);
  s.rods = 0;
  assert.equal(voidWorth(s), DEFAULTS.voidWorth * (1 + DEFAULTS.voidLowGain));
});

test('a low-margin reactor starts exactly critical too', () => {
  // The rods' worth includes the void term below 15 rods; the solve must still find r = 0.
  for (const X of [1.4, 1.6, 1.8, 2]) {
    const s = createReactor({}, { power: 0.06, X });
    assert.ok(Math.abs(reactivity(s)) < 1e-9, `X ${X}: r ${reactivity(s)}`);
  }
});

test('xenon peaks hours after power is cut, then burns off when it comes back', () => {
  const p = DEFAULTS;
  let { I, X } = xenonEquilibrium(p, 1);
  let peak = 0, at = 0;
  for (let t = 60; t <= 30 * HOUR; t += 60) {
    ({ I, X } = xenonStep(p, I, X, 0, 60));
    if (X > peak) { peak = X; at = t; }
  }
  assert.ok(peak > 1.8, `peak ${peak}`);
  assert.ok(at > 6 * HOUR && at < 12 * HOUR, `peak at ${at / HOUR} h`);

  // From a pit, full power burns xenon off within the hour.
  ({ I, X } = xenonEquilibrium(p, 1));
  for (let t = 0; t < 8 * HOUR; t += 60) ({ I, X } = xenonStep(p, I, X, 0.06, 60));
  const pit = X;
  for (let t = 0; t < HOUR; t += 60) ({ I, X } = xenonStep(p, I, X, 1, 60));
  assert.ok(pit > 1.8 && X < pit - 0.3, `pit ${pit} → ${X}`);
});

test('a rod movement changes power at once (prompt jump), then precursors follow', () => {
  const s = createReactor(bare);
  s.rods -= 1 / 60; s.rodsTarget = s.rods; // one rod out: +$0.20
  step(s, 0.001);
  assert.ok(Math.abs(s.n - 1 / (1 - 0.2)) < 0.005, `prompt jump to ${s.n}`);
  const jumped = s.n;
  run(s, 5);
  assert.ok(s.n > jumped * 1.1, `then rises: ${s.n}`);
});

test('power doubles at the rate the period meter reports', () => {
  const s = createReactor(bare);
  s.rods -= 0.25 / 12; s.rodsTarget = s.rods; // +$0.25
  step(s, 1e-6);
  const rate = readouts(s).growthRate;
  assert.ok(Math.abs(rate - 0.08 * 0.25 / 0.75) < 1e-9);
  const start = s.n;
  run(s, 20);
  const expected = start * Math.exp(rate * 20);
  assert.ok(Math.abs(s.n / expected - 1) < 0.01, `${s.n} vs ${expected}`);
});

test('below roughly a third of full power the reactor is unstable; at full power it settles', () => {
  const growth = (power) => {
    const s = createReactor({ xenonScale: 0 }, { power });
    s.C *= 1.01; s.n *= 1.01;
    run(s, 30);
    return s.n / power;
  };
  const low = growth(0.06), mid = growth(0.2), high = growth(1);
  assert.ok(low > 1.1, `6%: ${low}`);
  assert.ok(mid > 1.01 && mid < low, `20%: ${mid}`);
  assert.ok(Math.abs(high - 1) < 0.003, `100%: ${high}`);
});

test('a rod entering from fully withdrawn adds reactivity first (the graphite tip)', () => {
  const p = DEFAULTS;
  assert.ok(rodShape(p, 0.07) > 0);
  assert.ok(rodShape(p, 0.4) < 0);
  assert.equal(rodShape(p, 1), -1);
  assert.ok(rodShape(p, 0.07, 2) > rodShape(p, 0.07, 1), 'xenon skews the flux and makes it worse');

  // Scram from full power: reactivity rises before it falls.
  const s = createReactor();
  scram(s);
  let peak = s.r;
  for (let i = 0; i < 50; i++) { step(s, 0.02); peak = Math.max(peak, s.r); }
  assert.ok(peak > 0.05, `peak r ${peak}`);
});

test('AZ-5 with a healthy margin shuts the reactor down', () => {
  const s = createReactor();
  scram(s);
  const events = run(s, 60);
  assert.equal(s.status, 'shutdown');
  assert.ok(events.some((e) => e.type === 'shutdown'));
});

test('AZ-5 in a xenon pit with few rods in goes prompt critical', () => {
  const s = createReactor({}, { power: 0.06, X: 2 });
  assert.ok(margin(s) < 12, `margin ${margin(s)}`);
  scram(s);
  const events = run(s, 30);
  assert.equal(s.status, 'meltdown');
  assert.equal(s.cause, 'prompt');
  assert.deepEqual(events.at(-1), { type: 'meltdown', cause: 'prompt' });
});

test('AZ-5 at low power with ~20 rods in survives', () => {
  const s = createReactor({}, { power: 0.06, X: 1.3 });
  assert.ok(margin(s) > 19, `margin ${margin(s)}`);
  scram(s);
  run(s, 60);
  assert.equal(s.status, 'shutdown');
});

test('prompt critical is declared at $0.985, a little short of $1, so near misses melt whatever the step size', () => {
  assert.equal(DEFAULTS.promptLimit, 0.985);
  for (const [dollars, melts] of [[0.98, false], [0.99, true]]) {
    for (const dt of [0.02, 0.005]) {
      const s = createReactor({ ...bare, tripDoubling: 0, slowMin: 1 });
      s.rods -= dollars / 12; s.rodsTarget = s.rods;
      step(s, dt);
      assert.equal(s.status === 'meltdown', melts, `$${dollars}, step ${dt}`);
      if (melts) assert.equal(s.cause, 'prompt');
    }
  }
});

test('pulling every rod at full power melts the reactor if the protection is off', () => {
  const s = createReactor({ tripDoubling: 0 });
  setControls(s, { rodsTarget: 0 });
  run(s, 30);
  assert.equal(s.status, 'meltdown');
});

test('a short period trips AZ-5 by itself; from a healthy margin that shuts the reactor down', () => {
  const s = createReactor();
  setControls(s, { rodsTarget: 0 });
  const events = run(s, 60);
  const trip = events.findIndex((e) => e.type === 'trip');
  assert.ok(trip >= 0, 'tripped');
  assert.ok(s.tripped);
  assert.ok(events.slice(trip).some((e) => e.type === 'shutdown'));
  assert.equal(s.status, 'shutdown');
});

test('the trip fires at the doubling time it is set to, not before', () => {
  // doubling = ln2 (1 − r) / (λ r): 0.4 dollars → 13 s, 0.5 → 8.7 s
  for (const [dollars, trips] of [[0.4, false], [0.5, true]]) {
    const s = createReactor(bare);
    s.rods -= dollars / 12; s.rodsTarget = s.rods;
    const events = run(s, 0.1);
    assert.equal(events.some((e) => e.type === 'trip'), trips, `${dollars} dollars`);
  }
});

test('the protection fires the same scram: from a pit at low power it is fatal', () => {
  const s = createReactor({}, { power: 0.06, X: 1.8 });
  assert.ok(margin(s) < 12, `margin ${margin(s)}`);
  setControls(s, { rodsTarget: margin(s) - 2 }); // two more rods out, at drive speed: a surge
  run(s, 30);
  assert.ok(s.tripped);
  assert.equal(s.status, 'meltdown');
  assert.equal(s.cause, 'prompt');
});

test('the bypass switch blocks the protection; AZ-5 still works, and it locks with the rest', () => {
  const s = createReactor({ ...bare });
  setControls(s, { tripArmed: false });
  s.rods -= 0.5 / 12; s.rodsTarget = s.rods; // $0.50: an 8.7 s doubling time, past the trip
  const events = run(s, 2);
  assert.ok(!events.some((e) => e.type === 'trip'), 'no trip while bypassed');
  assert.equal(s.status, 'running');
  setControls(s, { tripArmed: true });
  assert.ok(run(s, 0.1).some((e) => e.type === 'trip'), 'trips once re-armed');
  setControls(s, { tripArmed: false });
  assert.equal(s.tripArmed, true, 'the switch locks after AZ-5');
  assert.equal(readouts(s).tripArmed, true);
});

test('slow motion: full speed until the doubling time nears the trip, then down to a quarter', () => {
  const at = (dollars) => {
    const s = createReactor(bare);
    s.r = dollars;
    return slowFactor(s);
  };
  // doubling = ln2 (1 − r) / (λ r): $0.25 → 26 s, $0.30 → 20 s, $0.46 → 10 s
  assert.equal(at(0), 1);
  assert.equal(at(-2), 1);
  assert.equal(at(0.25), 1);
  const mid = at(0.38);
  assert.ok(mid > 0.25 && mid < 1, `between: ${mid}`);
  assert.ok(Math.abs(at(0.4642) - 0.25) < 0.01, `at the trip: ${at(0.4642)}`);
  assert.equal(at(0.9), 0.25);
  assert.equal(slowFactor(createReactor({ slowMin: 1 }, {})), 1, 'slowMin 1 turns it off');
});

test('advance slows physics time near the edge, and readouts show it', () => {
  const s = createReactor({ voidWorth: 0, dopplerWorth: 0, tripDoubling: 0 }); // the clock runs (bare stops it)
  s.rods -= 0.45 / 12; s.rodsTarget = s.rods;
  s.r = reactivity(s); // as the last step would have left it
  const clock = s.clock;
  advance(s, 1);
  assert.ok(s.slow < 0.35, `slow ${s.slow}`);
  assert.ok(Math.abs((s.clock - clock) / DEFAULTS.xenonScale - s.slow) < 1e-9, 'one real second is s.slow physics seconds');
  assert.equal(readouts(s).slow, s.slow);
  const calm = createReactor();
  advance(calm, 1);
  assert.equal(calm.slow, 1);
  assert.ok(Math.abs(calm.clock - DEFAULTS.xenonScale) < 1e-9);
});

test('a pump trip cuts flow: it falls, holds, and recovers', () => {
  const p = DEFAULTS;
  const s = createReactor();
  const ev = startUpset(s, { kind: 'pump', loss: 0.2, hold: 10 });
  assert.deepEqual(ev, [{ type: 'upset', kind: 'pump', loss: 0.2 }]);
  assert.ok(readouts(s).pumpLamp);
  run(s, p.upsetFall / 2);
  assert.ok(Math.abs(s.flow - 0.9) < 0.01, `halfway down: ${s.flow}`);
  run(s, p.upsetFall / 2 + 5);
  assert.ok(Math.abs(s.flow - 0.8) < 1e-9, `held: ${s.flow}`);
  const events = run(s, 5 + p.upsetRise + 0.1);
  assert.ok(events.some((e) => e.type === 'upsetEnd' && e.kind === 'pump'));
  assert.equal(s.flow, 1);
  assert.ok(!readouts(s).pumpLamp);
  assert.equal(s.upsets.length, 0);
});

test('overlapping upsets add up, down to natural circulation', () => {
  const s = createReactor({ tripDoubling: 0 });
  startUpset(s, { kind: 'pump', loss: 0.15, hold: 20 });
  startUpset(s, { kind: 'pump', loss: 0.1, hold: 20 });
  run(s, 2);
  assert.ok(Math.abs(s.flow - 0.75) < 1e-9, `${s.flow}`);
  startUpset(s, { kind: 'bus', loss: 0.7, hold: 20 });
  run(s, 2);
  assert.equal(s.flow, DEFAULTS.minFlow);
});

test('a pump trip is a nuisance at full power, and worst at low power with few rods in', () => {
  // Hands off: how far does the period meter swing in the first two seconds?
  const surge = (power, X) => {
    const s = createReactor({ tripDoubling: 0 }, { power, X });
    startUpset(s, { kind: 'pump', loss: 0.15, hold: 10 });
    let peak = 0;
    for (let i = 0; i < 100 && s.status === 'running'; i++) { step(s, 0.02); peak = Math.max(peak, readouts(s).growthRate); }
    return { peak, rods: margin(s) };
  };
  const full = surge(1, 1), healthy = surge(0.15, 1), pit = surge(0.15, 1.8);
  assert.ok(full.peak < Math.LN2 / 300, `full power: doubling ${Math.LN2 / full.peak} s`);
  assert.ok(healthy.rods > 30 && pit.rods < 15, `margins ${healthy.rods}, ${pit.rods}`);
  // Low power makes it a surge; a low margin (steam worth more) makes it much worse.
  assert.ok(healthy.peak > 4 * full.peak, `low power: doubling ${Math.LN2 / healthy.peak} s`);
  assert.ok(pit.peak > 2 * healthy.peak, `pit: doubling ${Math.LN2 / pit.peak} s`);
});

test('upsets are ignored once the shift has ended', () => {
  const s = createReactor();
  scram(s);
  run(s, 60);
  assert.equal(s.status, 'shutdown');
  assert.deepEqual(startUpset(s, { kind: 'bus', loss: 0.6, hold: 10 }), []);
  assert.equal(s.upsets.length, 0);
});

test('low pressure at full power dries out the channels and damages the fuel', () => {
  const s = createReactor();
  setControls(s, { pTarget: 55 });
  const events = run(s, 120);
  assert.ok(events.some((e) => e.type === 'dryout' && e.on));
  assert.equal(s.status, 'meltdown');
  assert.equal(s.cause, 'fuel');
});

test('high pressure lifts the relief valves', () => {
  const s = createReactor();
  setControls(s, { pTarget: 80 });
  const events = run(s, 20);
  assert.ok(events.some((e) => e.type === 'relief' && e.open));
  assert.ok(s.reliefTime > 0);
  assert.equal(s.status, 'running');
});

test('controls clamp, and lock once AZ-5 is pressed', () => {
  const s = createReactor();
  setControls(s, { rodsTarget: 999, pTarget: 10 });
  assert.equal(s.rodsTarget, 1);
  assert.equal(s.pTarget, DEFAULTS.pMin);
  scram(s);
  setControls(s, { rodsTarget: 0, pTarget: 70 });
  assert.equal(s.rodsTarget, 1);
  assert.equal(s.pTarget, DEFAULTS.pMin);
});

test('the margin printout is late and shows the margin from when it started', () => {
  const s = createReactor();
  const atStart = (DEFAULTS.printEvery + 1) / DEFAULTS.xenonScale;
  run(s, atStart);
  assert.ok(s.printing && s.printing.value === 30, 'printing started at 30 rods');
  setControls(s, { rodsTarget: 34 });
  const events = run(s, DEFAULTS.printDelay / DEFAULTS.xenonScale);
  const printed = events.find((e) => e.type === 'printout');
  assert.ok(printed && printed.value === 30, `printed ${printed && printed.value}`);
  assert.ok(margin(s) > 33, `true margin ${margin(s)}`);
  assert.equal(readouts(s).printout.value, 30);
});

test('readouts leave out what the operator cannot see', () => {
  const r = readouts(createReactor());
  for (const hidden of ['X', 'I', 'r', 'margin', 'xenon', 'reactivity']) assert.ok(!(hidden in r), hidden);
  assert.ok(Math.abs(r.thermalMW - 3200) < 1e-9);
  assert.ok(Math.abs(r.electricMW - 992) < 1e-9);
  assert.equal(r.growthRate, 0);
});

test('same inputs give an identical game, and snapshots replay', () => {
  const script = (s) => {
    run(s, 10);
    setControls(s, { rodsTarget: 40, pTarget: 66 });
    run(s, 40);
    setControls(s, { rodsTarget: 36 });
    run(s, 30);
  };
  const a = createReactor(), b = createReactor();
  script(a); script(b);
  assert.deepEqual(a, b);

  startUpset(a, { kind: 'pump', loss: 0.12, hold: 8 });
  startUpset(b, { kind: 'pump', loss: 0.12, hold: 8 });
  run(a, 3); run(b, 3);
  assert.deepEqual(a, b);
  const before = snapshot(a);
  const copy = snapshot(a);
  assert.notEqual(copy.upsets[0], a.upsets[0], 'upsets are copied, not shared');
  run(a, 10);
  assert.notDeepEqual(a, before);
  run(copy, 10);
  assert.deepEqual(copy, a);
});
