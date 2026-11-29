# Coreward Bound: relic count, scattered relics and neutrals

Findings from one round of headless experiments (November 2026), with
recommendations. None of this is in the game. Every number below comes
from CPU-vs-CPU games, and the CPU has limits that shape several results;
the interpretation section says where.

The three questions:

1. Should the number of relics needed to win become a player setting, and
   what should its default be?
2. Would relics scattered around the galaxy, most still in the core, give
   the two civs something to fight over away from the core?
3. Should neutrals ([#49](https://github.com/schuyler/fidget-toys/pull/49))
   guard those scattered relics, or be closed?

## Recommendations

1. **Relic count: offer 3, 4 and 5, and keep 3 as the default.** Each extra
   relic adds 2–3 rounds and makes the first relic matter less, but it
   also makes going first matter more. At 5, the civ that moves first wins
   59–66% of games. Four buys little that's measurable over three: the first
   deliverer's win rate drops 3–5 points, within the noise. With 3 as the
   default, default games stay byte-identical. If playtests say games feel
   short, 4 is the one to try.
2. **Don't build scattered relics as a setting yet.** Only one layout moved
   fights out of the core with both CPUs: the centre relic plus a mirrored
   pair on hexes about equally far from both homes. It didn't add fights; it
   moved them, and games got 2–10 rounds longer, with up to a sixth hitting
   the 60-round limit. Much of that is the CPU: it stalls at match point and
   can't see a relic more than one jump away. Headless runs can't say
   whether scattered relics work until the CPU can plan past one jump. If
   you want to try it in play first, a hidden `?relics=scatter` override
   (like Wooden Ships' `?steer=drag`) is cheap and commits to nothing.
3. **Close #49.** Neutrals guarding the scattered relics didn't change how
   often the civs fight per round. The CPU rarely takes a neutral, so the
   guarded relics mostly stayed put, and games got longer still. As a
   stand-alone rule, against current main, neutrals still mostly raid
   scouts and change nothing else measurable. The design is already in
   IDEAS.md and the branch stays on GitHub. Revisit it after the CPU can
   gather a force over several turns, which is the same missing piece
   behind most of the results here.

The finding that matters most for future work is geometric, not about the
CPU: on a map turned 180° about the centre, the centre is the only hex
that maps to itself. A relic that is equally fair to both civs in every
game can only sit at the centre. Off-centre relics have to come in
mirrored pairs, and a pair usually gives each civ one near itself, which
makes two races rather than a fight. The one exception is a pair on the
line of hexes equally far from both homes.

## Method

- A scratch harness ran Hard vs Hard CPU games: seeds 1000–1199 (200 games
  per row) unless noted, on all three galaxy sizes. The rule variants were
  scratch edits to a copy of `src/sim.js`. Nothing was committed.
- **Two CPUs.** *Stock* is `src/ai.js` as on main. *Seeker* is the stock
  CPU plus one scoring term (about 20 lines): stacks of 2 or more fleets
  prefer jumps that close distance to the nearest relic lying outside the
  core, within 12 hexes, and relic carriers prefer jumps toward their
  nearest working settlement. The stock CPU only scores targets within one
  jump (two with a chain), so it never heads for a relic it can't reach
  this turn. Running both shows which results come from that limit and
  which come from the rule.
- **Measurements:**
  - *Fights out*: civ-vs-civ combats per game in a hex outside the inner
    third of the map (ring × 3 > radius: outside ring 3, 4 and 4 on small,
    medium and large). Fights with neutrals aren't counted.
  - *Games with one*: % of games with at least one fight out.
  - *All fights*: civ-vs-civ combats per game anywhere.
  - *Pickups out*: % of relic pickups outside the inner third.
  - *First deliverer*: % of games won by the civ that delivered the first
    relic.
  - *Mover*: % of games won by the civ that moves first.
  - *At limit*: % of games that reached the 60-round limit. No game ended by
    elimination, so the rest ended by relics.
- Sampling error: with 200 games, a percentage has a standard error of
  about 3.5 points, so differences under 7 points are noise.

### The layouts tried

The core spawn hexes are the centre and its six neighbours, as on main.
*Outer sites* are hexes outside ring 3, not on the outermost ring, and at
least 4 hexes from both homes, filtered by one of:

| Sites | Which hexes |
|---|---|
| anywhere | every outer site |
| arms | arm and periphery hexes only |
| mid | the middle third of the radius, any terrain |
| midvoid | the middle third, void only |
| bisector | hexes whose distances to the two homes differ by at most 1 |

On top of the sites, each layout chooses where relics start and respawn:

| Layout | Start | Respawns |
|---|---|---|
| Main (baseline) | 3 in the core | core |
| Respawn scatter | 3 in the core | 50% to an outer site, the rest to the core |
| Outer pair | centre + one mirrored pair on outer sites (3 in all) | 33% to an outer site |
| Two singles | centre + two single relics on hexes exactly equidistant from both homes | 33% to an outer site |
| Guarded pair | as Outer pair on bisector sites, with a neutral system (#49 rules, garrison = value + 1) on each outer relic | 33% to a hex where a neutral still stands |

A respawn never lands on a stack, a relic or a settlement. A relic lost in
space still goes back to the core.

## Measurements

### Relic count (main, stock CPU, 200 games per row)

| Galaxy | Relics | Rounds | First deliverer | Mover | All fights | Fights out |
|---|---|---|---|---|---|---|
| small | 3 | 14.8 | 80% | 57% | 0.80 | 0.15 |
| small | 4 | 17.5 | 76% | 62% | 1.16 | 0.22 |
| small | 5 | 20.8 | 66% | 66% | 1.56 | 0.35 |
| medium | 3 | 13.8 | 76% | 50% | 0.82 | 0.06 |
| medium | 4 | 16.4 | 73% | 54% | 1.15 | 0.09 |
| medium | 5 | 18.7 | 66% | 60% | 1.46 | 0.14 |
| large | 3 | 15.0 | 78% | 49% | 0.72 | 0.03 |
| large | 4 | 17.4 | 73% | 52% | 1.25 | 0.05 |
| large | 5 | 19.6 | 62% | 59% | 1.60 | 0.10 |

Almost every game ended by relics (95–100%).

### Relic placement (200 games per row)

**Small**

| Layout | CPU | Rounds | First deliverer | Mover | All fights | Fights out | Games with one | Pickups out | At limit |
|---|---|---|---|---|---|---|---|---|---|
| Main | stock | 14.8 | 80% | 57% | 0.80 | 0.15 | 10% | 0% | 3% |
| Main | seeker | 14.8 | 80% | 56% | 0.79 | 0.15 | 11% | 0% | 3% |
| Respawn scatter (bisector) | stock | 16.7 | 73% | 56% | 0.92 | 0.28 | 19% | 10% | 5% |
| Respawn scatter (bisector) | seeker | 16.1 | 75% | 56% | 0.79 | 0.27 | 19% | 13% | 5% |
| Outer pair (arms) | stock | 15.8 | 67% | 55% | 0.70 | 0.32 | 17% | 51% | 4% |
| Outer pair (arms) | seeker | 12.1 | 70% | 48% | 0.41 | 0.11 | 9% | 55% | 0% |
| Outer pair (bisector) | stock | 24.3 | 71% | 57% | 0.92 | 0.54 | 37% | 43% | 17% |
| Outer pair (bisector) | seeker | 17.1 | 70% | 58% | 0.58 | 0.24 | 16% | 49% | 7% |
| Guarded pair (bisector) | stock | 30.2 | 72% | 58% | 1.13 | 0.69 | 44% | 1% | 22% |
| Guarded pair (bisector) | seeker | 25.9 | 73% | 71% | 0.65 | 0.29 | 20% | 20% | 17% |

**Medium**

| Layout | CPU | Rounds | First deliverer | Mover | All fights | Fights out | Games with one | Pickups out | At limit |
|---|---|---|---|---|---|---|---|---|---|
| Main | stock | 13.8 | 76% | 50% | 0.82 | 0.06 | 5% | 0% | 1% |
| Main | seeker | 13.8 | 71% | 51% | 0.75 | 0.04 | 4% | 0% | 1% |
| Respawn scatter (bisector) | stock | 15.2 | 71% | 53% | 0.93 | 0.18 | 12% | 6% | 2% |
| Respawn scatter (bisector) | seeker | 15.3 | 71% | 55% | 0.79 | 0.09 | 8% | 8% | 3% |
| Outer pair (arms) | stock | 17.8 | 68% | 57% | 0.85 | 0.30 | 22% | 40% | 3% |
| Outer pair (arms) | seeker | 14.2 | 64% | 49% | 0.41 | 0.07 | 4% | 47% | 2% |
| Outer pair (bisector) | stock | 21.9 | 64% | 58% | 1.10 | 0.57 | 36% | 33% | 8% |
| Outer pair (bisector) | seeker | 18.3 | 70% | 62% | 0.53 | 0.21 | 15% | 41% | 7% |
| Guarded pair (bisector) | stock | 25.3 | 74% | 59% | 1.08 | 0.43 | 27% | 2% | 10% |
| Guarded pair (bisector) | seeker | 27.9 | 75% | 61% | 0.80 | 0.37 | 22% | 19% | 18% |

**Large**

| Layout | CPU | Rounds | First deliverer | Mover | All fights | Fights out | Games with one | Pickups out | At limit |
|---|---|---|---|---|---|---|---|---|---|
| Main | stock | 15.0 | 78% | 49% | 0.72 | 0.03 | 3% | 0% | 1% |
| Main | seeker | 15.0 | 78% | 50% | 0.72 | 0.03 | 3% | 0% | 1% |
| Respawn scatter (bisector) | stock | 16.9 | 73% | 50% | 0.92 | 0.13 | 9% | 7% | 2% |
| Respawn scatter (bisector) | seeker | 16.0 | 75% | 50% | 0.78 | 0.10 | 9% | 9% | 1% |
| Outer pair (arms) | stock | 18.9 | 73% | 57% | 0.78 | 0.30 | 20% | 38% | 4% |
| Outer pair (arms) | seeker | 15.7 | 67% | 56% | 0.39 | 0.09 | 5% | 49% | 3% |
| Outer pair (bisector) | stock | 24.7 | 65% | 56% | 1.27 | 0.68 | 45% | 35% | 10% |
| Outer pair (bisector) | seeker | 19.7 | 75% | 51% | 0.68 | 0.39 | 24% | 46% | 6% |
| Guarded pair (bisector) | stock | 25.9 | 64% | 62% | 1.40 | 0.70 | 44% | 2% | 9% |
| Guarded pair (bisector) | seeker | 31.2 | 77% | 62% | 0.95 | 0.59 | 34% | 21% | 24% |

The other site filters (anywhere, mid, midvoid) and the two-singles
layout were measured on 100 games per row and gave nothing better than
the rows above:

- Outer pairs on anywhere, mid or midvoid sites behaved like arms: the
  seeker CPU took the pair fast, and fights out fell to 0.02–0.19.
- Two singles matched the bisector pair for fights out with the stock CPU
  (0.56–0.57). With the seeker CPU it stalled more: 8–18% of games reached
  the limit.
- Respawn scatter on arms, anywhere, mid or midvoid sites put only 4–16%
  of pickups outside the inner third.

### #49 neutrals against current main (2 pairs, relics as on main, 200 games per row)

| Galaxy | CPU | Rounds | First deliverer | Mover | All fights | Fights out | Raids | Neutrals taken |
|---|---|---|---|---|---|---|---|---|
| small | main, no neutrals (stock) | 14.8 | 80% | 57% | 0.80 | 0.15 | – | – |
| small | stock | 15.9 | 78% | 57% | 0.70 | 0.06 | 3.13 | 0.06 |
| small | seeker | 15.9 | 78% | 55% | 0.73 | 0.06 | 3.15 | 0.06 |
| medium | main, no neutrals (stock) | 13.8 | 76% | 50% | 0.82 | 0.06 | – | – |
| medium | stock | 14.9 | 71% | 56% | 0.81 | 0.03 | 1.57 | 0.01 |
| medium | seeker | 14.8 | 73% | 56% | 0.76 | 0.01 | 1.58 | 0.01 |
| large | main, no neutrals (stock) | 15.0 | 78% | 49% | 0.72 | 0.03 | – | – |
| large | stock | 15.3 | 78% | 53% | 0.78 | 0.03 | 1.24 | 0 |
| large | seeker | 15.5 | 78% | 53% | 0.71 | 0.02 | 1.24 | 0.01 |

Raids and neutrals taken are per game. Settlement counts at the end were
unchanged (15.9, 16.7 and 22.4 against 15.9, 16.1 and 22.4).

## Interpretation

**Fights follow the relics, but the CPU doesn't fight more.** Moving
relics outward moved fights outward, but no layout raised the number of
fights much: every row is 0.4–1.4 per game. More relics to win did,
because a longer game gives more chances. The stock CPU fights only when
its simulated odds are at least 35% and the expected value is positive,
and that caution, not the relic layout, sets the ceiling (README already
lists this as a rough edge). These runs can't say whether people would
fight more over an outer relic.

**Mirrored pairs make parallel races.** This is geometry, and the seeker
CPU shows it. An outer pair in the arms puts one relic on each civ's side.
The seeker, which actually goes for relics, takes its own and leaves the
other's alone. Fights out stay at about baseline (0.07–0.11), total fights
halve, and on small the game gets shorter. The stock CPU looks better
(0.30–0.32) only because it stumbles into the rival's relic late. Pairs
anywhere off the bisector behave the same way.

**The bisector pair is the one layout that holds up.** Both of its hexes
are about equally far from both homes, so neither is "yours". Fights out
went up over main by about 1.5–3.5 times on small, 5–10 on medium and
13–23 on large (more where main has almost none), depending on the CPU.
They happened in 15–45% of games instead of 3–11%. But:

- Games ran 17–25 rounds instead of 14–15, and 6–17% reached the turn
  limit. I traced the stalls I looked at. At 2 relics each, both CPUs
  build big stacks, the relic's value in `landValue` falls below its
  `8 × threat` penalty, and neither side goes for the last relic. The stock
  CPU also can't see a relic more than one jump away. The seeker cut the
  limit games from 17% to 7% on small and from 10% to 6% on large, but not
  on medium (8% to 7%). Both are CPU limits. Whether a person at match
  point would feel the same standoff is an open question.
- The first deliverer's win rate fell somewhat with the stock CPU on
  medium and large (64–65% against 76–78%), but not with the seeker
  (70–75%). This doesn't clearly fix the snowball.
- The mover's win rate rose on medium with the seeker (62% against 51%),
  and nowhere else beyond the noise.

**Respawn scatter barely does anything.** With all three relics starting in
the core, a game is decided after about 4–5 pickups, so at most two or
three respawns happen, and half of those land outside the inner third.
Only 6–13% of pickups were away from the core.

**Guards make the outer relics dead weight for the CPU.** With a neutral on
each outer relic, almost no outer relic was picked up: 1–2% of pickups
with the stock CPU, about 20% with the seeker. The CPU took a neutral in
about one game in ten or fewer (stock), or a bit under once a game
(seeker).
Games got longer again (25–31 rounds), and 9–24% reached the limit. Fights
out per game moved both ways (0.29–0.70 against 0.21–0.68 unguarded), and
per round they were about the same as the unguarded pair or lower (0.019
against 0.020 on large with the seeker; 0.017 against 0.026 on medium
with the stock CPU). Where there were more fights, longer games explain
them, not the guards. This
is the limit #49 already found: a garrison of 4–6 is a fight the CPU
won't pick, and it never gathers a force over several turns to take one.
Neutrals might give a person a reason to raid in the arms; the headless
runs can't show it.

**#49 on its own still does very little.** Re-run against current main,
neutrals raid 1–3 times a game, mostly at scouts. They're taken about once
in twenty games or less, and they add up to about a round. Fights outside the
inner third didn't rise (0.01–0.06 against 0.03–0.15). The mover's edge
might rise on medium (56% against 50%), just past the noise. The CPU's
limits explain most of this, as #49's own write-up said.

**More relics to win trades one imbalance for another.** At 5 relics the
first relic decides 62–66% of games, against 76–80% at 3, but the civ that
moves first wins 59–66%. My guess, untested: in a longer game the first
mover's tempo compounds, and the second player's 1 RP head start stays
fixed. If 5 becomes a real choice, the compensation might need to grow
with the relic count.

## What would make the next round of measurements worth more

Most of the "no effect" results above are as much about the CPU as about
the rules. Three CPU limits keep showing up:

1. It plans one jump at a time. The seeker term, about 20 lines, changed
   relic results a lot: in the arms pair it turned a fight into a race,
   and in the bisector pair it cut limit games on two galaxy sizes out of
   three. A proper "head for objective X over several turns" would be
   worth more.
2. It never gathers fleets over several turns for a target, so neutrals
   and big stacks are never attacked.
3. It stalls at match point: with both civs one relic short, `threat`
   swamps the relic's value.

Fixing these is CPU work with no rule change, and it would make every
later experiment (scatter, neutrals, stances) measurable. I'd do that
before building any of the arm-contest ideas.

## Reproducing

The scratch changes aren't committed. To rebuild them:

- `sim.js`: new params `outer`, `outerStart`, `outerShare`, `outerSingle`
  and `coreStart`. Compute the outer sites at the end of `makeGalaxy`,
  after every existing RNG draw, so the galaxies match main. Place
  `outerStart` mirrored pairs (`i`, `rotate(g, i)`). At respawn, roll
  `outerShare`% on the game RNG and, on a hit, draw from the free outer
  sites (no relic, stack or settlement) instead of `freeSpawns`. With every
  param at its default, nothing extra draws from the RNG. Checked: 60 games
  with every option off (and #49's code present with `neutrals: 0`) ended
  with the same state hash as on main.
- Neutral guards: apply #49's `sim.js` and `ai.js` diff onto that copy.
  Only the DEFAULTS hunk conflicts. Then, in `placeNeutrals`, put one
  neutral (value = the hex's potential, minimum 1) on each outer starting
  relic instead of #49's own placement.
- Seeker CPU: in `move()`, add to each candidate jump's score `4 × (d(from,
  R) − d(to, R))` for the nearest relic `R` outside the core within 12 hexes
  (stacks of 2+ fleets without a relic), or `6 × (d(from, S) − d(to, S))`
  toward the nearest working settlement `S` for a carrier.
- Measurements are counted from the events `act` returns: `combat`
  (attacker and defender both civs), `pickup`, `deliver`, `flip` (taking a
  neutral has `from` < 0) and `raid`.
