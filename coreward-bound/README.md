# Coreward Bound

Two civilizations jump fleets across a spiral galaxy, racing to carry three relics out of its core.

Jumps are instant but inaccurate. Tap a stack, tap a hex, and before you commit the game shows the odds of landing on target and every hex you might scatter to, with a red ✕ on the ones where you'd be lost. The longer the jump, the worse the miss. Settle hexes to make resources, build fleets, and research techs that stretch your range or steady your aim. A chain of settlements lets a stack cross half the galaxy in one turn. Land on a relic near the centre and hold it through the CPU's turn, then run it to one of your settlements before the CPU catches you. Don't linger: the core's glare can destroy fleets that end a turn there. Taking every one of its settlements also wins.

You play the CPU (Easy or Hard) on a small, medium or large galaxy. An optional setting adds four neutral systems in the arms: unowned, garrisoned, and they raid stacks that stray within 2 hexes. It's off by default. The [full rules](RULES.md) cover the numbers.

## Running it

No build step, but browsers won't load ES modules from `file://`, so serve the repo:

```
python3 -m http.server 8000
```

Then open <http://localhost:8000/coreward-bound/>.

## Tests

```
npm test                                    # rules, headless (node:test)
npm run typecheck                           # sim.js, hex.js, rng.js, ai.js
node coreward-bound/tools/headless.js 40    # CPU-vs-CPU games, for tuning
node coreward-bound/tools/e2e.cjs           # in a browser; needs the repo served on port 8765
```

`headless.js` takes any sim parameter as `key=value`, and a comma list sweeps it: `galaxy=small,medium,large`, `level0=hard level1=easy`.

## Rough edges

This is the first playable version. Things I know about:

- Games are short: about 12 rounds between two CPUs, nearly all won by relics. Whoever delivers the first relic wins about 90% of the time; a delivered relic (+1 to everything) snowballs. Most of the map never gets visited. [IDEAS.md](IDEAS.md) lists the fixes we're considering.
- The CPU rarely picks a fight it isn't sure of, so CPU-vs-CPU games average less than one battle. It also leaves its settlements thinly guarded, which a person can punish.
- Hard is better than Easy, but not by a lot: Hard wins about two games in three against it.
- Neutral systems are new and barely tested: in CPU games they mostly get routed around, and their numbers are guesses. Stances (cooperate, neutral, hostile), diplomacy with neutrals, tech trading and network play aren't in the game yet. See [IDEAS.md](IDEAS.md).
- No sound.
