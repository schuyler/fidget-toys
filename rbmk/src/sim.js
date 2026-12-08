// @ts-check
// RBMK reactor simulation. Pure: no DOM, no clock, no randomness.
//
// Determinism: state is floats, and only + − × ÷, min, max and abs touch
// it (no Math.exp, log, pow), so the same inputs give bit-identical games
// in any engine. That's what lets the end screen replay a shift.
//
// Model (see DESIGN.md):
//   reactivity r, in dollars ($1 = prompt critical), from rods, xenon,
//   steam (positive: the RBMK's flaw) and fuel temperature (negative).
//   Power by one-group point kinetics with the prompt-jump approximation:
//     n = C / (1 − r),  dC/dt = λ (n − C)
//   Xenon and iodine run on the shift clock, which is sped up (xenonScale).

/**
 * @typedef {typeof DEFAULTS} Params
 *
 * @typedef {Object} State
 * @property {Params} params
 * @property {'running'|'scramming'|'shutdown'|'meltdown'} status
 * @property {null|'prompt'|'fuel'} cause      why it melted down
 * @property {number} clock       shift time, game seconds
 * @property {number} C           delayed-neutron precursors (power-like)
 * @property {number} n           power, fraction of nominal
 * @property {number} r           reactivity, dollars (as of the last step)
 * @property {number} rods        bank insertion 0..1 (fraction of the rods in)
 * @property {number} rodsTarget
 * @property {number} scramX      on scram: how far the withdrawn rods have travelled, 0..1
 * @property {number} scramFrom   bank insertion when AZ-5 was pressed
 * @property {number} P           drum pressure, bar (held at pTarget by the regulator; turbine trips push it up)
 * @property {number} pTarget     the regulator's setpoint: pNominal, not a control
 * @property {number} flowTarget  the main pumps' setting, 1 = six pumps
 * @property {number} pumpFlow    what the running pumps deliver, following flowTarget
 * @property {number} flow        flow through the core: pumpFlow less any upsets, 1 = nominal
 * @property {number} quality     power over flow, lagged like the steam: 1 at full power on six pumps. Dryout above
 *                                dryoutRatio, cavitation below cavRatio
 * @property {number} cavDose     physics s spent cavitating (decays when not); a pump trips at cavTrip
 * @property {ActiveUpset[]} upsets  plant upsets in progress
 * @property {number} alpha       steam (void) fraction
 * @property {number} Tf          fuel temperature, °C
 * @property {number} I           iodine-135, 1 = full-power equilibrium
 * @property {number} X           xenon-135, 1 = full-power equilibrium
 * @property {number} damage      fuel damage 0..1
 * @property {number} slow        slow motion: physics seconds per real second, 1 normally (as of the last advance)
 * @property {boolean} relief     relief valves open
 * @property {0|1|2} cavitation   0 none, 1 close (amber), 2 cavitating (red)
 * @property {{ value: number, at: number }} printout  the last margin printout (rods, clock)
 * @property {{ value: number, at: number } | null} printing  the one being computed
 *
 * @typedef {Object} ActiveUpset
 * @property {'pump'|'bus'|'coast'|'turbine'} kind  'turbine': a turbine trip, which raises pressure instead of cutting flow
 * @property {number} loss      share of the running pumps' flow lost at the bottom, 0..1
 * @property {number} bar       pressure rise at the top (a turbine trip; 0 otherwise)
 * @property {number} hold      physics s at the bottom
 * @property {number} t         physics s since it started
 *
 * @typedef {{ type: 'meltdown', cause: 'prompt'|'fuel' }
 *   | { type: 'shutdown' }
 *   | { type: 'upset', kind: 'pump'|'bus'|'coast'|'turbine', loss: number, cause?: 'cavitation' }
 *   | { type: 'upsetEnd', kind: 'pump'|'bus'|'coast'|'turbine' }
 *   | { type: 'relief', open: boolean }
 *   | { type: 'printout', value: number }
 *   | { type: 'dryout', on: boolean }
 *   | { type: 'cavitation', level: 0|1|2 }} SimEvent
 */

const LN2 = 0.6931471805599453;
const HOUR = 3600;

export const DEFAULTS = {
  // Plant
  nominalMW: 3200,       // thermal
  efficiency: 0.31,      // MWe per MWt
  rodCount: 60,          // rods in the bank; the margin printout counts these
  // Kinetics
  lambda: 0.08,          // delayed-neutron decay constant, 1/s (one group)
  // r at or above this is prompt critical: meltdown. Below $1 on purpose: the
  // scrams that matter peak around $0.987–0.993, and with the line just above
  // them (it was 0.995) whether they melted came down to the step size.
  promptLimit: 0.985,
  maxDt: 0.02,           // physics sub-step, s
  maxRateDt: 0.05,       // sub-step shrinks so λ·r/(1−r)·dt stays under this
  // Reactivity, dollars
  rodWorth: 12,          // the whole bank, all rods in
  xenonWorth: 6,         // xenon at full-power equilibrium (~2.5–3% Δk at an RBMK's β ≈ 0.005)
  voidWorth: 5,          // steam fraction 1.0, with a healthy margin
  // With fewer rods in, steam matters more (fewer absorbers compete for the
  // neutrons it frees up): below voidLowRods the void worth grows, to
  // (1 + voidLowGain) times as much with the bank fully out.
  voidLowRods: 15,
  voidLowGain: 4,
  dopplerWorth: 1.5,     // per 600 °C of fuel above T_ref
  tipWorth: 0.06,        // graphite displacer effect, per rod, as a fraction of its worth
  tipXenon: 3,           // ...multiplied by 1 + this × (X − 1) when xenon is above equilibrium:
                         // xenon poisons the middle of the core, pushing flux to the bottom,
                         // which is where the displacers arrive
  tipWidth: 0.3,         // the displacer effect is felt over this much of a rod's travel
  startRods: 0.5,        // bank insertion at full power, used to set the core's excess reactivity
  // Short-period warning: a lamp, and the panel's power marker turns red, when
  // the doubling time falls below this. Only a warning: there's no automatic
  // AZ-5 (it took the decision away from the player). What to do about a
  // runaway, and whether AZ-5 is safe to press, is the player's call.
  alarmDoubling: 15,     // s
  // Slow motion: as the doubling time falls from slowDoubling to slowFull, time
  // eases from full speed down to slowMin, so a person gets a few more seconds
  // near the edge. Worked out here from r, not by the interface, so two devices
  // stepping the same ticks agree. slowMin 1 turns it off.
  slowDoubling: 20,      // s
  slowFull: 10,          // s
  slowMin: 0.25,
  // Plant upsets (src/upsets.js schedules them): pump flow falls over upsetFall,
  // stays down for the upset's hold, and comes back over upsetRise (physics s).
  upsetFall: 1,
  upsetRise: 5,
  minFlow: 0.3,          // natural circulation: flow never falls below this
  // Main circulation pumps: eight, six running normally. The player sets how
  // much they deliver, from four pumps' worth to eight (1 = six), as a
  // continuous throttle; the pumps follow over pumpTau.
  flowMin: 4 / 6,
  flowMax: 8 / 6,
  pumpTau: 3,            // s
  // Cavitation: at low power little feedwater comes in, so the water back at the
  // pumps is near boiling, and too much flow flashes it at the impellers. Measured
  // on quality (power over flow): amber below cavWarn, red below cavRatio, and a
  // pump trips after cavTrip physics s of red (the dose decays as fast when not).
  cavRatio: 0.08,
  cavWarn: 0.1,
  cavTrip: 5,            // s
  cavLoss: 0.06,         // the trip: one pump, sized as upsets.js's pumpLoss is...
  cavHold: 15,           // ...for this many physics s before the standby is on line
  // Rods
  strokeTime: 8,         // s for a rod's full travel (normal drive and scram alike)
  // Steam and temperature
  alphaMax: 0.55,
  alphaN0: 0.1,          // steam rises steeply below about this power
  alphaSub: 0.05,        // subcooling offset
  alphaPerBar: 0.01,     // less steam per bar of pressure
  // Less steam per unit of flow above six pumps (more below), on top of flow
  // dividing power. A game number: through n / flow alone the pumps' whole range
  // moved the steam a third of what the pressure slider did in a pit, and a tenth
  // at full power, too little to hold a xenon pit. At 0.2, four pumps give a pit
  // about what 58 bar did (DESIGN.md, "Pumps replace pressure"). Upset losses are
  // sized to match: each makes the steam it made before this term.
  alphaPerFlow: 0.2,
  alphaTau: 2,           // s; quality follows power over flow with the same lag
  // Dryout is decided by steam quality, not the steam fraction: the fraction
  // flattens out at high power, but quality goes as power over flow, so low
  // flow at high power still dries the channels (DESIGN.md, "Pumps replace pressure").
  dryoutRatio: 1.35,     // quality above this: heat transfer collapses. Four pumps at full power
                         // dries out; the hotter fuel's Doppler then pulls power back, so it
                         // damages the fuel only if the operator pulls rods to chase the output
  dryoutSlope: 3,        // per unit of quality over
  dryoutFloor: 0.2,
  fuelRise: 600,         // °C above coolant at full power
  fuelTau: 5,            // s
  tRef: 285,             // °C: Doppler zero (coolant temperature at 70 bar)
  damageTemp: 1200,      // °C: fuel damage above this
  damageScale: 400,      // °C over the limit that doubles the damage rate
  damageTime: 20,        // s to destroy the fuel at damageTemp + damageScale
  meltTemp: 2800,        // °C: the fuel melts outright (UO2 melts near 2850 °C)
  // Pressure: held at pNominal by the regulator (the turbine controls), not the operator
  pNominal: 70,
  pTau: 3,               // s
  reliefP: 78,           // relief valves lift above this
  // Xenon (game time)
  halfLifeI: 6.57 * HOUR,
  halfLifeX: 9.14 * HOUR,
  burnout: 5,            // xenon burnout at full power, as a multiple of its decay rate
  directYield: 0.04,     // share of xenon made directly, not via iodine
  xenonScale: 120,       // game seconds per physics second (1 s = 2 game min)
  // Margin printout (game time)
  printEvery: 300,
  printDelay: 60,
};

/** @param {number} x @param {number} lo @param {number} hi */
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
/** Smoothstep: a rod's worth against its own depth (weak at the ends of travel). @param {number} x */
const sStep = (x) => x * x * (3 - 2 * x);

/** Saturation temperature, °C (linear fit to steam tables, 55–80 bar). @param {number} P */
export const tSat = (P) => 270 + (P - 55) * 1.0;

/** Equilibrium steam fraction. @param {Params} p @param {number} n @param {number} P @param {number} flow */
export function alphaEq(p, n, P, flow) {
  const m = Math.max(0, n) / flow;
  return clamp(p.alphaMax * m / (m + p.alphaN0) - p.alphaSub - p.alphaPerBar * (P - p.pNominal) - p.alphaPerFlow * (flow - 1),
    0, p.alphaMax + 0.2);
}

/** Steam quality (power over flow, 1 at full power on six pumps). @param {number} n @param {number} flow */
export const qualityEq = (n, flow) => Math.max(0, n) / flow;

/** Heat-transfer factor: 1 normally, collapsing past dryout. @param {Params} p @param {number} q quality */
export function heatTransfer(p, q) {
  return q <= p.dryoutRatio ? 1 : Math.max(p.dryoutFloor, 1 - (q - p.dryoutRatio) * p.dryoutSlope);
}

/** Equilibrium fuel temperature. @param {Params} p @param {number} n @param {number} P @param {number} flow */
export function fuelEq(p, n, P, flow) {
  return tSat(P) + p.fuelRise * Math.max(0, n) / heatTransfer(p, qualityEq(n, flow));
}

/**
 * One rod's reactivity at depth x (0 = fully out), as a fraction of its full
 * worth. Negative is absorbing. Near the top it's *positive*: the graphite
 * displacer on the rod's tip pushes water out of the bottom of the channel
 * before the absorber arrives.
 * @param {Params} p @param {number} x @param {number} [X] xenon (skews the flux)
 */
export function rodShape(p, x, X = 1) {
  const u = x / p.tipWidth;
  const tip = u < 1 ? 4 * u * (1 - u) : 0;
  return -sStep(x) + p.tipWorth * (1 + p.tipXenon * Math.max(0, X - 1)) * tip;
}

/**
 * The bank's reactivity. In normal operation rods move one after another, so
 * the bank is linear in insertion and the tip effect is negligible. On scram
 * every withdrawn rod moves at once, and their displacers all arrive together.
 * @param {State} s
 */
export function rodReactivity(s) {
  const p = s.params;
  if (s.status === 'running') return -p.rodWorth * s.rods;
  const out = 1 - s.scramFrom;
  return -p.rodWorth * (s.scramFrom - out * rodShape(p, s.scramX, s.X));
}

/** Xenon equilibrium for a steady power. @param {Params} p @param {number} n */
export function xenonEquilibrium(p, n) {
  const lx = LN2 / p.halfLifeX, sig = p.burnout * lx;
  return { I: n, X: (lx + sig) * n / (lx + sig * n) };
}

/**
 * Advance iodine and xenon by dt game seconds at power n.
 * dI/dt = λI (n − I)
 * dX/dt = (λX + σ) (g n + (1 − g) I) − λX X − σ n X
 * (normalized so both are 1 at full-power equilibrium; σ is burnout at full power)
 * @param {Params} p @param {number} I @param {number} X @param {number} n @param {number} dt
 */
export function xenonStep(p, I, X, n, dt) {
  const li = LN2 / p.halfLifeI, lx = LN2 / p.halfLifeX, sig = p.burnout * lx, g = p.directYield;
  const nn = Math.max(0, n);
  const dI = li * (nn - I);
  const dX = (lx + sig) * (g * nn + (1 - g) * I) - lx * X - sig * nn * X;
  return { I: I + dI * dt, X: Math.max(0, X + dX * dt) };
}

/** The core's built-in excess reactivity: whatever makes r = 0 at full power. @param {Params} p */
function fuelReactivity(p) {
  const a = alphaEq(p, 1, p.pNominal, 1);
  const tf = fuelEq(p, 1, p.pNominal, 1);
  return p.rodWorth * p.startRods + p.xenonWorth - p.voidWorth * a + p.dopplerWorth * (tf - p.tRef) / 600;
}

/**
 * Void worth, dollars per unit steam fraction: higher with few rods in. On
 * scram it stays where it was until the rods arrive (the tip effect covers that).
 * @param {State} s
 */
export function voidWorth(s) {
  const p = s.params;
  const inserted = s.status === 'running' ? s.rods : s.scramFrom;
  const low = Math.max(0, 1 - inserted * p.rodCount / p.voidLowRods);
  return p.voidWorth * (1 + p.voidLowGain * low);
}

/** Total reactivity, dollars. @param {State} s */
export function reactivity(s) {
  const p = s.params;
  return fuelReactivity(p) + rodReactivity(s) - p.xenonWorth * s.X + voidWorth(s) * s.alpha
    - p.dopplerWorth * (s.Tf - p.tRef) / 600;
}

/**
 * A reactor at steady state: the given power and pump flow, xenon at
 * equilibrium (unless `X` is given), rods wherever that leaves r = 0.
 * With `rodStep` (in rods, e.g. 0.25), the rods are rounded to a whole step,
 * as the controls set them, and the power is moved instead to leave r = 0.
 * At half power the power coefficient is negative but small, so an eighth of
 * a rod moves power several percent (the night starts at 461–527 MWe for
 * 500); reactivity still falls as power rises, which the bisection needs.
 * Below about 30% power the power coefficient is near zero or positive, so
 * there `balance: 'flow'` moves the pumps instead (reactivity always falls as
 * flow rises: less steam).
 * @param {Partial<Params>} [params]
 * @param {{ power?: number, flow?: number, X?: number, I?: number, rodStep?: number, balance?: 'power'|'flow' }} [start]
 * @returns {State}
 */
export function createReactor(params = {}, start = {}) {
  const p = { ...DEFAULTS, ...params };
  const n = start.power ?? 1;
  const P = p.pNominal;
  const flow = start.flow ?? 1;
  const eq = xenonEquilibrium(p, n);
  const alpha = alphaEq(p, n, P, flow);
  /** @type {State} */
  const s = {
    params: p, status: 'running', cause: null, clock: 0,
    C: n, n, r: 0, rods: 0, rodsTarget: 0, scramX: 0, scramFrom: 0,
    P, pTarget: P, flowTarget: flow, pumpFlow: flow, flow, quality: qualityEq(n, flow), cavDose: 0, cavitation: 0,
    upsets: [], alpha, Tf: fuelEq(p, n, P, flow),
    I: start.I ?? eq.I, X: start.X ?? eq.X, damage: 0, slow: 1, relief: false,
    printout: { value: 0, at: 0 }, printing: null,
  };
  // Solve r = 0 for the rods. With few rods in the void worth depends on them
  // too, so bisect: reactivity always falls as rods go in.
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) {
    s.rods = (lo + hi) / 2;
    if (reactivity(s) > 0) lo = s.rods; else hi = s.rods;
  }
  s.rods = (lo + hi) / 2;
  if (start.rodStep) {
    const step = start.rodStep / p.rodCount;
    s.rods = Math.round(s.rods / step) * step;
    if (start.balance === 'flow') {
      let a = p.flowMin, b = p.flowMax;
      for (let i = 0; i < 60; i++) {
        s.flowTarget = s.pumpFlow = s.flow = (a + b) / 2;
        setSteady(s, n);
        if (reactivity(s) > 0) a = s.flow; else b = s.flow;
      }
      s.flowTarget = s.pumpFlow = s.flow = (a + b) / 2;
      setSteady(s, n);
    } else {
      let a = n * 0.5, b = n * 1.5;
      for (let i = 0; i < 60; i++) {
        setSteady(s, (a + b) / 2);
        if (reactivity(s) > 0) a = s.n; else b = s.n;
      }
      setSteady(s, (a + b) / 2);
    }
  }
  s.rodsTarget = s.rods;
  s.r = reactivity(s);
  s.printout = { value: margin(s), at: 0 };
  return s;
}

/** Steady state at power `n`, keeping pressure, flow and xenon. @param {State} s @param {number} n */
function setSteady(s, n) {
  const p = s.params;
  s.n = n;
  s.C = n;
  s.alpha = alphaEq(p, n, s.P, s.flow);
  s.quality = qualityEq(n, s.flow);
  s.Tf = fuelEq(p, n, s.P, s.flow);
}

/** Operational reactivity margin, in rods (the true figure, not the printout). @param {State} s */
export const margin = (s) => s.rods * s.params.rodCount;

/**
 * The player's controls. Ignored once AZ-5 is pressed.
 * @param {State} s
 * @param {{ rodsTarget?: number, flowTarget?: number }} c rodsTarget in rods (0..rodCount), flowTarget 1 = six pumps
 */
export function setControls(s, c) {
  if (s.status !== 'running') return;
  if (c.rodsTarget !== undefined) s.rodsTarget = clamp(c.rodsTarget / s.params.rodCount, 0, 1);
  if (c.flowTarget !== undefined) s.flowTarget = clamp(c.flowTarget, s.params.flowMin, s.params.flowMax);
}

/** Press AZ-5: every rod drives in, and the controls lock. @param {State} s */
export function scram(s) {
  if (s.status !== 'running') return;
  s.status = 'scramming';
  s.scramFrom = s.rods;
  s.scramX = 0;
}

/**
 * A plant upset begins: main pumps trip and flow falls. Not a control: the
 * shift loop hands these over from the seed's schedule (src/upsets.js).
 * Upsets may overlap; their losses add. Ignored once the shift has ended.
 * @param {State} s @param {{ kind: 'pump'|'bus'|'coast'|'turbine', loss: number, hold: number, bar?: number }} u
 * @returns {SimEvent[]}
 */
export function startUpset(s, u) {
  if (s.status !== 'running' && s.status !== 'scramming') return [];
  s.upsets.push({ kind: u.kind, loss: u.loss, hold: u.hold, bar: u.bar ?? 0, t: 0 });
  return [{ type: 'upset', kind: u.kind, loss: u.loss }];
}

/**
 * How far down an upset has pulled the flow, 0..1 of its loss: a linear fall,
 * a hold, a linear recovery.
 * @param {Params} p @param {ActiveUpset} u
 */
export function upsetDepth(p, u) {
  if (u.t < p.upsetFall) return u.t / p.upsetFall;
  const up = u.t - p.upsetFall - u.hold;
  if (up < 0) return 1;
  return Math.max(0, 1 - up / p.upsetRise);
}

/**
 * Slow motion: physics seconds per real second, from the growth rate. Linear
 * in λr/(1−r) between the doubling times slowDoubling and slowFull (no log).
 * @param {State} s
 */
export function slowFactor(s) {
  const p = s.params;
  if (p.slowMin >= 1) return 1;
  const g = p.lambda * s.r / (1 - s.r);
  const g1 = LN2 / p.slowDoubling, g2 = LN2 / p.slowFull;
  return 1 - (1 - p.slowMin) * clamp((g - g1) / (g2 - g1), 0, 1);
}

/**
 * Advance by dt real seconds: physics time is dt slowed by slow motion,
 * worked out once from the reactivity at the start. This is what the shift
 * loop calls; `step` is the physics underneath.
 * @param {State} s @param {number} dt
 * @returns {SimEvent[]}
 */
export function advance(s, dt) {
  if (s.status !== 'running' && s.status !== 'scramming') return [];
  s.slow = slowFactor(s);
  return step(s, dt * s.slow);
}

/**
 * Advance the physics by dt seconds (slow motion is `advance`'s job; the
 * shift clock advances dt × xenonScale). Returns what happened.
 * @param {State} s @param {number} dt
 * @returns {SimEvent[]}
 */
export function step(s, dt) {
  /** @type {SimEvent[]} */
  const events = [];
  let left = dt;
  while (left > 1e-12 && (s.status === 'running' || s.status === 'scramming')) {
    const rate = Math.abs(s.params.lambda * s.r / (1 - s.r));
    let h = Math.min(left, s.params.maxDt);
    if (rate * h > s.params.maxRateDt) h = s.params.maxRateDt / rate;
    substep(s, h, events);
    left -= h;
  }
  return events;
}

/** @param {State} s @param {number} h @param {SimEvent[]} events */
function substep(s, h, events) {
  const p = s.params;
  const travel = h / p.strokeTime;

  // Rods
  if (s.status === 'running') {
    const d = s.rodsTarget - s.rods;
    s.rods += clamp(d, -travel, travel);
  } else {
    s.scramX = Math.min(1, s.scramX + travel);
  }

  // Pump flow: the pumps follow their setting, and upsets in progress take a
  // share of what they deliver.
  s.pumpFlow += (s.flowTarget - s.pumpFlow) * Math.min(1, h / p.pumpTau);
  let bump = 0, lost = 0;
  if (s.upsets.length) {
    for (const u of s.upsets) { u.t += h; const d = upsetDepth(p, u); lost += u.loss * d; bump += u.bar * d; }
    for (const u of s.upsets) {
      if (u.t >= p.upsetFall + u.hold + p.upsetRise) events.push({ type: 'upsetEnd', kind: u.kind });
    }
    s.upsets = s.upsets.filter((u) => u.t < p.upsetFall + u.hold + p.upsetRise);
  }
  s.flow = Math.max(p.minFlow, s.pumpFlow * (1 - lost));

  // Pressure, steam, quality, fuel temperature (first-order lags). A turbine
  // trip shuts the steam in: pressure rises past the regulator's setpoint.
  s.P += (s.pTarget + bump - s.P) * Math.min(1, h / p.pTau);
  s.alpha += (alphaEq(p, s.n, s.P, s.flow) - s.alpha) * Math.min(1, h / p.alphaTau);
  const wasDry = s.quality > p.dryoutRatio;
  s.quality += (qualityEq(s.n, s.flow) - s.quality) * Math.min(1, h / p.alphaTau);
  const dry = s.quality > p.dryoutRatio;
  if (dry !== wasDry) events.push({ type: 'dryout', on: dry });
  // Heat in from fission, out to the coolant. A power spike heats the fuel
  // faster than it can cool, however brief.
  const heatIn = p.fuelRise * Math.max(0, s.n);
  const heatOut = (s.Tf - tSat(s.P)) * heatTransfer(p, s.quality);
  s.Tf += (heatIn - heatOut) * h / p.fuelTau;

  // Xenon, on the shift clock
  const gh = h * p.xenonScale;
  const xe = xenonStep(p, s.I, s.X, s.n, gh);
  s.I = xe.I; s.X = xe.X;
  s.clock += gh;

  // Power: prompt jump to the new reactivity, then precursors follow
  s.r = reactivity(s);
  if (s.r >= p.promptLimit) return melt(s, 'prompt', events);
  s.n = s.C / (1 - s.r);
  s.C += p.lambda * (s.n - s.C) * h;

  // Fuel damage
  if (s.Tf >= p.meltTemp) return melt(s, 'fuel', events);
  if (s.Tf > p.damageTemp) {
    s.damage += (1 + (s.Tf - p.damageTemp) / p.damageScale) / 2 * h / p.damageTime;
    if (s.damage >= 1) return melt(s, 'fuel', events);
  }

  // Relief valves (only a turbine trip lifts them: the operator doesn't set pressure)
  const open = s.P > p.reliefP;
  if (open !== s.relief) { s.relief = open; events.push({ type: 'relief', open }); }

  // Cavitation, while the operator has the pumps (not once AZ-5 is pressed:
  // power falling away isn't the pumps' fault). Decided by state alone, so two
  // devices agree on the trip.
  if (s.status === 'running') {
    /** @type {0|1|2} */
    const cav = s.quality < p.cavRatio ? 2 : s.quality < p.cavWarn ? 1 : 0;
    if (cav !== s.cavitation) { s.cavitation = cav; events.push({ type: 'cavitation', level: cav }); }
    s.cavDose = cav === 2 ? s.cavDose + h : Math.max(0, s.cavDose - h);
    if (s.cavDose >= p.cavTrip) {
      s.cavDose = 0;
      for (const e of startUpset(s, { kind: 'pump', loss: p.cavLoss, hold: p.cavHold })) events.push(e.type === 'upset' ? { ...e, cause: 'cavitation' } : e);
    }
  } else if (s.cavitation) {
    s.cavitation = 0;
    events.push({ type: 'cavitation', level: 0 });
  }

  // Margin printout: started every printEvery, delivered printDelay later,
  // showing the margin from when it started.
  if (s.printing && s.clock >= s.printing.at + p.printDelay) {
    s.printout = s.printing;
    s.printing = null;
    events.push({ type: 'printout', value: s.printout.value });
  }
  if (!s.printing && s.clock >= s.printout.at + p.printEvery) {
    s.printing = { value: margin(s), at: s.clock };
  }

  // A completed scram ends the shift as soon as the outcome is settled: every
  // rod in, reactivity negative (power can only fall) and the fuel cooling
  // (it can't reach damage any more). Waiting for power to fall to 1% took
  // ~35 real seconds of nothing.
  if (s.status === 'scramming' && s.scramX >= 1 && s.r < 0 && heatIn <= heatOut) {
    s.status = 'shutdown';
    events.push({ type: 'shutdown' });
  }
}

/** @param {State} s @param {'prompt'|'fuel'} cause @param {SimEvent[]} events */
function melt(s, cause, events) {
  s.status = 'meltdown';
  s.cause = cause;
  events.push({ type: 'meltdown', cause });
}

/**
 * What the instruments show. Leaves out what the operator can't see
 * (xenon, iodine, reactivity, the true margin).
 * @param {State} s
 */
export function readouts(s) {
  const p = s.params;
  const thermal = Math.max(0, s.n) * p.nominalMW;
  return {
    status: s.status,
    clock: s.clock,
    thermalMW: thermal,
    electricMW: thermal * p.efficiency,
    coreTemp: s.Tf,
    steam: s.alpha,
    pressure: s.P,
    /** The pumps' setting, 1 = six pumps. */
    flowTarget: s.flowTarget,
    rods: s.status === 'running' ? s.rods * p.rodCount : p.rodCount * (s.scramFrom + (1 - s.scramFrom) * s.scramX),
    rodsTarget: s.rodsTarget * p.rodCount,
    /** Power's growth rate, 1/s. Doubling time is ln 2 / this (presentation does the log). */
    growthRate: s.status === 'meltdown' ? Infinity : p.lambda * s.r / (1 - s.r),
    printout: s.printout,
    /** Steam quality, power over flow (1 = full power on six pumps): dryout above dryoutRatio, cavitation below cavRatio. */
    quality: s.quality,
    dryout: s.quality > p.dryoutRatio,
    /** 0 none, 1 close to cavitating (amber), 2 cavitating (red). */
    cavitation: s.cavitation,
    damageLamp: s.damage > 0,
    relief: s.relief,
    /** Short-period warning: the doubling time is under alarmDoubling (compared as a growth rate, no log). */
    periodAlarm: s.status === 'running' && p.lambda * s.r / (1 - s.r) > LN2 / p.alarmDoubling,
    /** Slow motion: 1 at full speed, down to slowMin near the edge. */
    slow: s.slow,
    /** Flow through the core, 1 = six pumps: the pumps' setting less any trips. */
    flow: s.flow,
    /** A pump has tripped (an upset is in progress). */
    pumpLamp: s.upsets.some((u) => u.kind !== 'turbine'),
  };
}

/** A copy of the state, for replay. @param {State} s @returns {State} */
export function snapshot(s) {
  return {
    ...s, upsets: s.upsets.map((u) => ({ ...u })), printout: { ...s.printout }, printing: s.printing && { ...s.printing },
  };
}
