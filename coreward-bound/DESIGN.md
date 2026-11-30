# Coreward Bound: the relic hunt (design notes)

The plan to replace the race to the core with a hunt. Seven relics are
hidden around the galaxy, mostly out toward the rim, placed so that their
distances from the two homes balance out. Whoever holds four in their
settlements through the rival's turn wins, and relics can be captured
from carriers and from settlements, so none is safe until the game ends.
#49's neutral systems sit in the arms, making scouting and travel cost
something. The core stays deadly and can't be settled, but it's no longer
the goal.

The aim: the two civs meet at the edges of the galaxy and fight there.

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
- Whoever delivers first wins 76–80% of CPU games, and a delivered relic
  can never be lost.

The relic experiments tried moving some relics out of the core. What they
showed:

- **Mirrored pairs make two races, not a contest.** On a map turned 180°
  about the centre, an off-centre relic needs a twin to stay fair, and
  the twins usually land one near each civ. A CPU that goes for relics
  took its own and ignored the other; fights went *down*.
- **Relics equally far from both homes were the one layout that moved
  fights outward**, 1.5 to 23 times as many outside the inner third,
  depending on size and CPU. But placing relics exactly on that line
  makes them predictable, which defeats hiding them; the hunt balances
  the set instead (below).
- **Relics inside a neutral's territory went untouched**: 1–2% of them
  were picked up, because the CPU never gathers a force to take a
  garrison.
- **Most results were limited by the CPU**: it plans one jump ahead,
  never gathers fleets over several turns, and stalls when both civs need
  one more relic.

## The hunt, in short

- Seven relics, placed once at the start and hidden. No respawns.
- Placement favours the rim. Across the seven, the mean distance to each
  home is the same, and so is the median distance. No relic is put on
  any particular hex, so where they are can't be predicted.
- You find a relic by getting a stack near it: 1 hex on small galaxies,
  2 on medium and large. What you find, you know; your rival doesn't,
  until they find it too.
- A delivered relic stays in the settlement it was delivered to. Take
  the settlement and you take its relics. Destroy a carrier and you take
  its relic.
- **Hold four relics in your settlements through your rival's turn to
  win.**
- Four neutral systems (#49) in the arms: hidden, raid stacks that come
  close, block settling nearby, and can be taken as a prize. Relics are
  never placed inside their territories.
- The core is deadly as before. It can hold a relic, but rarely does
  (1–5% of games).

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
2. **Draw seven candidates**, each hex weighted by the square of its
   distance from the centre, so the rim is favoured and the core almost
   never comes up. They must be at least 3 apart, with at most one in the
   core.
3. **Keep the draw only if:**
   - the seven relics' total distance to home 0 equals their total
     distance to home 1 (equal means);
   - their median distance to home 0 equals their median distance to
     home 1 (equal medians);
   - neither civ has four or more relics that are 3 or more hexes nearer
     to it (the tail check, below).

   Otherwise draw again.

Rule 3's first two conditions are the owner's "mean and median
equidistant from both homes". They balance the set without saying where
any relic goes. About 0.5 relics a game land exactly equidistant, by
chance.

Why straight-line distance is good enough: the real cost of reaching a
relic also depends on voids, dust, chains and where you've settled, but
the galaxy is point-symmetric, so those detours favour neither civ on
average. In one game they're luck on the scale of the dice. The one cost
that doesn't average out is a relic you can't reach at all, which is
what the "within 2 of a settleable hex" filter is for.

**The tail check.** Without it, one civ has four or more relics nearer
to it in about half of games, but in most of those the fourth is only 1
or 2 hexes nearer: a wash. The real lean is rarer (500 seeds per size,
before the check):

| Galaxy | 4+ relics nearer one civ by 1+ hex | by 2+ | by 3+ | by 4+ |
|---|---|---|---|---|
| small | 50% | 22% | 5% | 1% |
| medium | 59% | 33% | 15% | 6% |
| large | 58% | 33% | 15% | 6% |

The check removes the 3+ column. It doesn't constrain where any relic
goes, so it doesn't make placement more predictable.

Measured with a scratch prototype against #49's neutral placement (500
seeds per size, the full rule, nothing committed):

| Galaxy | Draws needed (mean) | Failed after 5,000 draws | Games with a core relic | Relics in the outer third (of 7) | Relics roughly between the civs (advantage within 3), all / in the outer third | Mean distance to nearer home |
|---|---|---|---|---|---|---|
| small | 153 | 0 | 5% | 5.9 | 2.4 / 2.0 | 8.1 |
| medium | 321 | 0 | 1% | 5.4 | 1.9 / 1.5 | 9.5 |
| large | 480 | 1 | 1% | 5.5 | 1.8 / 1.4 | 10.9 |

Weighting matters. Drawn uniformly, a third to two-thirds of games had
a relic in the core and only 3.3–4.2 relics were in the outer third.

A third to half of all relics are 9 or more hexes nearer one civ, deep
in its own territory; the rest spread evenly from 0 to 8. So a typical
game gives each civ one or two relics that are clearly its own, and
reaching four means going after the in-between ones, mostly at the rim,
or the rival's.

The implementation needs a fallback for the one draw in 500 that fails
(say, relax the spacing to 2 after a few thousand draws). The draws are
cheap and come from the seeded RNG, so both devices place the same
relics.

### Finding relics

- A relic is hidden until one of your stacks lands within the reveal
  distance of it, on target or by scattering, even if the stack is
  destroyed on landing (lost in space doesn't count). Then it's revealed
  **to you**.
- **Reveal distance:** 1 hex on small galaxies, 2 on medium and large.
  A 1-hex reveal covers 7 hexes and a 2-hex reveal covers 19. Taking
  candidate hexes per (relic × hexes covered) as a rough measure of
  search effort, small at 1 hex (3.4) and large at 2 (3.4) come out the
  same. Medium is 2.3 at 2 hexes and 6.3 at 1, so 2 keeps it nearer the
  others. This ignores how far scouts reach and how fast raids kill
  them; it's a starting point for tuning.
- Your settlements don't reveal relics, however close. Searching is a
  stack's job.
- A carrier is visible as one, as now, and so is a settlement holding
  relics, with how many. Anything you could capture, your rival can see.
- Players know the placement rule. Finding relics tells you something
  about where the rest can be. That's intended.

### Picking up and carrying

As now: a stack picks up a relic lying in its hex by holding the hex
through the rival's turn; one relic per stack; carriers never chain.

- **No respawns.** Seven relics, all game.
- **Capture from a carrier.** When a carrier is destroyed in combat, the
  winning stack takes its relic at once, unless it's already carrying
  one; then the relic drops in the hex. This works for attacker and
  defender alike.
- A carrier destroyed by the glare or by a neutral's raid drops its
  relic in the hex, as now.
- A relic lost in space goes back to the hex it started on, still
  revealed to whoever had found it.

### Holding relics

- **Delivering** works as now: a carrier reaching one of your working
  settlements that isn't besieged, or founding or taking one where it
  stands (delivered at the start of your next turn).
- **A delivered relic stays in that settlement.** It can't be picked up
  or moved again by its owner. Where you deliver is a choice: a new
  settlement near the relic is quick but easy to take (value 1 needs
  `d6 + fleets + Force >= 5`); carrying it home is slow and risky.
- **Taking a settlement takes its relics**, along with the settlement.
  They stay there, now yours.
- A besieged settlement's relics still count for its owner.
- The rule that delivered relics can't be taken by conquest is gone.

Why relics can't be moved once delivered: moving them would let a civ
pile every relic into its home, the deepest and best-defended hex,
which pulls the fight back to the homeworlds. Fixed relics keep the
treasure where it was delivered, usually near the rim where it was
found. Upkeep (1 RP per fleet beyond the third in a hex) already makes a
big garrison expensive.

### Winning

- **Relic win:** at the very start of your turn, before anything else,
  if your settlements hold four or more relics, you win. So a fourth
  relic delivered or captured during your turn gives your rival one turn
  to take one back, the same idea as holding a relic's hex through their
  turn to pick it up.
- **Elimination:** as now.
- **Time:** after 60 rounds, the civ holding more relics wins, then the
  one with more total settlement value. Equal is a draw.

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
neutral's economy as in #49's `RULES.md`. A neutral raid that destroys a
carrier drops the relic; neutrals never hold relics.

Why relics stay out of territories: a relic inside one would be fair on
average. But a relic the CPU won't touch, with no respawns, can stall a
game. That's a breakdown, not noise. Neutrals still get in the way:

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
there roll for the glare. It blocks line of sight through it, and it
stands between the two civs, so going from one side of the galaxy to the
other means going around it or risking it.

### What goes away

- The seven spawn hexes and the relics that start in and return to the
  core.
- Respawns and their three-round timer.
- Delivered relics as a permanent score.
- The "Neutrals" setting from #49.

## Why it should work

- **It sends play to the rim.** About 5.5 of the 7 relics are in the
  outer third, and 1.4–2 a game are out there and roughly between the
  civs. #49's neutrals are in the arms too, so scouts working along the
  rim meet raids as well as relics.
- **It forces contact.** Each civ usually has one or two relics clearly
  its own. Four means taking in-between relics, the rival's, or the
  rival's settlements.
- **No lead is safe.** Relics in settlements can be taken, so a civ that
  delivers early has to defend where it delivered, and a civ behind can
  catch up by raiding. The first deliverer's 76–80% win rate comes from
  relics being permanent; this attacks that directly.
- **Scouting matters.** Relics and neutrals are both hidden, both
  revealed per civ, and neutrals kill scouts. Spreading out to search
  costs fleets; not searching means not knowing where the relics are.
- **Expansion matters.** A relic far from your settlements is risky to
  reach (sight range, scatter) and slow to carry home (no chaining), so
  settling toward relics pays, and those settlements become the targets.

What could go wrong:

- **Civs collect quietly on their own sides.** About half of games still
  give one civ four relics nearer by 1–2 hexes. Capture should punish a
  civ that never defends, but if headless runs show parallel collecting,
  a loose fix is to require at least two relics with advantage within 3.
  That's a band about 7 hexes wide, not a line, so it stays
  unpredictable.
- **Ping-pong.** With capture, relics can change hands back and forth
  and games may not end. Watch games at the 60-round limit and the
  number of lead changes.
- **Snowball by capture.** Taking a settlement holding two relics moves
  the gap between the civs by four. That may make a lucky siege
  decisive.
- **Long games.** The equidistant-pair experiments ran 17–25 rounds, up
  to 17% hitting the limit. The hunt adds searching, longer carries and
  recapture.
- **Going first might matter more** as games lengthen. In the relic-count
  experiments, needing 5 relics gave the first mover 59–66%.
- **Luck from hidden information.** A scout that happens the right way
  finds a relic first. Knowing the placement rule limits that.

## What the CPU needs

The current CPU (`src/ai.js`, 325 lines) scores each possible jump by
what it lands on, looking one jump ahead (two through a chain). That
can't play the hunt, which needs:

1. **Searching.** Send scouts to cover unexplored candidate hexes,
   favouring the rim as placement does, using the placement rule to
   narrow where unfound relics can be, and staying clear of known
   territories.
2. **Goals held over several turns.** Choose a relic or a target
   settlement, plan a route, and keep working toward it, instead of
   re-scoring from scratch each jump. The one-term "seeker" tweak in
   `RELIC-FINDINGS.md` showed how much even a crude version changes
   results.
3. **Settling toward a goal**, so a relic has a sight anchor and a
   delivery point nearby, and choosing where to deliver given how
   exposed that settlement is.
4. **Defending relic settlements** and **attacking the rival's**,
   weighing a settlement by the relics it holds.
5. **Gathering a force** over several turns to take a neutral or a
   defended settlement, instead of only attacking with what's already in
   reach.
6. **Not stalling at match point.** With both civs one relic short, the
   relic's value in `landValue` falls below its `8 × threat` penalty and
   neither side moves.
7. **Seeing only what a player sees:** relics and neutrals it has
   revealed, rival stacks as size bands. It still acts only through
   `act()`.

This is probably a rewrite of the move planner rather than new terms in
`landValue`. The build, grow and research logic can mostly stay.

## Implementation steps

Each step is a separate review. Rough order:

1. **Bring #49's code onto a new branch** from main: `sim.js` neutrals,
   their tests, the CPU's neutral handling. Drop the setting (always on),
   make reveals per civ.
2. **The hunt rules in `sim.js`:** placement, per-civ relic reveal, no
   respawns, lost-in-space returning to the start hex, relics stored per
   settlement, capture from carriers and settlements, the start-of-turn
   win check. Tests in `test/sim.test.js`: the placement rule holds for
   every seed in a range and every relic passes the filters; reveal is
   per civ; nothing respawns; taking a settlement moves its relics;
   killing a carrier hands over its relic; four held at the start of
   your turn wins and four reached mid-turn doesn't yet. Update
   `stateHash` for the new state.
3. **The CPU** (above). The longest step. Until it's done, headless
   numbers mostly measure the CPU.
4. **Headless measurements** in `tools/headless.js`, adding: fights by
   distance from the centre; pickups per relic by its advantage; relics
   taken from the rival's side or between; relics captured from carriers
   and from settlements; lead changes; hexes visited; raids; neutrals
   taken; games at the limit; the first mover's and first deliverer's
   win rates. Targets below.
5. **Interface:** drawing hidden and revealed relics and neutrals per
   player, relics held in settlements, the reveal and capture moments,
   narration. The status bar's relic count becomes relics held (◆ n/4).
   No spawn-hex markings. Online, each device shows its own player's
   knowledge.
6. **Words:** `RULES.md` rewritten, the How to play card, `README.md`,
   `CLAUDE.md`. In-game copy proposed to the owner word for word first.
7. **Name**, if it changes (open question 1).
8. `tools/e2e.cjs` and `tools/e2e-two-tab.cjs` updated for the new board.

## What would show it works

From CPU-vs-CPU games once the CPU can play it. The targets are guesses,
set to be clearly better than now:

| Measure | Now (main, `RELIC-FINDINGS.md`) | Target |
|---|---|---|
| Civ-vs-civ fights in the outer third, per game | ~0 (fights outside the inner third: 0.03–0.15) | 1+ |
| Games with at least one fight outside the inner third | 3–11% | half or more |
| Relics taken from the rival's side or between, or captured, per game | n/a | 1+ |
| First deliverer's win rate | 76–80% | under 65% |
| First mover's win rate | 49–57% | 45–55% |
| Games at the 60-round limit | 1–3% | under 5% |
| Rounds per game | 14–15 | 15–25 |

Then a playtest, because whether people meet and fight at the edges is
the actual question and headless runs can't answer it.

## Open questions

1. **The name.** "Coreward Bound" no longer says what the game is about.
   Something nearer the game that inspired it (Outreach) is one
   direction; the owner's call.
2. **Four of seven,** or five of nine as a long game on large galaxies?
   Nine relics place fine, but each extra relic needed has added 2–3
   rounds in past experiments.
3. **Capture from a carrier at once, or by holding the hex?** The draft
   hands the relic to the winner at once, since a fight already happened.
   Making it drop and wait a turn would be more uniform with pickup.
4. **Neutral numbers.** #49's garrisons and raid threshold were never
   tuned. Raids on lone scouts are the point now, but whether a neutral
   is worth taking depends on the new CPU and on playtests.
5. **Rim weighting.** Distance from the centre squared is the first thing
   tried; cubed puts a few more relics in the outer third (5.8–6.3 of 7
   before the tail check). Tune once there are fights to count.
