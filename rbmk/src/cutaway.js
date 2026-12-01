// @ts-check
// The cutaway (DESIGN.md, Look): the reactor and its steam circuit as an 80s
// educational comic panel. Bold ink outlines, flat spot colors, halftone
// shading, dimmed like a wall chart under night lighting. Presentation only:
// it shows state and takes no input. Floats and Math.random are fine here.
//
// Built once as inline SVG (cutawaySVG); createCutaway's update() then moves
// the rods, tints the channels and turns the pump from cutawayView(state).

const NS = 'http://www.w3.org/2000/svg';

// Spot colors, pre-dimmed (no CSS filter: it would repaint the whole panel).
const C = {
  paper: '#b9b096', ink: '#15140f',
  graphite: '#6d6b63', graphiteLt: '#9d998b', concrete: '#8f8a78',
  water: '#2f86b8', waterDk: '#1f5f87', steam: '#e6e6dc',
  absorber: '#26241f', pump: '#c2482c', drum: '#a8a596', turbine: '#9a9c8e',
  wire: '#e8b13a',
};

// Geometry, in viewBox units (500 × 200).
const W = 500, HGT = 200;
const CORE = { x0: 44, x1: 224, top: 72, bot: 158 };
const CH = 13;                                   // channels across the core
const PITCH = (CORE.x1 - CORE.x0) / CH;
const CW = 8.6;                                  // channel width
const H = CORE.bot - CORE.top;
const GAP = 0.18 * H, DISP = 0.64 * H;           // telescopic link, graphite displacer
/** Rod channels (odd slots) and the order the rods go in, left to right. */
const ROD_SLOTS = [1, 3, 5, 7, 9, 11];
const FUEL_SLOTS = [0, 2, 4, 6, 8, 10, 12];
/** Which drawn rod each tenth of the bank is: the first 10 rods in go in at slot 3, etc. */
const ROD_ORDER = [2, 4, 0, 5, 1, 3];
const cx = (/** @type {number} */ i) => CORE.x0 + PITCH * (i + 0.5);

/** @param {string} tag @param {Record<string, string | number>} [a] @param {string} [inner] */
function el(tag, a = {}, inner = '') {
  return `<${tag} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}>${inner}</${tag}>`;
}

/** A pipe: a thick ink casing, a colored bore, and a dashed stream that moves with the flow. */
function pipe(/** @type {string} */ d, /** @type {string} */ color, /** @type {string} */ cls, w = 6) {
  return el('path', { d, fill: 'none', stroke: C.ink, 'stroke-width': w + 2.4, 'stroke-linejoin': 'round' })
    + el('path', { d, fill: 'none', stroke: color, 'stroke-width': w, 'stroke-linejoin': 'round' })
    + el('path', { d, fill: 'none', stroke: '#fff', 'stroke-opacity': 0.55, 'stroke-width': 1.3, 'stroke-dasharray': '2.5 5', 'stroke-linecap': 'round', class: `cw-flow ${cls}` });
}

/** The SVG markup, built once. */
export function cutawaySVG() {
  const defs = [
    // Halftone: comic-print dots, light and heavy.
    el('pattern', { id: 'cw-ht', width: 3, height: 3, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      el('circle', { cx: 1.5, cy: 1.5, r: 0.6, fill: C.ink, 'fill-opacity': 0.45 })),
    el('pattern', { id: 'cw-ht2', width: 3, height: 3, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      el('circle', { cx: 1.5, cy: 1.5, r: 1.05, fill: C.ink, 'fill-opacity': 0.5 })),
    // Cross-hatching for the displacer's graphite and the lid.
    el('pattern', { id: 'cw-hatch', width: 3, height: 3, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      el('line', { x1: 0, y1: 0, x2: 0, y2: 3, stroke: C.ink, 'stroke-width': 0.7, 'stroke-opacity': 0.5 })),
    // Steam: pale at the top of a channel, fading out at the boiling line.
    el('linearGradient', { id: 'cw-steam', x1: 0, y1: 0, x2: 0, y2: 1 },
      el('stop', { offset: 0, 'stop-color': C.steam, 'stop-opacity': 1 }) + el('stop', { offset: 1, 'stop-color': C.steam, 'stop-opacity': 0.15 })),
    // Bubbles, three densities, rising (patternTransform moves them).
    ...[['cw-b1', 12, 1.3], ['cw-b2', 8, 1.6], ['cw-b3', 5.5, 1.9]].map(([id, s, r]) => el('pattern', {
      id, width: CW, height: s, patternUnits: 'userSpaceOnUse', class: 'cw-bubbles',
    }, el('circle', { cx: CW * 0.28, cy: Number(s) * 0.3, r, fill: '#fff', stroke: C.waterDk, 'stroke-width': 0.6 })
      + el('circle', { cx: CW * 0.72, cy: Number(s) * 0.8, r: Number(r) * 0.8, fill: '#fff', stroke: C.waterDk, 'stroke-width': 0.6 }))),
    el('clipPath', { id: 'cw-fuel' }, FUEL_SLOTS.map((i) => el('rect', { x: cx(i) - CW / 2, y: CORE.top, width: CW, height: H })).join('')),
    el('clipPath', { id: 'cw-rodclip' }, ROD_SLOTS.map((i) => el('rect', { x: cx(i) - CW / 2, y: CORE.top, width: CW, height: H })).join('')),
  ].join('');

  const parts = [];
  // The wall chart: paper, a printed frame.
  parts.push(el('rect', { x: 1, y: 1, width: W - 2, height: HGT - 2, rx: 3, fill: C.paper, stroke: C.ink, 'stroke-width': 2 }));

  // The concrete vault around the core.
  parts.push(el('path', { d: `M18 46 V188 H250 V46 H238 V176 H30 V46 Z`, fill: C.concrete, stroke: C.ink, 'stroke-width': 1.8, 'stroke-linejoin': 'round' }));
  parts.push(el('path', { d: `M18 46 V188 H250 V46 H238 V176 H30 V46 Z`, fill: 'url(#cw-ht)' }));

  // Pipes behind the vault's front: feedwater, downcomer, pump to the lower header.
  // Downcomer: drum → pump.
  parts.push(pipe('M326 50 V158', C.water, 'cw-f-down'));
  // Pump → lower header under the core.
  parts.push(pipe('M314 170 H258 V182 H36', C.water, 'cw-f-low'));
  // Distribution stubs up into the core's bottom.
  parts.push(el('path', { d: FUEL_SLOTS.map((i) => `M${cx(i)} 182 V166`).join(' '), stroke: C.ink, 'stroke-width': 3.2 })
    + el('path', { d: FUEL_SLOTS.map((i) => `M${cx(i)} 181 V166`).join(' '), stroke: C.water, 'stroke-width': 1.6 }));
  // Risers: the channel tops gather into one steam-water line to the drum.
  parts.push(el('path', { d: FUEL_SLOTS.map((i) => `M${cx(i)} 56 V40`).join(' '), stroke: C.ink, 'stroke-width': 3.2 })
    + el('path', { d: FUEL_SLOTS.map((i) => `M${cx(i)} 56 V41`).join(' '), stroke: '#a9cfe0', 'stroke-width': 1.6, class: 'cw-riser-c' }));
  parts.push(pipe(`M${cx(0)} 38 H262 Q270 38 270 32`, '#a9cfe0', 'cw-f-rise cw-riser-c'));
  // Steam line: drum → turbine.
  parts.push(pipe('M366 24 H392', C.steam, 'cw-f-steam'));
  // Feedwater: condenser → feed pump → downcomer.
  parts.push(pipe('M420 96 V124 H330', C.water, 'cw-f-feed', 4.5));

  // The graphite stack.
  parts.push(el('rect', { x: CORE.x0, y: CORE.top, width: CORE.x1 - CORE.x0, height: H, fill: C.graphite, stroke: C.ink, 'stroke-width': 2 }));
  parts.push(el('rect', { x: CORE.x0, y: CORE.top, width: CORE.x1 - CORE.x0, height: H, fill: 'url(#cw-ht)' }));
  // Heat glow on the graphite around the fuel (opacity with temperature).
  parts.push(el('rect', { x: CORE.x0, y: CORE.top, width: CORE.x1 - CORE.x0, height: H, fill: '#ff5a1e', 'fill-opacity': 0, class: 'cw-coreglow' }));

  const pins = FUEL_SLOTS.map((i) => `M${cx(i)} ${CORE.top + 3} V${CORE.bot - 3}`).join(' ');
  // Fuel channels: water, steam from the boiling line up, bubbles, the fuel pin.
  for (const i of FUEL_SLOTS) parts.push(el('rect', { x: cx(i) - CW / 2, y: CORE.top, width: CW, height: H, fill: C.water }));
  parts.push(el('path', { d: pins, stroke: '#ff7a2a', 'stroke-width': 7, 'stroke-opacity': 0.35, 'clip-path': 'url(#cw-fuel)', class: 'cw-halo' }));
  parts.push(el('g', { 'clip-path': 'url(#cw-fuel)' },
    el('rect', { x: CORE.x0, y: CORE.top, width: CORE.x1 - CORE.x0, height: H * 0.5, fill: 'url(#cw-steam)', class: 'cw-steam' })
    + FUEL_SLOTS.map((i) => el('rect', { x: cx(i) - CW / 2, y: CORE.top, width: CW, height: H * 0.5, fill: 'url(#cw-b2)', class: 'cw-bub' })).join('')));
  parts.push(el('path', { d: pins, stroke: C.ink, 'stroke-width': 3.6 }));
  parts.push(el('path', { d: pins, stroke: '#c4502a', 'stroke-width': 2, class: 'cw-pin' }));
  for (const i of FUEL_SLOTS) parts.push(el('rect', { x: cx(i) - CW / 2, y: CORE.top, width: CW, height: H, fill: 'none', stroke: C.ink, 'stroke-width': 1.3 }));

  // Rod channels: water, and each rod's absorber, link and graphite displacer.
  for (const i of ROD_SLOTS) parts.push(el('rect', { x: cx(i) - CW / 2, y: CORE.top, width: CW, height: H, fill: C.water }));
  const rods = ROD_SLOTS.map((i, k) => {
    const x = cx(i) - CW / 2 + 1;
    const w = CW - 2;
    return el('g', { class: `cw-rod`, 'data-rod': k, transform: `translate(0 ${CORE.top})` },
      // absorber (boron carbide), above the link
      el('rect', { x, y: -H, width: w, height: H, fill: C.absorber, stroke: C.ink, 'stroke-width': 0.8 })
      + el('line', { x1: x + 1.4, y1: -H, x2: x + 1.4, y2: -1, stroke: '#6a675d', 'stroke-width': 0.8 })
      // the telescopic link
      + el('line', { x1: x + w / 2, y1: 0, x2: x + w / 2, y2: GAP, stroke: C.ink, 'stroke-width': 1.2 })
      // the graphite displacer
      + el('rect', { x, y: GAP, width: w, height: DISP, fill: C.graphiteLt, stroke: C.ink, 'stroke-width': 0.8 })
      + el('rect', { x, y: GAP, width: w, height: DISP, fill: 'url(#cw-hatch)' }));
  }).join('');
  parts.push(el('g', { 'clip-path': 'url(#cw-rodclip)' }, rods));
  for (const i of ROD_SLOTS) parts.push(el('rect', { x: cx(i) - CW / 2, y: CORE.top, width: CW, height: H, fill: 'none', stroke: C.ink, 'stroke-width': 1.3 }));

  // Lower plate.
  parts.push(el('rect', { x: 32, y: CORE.bot, width: 204, height: 9, fill: C.concrete, stroke: C.ink, 'stroke-width': 1.8 }));
  parts.push(el('rect', { x: 32, y: CORE.bot, width: 204, height: 9, fill: 'url(#cw-hatch)' }));

  // Meltdown: steam bursting out where the lid was, and the core's glare.
  parts.push(el('g', { class: 'cw-burst', opacity: 0 },
    el('path', { d: 'M60 70 C40 50 60 30 80 40 C85 15 120 15 125 35 C140 12 175 18 172 40 C195 30 215 50 205 70 Z', fill: C.steam, stroke: C.ink, 'stroke-width': 2 })
    + el('path', { d: 'M60 70 C40 50 60 30 80 40 C85 15 120 15 125 35 C140 12 175 18 172 40 C195 30 215 50 205 70 Z', fill: 'url(#cw-ht)' })));

  // The lid ("Elena", the upper plate) with the rod drives on it. It lifts on a meltdown.
  const drives = ROD_SLOTS.map((i) => el('rect', { x: cx(i) - 3.2, y: 44, width: 6.4, height: 12, fill: '#5a5850', stroke: C.ink, 'stroke-width': 1.1 })).join('');
  parts.push(el('g', { class: 'cw-lid' },
    drives
    + el('rect', { x: 32, y: 56, width: 204, height: 16, fill: '#8a8e86', stroke: C.ink, 'stroke-width': 2 })
    + el('rect', { x: 32, y: 56, width: 204, height: 16, fill: 'url(#cw-hatch)' })
    + el('rect', { x: 32, y: 66, width: 204, height: 6, fill: 'url(#cw-ht2)' })));

  // Steam drum: water below the level, steam above, halftone underside.
  parts.push(el('rect', { x: 262, y: 12, width: 108, height: 38, rx: 19, fill: C.drum, stroke: C.ink, 'stroke-width': 2 }));
  parts.push(el('path', { d: 'M265 33 H367 A18 18 0 0 1 351 48 H281 A18 18 0 0 1 265 33 Z', fill: C.water }));
  parts.push(el('path', { d: 'M262 38 H370 A19 19 0 0 1 351 50 H281 A19 19 0 0 1 262 38 Z', fill: 'url(#cw-ht2)' }));
  parts.push(el('rect', { x: 262, y: 12, width: 108, height: 38, rx: 19, fill: 'none', stroke: C.ink, 'stroke-width': 2 }));

  // Main circulation pump, its impeller turning with the flow.
  parts.push(el('circle', { cx: 326, cy: 170, r: 14, fill: C.pump, stroke: C.ink, 'stroke-width': 2 }));
  parts.push(el('path', { d: 'M326 170 m0 0 a14 14 0 0 0 10 -10 A14 14 0 0 1 340 170 Z', fill: 'url(#cw-ht2)', transform: 'rotate(90 326 170)' }));
  parts.push(el('g', { class: 'cw-impeller', transform: 'rotate(0 326 170)' },
    el('path', { d: 'M326 170 L326 159 M326 170 L335.5 175.5 M326 170 L316.5 175.5', stroke: C.ink, 'stroke-width': 2.4, 'stroke-linecap': 'round' })
    + el('circle', { cx: 326, cy: 170, r: 2.5, fill: C.ink })));
  // Feed pump, small.
  parts.push(el('circle', { cx: 376, cy: 124, r: 6.5, fill: C.pump, stroke: C.ink, 'stroke-width': 1.6 }));

  // Turbine: a cone of blades, widening as the steam expands.
  parts.push(el('path', { d: 'M392 14 L440 4 V60 L392 44 Z', fill: C.turbine, stroke: C.ink, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  parts.push(el('path', { d: 'M392 34 L440 34 V60 L392 44 Z', fill: 'url(#cw-ht2)' }));
  parts.push(el('path', { d: 'M404 12 V46 M416 9 V50 M428 7 V55', stroke: C.ink, 'stroke-width': 1.2 }));
  // Condenser under it.
  parts.push(el('path', { d: 'M400 62 H440 V88 Q440 96 432 96 H408 Q400 96 400 88 Z', fill: '#6f9fb4', stroke: C.ink, 'stroke-width': 1.8 }));
  parts.push(el('path', { d: 'M400 80 H440 V88 Q440 96 432 96 H408 Q400 96 400 88 Z', fill: 'url(#cw-ht)' }));
  // Shaft and generator.
  parts.push(el('path', { d: 'M440 32 H450', stroke: C.ink, 'stroke-width': 3 }));
  parts.push(el('rect', { x: 450, y: 20, width: 22, height: 24, rx: 3, fill: '#b0703a', stroke: C.ink, 'stroke-width': 2 }));
  parts.push(el('rect', { x: 450, y: 34, width: 22, height: 10, fill: 'url(#cw-ht2)' }));
  // The line out to the grid: one wire up to a pylon, glowing with output.
  parts.push(el('path', { d: 'M461 20 V12 H486', fill: 'none', stroke: C.ink, 'stroke-width': 3.4, 'stroke-linejoin': 'round' }));
  parts.push(el('path', { d: 'M461 20 V12 H486', fill: 'none', stroke: C.wire, 'stroke-width': 1.6, 'stroke-linejoin': 'round', class: 'cw-wire' }));
  parts.push(el('path', { d: 'M486 6 L480 60 M486 6 L492 60 M482 40 H490 M483.5 26 H488.5 M478 12 H494', fill: 'none', stroke: C.ink, 'stroke-width': 1.6, 'stroke-linecap': 'round' }));
  parts.push(el('path', { d: 'M494 12 Q497 14 499 13', fill: 'none', stroke: C.ink, 'stroke-width': 1.2 }));

  // Ground line across the chart.
  parts.push(el('path', { d: 'M250 188 H498', stroke: C.ink, 'stroke-width': 1.8 }));
  parts.push(el('rect', { x: 250, y: 188, width: 248, height: 10, fill: 'url(#cw-ht)' }));

  return `<svg class="cutaway" viewBox="0 0 ${W} ${HGT}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" xmlns="${NS}"><defs>${defs}</defs>${parts.join('')}</svg>`;
}

/**
 * How far in each of the six drawn rods is, 0..1, from the bank. Running,
 * they go in one after another (some fully in, one moving); on a scram, the
 * withdrawn ones all move together, as the 60 do.
 * @param {number} rods rods in, 0..60 @param {{ scramFrom?: number, scramX?: number, scramming?: boolean }} [scram]
 * @returns {number[]} indexed by drawn rod, left to right
 */
export function drawnRods(rods, scram = {}) {
  const base = (/** @type {number} */ r) => {
    const out = [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 6; k++) out[ROD_ORDER[k]] = Math.max(0, Math.min(1, r / 10 - k));
    return out;
  };
  if (!scram.scramming) return base(rods);
  const from = base(60 * (scram.scramFrom ?? 0)), x = scram.scramX ?? 0;
  return from.map((v) => v + (1 - v) * x);
}

/** Linear blend of two #rrggbb colors. @param {string} a @param {string} b @param {number} t */
function mix(a, b, t) {
  const p = (/** @type {string} */ c, /** @type {number} */ i) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, '0')).join('')}`;
}
/** @type {[number, string][]} °C and the fuel's color there */
const FUEL_STOPS = [[280, '#7a2a1c'], [600, '#c4502a'], [1000, '#ff8a1e'], [1400, '#ffd23a'], [2200, '#fff6d8']];
/** The fuel's color at a temperature: dull red, orange, yellow, white. @param {number} t °C */
export function fuelColor(t) {
  if (t <= FUEL_STOPS[0][0]) return FUEL_STOPS[0][1];
  for (let i = 1; i < FUEL_STOPS.length; i++) {
    const [t1, c1] = FUEL_STOPS[i];
    if (t <= t1) {
      const [t0, c0] = FUEL_STOPS[i - 1];
      return mix(c0, c1, (t - t0) / (t1 - t0));
    }
  }
  return FUEL_STOPS[FUEL_STOPS.length - 1][1];
}

/**
 * What the cutaway shows, from the reactor's state. Running, the bank is
 * s.rods; after AZ-5, the rods that were out travel together (scramX).
 * @param {import('./sim.js').State} s
 * @returns {View}
 */
export function cutawayView(s) {
  const p = s.params;
  const scrammed = s.status !== 'running' && s.scramX > 0;
  return {
    rods: drawnRods(s.rods * p.rodCount, { scramming: scrammed, scramFrom: s.scramFrom, scramX: s.scramX }),
    steam: s.alpha,
    temp: s.Tf,
    flow: s.flow,
    power: Math.max(0, s.n),
    meltdown: s.status === 'meltdown',
  };
}
/** @typedef {{ rods: number[], steam: number, temp: number, flow: number, power: number, meltdown: boolean }} View */

/** Bubble pattern tiles' heights, by density (cw-b1..3). */
const BUBBLE_TILE = [12, 8, 5.5];

/**
 * Build the cutaway inside `host` and return its updater. update() runs every
 * frame: it changes an attribute only when its (rounded) value changes, as
 * seg7.js does, and does nothing while the cutaway is off screen (scrolled
 * away, or hidden in the sideways layout). The pipes' dashes, the pump and the
 * bubbles move with real time; with reduced motion they hold still.
 * @param {HTMLElement} host
 */
export function createCutaway(host) {
  host.innerHTML = cutawaySVG();
  const svg = /** @type {SVGSVGElement} */ (host.querySelector('svg'));
  const all = (/** @type {string} */ q) => /** @type {SVGElement[]} */ (Array.from(svg.querySelectorAll(q)));
  const one = (/** @type {string} */ q) => /** @type {SVGElement} */ (svg.querySelector(q));
  const rods = all('.cw-rod').sort((a, b) => Number(a.dataset.rod) - Number(b.dataset.rod));
  const steam = one('.cw-steam'), bubbles = all('.cw-bub'), patterns = all('.cw-bubbles');
  const pin = one('.cw-pin'), halo = one('.cw-halo'), coreGlow = one('.cw-coreglow');
  const risers = all('.cw-riser-c'), flows = all('.cw-flow'), impeller = one('.cw-impeller'), wire = one('.cw-wire');

  /** @type {WeakMap<Element, Record<string, string>>} */
  const shown = new WeakMap();
  /** @param {Element} node @param {string} name @param {string} value */
  const set = (node, name, value) => {
    let m = shown.get(node);
    if (!m) shown.set(node, m = {});
    if (m[name] === value) return;
    m[name] = value;
    node.setAttribute(name, value);
  };
  /** @param {Element[]} nodes @param {string} name @param {string} value */
  const setAll = (nodes, name, value) => { for (const n of nodes) set(n, name, value); };
  const f1 = (/** @type {number} */ x) => x.toFixed(1);
  const f2 = (/** @type {number} */ x) => x.toFixed(2);

  let visible = true;
  if (typeof IntersectionObserver !== 'undefined') {
    new IntersectionObserver((e) => { visible = e[e.length - 1].isIntersecting; }).observe(host);
  }
  const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)');
  let phase = 0, rise = 0, last = 0, lastMove = 0;

  return {
    svg,
    /**
     * @param {View} v
     * @param {number} now ms (performance.now)
     * @param {boolean} [moving] false while paused or over: the flow stops moving
     */
    update(v, now, moving = true) {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      // The lid is a CSS transition, so it plays out after the last frame.
      svg.classList.toggle('melt', v.meltdown);
      if (!visible) return;
      // The motion steps at about 30 Hz: half the repaints, and it still reads as flowing.
      const animate = moving && !(still && still.matches);
      if (animate) {
        phase = (phase + dt * 12 * v.flow) % 1500;
        rise = (rise + dt * (4 + 10 * Math.min(1, v.steam * 2))) % 1320;
      }
      const tick = animate && now - lastMove >= 30;
      if (tick) lastMove = now;

      v.rods.forEach((x, k) => set(rods[k], 'transform', `translate(0 ${f1(CORE.top + x * H)})`));

      // Boiling: the boiling line falls as steam rises, the steam above it
      // thickens, and the bubbles crowd closer and grow.
      const hh = H * Math.max(0.04, Math.min(1, (v.steam - 0.02) / 0.6));
      set(steam, 'height', f1(hh));
      set(steam, 'fill-opacity', f2(Math.min(1, 0.3 + v.steam * 1.4)));
      const density = v.steam < 0.2 ? 0 : v.steam < 0.45 ? 1 : 2;
      for (const b of bubbles) {
        set(b, 'y', f1(CORE.top + hh * 0.15));
        set(b, 'height', f1(hh * 0.95));
        set(b, 'fill', `url(#cw-b${density + 1})`);
        set(b, 'opacity', v.steam < 0.03 ? '0' : '1');
      }
      if (tick) set(patterns[density], 'patternTransform', `translate(0 ${f1(-(rise % BUBBLE_TILE[density]))})`);

      // Fuel: dull red to white with temperature, a halo, and the graphite glowing.
      const t = Math.round(v.temp / 5) * 5;
      const fc = fuelColor(t);
      const glow = Math.max(0, Math.min(1, (t - 350) / 1100));
      set(pin, 'stroke', fc);
      set(halo, 'stroke', fc);
      set(halo, 'stroke-opacity', f2(0.15 + 0.6 * glow));
      set(halo, 'stroke-width', f1(4 + 5 * glow));
      set(coreGlow, 'fill-opacity', f2(0.6 * glow * glow));
      setAll(risers, 'stroke', mix('#2f86b8', '#e6e6dc', Math.round(Math.min(1, v.steam * 1.6) * 20) / 20));

      // Flow: the dashes in the pipes and the pump's impeller, at the pumps' speed.
      if (tick) {
        setAll(flows, 'stroke-dashoffset', f1(-phase));
        set(impeller, 'transform', `rotate(${Math.round(phase * 8) % 360} 326 170)`);
      }
      setAll(flows, 'stroke-opacity', v.flow > 0.02 ? '0.55' : '0');

      // The line out to the grid, live with output.
      set(wire, 'stroke', v.power > 0.02 ? C.wire : '#5c5848');
      set(wire, 'stroke-width', f1(1.2 + 1.4 * Math.min(1, v.power)));
    },
  };
}
