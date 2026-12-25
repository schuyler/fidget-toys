# Wooden Ships

A two-ship sailing duel, against the CPU or another person online. You steer; the wind sets your speed. Line up a broadside before your rival does, cross her bow or stern if you can, and don't get caught head to wind with no way on.

Play it at <https://toys.axolotl.club/wooden-ships/>, or serve the repo (`python3 -m http.server 8000`) and open <http://localhost:8000/wooden-ships/>. The rules are in [RULES.md](RULES.md).

## Playing

- Turn the wheel at the bottom of the screen to steer: clockwise and the ship turns clockwise, whichever way she's heading. A quarter turn is full rudder, and it spins back to centre when you let go. It's the same on phones and desktops.
- The two buttons along the bottom fire the broadside facing that way on screen. The cannon shows where the guns point; the ring is the reload.
- Waves roll downwind across the sea. Point your bow too close to where they're coming from and you stop: that's the no-go zone, 45° either side of the wind.
- The sea is bigger than the screen and the view follows you. An arrow on the edge points at the enemy when she's out of sight.
- Free sailing gives you the sea to yourself, with a ship drifting under furled sails to practise your gunnery on. It goes on until you leave.
- Play online / Join with code works as in Dot Swarm: the host sails blue and picks the settings, the guest sails red. After each fight both tap for the next match on the same sea; the loser comes in fresh, the winner keeps her damage, wrecks stay, and the end screen keeps score.
- Watch replay on the end screen sails the whole fight again at four times the speed, seen from above on a map that keeps still, with each ship's track drawn behind her. The strip along the bottom is each side's share of the crew left; tap or drag it to go to any moment. A fight that ranged too far to fit is followed instead. Replays aren't saved: the next match replaces the last.
- Keyboard: → turns clockwise (to starboard) and ← anticlockwise, whichever way she's heading; Z and X fire.

## How it's built

Plain ES modules, no build step, same layout as Dot Swarm.

- `src/sim.js` is the whole game: deterministic, seeded, fixed 30 ticks a second. State is floats, but only `+ − × ÷` and `sqrt` touch it; headings are integers and sines come from a table built with `+` and `×`. That's what lets network play run lockstep: both devices compute the same game from the same inputs.
- `src/ai.js` is the CPU. It plays through the same inputs you do: rudder and two fire buttons.
- `src/net.js` is the network glue: `PROTOCOL`, the input delay, and the adapter for the shared lockstep in `multiplayer/lockstep.js`.
- `src/replay.js` records a match (a copy of the game as it began, and everyone's inputs) and runs it again. The playing, pausing and seeking, and the controls, are shared with Dot Swarm in `shared/replay.js` and `shared/replay-bar.js`.
- `src/render.js`, `src/main.js`, `src/audio.js` are presentation: canvas, input, Web Audio. `main.js` also holds the online session (lobby, handshake, matches on the same sea), copied from Dot Swarm's. The next match itself is `nextRound` in `sim.js`, which both devices run on the same finished game.
- `test/replay.test.js` checks a replay is the match that was played, tick by tick, and `tools/e2e-replay.cjs` drives it in a browser, online too (it starts its own relay).
- `test/sim.test.js` covers the sailing model (no-go zone, keel, rudder), gunnery (raking, reloads), striking, the island and rock generators, rock strikes, matches on the same sea and determinism. `npm test` runs it with the rest of the repo's tests.
- `tools/headless.js` runs CPU-vs-CPU games for tuning: `node wooden-ships/tools/headless.js 40 islands=many wind=gusty`.
- `tools/e2e-local.cjs` drives a real browser (Playwright) through a game. It needs the repo served on port 8765.
- `tools/e2e-free.cjs` does the same for free sailing.
- `tools/sound-sampler.cjs <dir> [scene ...]` renders the sound to WAV and MP3 without playing: scenes for the guns at several distances, sails, wind, the shore, the one-off sounds alone, and a full mix. All sound is synthesized in `src/audio.js` (no sound files); broadsides in the scenes fire 0.4 s a gun, slower than the game's 0.1 s for now. Same server as the browser checks.
- `tools/e2e-two-tab.cjs` plays online between two tabs (`?relay=bc`) and checks both compute the same game, through two matches on the same sea. With `RELAY=ws://127.0.0.1:8788` and `node multiplayer/server.js` running, it goes through the relay and checks leaving too.

## Rough edges

- The sea is about 10 km square and wraps round, so a running fight can drift downwind for ever without hitting a wall. That also means a ship that runs can't be caught, so two minutes without a hit is a draw. Whether two minutes is right for people, who miss more than the CPU does, hasn't been tried.
- The easy CPU sometimes gets itself stuck in shallows against an island (about 1 game in 60 against the hard CPU). The draw clock ends those games after two minutes without a hit.
- The camera zoom (450 m across the screen's short side) is a first guess. Gun range is 300 m, two thirds of that, so the CPU can fire at you from just past the short edges of the screen. Its arrow shows the distance: under 300 m, it's in range.
- Upwind is slow (about 2 knots made good against 14 downwind), so a ship to windward is hard to reach. Whether that's fun is still to be found out.
- The hard CPU uses the weather gauge when it has it, standing off broadside from upwind, but doesn't try to get it. Easy is a lot weaker than hard in CPU-vs-CPU games (hard wins about 90% on the big sea), but how it fares against people is untested.
- Online play has only been tried between two tabs and through a relay on the same machine, not between two phones over the internet. The 133 ms input delay is a guess at what the deployed relay needs; `?delay=N` (in ticks) on the host's page tries others, and the guest plays whatever the host sends.
- The wheel has had little playtesting on a desktop, and none on a wide screen with a mouse. [IDEAS.md](IDEAS.md) has the ideas waiting their turn.

## First two-phone test

Online play hasn't been tried between two phones over the deployed relay yet. When it is, here's what to look at:

- **Setup.** The host opens `?debug` (add `&delay=N` to try another input delay; the guest's phone gets it from the host's). The shared link carries only the room code, so for the guest's corner panel too, the guest opens `?debug` and picks **Join with code** rather than tapping the link. Try one phone on Wi-Fi and one on mobile data at least once.
- **Round trip.** The `?debug` corner panel shows the relay's `rtt`. An input takes effect 4 ticks (133 ms) after it's given, so going by the lockstep's design, inputs should arrive in time while the one-way trip (about half the `rtt`) plus its jitter stays under 133 ms. Note the `rtt` you see; that's the number for choosing a default.
- **Stutter.** The game only steps a tick once the other phone's input for it has arrived, so a late packet shows up as a hitch: ships pause, then catch up. Watch for hitches while sailing in a straight line, not just in a fight. A stall over 600 ms shows WAITING. Count hitches over a minute or two at the default delay, then try `delay=6` (200 ms) and `delay=8` (267 ms).
- **Feel.** Does 133 ms of rudder and gun lag feel sluggish? Is a longer delay that cures the hitches still tolerable?
- **The turned view.** The guest's screen is turned round. Check both players start at the bottom, the fire buttons fire the side they're on, and clockwise on the wheel turns the guest's ship clockwise on the guest's screen too.
- **Leaving and drops.** Switching apps or locking a phone pauses it, and the other shows WAITING. Check that coming back resumes the game, or, if the phone's OS dropped the connection meanwhile, that both say CONNECTION LOST or OPPONENT LEFT and don't hang. Airplane mode mid-game should do the same. Neither phone should ever say OUT OF SYNC; if one does, note the settings and what happened just before.

## Art

The ship sprites and terrain tiles come from the 2022 prototype ([schuyler/wooden-ships](https://github.com/schuyler/wooden-ships)). Their names match Kenney's [Pirate Pack](https://kenney.nl/assets/pirate-pack), which is CC0, but the files haven't been checked against the pack itself yet. Bigger islands get grass inland, palms, plants and rocks on the sand and grass, and the odd wreck on the beach, all from the same tile sheet; the grass edges are cut out of a ready-made island on the sheet, so they're squarer than hand-placed ones would be (see `RULES.md`, Art).
