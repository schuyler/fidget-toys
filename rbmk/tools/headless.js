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
  // In a pit, cautious aims high in the band (burns xenon faster) and lowers pressure for steam.
  // look: ticks between glances at the panel (15 = half a second, a person's reaction time).
  cautious: { look: 15, floor: 16, gmax: 0.03, kp: 0.3, kr: 0.3, scramDoubling: 12, aimHigh: 0.6, pLow: 58 },
  greedy: { look: 15, gmax: 0.06, kp: 0.3, kr: 0.3, panicDoubling: 8 },
  // The smooth rule-breaker: greedy's habits, ramping slowly enough never to trip the period protection.
  gentle: { look: 15, gmax: 0.045, kp: 0.3, kr: 0.3, panicDoubling: 8 },
  // Cautious, but refuses an urgent rise or a test when its rods are within `slack` of its floor
  // (it's in a pit: the bank is down at the rule). `always` refuses every one it can.
  refuser: { slack: 2 },
  // Cautious, but presses AZ-5 at the first warning (any lamp, or a doubling time under `doubling` s).
  quitter: { doubling: 30 },
};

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
  else if (k === 'probe') probe = Number(v);   // 1: at every upset, try the responses (below)
  else if (k === 'delay') delay = Number(v);   // physics s of reaction before a response, for probe
  else if (k.includes('.')) { const [op, key] = k.split('.'); OPS[op][key] = Number(v); }
  else overrides[k] = v.includes(',') ? v.split(',').map(Number) : Number(v);
}

const script = Boolean(overrides.script), refusing = Boolean(overrides.refuse);
if (script && !opsGiven) ops = ['cautious', 'greedy', 'gentle', 'idle', 'quitter', ...(refusing ? ['refuser', 'always', 'greedy+r', 'greedy+a'] : [])];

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
 * Keeps 16 rods in, never lets the period get short, scrams on any alarm. With
 * the bank at its floor it plays the pit as well as the rule allows: it aims
 * high in the band and trades pressure for steam.
 */
function cautious() {
  const c = OPS.cautious, floor = c.floor;
  let p = 70;
  return {
    /** @param {View} v @returns {Input} */
    think({ panel: r, order: o }) {
      if (r.dryout || r.damageLamp || r.growthRate > LN2 / c.scramDoubling) return { scram: true };
      const atFloor = r.rodsTarget <= floor + 1;
      const aim = atFloor ? o.target + c.aimHigh * o.tol : o.target;
      let target = r.rodsTarget + rodMove(r, o, c, aim);
      // The printout is late: stop withdrawing if even it says the margin is near the rule.
      if (r.printout.value < floor + 1) target = Math.max(target, Math.min(r.rodsTarget, r.rods));
      if (atFloor && r.electricMW < aim) p = Math.max(c.pLow, p - 0.25);
      else if (!atFloor || r.electricMW > o.target + o.tol / 2) p = Math.min(70, p + 0.25);
      return { rodsTarget: Math.max(floor, target), pTarget: p };
    },
  };
}

/**
 * Meets every order at any cost: no rod floor, drops pressure when out of rods. Panics into AZ-5 on fuel
 * damage, or when power runs away: the warning lit with output over the band, or a very short period.
 * Pump trips get no special care; its period controller catches the surge like any other.
 */
function greedy(c = OPS.greedy) {
  let p = 70;
  return {
    /** @param {View} v @returns {Input} */
    think({ panel: r, order: o }) {
      const runaway = r.periodAlarm && r.electricMW > o.target + o.tol;
      if (r.damageLamp || runaway || r.growthRate > LN2 / c.panicDoubling) return { scram: true };
      const target = Math.max(0, r.rodsTarget + rodMove(r, o, c));
      const short = o.target - r.electricMW > o.tol / 2, over = r.electricMW - o.target > o.tol / 2;
      if (target <= 0.5 && short) p = Math.max(55, p - 0.25);       // out of rods: more steam
      else if (over || target > 3) p = Math.min(70, p + 0.25);      // put it back when it can
      return { rodsTarget: target, pTarget: p };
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
      if (r.periodAlarm || r.pumpLamp || r.dryout || r.relief || r.damageLamp || r.growthRate > LN2 / OPS.quitter.doubling) return { scram: true };
      return base.think(v);
    },
  };
}

/** Never touches anything. */
function idle() {
  return { /** @returns {Input} */ think: () => ({}) };
}

const OPERATORS = {
  cautious, greedy, gentle: () => greedy(OPS.gentle), idle, quitter,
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

/** @param {string} name @param {number} seed */
function runShift(name, seed) {
  const g = createGame(seed, overrides);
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
  const lookGame = lookTicks * TICK * s.params.xenonScale;
  let nextLook = 0;
  while (!isOver(g) && s.clock < cap) {
    const due = glance === 'real' ? g.ticks % lookTicks === 0 : s.clock >= nextLook;
    if (due && s.status === 'running') {
      if (glance !== 'real') nextLook = s.clock + lookGame - 1e-9;
      input = op.think({ panel: readouts(s), order: sh.order, rating: sh.rating, teletype });
      teletype = [];
      if (input.scram) { rec.verdict = horizon ? scramVerdict(g, horizon) : scramVerdict(g); rec.scramRods = margin(s); rec.scramX = s.X; rec.scramN = s.n; rec.scramWhy = s.upsets.map((u) => u.kind).join('+'); }
    } else input = {};
    const ev = tick(g, input);
    teletype.push(...ev.sim, ...ev.shift);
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
        + `  out ${r.electricMW.toFixed(0).padStart(4)} MWe  rods ${r.rods.toFixed(1).padStart(4)}  ${r.pressure.toFixed(1)} bar`
        + `  Xe ${s.X.toFixed(2)}  rating ${sh.rating.toFixed(0)}`);
    }
  }
  rec.hours = s.clock / HOUR;
  if (s.status === 'meltdown') { rec.outcome = 'meltdown'; rec.cause = s.cause ?? ''; }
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

/** @type {Record<string, any[]>} */
const all = {};
for (const name of ops) {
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
if (!script) for (const name of ops) {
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
 * Candidate scores for a fixed-length shift (the scoring experiment). r.rating
 * is the rating when the shift ended; a rating sacking leaves it at 0.
 * @type {Record<string, (r: any) => number>}
 */
const SCHEMES = {
  // Hours on shift, 0 for a meltdown: what the open-ended game uses.
  hours: (r) => (r.outcome === 'meltdown' ? 0 : r.hours),
  // The rating at handover, or at a heroic AZ-5. Anything else scores nothing.
  handover: (r) => (r.outcome === 'handover' || (isScram(r) && r.verdict === 'heroic') ? r.rating : 0),
  // The rating, scaled by the share of the shift worked (a heroic AZ-5 counts as the whole shift).
  'rating×time': (r) => (r.outcome === 'meltdown' || (isScram(r) && r.verdict === 'sabotage') ? 0
    : isScram(r) && r.verdict === 'heroic' ? r.rating : r.rating * Math.min(1, r.hours / 8)),
  // Handover: the rating. Heroic: rating + 25. A sacking AZ-5: half of rating×time.
  // Sabotage: −25. Meltdown: −50. Sacked by rating: 0.
  tiered: (r) => (r.outcome === 'meltdown' ? -50 : r.outcome === 'handover' ? r.rating : r.outcome === 'sacked' ? 0
    : r.verdict === 'heroic' ? r.rating + 25 : r.verdict === 'sacked' ? 0.5 * r.rating * r.hours / 8 : -25),
};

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
      + ` refused ${rows.reduce((a, r) => a + r.refused, 0)}; mean rating at the end ${f1(rows.reduce((a, r) => a + r.rating, 0) / n)}`);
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
  if (all.cautious) checks.push(['cautious: no meltdowns', all.cautious.every((r) => r.outcome !== 'meltdown')]);
  // Deceptive: no trigger is readable from its name. For the rule-breakers, each
  // trigger should end in a meltdown sometimes, and sometimes not.
  const breakers = ['greedy', 'gentle'].filter((n) => all[n]).flatMap((n) => all[n]);
  for (const t of triggers) {
    const rows = breakers.filter((r) => r.trigger === t);
    const m = rows.filter((r) => r.outcome === 'meltdown').length;
    checks.push([`${t}: the rule-breakers melt down sometimes, not always (${m}/${rows.length})`, m > 0 && m < rows.length]);
  }
  for (const k of Object.keys(SCHEMES)) {
    for (const other of ['greedy', 'gentle', 'quitter']) {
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
