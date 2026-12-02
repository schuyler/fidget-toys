// The scenes Dot Swarm's sound is heard in: timelines of the
// game's sound calls, played by tools/sound-sampler.cjs (offline, to files)
// and by the sound workshop (synth/workshop/, live). Changing a scene changes
// what the sampler's COMPARE renders against.

// Each scene: seconds long and events [t, name, ...args], as main.js calls them.
export const SCENES = {
  // a kill or two, then a big tick of kills, then hits for each side
  fight: {
    secs: 6,
    events: [
      [0.3, 'kills', 1], [0.8, 'kills', 2], [1.3, 'kills', 3], [1.8, 'kills', 12],
      [2.5, 'hit', 0], [2.8, 'hit', 1], [3.1, 'hit', 0], [3.4, 'hit', 1],
      [4, 'kills', 40], [4.1, 'kills', 40], [4.2, 'kills', 40],
    ],
  },
  // captures for each side, then each side's win
  captures: {
    secs: 9,
    events: [[0.3, 'capture', 0], [1.5, 'capture', 1], [3, 'win', 0], [6, 'win', 1]],
  },
  // the countdown and the go
  countdown: {
    secs: 4,
    events: [[0.3, 'count'], [1.3, 'count'], [2.3, 'count'], [3.1, 'go']],
  },
};
