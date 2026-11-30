// @ts-check
// Pixel geometry for the board: where each hex sits in the board's native
// pixel art, and which hex a pixel belongs to. Presentation only.
//
// A hex is 24 pixels wide and 27 tall, pointy-top, with rows every 21
// pixels. Its sloped edges climb 1 pixel for every 2 across, and HALF[]
// is chosen so neighbouring hexes tile exactly, with no gaps or overlaps.
// That's within about 1% of a true hex. Same odd-r layout as hex.js.

/** @typedef {import('./hex.js').Grid} Grid */

export const HW = 24, HH = 27, ROW = 21;
/** Ground round the board, in pixels, so its rim and the figures on the top row fit. */
export const PAD = 12;
/** Half-width of the hex on each of its rows (pixels either side of the centre line). */
export const HALF = Array.from({ length: HH }, (_, y) => (y < 6 ? 2 * y + 1 : y > 20 ? 2 * (26 - y) + 1 : 12));

/**
 * @typedef {Object} PixLayout
 * @property {number} W  board width in pixels, ground included
 * @property {number} H
 * @property {Int16Array} ox  each cell's top-left corner
 * @property {Int16Array} oy
 * @property {Int16Array} cx  each cell's centre pixel
 * @property {Int16Array} cy
 * @property {Int16Array} cellAt  W×H: the cell each pixel is in, -1 for none
 */

/**
 * @param {Grid} grid
 * @param {boolean} [flip] turned 180° (the online guest): each cell's place is
 *   mirrored through the board's middle. Hexes look the same turned round,
 *   so only positions move; the art itself stays upright.
 * @returns {PixLayout}
 */
export function pixLayout(grid, flip = false) {
  const N = grid.N;
  const W = 2 * PAD + grid.W * HW + HW / 2, H = 2 * PAD + (grid.H - 1) * ROW + HH;
  const ox = new Int16Array(N), oy = new Int16Array(N), cx = new Int16Array(N), cy = new Int16Array(N);
  const cellAt = new Int16Array(W * H).fill(-1);
  for (let i = 0; i < N; i++) {
    const row = Math.floor(i / grid.W), col = i % grid.W;
    let x = PAD + col * HW + (row & 1) * (HW / 2), y = PAD + row * ROW;
    if (flip) { x = W - x - HW; y = H - y - HH; }
    ox[i] = x; oy[i] = y; cx[i] = x + HW / 2; cy[i] = y + 13;
    for (let r = 0; r < HH; r++) for (let c = HW / 2 - HALF[r]; c < HW / 2 + HALF[r]; c++) cellAt[(y + r) * W + x + c] = i;
  }
  return { W, H, ox, oy, cx, cy, cellAt };
}

/** The cell at a board pixel (fractions allowed), or -1 off the board. */
export function cellAtPixel(/** @type {PixLayout} */ L, /** @type {number} */ x, /** @type {number} */ y) {
  const px = Math.floor(x), py = Math.floor(y);
  if (px < 0 || py < 0 || px >= L.W || py >= L.H) return -1;
  return L.cellAt[py * L.W + px];
}
