# Sound workshop

A page for tuning the toys' synthesized sound by ear. It plays each game's
real synth (the same `audio.js` the game runs) and puts a slider on every
number a sound reads, so you can drag a gun's crack darker while it fires.
It draws a live spectrogram of what comes out, with a peak meter that warns
when the output clips, and keeps named versions of each sound.

```
python3 -m http.server 8765 --bind 127.0.0.1   # then http://127.0.0.1:8765/synth/workshop/
```

## How it works

Each game's `audio.js` exports `PARAMS`, a plain object of the numbers its
sounds use, and `createSynth(ctx, out, P)` takes a copy to read from. The
synth reads `P` each time a sound plays, so a slider change is heard on the
next play without rebuilding anything. The game itself passes nothing and
gets the defaults.

`games.js` lists what the workshop can play: each sound, the game inputs it
takes (a gun's distance and pan, which player captured), and how to call it.
Wooden Ships' bed runs continuously while it's on, driven by the sea-state
sliders.

Versions store only what differs from the game's values. "Play" on a
version plays it through a second synth without touching your sliders, so
you can A/B it against what you have. "Load" puts it on the sliders. Unsaved
slider changes are kept in the browser per game.

Where versions are kept depends on where the page runs:

- From the repo's static server: this browser's storage.
- As a claude.ai artifact (built by `synth/tools/workshop-page.cjs`): the
  artifact's database. Claude can read your versions there and add its
  own, which show up live, marked "Claude".

When a version is right, its changes go into the game's `PARAMS` in a commit.

## Reference recordings

`synth/tools/freesound.cjs` searches Freesound by keyword, downloads a
preview and draws its spectrogram on the same log-frequency scale as a
sampler render, for designing toward a real sound. Recordings are references
only; nothing recorded ships in a game.

## Rough edges

- Only some sounds have their numbers in `PARAMS`: all of Dot Swarm's, and
  Wooden Ships' gun, impacts, end phrases and the bed's level. The canvas,
  gulls, surf and the bed's inner workings are still numbers in the code, so
  they play but have no sliders.
- A phrase's notes are picked by interval from the root, in equal
  temperament. A version can't add or remove notes, only change them.
- Slider ranges are guessed from each number's name and default
  (`synth/params.js`), and a few will be too narrow or too wide.
- The artifact runs a copy of the code from the commit shown under the
  title. A change in the repo isn't heard there until the page is
  published again.
- Not tried on a phone. iOS Safari silences Web Audio when the ringer
  switch is on silent.
