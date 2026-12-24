# Outleap: the relic hunt (design notes)

The plan to replace the race to the core with a hunt. Seven relics are
hidden anywhere around the galaxy, placed so that their distances from the two homes balance out. Whoever holds four in their
settlements through the rival's turn wins, and relics can be captured
from carriers and from settlements, so none is safe until the game ends.
#49's neutral systems sit in the arms, making scouting and travel cost
something. The core stays deadly and can't be settled, but it's no longer
the goal.

The aim: the two civs meet at the edges of the galaxy and fight there.

The hunt is built: the rules, the CPU, the measurements, the interface,
the words and the browser tests (steps 1–7 below). `RULES.md` describes it as it plays;
this file keeps the reasoning and the numbers. The race it replaced
played, but it was flawed, and the hunt replaced it rather than sitting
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
- Placement is even across the galaxy. Across the seven, the mean
  distance to each home is the same, and so is the median distance. No relic is put on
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
- The core is deadly as before. It gets relics in proportion to its
  size like anywhere else: a third to over half of games have one there,
  and a civ that wants it has to chance the glare.

## Decided with the owner

- Replace the race outright; the current game doesn't need preserving.
- Seven relics, four to win, no respawns.
- Placement balanced by equal mean and median distance to each home,
  never by putting relics on equidistant hexes (that makes them
  predictable), plus the tail check.
- Placement even across the galaxy, the core included.
- Reveal from 1 hex on small galaxies, 2 on medium and large.
- Scouting and raids are the point: they spread play away from the line
  between the homes.
- #49's neutrals always on, relics outside their territories.
- Relics can be captured from carriers and settlements; delivered relics
  stay put; holding four through the rival's turn wins.

## Draft rules

### Relic placement

Each relic's **advantage** is `distance to home 0 − distance to home 1`,
in hexes, straight-line. Negative means nearer civ 0.

1. **Candidate hexes** are every hex that's:
   - at least 4 from either home;
   - outside every neutral's territory (at least 3 hexes from a
     neutral);
   - either in the core, or within 2 hexes of an arm or periphery hex
     that's outside every territory too (so you can found a settlement
     near it to anchor sight and delivery).
2. **Draw seven candidates**, every hex equally likely, at least 3
   apart.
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

Measured with `tools/hunt-sim.js` against #49's neutral placement (500
seeds per size, the full rule):

| Galaxy | Draws needed (mean) | Failed after 5,000 draws | Games with a core relic | Relics in the outer third (of 7) | Relics roughly between the civs (advantage within 3), all / in the outer third | Mean distance to nearer home |
|---|---|---|---|---|---|---|
| small | 126 | 0 | 59% | 4.1 | 2.7 / 1.5 | 7.7 |
| medium | 261 | 0 | 45% | 3.4 | 2.1 / 0.9 | 8.9 |
| large | 423 | 0 | 30% | 3.5 | 2.0 / 0.9 | 10.3 |

**The core isn't avoided.** Its 19 hexes are 4–12% of the candidates
(fewer on bigger galaxies), so with seven relics a core relic in 30–59%
of games is about its share of the area. One relic of seven in the core
isn't the old race: the other six are spread around the galaxy, and the
core is one more place a civ may have to chance to find one.

**Weighting toward the rim was tried and set aside.** Weighting each hex
by the square of its distance from the centre put about 5.5 of 7 relics
in the outer third (against 3.4–4.1) and 1.4–2.0 between the civs out
there (against 0.9–1.5), and almost none in the core. It's a lever if
headless runs or playtests show the civs not meeting away from the
centre, but there's no reason yet to steer relics anywhere.

A third to half of all relics are 9 or more hexes nearer one civ, deep
in its own territory; the rest spread evenly from 0 to 8. So a typical
game gives each civ one or two relics that are clearly its own, and
reaching four means going after the in-between ones or the rival's.

No uniform draw failed in 1,500 games, but one rim-weighted large galaxy
in 500 did, so the implementation needs a fallback (say, relax the
spacing to 2 after a few thousand draws). The draws are
cheap and come from the seeded RNG, so both devices place the same
relics.

### How the placement plays out (two simulations)

Two simulations of the placement rule, 300 games per galaxy size, no
CPU: `node outleap/tools/hunt-sim.js 300` reproduces both (within
a point or two of the tables here, which came from the scratch version
it was cleaned up from). It also takes `balance=jumps|band`,
`weight=rim` and `relics=9 need=5` for the variants below.

**Travel cost.** For each relic, the number of jumps from each home:
2 hexes a jump; dust blocks jumps longer than 1; no stopping in the core
on the way; stopping in a neutral's territory counts double (raid risk).
How far the two civs' totals over all seven relics differ, against a
typical total of 44–53 jumps:

| Galaxy | 0 jumps | 1 | 2 | 3–4 | 5+ | Rounding alone: 2+ | 4+ relics 2+ jumps nearer one civ |
|---|---|---|---|---|---|---|---|
| small | 19% | 37% | 20% | 16% | 3% | 4% | 12% |
| medium | 25% | 36% | 23% | 11% | 2% | 5% | 10% |
| large | 30% | 35% | 21% | 9% | 1% | 2% | 8% |

(Rows sum to 95–98%. The rest are games with a relic on the centre hex,
which needs a stop in the core or an over-range jump, outside this
model.)

Real routes add some imbalance on top of rounding: a difference of 3+
jumps, about 6% of a total, in 10–19% of games. That's a wash, as
expected. Balancing on jump counts instead of hexes is easy to compute
(it was tried: every draw still placed), but it didn't change the race
results below, so the rule stays in hexes.

**An idealised race.** Each civ knows where every relic is. It sends 1
or 2 stacks, which never fight. Each stack goes for the relic it can
reach soonest:
- 1 jump a turn, chaining through its own relic settlements on the way
  out;
- a turn to hold the hex;
- then it founds a settlement at the nearest settleable hex and
  delivers.

A relic counts as **contested** if the rival could stand on it before
the pickup completes. These players are perfectly informed and never
fight, so this is a lower bound on contact.

| Galaxy | Stacks per civ | Contest before anyone has 4 | Trailing civ held 3 when 4 came home | The last relic, when it reached 3–3: in the outer third | …rival within 4 turns of it | Relic settlements of the two civs within 5 hexes |
|---|---|---|---|---|---|---|
| small | 1 | 42% | 95% | 74% | 76% | 53% |
| small | 2 | 51% | 64% | 75% | 90% | 41% |
| medium | 1 | 53% | 93% | 74% | 75% | 43% |
| medium | 2 | 55% | 59% | 76% | 76% | 31% |
| large | 1 | 46% | 92% | 78% | 67% | 30% |
| large | 2 | 50% | 59% | 78% | 70% | 20% |

What it shows:

- **Placement alone doesn't force contact early.** Even perfect
  collectors run into each other before someone has four in only about
  half of games. Two stricter versions of the rule changed that by
  under 5 points: balancing on jumps, and requiring two relics within 3
  hexes of equidistant. Neither is worth adopting.
- **The races are close, and the end of the game forces contact.** When
  one civ brings home its fourth relic, the other usually has three
  (59–95%). With 7 relics and 4 to win, a 3–3 game has one relic left.
  The trailing civ can then either race for it or capture one, because
  four has to be held through its turn. The doc's capture rules are what
  give that moment teeth.
- **The last relic is usually at the edge.** When a game reaches 3–3, the
  remaining relic is in the outer third about three times in four, and
  the rival can reach it within 4 turns in 67–90% of games. The reason:
  each civ takes its easy relics first, and what's left is the awkward,
  far one out at the rim, roughly between them. That is the "meet at the
  edges" the design is after, and it falls out of greedy play rather than
  needing a placement rule.
- **The race model ends in 12–24 turns** with 1 jump a turn and little
  chaining. Real games have more settlements to chain through, and
  fighting and searching too, so this isn't a prediction of game length.

What the model leaves out: searching (relics are hidden in the real
game, which adds wandering and makes contact likelier), fighting,
capture, expansion beyond relic settlements, and the core's glare.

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
- A relic lost in space turns up in a random free hex, hidden from both
  civs (#23). It used to go back to the hex it started on, still revealed
  to whoever had found it; with loose relics in your own settlement now
  delivered, a settlement could have stood on that hex and handed the
  relic to its owner, the rival included.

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
treasure where it was delivered, usually near where it was found, out
across the galaxy. Upkeep (1 RP per fleet beyond the third in a hex) already makes a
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
- **One pair guards a relic each** (#195, measured below): two of the
  seven relics lie on the hexes of one mirrored pair, found with the
  neutral. The other five stay out of territories.
- **Weaker garrisons** (#195): a neutral starts with no fleets and builds
  one a round up to value + 1 (it was value + 1 at the start, levelling
  off at value + 3).

Unchanged from #49: four neutrals in two mirrored pairs on arm hexes,
outside the inner third, at least 4 from either home and 5 from each
other. Value = the hex's potential. A territory is every hex within 2.
Nobody can found a settlement in a territory until the neutral is taken.
Raids, attacking and taking as in #49's `RULES.md`. A neutral raid that
destroys a carrier drops the relic.

Before #195 no relic went in a territory: a relic the CPU won't touch,
with no respawns, can stall a game, and the CPU almost never took a
neutral. Neutrals still get in the way:

- Raids kill the scouts that wander close.
- A territory blocks settling, which costs delivery points and sight
  anchors along routes.
- A raid can hit a carrier passing through.
- A neutral is a settlement worth taking.

### The core

As now: every hex within 2 of the centre; can't be settled; a jump into
or out of it that scatters destroys the stack; fleets ending a turn
there roll for the glare. It blocks line of sight through it, and it
stands between the two civs, so going from one side of the galaxy to the
other means going around it or risking it.

### The edge of the map

The arms are laid out on a hexagon of radius 10, 12 or 14 and stop where
they first reach its rim, so two opposite corners of the hexagon were
open void, far from anything: 40, 24 and 35 hexes a game on small, medium
and large (50 seeds each) were more than 2 hexes from any arm, periphery
or core hex. Nothing could be hidden there and nothing was worth going
there for, but it read as part of the board, and it put the edge of the
map out of sight.

Now the void ends 2 hexes past the galaxy (`voidReach` in `DEFAULTS`;
`voidReach=99` gives the whole hexagon back). `trimVoid` lays the galaxy
out on the full hexagon, then rebuilds the grid without the far void, so
the map's edge follows the galaxy's. A trimmed hex is off the map like
any other: a stack that scatters into one is lost in space. Range is
still counted in straight-line hexes, so a jump can cross a notch where
hexes were trimmed.

Measured with `tools/headless.js 300 galaxy=small,medium,large
voidReach=99,2` (same seeds, old map against new): every column moved
by less than one standard error. Win split 46/54 → 49/51 (small),
45/55 → 49/51 (medium), 49/51 → 50/50 (large), ±3; rounds 24.8 → 23.9,
23.3 → 24.0, 25.9 → 25.9; scatter and lost in space unchanged (5–7% and
0–1% of jumps). Relics are always within 2 hexes of land, so none of the
places a relic can be hidden is trimmed.

### What goes away

- The seven spawn hexes and the relics that start in and return to the
  core.
- Respawns and their three-round timer.
- Delivered relics as a permanent score.
- The "Neutrals" setting from #49.

## Why it should work

- **It spreads play across the galaxy.** Relics are anywhere, so
  searching covers the whole map, not the line between the homes. About
  half of them are in the outer third, and about 2 a game are roughly
  between the civs. #49's neutrals are in the arms, so scouts working
  outward meet raids as well as relics.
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

- **Civs collect quietly on their own sides.** In the idealised race,
  about half of games had no contest until three relics each were home.
  The end of the game still forces contact (see the simulations), but
  the early game may be quiet if searching doesn't bring the civs
  together. Stricter placement didn't help in the model; if it's a
  problem, the levers are elsewhere: reveal distance, neutrals, or rim
  weighting.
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
   using the placement rule to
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

### The CPU as built (step 3)

The move planner was rewritten; build, grow and research mostly stayed.
Each action, the CPU:

- **Gathers what a player could see** (`look`): its settlements and the
  rival's, how many relics each holds, loose relics it has found, rival
  carriers, rival stacks as band guesses and what they could reach next
  turn, and how many relics are unaccounted for (seven, less those held,
  carried, or found lying loose).
- **Works out travel costs** (`field`) from or to a hex, in half-jumps: a
  jump is 2, or 1 into one of its working settlements (it can chain on);
  long jumps only from those settlements; extra for the core, a found
  neutral's territory, and a jump that could scatter out of sight (a
  one-hex hop never scatters). Built once a turn per hex asked about.
- **Lists goals** (`goals`): pick up a found relic (with enough fleets to
  hold the hex and outlast raids), found a settlement near it or near a
  carrier far from home, catch a rival carrier, take a rival settlement
  holding relics (or its last one), take a found neutral. Carriers get a
  delivery goal: the nearest settlement it can be held in, weighed much
  more toward safety when it would be the fourth.
- **Hands goals to stacks** (`plan`): carriers deliver; goals that enough
  fleets can reach this turn take the nearest stacks; one campaign at a
  time gathers at the settlement nearest its target, first founding a
  forward base within a long jump of it if there's none (a jump aimed at
  your own settlement is never lost); then spare fleets search, one per
  scout, and pairs expand. Settlements keep a garrison: all the threat
  at one holding relics, a share elsewhere.
- **Chooses the jump** (`move`) with `preview()`'s real odds, scoring how
  near each landing is to the stack's goal (0.88 per turn away; staying
  anywhere but the goal costs a turn) plus what landing does at once. A
  goal no jump is worth making for is dropped for the turn and the plan
  redone.

Searching: a hex counts as searched once it's within reveal distance of a
hex the civ knows (every landing makes one known; the only other known
hexes are near home and on a found neutral, where no relic can be). Scouts
head for the most unsearched candidate ground per turn of travel, using
the placement filter with found neutrals only.

Pressure: after six rounds with no change in relics held, found or left
to find, relic settlements keep half the threat and one more scout goes
out. When the rival is one relic short, campaigns don't wait for four
settlements. When the rival holds four as its turn is about to start,
nothing is kept back, losses count for nothing, any fight with a 5%+
chance is taken, and searching and expanding stop.

The galaxy is the same for both civs turned 180°, which takes cell `i` to
`N − 1 − i`, so civ 1 looks at cells, stacks and the rest in reverse index
order. Without that, ties broke in opposite directions for the two seats
and civ 1 won 63% of large games. Easy plans no attacks, gives up on
moving a third of the time, and is noisier; Hard beats it 65–85%.

Measured (`tools/headless.js 100`, Hard against Hard):

| Galaxy | First mover wins | At the 60-round limit | Rounds | Relics captured per game | Fourth relic taken back |
|---|---|---|---|---|---|
| small | 39% | 4% | 25.1 | 1.2 | ~25% |
| medium | 42% | 2% | 23.5 | 0.8 | ~50% |
| large | 44% | 2% | 26.4 | 1.2 | ~25% |

Captures swing by about ±0.4 between runs of 100. The first deliverer
wins 57–60% (60 games a size). The fourth-relic column comes from 40
games a size with a scratch script, not headless.

The second seat looked ahead in step 3 (civ 1 won about 56% of 600
games), but those were seeds 1000–1099 played twice each, once with each
civ first, so a galaxy that happened to suit civ 1 counted twice. Over
1,000 galaxies per size (step 4, below) the seat makes no difference.

Rough edges: stacks sometimes go back and forth between neighbouring
hexes when two goals pull about evenly (5–9% of jumps go straight back);
a few small games still stall at 3–3 with the last relic unfound behind
the rival's lines; and the values (relic worth, the 0.88 decay, the
garrison shares) were tuned by eye against these numbers (searched
since: see below).

### Tuning the CPU

The CPU's hand-set values are `TUNING` in `src/ai.js`. `tools/headless.js
try=key:v` plays a variant against the unchanged CPU, alternating seats,
and `galaxy=mix` cycles the sizes. Each variant's win rate is compared
with a control row (the unchanged CPU against itself on the same games),
not with 50%.

A first screen, 1,000 games each, tried every value at about half and
double its distance from the default (relic worth 90 / 150 and +20 / +60
per relic held, decay 0.82 / 0.93, stall 3 / 10 rounds, fight threshold
0.3 / 0.5, campaign odds 0.6 / 0.8, loss cost 12 / 40, garrison caps,
the pressed raid weight 1 / 2.5). Every variant won 48.4–51.9% against a
control of 49.1%, about the spread twenty identical CPUs would show. The
leaders, re-run on 3,000 games each (2,000 of them new galaxies):

| Variant | Wins vs the unchanged CPU | Fights outside the inner third, per game |
|---|---|---|
| control (unchanged) | 49.5% | 1.84 |
| decay 0.76 / 0.80 / 0.82 / 0.85 | 47.5 / 48.7 / 49.8 / 48.1% | 1.97 / 1.87 / 1.91 / 1.85 |
| relic worth +20 per relic held | 50.0% | 1.76 |
| garrisons elsewhere keep 1 | 49.1% | 2.12 |
| the three together (decay 0.82) | 47.6% | 2.18 |

One standard error is about 0.9 points here. decay 0.82's lead in the
screen (+2.8) was the luck of picking the best of twenty, and nothing
beats the current values. Their strength sits on a plateau, so the
values stay. Gains in play are more likely to come from what the CPU
does than from these numbers.

Two values didn't change a single game in the screen and were taken out
of `TUNING` (now fixed constants): the fight threshold, since fights are
ruled in or out by their expected gain first, and home's garrison cap,
since home nearly always holds relics and keeps what a relic settlement
keeps.

One value changes the game without changing strength: other settlements
keeping at most 1 fleet instead of 2 raised fights outside the inner
third from 1.84 to 2.12 a game, with only one side using it. It's a
lever for contact if playtests want more.

### Carriers and goal switching (measured)

Two things looked like CPU weaknesses after step 4; measuring them (300
games, a scratch script) showed one is the galaxy and the other costs
little.

**Carriers are rarely within reach.** A rival carrier is on the board at
about 10 of a civ's turn starts a game. At 89% of them nothing of the
civ's could reach it in one jump, and at 72% nothing was within 6 hexes:
most relics are picked up on the picker's own side (about 4 of 6.6
pickups a game), far from the rival's fleets. A strike with 70%+ odds
(counting every fleet in reach, garrisons too, and true sizes rather
than the bands the CPU sees) came up 0.6 times a game; the CPU made 0.16
of them, and most of the rest were stacks that headed for the carrier
without landing on it. Rival stacks sitting on a loose relic, waiting to
pick it up, look the same (6.4 a game, 0.5 in reach). Better
interception could add at most about 0.4 fights a game. More carriers
caught would need relics between the civs (placement) or slower
carrying (rules), not a different CPU.

**Goal switching is common and mostly useful.** 62% of jumps by stacks
outside our settlements serve a different goal from the one the stack
had last turn, and a stack that switches goes straight back where it
came from 7.4% of the time, against 2.4% for one that keeps its goal.
Most switches are scouts retargeting as ground is covered, gathering
stacks sent to search when the campaign changes target, and pickups
handed between stacks. A trial switch that preferred last turn's
assignments (stacks keep their goal, the campaign keeps its target
unless another is clearly better, scouts pull harder toward their old
target) brought switches down to 56% and going back to 4.6%, but won
49.3 / 48.0 / 48.9% at three strengths against a control of 49.7%
(2,000 games each, ±1.1), with slightly fewer fights away from the
centre. It was taken out again.

### Taking back a fourth (measured)

A civ holding four wins as its next turn starts, so the rival gets one
turn to take a relic settlement. That came up 1.5 times a game, and 33%
were taken back (300 games, `tools/takebacks.js`). With a strike in
reach that the script rated 60%+ (every fleet in reach, true sizes), the CPU took it
back 71% of the time, about what the odds allow. But in 47% of those
last turns nothing could reach any of the rival's relic settlements,
and then it almost never happened (1%). The turns before look the same:
with the rival one relic short (about 12 of a civ's turns a game), 76%
had nothing in reach and 61% had no fleets within a strike of one.

Relics aren't kept at home (12% are): a civ one short holds them in two
or three settlements near where each was found, and only 22% of those
are within a long jump of a rival settlement. A trial switch had a civ
whose rival was one short gather toward the rival's relic settlement
nearest its own settlements even before it could strike, founding a
forward base if needed. It chose that campaign in most turns and
brought the gathering point within a strike more often (58% out of
range, from 85%), but four times in five no spare stack of two was
within four turns to found the base, and few fleets reached the rally:
garrisons on its own relic settlements and upkeep leave little spare.
Takebacks didn't rise, and it won 50.4% against the unchanged CPU's
49.7% (2,000 games each, ±1.1). It was taken out again.

So takebacks are limited by spare force and the distance to the
rival's relic settlements, not by where the CPU gathers. Levers, if
playtests want more: the rules (relics held at fewer settlements, a
longer last turn), the 1-fleet garrison found in the sweep, or
upkeep.

### Guarded relics (measured, #195)

Before this, the CPU attacked a neutral 0.18 times a game and took 0.08
(400 hard-vs-hard games, mixed galaxies). It found them early (about
round 8), but its single campaign slot went to raids on relic
settlements, and when a neutral reached the loop its whole army was
usually smaller than the force needed (279 of 286 skipped). Weighting a
neutral's worth up to ×30 made it attack (0.44 a game) and lose (47.0%
±1.6 against the unchanged CPU).

What a neutral is worth, by giving one to a civ in paired games (the
same seed with no gift; 1,000 each): a free neutral at round 8 won
68.6% against 48.1%, the same as 15 fleets (24 fleets: 68.8%). At round
12 it won 59.7% (9 fleets: 64.1%), at round 16 51.9% (9 fleets: 58.2%).
Worth a lot early, little by the time the CPU could gather the ~9 fleets
a take needed. So the rules, not just the CPU, made going round them
right.

A relic on the hexes of one mirrored pair, among the seven (1,000 games
each, galaxies mixed, the CPU weighting a guarded pickup ×2 and ×4 more
for a fourth):

| Neutrals | Rounds | At the limit | Neutrals taken | Guarded relics picked up | Winner held one | First mover |
|---|---|---|---|---|---|---|
| Before #195 (400 games) | 21.5 | 0% | 0.11 | — | — | 51% |
| Start empty, up to value + 1 | 33.8 | 7.0% | 1.03 | 47% | 70% | 51.0% ±1.6 |
| As above, guarded build 3 more and pay no upkeep | 38.8 | 12.7% | 0.94 | 33% | 54% | 49.6% ±1.6 |

- Garrisons as before (value + 1, up to value + 3), with the CPU as it
  was then, ran 39 rounds, 12.5% at the limit (400 games). Weaker garrisons alone, with no guarded
  relic, changed nothing much (0.18 taken a game).
- The CPU first sent pickup-sized forces at a guarded hex: 61% of those
  attacks had fewer fleets than the garrison, and 68% failed. Its pickup
  now sizes the force for the garrison and gathers for it like a raid.
- The weights doubled its attacks and took 0.4–2.7 rounds off; they
  don't make it stronger (51.6% ±2 against the unweighted CPU).
- Eight relics (six free) ran 27 rounds with 24% of winners holding a
  guarded one; nine (seven free) ran 21 rounds with 11%. Seven was
  chosen for the guarded relics to matter, and games run longer.
- Small galaxies find relics only 1 hex away, so at first only 54% of
  guarded relics were ever found there (13% of small games at the
  limit, 4% by elimination, 35.7 rounds). A guarded relic is now found
  with its neutral: small 29.9 rounds, 6% at the limit, 2% by
  elimination; medium 32.8 rounds, 3%; large 33.5, 2% (400 games each).
  First mover 47–53% ±3 on every size.
- All of this is CPU against CPU, and the CPU gathers slowly. A player
  who gathers sooner should finish faster; a playtest would tell.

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
7. `tools/e2e.cjs` and `tools/e2e-two-tab.cjs` updated for the new board.

The game was called Coreward Bound while it was a race to the core. It
is now Outleap, renamed once the relic hunt replaced the race. "The
Outleap" is the StarForce setting's word for the wildfire spread into the
Primary Known Volume (StarForce Rationale; Scenario 100), and Outreach's
scenario 3 is "The PSL Outleap".

## What would show it works

From CPU-vs-CPU games once the CPU can play it. The targets are guesses,
set to be clearly better than now. Measured: `tools/headless.js 1000
galaxy=small,medium,large first=0,1`, Hard against Hard, 1,000 galaxies
per size played once with each civ moving first (6,000 games):

| Measure | Now (main, `RELIC-FINDINGS.md`) | Target | Measured (small / medium / large) |
|---|---|---|---|
| Civ-vs-civ fights outside the inner third, per game | 0.03–0.15 | 1+ | 1.7 / 1.8 / 2.1 |
| Games with at least one fight outside the inner third | 3–11% | half or more | 50% / 49% / 48% |
| Relics taken from the rival's side or between, or captured, per game | n/a | 1+ | 3.9 / 3.5 / 3.0 |
| First deliverer's win rate | 76–80% | under 65% | 54% / 54% / 52% |
| First mover's win rate | 49–57% | 45–55% | 50% / 47% / 49% |
| Games at the 60-round limit | 1–3% | under 5% | 2% / 1% / 1% |
| Rounds per game | 14–15 | 15–25 | 24.5 / 22.9 / 25.8 |

With 1,000 games a percentage has a standard error of about 1.6 points
(the `±` column rounds it to 2), so two rows differ for real only by
about 4–5 points or more.

Every target is met or on the line: half the games have a fight away
from the centre, and large galaxies run 0.8 rounds over 25. The rest of
step 4's table, per game (the two first-mover rows averaged, which
differ by no more than noise):

| Galaxy | Fights inner / middle / outer third | Pickups: own side / between / rival's | Captured from carriers / with settlements | Lead changes | Fourths reached / taken back | Hexes landed on | Neutral raids / neutrals taken |
|---|---|---|---|---|---|---|---|
| small | 0.6 / 1.1 / 0.7 | 3.9 / 2.5 / 0.2 | 0.13 / 1.05 | 1.2 | 1.4 / 31% | 32% | 7.5 / 0.18 |
| medium | 0.8 / 1.3 / 0.5 | 4.2 / 2.1 / 0.3 | 0.13 / 0.94 | 1.3 | 1.4 / 31% | 29% | 6.3 / 0.06 |
| large | 0.5 / 1.5 / 0.7 | 4.6 / 1.8 / 0.3 | 0.08 / 0.88 | 1.3 | 1.4 / 31% | 28% | 6.0 / 0.11 |

A relic's side is its placement advantage as the picker sees it:
between is within 3 hexes (as in `hunt-sim.js`), else own side or the
rival's. A fourth is taken back if the civ that reached four held no
longer holds four by its next turn.

**Seat and move order.** Civ 1's seat wins 50% (49.8% of 6,000 games),
whoever moves first, and the first mover wins 48.5%, within the target.
A separate check (`tools/mirror.js`) backs this up: turning real mid-game positions 180°
(civs swapped, cell i to N − 1 − i) and running a fresh CPU in both, the
CPU chose the mirrored action every time over 343 turns on all three
sizes, and the sim stayed mirrored through every turn's end (raids, the
core's hazard, income, pickups). The only differences came from scatter
directions and the order dice are drawn in, which are the same odds for
both seats. `raid()`'s lowest-cell tie-break is the one rule that isn't
mirrored, and no tie came up in those games.

What the numbers say about the open worries:

- **Contact is mostly over relics between the civs.** Of 3–4 contested
  relics a game, about 2 are pickups between the civs and only 0.2–0.3
  come from the rival's side. Captures (about 1 a game) are nearly all
  settlements taken, about half of them fourths taken back in the rival's
  last turn (0.4 a game).
  Carriers are almost never caught (0.1 a game).
- **No ping-pong:** about 1.3 lead changes a game and 1–2% at the limit.
- **Going first doesn't matter**, though games run 23–26 rounds.
- **Neutrals are mostly obstacles:** 6–7.5 raids a game, 0.06–0.18
  neutrals taken a game.
- Play reaches about 30% of the galaxy's hexes.

## Open questions

1. **Four of seven,** or five of nine as a long game on large galaxies?
   Nine relics place fine, but each extra relic needed has added 2–3
   rounds in past experiments.
2. **Neutral numbers.** #49's garrisons and raid threshold were never
   tuned. Raids on lone scouts are the point now, but whether a neutral
   is worth taking depends on the new CPU and on playtests.
3. **Rim weighting**, only if the civs don't meet away from the centre
   (see Relic placement).
