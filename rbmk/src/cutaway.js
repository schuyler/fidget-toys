// @ts-check
// The cutaway (DESIGN.md, Look): the reactor and its steam circuit as an 80s
// educational comic panel. Bold ink outlines, flat spot colors, halftone
// shading, dimmed like a wall chart under night lighting. Presentation only:
// it shows state and takes no input. Floats and Math.random are fine here.
//
// DRAFT for the look: built once as inline SVG, then update() moves rods,
// tints channels and turns the pump from a handful of values.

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
/** The fuel's color at a temperature: dull red, orange, yellow, white. @param {number} t °C */
export function fuelColor(t) {
  const stops = [[280, '#7a2a1c'], [600, '#c4502a'], [1000, '#ff8a1e'], [1400, '#ffd23a'], [2200, '#fff6d8']];
  if (t <= stops[0][0]) return /** @type {string} */ (stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    if (t <= Number(t1)) {
      const [t0, c0] = stops[i - 1];
      return mix(String(c0), String(c1), (t - Number(t0)) / (Number(t1) - Number(t0)));
    }
  }
  return /** @type {string} */ (stops[stops.length - 1][1]);
}

/**
 * Show a state on a cutaway built from cutawaySVG(). Static, for the mockup.
 * @param {SVGSVGElement} svg
 * @param {{ rods: number[], steam: number, temp: number, flow: number, power: number, meltdown?: boolean, phase?: number }} v
 */
export function showState(svg, v) {
  const q = (/** @type {string} */ s) => /** @type {NodeListOf<SVGElement>} */ (svg.querySelectorAll(s));
  q('.cw-rod').forEach((g) => g.setAttribute('transform', `translate(0 ${CORE.top + v.rods[Number(g.dataset.rod)] * H})`));
  // Boiling: the boiling line falls as steam rises; bubbles thicken.
  const boil = Math.max(0.04, Math.min(1, (v.steam - 0.02) / 0.6));
  const top = CORE.top, hh = H * boil;
  q('.cw-steam').forEach((r) => { r.setAttribute('height', String(hh)); r.setAttribute('fill-opacity', String(Math.min(1, 0.3 + v.steam * 1.4))); });
  q('.cw-bub').forEach((r) => {
    r.setAttribute('y', String(top + hh * 0.15)); r.setAttribute('height', String(hh * 0.95));
    r.setAttribute('fill', `url(#cw-b${v.steam < 0.2 ? 1 : v.steam < 0.45 ? 2 : 3})`);
    r.setAttribute('opacity', v.steam < 0.03 ? '0' : '1');
  });
  const fc = fuelColor(v.temp);
  q('.cw-pin').forEach((p) => p.setAttribute('stroke', fc));
  const glow = Math.max(0, Math.min(1, (v.temp - 350) / 1100));
  q('.cw-halo').forEach((p) => { p.setAttribute('stroke', fc); p.setAttribute('stroke-opacity', String(0.15 + 0.6 * glow)); p.setAttribute('stroke-width', String(4 + 5 * glow)); });
  q('.cw-coreglow').forEach((p) => p.setAttribute('fill-opacity', String(0.6 * glow * glow)));
  q('.cw-riser-c').forEach((p) => p.setAttribute('stroke', mix('#2f86b8', '#e6e6dc', Math.min(1, v.steam * 1.6))));
  q('.cw-flow').forEach((p) => p.setAttribute('stroke-dashoffset', String(-(v.phase ?? 0) * 7.5)));
  q('.cw-flow').forEach((p) => p.setAttribute('stroke-opacity', String(v.flow > 0.02 ? 0.6 : 0)));
  q('.cw-impeller').forEach((p) => p.setAttribute('transform', `rotate(${(v.phase ?? 0) * 40 * v.flow} 326 170)`));
  q('.cw-wire').forEach((p) => { p.setAttribute('stroke', v.power > 0.02 ? C.wire : '#5c5848'); p.setAttribute('stroke-width', String(1.2 + 1.4 * Math.min(1, v.power))); });
  if (v.meltdown) {
    q('.cw-lid').forEach((p) => p.setAttribute('transform', 'translate(18 -34) rotate(-9 134 64)'));
    q('.cw-burst').forEach((p) => p.setAttribute('opacity', '1'));
  }
}
