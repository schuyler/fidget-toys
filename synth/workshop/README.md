# Sound workshop

A page for tuning the toys' synthesized sound by ear, and for making new
sounds. It plays each game's real synth (the same `audio.js` the game runs)
and puts a slider on every number a sound reads, so you can drag a gun's
crack darker while it fires. It plays the samplers' scenes, so a change is
heard in the full mix. Palettes are new sets of sounds built from layers,
for games that have none yet, including loops (pads, hums) that hold until
stopped. The mix plays sounds from any game or palette together, each on its
own fader: fire a Wooden Ships gun over a palette's pads. It draws a live spectrogram of what comes
out, with a peak meter that warns when the output clips, and keeps named
versions of each sound.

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

## Scenes

A game's scenes are the timelines its sampler renders
(`<game>/tools/scenes.js`, imported by both): broadsides at a distance over
a quiet sea, sailing in toward an island, a fight's worth of kills. The bed
follows the scene while it plays, and every slider change is heard in it.

## Palettes

"+ Palette" starts a new set of sounds, written as data (`synth/patch.js`).
A sound is a few layers, each a tone (wave, pitch and glide, a melody picked
by interval) or a burst of filtered noise (white or brown, filter and sweep,
resonance, speed), with its own start, envelope and level, and a little
randomness in pitch, level and timing so repeats don't sound identical.
The whole sound has a level, a pan and a send to the room echo. A palette's
scenes are timelines of its sounds, for hearing them together.

Turn on "Loop" and a sound holds until it's stopped, for a pad or a hum:
each layer rises over its attack, its glide or sweep takes its duration and
then holds, a tone's notes sound together as a chord, and Stop fades it out
over the release. A wobble swells its level slowly.

Palettes save themselves a moment after each change. To use one in a game,
"Copy palette" gives its data; the game's `audio.js` holds it and plays it
with `createPatchPlayer(core).play(sound, { pan, level })`.

## The mix

"+ Mix" beside Play puts a sound on a strip in the Mix band under the
spectrogram. Strips come from any game or palette and stay when you switch
between them. A loop's strip starts and stops it; a one-shot's strip fires
it, or repeats it every few seconds (a little irregularly). Each strip has
a fader and a mute, and "Stop all" stops everything. A game sound on a strip
plays with that sound's current sliders and game inputs. The mix is saved
like palettes, so Claude can set one up.

## Versions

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

- A palette sound can't follow the game while it plays, beyond a pan and a
  level when it starts. That, and anything with logic (the Wooden Ships gun's
  distance, the bed's gusts and gulls), is written as code and play-tested in
  the game. The Wooden Ships bed can't go on a strip.
- Each strip has its own copy of its game's synth, so a Wooden Ships strip
  builds its own noise buffers (a few tens of ms) the first time it plays.
- Two people (or you and Claude) editing the same palette at once: the last
  save wins.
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
