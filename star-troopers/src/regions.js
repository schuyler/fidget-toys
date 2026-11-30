// @ts-check
// Outlines of groups of cells, for drawing terrain as continuous regions
// rather than one hex at a time. Presentation only (floats are fine), but
// pure and tested: no DOM.
//
// Everything is in board units (hex radius 1, pointy-top), from the cell
// centres the renderer already has, so a flipped board's regions come out
// flipped with no extra work.

const SQRT3 = Math.sqrt(3);

/** @typedef {[number, number]} Pt */

/** Corner k of the hex centred on (x, y): k = 0 is lower right, going clockwise on screen. */
export function corner(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ k) {
  const a = Math.PI / 6 + (k % 6) * Math.PI / 3;
  return /** @type {Pt} */ ([x + Math.cos(a), y + Math.sin(a)]);
}

const key = (/** @type {number} */ x, /** @type {number} */ y) => Math.round(x * 1000) + ',' + Math.round(y * 1000);

/**
 * For each cell and each edge k (corner k to corner k+1), the cell across
 * that edge, or -1 off the board. Found by position, so it doesn't depend on
 * the order of hex.js's neighbour table.
 * @param {Pt[]} centres
 */
export function acrossTable(centres) {
  const at = new Map(centres.map(([x, y], i) => [key(x, y), i]));
  const t = new Int32Array(centres.length * 6).fill(-1);
  centres.forEach(([x, y], i) => {
    for (let k = 0; k < 6; k++) {
      const a = (k + 1) * Math.PI / 3;
      t[i * 6 + k] = at.get(key(x + SQRT3 * Math.cos(a), y + SQRT3 * Math.sin(a))) ?? -1;
    }
  });
  return t;
}

/**
 * The boundary of the cells where `inSet(i)` is true, as closed loops of hex
 * corners: one per outline, including holes (fill with the even-odd rule).
 * Three hexes meet at every corner, so each corner on a boundary has exactly
 * one boundary edge leaving it, and the loops never branch.
 * @param {Pt[]} centres @param {Int32Array} across from acrossTable
 * @param {(i: number) => boolean} inSet
 * @returns {Pt[][]}
 */
export function outline(centres, across, inSet) {
  /** @type {Map<string, Pt>} corner → the next corner along the boundary */
  const next = new Map();
  for (let i = 0; i < centres.length; i++) {
    if (!inSet(i)) continue;
    const [x, y] = centres[i];
    for (let k = 0; k < 6; k++) {
      const n = across[i * 6 + k];
      if (n >= 0 && inSet(n)) continue;
      const a = corner(x, y, k);
      next.set(key(a[0], a[1]), corner(x, y, k + 1));
    }
  }
  /** @type {Pt[][]} */
  const loops = [];
  for (const start of next.keys()) {
    if (!next.has(start)) continue;
    /** @type {Pt[]} */
    const loop = [];
    let k = start;
    for (let p = next.get(k); p; p = next.get(k)) {
      next.delete(k);
      loop.push(p);
      k = key(p[0], p[1]);
    }
    loops.push(loop);
  }
  return loops;
}

/**
 * Round a closed loop's corners (Chaikin's corner cutting): each pass cuts
 * every corner at a quarter of the way along both its edges. Each pass moves
 * the outline less than the one before; after n passes no point is more than
 * a quarter of a hex radius from the hex edges, so every cell's centre stays
 * well on its own side.
 * @param {Pt[]} loop @param {number} passes
 */
export function smooth(loop, passes) {
  let p = loop;
  for (let n = 0; n < passes; n++) {
    /** @type {Pt[]} */
    const q = [];
    for (let j = 0; j < p.length; j++) {
      const [ax, ay] = p[j], [bx, by] = p[(j + 1) % p.length];
      q.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    p = q;
  }
  return p;
}

/** Whether (x, y) is inside the loops by the even-odd rule. @param {Pt[][]} loops @param {number} x @param {number} y */
export function inside(loops, x, y) {
  let odd = false;
  for (const l of loops) {
    for (let j = 0, k = l.length - 1; j < l.length; k = j++) {
      const [xj, yj] = l[j], [xk, yk] = l[k];
      if ((yj > y) !== (yk > y) && x < ((xk - xj) * (y - yj)) / (yk - yj) + xj) odd = !odd;
    }
  }
  return odd;
}
