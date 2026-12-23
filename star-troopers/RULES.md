# Star Troopers — Rules (draft)

Two small squads fight over a patch of a colony world, one soldier at a
time. Every trooper has a pool of task points per turn to spend on
moving, shooting, jamming and keeping watch, and every hit it takes comes
out of that same pool. Both sides plan their orders in secret, then the
whole turn plays out at once.

The original's Counter-Measures task is called Jam here. The code still
calls it `dodge` (`sim.js`, `plot.js`, `ai.js`, and the packed order
format in `net.js`), so the online protocol didn't change.

Turn-based. You pick a faction and command its squad, against the CPU
or another person online (see Playing online). Each player is on their
own device: Fidget Toys games never put two players on one screen.

An homage to Tom Walczyk's *StarSoldier* (SPI, 1977). The factions'
numbers are the original species' numbers. See the notes at the end for
what it borrows and what it changes.

> **Draft.** *Star Troopers* is a working title. Apart from the faction
> numbers, every number here is a starting guess, to be tuned with
> headless CPU-vs-CPU games. Questions still open are marked **(open)**.

## The field

- A hex map, 17 cells across and 25 tall in portrait, generated from the
  game's seed.
- Every cell is one of the original's terrain types (rule 12.6):

  | Terrain | Terrain value | Walking cost | Line of sight |
  |---|---|---|---|
  | **Clear** | 1 | 1 | clear |
  | **Broken** | 2 | 2 | clear |
  | **Forest** | 3 | 3 | blocks, unless both ends are flying |
  | **Mountain** | 6 | 6 | blocks |
  | **Urban** | 6 | 6 | blocks |
  | **Lake** | 2 on the ground, 1 flying | 2 | clear |

  The terrain value is a trooper's cover in that cell (its defence, see
  Shooting), what walking into the cell costs (rule 8.11), and what a
  blast's strength is divided by. Nothing is impassable: a soldier on foot
  pays dearly for a mountain or a building, and a flyer pays the same half
  point for any cell (see Flight).

- Terrain is laid out as on the original map, in about its mix
  (measured from the map by the terrain chart's colours: 76% clear, 11%
  forest, 9% broken, 4.5% mountain, 2% lake, and buildings on about 1.5%):
  - two or three large **forests**;
  - three or four medium patches of **broken ground**, with **mountains**
    in them or against them;
  - zero to two **lakes**, in open ground;
  - **buildings** (urban) standing alone, one hex each, never next to
    another;
  - the three rows along each edge are left clear for deploying.

  The Terrain setting scales the mix: Open has about half as much of
  everything, Dense about half as much again.
- Some cells are **victory hexes** (see Scenarios). Every victory hex is
  a base, a building standing alone (urban), wherever it falls: a depot, a
  relay station, something worth holding. Holding one means holding the
  best cover around, and walking into one costs 6, so flying in and
  landing is often cheaper.
- A game deals one of 66 curated maps: unmirrored terrain, each kept
  because side 0 won 40–60% of CPU-against-CPU games in every pairing at
  both levels. On fresh games the pool is fairer than random maps, not
  fair (DESIGN.md, Measurements 24). The pool is the same for every setting. A
  feature flag in the URL, `?mirrored=1`, deals mirror-image maps instead
  (random each game), for measuring and debugging; online, the host's
  flag applies to both devices. Mirror-image maps are reflected top to
  bottom across the center row. (Not rotated 180°: on this grid a rotated
  map has no cell at its center.) Assault maps use the same mirrored
  terrain, but have a defender's half and an attacker's half.
- Each squad starts one row in from its own edge, inside a deployment
  zone of the three rows nearest that edge. Troopers are placed
  automatically. **(open: let the player place them)**

## Troopers

- Each side fields a squad of troopers from one faction.
- A trooper has:
  - a **pool** of task points, set by its faction;
  - **shock**, starting at 0. Hits add shock. A trooper's usable points
    each turn are `pool − shock`. A trooper whose shock reaches its
    pool is **down** and out of the game;
  - its faction's **Aim** and **Recovery**;
  - a **height**: on the ground, or flying at Nap of Earth (tree-top
    height). The Vell start the game flying; everyone else starts on
    the ground (Assault defenders always start on the ground).
- Each cell holds at most one trooper, at either height, and a flyer
  can't pass over someone.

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
  makes both their shots and their jamming count double. A Vell that's
  seen and isn't jamming is in trouble. Their jam is full only in the
  air, so they start the game flying: on the ground, the 3 points to take
  off are half a Vell's turn, and they lost the race to the victory
  hexes.

**Value** is pool + Aim + Recovery, and it's how forces are measured
against each other. The tuning tools' default squad is **4 troopers**; the
browser game's forces are under Settings.

## Orders

Each game-turn has two **stages** (see A turn). At the start of each
stage both sides plot orders for every trooper, in secret. The CPU plots
without seeing yours. A trooper's points for the stage are split between
five tasks:

- **Move:** plot a path and the height to end the stage at. On foot it
  pays each cell's walking cost; flying, half a point a cell (see Flight).
- **Fire:** pick one enemy in line of sight and put any number of points
  into a shot at it.
- **Jam:** points put into staying low and moving unpredictably. They
  make every shot at this trooper harder this turn.
- **Overwatch:** points held back to shoot the first enemy that shows
  itself during movement (see A turn).
- **Launch:** at least 3 points to fire a guided bomb at a cell (see
  Launched weapons).

A trooper can do all five in one stage, as long as the points add up.

- In the first stage a trooper can spend up to **6 points**.
- In the second it can spend whatever it didn't spend in the first,
  again up to 6.
- Points left unspent in the second stage go into jam automatically (#73),
  so a trooper that forgets them is no worse off than the CPU, which plots
  them there already. They count against every shot of that stage, like
  jam plotted by hand. A trooper in a swarm shot can't jam (see Swarms),
  so its leftovers are still wasted. The first stage is unchanged: what
  isn't spent carries over.

So a Vell (pool 6) that goes all-out in the first stage has nothing left
to jam or move with in the second, while an Orrin (pool 12) can spend 6
in each. This is the original's rule, and its designers' notes say it's
there for exactly this reason: the Rame "have the advantage of being able
to concentrate on attacking with a maximum strength of twenty-four in a
given Stage, and the disadvantage of having to stretch six Task Points
to last an entire Game-turn."

## Flight

Two heights: on the ground, and **Nap of Earth** (tree-top). The
original's High Altitude isn't in yet.

- **A move is airborne if the trooper starts or ends the stage in the
  air.** So there are four kinds of move: walk (ground to ground); take
  off and fly; fly; fly and land. A flyer that wants to walk lands first,
  and walks the stage after.
- **Taking off costs 3 points; landing is free** (rules 8.13 and 8.25).
  Take-off and landing can be done in place, with no path.
- **Flying costs half a point a cell, rounded up,** whatever the terrain
  (rule 8.21). A stage's 6 points carry a flyer 12 cells, or a trooper on
  the ground 6 cells including the take-off.
- **In the air its cover is the cell's terrain value** (rule 8.22),
  except over a lake, where it's 1.
- **Take-off points count as movement** for the movement part of its
  defence (rule 8.0 counts changing height as moving).
- **Jam counts half** for Terrans and Orrin in any stage they spend
  some of in the air (rule 8.23): taking off, flying or landing. **The
  Vell are the reverse:** their jam counts half in any stage they spend
  some of on the ground (rule 23.2), and in full only for a stage spent
  wholly in the air. Halved is rounded down; at Aim 2 or 4 it's always
  exact. It counts for bomb scatter too.
- **Bombs:** a ground-level blast reaches both heights (rule 10.34).
- **Victory hexes:** only a trooper on the ground takes or holds one. An
  enemy next to it, at either height, contests it.
- Overwatch, pinning, command and recovery work as on the ground. A
  pinned flyer stays in the air, even if it plotted a landing.

## Shooting

The original's fire combat (rules 9.6 and 26.1):

```
attack  = fire points × Aim
defence = cover            (the terrain value of the target's cell, at its height, when shot)
        + 1 per 10 cells of range, or part of 10
        + 1 per point the target plotted to spend moving, taking off included
        + jam points × Aim   (halved in the air, or for the Vell on the ground: see Flight)
        + 1 if the target is dug in (see Assault)
```

- The difference, `attack − defence`, picks a column on the fire table,
  from +1 to +9 (anything above +9 counts as +9). Under +1 the shot
  misses.
- Roll two dice and read the shock from that column:

  | Dice | +1 | +2 | +3 | +4 | +5 | +6 | +7 | +8 | +9 |
  |---|---|---|---|---|---|---|---|---|---|
  | 2 | 8 | 10 | 12 | 12 | 12 | 12 | 12 | 12 | 12 |
  | 3 | 6 | 8 | 10 | 12 | 12 | 12 | 12 | 12 | 12 |
  | 4 | 4 | 6 | 8 | 10 | 11 | 12 | 12 | 12 | 12 |
  | 5 | 2 | 4 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
  | 6 | 1 | 3 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
  | 7 | — | 2 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
  | 8 | — | 1 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
  | 9 | — | — | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
  | 10 | — | — | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
  | 11 | — | — | — | 1 | 2 | 2 | 3 | 3 | 3 |
  | 12 | — | — | — | — | — | — | — | — | — |

- There's no combined fire: every shot is worked out on its own, and
  their shock adds up.

For example, a Terran trooper puts 6 points into a shot (attack 12) at
another standing in the open 4 cells away (defence 1 + 1). That's +10,
so the +9 column: about 9 points on average, which is likely to put a
fresh Terran (pool 9) down. If the target had put 2 points into jamming
(+4), it's +6: about 7.

### Line of sight

- Trace a straight line between the centres of the two cells. Mountains
  and buildings block it, unless they're the cell at either end. A line
  running exactly along an edge between two cells is blocked only if both
  cells block.
- Forest blocks it too, unless **both** ends are flying. The original
  traces the line from the firer's height only (rules 9.11–9.13); here a
  cell blocks if it blocks for the lower of the two ends, so sight works
  both ways: if you can see them, they can see you. A flyer can't shoot
  someone standing in the trees, and they can't shoot it.
- Broken ground and lakes never block.
- Troopers never block line of sight or line of fire, friend or foe. The
  original forbids fire through a hex holding a friendly soldier (rule
  9.14), but a swarm is three adjacent Vell, so a friend would often stand
  on a swarm member's line and the rule would break the swarm shot
  (#82, decided).

### Command (parameter, off by default; on in the browser game)

After the original's Command Communication (rule 16.0). With it on:

- About 1 in 5 Terran troopers are leaders, and 3 in 7 Orrin, after the
  original's unit chart. The Vell have no leaders: like the Rame, a
  joint mind, they're always in command.
- A trooper is **in command** if it's a leader, or if the terrain value
  of its cell (at its height) plus the range rating to the nearest friendly leader (1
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

### Swarms

After the Rame's Killer Swarm (rule 23.1), our way (#100). Nobody
stacks: one trooper to a cell, Vell included. Swarms are part of the
game (#151, #232): there's no setting and no switch to turn them off.

- **A swarm is three Vell whose cells all touch each other** (a
  triangle), at any heights. Nobody else swarms. It isn't a unit: it's
  whoever stands that way at that moment (where they started the stage
  for fire, where they are for overwatch, where they ended for bombs). A
  Vell can be in two at once (four in a diamond).
- **Shared jam against fire:** each member defends with the swarm's
  jam: every member's own jam value (halved for one on the ground),
  added up. In two swarms, the better one.
- **Shared jam against bombs:** if any member is in a blast's reach,
  the swarm's jam counts once toward the scatter (rule 10.14), members
  outside the reach included, however many members are in it.
- **Swarm shots:** two or three members of one swarm, each putting the
  same points into a shot at the same target and none of them jamming,
  make one shot of points x Aim x shooters (List: a swarm is "in effect a
  single soldier with a TPA of 18", up to 72 in one stage). Every one of
  them needs a line of sight to the target; range counts from the one
  leading it. If the group doesn't hold together when the stage is
  played, each fires its own shot as plotted.
- The Vell deploy one to a cell, like everyone else.
- Shared jam needs nothing from the player. A swarm shot is plotted
  from the fire popover (Controls). The CPU plans swarms at both levels
  (`swarmPlan`): it tries formations and swarm shots as whole-side plans
  against its plain plan, and in the first stage a formation keeps one
  member's points back to jam for the others in the second.

Measured with the CPU's swarm planner (DESIGN.md, Measurements 23):
swarms help the Vell against the Orrin by about 4 points (0 to 8), and
make no measurable difference against the Terrans.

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
  jam (points × Aim) of everyone, friend or enemy, within the blast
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
  walking (rule 10.3), so it reaches into clear ground, broken ground and
  lakes next door but not into forest, mountains or buildings, and only clear
  ground two cells away. It reaches flyers as well as troopers on the
  ground (rule 10.34).
- **Damage:** divide the strength by the terrain value of the trooper's
  cell at its height (clear 1, broken 2, lake 2 or 1 flying, forest 3,
  mountain and urban 6) to get odds.
  - Roll two dice on the original's launched weapons table (26.2),
    whose columns are 1–5, 6–10, 11–15, 16–20, 21–25 and 26 or more to
    1. Odds under 1 to 1 do nothing. The result is points lost or a
    **stun**: no shock, but no recovery that stage (rule 10.37). Each
    trooper in the blast rolls separately (rule 10.32).
  - A direct hit in the open (30 to 1) loses about 8 points on average,
    and 9 or more on a roll of 7 or less. In a building it's 5 to 1,
    the weakest column: under 1 point on average.
- Blasts hit everyone, friends included, and count as being hit, so no
  recovery that stage.

### Heavy weapons (parameter, off by default)

After the original's Heavy Weapon Soldiers (rule 9.5), with our own
drawback. Not in the browser game yet: `heavy0` and `heavy1` put that
many in side 0's and side 1's squads, for measuring (`tools/heavy.js`).

- Only the Terrans and the Orrin have them; the Vell don't, as the Rame
  had none. A heavy trooper is never a leader.
- It shoots, and fires on overwatch, at **double Aim**. Its jam is at its
  faction's usual Aim, as in the original.
- It **never launches bombs**. The original's only drawback was no
  Restricted Fire (picking one soldier out of a hex, and firing past
  friends), which means nothing here: nobody stacks, and troopers never
  block fire. So it gives up bombs instead, and has to find a line of
  sight to be any use: the role the original's tactics articles gave it
  anyway.
- Otherwise it's a trooper of its faction: same pool and Recovery.

### Androids (parameter, off by default)

After the original's rule 22. Not in the browser game: `android0` and
`android1` put that many in side 0's and side 1's squads, for measuring
(`tools/heavy.js role=android`).

- An android has its faction's pool and Aim, and **Recovery 0**
  (`androidRecovery`): every hit sticks. Otherwise it plays as a regular
  trooper.
- It is never a leader (rule 22.13) and never a heavy-weapons trooper, and
  a Vell android never swarms (rule 22.14). A Vell android is still always
  in command, like the rest of its faction **(open)**.
- Each faction gives up a different amount: the Terrans lose their
  Recovery 3, the Orrin one point, the Vell two and the swarm. What an
  android is worth, in regular troopers, is measured per faction in
  DESIGN.md **(open)**.

### Preview

When you plot a shot, the game shows the damage it would deal on average
over the two dice ("~2.4 damage") if the target neither jams nor moves.
You know the arithmetic; what you don't know is their orders.

## A turn

A game-turn is two stages, and each stage runs the whole sequence below.

1. **Plot:** both sides plot orders for this stage, then commit.
2. **Fire:** every shot is resolved from where everyone starts the turn,
   all at the same time. Shock is applied together afterwards, so a
   trooper that goes down this phase still fires. Defence uses the
   target's plotted movement and jam, because they're already on the
   move.
3. **Move:** troopers move along their paths one cell per step, all at
   once.
   - Troopers taking off to fly a path leave the ground as movement
     begins; anyone with an airborne move is in the air for all of it.
     As movement ends, troopers settle at the height they plotted:
     landing, or taking off in place. One that was stopped short
     (blocked or pinned) stays in the air.
   - A move that would put two troopers in one cell, or swap two
     troopers, is blocked, and that trooper stops for the rest of the
     turn. Following right behind a moving friend is fine.
   - **Overwatch:** after each step, every trooper with overwatch
     points that hasn't fired yet shoots the nearest enemy that moved
     that step and ended it in its line of sight, within 6 cells.
     Enemies standing still don't set it off. All overwatch in a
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
  troopers is on it, on the ground, and no enemy trooper is next to it
  at either height.
- It stays yours after you leave, until the enemy takes it the same way.
  Holding a hex means taking it and keeping it, not standing on it at
  the right moment.

### Meeting

Equal squads. Three victory hexes, starting neutral, placed at random as
a mirror image, so neither side is favored by where they are. They come
from the map's seed: fixed for each pool map, new every game with
`?mirrored=1`.

- Usually (three maps in four) one on the center row and a mirror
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
  wheel) to zoom. Zoomed all the way out, the whole map fits. A game opens
  at a fixed, comfortable zoom (hexes about 42 px across, near Apple's
  44 pt tap target), at the bottom of the map and centred on your squad,
  rather than fitted to the map's width: on an iPhone SE that would make
  hexes 18–21 pt across. Tapping a trooper's chip scrolls to it.
- **Selecting:** tap one of your troopers, or its chip in the bar at the
  bottom. A line goes round the cells it can reach ending at the height
  it's plotted to end at; a dashed line goes round what it could reach at
  the other height (for a trooper on the ground, by taking off). Cells it
  can't see are darkened, and enemies it can't shoot from where it stands
  are dimmed. Flyers are drawn raised, with a shadow under them.
- **Moving:** with the trooper selected, tap a shaded cell. A label over
  the destination says what the move costs and how many enemies could see
  the trooper there. The route is the cheapest one, and among the
  cheapest, the one that spends the least time in enemy view. Sending a
  trooper on the ground somewhere only flying reaches makes it take off.
  Tap the destination again to cancel the move (the height it ends at
  stays as it was), or Cancel orders in the trooper's popover to cancel
  the move and the shot together. Troopers aren't
  dragged: a press that moves scrolls the map wherever it starts. A finger
  can wander about 14 px before a press becomes a scroll (8 px for a
  mouse). If the move needs points
  you've put into jam or overwatch, it takes them, jam first. It never
  takes points from a shot or a bomb.
- **Popovers** are icons and numbers, no sentences: each button's name
  is its tooltip and its accessible name. The icons are pixel art in
  `src/icons.js`.
- **Shooting:** tap an enemy the trooper can see. A new shot starts
  all-in: every point not in the move or a bomb, taking any in jam or
  overwatch. The fire popover has a slider with a tick at every point,
  then the expected loss to the target (see Preview) and the jam that
  would make it miss, and Cancel shot and Done. A shot that needs more
  points than are free takes them from jam, then overwatch.
- **Everything else:** tap the selected trooper again for its popover:
  - Its one change of height: Take off on the ground, Land in the air,
    lit up once chosen (tap it again to undo). Changing height keeps the
    destination if it can be reached the new way, and takes any points
    it needs from jam, then overwatch.
  - **Jam** and **Overwatch** put every point the move, shot, bomb and
    the other one leave over into that task; the button shows how many.
    Each tap after that takes one point back out, down to none, and the
    next tap fills it again. The other task keeps its points, so the two
    can split what's left.
  - **Bomb…**: tap the cell to aim at (or tap one of your troopers to
    change your mind). It puts in the fewest points that land the bomb if
    nobody jams near it, and the rest into jam. The bomb popover
    then has a slider (the minimum launch up to everything the trooper
    has; more points beat range and jam), the chance it lands, Re-aim,
    Cancel bomb and Done, and the blast is shaded on the board. With a
    bomb plotted, the trooper's Bomb button opens the bomb popover.
  - **Hold**: orders to do nothing this stage, clearing any others (out
    of a swarm shot as Cancel shot does). It counts as orders for Next,
    and its points carry over to the second stage; tap it again to have
    no orders.
  - Cancel orders: takes out the move and the shot (out of a swarm shot
    as Cancel shot does), leaving the height, jam, overwatch and bomb.
- **Swarm shots:** each Vell is its own counter, and shares its jam
  with any swarm it's in without being told. To pool a shot, aim a Vell
  in a swarm at an enemy, choose **Swarm shot…** in the fire popover
  (offered when a swarm mate can see the target too), then tap its
  swarm mates to add them, and again to take one out. The Vell you
  started with leads: range counts from it. The shot's points are split
  evenly between the shooters, rounding up (6 points between two is 3
  each, 5 is also 3 each), and the slider then sets each one's share,
  as far as the poorest can go. Nobody in a swarm shot jams, so their
  Jam buttons are off. A mate that can't see the target, or has no
  points to spare, can't join. Aiming a shooter at another enemy takes
  it out of the shot; Cancel shot takes a mate out, or, on the lead,
  cancels everyone's. The shooters are highlighted with the selection.
- **Committing:** the bar shows the selected trooper's points for this
  stage as pips, coloured by task, and in the first stage how many it will
  have in the second if it isn't hit. **Repeat all** gives every trooper
  with no orders its ⟳ Last orders. While any trooper with points to
  spend has no orders, the button reads **Next** and selects the next
  one (wrapping round); once all have orders it reads **Commit**. A
  trooper with no points to spend stands idle without being asked.
- **Watching:** the stage plays back in order: fire (troopers in command
  first, as their own wave), bombs launching, take-offs, movement step by
  step with overwatch shots as they happen, landings, then bombs going
  off, recovery and captures. Tap to skip. **Log** lists every shot with its attack,
  defence and dice roll, where each bomb landed, and the CPU's orders;
  from there, **Replay stage** plays it again.
- **Watching the whole game:** once it's over, **Watch replay** on the end
  screen plays every stage again at twice the speed, on the whole board,
  with both sides' orders showing for a second before each. The strip along
  the bottom is each side's share of the bases; tap or drag it to go to a
  stage. Tap the board to pause. Replays aren't saved: the next game
  replaces the last.
- Victory hexes are the landing pads with beacons; an owned one is
  outlined in its owner's colour, and the top bar shows the turn and who
  holds what. Everything on the field is visible, including enemy shock:
  a hurt trooper has a bar under its feet showing the pool it has left
  (no bar means unhurt). Leaders wear gold shoulder pads. Only orders are
  secret. **(open: fog of war)**
- The end screen shows how long you spent plotting and how many taps it
  took, per plot. Whether plotting 4–8 troopers twice a turn is bearable
  on a phone is the main thing the first playtests are for.

## Settings

The browser game has six, remembered between visits. The dialog shows
only the ones that matter for the game it starts: CPU for a game against
the CPU, Turn clock for one online (Play online opens it first, and its
button makes the room).

| Setting | Choices |
|---|---|
| You | Terrans, Orrin, Vell |
| Enemy | Terrans, Orrin, Vell |
| CPU | Easy, Hard |
| Forces | Lighter (4 Orrin, 6 Terrans or 5 Vell a side), Standard (7, 10 or 8) |
| Terrain | Open, Some, Dense |
| Turn clock | 30 s, 60 s, 2 min, Off (online only) |

For playtesting, it plays Meeting with Command on (`command=1`). The forces are the best measured
with the CPU under those rules (see Notes) and live in one table in
`src/settings.js`. Standard's 7 Orrin to 10 Terrans is the original's
equal-cost ratio. Assault and map size aren't offered yet.

## Squad points (proposal)

A way to build a squad from a budget, instead of picking Lighter or Standard.
Nothing in the game reads it yet: the prices are `UNIT_COST` in
`src/costs.js`, and `tools/roster.js` tests them. The idea is a handicap
for online games (the weaker player gets a bigger budget) and a choice
before deploying: regulars, heavies, androids.

One faction per squad, and you buy roles within it. The scale is the Terran
regular = 10.

| | Regular | Android | Heavy |
|---|---|---|---|
| **Terrans** | 10 | 9 | 21 |
| **Orrin** | 14 | not offered | not offered |
| **Vell** | 12 | 10 | none |

- **Budgets.** 60 buys what Lighter fields for the Terrans (6), and 100 what
  Standard does: 10 Terrans, 7 Orrin (98) or 8 Vell (96).
- **Leaders** are regulars, and their command isn't priced.
- **The Orrin** field regulars only, by design. They already carry both
  trades: a deep pool, and so little Recovery that an android loses next to
  nothing (measured at 0.91 of a regular). Their android and heavy prices
  are in `costs.js` for measuring, from the ruler only.
- **The Vell have no heavy** (Rule 9.5). Their android can't swarm, so it
  has to be cheaper than a regular to be worth buying: at 12 the regular
  wins by a lot, at 11 it still wins, at 10 they break even.
- **Handicaps.** In mirror matches one extra trooper is worth 18–40 points
  of win rate, in every faction, and about 1.5 points for each 1% of a
  squad's strength. So a budget gap of 5% is about 8 points, 10% about 15,
  and past about 20% the game is lopsided. A gap is a difference of whole
  budgets, so 1 point of 60 is about 2 or 3 points of win rate.

### How the prices were found

Pricing a role against a ladder of regular squads (`tools/heavy.js`) gave
a Terran heavy 2.6 regulars and a Terran android 0.87, and those prices
were wrong: at equal cost an all-regular Terran squad beat everything, and
squads with three heavies won about 20%. A trooper's worth isn't a number;
it depends on the squad around it. The prices here came from playing every
roster a budget buys against every other (`tools/roster.js`) and moving
the prices until no roster was dominant or hopeless. The search and the
numbers are in DESIGN.md, Measurements 22.

### Rough edges

- **Heavies need a cap.** The last full check was at 20: squads with one
  or two heavies ran a little strong (55–56%) and squads with four of six
  were weak (35–36%), so the table says 21. Past about three in a squad
  they fall off, and the ruler can't say how far.
- **Bodies matter a lot.** At an android price of 7, squads grew to 11–13
  troopers, and a body is worth about 1.5 points of win rate per 1% of the squad, so
  a cap on squad size is needed whatever the prices. Plotting 12 troopers
  twice a turn on a phone is the other reason for one.
- **A remainder is a handicap.** Rosters here leave at most 5 points
  unspent (2 for the Terrans at 100), and 7 Orrin leave 2 of 100.
- **The roles favor the Terrans against the Orrin.** The prices make the
  Terran rosters even with each other, but against 7 Orrin the best
  Terran roster (with heavies and androids) won 57–65% and ten regulars
  45%. A Terran who picks after seeing the Orrin squad has an edge the
  Orrin don't.
- **The CPU plays an android as a regular.** It doesn't value a hit that
  never heals, so the prices are partly a measure of that.
- **Mixed Vell squads** (a few regulars with androids) played worse than
  all regulars or all androids at price 10. Part of it is headcount (all
  androids is 10 bodies against 8), and the rest is open.
- **Hard CPU, swarms on, Lighter and Standard sizes, "some" terrain.**
  Human play may be different.

### Open

- Heavy price (21) and how many a squad may hold.
- Whether the Vell offer androids at all, at a 17% discount.
- Whether leaders should cost something.
- Squad-size cap.

## Playing online

**Play online** shows the settings that apply online, then makes a room
and shows its code and a link; the other
player opens the link or types the code under **Join with code**. Games
go through the relay in [`multiplayer/`](../multiplayer/README.md).

- The host plays side 0 (blue) and their settings apply: both factions,
  forces, terrain and the turn clock, and the mirrored-maps flag
  (`?mirrored=1`) if they used it. The guest plays the
  Enemy faction as side 1 (red), with the board turned round so their
  own edge is at the bottom too.
- Each stage, your orders travel the moment you commit them, and the
  stage plays out on both devices once both sides' orders are in. Both
  devices run the same game from the host's seeds and check they still
  agree after every stage.
- **Turn clock.** Once the other side has committed, and you've finished
  watching the last stage play out, you have the clock's time to commit
  yours. When it runs out, your orders are committed as they stand, and
  troopers without orders stand idle. The side with fewer troopers to
  plot tends to commit first, so the clock gives a side that's behind a
  little leverage.
- If the other side goes quiet for their clock plus 30 seconds (a phone
  asleep in a pocket stops sending), you're offered **Leave**.
- Either player can ask for a rematch; the other accepts or declines. The host's settings rule and the host deals it.
- **Honor system.** Their committed orders sit on your device until the
  stage plays, and the dice come from the host's dice seed, so anyone who
  opens the browser's developer tools could peek at both. Fine among
  friends. The design for closing that (hashed orders and shared dice)
  is under "Simultaneous orders" in
  [multiplayer/README.md](../multiplayer/README.md).

## Parameters

| Name | Default | Meaning |
|---|---|---|
| `squad` | 4 | Troopers in a squad (tuning default) |
| `stages` | 2 | Stages per game-turn (1 for a simpler, one-plot turn) |
| `stageCap` | 6 | Most points a trooper spends in one stage |
| `maxShot` | 0 | Tuning: most points in one shot (0 = no cap) |
| `overwatchRange` | 6 | How far overwatch reaches |
| `launched` | 1 | Launched weapons on (1) or off (0) |
| `craters` | 0 | Prototype: 1 = a bomb leaves a crater where it explodes (rule 10.36), except on mountain, urban, lake or crater. A crater has a lake's terrain values, 2 on the ground and 1 flying, and doesn't block sight; the terrain it replaced no longer counts. Not in the browser game yet |
| `minLaunch` | 3 | Fewest points a launch takes |
| `takeoff` | 3 | Points to take off |
| `surplusPct` | 120 | Attacker's value as a percentage of the defender's |
| `holdToWin` | 2 | Victory hexes the attacker needs in Assault |
| `turnLimit` | 12 | Turns before a scenario is decided |
| `swarm` | 1 | Vell swarms on (1) or off (0); the browser game always plays 1. Tuning only: `p=swarm:0` in the tools built on the browser settings, `swarm=0` in `headless.js`, `forces.js` and `balance.js` |
| `swarmPool` | 1 | Tuning: with swarms on, 1 = swarm shots allowed; 0 = shared jam only |
| `command` | 0 | Command Communication on (1) or off (0) |
| `combat` | dice | Damage on the 1977 tables: `dice`, or `mean` (each column's average, rounded, with no stuns; for tests) |
| `coverScale` | 1 | Tuning: multiplies every cover value |
| `recoverWhenHit` | 0 | Tuning: 1 = troopers recover even when hit |
| `leftoverDodge` | 1 | Two-stage games: 1 = points left unspent in the second stage go into jam; 0 = they are wasted |
| `hexTerrain` | urban | Tuning: what victory hexes stand on (`urban`, `broken`, `forest`, `clear`) |
| `width`, `height` | 17, 25 | Map size (the height is made odd) |
| `terrain` | some | How much terrain: `open`, `some`, `dense` |
| `dodgeAimCap` | 0 | Tuning: jam counts at most this much per point (0 = full Aim) |
| `mirror` | 1 | Tuning: 1 = terrain is a mirror image; 0 = grown over the whole field (not fair unless the map is curated: DESIGN.md, Measurements 8 and 24). The browser game plays 0 unless the URL says `mirrored=1` |
| `mirrorHexes` | 1 | Tuning: 1 = Meeting victory hexes are a mirror image; 0 = three anywhere in the centre band |
| `startAir` | 1 | The Vell deploy flying (1), or everyone on the ground (0); Assault defenders always start on the ground (DESIGN.md, Measurements 12) |
| `airHold` | 0 | Tuning: who takes and holds a victory hex flying over it: 0 nobody, 1 any flyer, 2 the Vell only (no help to the Vell: DESIGN.md, Measurements 9) |
| `airHalfTurn` | 0 | Tuning: 1 = a Terran or Orrin that spent any of a game-turn's first stage in the air jams at half strength in the second too (rule 8.23 read per game-turn; the Vell keep the per-stage rule, 23.2). No effect on balance with the current CPU (DESIGN.md, Measurements 13) |
| `heavy0`, `heavy1` | 0, 0 | Heavy-weapons troopers in side 0's and side 1's squads (Terrans and Orrin only; see Heavy weapons) |
| `android0`, `android1` | 0, 0 | Androids in side 0's and side 1's squads, any faction: the faction's pool and Aim, no Recovery, never leaders or heavy weapons, never in a swarm (see Androids) |
| `androidRecovery` | 0 | Tuning: an android's Recovery (the original's self-repairing androids: 1) |
| `seed` | random | The map: terrain, victory hexes and where the squads deploy |
| `dice` | random in the browser, -1 in the tools | The dice seed, rolled from once the map is built; in the browser it also seeds the CPU. -1 = the dice go on from the map seed. Same `seed`, same `dice` and same orders = same game |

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

## Notes

- **Deterministic core.** As in Dot Swarm and Outleap, the game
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
  - Measured again on the original's terrain with flight
    (`tools/fairness.js`; DESIGN.md, Measurements 8): unmirrored terrain
    leans about 17 points (3.4), and flying doesn't change that.
    Measured again after the faction and CPU work (Measurements 19): 19
    points (4.0), and terrain that's mirrored except for clumps moved a
    cell or two leans 13–16. Unmirrored maps picked by playing them
    many times lean about 6 on fresh games, in mirror matches.
    Measured again with the Easy CPU and across factions
    (Measurements 20): Easy leans less than Hard, a map's lean depends
    on the factions playing it, and that led to the curated pool
    (Measurements 24).
  - So the hexes' fairness comes from symmetry. The terrain's comes from
    curation: each pool map's hexes are fixed by its seed. With
    `?mirrored=1` the terrain is mirrored too, and new every game.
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
- **Tune the rules around the factions, not the factions.** The faction
  numbers are the original's and stay put.
- **The draft formula (retired).** Before the original's charts turned
  up, damage was worked out with a formula of our own: cover 0–3 (open
  0, brush and high ground 1, ruins 2, buildings 3), +1 defence per 2
  cells of range and per 2 cells moved, and a third of the margin by
  which attack beat defence, rounded down, with no dice (an optional
  ±1 of noise). Bombs did their odds, capped at 10 to 1, divided by
  2.5. The first version made everything kill everything: a Vell's 6
  points at Aim 4 took down a fresh Terran in one shot, and games were
  over by turn 5, so the divisor went from 2 to 3 and the range step
  from 3 to 2. The browser game always played the 1977 tables once
  they were found; the formula stayed on as the tuning tools' default
  until it was retired. Measurements below that don't say "1977
  tables" were made with it. The CPU kept ranking cover and judging
  danger with the draft's numbers for a while after; it now uses the
  rules' own functions (see below).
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
  - **With the 1977 tables** (the charts turned up after the
    measurements above, which used the draft formula): troopers spend about
    two-thirds of their time in cover, and bombs and direct fire share
    the damage, much as the original describes. Force matching changes:
    - One Orrin is worth about 1.4 Terrans, which is the original's own
      ratio: its unit chart prices a ten-soldier Human squad the same as
      a seven-soldier L'Chal Dah squad. 7 Orrin against 10 Terrans
      comes out 39–61.
    - Vell and Terrans are roughly one for one, the Vell slightly
      ahead. In the original, six Rame cost the same as ten Humans; the
      difference is everything the Rame had that the Vell didn't yet
      (Killer Swarm, always in command so firing first, and
      countermeasures that work fully in the air). All three are in
      now.
    - The three don't sit on one scale: the Orrin beat the Vell by more
      than the other two ratios predict, so no whole-number table is
      even all round. The best found are 6 Orrin / 8 Terrans / 8 Vell
      (53, 70 and 55: Orrin over Terrans, Vell over Terrans, Orrin over
      Vell) and 4 / 6 / 6 (38, 68, 54), over 300 games a pairing, swarms
      off, under earlier rules and CPU (DESIGN.md, Measurements 23).
    - The 1977 tables are now the only rules.
  - **The forces, with the Vell starting in the air** (DESIGN.md,
    Measurements 12). After CPU work and a review of the opening race,
    the Vell start flying, and the forces are 4 Orrin / 6 Terrans /
    5 Vell (Lighter) and 7 / 10 / 9 (Standard). Over 400 games a
    pairing on fresh seeds, Hard / Easy:
    - Lighter: Orrin over Terrans 48 / 45%, Vell over Terrans 38 /
      47%, Vell over Orrin 31 / 36%.
    - Standard: Orrin over Terrans 54 / 50%, Vell over Terrans 46 /
      58%, Vell over Orrin 39 / 51%.
    - Mirrors are fair (46–52%). The Vell do better on Easy than on
      Hard in 219 of the 224 Vell pairings measured (median 12 points),
      and the Orrin beat them on Hard whatever the sizes: what's left is
      how the CPU plays the Vell, not squad sizes.
    - **What it was** (DESIGN.md, Measurements 13 and 14): both CPU
      levels spent a Vell's whole turn in stage 1 and left it standing
      with nothing in stage 2, where Hard opponents bombed it. The CPU now
      values points kept back by the bombs they'd make scatter, not only
      the fire they'd jam. Hard and Easy are within 2–5 points of each
      other in every Vell pairing, but the Vell over Terrans on Standard
      is 68 / 72% and the Vell over Orrin on Lighter 36 / 40%.
    - **Standard with 8 Vell** (DESIGN.md, Measurements 15 and 16). With
      the CPU's styles per matchup (#100), and Easy keeping to hexes, 9
      Vell were 8–13 points too strong. With 8, every pairing on
      Standard is 44–55% at both levels, swarms on or off. Lighter
      stays 4 / 6 / 5.
    - **Lighter's Vell and Terrans** (DESIGN.md, Measurements 18). With
      swarms, the Vell beat Lighter's six Terrans 62–64% at both levels.
      The CPU's Terrans were too wary of the Vell's next shots, and kept
      off the hexes; with six or fewer they now mind them less (beating
      the CPU before by 235–165 on Hard). Vell over Terrans on Lighter
      is 44–46% on Hard and 50–52% on Easy, and every faction pairing on
      both forces is inside 50 ± 7 at both levels, except Easy Lighter
      Orrin over Terrans on one seed block (40%; 46% on the other),
      which no Vell change touches.
    - The original's unit chart (STARSOLDIER-CHARTS.md) prices squads of
      10 Humans, 7 L'Chal Dah and 6 Rame the same. Lighter's 6 Terrans
      to 5 Vell is more Vell than that; Standard's 7 Orrin to 10
      Terrans is exactly it.
  - **The CPU is now a big factor.** Teaching it that jamming and leaving
    the blast radius protect against bombs made it clearly better as the
    Terrans and the Orrin (beating the old CPU 148–52 and 133–65 in
    mirror matches) but no better as the Vell (94–100). Vell against
    Terrans at 6 a side dropped from 67% to 34% as a result. Every
    balance figure here is partly a measure of how well the CPU plays
    each faction, so CPU changes need checking against the old CPU
    before their balance effects are trusted.
  - **The CPU judges by the rules.** It used to rank cover, estimate
    danger and value held-back jam and overwatch with the draft
    formula's numbers (cover 0–3, +1 defence per 2 cells of range, a
    third of the margin as shock), even in the browser game. It now
    calls the same functions the turn is resolved with (`coverValue`,
    `defenceOf`, `meanFireShock`), so later rule changes reach it too.
    Two details needed measuring rather than copying:
    - Held-back jam is valued against a likely shot (half the
      biggest), not the biggest: on the 1977 table a big Vell shot is
      off the top column whatever the defence, and jam looked
      worthless. Valued against the biggest shot, the new CPU lost the
      Vell mirror to the old one 112–176.
    - Points kept back for the second stage are also valued by the bombs
      they'd make scatter there, against the bomb a foe could launch with
      what it has left after a full first stage. Against the CPU before
      it: ahead by 346 of 9,568 decisive games over the four browser
      settings, all of it in how it plays the Vell (Measurements 14).
    - Overwatch is valued at the chance it fires (about a quarter of
      the times it's plotted, in CPU games) times its table damage
      against a mover's typical defence (about 8, measured 7.6–10.7).
      Valuing it as if it always fired at defence 5 made the CPU play
      the Vell worse.
    - Against the previous CPU, on fresh seeds, browser settings,
      Lighter forces, 200 games a pairing (half each side, half each
      faction): Hard 633–553 (Orrin mirror 130–68, Vell mirror 113–81),
      Easy 618–568, Hard with swarms 149–136. The one pairing where it
      may be worse is the Vell mirror on Easy (88–110, inside about two
      standard errors). It stands in buildings more (35% of the time on
      Hard, was 30%) and on ruins less, as the 1977 cover values say it
      should.
    - Faction balance moved against the Vell (300 games a pairing):
      the Terrans beat them 81% on Lighter (was 72%) and 78% on
      Standard (was 65%), the Orrin 87% and 98% (were 83% and 94%).
      Terrans against Orrin didn't move beyond the noise. So, as with
      bomb awareness, a better CPU helps the Terrans and the Orrin more
      than the Vell. **(open: the forces table needs re-measuring)**
  - **Terrain and flight** are measured in `DESIGN.md`; everything above
    was on the old 13×19 map without flight.
  - Most games still run to the turn limit and are settled by hexes
    held.
  - History, briefly: one-stage turns with a 6-point shot cap left the
    Vell untouchable in cover, since nothing limited jamming; capping
    jam at ×2 or ×3 per point just moved the imbalance around; a
    per-turn spending cap flattened the factions; the original's large
    terrain values (urban 6) without launched weapons turned the game
    into a standoff the Orrin won on staying power. The CPU once
    ignored cover because victory hexes sat in open ground; they're
    buildings now, and troopers split into one taker per hex and
    supporters.
- **The CPU varies its own orders.** It weighs a few candidate orders
  against what you're likely to do, then picks among the good ones at
  random (from the seeded generator), rather than always making the
  single best reply. A CPU that always makes the best reply to its
  prediction is easy to bait.
- **Homage.** Tom Walczyk's *StarSoldier* (SPI, 1977; developed by
  B.E. Hessel, art by Redmond A. Simonsen) was the tactical volume of
  SPI's StarForce trilogy, alongside StarForce and Outreach. Outreach is
  also what inspired Outleap. Its one big idea, and the reason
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
    The one launched weapon is the guided bomb, with the original's
    scatter and damage tables.
  - The terrain is the original's types and values (rule 12.6), in
    clumps like the original map's, on a map about a fifth the size
    (17×25 against 39×54). Lakes follow the original's defence (rules
    12.5 and 12.42), but not its line-of-fire quirks, and bombs don't
    leave craters (rule 10.36). Line of sight is worked out for the
    lower of the two ends, so it works both ways (see Line of sight).
  - Flight at Nap of Earth, as in the original (rule 8.0), but not High
    Altitude, where a soldier sees and is seen everywhere, its terrain
    value is always 1, and ground-level blasts can't reach it. A crossing
    at Nap of Earth takes about two stages here, against 4–5 on the
    original's bigger map.
  - Two stages per game-turn with 6 points per stage, as in the
    original's Standard Game. Command Communication (troopers in contact
    with a leader fire first in each stage) is off by default, and on in
    the browser game.
  - Shots happen before anyone moves, from where everyone starts.
    Overwatch is the only fire during movement, and a hit pins.
  - Heavy-weapons troopers only as a parameter, off by default, and
    without bombs instead of without Restricted Fire (see Heavy
    weapons). Androids only as a parameter (see Androids). No support
    platforms.
  - Victory hexes held at a deadline, instead of the original's
    victory points for casualties inflicted.
  - Orbital support, when it arrives, belongs to the attacker's role
    and only works when the ship is overhead.
