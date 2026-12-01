// @ts-check
// Seven-segment counters, drawn as inline SVG: lit segments in currentColor,
// unlit ones as faint "ghost" segments, the way an LED window looks with the
// power on. Presentation only. A counter's text has a fixed number of
// characters (pad with spaces, which draw as unlit digits), so it never
// changes width.

/** @param {number} y */
const H = (y) => `1.7,${y} 2.7,${y - 1} 9.3,${y - 1} 10.3,${y} 9.3,${y + 1} 2.7,${y + 1}`;
/** @param {number} x @param {number} y1 @param {number} y2 */
const V = (x, y1, y2) => `${x},${y1} ${x + 1},${y1 + 1} ${x + 1},${y2 - 1} ${x},${y2} ${x - 1},${y2 - 1} ${x - 1},${y1 + 1}`;
/** The seven segments, a–g, in a 12 × 20 cell. */
const SEGMENTS = /** @type {const} */ ([
  ['a', H(1.2)], ['b', V(10.8, 1.6, 9.6)], ['c', V(10.8, 10.4, 18.4)], ['d', H(18.8)],
  ['e', V(1.2, 10.4, 18.4)], ['f', V(1.2, 1.6, 9.6)], ['g', H(10)],
]);
/** Which segments light for each character. */
export const LIT = /** @type {Record<string, string>} */ ({
  0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg',
  6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g', ' ': '',
});
const ADVANCE = 14;  // one digit, in cell units
const COLON = 4.5;
const POINT = 3.5;   // extra room after a digit with its decimal point lit

/**
 * The SVG for a counter showing `text`: digits, '-', ' ', ':' and '.' (a
 * decimal point after the digit before it, with room of its own). Its
 * height is 1em.
 * @param {string} text
 */
export function seg7(text) {
  let x = 0;
  const parts = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ':') {
      parts.push(`<circle class="on" cx="${x + 2.2}" cy="6.5" r="1.1"/><circle class="on" cx="${x + 1.6}" cy="13.5" r="1.1"/>`);
      x += COLON;
      continue;
    }
    const lit = LIT[ch] ?? '';
    const dot = text[i + 1] === '.';
    let g = `<g transform="translate(${x} 0) skewX(-6)">`;
    for (const [k, pts] of SEGMENTS) g += `<polygon class="${lit.includes(k) ? 'on' : 'off'}" points="${pts}"/>`;
    if (dot) g += `<circle class="on" cx="14.2" cy="18.4" r="1.6"/>`;
    parts.push(`${g}</g>`);
    if (dot) i++;
    x += ADVANCE + (dot ? POINT : 0);
  }
  const w = x + 1;
  return `<svg class="seg7" viewBox="-1 -0.5 ${w - 1.5} 20.5" style="width:${((w - 1.5) / 20.5).toFixed(3)}em" aria-hidden="true">${parts.join('')}</svg>`;
}

/**
 * Show `text` on the counter `el`, redrawing only when it changes. The text
 * also goes in the element's aria-label, so screen readers read the number.
 * @param {HTMLElement} el @param {string} text
 */
export function setSeg(el, text) {
  if (el.dataset.shown === text) return;
  el.dataset.shown = text;
  el.innerHTML = seg7(text);
  el.setAttribute('aria-label', text.trim());
}
