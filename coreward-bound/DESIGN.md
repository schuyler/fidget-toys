# Coreward Bound: the relic hunt (design notes)

The plan to replace the race to the core with a hunt: five relics hidden
around the galaxy, placed so that neither civ is nearer to enough of them
to win alone, with #49's neutral systems in the arms making scouting and
travel cost something. The core stays deadly and can't be settled, but
it's no longer the goal.

None of this is built. `RULES.md` describes the game as it is and gets
rewritten when the hunt lands. The current game doesn't need to be kept:
it plays, but it's flawed, and the hunt replaces it rather than sitting
beside it as a setting. `RELIC-FINDINGS.md` holds the experiments this
design draws on; `IDEAS.md` holds what was set aside.

## Why the race doesn't work

Each civ starts at the end of its own arm and every relic is at the
centre. The shortest path to winning is a straight line down your arm to
the core and back, so:

- Nothing away from that line is worth visiting. In 40 early CPU games,
  only 7% of arm and periphery hexes were ever visited.
- The two civs meet only in the core. Fights outside the inner third run
  0.03–0.15 a game (`RELIC-FINDINGS.md`, main).
- Whoever delivers first wins 76–80% of CPU games.

The relic experiments tried moving some relics out of the core. What they
showed:

- **Mirrored pairs make two races, not a contest.** On a map turned 180°
  about the centre, an off-centre relic needs a twin to stay fair, and
  the twins usually land one near each civ. A CPU that goes for relics
  took its own and ignored the other; fights went *down*.
- **Relics equally far from both homes were the one layout that moved
  fights outward**, 1.5 to 23 times as many outside the inner third,
  depending on size and CPU.
- **Relics inside a neutral's territory went untouched**: 1–2% of them
  were picked up, because the CPU never gathers a force to take a
  garrison.
- **Most results were limited by the CPU**: it plans one jump ahead,
  never gathers fleets over several turns, and stalls when both civs need
  one more relic.

## The hunt, in short

- Five relics, placed once at the start, hidden. Deliver three to win.
- No respawns: those five are all there will ever be.
- Placement is balanced per game: at most two relics are nearer either
  home, and the two civs' distance advantages cancel out. So at least one
  relic is equally far from both, and nobody can win from their own half.
- You find a relic by getting a stack close to it. What you find, you
  know; your rival doesn't, until they find it too.
- Four neutral systems (#49) in the arms: hidden, raid stacks that come
  close, block settling nearby, and can be taken as a prize. Relics are
  never placed inside their territories.
- The core is deadly as before. A relic may land there, and does in about
  half of games, but nothing requires it.

## Draft rules

### Relic placement

Each relic's **advantage** is `distance to home 0 − distance to home 1`,
in hexes, straight-line. Negative means nearer civ 0.

1. **Candidate hexes** are every hex that's:
   - at least 4 from either home;
   - outside every neutral's territory (at least 3 hexes from a
     neutral);
   - either in the core, or within 2 hexes of an arm or periphery hex
     (so you can found a settlement near it to anchor sight and
     delivery).
2. Draw five candidates at least 3 apart.
3. Keep the draw only if at most two have a negative advantage, at most
   two have a positive one, and the five advantages sum to zero.
   Otherwise draw again.

Rule 3 is the owner's "mean and median equidistant from both homes",
said per game: the median of five advantages is zero exactly when at most
two fall on each side, and the mean is zero exactly when they sum to
zero. A typical draw is advantages of −5, −1, 0, +2, +4: lopsided in
shape, equal in total, and different every game.

Why straight-line distance is good enough: the real cost of reaching a
relic also depends on voids, dust, chains and where you've settled, but
the galaxy is point-symmetric, so those detours favour neither civ on
average. In one game they're luck on the scale of the dice. The one cost
that doesn't average out is a relic you can't reach at all, which is
what the "within 2 of a settleable hex" filter is for.

Measured with a scratch prototype against #49's neutral placement (200
seeds per size, nothing committed):

| Galaxy | Candidate hexes | Draws needed (mean) | Failed after 2,000 draws | Games with a relic in the core | Mean distance to nearer home |
|---|---|---|---|---|---|
| small | 165 | 124 | 0 | 65% | 7.9 |
| medium | 309 | 258 | 0 | 53% | 9.3 |
| large | 457 | 394 | 1 | 43% | 10.4 |

Two things to settle in the implementation:

- **Rejection sampling needs a fallback.** One large galaxy in 200 failed
  after 2,000 draws. Drawing in order is better: the zero-advantage relic
  first, then up to two on each side, redrawing only the last one to make
  the sum come out. If that still fails, relax the spacing to 2.
- **The core gets a relic in about half of games** (open question 1).
  It's overrepresented because 5 of the 19 core hexes have advantage
  zero, they always pass the reachability filter, and their small
  advantages make the sum easy to balance.

### Finding relics

- A relic is hidden until one of your stacks lands within 1 hex of it,
  on target or by scattering, even if the stack is destroyed on landing
  (lost in space doesn't count). Then it's revealed **to you**. The
  distance is a guess (open question 2).
- Your settlements don't reveal relics, however close. Searching is a
  stack's job.
- A carrier is visible as one, as now, so picking up a relic tells your
  rival it existed.
- Players know the placement rule. Finding relics on your side tells you
  something about where the rest can be. That's intended.

### Picking up, carrying and delivering

As now: hold the hex through your rival's turn, one relic per stack,
carriers never chain, deliver at a working settlement that isn't
besieged. Two changes:

- **No respawns.** A delivered relic is gone from the board for good.
- **A relic lost in space goes back to the hex it started on**, still
  revealed to whoever had found it. A relic dropped by combat or the
  glare stays where it fell, as now.

With five relics and three to win, if all five get delivered, someone has
three. A game can only miss a relic win if relics get stranded or both
civs stop trying; the 60-round limit covers that, scored as now.

### Neutral systems

#49's rules (on `claude/laughing-thompson-eupq28`), with these changes:

- **Always on.** Not a setting.
- **Revealed to each civ separately.** #49 shows a neutral to both civs
  when either finds it. With scouting the point, the civ that pays for
  the scout keeps what it learned. Relics work the same way. Online, both
  devices already hold the whole game, so this only changes what each
  player is shown.
- **No relic inside a territory** (placement above).

Unchanged from #49: four neutrals in two mirrored pairs on arm hexes,
outside the inner third, at least 4 from either home and 5 from each
other. Value = the hex's potential; garrison starts at value + 1. A
territory is every hex within 2. Nobody can found a settlement in a
territory until the neutral is taken. Raids, attacking, taking, and the
neutral's economy as in #49's `RULES.md`.

Why relics stay out of territories: by the same averaging argument as
distance, a relic inside one would be fair on average. But a relic the
CPU won't touch, with no respawns, can stall a game, and if it's the
equidistant relic it removes the contest. That's a breakdown, not noise.
Neutrals still get in the way:

- Raids kill the scouts that wander close.
- A territory blocks settling, which costs delivery points and sight
  anchors along routes.
- A raid can hit a carrier passing through.
- A neutral is a settlement worth taking.

"A neutral guards a relic" is in `IDEAS.md` for when the CPU can take
neutrals.

### The core

As now: every hex within 2 of the centre; can't be settled; a jump into
or out of it that scatters destroys the stack; fleets ending a turn
there roll for the glare. The core blocks line of sight through it. The
equidistant hexes run through the centre, so a contested relic outside
the core usually lies off to one side of it, and the core stands between
it and half of each civ's approaches.

### What goes away

- The seven spawn hexes and the relics that start in and return to the
  core.
- Respawns and their three-round timer.
- The "Neutrals" setting from #49.

## Why it should work

- **It spreads play off the line between the homes.** The line of hexes
  equally far from both homes crosses that line at the centre, at right
  angles. The contested relic sits somewhere along it, out in an arm or a
  void to one side as often as in the core.
- **It forces contact.** At most two relics are nearer each home, so
  three means taking at least one from the middle or from your rival's
  side.
- **Scouting matters.** Relics and neutrals are both hidden, both
  revealed per civ, and neutrals kill scouts. Spreading out to search
  costs fleets; not searching means not knowing where the relics are.
- **Expansion matters.** A relic far from your settlements is risky to
  reach (sight range, scatter) and slow to carry home (no chaining), so
  settling toward relics pays.

What could go wrong:

- **The two side relics each might still be an uncontested race,** with
  everything decided at the middle one. That's better than now (three
  relics decided in one place, the core) but still a single flashpoint.
  Measure it: pickups by relic, and how often each civ takes a relic
  nearer its rival.
- **Long games.** The equidistant-pair experiments ran 17–25 rounds, up
  to 17% hitting the limit. The hunt adds searching and longer carries.
- **Going first might matter more.** Hard to predict; measure it.
- **Luck from hidden information.** A scout that happens the right way
  finds the middle relic first. Knowing the placement rule limits that.

## What the CPU needs

The current CPU (`src/ai.js`, 325 lines) scores each possible jump by
what it lands on, looking one jump ahead (two through a chain). That
can't play the hunt, which needs:

1. **Searching.** Send scouts to cover unexplored candidate hexes,
   weighted by the placement rule (once it has found relics, it can work
   out where the rest may be), and stay clear of known territories.
2. **Goals held over several turns.** Choose a relic, plan a route, and
   keep working toward it, instead of re-scoring from scratch each jump.
   The one-term "seeker" tweak in `RELIC-FINDINGS.md` showed how much even
   a crude version changes results.
3. **Settling toward a goal**, so the relic has a sight anchor and a
   delivery point nearby.
4. **Gathering a force** over several turns to take a neutral or break a
   rival stack, instead of only attacking with what's already in reach.
5. **Not stalling at match point.** With both civs one relic short, the
   relic's value in `landValue` falls below its `8 × threat` penalty and
   neither side moves.
6. **Seeing only what a player sees:** relics and neutrals it has
   revealed, rival stacks as size bands. It still acts only through
   `act()`.

This is probably a rewrite of the move planner rather than new terms in
`landValue`. The build, grow and research logic can mostly stay.

## Implementation steps

Each step is a separate review. Rough order:

1. **Bring #49's code onto a new branch** from main: `sim.js` neutrals,
   their tests, the CPU's neutral handling. Drop the setting (always on),
   make reveals per civ.
2. **Relic placement and the hunt rules in `sim.js`:** placement, per-civ
   relic reveal, no respawns, lost-in-space returning to the start hex.
   Tests in `test/sim.test.js`: the balance rule holds for every seed in
   a range, every relic passes the filters, reveal is per civ, nothing
   respawns. Update `stateHash` for the new state.
3. **The CPU** (above). The longest step. Until it's done, headless
   numbers mostly measure the CPU.
4. **Headless measurements** in `tools/headless.js`, adding: pickups per
   relic by its advantage; how often a civ takes a relic nearer its
   rival; hexes visited; raids; neutrals taken; games at the limit; the
   first mover's and first deliverer's win rates. Targets below.
5. **Interface:** drawing hidden and revealed relics and neutrals per
   player, the reveal moments, narration. No spawn-hex markings. Online,
   each device shows its own player's knowledge.
6. **Words:** `RULES.md` rewritten, the How to play card, `README.md`,
   `CLAUDE.md`. In-game copy proposed to the owner word for word first.
7. **Name**, if it changes (open question 4).
8. `tools/e2e.cjs` and `tools/e2e-two-tab.cjs` updated for the new board.

## What would show it works

From CPU-vs-CPU games once the CPU can play it. The targets are guesses,
set to be clearly better than now:

| Measure | Now (main, `RELIC-FINDINGS.md`) | Target |
|---|---|---|
| Civ-vs-civ fights outside the inner third, per game | 0.03–0.15 | 1+ |
| Games with at least one | 3–11% | half or more |
| First deliverer's win rate | 76–80% | under 70% |
| First mover's win rate | 49–57% | 45–55% |
| Games at the 60-round limit | 1–3% | under 5% |
| Rounds per game | 14–15 | 15–25 |
| Relics taken from the rival's side or the middle, per game | n/a | 1+ |

Then a playtest, because whether people fight more over a relic in the
arms is the actual question and headless runs can't answer it.

## Open questions

1. **Relics in the core.** About half of games put one there. Cap it at
   one relic, make the core rarer by weighting, or leave it as the
   high-risk option it is?
2. **Reveal distance** for relics: 1 hex (land on or next to it) or 2,
   like neutrals? Smaller means more searching and more scouts lost to
   raids.
3. **Three to win of five?** It fits the median rule (2N − 1 relics for N
   to win). Four of seven gives three per side and a longer game; the
   relic-count findings say going first matters more as games lengthen.
4. **The name.** "Coreward Bound" no longer says what the game is about.
   Something nearer the game that inspired it (Outreach) is one
   direction; the owner's call.
5. **Neutral numbers.** #49's garrisons and raid threshold were never
   tuned. Raids on lone scouts are the point now, but whether a neutral
   is worth taking depends on the new CPU and on playtests.
