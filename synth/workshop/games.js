// What the sound workshop can play: each game's synth and PARAMS, and for
// each sound, the game inputs it takes (sliders beside its own numbers) and
// how to play it. `params` names the PARAMS entry a sound reads, when that
// isn't its own name. `melodies` are the PARAMS arrays that hold a phrase's
// notes as multiples of its root: the workshop edits those as intervals from
// dropdowns. `scenes` are the sampler's timelines (tools/scenes.js). Sounds
// with no PARAMS entry (the canvas, gulls) still play; their numbers are in
// the code for now.

import * as dotSwarm from '../../dot-swarm/src/audio.js';
import * as woodenShips from '../../wooden-ships/src/audio.js';
import { SCENES as dotSwarmScenes } from '../../dot-swarm/tools/scenes.js';
import { SCENES as woodenShipsScenes } from '../../wooden-ships/tools/scenes.js';

const player = { name: 'player', min: 0, max: 1, step: 1, value: 0 };

/**
 * @typedef {{ name: string, min: number, max: number, step: number, value: number, log?: boolean }} Arg
 * @typedef {{ name: string, params?: string | null, args?: Arg[], play: (synth: any, a: Record<string, number>) => void }} Sound
 * @typedef {{ name: string, args: Arg[], state: (a: Record<string, number>) => object }} Bed
 * @typedef {{ secs: number, events: any[][], bed?: (t: number) => object }} GameScene
 * @typedef {{ id: string, name: string, volume: number, PARAMS: any, createSynth: (ctx: BaseAudioContext, out: AudioNode, P?: any) => any, sounds: Sound[], bed?: Bed, melodies?: string[], scenes?: Record<string, GameScene> }} Game
 */

/** @type {Game[]} */
export const GAMES = [
  {
    id: 'dot-swarm',
    name: 'Dot Swarm',
    volume: dotSwarm.VOLUME,
    PARAMS: dotSwarm.PARAMS,
    createSynth: dotSwarm.createSynth,
    melodies: ['capture.notes', 'win.notes'],
    scenes: dotSwarmScenes,
    sounds: [
      { name: 'kills', args: [{ name: 'n', min: 1, max: 40, step: 1, value: 3 }], play: (s, a) => s.kills(a.n) },
      { name: 'hit', args: [player], play: (s, a) => s.hit(a.player) },
      { name: 'capture', args: [player], play: (s, a) => s.capture(a.player) },
      { name: 'win', args: [player], play: (s, a) => s.win(a.player) },
      { name: 'count', play: (s) => s.count() },
      { name: 'go', play: (s) => s.go() },
    ],
  },
  {
    id: 'wooden-ships',
    name: 'Wooden Ships',
    volume: woodenShips.VOLUME,
    PARAMS: woodenShips.PARAMS,
    createSynth: woodenShips.createSynth,
    melodies: ['end.won', 'end.lost'],
    // the sampler's scenes, less the one that plays a gun no longer in the code
    scenes: Object.fromEntries(Object.entries(woodenShipsScenes).filter(([name]) => name !== 'cannon-before-after')),
    sounds: [
      {
        name: 'gun',
        args: [{ name: 'dist', min: 0, max: 1500, step: 10, value: 0 }, { name: 'pan', min: -1, max: 1, step: 0.05, value: 0 }],
        play: (s, a) => s.gun(a.dist, a.pan),
      },
      {
        name: 'broadside',
        params: 'gun',
        args: [
          { name: 'dist', min: 0, max: 1500, step: 10, value: 0 },
          { name: 'pan', min: -1, max: 1, step: 0.05, value: 0 },
          { name: 'guns', min: 1, max: 8, step: 1, value: 4 },
          { name: 'ripple', min: 0.05, max: 1, step: 0.05, value: 0.4 },
        ],
        // the guns one after another, `ripple` seconds apart, as the sampler's scenes fire them
        play: (s, a) => {
          for (let i = 0; i < a.guns; i++) setTimeout(() => s.gun(a.dist, a.pan), i * a.ripple * 1000);
        },
      },
      { name: 'hit', play: (s) => s.hit() },
      { name: 'splash', play: (s) => s.splash() },
      { name: 'crunch', play: (s) => s.crunch() },
      { name: 'bump', play: (s) => s.bump() },
      { name: 'setSail', params: null, play: (s) => s.setSail() },
      { name: 'shift', params: null, play: (s) => s.shift() },
      { name: 'end', args: [{ name: 'won', min: 0, max: 1, step: 1, value: 1 }], play: (s, a) => s.end(a.won === 1) },
      { name: 'count', play: (s) => s.count() },
      { name: 'go', play: (s) => s.go() },
    ],
    bed: {
      name: 'bed',
      args: [
        { name: 'wind', min: 0, max: 30, step: 0.5, value: 12 },
        { name: 'speed', min: 0, max: 12, step: 0.5, value: 6 },
        { name: 'luff', min: 0, max: 1, step: 0.05, value: 0 },
        // the top of the slider is no land in hearing
        { name: 'shore', min: 25, max: 500, step: 5, value: 500 },
        { name: 'level', min: 0, max: 1, step: 0.05, value: 1 },
      ],
      state: (a) => ({ ...a, shore: a.shore >= 500 ? Infinity : a.shore }),
    },
  },
];
