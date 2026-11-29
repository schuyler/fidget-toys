# Star Troopers — Rules (draft)

Two small squads fight over a patch of a colony world, one soldier at a
time. Every trooper has a pool of task points per turn to spend on
moving, shooting, dodging and keeping watch, and every hit it takes comes
out of that same pool. Both sides plan their orders in secret, then the
whole turn plays out at once.

Turn-based. You pick a faction and command its squad; the CPU picks
another. The first version is you against the CPU only. Playing another
person comes later, over the network (see Later).

An homage to Tom Walczyk's *StarSoldier* (SPI, 1977). The factions'
numbers are the original species' numbers. See the notes at the end for
what it borrows and what it changes.

> **Draft.** *Star Troopers* is a working title. Apart from the faction
> numbers, every number here is a starting guess, to be tuned with
> headless CPU-vs-CPU games. Questions still open are marked **(open)**.

## The field

- A hex map, about 13 cells across and 19 tall in portrait **(open:
  sizes)**. Generated from the game's seed.
- Every cell is one of:

  | Terrain | Move cost | Cover | Line of sight |
  |---|---|---|---|
  | **Open** | 1 | 0 | clear |
  | **Brush** | 2 | 1 | clear |
  | **Ruins** | 2 | 2 | blocks |
  | **High ground** | 2 to climb onto, 1 along | 1 | clear; see below |
  | **Rock** | impassable | — | blocks |
  | **Building** | 2 | 3 | blocks, even from high ground |

- Some cells are **victory hexes** (see Scenarios). Every victory hex
  is a building: a depot, a relay station, something worth holding.
  Holding an objective means holding the best cover on the map, as
  urban terrain was the strongest cover in the original.
- Maps are mirror images top to bottom, reflected across the centre
  row. (Not rotated 180°: on this grid a rotated map has no cell at its
  centre.) Assault maps use the same mirrored terrain, but have a
  defender's half and an attacker's half.
- Each squad starts one row in from its own edge, inside a deployment
  zone of the three rows nearest that edge. Troopers are placed
  automatically, mirrored where the map is. **(open: let the player
  place them)**

## Troopers

- Each side fields a squad of troopers from one faction.
- A trooper has:
  - a **pool** of task points, set by its faction;
  - **shock**, starting at 0. Hits add shock. A trooper's usable points
    each turn are `pool − shock`. A trooper whose shock reaches its
    pool is **down** and out of the game;
  - its faction's **Aim** and **Recovery**.
- Any number of troopers, of either side, may share a cell, and move
  through or into one (rule 8.0). Crowding costs you: a shot at a cell
  hits every enemy in it, and a blast hits everyone (see Shooting).

### Factions

Each player picks one at game start. Any pairing is allowed, including
mirror matches.

| Faction | Homage to | Pool | Aim | Recovery | Value |
|---|---|---|---|---|---|
| **Terrans** | Humans | 9 | 2 | 3 | 14 |
| **Orrin** | L'Chal Dah | 12 | 2 | 1 | 15 |
| **Vell** | Rame | 6 | 4 | 2 | 14 |

- **The Terrans** are middling at everything except bouncing back.
  Recovery 3 is a third of their pool, so a trooper that gets out of
  the line of fire is soon back in the fight.
- **The Orrin** have the deepest pool, so they can do more in a turn
  and take more punishment. But they barely recover, so every hit they
  take sticks around.
- **The Vell** have the smallest pool, and the best Aim by far, which
  makes both their shots and their dodging count double. A Vell that's
  seen and isn't dodging is in trouble.

**Value** is pool + Aim + Recovery, and it's how forces are measured
against each other. The tuning tools' default squad is **4 troopers**; the
browser game's forces are under Settings.

## Orders

Each game-turn has two **stages** (see A turn). At the start of each
stage both sides plot orders for every trooper, in secret. The CPU plots
without seeing yours. A trooper's points for the stage are split between
five tasks:

- **Move:** plot a path, paying each cell's move cost.
- **Fire:** pick one enemy in line of sight and put any number of points
  into a shot at it.
- **Dodge:** points put into staying low and moving unpredictably. They
  make every shot at this trooper harder this turn.
- **Overwatch:** points held back to shoot the first enemy that shows
  itself during movement (see A turn).
- **Launch:** at least 3 points to fire a guided bomb at a cell (see
  Launched weapons).

A trooper can do all five in one stage, as long as the points add up.

- In the first stage a trooper can spend up to **6 points**.
- In the second it can spend whatever it didn't spend in the first,
  again up to 6.
- Points left unspent in the second stage are wasted.

So a Vell (pool 6) that goes all-out in the first stage has nothing left
to dodge or move with in the second, while an Orrin (pool 12) can spend 6
in each. This is the original's rule, and its designers' notes say it's
there for exactly this reason: the Rame "have the advantage of being able
to concentrate on attacking with a maximum strength of twenty-four in a
given Stage, and the disadvantage of having to stretch six Task Points
to last an entire Game-turn."

## Shooting

This is the draft formula, the tuning tools' default. The browser game
plays the 1977 rules instead (`combat=dice`, `defence=original`): the
defence is the original's terrain value, +1 per 10 cells of range or part of 10, +1 per
point plotted to be spent moving, plus dodge, and a shot that beats it by
+1 or more rolls two dice on the original's results table (see Parameters
and Notes).

```
attack  = fire points × Aim
defence = cover            (of the cell the target is in when shot)
        + floor(range / 2)
        + floor(cells the target plotted to move / 2)
        + dodge points × Aim
        + 1 if the target is dug in (see Assault)
```

- If `attack < defence`, the shot misses.
- Otherwise it deals `floor((attack − defence) / 3)` shock.
- **Noise (setting, off by default):** when it's on, a shot that didn't
  miss also adds one of −1, 0, 0 or +1 to its shock, chosen at random
  (minimum 0). The average stays the same. Near-threshold shots
  sometimes land and marginal ones sometimes don't, so a dug-in trooper
  is never entirely safe.
- There's no combined fire: every shot is worked out on its own, and
  their shock adds up.
- **A shot hits the whole cell:** it's aimed at a trooper, but resolved,
  separately, against every enemy in that trooper's cell (rule 9.35).
- **Not into a cell holding a friend** (rule 9.14): a trooper can't shoot
  at an enemy sharing a cell with one of its own side, unless that's the
  shooter's own cell. Since shots come from where everyone stands at the
  start of the stage, you know this while plotting. So a trooper that
  walks into an enemy's cell shields it from the rest of its squad,
  though not from the trooper itself, or from bombs.

For example, a Terran trooper puts 6 points into a shot (attack 12)
at another standing in the open 4 cells away (range 2). With no dodge,
that's `floor(10 / 3) = 3` shock. If the target had put 2 points into
dodging (+4), it would have taken `floor(6 / 3) = 2`.

### Line of sight

- Trace a straight line between the centres of the two cells. Rock and
  ruins block it, unless they're the cell at either end. A line running
  exactly along an edge between two cells is blocked only if both cells
  block.
- A trooper on high ground sees over ruins (but not rock), and so can
  be seen over them.
- Troopers never block line of sight. **(open)**

### Command (parameter, off by default; on in the browser game)

After the original's Command Communication (rule 16.0). With it on:

- About 1 in 5 Terran troopers are leaders, and 3 in 7 Orrin, after the
  original's unit chart. The Vell have no leaders: like the Rame, a
  joint mind, they're always in command.
- A trooper is **in command** if it's a leader, or if the terrain value
  of its cell plus the range rating to the nearest friendly leader (1
  per 5 cells) is no more than its current points. With no leader left,
  nobody else is.
- At the start of each stage, troopers in command shoot and launch
  first. The shock they cause lands before everyone else's turn: a
  trooper downed by it does nothing, and a hurt one loses those points
  from its shot first, then from its launch (a launch cut below 3 points
  doesn't happen). The original lets the player choose which tasks lose
  points; this fixes the order.

In CPU-vs-CPU games it's active (Terran troopers, with one leader to a
squad of six, are out of command about a third of the time, mostly
after losing their leader) but changes win rates by only a point or two.
Most Terrans damage comes from bombs, and losses before launching rarely
cancel one.

### Swarms (setting, off by default)

After the Rame's Killer Swarm (rule 23.1). With it on:

- Vell deploy in stacks of three, after the original's Rame swarm.
- **Pooled dodge:** every Vell in a cell counts the dodge of all the
  other Vell of its side there against direct fire (rule 23.11).
- **Pooled fire:** a swarm of three that all put the same points into a
  shot at the same target make one attack at three times the strength
  (rule 23.12; List's "maximum effort" was 72).
- Anyone can share a cell, so what swarming adds is the pooling. The
  price is the same as for anyone crowding: a shot at the cell hits every
  member, and so does a blast. Overwatch still picks one target.
- A side's Vell in a cell form swarms of three, by trooper number, and
  any left over act alone. In the interface a swarm is one counter with
  one plot; the CPU also plays each swarm as one piece. Nobody can split
  a swarm on purpose yet. **(open: a split action)**

Measured so far, swarms make the Vell worse, not better: bombs hit all
three members, and the CPU doesn't yet play swarms well (it rarely dodges
enough to make bombs scatter, and never splits). In the original the
Rame swarms also flew, with cheap movement and full countermeasures in
the air, which we don't model.

### Launched weapons

Every trooper carries guided bombs, after the original's Guided Positron
Bomb. The original's tactics advice was to "hole up in mountainous or
wooded terrain to avoid enemy DF and spend all TPs on LW and CM": hide
from direct fire, and lob bombs, which need no line of sight.

- **Launching:** plot a target cell and at least 3 points. Bombs leave
  alongside the fire phase, from where their launchers stand (a trooper
  hit by fire in the same part of the stage still gets its launch off,
  as in the original, where fire casualties take effect after the launch
  segment), and go off after movement, so a target that moves away
  escapes.
- **Does it land where it was aimed?** Work out
  `Aim × points − (range rating + countermeasures)`, where the range
  rating is 1 per 5 cells (rounded up) and the countermeasures are the
  dodge (points × Aim) of everyone, friend or enemy, within the blast
  radius of the target cell (rule 10.12). Zero or more and it lands.
  Below zero, roll a die on the original's scatter table (10.4):

  | Die | −1 | −2 | −3 | −4 | −5 | −6 or less |
  |---|---|---|---|---|---|---|
  | 1 | — | — | — | — | — | 1 |
  | 2 | — | — | — | — | 1 | 1 |
  | 3 | — | — | 1 | 1 | 1 | 2 |
  | 4 | — | 1 | 1 | 1 | 2 | 2 |
  | 5 | 1 | 1 | 1 | 2 | 2 | 3 |
  | 6 | 1 | 2 | 2 | 2 | 3 | 3 |

  A dash means it lands where it was aimed; a number is how many cells
  it scatters, in a straight line in a random direction. One that
  scatters off the map is lost.
- **The blast:** strength 30 in the cell where it goes off, 15 one cell
  away, 5 two cells away. It only spreads into cells within 2 points of
  movement at the original's terrain costs (rule 10.3: the terrain
  values below), so it reaches into open ground and ruins next door but
  not into brush or buildings, and only open ground two cells away.
- **Damage:** divide the strength by the original's terrain value of
  the trooper's cell (open 1, ruins 2, brush and high ground 3,
  buildings 6) to get odds.
  - Under the 1977 rules (`combat=dice`, the browser game), roll two
    dice on the original's launched weapons table (26.2), whose columns
    are 1–5, 6–10, 11–15, 16–20, 21–25 and 26 or more to 1. Odds under
    1 to 1 do nothing. The result is points lost or a **stun**: no
    shock, but no recovery that stage (rule 10.37). A direct hit in the
    open (30 to 1) loses about 8 points on average, and 9 or more on a
    roll of 7 or less.
    `combat=mean` takes each column's average instead, with no stuns.
  - Under the draft formula (the tuning tools' default), count anything
    above 10 to 1 as 10 to 1 and divide by 2.5, rounding down. A direct
    hit in the open deals 4; on a building, 2. This was written before
    the table turned up and is about half as strong.
- Blasts hit everyone, friends included, and count as being hit, so no
  recovery that stage.

### Preview

When you plot a shot, the game shows what it would deal if the target
neither dodges nor moves, and how many dodge points would cancel it
completely. You know the arithmetic; what you don't know is their
orders. Under the 1977 tables the loss is an average over the two dice.

## A turn

A game-turn is two stages, and each stage runs the whole sequence below.

1. **Plot:** both sides plot orders for this stage, then commit.
2. **Fire:** every shot is resolved from where everyone starts the turn,
   all at the same time. Shock is applied together afterwards, so a
   trooper that goes down this phase still fires. Defence uses the
   target's plotted movement and dodge, because they're already on the
   move.
3. **Move:** troopers move along their paths one cell per step, all at
   once.
   - Nobody blocks anybody: troopers pass through and stop in cells
     whoever is there.
   - **Overwatch:** after each step, every trooper with overwatch
     points that hasn't fired yet shoots the nearest enemy that moved
     that step and ended it in its line of sight, within 6 cells, and
     not in a cell holding one of the watcher's side (unless it's the
     watcher's own). Enemies standing still don't set it off. All overwatch in a
     step resolves together, at `overwatch points × Aim`, against the
     usual defence. Each trooper's overwatch fires once per stage.
   - **Pinned:** a trooper that takes shock from overwatch stops where
     it is.
   - A trooper that goes down stops and is removed at the end of the
     step.
   - **Bombs go off:** each bomb checks whether it scatters, then
     explodes. All blasts land together.
4. **Recovery:** every trooper that took no shock this stage removes
   shock equal to its Recovery. Since there are two stages, a trooper
   that stays out of the line of fire recovers twice a game-turn: a
   Terran trooper, at Recovery 3, can shake off 6 shock a turn.
5. **Control:** victory hexes change hands (see below).
6. **Win check.** The turn limit counts whole game-turns.

## Scenarios

### Victory hexes

- A victory hex becomes yours at the end of a turn if one of your
  troopers is on it and no enemy trooper is on it too or next to it.
  Two sides reaching a hex together leave it contested.
- It stays yours after you leave, until the enemy takes it the same way.
  Holding a hex means taking it and keeping it, not standing on it at
  the right moment.

### Meeting

Equal squads, symmetric map. Three victory hexes, starting neutral,
placed at random each game so the map stays a mirror image:

- Usually (three games in four) one on the centre row and a mirror
  pair: one hex 2 or 3 rows towards you, the other the same distance
  towards the enemy, in the same column.
- Otherwise all three on the centre row.
- Columns are random, and no two hexes are closer than three cells.

- Hold all three at the end of a turn to win.
- At the end of turn 12, whoever holds more wins. Equal holdings are a
  draw.

### Assault

One side attacks and the other defends. Either faction can take either
role; you pick yours in settings.

- **The defender** fields a standard squad and starts holding three
  victory hexes in its half. Its troopers start **dug in**: +1 defence
  while they're still in their deployment zone and haven't left it.
- **The attacker** fields the fewest troopers whose total value is at
  least **1.2 ×** the defender's. For example, against 4 Terrans (56),
  that's 5 Terrans (70) or 5 Orrin (75).
- The attacker wins at the end of any turn in which it holds **two** of
  the three victory hexes. It doesn't need to be stronger everywhere,
  just in the right two places, so the defender has to guess where the
  push is coming.
- The defender wins if turn 12 ends without that.
- **(open: the surplus, somewhere around 1.2–1.5 ×, and the turn
  limit, around 10–14, both tuned headlessly)**

### Elimination

In any scenario, a side with no troopers left loses at once.

## Controls

Portrait first, built for a phone. You play the bottom squad, in blue.

- **Looking around:** drag the map to scroll, pinch (or use the mouse
  wheel) to zoom. Zoomed all the way out, the whole map fits.
- **Selecting:** tap one of your troopers, or its chip in the bar at the
  bottom. The cells it can reach are shaded, cells it can't see are
  darkened, and enemies it can't shoot from where it stands are dimmed.
- **Moving:** drag the trooper to where it should end up, or tap a shaded
  cell. While you drag, a label says what the cell costs and how many
  enemies could see it there. The route is the cheapest one, and among the
  cheapest, the one that spends the least time in enemy view. Drop the
  trooper back on itself to cancel the move. If the move needs points
  you've put into dodge or overwatch, it takes them, dodge first. It never
  takes points from a shot or a bomb.
- **Shooting:** tap an enemy the trooper can see. A popover sets the
  points and shows the preview (see Preview).
- **Everything else:** tap the selected trooper again for a popover with
  dodge, overwatch, **Bomb…** (then tap the cell to aim at; it puts in the
  fewest points that land the bomb if nobody dodges near it and the rest
  into dodge, and shows the blast, the chance it lands, and a warning if
  one of yours will be in it), and quick orders:
  - **⟳ Last:** last stage's shot (if the target is still in sight),
    dodge and overwatch, without the move. Points that went into a bomb,
    or a shot at a target that's gone, go into dodge.
  - **Hold + watch:** stay put, a third of the points into dodge, the rest
    into overwatch.
  - **To cover:** the empty cover in reach nearest a victory hex you don't hold,
    the rest into dodge.
  - **Fall back:** an empty cell in reach no enemy can see, the rest into
    dodge, so it can recover.
- **Shared cells:** troopers sharing a cell are drawn smaller, around its
  centre, yours first. Tap the one you mean. The chips in the bar
  select yours too.
- **Swarms** (with the setting on) are one counter with one plot, which
  every member carries out.
- **Committing:** the bar shows the selected trooper's points for this
  stage as pips, coloured by task, and in the first stage how many it will
  have in the second if it isn't hit. **Repeat all** gives every trooper
  with no orders its ⟳ Last orders. **Commit** with troopers still
  unplotted asks whether to do the same or leave them idle.
- **Watching:** the stage plays back in order: fire (troopers in command
  first, as their own wave), bombs launching, movement step by step with
  overwatch shots as they happen, then bombs going off, recovery and
  captures. Tap to skip. **Log** lists every shot with its attack,
  defence and dice roll, where each bomb landed, and the CPU's orders;
  from there, **Replay stage** plays it again.
- Victory hexes show their owner's colour, and the top bar shows the turn
  and who holds what. Everything on the field is visible, including enemy
  shock: the ring round each trooper is its pool left. Only orders are
  secret. **(open: fog of war)**
- The end screen shows how long you spent plotting and how many taps it
  took, per plot. Whether plotting 4–8 troopers twice a turn is bearable
  on a phone is the main thing the first playtests are for.

## Settings

The browser game has six, remembered between visits:

| Setting | Choices |
|---|---|
| You | Terrans, Orrin, Vell |
| Enemy | Terrans, Orrin, Vell |
| CPU | Easy, Hard |
| Forces | Lighter (4 Orrin, 6 Terrans or 6 Vell a side), Standard (6, 8 or 8) |
| Terrain | Open, Some, Dense |
| Vell swarms | Off, On |

For playtesting, it plays Meeting with the 1977 rules: `combat=dice`,
`defence=original`, `command=1`. The forces are the two best-measured
candidates under those rules (see Notes) and live in one table in
`src/settings.js`. Assault, map size and noise aren't offered yet.

## Parameters

| Name | Default | Meaning |
|---|---|---|
| `squad` | 4 | Troopers in a squad (tuning default) |
| `rangeStep` | 2 | Cells per +1 defence from range |
| `motionStep` | 2 | Plotted cells moved per +1 defence |
| `damageDivisor` | 3 | Shock = margin ÷ this, rounded down |
| `stages` | 2 | Stages per game-turn (1 for a simpler, one-plot turn) |
| `stageCap` | 6 | Most points a trooper spends in one stage |
| `maxShot` | 0 | Tuning: most points in one shot (0 = no cap) |
| `overwatchRange` | 6 | How far overwatch reaches |
| `launched` | 1 | Launched weapons on (1) or off (0) |
| `minLaunch` | 3 | Fewest points a launch takes |
| `blastPer` | 2.5 | Draft formula only: blast shock = odds ÷ this |
| `blastOddsCap` | 10 | Draft formula only: blast odds above this count as this |
| `surplusPct` | 120 | Attacker's value as a percentage of the defender's |
| `holdToWin` | 2 | Victory hexes the attacker needs in Assault |
| `turnLimit` | 12 | Turns before a scenario is decided |
| `swarm` | 0 | Vell swarms on (1) or off (0) |
| `command` | 0 | Command Communication on (1) or off (0) |
| `combat` | formula | Damage: `formula`, `dice` (the 1977 tables) or `mean` (their averages) |
| `defence` | draft | `draft`, or `original` (terrain values, 1 per 10 cells of range or part of 10, 1 per point moved) |
| `noise` | 0 | 0 = off, 1 = ±1 on shots that land |
| `coverScale` | 1 | Tuning: multiplies every cover value |
| `recoverWhenHit` | 0 | Tuning: 1 = troopers recover even when hit |
| `hexTerrain` | building | Tuning: what victory hexes stand on (`building`, `ruins`, `brush`, `open`) |
| `dodgeAimCap` | 0 | Tuning: dodge counts at most this much per point (0 = full Aim) |
| `seed` | random | Same seed and same orders = same game |

## Later

None of this is in the first version, but it's the plan.

- **The Xenos**, homage to the Xenophobes: pool 9, Aim 1, Recovery 1,
  value 11. Bad at everything, and they make up for it with neutron
  bombs and numbers.
- **Neutron bombs** (Xenos only): plot a target cell. The bomb lands at
  the end of movement, may scatter a cell or two, and wrecks whatever it
  hits, leaving a crater. The only defence is not being there.
  **(open: numbers)**
- **Killer Swarm** (Vell only): up to three adjacent Vell merge into a
  single piece that pools their points and acts as one trooper, as in
  the original, where three Rame made a soldier with a pool of 18. It
  can also split again. **(open: how merging and splitting work)**
- **Orbital support.** An Assault attacker has a ship overhead, but only
  on a schedule, when its orbit brings it past:
  - The ship is overhead for 2 turns out of every 5. The first pass
    falls on turn 2, 3 or 4, chosen by the seed, and the whole schedule
    is shown on a turn strip from the start. Both sides know when it's
    coming.
  - During a pass, the attacker can call **one strike**. A trooper
    spends 3 points and picks a target cell in its line of sight.
  - The strike lands at the end of movement, on the target cell and
    the six around it, so anyone who saw it coming has had the turn to
    get clear. It hits every trooper there, the attacker's included, at
    attack 12, against the usual defence without the range term.
  - The game then has a rhythm: the defender spreads out and digs in
    before a pass, and the attacker times its push for one.
- **Breakthrough:** an attacker that must get troopers off the far
  edge.
- **Wildlife:** a neutral predator that attacks whoever's nearest.
- **Fog of war.**
- **Network play against another person,** using the shared network
  play support being built for this repo. Each player is on their own
  device; Fidget Toys games never put two players on one screen, so
  there's no pass-and-play. Simultaneous orders suit this well: each
  side sends only its committed orders for the turn, and both devices
  run the same deterministic turn from them. Neither side sees the
  other's orders until both have committed. The dice become shared
  too: each turn's seed is made from both players' contributions,
  revealed only after both have committed, so nobody can know the rolls
  in advance. The design is under "Simultaneous orders" in
  [multiplayer/README.md](../multiplayer/README.md). **(open: what
  happens when one player is slow to commit, such as a plotting timer)**

## Notes

- **Deterministic core.** As in Dot Army and Coreward Bound, the game
  logic uses integer state and a seeded random generator, and nothing
  else. With simultaneous orders this pays off twice: each side only
  ever needs to send its orders, which makes lockstep network play
  simple, and the headless tuner can run thousands of turns.
- **Tuning.** `node star-troopers/tools/headless.js 100 key=value ...`
  plays CPU-vs-CPU games without a browser and prints win rates, game
  length, how often a single shot takes down an unhurt trooper, how
  often shots can't beat defence, and how often games stall. A comma
  list sweeps a parameter, so `faction0=terrans,orrin,vell
  faction1=terrans,orrin,vell` plays every pairing. The CPU is crude,
  so these numbers find broken settings, not good ones.
- **Why victory hexes are placed symmetrically.** Meeting's hexes used
  to sit at fixed places on the centre line; now they move, but always
  as a mirror image (see Meeting). Asymmetric layouts were tried and
  measured: mirror matches, hard CPUs, 20 games on each of 240 maps,
  looking at how far single maps' win rates spread compared with chance
  (1.0 is chance; the fixed centre line measured 1.05, and these
  layouts 0.94).
  - A pair matched by distance from each side, but not mirror images
    (one flipped across the middle column): 1.52, roughly an 8-point
    lean on a typical map. All of it came from the flipped pairs;
    mirror pairs showed none.
  - The same, matched by movement cost instead of distance: no better
    (1.59–1.87). Copying the terrain around one hex onto the other:
    worse on the maps it applied to.
  - Unmirrored terrain with hexes matched by each side's movement cost:
    about 7, a 27-point lean, with four maps in ten won 80% or more by
    one side. With no matching at all it was 8.6, so the cost matching
    helped only a little.
  - So fairness here comes from symmetry. Variety comes from the
    terrain, which is new every game, and from where the hexes go.
  - With the current layouts, measured on the browser settings (200
    games per pairing, half from each side), fewer games end with one
    side holding all three (21–42%, was 29–63%) and more in
    elimination. Games run about half a turn to a turn and a half
    longer. The Orrin do better against the Terrans (Lighter: Terrans
    won 57%, was 64%; Standard: 33%, was 47%), and the Terrans do
    better against the Vell on Standard (75%, was 66%). The other
    pairings moved by less than the ±7-point noise. Starting one row in from the edge
    instead of two added a few tenths of a turn and didn't change
    faction balance.
- **Tune the formulas, not the factions.** The faction numbers are the
  original's and stay put. What the original turned into damage with
  dice and a results table, this game does with a fixed formula, and
  that changes the balance. The first draft made everything kill
  everything: a Vell's 6 points at Aim 4 took down a fresh Terrans
  trooper in one shot, and games were over by turn 5. Damage divided by
  3 rather than 2, and range counting every 2 cells rather than 3,
  slowed that down.
- **Where balance stands (open).** Measured in CPU-vs-CPU games, 200 per
  pairing, half from each side of the map, so each figure is good to
  about ±7 points.
  - Mirror matches are fair, which is the check that the simulation and
    the CPU don't favour a side.
  - With two-stage turns (the current default), the Vell no longer beat
    everyone: the Orrin beat them about 70% of the time. That's what
    the original's designers built two stages for.
  - The Terrans lose to everyone: about 80–95% against the Orrin and
    about 92% against the Vell. They deal almost no damage. An Orrin
    spends 6 + 6 points a game-turn and a Terran 6 + 3, with the same
    Aim, so in direct fire alone the Terrans are simply weaker. In the
    original their answer was recovery (up to 6 shock a game-turn while
    unhit) and launched weapons, whose damage doesn't depend on
    Efficiency: a blast hits at a fixed strength (30 in its hex, 15 and
    5 further out) divided by the target's terrain value, and
    Efficiency only decides whether a guided weapon lands where it was
    aimed. List's tactics article says "the bulk of the damage to the
    enemy will be done by Launched Weapons."
  - With launched weapons in (the current default), the Terrans finally
    deal real damage: about 1 shock per trooper-turn, up from 0.04, most
    of it from bombs. Games are faster (5–6 turns) and mostly end by
    fighting, not at the turn limit. But because a bomb's damage ignores
    Aim, the pool becomes the deciding number: it's both how much a
    trooper can take and how many bombs it can throw. The Orrin (pool
    12) now beat everyone: about 85–93% against the Terrans and 98%+
    against the Vell. Their weakness, Recovery 1, only tells in long
    fights, and games are short.
  - So each piece of the original added so far has shifted the
    imbalance to whichever number the rest of the system rewards. The
    original balanced its scenarios with force composition as much as
    rules, so matching forces by measured strength, rather than equal
    headcounts, is the obvious next lever. It leaves the factions
    untouched.
  - **Measured force matching** (`tools/forces.js`, every combination of
    2–8 troopers a side, then the best candidates at 300 games a
    pairing): one Orrin is worth about 1.5–1.6 Terrans, and one Terran
    about 1.3 Vell. The three ratios agree with each other, which is a
    sign they're measuring something real. The most even whole-number
    table is **4 Orrin = 6 Terrans = 8 Vell**: Orrin 52% against
    Terrans, Vell 44% against Terrans, Orrin 41% against Vell, games
    about 6–7 turns, mostly ending by fighting. The worth of a trooper
    isn't quite constant with squad size (the Vell fall off in bigger
    fights), so the table only holds near these sizes. Measured with
    the CPU and the stand-in bomb tables, so it needs human play to
    confirm. In List's points, those forces are 84, 84 and 84 if an
    Orrin is worth 21 and a Vell 10.5, against his 15 and 14. **(open:
    adopt as the Meeting forces)**
  - **With the 1977 tables** (`combat=dice defence=original`; the charts
    turned up after the measurements above): troopers spend about
    two-thirds of their time in cover, and bombs and direct fire share
    the damage, much as the original describes. Force matching changes:
    - One Orrin is worth about 1.4 Terrans, which is the original's own
      ratio: its unit chart prices a ten-soldier Human squad the same as
      a seven-soldier L'Chal Dah squad. 7 Orrin against 10 Terrans
      comes out 39–61.
    - Vell and Terrans are roughly one for one, the Vell slightly
      ahead. In the original, six Rame cost the same as ten Humans; the
      difference is everything the Rame had that the Vell don't yet
      (Killer Swarm, always in command so firing first, and
      countermeasures that work fully in the air).
    - The three don't sit on one scale: the Orrin beat the Vell by more
      than the other two ratios predict, so no whole-number table is
      even all round. The best found are 6 Orrin / 8 Terrans / 8 Vell
      (53, 70 and 55: Orrin over Terrans, Vell over Terrans, Orrin over
      Vell) and 4 / 6 / 6 (38, 68, 54), over 300 games a pairing.
    - **(open: adopt the 1977 tables as the default, and which forces)**
  - **The CPU is now a big factor.** Teaching it that dodging and leaving
    the blast radius protect against bombs made it clearly better as the
    Terrans and the Orrin (beating the old CPU 148–52 and 133–65 in
    mirror matches) but no better as the Vell (94–100). Vell against
    Terrans at 6 a side dropped from 67% to 34% as a result. Every
    balance figure here is partly a measure of how well the CPU plays
    each faction, so CPU changes need checking against the old CPU
    before their balance effects are trusted.
  - **Shared cells** (rule 8.0; troopers used to be one to a cell, and
    moves into the same cell, or swaps, blocked both troopers for the
    rest of the stage). Before the change, blocks were 1–2% of moving
    orders in CPU games, but 74% of them were two troopers, one from each
    side, bouncing off the same victory hex. Measured on the browser
    settings, 300 games a pairing, half from each side (about ±5 points
    on each figure):
    - Most pairings moved by less than the noise. The Vell did better
      against the Terrans on Lighter (Terrans won 59%, was 72%).
    - Draws rose a little in mirror matches (up to 3–4%), and games run
      about 0.3 of a turn longer.
    - In about half of all stages, a trooper and an enemy share a victory
      hex: the CPU walks onto a hex the enemy is on to contest it, and
      nobody else from either side can then shoot into it. Whether that
      makes good play, or just a scrum, is for human playtests.
    - Swarms still make the Vell much worse.
    - **Under the draft formula (the tuning tools' default) games now
      stall:** in 40 games, 55% draws and every game to the turn limit
      (was 5% and 30%). The two sides' takers reach a centre hex
      together and stay; neither CPU bombs a cell one of its own is in,
      and in a building neither can hurt the other much. The 1977
      tables do enough damage to break this up. **(open)**
  - Most games still run to the turn limit and are settled by hexes
    held.
  - History, briefly: one-stage turns with a 6-point shot cap left the
    Vell untouchable in cover, since nothing limited dodging; capping
    dodge at ×2 or ×3 per point just moved the imbalance around; a
    per-turn spending cap flattened the factions; the original's large
    terrain values (urban 6) without launched weapons turned the game
    into a standoff the Orrin won on staying power. The CPU once
    ignored cover because victory hexes sat in open ground; they're
    buildings now, and troopers split into one taker per hex and
    supporters.
- **Why noise starts off.** Not knowing the other side's orders is
  already plenty of uncertainty, and the interesting kind. The worry
  with pure arithmetic is that defence can become absolute: two squads
  in cover, dodging, unable to hurt each other. That's a guess. Dot
  Army's front-three facing produced exactly that kind of wall, but
  recovery and objectives may be enough to break it here. Headless
  games will tell: how often nobody deals shock for several turns
  running, how long games last, and how often the side ahead at
  half-time loses. If noise 0 doesn't stall, it stays off.
- **The CPU varies its own orders.** It weighs a few candidate orders
  against what you're likely to do, then picks among the good ones at
  random (from the seeded generator), rather than always making the
  single best reply. A CPU that always makes the best reply to its
  prediction is easy to bait.
- **Homage.** Tom Walczyk's *StarSoldier* (SPI, 1977; developed by
  B.E. Hessel, art by Redmond A. Simonsen) was the tactical volume of
  SPI's StarForce trilogy, alongside StarForce and Outreach. Outreach is
  also what inspired Coreward Bound. Its one big idea, and the reason
  this game exists, is that a soldier's actions and its health are the
  same pool of points. Get hit, and you can do less. Hessel's
  developer's notes, as quoted in a 2018 review: "We do not believe
  that combat results have been expressed in movement costs before."
- **What it borrows:**
  - the task-point pool, with each species rated for Efficiency (our
    Aim) and Recovery;
  - the species' numbers. Humans 9 / 2 / 3, L'Chal Dah 12 / 2 / 1,
    Rame 6 / 4 / 2 and Xenophobes 9 / 1 / 1, as given in Steve List's
    "StarSoldier: Doctrine, Tactics, and Capabilities" (*Moves* #32).
    As List put it, each species "has some weakness, but most have a
    particular strength to make up for it";
  - List's "Specific Tactical Value" (pool + Efficiency + Recovery) as
    the measure of a force, and his 120-to-100 split between the two
    sides of a first-contact scenario as the starting attacker surplus;
  - attack as points spent times Efficiency, against a defence built
    from terrain, range, movement and countermeasures;
  - pre-plotted, simultaneous orders, with opportunity fire;
  - the four-species lineup, under our own names, with the Rame's
    Killer Swarm and the Xenophobes' neutron bombs planned for later.
- **What changed from the 1977 game:**
  - The computer does the bookkeeping. Tracking points and writing
    orders was what reviewers complained about most.
  - Five tasks instead of the original's longer list (grounding,
    altitude, free-flight missiles, homing missiles, search and so on).
    The one launched weapon is the guided bomb. Its scatter always uses
    the original's table; its damage uses the original's table in the
    browser game and a gentler formula in the tuning tools by default.
  - The terrain is our own, built on the original's terrain values
    (rule 12.6: clear 1, broken 2, forest 3, mountain and urban 6, lake
    and crater 2). Brush, ruins and buildings take the values of forest,
    broken ground and urban, but not all their other rules:
    - In the original a soldier on the ground pays the terrain value to
      enter a hex (rule 8.11), so forest costs 3 and a city 6. Here
      everything but open ground costs 2. Blasts still spread by the
      original's costs.
    - In the original, forest blocks the line of fire at ground level
      and broken ground blocks nothing (12.6). Here it's the other way
      round: ruins block and brush doesn't.
    - High ground (cover 1, terrain value 3, sees over ruins) is ours.
      The original's mountains are terrain value 6 and block the line of
      fire; nothing on its map gives a better view. Height there belongs
      to the soldier (next point). Rock, which can't be entered, is ours
      too: nothing on the original's map is impassable.
    - No lakes, and bombs don't leave craters (rule 10.36).
  - No flight. In the original a soldier is on the ground, at Nap of
    Earth (tree-top height) or at High Altitude, and pays task points to
    change (rule 8.0). In the air it moves at ½ point a hex whatever the
    terrain, but its countermeasures are halved (the Rame's are the
    reverse: halved on the ground), and at High Altitude it sees and is
    seen everywhere and its terrain value is always 1. Ground-level
    blasts reach only the ground and Nap of Earth.
  - By default, damage is a third of the margin by which attack beats
    defence, with optional ±1 noise, instead of dice and a results
    table. The browser game uses the original's tables.
  - Two stages per game-turn with 6 points per stage, as in the
    original's Standard Game. Command Communication (troopers in contact
    with a leader fire first in each stage) is off by default, and on in
    the browser game.
  - Shots happen before anyone moves, from where everyone starts.
    Overwatch is the only fire during movement, and a hit pins.
  - No heavy-weapons troopers, androids or support platforms.
  - Victory hexes held at a deadline, instead of the original's
    victory points for casualties inflicted.
  - Orbital support, when it arrives, belongs to the attacker's role
    and only works when the ship is overhead.
