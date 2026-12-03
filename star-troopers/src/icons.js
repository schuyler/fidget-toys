// @ts-check
// The order popover's icons: pixel art in the interface's own colours (the
// text colour, a light blue, the accent blue and a dark blue), drawn at two
// CSS pixels per art pixel so they stay crisp at every screen density. Each
// is rows of characters: a tone letter (T, M, L, E), '0' for the outline and
// the details cut out of it, '.' for transparent. Presentation only.

/** The tones, lightest first. */
export const TONES = /** @type {Record<string, string>} */ ({
  T: '#e8ecff',
  M: '#8fb4ff',
  L: '#3d8bff',
  E: '#1f3f80',
  '0': '#07060f',
});

/** Every icon, by name. */
export const ICONS = /** @type {Record<string, string[]>} */ ({
  // Jam: a shield with a bolt through it.
  jam: [
    '.00000000000.',
    '0TTTTTMMMMML0',
    '0TTTTTM00MML0',
    '0TTTTT00MMML0',
    '0TTTT0000MML0',
    '0TTTTT00MMML0',
    '.0TTT00MMML0.',
    '.0TT00MMMML0.',
    '..0TTTMMML0..',
    '...0TTMML0...',
    '....0TML0....',
    '.....0M0.....',
    '......0......',
  ],
  // Watch (overwatch): an eye.
  watch: [
    '.............',
    '....00000....',
    '..00TTTTT00..',
    '.0TTTLLLTTT0.',
    '0TTTLT00LTTM0',
    '0TTTL000LTTM0',
    '0MTTL000LEMM0',
    '.0MTTLLLTMM0.',
    '..00MMMMM00..',
    '....00000....',
    '.............',
  ],
  // Bomb: a rocket, with its flame.
  bomb: [
    '......0......',
    '.....0T0.....',
    '....0TTT0....',
    '....0TML0....',
    '....0TML0....',
    '....0TML0....',
    '...0MTMLM0...',
    '..0MMTMLMM0..',
    '..0MM0T0MM0..',
    '...000M000...',
    '......0......',
  ],
  // Fire: a bolt (beside the shot slider).
  fire: [
    '.0000000000..',
    '0LLLLMMMTTT0.',
    '.00LLMMMTTTT0',
    '0LLLLMMMTTT0.',
    '.0000000000..',
  ],
  // Swarm shot: three heads.
  swarm: [
    '.....000.....',
    '....0MMM0....',
    '...0MTTTM0...',
    '...0MMMML0...',
    '....0LLL0....',
    '..000000000..',
    '.0MMM0.0MMM0.',
    '0MTTTM0MTTTM0',
    '0MMMML0MMMML0',
    '.0LLL0.0LLL0.',
    '..000...000..',
  ],
  // Re-aim the bomb: a sight.
  aim: [
    '......0......',
    '....00M00....',
    '...0MMMMM0...',
    '..0MM000MM0..',
    '.0MM0...0MM0.',
    '.0M0..0..0M0.',
    '0MM0.0T0.0MM0',
    '.0M0..0..0M0.',
    '.0MM0...0MM0.',
    '..0MM000MM0..',
    '...0MMMMM0...',
    '....00M00....',
    '......0......',
  ],
  // Land, and take off: only the one the trooper can do is shown.
  land: [
    '.....0.....',
    '....0T0....',
    '....0T0....',
    '...00T00...',
    '..0T0T0T0..',
    '...0TTT0...',
    '....0T0....',
    '.000000000.',
    '0TTTTTTTTT0',
    '.000000000.',
  ],
  takeoff: [
    '.....0.....',
    '....0T0....',
    '...0TTT0...',
    '..0T0T0T0..',
    '...00T00...',
    '....0T0....',
    '....0T0....',
    '.000000000.',
    '0TTTTTTTTT0',
    '.000000000.',
  ],
  // Cancel the move: nothing.
  clear: [
    '.....000.....',
    '...00MMM00...',
    '..0MMMMMMM0..',
    '.0MMM000MMM0.',
    '.0MM0..0MMM0.',
    '0MM0..0M00MM0',
    '0MM0.0M0.0MM0',
    '0MM00M0..0MM0',
    '.0MMM0..0MM0.',
    '.0MMM000MMM0.',
    '..0MMMMMMM0..',
    '...00MMM00...',
    '.....000.....',
  ],
  // Hold: an open palm, for a trooper that does nothing this stage.
  hold: [
    '......0......',
    '....00T00....',
    '...0T0T0T00..',
    '...0T0T0T0M0.',
    '...0T0T0T0M0.',
    '...0T0T0T0M0.',
    '.0.0TTTTTMM0.',
    '0T00TTTTTMM0.',
    '.0TTTTTTTMM0.',
    '..0TTTTTTMM0.',
    '...0TTTTTM0..',
    '...0TTTTTM0..',
    '...00000000..',
  ],
  // Cancel (a shot, a bomb).
  cancel: [
    '.0.......0.',
    '0M0.....0M0',
    '0MM0...0MM0',
    '.0MM0.0MM0.',
    '..0MM0MM0..',
    '...0MMM0...',
    '...0MMM0...',
    '..0MM0MM0..',
    '.0MM0.0MM0.',
    '0MM0...0MM0',
    '.00.....00.',
  ],
  // Done.
  done: [
    '..........00.',
    '.........0TT0',
    '........0TT0.',
    '.......0TT0..',
    '.00...0TT0...',
    '0TT0.0TT0....',
    '.0TT0TT0.....',
    '..0TTT0......',
    '...0T0.......',
    '....0........',
  ],
});

/** How many CSS pixels an art pixel takes. */
export const ICON_SCALE = 2;

/** @type {Map<string, string>} */
const urls = new Map();

/** An icon as a PNG data URL, at one pixel per art pixel (cached). */
function iconURL(/** @type {string} */ name) {
  let url = urls.get(name);
  if (url) return url;
  const rows = ICONS[name];
  const c = document.createElement('canvas');
  c.width = rows[0].length;
  c.height = rows.length;
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    if (ch === '.') return;
    g.fillStyle = TONES[ch];
    g.fillRect(x, y, 1, 1);
  }));
  url = c.toDataURL();
  urls.set(name, url);
  return url;
}

/** An icon as an <img>, scaled up by whole pixels. Decorative: the button carries the name. */
export function iconHTML(/** @type {string} */ name) {
  const rows = ICONS[name];
  return `<img class="icon" src="${iconURL(name)}" width="${rows[0].length * ICON_SCALE}" height="${rows.length * ICON_SCALE}" alt="">`;
}
