# fidget-toys

Small browser games, one per directory. No build step: plain ES modules,
served as static files. The toys are `dot-swarm/`, `wooden-ships/`,
`outleap/` and `star-troopers/`, with `rbmk/` (Prompt Critical) in
progress (design in `rbmk/DESIGN.md`); read a toy's `RULES.md` before
touching its game logic, and Dot Swarm's `NETWORK.md` for online play. All
four two-player games play online; the shared parts are in `multiplayer/`
(`lockstep.js` for the real-time ones, `session.js` and `turns.js` for
Outleap and Star Troopers). **No local multiplayer:** a game never
puts two players on one device, so no pass-and-play or hot-seat modes.

## Running and checking

```
python3 -m http.server 8000      # then http://localhost:8000/dot-swarm/
npm install                       # once per fresh checkout: the relay's one dependency (ws)
npm test                          # node:test
npm run typecheck                 # tsc --checkJs on files marked // @ts-check
node dot-swarm/tools/headless.js 20 [key=value ...]   # CPU-vs-CPU balance runs
node wooden-ships/tools/headless.js 40 [key=value ...]
node outleap/tools/headless.js 40 [key=value ...]
node outleap/tools/hunt-sim.js 300 [key=value ...]  # relic hunt placement (DESIGN.md), no games
```

`npm test` needs `ws` installed: without `npm install` first,
`multiplayer/test/relay.test.js` and `server.test.js` fail with
`Cannot find package 'ws'`. That's a missing install, not a broken test.
Cloud sessions start from a fresh clone, so run `npm install` before the
first `npm test`. GitHub Actions runs both `npm test` and the type check on
pull requests and `main` (`.github/workflows/test.yml`); the browser checks
below run only by hand.

Browser checks use the preinstalled Playwright (`require('playwright')`).
Browser checks need the static server on port 8765:
`dot-swarm/tools/e2e-local.cjs` (CPU play), `dot-swarm/tools/e2e-two-tab.cjs`
(two tabs, `?relay=bc`), `dot-swarm/tools/e2e-replay.cjs` (the end screen's
replay, offline and online; it starts its own relay), `dot-swarm/tools/e2e-online.cjs` (lobby, leaving,
errors) and `multiplayer/tools/e2e-relay.cjs` (a game through a relay). The
last two also need a relay: `node multiplayer/server.js`. Wooden Ships has
`wooden-ships/tools/e2e-local.cjs` (a CPU game, steering, fire buttons),
`wooden-ships/tools/e2e-free.cjs` (free sailing) and
`wooden-ships/tools/e2e-two-tab.cjs` (online between two tabs; with
`RELAY=ws://127.0.0.1:8788`, through a relay), and `wooden-ships/tools/e2e-replay.cjs`
(the end screen's replay, offline and online; it starts its own relay). `wooden-ships/tools/e2e-motion.cjs` checks that
ships, balls and aim marks glide between ticks. The replays in
Dot Swarm, Wooden Ships and Outleap share `shared/replay.js` (playing and seeking), and those three and
Star Troopers share `shared/replay-bar.js` with its CSS (the controls), so run each game's `e2e-replay.cjs`
after changing those. `star-troopers/tools/e2e-replay.cjs [dir]` and `outleap/tools/e2e-replay.cjs [dir]` play whole games, offline and online, and watch them (no relay).
`wooden-ships/tools/e2e-desync.cjs` and `dot-swarm/tools/e2e-desync.cjs` force a desync between two tabs and check both end on OUT OF SYNC; `outleap/tools/e2e-desync.cjs` does the same for a bad move from either side (Out of step).
`wooden-ships/tools/sound-sampler.cjs <dir> [scene ...]` renders the
synthesized sound (`src/audio.js`) offline to WAV and MP3 through the real
code, for listening to sound changes (same server). `dot-swarm/tools/sound-sampler.cjs`
does the same for Dot Swarm. Both seed `Math.random`, and `COMPARE=<dir>` checks a
render against an earlier one, e.g. after changing `synth/`.
The sound workshop (`synth/workshop/`, see its README) plays each game's
real synth with sliders on the numbers its sounds read (`PARAMS` in that
game's `audio.js`, listed in `synth/workshop/games.js`), and keeps named
versions. It also plays each game's sampler scenes (`<game>/tools/scenes.js`,
shared with the sampler) makes palettes: new sounds written as data
(`synth/patch.js`), loops included; its mix plays sounds from any game or
palette together on faders. `synth/tools/e2e-workshop.cjs` drives it (same server).
`synth/tools/workshop-page.cjs <out.html>` turns it into a claude.ai
artifact page, where versions live in the artifact's database and Claude
can read and add them. `synth/tools/freesound.cjs` searches Freesound for
reference recordings and draws spectrograms (references only: no recorded
sound ships). Moving a sound's numbers into `PARAMS` must not change it:
check with the sampler's `COMPARE`.
`?perf` on any toy's URL shows frame timings on the left edge (Prompt Critical
records only while a shift runs), per mode (`shared/perf.js`, `shared/perf-panel.js`, loaded only
when the flag is there): JS draw time, frame interval, the worst 5%, the single worst frame and the
share of dropped frames over the last two seconds, judged against the display's own refresh, plus a
peak that never ages (so a rare spike, like drawing a chunk of island, is still there when you look).
It is for real phones, since headless Chromium draws in software. `shared/tools/e2e-perf.cjs` checks
it in each toy (same server). `window.perfSummary(mode)` reads a mode's numbers from Playwright and
`window.perfReset()` clears the peaks.
Each toy's `favicon.png` and `apple-touch-icon.png` are drawn from the game's own art by
`node shared/tools/favicons.cjs [sheet.png]` (`shared/tools/favicons.js`; same server); the
site root reuses Dot Swarm's. Rerun it after changing art an icon is drawn from.
`shared/tools/e2e-home.cjs` checks Escape and the Home button in the four online games, lobbies included (same server).
`shared/tools/e2e-link-room.cjs` checks that arriving by a `?room=` link remembers the code in the four online games (same server).
`star-troopers/tools/e2e-drop.cjs` checks what a dropped or departing player leaves behind in Star Troopers: the other side's end screen, and the note on the dropped player's next visit (static server and a relay, two contexts).
`outleap/tools/e2e.cjs` plays Outleap turns and a whole game, and checks the panel, toasts and end screen.
`star-troopers/tools/e2e-local.cjs` plays a whole Star Troopers game through
taps and drags (same server, no relay). `star-troopers/tools/render-shots.cjs <dir>`
draws Star Troopers scenes (shots, a busy fire beat, bombs, the fallen, beacons, captures,
plotting, the opening drop, figures; `reduced` for reduced motion) with the real renderer at set moments, as PNGs and a contact sheet,
for looking at art changes; `render-shots.cjs perf` times `draw()` with the
CPU throttled (same server). `outleap/tools/e2e-two-tab.cjs`
and `star-troopers/tools/e2e-two-tab.cjs` play online games between two
tabs (with `RELAY=ws://127.0.0.1:8788`, through a relay).

## Rules for wooden-ships code

The same determinism rule as Dot Swarm, with one difference: `sim.js` state
is floats, so it may only use `+ − × ÷`, `sqrt`, `abs`, `min`, `max` and
`Math.round` on them. No `Math.sin`, `atan2`, `hypot` or `**`: use `isin`,
`icos` and `angleOf`, which work on integer headings (65,536 to a turn).
The CPU (`ai.js`) follows the same rule and acts only through
`applyInput`. A replay (`src/replay.js`) is a copy of the game as the match
began plus its input log, so in `main.js` every offline input goes through
`recordInput` (except in free sailing, which never ends and has no replay), and new mutable state in the game must be copied in `cloneGame`. A rule change means updating `sim.js`, `test/sim.test.js`,
`RULES.md` and the How to play card in `index.html` together, then running
the headless tool. Settings the player sees are the six presets in
`main.js` (`CHOICES`; steering is the wheel); tuning parameters are `DEFAULTS` and `SHIP_TYPES` in
`sim.js`.

## Rules for dot-swarm code

- **The simulation must stay deterministic.** `src/sim.js` (and anything it
  calls) uses integers and the seeded RNG in `src/rng.js` only: no
  `Math.random`, no `Date`, no floats that affect state. Network play depends
  on two devices computing identical games. Presentation code (`render.js`,
  `audio.js`, `main.js`) may use floats and `Math.random` freely.
- The CPU (`src/ai.js`) has its own RNG and only ever changes its own
  targets, through the same inputs a human sends (add, remove, move). It must
  never touch game state directly.
- A replay (`src/replay.js`) is the game's params plus its input log, run
  again. So in `main.js` every offline input goes through `recordInput`;
  one applied any other way would make the replay a different game.
- `// @ts-check` files: `sim.js`, `hex.js`, `rng.js`, `ai.js`, `lockstep.js`,
  `net.js`, `replay.js`, `tints.js`, and `multiplayer/room.js`, `relay.js`, `dice.js`, `lobby.js`, `netpanel.js`,
  `lockstep.js`, `broadcast.js`, `session.js`, `turns.js`; `synth/core.js`, `synth/page.js`, `synth/params.js` and `synth/patch.js` (the shared Web Audio
  building blocks and page wrapper that `audio.js` in Dot Swarm and Wooden Ships is built on); in Wooden Ships, `sim.js`, `ai.js`, `rng.js`, `net.js` and `replay.js`; `shared/replay.js` and `replay-bar.js`; in `outleap/`,
  `sim.js`, `hex.js`, `rng.js`, `ai.js`, `net.js`, `knows.js`, `names.js` and `replay.js` (Star Troopers has its own list
  below). Keep them type-clean.
- Outleap is a relic hunt (seven relics hidden around the galaxy,
  four held to win, #49's neutrals, no respawns). `RULES.md` is the game;
  `outleap/DESIGN.md` keeps the reasoning, the measurements and
  the open questions. Each player is shown only what their civ has
  found, decided in `src/knows.js`, which the renderer and narration both
  go through. The end screen's replay shows everything (`everything` there).
- An Outleap replay (`src/replay.js`) is the game's params plus its action
  log, run again. So in `main.js` every action goes through `perform`; one
  applied any other way would make the replay a different game.
- Outleap: a rule change updates `src/sim.js`, `test/sim.test.js`,
  `RULES.md` and the How to play card in its `index.html`, then a headless
  run. Its player settings are `CHOICES` in `main.js` (Rival, Galaxy, Turn
  clock). Online, actions go through `act()` on both devices and are
  checked by stateHash after each one (`src/net.js`, `multiplayer/turns.js`).
- A rule change means updating, together: `sim.js`, a test in
  `test/sim.test.js`, `RULES.md`, and the How to play card in `index.html`.
  Then run the headless balance tool to check games still finish.
- Settings the player sees are six presets in `main.js` (`CHOICES`: CPU,
  Board, Speed, Spawns, Targets, Obstacles); the
  tuning parameters live in `DEFAULTS` in `sim.js` and are not exposed.

## Rules for star-troopers code

- Terrain, the 17×25 map and flight at Nap of Earth are in `RULES.md`;
  `star-troopers/DESIGN.md` keeps the reasoning and the measurements.
  `tools/versus.js` plays one CPU against another (e.g. `b=fly:0`, a
  walker), `tools/measure.js` reports balance, flying, range and sight,
  and `tools/fairness.js` measures how much single maps lean to one side
  (`pairing=a,b` for two factions, each map both ways round; `ai.terrans=`
  for CPU options by faction; `ai=ties:1` breaks the CPU's ties at random,
  off by default, Measurements 21; `curate.js` grows and measures the
  unmirrored maps that `pool.js` ships, Measurements 24), and `tools/heavy.js` prices a heavy-weapons
  trooper (`heavy0`/`heavy1`, off by default; `role=android` prices an
  android, `android0`/`android1`; `k=` fields several) in regular
  troopers, and `tools/roster.js` plays every roster a squad-point budget
  buys against every other (`src/costs.js` holds the prices, RULES.md,
  Squad points) to find a dominant one;
  all run on the browser settings (on mirror-image maps, except `curate.js`'s
  `mirror:0`), over worker threads, and take `p=` for tuning parameters
  (e.g. `p=mirror:0`, `p=airHold:2`).
- The same determinism rule: `src/sim.js` (and `hex.js`, `rng.js`) use
  integers and the seeded RNG only: no `Math.random`, no `Date`, no floats
  that affect state. `src/ai.js` only produces orders; how it plays each
  faction differently is `STYLES` there (`style: false` for the plain CPU). A trooper's height
  is `t.air`; an order's `air` is the height to end the stage at (missing
  means stay), and `net.js` always sends it.
- The interface never changes the game except through `resolveTurn`.
  Drafting orders is `src/plot.js` and playback is `src/playback.js`: pure,
  `// @ts-check`, no DOM, tested (`test/plot.test.js`, `playback.test.js`,
  `settings.test.js`). `render.js`, `main.js`, `index.html` and
  `style.css` are presentation. The board is pixel art (`DESIGN.md`, Art):
  `pixgeom.js` lays out 24-pixel hexes (`test/pixgeom.test.js`),
  `sprites.js` holds the five worlds' palettes and every sprite as rows of
  characters, and `backdrop.js` draws the ground, terrain, buildings and
  grid once per game as palette keys. `render.js` draws at that native
  size and scales up by whole device pixels, so zoom moves in steps. The
  world comes from the seed (`worldFor`), so both players see the same one.
- `// @ts-check` files: `sim.js`, `hex.js`, `rng.js`, `ai.js`, `plot.js`,
  `playback.js`, `replay.js` (the whole game again, `test/replay.test.js`), `settings.js`, `net.js`, `pixgeom.js`, `sprites.js`,
  `backdrop.js`, `names.js`, `icons.js` (the order popover's pixel icons,
  in the interface's colors, `test/icons.test.js`), `costs.js` (squad-point
  prices, `test/costs.test.js`), `pool.js` (the seeds of the curated maps a
  game deals, generated by `tools/make-pool.js` from a local `tools/pool.jsonl`
  that `tools/curate.js` writes; `?mirrored=1` deals mirror-image maps instead,
  and the host's flag travels in the online deal).
- Online, each side's orders go through `src/net.js` (packed, then
  checked with `checkOrder` on arrival) and both devices run
  `resolveTurn` on the same orders (`test/net.test.js`).
- A rule change means updating `sim.js`, a test, `RULES.md`, and the How
  to play card in `index.html` together, then running
  `node star-troopers/tools/headless.js` to check games still finish.
- The player sees six settings (`src/settings.js`; the turn clock is
  online only); the playtest rules
  (dice, original defence, command, Meeting) are fixed there, and so are
  the squad sizes (`FORCES`).

## Rules for rbmk code (Prompt Critical)

- `src/sim.js` is pure and deterministic, the same way as Wooden Ships:
  float state, touched only by `+ − × ÷`, `min`, `max` and `abs` (no
  `Math.exp`, `log` or `**`), so a shift can be replayed exactly.
  `Math.round`, and `%` on whole numbers, are also allowed: both are
  exact. The interface changes the reactor only through `setControls`
  and `scram`.
- `src/orders.js` (dispatcher, inspector, rating) follows the same float
  rule and only reads the reactor. Its schedule depends on the seed
  alone, never on the player.
- Plant upsets (`src/upsets.js`) are scheduled from the seed alone, on
  their own RNG streams, and reach the reactor only through `shift.js`
  calling `startUpset`.
- `// @ts-check` files: `sim.js`, `orders.js`, `upsets.js`, `rng.js`,
  `shift.js`, `seg7.js` (the panel's seven-segment counters), `script.js` (the night plan: the browser's default Night
  shift, `script: 1` in `createGame`). Tuning numbers are `DEFAULTS` in `sim.js`, `ORDER_DEFAULTS`
  in `orders.js` and `UPSET_DEFAULTS` in `upsets.js`. Tests:
  `rbmk/test/sim.test.js`, `orders.test.js`, `upsets.test.js`,
  `shift.test.js`, `script.test.js`, `seg7.test.js`. Balance: `node rbmk/tools/headless.js 40` (and
  `100 seed=101`, `200 script=1` for the night, and `200 levels=1` for
  the three Difficulty levels) must pass its checks.
  `headless.js probe=1` tries responses at every upset, and
  `node rbmk/tools/danger.js` maps what each upset does from each state.
- The browser panel (`index.html`, `src/main.js`, `src/seg7.js`, `style.css`) is presentation. It
  sends input only through `tick()`. Its player settings are `CHOICES` in
  `main.js` (Shift: the night or open-ended; Difficulty: the pace, as
  `xenonScale`). Slow motion is `advance` in
  `sim.js`, never the interface. `rbmk/tools/e2e.cjs` plays it (static
  server on 8765, no relay).

## Deploying

- `main` deploys automatically to GitHub Pages at
  <https://toys.axolotl.club/> (the custom domain is set in this repo's Pages
  settings; Cloudflare DNS has a DNS-only CNAME to `schuyler.github.io`). `.nojekyll` keeps Pages from
  processing files. Browsers may cache for ~10 minutes.
- Work happens on a `claude/...` branch. The owner approves each change, then
  it is **squash-merged** to `main` via a pull request.
- Force-pushing a `claude/...` branch is fine, but never in a way that
  destroys remote commits you don't have locally (use `--force-with-lease`,
  or fetch and merge first).
- The network relay lives in `multiplayer/` (see its README): a Node server
  for the owner's home host, or a Cloudflare Worker the owner deploys with
  `npx wrangler@4.158.0 deploy` from `multiplayer/`. Games stay dependency-free in the browser;
  `ws` is only for the Node server.

## Writing

READMEs and user-facing docs follow the `schuyler-docs` style: lead with what
the thing does, no marketing language, honest about rough edges. The repo is
MIT licensed (`LICENSE`).

Use American spelling everywhere (code, comments, docs, commit messages and
in-game text: color, center, flavor, neighbor), except in anything Wooden
Ships related, which keeps its own spelling. New and changed text follows
this; existing text elsewhere is corrected as it's touched.

The owner reviews all in-game copy. Any change to player-facing text in a
game (How to play cards, settings, buttons, popovers, toasts, end
screens), even a small one made alongside other work, is proposed to the
owner word for word and approved before it's committed.

### Writing game text

Learned rewriting Outleap's How to play card and hex panel with
the owner:

- **Spark curiosity; don't explain.** The How to play card gives just
  enough for a player to work the rest out by playing. No arithmetic,
  rolls or thresholds ("strains your supply lines", not "1 resource per
  fleet beyond the third"). The numbers live in `RULES.md`, linked from
  the card's last page.
- **Cut every needless word, and don't condescend.** If a sentence
  restates what the screen already shows, drop it.
- **Lean into the setting.** Precursor relics, StarGates, factions by
  name ("Cepheid Homeworld", "Vell System"). Flavor that also carries a
  rule is best: "Settlements provide StarGates" explains chaining.
- **No explanatory text in the game UI.** Panels and popups show state
  (titles, icons, counts), not sentences: no hints like "tap a hex to
  aim", no reasons under disabled buttons, no descriptions of terrain.
  Players can read the card. Prefer icons to words for costs and counts
  (Outleap's coin, ringed disc and arrowhead).
- **One noun per thing, everywhere.** Pick the player's word (fleets,
  systems, settlements, resources, "your rival") and use it on the card,
  the panel, buttons and toasts alike. Abbreviations like "RP" are out.
- **The text must match the mechanics.** Check wording against `sim.js`
  before proposing it, and flag a mismatch when the owner's wording
  implies a rule the game doesn't have (orders queued until End turn,
  a jump from a settlement being "safe").
- **How to play cards** in the paged games share one layout: the pages
  stack in one grid cell (`.pages`) so the card never changes size, the
  pager and Back share a row (`.rules-foot`), and the full rules link is
  the last line of the last page.
- **How to propose copy.** One paragraph or item at a time, current text
  and proposed text side by side, and nothing else in the message.
  Render mockups in the real page (Playwright, the game's own CSS) for
  anything visual; don't describe a layout in words. Never write an
  emoji to stand for an in-game icon: it renders as something else.
