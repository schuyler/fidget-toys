// The scenes Wooden Ships' sound is heard in: timelines of the
// game's sound calls, played by tools/sound-sampler.cjs (offline, to files)
// and by the sound workshop (synth/workshop/, live). Changing a scene changes
// what the sampler's COMPARE renders against.

// Each scene: seconds long, the bed at time t, and one-off events.
// bed: { wind, speed, luff, shore, level }; events: [t, name, ...args].
// Broadsides here fire 0.4 s a gun: the slower ripple the sound is designed
// for (the game's ripple is still 0.1 s until that gameplay change lands).
export const SCENES = {
  // your broadside, then the other ship's at 300 m and at 700 m, over a quiet sea
  cannon: {
    secs: 14,
    bed: () => ({ wind: 10, speed: 6, luff: 0, shore: Infinity, level: 0.6 }),
    events: [
      ...[0, 1, 2, 3].map((i) => [0.5 + i * 0.4, 'gun', 0, 0]),
      ...[0, 1, 2, 3].map((i) => [4.5 + i * 0.4, 'gun', 300, 0.4]),
      ...[0, 1, 2, 3].map((i) => [9 + i * 0.4, 'gun', 700, -0.5]),
    ],
  },
  // the old gun (before this change) and then the new one, a broadside each
  'cannon-before-after': {
    secs: 8,
    bed: () => ({ wind: 10, speed: 0, luff: 0, shore: Infinity, level: 0 }),
    events: [
      ...[0, 1, 2, 3].map((i) => [0.5 + i * 0.1, 'oldBoom']),
      ...[0, 1, 2, 3].map((i) => [4 + i * 0.1, 'gun', 0, 0]),
    ],
  },
  // broadsides with the guns further apart than the game's 0.1 s: 0.33, 0.4
  // and 0.5 s (1.0, 1.2 and 1.5 s first gun to last), for choosing a ripple
  'cannon-spaced': {
    secs: 13,
    bed: () => ({ wind: 10, speed: 6, luff: 0, shore: Infinity, level: 0.6 }),
    events: [
      ...[0, 1, 2, 3].map((i) => [0.5 + i * 0.33, 'gun', 0, 0]),
      ...[0, 1, 2, 3].map((i) => [4.5 + i * 0.4, 'gun', 0, 0]),
      ...[0, 1, 2, 3].map((i) => [8.5 + i * 0.5, 'gun', 0, 0]),
    ],
  },
  // the one-off sounds alone, with no bed, for measuring against recordings:
  // your gun, the other ship's at 300 m, a wind shift's flogging, sail set
  isolated: {
    secs: 13,
    bed: () => ({ wind: 12, speed: 0, luff: 0, shore: Infinity, level: 0 }),
    events: [[0.5, 'gun', 0, 0], [4, 'gun', 300, 0], [7, 'shift'], [10, 'setSail']],
  },
  // a gun and a sail fill, twice each, for telling them apart
  'gun-vs-fill': {
    secs: 10,
    bed: () => ({ wind: 12, speed: 0, luff: 0, shore: Infinity, level: 0 }),
    events: [[0.5, 'gun', 0, 0], [3, 'setSail'], [5.5, 'gun', 0, 0], [8, 'setSail']],
  },
  // the wind rising from 8 to 20 knots, your ship gathering way with it
  wind: {
    secs: 24,
    bed: (t) => ({ wind: 8 + 12 * Math.min(1, t / 20), speed: 3 + 8 * Math.min(1, t / 20), luff: 0, shore: Infinity, level: 1 }),
    events: [],
  },
  // sail set, a wind shift, then in irons (luffing) and bearing away again
  sails: {
    secs: 22,
    bed: (t) => ({ wind: 12, speed: t < 10 ? Math.min(8, t) : t < 16 ? Math.max(0.5, 8 - (t - 10) * 2) : (t - 16) * 1.3, luff: t > 10 && t < 16 ? Math.min(1, (t - 10) / 1.5) : 0, shore: Infinity, level: 1 }),
    events: [[0.5, 'setSail'], [5, 'shift']],
  },
  // sailing in toward an island and out again: surf and gulls
  shore: {
    secs: 40,
    bed: (t) => ({ wind: 12, speed: 6, luff: 0, shore: 30 + 370 * Math.abs(t - 20) / 20, level: 1 }),
    events: [],
  },
  // a bit of everything
  mix: {
    secs: 30,
    bed: (t) => ({ wind: 15, speed: 8, luff: t > 21 && t < 25 ? 0.7 : 0, shore: 120 + 100 * Math.sin(t / 5), level: 1 }),
    events: [
      [0.3, 'setSail'],
      ...[0, 1, 2, 3].map((i) => [6 + i * 0.4, 'gun', 0, 0]),
      ...[0, 1, 2, 3].map((i) => [10 + i * 0.4, 'gun', 400, 0.3]),
      [10.5, 'splash'], [11.2, 'hit'], [11.3, 'hit'],
      [16, 'shift'],
    ],
  },
};
