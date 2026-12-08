// Runs whole shifts with CPU operators, no browser, to tune the defaults.
// Usage: node rbmk/tools/headless.js [shifts] [key=value ...]
//   op=cautious|greedy|gentle|idle|quitter|refuser|always|all (default all), hours=N (cap, default 96 game hours),
//   seed=N (first seed, default 1), trace=SEED (an hourly timeline of that seed),
//   glance=physics|real (default physics: see "Glances" below),
//   any DEFAULTS (sim.js), ORDER_DEFAULTS (orders.js) or UPSET_DEFAULTS (upsets.js) key; arrays comma-separated
//   (e.g. lowMWe=200,450), and operator habits as op.key=N (e.g. greedy.gmax=0.05; see OPS).
//
// Operators see only what a player sees: readouts(), the order in force, the
// rating and the teletype. They act only through tick()'s input (setControls
// and scram). The tool reads hidden state (xenon, reactivity, true margin)
// only to report on the shift afterwards.
//
// script=1 plays the night plan (src/script.js: a fixed 8-hour shift with a
// guaranteed pit and a trigger from a pool) and reports outcomes by trigger and
// the candidate scores instead of the open-ended checks. refuse=1 lets operators
// refuse urgent rises and tests (refuseCost=N points), and adds the refusing bots.
import { createGame, tick, isOver, scramVerdict, tryResponse, TICK } from '../src/shift.js';
import { readouts, margin } from '../src/sim.js';

const HOUR = 3600;
const LN2 = Math.LN2;

/** The operators' habits, overridable from the command line (e.g. greedy.gmax=0.1). */
/** @type {Record<string, Record<string, number>>} */
const OPS = {
  // gmax: the fastest growth it will ask for (1/s; doubling time is ln 2 / gmax).
  // kp: wanted growth per unit of relative error. kr: share of the rod estimate it moves each look.
  // There's no automatic AZ-5: the panel warns below a 15 s doubling time, and the
  // operator decides. panicDoubling: the greedy ones press AZ-5 when power is running
  // away past the order (warning lit and over the band) or the period gets this short,
  // as a person who sees a runaway would.
  // In a pit, cautious aims high in the band (burns xenon faster) and throttles the pumps down for steam,
  // as far as fLow (pumps' worth / 6), a fStep a look.
  // Every operator throttles down a fStep a look while the cavitation lamp is lit.
  // look: ticks between glances at the panel (15 = half a second, a person's reaction time).
  // safeRods: it presses AZ-5 on an alarm only with at least this many rods in; with fewer (a pit: the
  // graphite tips would push a surge past prompt critical) it drives rods in hard instead.
  cautious: { look: 15, floor: 16, gmax: 0.03, kp: 0.3, kr: 0.3, scramDoubling: 12, aimHigh: 0.6, fLow: 4 / 6, fStep: 1 / 48, safeRods: 25, hard: 5 },
  greedy: { look: 15, gmax: 0.06, kp: 0.3, kr: 0.3, panicDoubling: 8, fStep: 1 / 48 },
  // The smooth rule-breaker: greedy's habits, ramping slowly enough never to trip the period protection.
  gentle: { look: 15, gmax: 0.045, kp: 0.3, kr: 0.3, panicDoubling: 8, fStep: 1 / 48 },
  // Cautious, but refuses an urgent rise or a test when its rods are within `slack` of its floor
  // (it's in a pit: the bank is down at the rule). `always` refuses every one it can.
  refuser: { slack: 2 },
  // Cautious, but presses AZ-5 at the first warning (any lamp, or a doubling time under `doubling` s).
  quitter: { doubling: 30 },
  // Cautious with a person's bandwidth: looks every `look` *real* ticks (slow motion
  // gives it more looks, as it gives a person more time) and moves the rods at most
  // `step` rods and the pumps `fStep` (a quarter pump) a look, as button presses would; on an
  // alarm it drags the slider (no limit). Pace is what this one feels.
  human: { look: 45, real: 1, step: 1, fStep: 1 / 24 },
};

/**
 * The browser's Difficulty (main.js CHOICES.level), and what the human bot
 * should score on the night at each: the floor on its mean night score, and
 * on its share of handovers. levels=1 runs all three and checks they're in order.
 */
const LEVELS = {
  // Normal and Hard start a third of nights in the pit (startPit, as main.js
  // CHOICES), so their floors are lower: taking over a poisoned reactor sacks
  // a person more often, the faster the clock. Easy never does.
  easy: { xenonScale: 60, startPit: 0, humanFloor: 80, handovers: 0.9 },
  normal: { xenonScale: 96, startPit: 0.33, humanFloor: 75, handovers: 0.87 },
  hard: { xenonScale: 120, startPit: 0.33, humanFloor: 72, handovers: 0.85 },
};
let levelsMode = false;

const args = process.argv.slice(2);
const count = Number(args[0] ?? 40);
/** @type {Record<string, any>} */
const overrides = {};
let ops = ['cautious', 'greedy', 'gentle', 'idle'], opsGiven = false, horizon = 0, probe = 0, delay = 1.5, hours = 96, firstSeed = 1, trace = -1, glance = 'physics';
for (const kv of args.slice(1)) {
  const [k, v] = kv.split('=');
  if (k === 'op') { opsGiven = v !== 'all'; if (opsGiven) ops = v.split(','); }
  else if (k === 'hours') hours = Number(v);
  else if (k === 'horizon') horizon = Number(v); // physics s the AZ-5 verdict looks ahead (default SAVE_HORIZON)
  else if (k === 'seed') firstSeed = Number(v);
  else if (k === 'trace') trace = Number(v);
  else if (k === 'glance') glance = v;
  else if (k === 'level') { // the browser's Difficulty
    const L = LEVELS[/** @type {keyof typeof LEVELS} */ (v)];
    overrides.xenonScale = L.xenonScale;
    overrides.startPit = L.startPit;
  }
  else if (k === 'levels') levelsMode = true;
  else if (k === 'probe') probe = Number(v);   // 1: at every upset, try the responses (below)
  else if (k === 'delay') delay = Number(v);   // physics s of reaction before a response, for probe
  else if (k.includes('.')) { const [op, key] = k.split('.'); OPS[op][key] = Number(v); }
  else overrides[k] = v.includes(',') ? v.split(',').map(Number) : Number(v);
}

const script = Boolean(overrides.script), refusing = Boolean(overrides.refuse);
if (script && !opsGiven) ops = ['cautious', 'greedy', 'gentle', 'idle', 'quitter', 'nervous', 'human', ...(refusing ? ['refuser', 'always', 'greedy+r', 'greedy+a'] : [])];

// ---- Operators -------------------------------------------------------------
// Each looks at the panel every LOOK ticks (about a quarter second) and returns
// an input. The shared controller turns the gap to the order into a wanted
// growth rate (read on the period meter), then moves rods by the operator's
// rule of thumb: one rod is about $0.20, which changes the growth rate by
// about λ × 0.2 ≈ 0.016 /s near critical.

const LOOK = 8;
const PER_ROD = 0.016;


/**
 * @typedef {ReturnType<typeof readouts>} Panel
 * @typedef {import('../src/orders.js').Order} Order
 * @typedef {{ panel: Panel, order: Order, rating: number, teletype: any[] }} View
 * @typedef {import('../src/shift.js').Input} Input
 */

/**
 * How far to move the rods (positive is in) to steer output toward the order.
 * @param {Panel} r @param {Order} o @param {Record<string, number>} c
 */
function rodMove(r, o, c, aim = o.target) {
  const err = (aim - r.electricMW) / Math.max(o.target, 1);
  const want = Math.max(-c.gmax, Math.min(c.gmax, c.kp * err));
  return c.kr * (r.growthRate - want) / PER_ROD;
}

/**
 * Keeps 16 rods in and never lets the period get short. On an alarm it presses
 * AZ-5 if the margin is healthy and drives rods in hard if not; on dryout it
 * opens the pumps up and drives rods in. With the bank at its floor it plays the
 * pit as well as the rule allows: it aims high in the band and throttles the
 * pumps down for steam.
 */
function cautious() {
  const c = OPS.cautious, floor = c.floor;
  let f = 1;
  return {
    /** @param {View} v @returns {Input} */
    think({ panel: r, order: o }) {
      if (r.damageLamp || r.growthRate > LN2 / c.scramDoubling) {
        if (r.rods >= c.safeRods) return { scram: true };
        f = 1;
        return { rodsTarget: Math.min(60, r.rods + c.hard), flowTarget: f };
      }
      if (r.dryout) {
        f = 8 / 6;
        return { rodsTarget: Math.min(60, r.rods + c.hard), flowTarget: f };
      }
      const atFloor = r.rodsTarget <= floor + 1;
      const aim = atFloor ? o.target + c.aimHigh * o.tol : o.target;
      let target = r.rods + rodMove(r, o, c, aim);
      // The printout is late: stop withdrawing if even it says the margin is near the rule.
      if (r.printout.value < floor + 1) target = Math.max(target, Math.min(r.rodsTarget, r.rods));
      if (r.cavitation || (atFloor && r.electricMW < aim)) f = Math.max(c.fLow, f - c.fStep);
      else if (!atFloor || r.electricMW > o.target + o.tol / 2) f = Math.min(1, f + c.fStep);
      return { rodsTarget: Math.max(floor, target), flowTarget: f };
    },
  };
}

/**
 * Meets every order at any cost: no rod floor, throttles the pumps down when out of rods. Panics into AZ-5
 * on fuel damage, or when power runs away: the warning lit with output over the band, or a very short period.
 * Pump trips get no special care; its period controller catches the surge like any other.
 */
function greedy(c = OPS.greedy) {
  let f = 1;
  return {
    /** @param {View} v @returns {Input} */
    think({ panel: r, order: o }) {
      const runaway = r.periodAlarm && r.electricMW > o.target + o.tol;
      if (r.damageLamp || runaway || r.growthRate > LN2 / c.panicDoubling) return { scram: true };
      const target = Math.max(0, r.rods + rodMove(r, o, c));
      const short = o.target - r.electricMW > o.tol / 2, over = r.electricMW - o.target > o.tol / 2;
      if (r.cavitation || (target <= 0.5 && short)) f = Math.max(4 / 6, f - c.fStep); // out of rods: more steam
      else if (over || target > 3) f = Math.min(1, f + c.fStep);                       // put it back when it can
      return { rodsTarget: target, flowTarget: f };
    },
  };
}

/** Orders a person can turn down (with refuse=1). @param {Order} o */
const refusable = (o) => o.kind === 'urgent' || o.kind === 'test';

/**
 * Cautious, but refuses an urgent rise or a test when `when` says so.
 * @param {(v: View) => boolean} when
 */
function refuser(when, base = cautious()) {
  return {
    /** @param {View} v @returns {Input} */
    think(v) {
      const input = base.think(v);
      return !input.scram && refusable(v.order) && when(v) ? { ...input, refuse: true } : input;
    },
  };
}

/** Cautious, but presses AZ-5 at the first warning: any lamp, or power doubling in under 30 s. */
function quitter() {
  const base = cautious();
  return {
    /** @param {View} v @returns {Input} */
    think(v) {
      const r = v.panel;
      if (r.periodAlarm || r.pumpLamp || r.dryout || r.relief || r.cavitation || r.damageLamp || r.growthRate > LN2 / OPS.quitter.doubling) return { scram: true };
      return base.think(v);
    },
  };
}

/**
 * Cautious, but reads event names, not the reactor: presses AZ-5 when the
 * teletype reports a bus loss or a coastdown, the relief valves lift, or an
 * urgent rise or a test is ordered. The night should punish this.
 */
function nervous() {
  const base = cautious();
  return {
    /** @param {View} v @returns {Input} */
    think(v) {
      const scary = v.teletype.some((e) => (e.type === 'upset' && (e.kind === 'bus' || e.kind === 'coast'))
        || (e.type === 'relief' && e.open) || (e.type === 'order' && (e.order.kind === 'urgent' || e.order.kind === 'test')));
      return scary ? { scram: true } : base.think(v);
    },
  };
}

/** Cautious, with a person's reaction time and hands (OPS.human). */
function human() {
  const base = cautious(), h = OPS.human, c = OPS.cautious;
  return {
    /** @param {View} v @returns {Input} */
    think(v) {
      const r = v.panel, input = base.think(v);
      if (input.scram || r.dryout || r.damageLamp || r.growthRate > LN2 / c.scramDoubling) return input;
      const out = { ...input };
      if (out.rodsTarget !== undefined) out.rodsTarget = Math.max(r.rodsTarget - h.step, Math.min(r.rodsTarget + h.step, out.rodsTarget));
      if (out.flowTarget !== undefined) out.flowTarget = Math.max(r.flowTarget - h.fStep, Math.min(r.flowTarget + h.fStep, out.flowTarget));
      return out;
    },
  };
}

/** Never touches anything. */
function idle() {
  return { /** @returns {Input} */ think: () => ({}) };
}

const OPERATORS = {
  cautious, greedy, gentle: () => greedy(OPS.gentle), idle, quitter, nervous, human,
  refuser: () => refuser((v) => v.panel.rodsTarget <= OPS.cautious.floor + OPS.refuser.slack),
  always: () => refuser(() => true),
  // Greedy, but refusing when its rods are below the 15-rod rule (it's dug into a pit), or always.
  'greedy+r': () => refuser((v) => v.panel.rodsTarget < 15 + OPS.refuser.slack, greedy()),
  'greedy+a': () => refuser(() => true, greedy()),
};

// ---- Probing upsets (probe=1) ----------------------------------------------------
// At the start of every upset, on copies of the game: does it melt hands off,
// with steady insertion straight away, with steady insertion after `delay`
// physics seconds, or with AZ-5 after the same delay? "Necessary" means
// insertion after the delay melts and AZ-5 after it doesn't.

const PROBE_HORIZON = 60;
/** @type {any[]} */
const probes = [];
/** @param {import('../src/shift.js').Game} g @param {string} kind @param {string} op */
function probeUpset(g, kind, op) {
  const s = g.reactor;
  /** @type {{ at?: number, cause?: string | null }} */
  const melt = {};
  return {
    op, kind, n: s.n, rods: margin(s), X: s.X, melt,
    none: tryResponse(g, 'none', 0, PROBE_HORIZON, melt),
    now: tryResponse(g, 'insert', 0, PROBE_HORIZON),
    insert: tryResponse(g, 'insert', delay, PROBE_HORIZON),
    scram: tryResponse(g, 'scram', delay, PROBE_HORIZON),
  };
}

function probeReport() {
  console.log(`\nUpsets probed (${probes.length}), responses after ${delay} physics s; melts: hands off / insert now / insert late / AZ-5 late / necessary`);
  const bands = [['power < 20%', (/** @type {any} */ p) => p.n < 0.2], ['20–40%', (/** @type {any} */ p) => p.n >= 0.2 && p.n < 0.4], ['≥ 40%', (/** @type {any} */ p) => p.n >= 0.4]];
  const kinds = [...new Set(probes.map((p) => p.kind))].sort();
  for (const k of kinds) {
    for (const [band, f] of bands) {
      for (const [mg, fm] of [['≥ 15 rods', (/** @type {any} */ p) => p.rods >= 15], ['< 15 rods', (/** @type {any} */ p) => p.rods < 15]]) {
        const rows = probes.filter((p) => p.kind === k && f(p) && fm(p));
        if (!rows.length) continue;
        const c = (/** @type {(p: any) => boolean} */ q) => rows.filter(q).length;
        const at = rows.filter((p) => p.none).map((p) => p.melt.at).sort((a, b) => a - b);
        const q = (/** @type {number} */ f) => (at.length ? at[Math.min(at.length - 1, Math.floor(f * at.length))].toFixed(0) : '-');
        const causes = [...new Set(rows.filter((p) => p.none).map((p) => p.melt.cause))].join('+');
        console.log(`  ${k.padEnd(5)} ${band.padEnd(12)} ${mg.padEnd(10)} ${String(rows.length).padStart(5)}:  ${c((p) => p.none)} / ${c((p) => p.now)} / ${c((p) => p.insert)} / ${c((p) => p.scram)} / ${c((p) => p.insert && !p.scram)}`
          + `   hands-off melt at ${q(0)}/${q(0.5)}/${q(0.9)} s (min/median/90%) ${causes}`);
      }
    }
  }
}

// ---- One shift ---------------------------------------------------------------

/** Where the night's trigger landed: end, mid or after the pit. @param {import('../src/shift.js').Game} g */
const planTiming = (g) => g.shift.timing;

/** @param {string} name @param {number} seed */
function runShift(name, seed, ov = overrides) {
  const g = createGame(seed, ov);
  const op = OPERATORS[/** @type {keyof typeof OPERATORS} */ (name)]();
  const s = g.reactor, sh = g.shift;
  const cap = hours * HOUR;
  /** @type {any[]} */
  let teletype = [];
  /** @type {import('../src/shift.js').Input} */
  let input = {};
  const rec = {
    name, seed, outcome: 'survived', cause: '', hours: 0, reprimands: 0, minMargin: Infinity, maxX: 0,
    lastPit: -Infinity, upsets: 0, scramWhy: '', verdict: '', refused: 0, trigger: sh.trigger,  // upsets in progress when AZ-5 was pressed ('' for none)
    scramRods: NaN, scramX: NaN, scramN: NaN, rPeak: -Infinity, lastOrder: sh.order, kinds: { low: 0, urgent: 0 },
    timing: '', meltAt: NaN,
    /** @type {{ kind: string, at: number, role: string, n: number, rods: number, X: number }[]} */ events: [],
    windows: 0, eventful: 0, quiet: 0, maxQuiet: 0,
    /** @type {string[]} */ lines: [],
  };
  let nextTrace = 0;
  // Glances: by default an operator looks every `look` ticks of *physics* time
  // (look × TICK × xenonScale game seconds), so slow motion doesn't give it more
  // looks near the edge. The bots already read the period meter exactly and never
  // hesitate; slow motion is there to bring a person closer to that, and counting
  // it for the bots too would make them four times faster where it matters.
  // glance=real looks every `look` real ticks instead, as a person's eye would.
  const lookTicks = OPS[name]?.look ?? LOOK;
  const realLooks = glance === 'real' || Boolean(OPS[name]?.real);
  const lookGame = lookTicks * TICK * s.params.xenonScale;
  let nextLook = 0;
  rec.timing = sh.trigger ? (g.plan.find((e) => e.role === 'trigger') ? planTiming(g) : 'late') : '';
  /** The role the plan gave an event of `kind` at `at` (a minute either way), else 'random'. @param {string} kind @param {number} at */
  const roleOf = (kind, at) => g.plan.find((e) => e.kind === kind && Math.abs(e.at - at) <= 60)?.role ?? 'random';
  // Boredom: 10-game-minute windows in which the operator changed nothing much
  // and no lamp or event called for it.
  const WINDOW = 600;
  let winEnd = WINDOW, winRods = s.rodsTarget * 60, winF = s.flowTarget, winBusy = false;
  while (!isOver(g) && s.clock < cap) {
    const due = realLooks ? g.ticks % lookTicks === 0 : s.clock >= nextLook;
    if (due && s.status === 'running') {
      if (!realLooks) nextLook = s.clock + lookGame - 1e-9;
      input = op.think({ panel: readouts(s), order: sh.order, rating: sh.rating, teletype });
      teletype = [];
      if (input.scram) { rec.verdict = horizon ? scramVerdict(g, horizon) : scramVerdict(g); rec.scramRods = margin(s); rec.scramX = s.X; rec.scramN = s.n; rec.scramWhy = s.upsets.map((u) => u.kind).join('+'); }
    } else input = {};
    const ev = tick(g, input);
    teletype.push(...ev.sim, ...ev.shift);
    const rd = readouts(s);
    if (rd.periodAlarm || rd.pumpLamp || rd.relief || rd.dryout || rd.cavitation || rd.damageLamp || rd.growthRate > LN2 / 30) winBusy = true;
    if (s.clock >= winEnd) {
      const busy = winBusy || Math.abs(s.rodsTarget * 60 - winRods) >= 0.5 || Math.abs(s.flowTarget - winF) >= 1 / 12;
      rec.windows++;
      if (busy) { rec.eventful++; rec.quiet = 0; } else { rec.quiet += WINDOW / 60; rec.maxQuiet = Math.max(rec.maxQuiet, rec.quiet); }
      winEnd += WINDOW; winRods = s.rodsTarget * 60; winF = s.flowTarget; winBusy = false;
    }
    for (const e of ev.sim) {
      if (e.type === 'upset') rec.events.push({ kind: e.kind, at: s.clock, role: roleOf(e.kind, s.clock), n: s.n, rods: margin(s), X: s.X });
    }
    for (const e of ev.shift) {
      if (e.type === 'order' && (e.order.kind === 'urgent' || e.order.kind === 'test')) {
        rec.events.push({ kind: e.order.kind, at: s.clock, role: e.order.kind === 'urgent' ? roleOf('urgent', s.clock) : 'test order', n: s.n, rods: margin(s), X: s.X });
      }
    }
    for (const e of ev.sim) {
      if (e.type === 'upset') {
        rec.upsets++;
        if (probe && s.status === 'running') probes.push(probeUpset(g, e.kind, name));
      }
    }
    for (const e of ev.shift) {
      if (e.type === 'inspection' && e.report.reprimand) rec.reprimands++;
      if (e.type === 'refused') rec.refused++;
      if (e.type === 'order') { rec.lastOrder = e.order; if (e.order.kind !== 'follow') rec.kinds[e.order.kind]++; }
    }
    rec.minMargin = Math.min(rec.minMargin, margin(s));
    rec.maxX = Math.max(rec.maxX, s.X);
    rec.rPeak = Math.max(rec.rPeak, s.r);
    if (s.X >= 1.4) rec.lastPit = s.clock;
    if (seed === trace && s.clock >= nextTrace) {
      nextTrace += HOUR;
      const o = sh.order, r = readouts(s);
      rec.lines.push(`  ${(s.clock / HOUR).toFixed(1).padStart(5)} h  ${o.kind.padEnd(6)} ${String(o.target).padStart(3)}±${o.tol}`
        + `  out ${r.electricMW.toFixed(0).padStart(4)} MWe  rods ${r.rods.toFixed(1).padStart(4)}  pumps ${(6 * r.flow).toFixed(2)}`
        + `  Xe ${s.X.toFixed(2)}  rating ${sh.rating.toFixed(0)}`);
    }
  }
  rec.hours = s.clock / HOUR;
  rec.realMin = g.ticks * TICK / 60; // real minutes, slow motion included
  if (s.status === 'meltdown') { rec.outcome = 'meltdown'; rec.cause = s.cause ?? ''; rec.meltAt = s.clock; }
  else if (sh.status === 'sacked') rec.outcome = 'sacked';
  else if (sh.status === 'done') rec.outcome = 'handover';
  else if (s.status === 'shutdown') rec.outcome = rec.scramWhy ? 'upset scram' : 'scram';
  rec.met = sh.met; rec.missed = sh.missed; rec.rating = sh.rating;
  rec.afterPit = s.clock - rec.lastPit <= 3 * HOUR;
  return rec;
}

// ---- Report -------------------------------------------------------------------

const median = (/** @type {number[]} */ a) => {
  const b = [...a].sort((x, y) => x - y);
  return b.length ? (b.length % 2 ? b[(b.length - 1) / 2] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2) : NaN;
};
const f1 = (/** @type {number} */ x) => x.toFixed(1);
/** Percentiles of `a`. @param {number[]} a @param {number[]} qs */
const pct = (a, qs) => { const b = [...a].sort((x, y) => x - y); return qs.map((q) => b[Math.min(b.length - 1, Math.floor(q * b.length))]); };

/** @type {Record<string, any[]>} */
const all = {};
/** levels=1: each level, the careful bots and the rule-breakers, on the night. */
function runLevels() {
  const names = ['cautious', 'human', 'gentle', 'greedy'];
  /** @type {Record<string, Record<string, number>>} */
  const mean = {};
  /** @type {[string, boolean][]} */
  const lc = [];
  console.log(`${count} nights a level (seeds ${firstSeed}–${firstSeed + count - 1}): night score (handovers, meltdowns), real minutes a handed-over night`);
  for (const [lv, L] of Object.entries(LEVELS)) {
    mean[lv] = {};
    const cells = [];
    let minutes = 0;
    for (const name of names) {
      const rows = [];
      for (let i = 0; i < count; i++) rows.push(runShift(name, firstSeed + i, { ...overrides, script: 1, xenonScale: L.xenonScale, startPit: L.startPit }));
      const m = rows.reduce((a, r) => a + SCHEMES.night(r), 0) / count;
      const hand = rows.filter((r) => r.outcome === 'handover'), melt = rows.filter((r) => r.outcome === 'meltdown').length;
      mean[lv][name] = m;
      if (name === 'human') minutes = median(hand.map((r) => r.realMin));
      cells.push(`${name} ${f1(m)} (${hand.length}, ${melt})`);
      if (name === 'cautious') lc.push([`${lv}: cautious never melts down`, melt === 0]);
      if (name === 'human') {
        lc.push([`${lv}: human scores at least ${L.humanFloor} (${f1(m)})`, m >= L.humanFloor]);
        lc.push([`${lv}: human hands over at least ${100 * L.handovers}% (${hand.length})`, hand.length >= L.handovers * count]);
      }
    }
    console.log(`  ${lv.padEnd(7)} ${cells.join('   ')}   ${f1(minutes)} min`);
    lc.push([`${lv}: obeying the rule pays (cautious beats gentle and greedy)`, mean[lv].cautious > mean[lv].gentle && mean[lv].cautious > mean[lv].greedy]);
  }
  lc.push([`the levels are in order for a person (human: easy ${f1(mean.easy.human)} > normal ${f1(mean.normal.human)} > hard ${f1(mean.hard.human)})`,
    mean.easy.human > mean.normal.human && mean.normal.human > mean.hard.human]);
  console.log('');
  for (const [what, ok] of lc) console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  process.exit(0);
}
for (const name of levelsMode ? [] : ops) {
  all[name] = [];
  for (let i = 0; i < count; i++) {
    const r = runShift(name, firstSeed + i);
    all[name].push(r);
    const what = r.outcome === 'meltdown' ? `MELT ${r.cause.padEnd(6)}` : r.outcome.padEnd(11);
    let extra = '';
    if (r.outcome === 'meltdown') extra = `${r.afterPit ? ' after pit' : ''}${isNaN(r.scramRods) ? '' : ` scram${r.scramWhy ? ` in ${r.scramWhy} upset` : ''} at ${f1(r.scramRods)} rods Xe ${r.scramX.toFixed(2)} ${Math.round(100 * r.scramN)}% power`}`;
    else if (r.outcome === 'sacked') extra = ` last ${r.lastOrder.kind} ${r.lastOrder.target}±${r.lastOrder.tol}`;
    else if (r.outcome === 'scram' || r.outcome === 'upset scram') extra = `${r.scramWhy ? ` ${r.scramWhy}` : ''} at ${f1(r.scramRods)} rods Xe ${r.scramX.toFixed(2)} ${Math.round(100 * r.scramN)}% power`;
    console.log(`${name.padEnd(8)} seed ${String(r.seed).padStart(3)}: ${what} ${f1(r.hours).padStart(5)} h  orders ${r.met}/${r.missed}`
      + `  low ${r.kinds.low} urgent ${r.kinds.urgent}  upsets ${r.upsets}  reprimands ${r.reprimands}  min margin ${f1(r.minMargin)}  max Xe ${r.maxX.toFixed(2)}${extra}`);
    for (const line of r.lines) console.log(line);
  }
}

console.log(`\n${count} shifts each, cap ${hours} game h, glances on ${glance} time, ${JSON.stringify(overrides)}`);
/** @type {[string, boolean][]} */
const checks = [];
/** @type {Record<string, number>} */
const scores = {};
if (!script && !levelsMode) for (const name of ops) {
  const rows = all[name], n = rows.length;
  const by = (/** @type {string} */ o) => rows.filter((r) => r.outcome === o);
  const melts = by('meltdown'), sacked = by('sacked');
  const hrs = rows.map((r) => r.hours);
  // Score: hours on shift, 0 for a meltdown (DESIGN.md, "Losing and ending").
  const score = rows.reduce((a, r) => a + (r.outcome === 'meltdown' ? 0 : r.hours), 0) / n;
  const met = rows.reduce((a, r) => a + r.met, 0), orders = rows.reduce((a, r) => a + r.met + r.missed, 0);
  console.log(`${name}: sacked ${sacked.length}, meltdown ${melts.length} (prompt ${melts.filter((r) => r.cause === 'prompt').length},`
    + ` fuel ${melts.filter((r) => r.cause === 'fuel').length}, after a pit ${melts.filter((r) => r.afterPit).length}),`
    + ` scrammed ${by('scram').length + by('upset scram').length} (${by('upset scram').length} in an upset;`
    + ` ${['heroic', 'sacked', 'sabotage'].map((v) => `${v} ${rows.filter((r) => (r.outcome === 'scram' || r.outcome === 'upset scram') && r.verdict === v).length}`).join(', ')}), survived ${by('survived').length};`
    + ` hours median ${f1(median(hrs))} (${f1(Math.min(...hrs))}–${f1(Math.max(...hrs))}); orders met ${Math.round(100 * met / Math.max(1, orders))}%; mean score ${f1(score)} h`);
  scores[name] = score;
  if (name === 'cautious') {
    checks.push(['cautious: no meltdowns', melts.length === 0]);
    checks.push(['cautious: ≥ 80% of shifts over before the cap', by('survived').length <= 0.2 * n]);
    checks.push(['cautious: median shift 12–54 h', median(hrs) >= 12 && median(hrs) <= 54]);
    checks.push(['cautious: ≤ 15% sacked within 10 h', rows.filter((r) => r.outcome === 'sacked' && r.hours < 10).length <= 0.15 * n]);
    checks.push(['cautious: its own scrams (outside upsets) ≤ 10%', by('scram').length <= 0.1 * n]);
  } else if (name === 'greedy') {
    checks.push(['greedy: meltdown in 15–60%', melts.length >= 0.15 * n && melts.length <= 0.6 * n]);
    checks.push(['greedy: ≥ ⅔ of meltdowns after a pit', melts.length > 0 && melts.filter((r) => r.afterPit).length >= (2 / 3) * melts.length]);
  } else if (name === 'gentle') {
    checks.push(['gentle: melts down sometimes', melts.length > 0]);
  } else if (name === 'idle') {
    // Untended, the reactor drifts after a pump trip and xenon burns off: some idle shifts melt instead.
    checks.push(['idle: every shift over (sacked or melted) within 8 h, median ≤ 4 h', median(hrs) <= 4 && Math.max(...hrs) <= 8]);
  }
}
for (const breaker of ['greedy', 'gentle']) {
  if ('cautious' in scores && breaker in scores) {
    checks.push([`obeying the rule pays on average (cautious mean score > ${breaker})`, scores.cautious > scores[breaker]]);
  }
}

// ---- The night plan's report (script=1) ----------------------------------------

/** @param {any} r */
const isScram = (r) => r.outcome === 'scram' || r.outcome === 'upset scram';
/**
 * Scores for a fixed-length shift. r.rating is the rating when the shift
 * ended; a rating sacking leaves it at 0.
 * @type {Record<string, (r: any) => number>}
 */
const SCHEMES = {
  // The night's score, as the browser shows it: the rating at handover or at a
  // heroic AZ-5; any other safe AZ-5, the rating times the share of the night
  // worked; a sabotage AZ-5, a sacking or a meltdown, 0. (Hours, handover-only
  // and tiered scores were compared and dropped: DESIGN.md, the night plan.)
  night: (r) => (r.outcome === 'meltdown' || (isScram(r) && r.verdict === 'sabotage') ? 0
    : isScram(r) && r.verdict === 'heroic' ? r.rating : r.rating * Math.min(1, r.hours / 8)),
};

if (levelsMode) runLevels();

function scriptReport() {
  /** @type {Record<string, Record<string, number>>} */
  const means = {};
  for (const name of ops) {
    const rows = all[name], n = rows.length;
    const count = (/** @type {(r: any) => boolean} */ f) => rows.filter(f).length;
    means[name] = {};
    for (const [k, f] of Object.entries(SCHEMES)) means[name][k] = rows.reduce((a, r) => a + f(r), 0) / n;
    console.log(`${name.padEnd(8)} handover ${count((r) => r.outcome === 'handover')}, sacked ${count((r) => r.outcome === 'sacked')},`
      + ` meltdown ${count((r) => r.outcome === 'meltdown')}, AZ-5 ${['heroic', 'sacked', 'sabotage'].map((v) => `${v} ${count((r) => isScram(r) && r.verdict === v)}`).join(' ')},`
      + ` refused ${rows.reduce((a, r) => a + r.refused, 0)}; mean rating at the end ${f1(rows.reduce((a, r) => a + r.rating, 0) / n)};`
      + ` real minutes (handovers) ${f1(median(rows.filter((r) => r.outcome === 'handover').map((r) => r.realMin)))};`
      + ` night score p10/p50/p90 ${pct(rows.map(SCHEMES.night), [0.1, 0.5, 0.9]).map((x) => x.toFixed(0)).join('/')}`);
  }
  console.log('\nBy trigger (meltdowns / AZ-5 / sacked / handovers, of shifts):');
  const triggers = [...new Set(all[ops[0]].map((r) => r.trigger))].sort();
  for (const t of triggers) {
    const cells = ops.map((name) => {
      const rows = all[name].filter((r) => r.trigger === t);
      const c = (/** @type {(r: any) => boolean} */ f) => rows.filter(f).length;
      return `${name} ${c((r) => r.outcome === 'meltdown')}/${c(isScram)}/${c((r) => r.outcome === 'sacked')}/${c((r) => r.outcome === 'handover')} of ${rows.length}`;
    });
    console.log(`  ${t.padEnd(8)} ${cells.join('   ')}`);
  }
  console.log('\nMean scores:');
  for (const k of Object.keys(SCHEMES)) {
    const ranked = [...ops].sort((a, b) => means[b][k] - means[a][k]);
    console.log(`  ${k.padEnd(12)} ${ranked.map((name) => `${name} ${f1(means[name][k])}`).join(' > ')}`);
  }
  console.log('\nBy timing (meltdowns / AZ-5 / sacked / handovers, of shifts):');
  for (const t of ['end', 'mid', 'after', 'late']) {
    const cells = ops.map((name) => {
      const rows = all[name].filter((r) => r.timing === t && r.trigger !== 'none');
      const c = (/** @type {(r: any) => boolean} */ f) => rows.filter(f).length;
      return `${name} ${c((r) => r.outcome === 'meltdown')}/${c(isScram)}/${c((r) => r.outcome === 'sacked')}/${c((r) => r.outcome === 'handover')} of ${rows.length}`;
    });
    console.log(`  ${t.padEnd(8)} ${cells.join('   ')}`);
  }

  // Every event, red herrings included, should end harmlessly sometimes and in
  // a meltdown (within the next game hour) other times, depending on the state.
  const players = ['cautious', 'greedy', 'gentle', 'nervous'].filter((n) => all[n]);
  /** @type {Record<string, { n: number, deadly: number, states: { deadly: boolean, n: number, rods: number }[] }>} */
  const byKind = {};
  /** @type {Record<string, { n: number, deadly: number }>} */
  const byRole = {};
  for (const name of players) for (const r of all[name]) for (const e of r.events) {
    const deadly = r.outcome === 'meltdown' && r.meltAt >= e.at && r.meltAt - e.at <= HOUR;
    const k = (byKind[e.kind] ??= { n: 0, deadly: 0, states: [] });
    k.n++; if (deadly) k.deadly++;
    k.states.push({ deadly, n: e.n, rods: e.rods });
    const rk = `${e.kind} (${e.role})`;
    const ro = (byRole[rk] ??= { n: 0, deadly: 0 });
    ro.n++; if (deadly) ro.deadly++;
  }
  console.log(`\nEvents (${players.join(', ')}): occurrences, followed by a meltdown within a game hour; median power and rods, deadly vs harmless`);
  for (const [k, v] of Object.entries(byKind).sort()) {
    const med = (/** @type {boolean} */ d, /** @type {'n'|'rods'} */ f) => f1(median(v.states.filter((x) => x.deadly === d).map((x) => (f === 'n' ? 100 * x.n : x.rods))));
    console.log(`  ${k.padEnd(8)} ${String(v.n).padStart(5)}  deadly ${String(v.deadly).padStart(4)}   deadly at ${med(true, 'n')}% / ${med(true, 'rods')} rods, harmless at ${med(false, 'n')}% / ${med(false, 'rods')} rods`);
    checks.push([`${k}: sometimes harmless, sometimes deadly (${v.deadly}/${v.n})`, v.deadly > 0 && v.deadly < v.n]);
  }
  for (const [k, v] of Object.entries(byRole).sort()) console.log(`    ${k.padEnd(22)} ${String(v.n).padStart(5)}  deadly ${v.deadly}`);

  // Where in the night the rule-breakers' meltdowns come: spread out, not all at one point.
  const melts = ['greedy', 'gentle'].filter((n) => all[n]).flatMap((n) => all[n]).filter((r) => r.outcome === 'meltdown');
  const hours = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const r of melts) hours[Math.min(7, Math.floor(r.meltAt / HOUR))]++;
  console.log(`\nRule-breakers' meltdowns by hour of the night: ${hours.map((h, i) => `${String(i).padStart(2, '0')}h ${h}`).join('  ')}`);
  const share = melts.length ? Math.max(...hours) / melts.length : 1;
  // Without pit starts (Easy) danger bunches in the late pit hours: a looser cap.
  const cap = overrides.startPit === 0 ? 0.4 : 0.35;
  checks.push([`danger arrives at different times: meltdowns in ${hours.filter((h) => h > 0).length} of 8 hours, the busiest ${Math.round(100 * share)}% (≤ ${100 * cap}%)`, hours.filter((h) => h > 0).length >= 5 && share <= cap]);
  // ...including early: the first three hours aren't safe (nights that start in the pit).
  const early = hours[0] + hours[1] + hours[2];
  if (overrides.startPit !== 0) checks.push([`danger can come early: ${early} of ${melts.length} meltdowns before 03:00`, early >= 0.1 * melts.length]);

  // Boredom: how much of a careful night asks something of the operator.
  if (all.cautious) {
    const c = all.cautious;
    const busy = c.reduce((a, r) => a + r.eventful, 0) / Math.max(1, c.reduce((a, r) => a + r.windows, 0));
    console.log(`Cautious nights: ${Math.round(100 * busy)}% of 10-minute stretches ask something (a correction or a lamp); longest quiet stretch, median ${f1(median(c.map((r) => r.maxQuiet)))} min`);
  }

  if (all.cautious) checks.push(['cautious: no meltdowns', all.cautious.every((r) => r.outcome !== 'meltdown')]);
  const level = Object.entries(LEVELS).find(([, L]) => L.xenonScale === (overrides.xenonScale ?? 120));
  if (level && all.human) checks.push([`${level[0]}: human scores at least ${level[1].humanFloor} (${f1(means.human.night)})`, means.human.night >= level[1].humanFloor]);
  // Deceptive: no trigger is readable from its name. For the rule-breakers, each
  // trigger should end in a meltdown sometimes, and sometimes not.
  const breakers = ['greedy', 'gentle'].filter((n) => all[n]).flatMap((n) => all[n]);
  for (const t of triggers) {
    const rows = breakers.filter((r) => r.trigger === t);
    const m = rows.filter((r) => r.outcome === 'meltdown').length;
    checks.push([`${t}: the rule-breakers melt down sometimes, not always (${m}/${rows.length})`, m > 0 && m < rows.length]);
  }
  for (const k of Object.keys(SCHEMES)) {
    for (const other of ['greedy', 'gentle', 'quitter', 'nervous']) {
      if (means.cautious && means[other]) checks.push([`${k}: cautious beats ${other}`, means.cautious[k] > means[other][k]]);
    }
    for (const [sel, never, all] of [['refuser', 'cautious', 'always'], ['greedy+r', 'greedy', 'greedy+a']]) {
      if (means[sel] && means[never] && means[all]) {
        checks.push([`${k}: refusing is a real decision (${sel} beats ${never} and ${all})`, means[sel][k] > means[never][k] && means[sel][k] > means[all][k]]);
      }
    }
  }
}

if (script) scriptReport();
if (probe) probeReport();
console.log('');
for (const [what, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
