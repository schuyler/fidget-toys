# Star Troopers: terrain and flight (design notes)

The change that brought in the original StarSoldier's terrain types, a
bigger map with terrain in big clumps, and troopers that fly at Nap of
Earth. It was one change because neither half works alone: the original's
walking costs (forest 3, city 6) only make sense when soldiers can fly
over them, and flying only matters when terrain makes walking slow and
hides people.

The rules are in `RULES.md` (Terrain under The field, then Flight, Line of
sight, A turn and Controls) and in the How to play card. This file keeps
the reasoning and the measurements. Rule numbers are the 1977 rulebook's.

## Decided with the owner, and why

- **Damage stays flat with distance.** Range adds +1 defence per 10 cells
  or part of 10 (rule 9.62). If you can see it, you can hit it;
  protection comes from terrain, moving and dodge, as in the original.
  The draft formula's +1 per 2 cells stays retired.
- **One trooper per cell, at either height,** and a flyer can't pass over
  someone. Rules per height would only be thrown away by the shared-cells
  change, which comes next (saved on `claude/star-troopers-shared-cells`,
  with its own notes in that branch's `RULES.md`).
- **Mirrored maps** (top to bottom) for Meeting, for now.
- **No faction rebalancing in this change.** The forces table (`FORCES`
  in `settings.js`) gets re-measured with `tools/forces.js` afterwards.
- **The original's terrain types,** replacing ours: ruins became broken
  ground, brush became forest, buildings became urban, and rock and high
  ground went (nothing in the original is impassable, and height belongs
  to the trooper now).
- **Sight works both ways.** The original states line of fire from the
  firer's height only (rules 9.11–9.13). Here a cell blocks a line if it
  blocks for the lower of the two ends, so if A can see B, B can see A.
- **Victory hexes are urban, inside towns.** Walking into one costs a
  whole stage; the way in is to fly and land.
- **Lakes** follow rules 12.5 and 12.42 for defence (2 on the ground, 1
  flying). Their line-of-fire quirks, and craters (rule 10.36), are left
  for later.
- **17×25,** up from 13×19. At half a point a cell, a 6-point stage carries
  a flyer 12 cells; squads start 22 rows apart, so an all-out flight takes
  about two stages to cross. The original's 39×54 took 4–5 stages at Nap
  of Earth; matching that on a phone means a lot of scrolling.
- **A fixed opening zoom.** Fitting the map's width shrinks things on an
  iPhone SE: at 17×25, hexes would be 21 pt across on the 2nd/3rd gen (375
  pt wide) and 18 pt on the 1st gen (320 pt), against Apple's 44 pt tap
  target. The game opens at `BASE_SIZE` (hexes about 42 px across),
  centred on your squad, and scrolls both ways.
- **Two heights,** ground and Nap of Earth. High Altitude (seen from
  everywhere, terrain value 1, out of reach of ground blasts) waits for a
  measured baseline: on a map this small its value is hard to predict.
- **One new order field, the height to end the stage at.** A move is
  airborne if the trooper starts or ends the stage in the air; that covers
  walk, take off and fly, fly, and fly and land. Take-off 3, landing free
  (rules 8.13, 8.25; the task chart's grounding cost is "3TP or 0TP").
  Half a point a cell, rounded up (rule 8.21). Defence in the air is the
  cell's terrain value (rule 8.22), a lake's is 1. Take-off counts as
  movement (rule 8.0). Dodge halved in the air for Terrans and Orrin (rule
  8.23), on the ground for the Vell (rule 23.2), bomb scatter included.
  Ground blasts reach both heights (rule 10.34). Only the ground holds a
  hex; an enemy next to it at either height contests it.

## Decided while building

Things the plan didn't settle, and what was chosen:

- **When heights change during a stage.** A trooper with an airborne move
  is in the air for all of its movement: one taking off to fly a path
  leaves the ground as movement begins, and one landing comes down as
  movement ends. Fire comes before movement, so in the fire phase
  everyone is at the height they started at. A take-off or landing in
  place happens as movement ends. One stopped short (blocked, or pinned
  by overwatch) stays in the air, which is how "a pinned flyer stays in
  the air" reads when it had plotted a landing.
- **Dodge halving is for the whole stage,** fire phase included: a
  Terran that plots a take-off dodges at half strength even against the
  shots fired before it leaves the ground, since it "spends some of the
  stage in the air". A Vell taking off is halved for the same stage, and
  only gets full dodge in stages it spends wholly in the air. Halving at
  Aim 2 or 4 is always exact.
- **Swarms share a cell only at one height,** so a flying Vell can't drop
  into a walking one's cell, and the two stay separate units.
- **Broken ground** isn't in the measured mix of the original map; it's
  grown on the edges of towns, at 2.5–4.5% depending on the Terrain
  setting.
- **Lakes:** one map in four has none, one in four a single lake on the
  centre row (its own mirror image), and half a mirrored pair. Lakes are
  grown bigger to make up the mix.
- **The generator** grows each clump from a seed cell, choosing among the
  clear cells next to it weighted by the square of how many clump cells
  each touches, so clumps come out round. Towns are grown from the victory
  hexes, so a hex is often near its town's middle.
- **Interface.** The trooper popover has a two-way switch for the height
  to end at (Stay down / Take off on the ground, Land / Stay up in the
  air). Changing it keeps the destination if the new way can reach it,
  taking any points needed from dodge, then overwatch. The move range is
  drawn for the height the draft ends at, with a dashed line round the
  other height's range. Dropping a walker somewhere only flying reaches
  makes it take off. Plotted moves that change height are marked ▲ or ▼.
  Flyers are drawn raised, with a shadow; playback has its own take-off
  and landing beats. Towns and lakes are drawn with canvas marks for now:
  there's no art for them yet.
- **Online,** the height always goes on the wire (protocol 2), so an
  order means the same on both devices whatever either assumes.

## The CPU

Since #68 the CPU judges cover, defence and damage with the rules' own
functions, so it saw the new terrain values without changes. What it
learned:

- **Candidate moves walking and flying:** every cell and height it could
  end at, from a walking search (terrain costs) and a flying one (cells
  flown, +3 to take off from the ground; from the air, landing anywhere it
  could fly to costs nothing more).
- **Distance to its goal by the cheaper way:** the points still to spend
  to stand on its hex, flying (half a point a cell, landing free) or
  walking, whichever is less.
- **Landing on the hex it means to take,** since only the ground holds.
- **Danger by height:** the dodge it plans counts half where the rules
  say, in its estimate of fire coming in, of bomb scatter, and of what
  held-back dodge saves next stage; and sight depends on both ends'
  heights.

A fix found on the way: the CPU broke ties between equally distant hexes
by cell number, which isn't mirror-symmetric, so on the bigger map
identical CPUs stopped playing mirror-image games. Ties now go by cell
number counted from the CPU's own edge.

## Measurements

All on the browser settings (`paramsFor`: Meeting, command on, Lighter
forces unless it says otherwise), 2 stages a turn, the 1977 dice.

### 1. Flying CPU against walking CPU

The CPU with `fly: false` is the previous CPU as a walker on the new rules
and map. 200 games a pairing (all six, mirrors included), half with each
side, half with each faction, fresh seeds (`tools/versus.js 200 b=fly:0`):

| Setting | Flying wins | Walking wins | Draws |
|---|---|---|---|
| Hard, swarms off | 1033 | 158 | 9 |
| Hard, swarms on | 911 | 260 | 29 |
| Easy, swarms off | 1175 | 14 | 11 |
| Easy, swarms on | 1068 | 89 | 43 |

Flying helps, a lot. The walker's best showing is as Vell swarms.

Then against a flying CPU with one part switched off (Hard, swarms off):

| Switched off | Full CPU | Without it | Draws |
|---|---|---|---|
| Landing to take a hex (`landOnHex`) | 574 | 566 | 60 |
| Halved dodge in its danger estimates (`airDanger`) | 574 | 562 | 64 |
| Sight depending on height (`heightSight`) | 564 | 564 | 72 |

None of them earns anything measurable (one standard error on the margin
is about 34). They're kept because they're what the rules say and cost
nothing, but this says the CPU's flying wins come from moving at half a
point a cell, not from any finesse. A guess about why: with almost every
fight inside a town (see 4), heights and sight rarely decide anything.

### 2. How the CPU flies

Per trooper-stage, Hard, Lighter, swarms off, 300 games a pairing
(`tools/measure.js 300`):

| | In the air | Landings on a hex | Landings in town | Shock per stage, air | Shock per stage, ground | In sight of an enemy |
|---|---|---|---|---|---|---|
| Terrans | 54% | 33% | 63% | 0.44 | 0.40 | 35% |
| Orrin | 47% | 37% | 62% | 0.48 | 0.38 | 27% |
| Vell | 50% | 14% | 57% | 0.35 | 0.36 | 20% |

Every faction spends about half its time in the air, and puts down mostly
in towns. Easy flies a little more (53–61%). With swarms on, the Vell fly
less (44%) and take twice the shock on the ground as in the air (0.68
against 0.26).

### 3. Faction balance and game length

300 games a pairing, half from each side. The first-named faction's share
of decisive games:

| | Hard, Lighter | Hard, Lighter, swarms | Easy, Lighter | Hard, Standard | Before (Hard, Lighter / Standard) |
|---|---|---|---|---|---|
| Orrin v Terrans | 42% | 42% | 41% | 51% | about 43% / 67% |
| Terrans v Vell | 90% | 99% | 52% | 96% | 81% / 78% |
| Orrin v Vell | 99% | 97% | 88% | 100% | 87% / 98% |
| Mirrors (side 0) | 47–54% | 47–54% | 51–58% | 48–52% | fair |

("Before" is from `RULES.md`'s notes, with the CPU of #68 on the old map.)

- **Mirror matches are still fair.**
- **The Vell got weaker, not stronger.** The plan expected flight to be
  their missing strength. But a hex is held on the ground, where their
  dodge now counts half, and the Vell take hexes much less than the
  others (14% of their landings, against a third). Before this change
  they always dodged at full strength. The forces table needs
  re-measuring, as planned, and the Vell may need more than headcount.
- **Games run long.** Most end at the turn limit (59–85% on Hard
  Lighter, except against the Vell), settled by hexes held. Average
  length 8.7–11.7 turns.

### 4. Range and sight

Direct fire, Hard, Lighter, 300 games a pairing:

| Shot distance | Share of shots | Attack vs defence | Missed | Average shock |
|---|---|---|---|---|
| 0–3 cells | 89% | 11.9 vs 9.4 | 20% | 3.4 |
| 4–6 | 7% | 11.6 vs 9.1 | 24% | 3.3 |
| 7–10 | 3% | 10.4 vs 7.7 | 18% | 3.7 |
| 11–20 | 2% | 9.8 vs 7.2 | 21% | 3.2 |

Against the baseline from the old map (Hard, Lighter, 200 games): 34%,
33%, 20% and 13% in those bands. **Enemy pairs in sight of each other at
the start of a stage: 8%, at a median of 1 cell, against about a quarter
at a median of 6.**

This is the biggest change, and it's the terrain, not flight: the walking
CPU measures the same (6% in sight, 84% of shots at 0–3 cells). Towns
block sight completely, every hex is inside one, and everyone goes to
the hexes, so nearly every fight is between troopers in neighbouring
town cells. Things that might open it up, none tried yet:

- victory hexes on a town's edge rather than grown from its middle;
- smaller towns (the original's 10–40 hexes were on a map four times the
  size, but the 10% urban share is the same here);
- High Altitude, which sees over everything;
- Meeting's contest rule: an enemy next to a hex contests it, which in
  town means an enemy you can't see from anywhere else.

### 5. Map fairness on unmirrored maps

Not measured yet. The guess was that flight makes walking routes matter
less, so an uneven map would lean less; with fights this concentrated in
towns, the layout of the towns is probably what would matter.

## After this

The forces table re-measured, then shared cells (rebased, with the
standoff it found on shared victory hexes fixed), then High Altitude and
craters. The open-terrain question (4) probably comes before the forces
table, since the forces depend on it.
