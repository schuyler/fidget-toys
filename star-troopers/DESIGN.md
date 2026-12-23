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
- **Curated unmirrored maps** for Meeting (Measurements 24); mirror-image
  maps (top to bottom) behind `?mirrored=1`.
- **No faction rebalancing in this change.** The forces table (`FORCES`
  in `settings.js`) gets re-measured with `tools/forces.js` afterwards.
- **The original's terrain types,** replacing ours: ruins became broken
  ground, brush became forest, buildings became urban, and rock and high
  ground went (nothing in the original is impassable, and height belongs
  to the trooper now).
- **Sight works both ways.** The original states line of fire from the
  firer's height only (rules 9.11–9.13). Here a cell blocks a line if it
  blocks for the lower of the two ends, so if A can see B, B can see A.
- **Victory hexes are bases, and a base is a building** (urban, terrain
  value 6), wherever it falls. On the original map buildings are sparse
  and nothing ties an objective to one; bases are scenario counters
  there. (The plan was urban hexes inside towns; see "The terrain, take
  two" below for why that changed.)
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
- **Lakes:** one map in four has none, one in four a single lake on the
  center row (its own mirror image), and half a mirrored pair. Unmirrored
  maps have the same odds: none, one big lake anywhere, or two. Lakes are
  grown bigger to make up the mix.
- **The generator** grows each clump from a seed cell, choosing among the
  cells next to it weighted by the square of how many clump cells each
  touches, so clumps come out round. Mountains grow over broken ground or
  clear, from a cell in or next to a broken patch; buildings go on clear
  or broken ground, never next to another building (the bases count).
  The proportions are allowed some slop (the test allows 30% either way).
- **Interface.** The trooper popover has a two-way switch for the height
  to end at (Stay down / Take off on the ground, Land / Stay up in the
  air). Changing it keeps the destination if the new way can reach it,
  taking any points needed from dodge, then overwatch. The move range is
  drawn for the height the draft ends at, with a dashed line round the
  other height's range. Dropping a walker somewhere only flying reaches
  makes it take off. Plotted moves that change height are marked ▲ or ▼.
  Flyers are drawn raised, with a shadow; playback has its own take-off
  and landing beats. Buildings and lakes are drawn with canvas marks for now:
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

## The terrain, take two

The plan's mix (68% clear, 15% forest, **10% urban**, 6% mountain, 2–3%
lake, "towns of 10–40 hexes") came from counting colours in a photo of the
original map. Going by the map's own terrain chart (12.6: clear light
beige, broken yellow, organic green, mountainous brown, urban
"buildings", lake blue), the yellow patches it counted as towns are
**broken ground**. Urban hexes are the building symbols: one compound of
about a dozen round a hub, and 20–25 standing alone, none next to
another. Measured again from the map by colour (smoothed over hex lines
and labels, so ±1–2 points), with buildings counted by eye:

| Terrain | Share | Shape on the map |
|---|---|---|
| Clear | about 76% | everywhere between |
| Forest | about 11% | a few big solid clumps |
| Broken | about 8–10% | medium patches |
| Mountain | about 4–5% | in or against broken patches |
| Lake | about 2% | two |
| Urban | about 1.5–2% | single buildings |

The first version built solid towns round every victory hex, as planned,
and fights collapsed into them (see 4). The generator now follows the
table: forests, broken patches with mountains, lakes, lone buildings, and
a base (a building) on each victory hex wherever it falls.

## Measurements

All on the browser settings (`paramsFor`: Meeting, command on, Lighter
forces unless it says otherwise), 2 stages a turn, the 1977 dice, on the
current terrain unless marked "towns" (the first version's).

Entries that say "swarms off" were made with the `swarms=off` switch, which
is gone (#232): swarms are always on now. Measurements after that change
are swarms on, and to repeat an old swarms-off one, pass `p=swarm:0`
(`swarm=0` in `headless.js`, `forces.js` and `balance.js`, which played
without swarms by default until the sim's default became 1; `roster.js`,
`jitter.js` and `rotate.js` can't).

### 1. Flying CPU against walking CPU

The CPU with `fly: false` is the previous CPU as a walker on the new rules
and map. 200 games a pairing (all six, mirrors included), half with each
side, half with each faction, fresh seeds (`tools/versus.js 200 b=fly:0`):

| Setting | Flying wins | Walking wins | Draws |
|---|---|---|---|
| Hard, swarms off | 987 | 210 | 3 |
| Hard, swarms off (towns) | 1033 | 158 | 9 |
| Hard, swarms on (towns) | 911 | 260 | 29 |
| Easy, swarms off (towns) | 1175 | 14 | 11 |
| Easy, swarms on (towns) | 1068 | 89 | 43 |

Flying helps, a lot. The walker's best showing is as the Vell.

Then against a flying CPU with one part switched off (Hard, swarms off,
towns):

| Switched off | Full CPU | Without it | Draws |
|---|---|---|---|
| Landing to take a hex (`landOnHex`) | 574 | 566 | 60 |
| Halved dodge in its danger estimates (`airDanger`) | 574 | 562 | 64 |
| Sight depending on height (`heightSight`) | 564 | 564 | 72 |

None of them earned anything measurable on the town maps (one standard
error on the margin is about 34). On the current terrain two of them do;
see 7.

### 2. How the CPU flies

Per trooper-stage, Hard, Lighter, swarms off, 300 games a pairing
(`tools/measure.js 300`):

| | In the air | Landings on a hex | Shock per stage, air | Shock per stage, ground | In sight of an enemy |
|---|---|---|---|---|---|
| Terrans | 46% | 34% | 0.76 | 0.45 | 46% |
| Orrin | 40% | 50% | 1.07 | 0.43 | 43% |
| Vell | 49% | 16% | 0.67 | 0.56 | 39% |

Every faction spends 40–50% of its time in the air. In the open, the air
is where the danger is: Terrans and Orrin take nearly twice the shock
flying as on the ground (their dodge is halved, and the cover under them
is mostly 1). For the Vell, whose dodge is full in the air, the two are
close. Easy flies a little more (48–51%).

### 3. Faction balance and game length

300 games a pairing, half from each side. The first-named faction's share
of decisive games:

| | Hard | Hard, swarms | Easy | Hard (towns) | Hard, Standard (towns) | Before flight (Hard) |
|---|---|---|---|---|---|---|
| Orrin v Terrans | 46% | 46% | 44% | 42% | 51% | about 43% |
| Terrans v Vell | 85% | 99% | 71% | 90% | 96% | 81% |
| Orrin v Vell | 94% | 99% | 85% | 99% | 100% | 87% |
| Mirrors (side 0) | 48–50% | 48–50% | 46–54% | 47–54% | 48–52% | fair |

("Before flight" is from `RULES.md`'s notes: the CPU of #68 on the old map.)

- **Mirror matches are still fair.**
- **The Vell are still weak,** a little weaker than before flight on
  Hard. The plan expected flight to be their missing strength. But a hex
  is held on the ground, where their dodge now counts half, and the Vell
  take hexes much less than the others (16% of their landings, against a
  third to a half). Before this change they always dodged at full
  strength. Swarms make it worse. The forces table needs re-measuring, as
  planned, and the Vell may need more than headcount.
- **Games are decided by play.** About half end with one side holding all
  three hexes, 7–28% by wiping a side out, and 15–42% at the turn limit
  (it was 59–85% on the town maps). Average length 6–9 turns.

### 4. Range and sight

Direct fire, Hard, Lighter, 300 games a pairing, with the old map's
baseline (200 games) and the town maps for comparison:

| Shot distance | Share of shots | Attack vs defence | Missed | Average shock | Old map | Towns |
|---|---|---|---|---|---|---|
| 0–3 cells | 40% | 10.3 vs 7.3 | 18% | 3.8 | 34% | 89% |
| 4–6 | 29% | 11.0 vs 8.1 | 19% | 3.9 | 33% | 7% |
| 7–10 | 19% | 10.4 vs 7.3 | 16% | 4.1 | 20% | 3% |
| 11–20 | 12% | 10.7 vs 7.6 | 17% | 3.9 | 13% | 2% |

**Enemy pairs in sight of each other at the start of a stage: 18%, at a
median of 8 cells.** On the old map it was about a quarter at a median of
6. On the town maps it was 8% at a median of 1: towns blocked sight
completely, every hex was inside one, and nearly every fight was between
neighbouring town cells. The walking CPU measured the same there, so that
was the terrain, not flight. Damage stays flat with distance, as intended.

### 5. Map fairness on unmirrored maps

See 8.

### 6. What flight does on the current terrain

The same CPU with `fly: false` on both sides (`measure.js 300 ai=fly:0`),
against the flying CPU, on the same seeds. 300 games a pairing, Lighter.
First-named faction's share of decisive games:

| | Hard, flying | Hard, walking | Hard, swarms, flying | Hard, swarms, walking | Easy, flying | Easy, walking |
|---|---|---|---|---|---|---|
| Orrin v Terrans | 46% | 75% | 46% | 75% | 44% | 75% |
| Terrans v Vell | 85% | 99% | 99% | 100% | 71% | 92% |
| Orrin v Vell | 94% | 99% | 99% | 100% | 85% | 97% |
| Mirrors (side 0) | 48–50% | 46–53% | 48–50% | 48–53% | 46–54% | 51–55% |

How games end, over all six pairings (Hard, swarms off; Easy in brackets):

| | Flying | Walking |
|---|---|---|
| Average length | 7.7 turns (8.3) | 8.8 turns (10.2) |
| All three hexes held | 55% (56%) | 29% (13%) |
| A side wiped out | 17% (11%) | 46% (42%) |
| At the turn limit | 30% (34%) | 29% (47%) |
| Draws | 0.6% (0.3%) | 3% (12%) |

Sight and range (Hard, swarms off):

| | Flying | Walking |
|---|---|---|
| Enemy pairs in sight at the start of a stage | 18%, median 8 cells | 13%, median 6 cells |
| Shots at 0–3 / 4–6 / 7–10 / 11+ cells | 40 / 29 / 19 / 12% | 44 / 27 / 17 / 12% |
| Shots that missed | 16–19% | 20–23% |
| Shock per trooper-stage on the ground | 0.43–0.56 | 0.55–0.79 |

What flight does, then:

- **It decides games by the hexes.** Walking, most games end in a
  wipe-out or at the limit; flying, over half end with one side holding
  all three. On Easy, walkers draw one game in eight and run to the limit
  half the time.
- **It evens the Orrin and the Terrans.** Walking, the Orrin win 75%;
  flying, 46%. (Why isn't measured. A guess: the Terrans, with more
  troopers and faster recovery, get more out of choosing where to fight.)
- **It helps the Vell, but not enough.** Walking, they win 1% against
  either; flying, 6–15% (15–29% on Easy). With swarms on, flight makes no
  difference to them: 0–1% either way.
- **It opens up sight**: more pairs in view, at longer range, and shots
  spread a little further out. On the ground everyone takes more shock,
  since the fights come closer.

### 7. The CPU's flying judgement, again

`versus.js 300`, the full CPU (A) against one with a part switched off
(B), Hard, Lighter, swarms off, on the current terrain. One standard error
on the margin is about 42:

| Switched off | Full CPU | Without it | Draws | Margin |
|---|---|---|---|---|
| Landing to take a hex (`landOnHex`) | 906 | 882 | 12 | +24 (0.6 SE) |
| Halved dodge in its danger estimates (`airDanger`) | 973 | 821 | 6 | +152 (3.6 SE) |
| Sight depending on height (`heightSight`) | 988 | 805 | 7 | +183 (4.4 SE) |

**Danger by height and sight by height now earn their keep**; on the
town maps they did nothing, because nobody saw anyone from far off.
**Landing to take a hex still earns nothing.** By pairing it splits:
as the Vell, the CPU that doesn't know to land won the mirror 165–133,
since landing costs them half their dodge. One more oddity: in the Vell
mirror the CPU that ignores sight by height won 176–121, while it lost
every other pairing. Not followed up.

### 8. Map fairness on unmirrored maps

The tuning parameter `mirror: 0` grows terrain over the whole field
instead of the top half and its reflection, with twice as many clumps, so
the mix comes out the same. `mirrorHexes: 0` puts the three victory hexes
anywhere in the centre band (rows within `VICTORY_BAND` of the centre,
`VICTORY_SPACING` apart), with no matching. Neither is in the settings.

The method of RULES.md's "Why victory hexes are placed symmetrically"
(`tools/fairness.js 240 20`): mirror matches between Hard CPUs, 240 maps,
20 games on each, a third of the maps for each faction. Each map is fixed
by its seed; each game reseeds only the dice and the CPUs. The spread is
the variance of the maps' win rates over the variance chance alone gives
(1.0 is chance, give or take about 0.09 for 240 maps). The lean is the
spread left after taking chance out, as a typical map's lean in points.

| Terrain / hexes | CPU | Spread vs chance | Lean | Maps won 80/20 or worse |
|---|---|---|---|---|
| Mirrored / mirrored (the game) | flying | 1.09 | 3 | 2% |
| Mirrored / mirrored | walking | 0.98 | 0 | 1% |
| Unmirrored / mirrored | flying | 3.37 | 17 | 20% |
| Unmirrored / mirrored | walking | 3.42 | 17 | 19% |
| Unmirrored / unmirrored | flying | 4.44 | 21 | 28% |
| Unmirrored / unmirrored | walking | 4.53 | 21 | 28% |

(Lighter, swarms off. By faction, unmirrored terrain with mirrored hexes,
flying: Terrans 3.71, Orrin 2.62, Vell 3.81.)

- **Flight doesn't make uneven maps fairer.** Flying and walking CPUs
  lean the same amount on the same maps. The guess that it would was
  wrong: whatever makes a map lean, it isn't walking routes alone.
- **Unmirrored terrain leans about 17 points**, one map in five 80/20
  or worse. That's less than the old maps' 27 (7 on this scale), which
  had impassable rock and solid towns, but far from fair. Unmirrored hexes
  on top add a few more points.
- **So unmirrored maps aren't ready to join the game.** Fair unmirrored
  terrain needs a layout that's built to be fair, not just grown and
  hoped for. That's the next piece of work (see After this).
- The mirrored game's 1.09 is within about one standard error of chance;
  the walking CPU's 0.98 is chance.

### 9. Holding a hex from the air

The tuning parameter `airHold`: 0 (the rule) only a trooper on the
ground takes or holds a hex; 1 any flyer on it does too, for every
faction; 2 only Vell flyers, after the Rame. An enemy next to the hex, at
either height, still contests it. The CPU knows: with the variant on, it
counts ending the stage in the air on its hex as standing on it, instead
of landing.

The third variant asked for, a flyer that only contests a hex, is the
rule as it is: only one trooper stands in a cell at either height, so a
flyer on a hex already keeps the enemy off it, and one next to it already
contests it. It wasn't built.

`measure.js 300 p=airHold:N`, 300 games a pairing. First-named faction's
share of decisive games, airHold 0 / 1 / 2:

| | Orrin v Terrans | Terrans v Vell | Orrin v Vell |
|---|---|---|---|
| Hard, Lighter | 46 / 48 / 46% | 85 / 85 / 84% | 94 / 96 / 96% |
| Hard, Lighter, swarms | 46 / 48 / 46% | 99 / 100 / 99% | 99 / 99 / 99% |
| Hard, Standard | 67 / 61 / 67% | 88 / 88 / 86% | 97 / 98 / 98% |
| Hard, Standard, swarms | 67 / 61 / 67% | 100 / 100 / 100% | 100 / 100 / 100% |
| Easy, Lighter | 44 / 41 / 44% | 71 / 69 / 64% | 85 / 87 / 84% |
| Easy, Lighter, swarms | 44 / 41 / 44% | 99 / 99 / 99% | 100 / 99 / 100% |
| Easy, Standard | 64 / 65 / 64% | 68 / 71 / 63% | 94 / 93 / 93% |
| Easy, Standard, swarms | 64 / 65 / 64% | 99 / 99 / 99% | 100 / 100 / 100% |

Mirror matches stay fair (45–54%) under all three. Shares are good to
about ±6 points.

How they hold, Hard, Lighter, swarms off, airHold 0 / 1 / 2 (per
trooper-stage; "sitting" is starting a stage on a victory hex and not
moving off it):

| | In the air | Hexes taken (of them flying) | Sitting, flying | Sitting, ground | Shock a stage sitting, flying | Shock a stage sitting, ground |
|---|---|---|---|---|---|---|
| Terrans | 46 / 47 / 45% | 2500 / 2530 (620) / 2490 | 1 / 2 / 1% | 25 / 23 / 25% | 0.90 / 0.98 / 0.89 | 0.46 / 0.46 / 0.45 |
| Orrin | 40 / 45 / 40% | 2320 / 2351 (543) / 2324 | 1 / 5 / 1% | 36 / 31 / 36% | 0.82 / 0.79 / 0.85 | 0.44 / 0.45 / 0.44 |
| Vell | 49 / 51 / 51% | 1420 / 1477 (790) / 1491 (796) | 1 / 3 / 3% | 15 / 13 / 13% | 0.59 / 0.73 / 0.73 | 0.68 / 0.66 / 0.67 |

Games end the same ways: all three hexes 55 / 56 / 56%, wiped out 17 /
19 / 17%, the turn limit 30 / 27 / 29%, 7.7 / 7.5 / 7.7 turns.

- **Neither variant helps the Vell.** Every Vell pairing is within the
  noise of the rule, at every setting, and with swarms on they still lose
  99–100%. Easy, Lighter, airHold 2 is the best showing (Terrans 64%,
  against 71%), about one standard error.
- **The Vell take hexes differently, not more.** With the variant, over
  half their captures are made flying, but they take only 4–5% more hexes
  in all. They weren't losing for want of a safe way to sit on a hex.
  They take far fewer hexes than the others either way (about 60% as
  many as the Terrans), and lose to sides that take all three. A guess,
  not measured: they lose the fight for the ground round a hex, not the
  hex itself, and the next thing to look at is their firepower and how
  the CPU uses it, or the forces table.
- **No untouchable flyers.** Sitting on a hex in the air is rare (1–5% of
  stages for the Terrans and Orrin, 3% for the Vell; up to 10% on Easy), and costs Terrans and
  Orrin about twice the shock that sitting on the ground does, as flying
  does anywhere (halved dodge, cover 1 over open ground; and a hex is
  a building, cover 6, only on the ground). For the Vell the two are about
  even; with swarms on, sitting flying costs them less (0.35 against
  0.38).
- **airHold 1 moves the Orrin and Terrans a little** on Standard (Orrin
  67% → 61%, about one standard error), and Easy games a fraction of a
  turn shorter. Otherwise nothing.
- **Not adopted.** Neither variant changes what it was meant to change.
  The parameters stay, off, for when the Vell are looked at again.

### 10. Playing the Vell

Measurements 9 left the Vell losing 85% to the Terrans and 94% to the
Orrin (Hard, Lighter), with a guess that they lose the fight round a hex.
Switching off the CPU's flight parts for the Vell alone (`measure.js
only=vell vell=...`) changed nothing: 84–87% and 94–97%. Watching games
showed why they lose.

**Where the points go** (per trooper and stage, Hard, Lighter, 80 games
against each):

| | Stage 1 | Stage 2 |
|---|---|---|
| Terrans (pool 9) | 5.5 | 3.2 |
| Orrin (pool 12) | 5.4 | 5.5 |
| Vell (pool 6) | 5.5 | 0.4 |

A Vell's whole pool is one stage's cap. The CPU spent all of it in the
first stage, taking off (3 points) and flying, and stood in the second
with nothing: no dodge against fire, and nothing to make bombs scatter,
which is how most Vell went down (one blast of 11 against a pool of 6).
And with nothing to spend it often landed in place, since landing is
free, and paid 3 to take off again next turn. The Vell took off more than
anyone (14,302 take-offs against the Terrans' 11,825 over the same games).

Three things the CPU did wrong, each now a CPU option (off by default):

- **`keep`**: points always kept back from the first stage of two. It
  values points held back at 0.4 against 1.1 for dodge spent now, so it
  almost never kept any; for the Terrans and Orrin, whose pools are
  bigger than a stage, it doesn't matter.
- **`stayUp`**: a score cost for a Vell ending a stage on the ground
  (unless it's landing to take its hex). Its estimate of danger next turn
  leaves dodge out on purpose, so it couldn't see that the Vell's dodge is
  full only in the air, and it never counted the next take-off.
- **`margin`**: Hard picks at random among its top three candidates,
  weighted 3:2:1, however far apart their scores. A trooper with no points
  left has only two candidates, so it took the worse one 40% of the time
  whatever it was worth: a Vell scoring −1 to stay up and −5 to land still
  landed. With `margin`, Hard picks only among candidates within that much
  of the best.

300 games a pairing, the Vell's pairings only, Hard, Lighter, swarms off;
the opponents play the standard CPU. First-named faction's share of
decisive games:

| The Vell's CPU | Terrans v Vell | Orrin v Vell | Vell mirror (side 0) |
|---|---|---|---|
| Standard | 85% | 94% | 48% |
| `margin:1` | 78% | 91% | 53% |
| `stayUp:2, margin:1` | 72% | 89% | 55% |
| `keep:2, margin:1` | 77% | 75% | 54% |
| `keep:2, stayUp:2, margin:1` | 69% | 69% | 50% |
| `keep:3, stayUp:2, margin:1` | 97% | 87% | 47% |
| `keep:2, stayUp:4, margin:1` | 55% | 59% | 54% |
| **`keep:2, stayUp:6, margin:1`** | **43%** | **57%** | 52% |
| `keep:2, stayUp:10, margin:1` | 38% | 55% | 49% |
| `keep:1, stayUp:6, margin:1` | 43% | 69% | 46% |
| `keep:2, stayUp:6, margin:0.5` | 46% | 55% | 48% |
| `keep:2, stayUp:6, margin:2` | 50% | 59% | 49% |
| `keep:2, stayUp:6` (no margin) | 57% | 69% | 46% |

`keep:2, stayUp:6, margin:1` at the other settings (old → new):

| | Terrans v Vell | Orrin v Vell |
|---|---|---|
| Hard, Lighter | 85 → 43% | 94 → 57% |
| Hard, Standard | 88 → 46% | 97 → 74% |
| Easy, Lighter | 71 → 48% | 85 → 59% |
| Easy, Standard | 68 → 42% | 94 → 75% |
| Hard, Lighter, swarms | 99 → 95% | 99 → 93% |
| Hard, Standard, swarms | 100 → 99% | 100 → 98% |
| Easy, Lighter, swarms | 99 → 96% | 100 → 95% |
| Easy, Standard, swarms | 99 → 97% | 100 → 100% |

Easy picks evenly among its top six, so `margin` doesn't apply there;
`keep` and `stayUp` do the work. Vell mirrors stay fair throughout
(46–55%). The Vell now spend 69–72% of their time in the air (49% before),
take 40% more hexes, and games against them run 1–2 turns longer.

- **The CPU played the Vell badly,** and played to their strengths (stay
  up, keep dodge for the second stage) they do much better. But part of
  the gain above is a skill gap: `margin` is better play for every
  faction (below), and here only the Vell had it. With `margin` for
  every faction, the fair comparison, the Vell are at 59% and 70% on
  Lighter (60% and 85% on Standard): far better than 85% and 94%, not
  yet even.
- **Not with swarms.** Stacked Vell barely improve: a shot or a blast
  hits all three, and nobody can split a swarm yet. That needs its own
  work.
- **The Orrin on Standard** still win 74–75%.

**Starting in the air** (tuning parameter `startAir: 1`, a rule change:
the Vell deploy flying), the same runs:

| | Terrans v Vell | Orrin v Vell |
|---|---|---|
| Standard CPU | 45% | 54% |
| Vell CPU `keep:2, stayUp:2, margin:1` | 10% | 13% |
| Vell CPU `keep:3, stayUp:2, margin:1` | 16% | 18% |

On its own it balances the Vell about as well as the CPU change: games
against them are short (about 6 turns), and the standard CPU wasted the
opening on a take-off. Together the two make the Vell far too strong, so
it's one or the other. (Whether the original's Rame start airborne wasn't
checked.)

**`margin` is better play for everyone.** The full CPU against one with
`margin:1` on all sides (`versus.js 300 b=margin:1`, Hard, Lighter): 757
to 1036, B ahead in every pairing (+279, about 6.6 standard errors).
Faction balance with the Vell's style (the CPU's default now, `STYLES` in
`ai.js`) and `margin:1` for every faction too (`measure.js 300
ai=margin:1`, Hard):

| | Orrin v Terrans | Terrans v Vell | Orrin v Vell | Mirrors |
|---|---|---|---|---|
| Lighter, the Vell's style only | 46% | 43% | 57% | 48–52% |
| Lighter, `margin` for everyone | 47% | 59% | 70% | 47–52% |
| Standard, the Vell's style only | 67% | 46% | 74% | 47–50% |
| Standard, `margin` for everyone | 66% | 60% | 85% | 47–51% |
| Swarms on, either | 46–67% | 95–99% | 93–99% | 48–54% |

It leaves Orrin v Terrans where it was, and the Vell lose the edge it gave
them alone.

**Why swarms still lose:** bombs. Shock the Vell take per game (Hard,
Lighter, the Vell's style, 200 games against Terrans and Orrin):

| | Swarms off | Swarms on |
|---|---|---|
| Direct fire | 12.2 (4.5 shots) | 10.6 (5.2 shots) |
| Blasts | 8.1 (5.9 hits) | 28.7 (13.8 hits) |
| Vell win | 49% | 6% |

Pooled dodge holds direct fire (a little less shock, though each shot
hits the whole stack). Against bombs, dodge only makes them scatter (the
dodge of everyone in reach counts, so a stack's counts three times), but
one that lands hits each member at full strength: about 8 points in the
open, more than a Vell's pool. One bomb takes out a stack, half a
Lighter squad. The Vell put about 0.7 dodge per trooper-stage into it;
a stack needs about 3 between them to break even against a Terran's
6-point bomb. Cover is the real defence (blasts don't spread into
forest, mountains or buildings, and a direct hit over a building is 5 to
1), and it counts in the air too.



### 11. The Vell against equal CPUs, and the opening race

`margin` is now Hard's default for every faction (Measurements 10 showed
it's better play and leaves Orrin v Terrans alone), and the Vell's style
is `keep:2, stayUp:6`. From here every faction plays with it, so these
measure the factions, not a skill gap. Hard, Lighter, 300 games a
pairing, the Vell's pairings only, first-named faction's share.

**Swarms.** Knobs tried with swarms on:

| | Terrans v Vell | Orrin v Vell |
|---|---|---|
| Swarms off | 59% | 70% |
| Swarms on | 98% | 96% |
| `swarmBombs` (the CPU counts a bomb's damage for every member) | 98% | 97% |
| Stacks of 2 (`swarmStack:2`) | 96% | 91% |
| Stacks of 2 and `swarmBombs` | 94% | 92% |
| Deploy spread out (`swarmStack:1`) | 62% | 76% |

Swarms lose to the stacking itself; spread out, the CPU never stacks up,
and it's swarms off again. In the games they lose on hexes: two stacks
can't be near three hexes, and 86% of Terrans v swarmed Vell end on all
three. **Nothing in the sim stops a stack splitting**: every member has
its own order. Only the interface and the CPU give a stack one order. A
CPU that split would have something a player can't do; a split control
in the interface comes first.

**Hovering over held hexes** (`hoverHeld`: guard a hex it already holds
from the air rather than standing on it; a hex stays yours, and a
building is cover 6 in the air too). The Vell's time in the air goes from
69% to 84%, and the balance doesn't move: 59% and 70%. A stronger
`stayUp` (10) doesn't either; `keep:3` is much worse (95%, 88%).

**The opening race.** Watching who takes hexes (150 games against each,
Hard, Lighter):

| | Against Terrans | Against Orrin |
|---|---|---|
| First hex taken by the opponent | 133 of 150 | 145 of 150 |
| Hexes held after turn 3, Vell / opponent | 0.83 / 1.11 | 0.66 / 1.62 |
| Vell win | 41% | 29% |

The Terrans and Orrin take hexes at the end of turn 1: 6 points take off
and fly 6 cells in the first stage, and the rest flies them on to land.
A Vell turn is 6 points: take-off 3 leaves 6 cells for the whole turn.
They can't get there first, and the bases are buildings, where their
bombs are at their weakest (5 to 1). No CPU change shortens that.
Keeping nothing back on the first turn (`keepFrom:2`), or only with an
enemy near (`keepNear:10` or `14`), makes it worse: they win 13–21%,
since they fly no further in a turn and arrive with nothing to dodge
with when the first bombs land.

**Starting in the air** (`startAir:1`) gives a Vell the Terrans' 12
cells on turn 1. With equal CPUs it's no longer too strong (Measurements
10's 10–16% had `margin` on the Vell's side only):

| | Hard, Lighter | Hard, Standard | Easy, Lighter | Easy, Standard |
|---|---|---|---|---|
| No rule change, the Vell's style | T 59, O 70 | T 60, O 85 | T 48, O 59 | T 42, O 75 |
| Start in the air, the Vell's style | T 18, O 13 | T 14, O 20 | | |
| Start in the air, `stayUp:6` only | T 33, O 41 | T 31, O 52 | | |
| Start in the air, `stayUp:2` only | T 35, O 42 | T 36, O 54 | T 22, O 37 | |
| Start in the air, plain play | T 41, O 51 | T 47, O 65 | T 30, O 40 | T 28, O 58 |

(T: Terrans v Vell; O: Orrin v Vell. Vell mirrors 42–54%.)

- **The opening race was most of the Vell's problem.** Starting in the
  air with plain play is the closest to even: on average 11 points off
  50% over those eight, against 15 without it.
- **On Easy it overshoots against the Terrans** (28–30%).
- **The Orrin always do 10–20 points better against the Vell than the
  Terrans do,** with or without it. No rule for the Vell alone fixes
  both pairings; that's for the forces table.

### 12. The forces table, with the Vell starting in the air

Issue #97. Swarms off throughout; first-named faction's share of decisive
games. A scratch harness played the browser settings (`paramsFor`) with
any squad size per faction; it reproduced Measurements 11 exactly (Vell
41% / 30%, Hard, Lighter). `tools/forces.js` predates the browser
settings (no Meeting, Command or CPU level) and wasn't used.

**Four ways to start,** swept at 200 games a cell (about ±7 points),
Terrans at 6 (Lighter) or 8 (Standard), Orrin 3–7 and Vell 4–10 around
them, Hard and Easy: the rules as they were; the Vell start in the air
with plain play (`startAir:1`, no `keep`/`stayUp`); **everyone** starts
in the air (after the original, where a side entering the map may come
in flying, rule 27.14, and the movement example, 8.3, starts everyone
at Nap of Earth); and everyone in the air with plain Vell play.

- **Everyone in the air doesn't help.** The Terrans fly too, the race
  stays, and Hard and Easy drift further apart (best worst-pairing 25–26
  points off 50%, against 16–17 for the Vell alone).
- **Whole troopers are coarse.** One trooper moves a pairing 10–35
  points. On Standard with 8 Terrans no Orrin count is fair (5: 33%, 6:
  66%), so Standard was swept again with 7, 9 and 10 Terrans. The
  original's 10 : 7 (STARSOLDIER-CHARTS.md, 25.1 and 41.3) came out
  best.

**Confirmed** at 400 games a pairing (about ±2.5 points) on fresh seeds
(90000 on), mirrors included:

| Forces (Orrin / Terrans / Vell) | O v T | T v V | O v V | Mirrors T / O / V |
|---|---|---|---|---|
| Lighter 4 / 6 / 6, as before | 48 / 45 | 59 / 44 | 73 / 59 | 50 / 51 / 50, 49 / 50 / 49 |
| Lighter 4 / 6 / 5, Vell in the air | 48 / 45 | 62 / 53 | 69 / 64 | 50 / 51 / 47, 49 / 50 / 48 |
| Standard 6 / 9 / 9, as before | 46 / 42 | 55 / 42 | 73 / 57 | 48 / 52 / 52, 51 / 46 / 48 |
| Standard 6 / 9 / 8, Vell in the air | 46 / 42 | 57 / 41 | 62 / 49 | 48 / 52 / 49, 51 / 46 / 46 |
| Standard 7 / 10 / 9, Vell in the air | 54 / 50 | 54 / 42 | 61 / 49 | 52 / 48 / 52, 51 / 49 / 51 |

(Hard / Easy in each cell; mirrors are side 0's share, Hard then Easy.
Games last 7–8 turns, under 1% draws.)

From the coarse sweep: 4 / 6 / 6 with the Vell in the air is close to
even on Hard (Vell 59% and 45%) but runs away on Easy (71%, 59%); 4 / 6
/ 7 overshoots everywhere (Vell 68–81% against the Terrans).

- **Adopted:** the Vell start in the air, with plain play (`STYLES.vell`
  is `{}`); Lighter 4 / 6 / 5, Standard 7 / 10 / 9. Lighter leans to
  Easy, the browser game's default CPU. Assault defenders still start on
  the ground (they start dug in).
- **On Lighter the rule barely matters:** 5 Vell in the air play about
  like 6 on the ground. It's there so one rule covers both.
- **What's left isn't squad sizes.** The Vell do better on Easy than on
  Hard in 219 of the 224 Vell pairings measured (median 12 points; the
  exceptions are lopsided tables with few Vell), and the Orrin beat them
  on Hard (61–73%) whatever the sizes. One table serves both levels, so
  that's how the CPU plays the Vell (or some other gap with the
  original): #103.

### 13. Dodge halved per game-turn, and how Hard plays the Vell

Issue #103, steps 1 and 2. Browser settings, swarms off, the current
forces (4 / 6 / 5 and 7 / 10 / 9); Vell's share of decisive games.

**Per game-turn halving** (`airHalfTurn: 1`). Rule 8.23 halves a Human or
L'Chal Dah soldier's countermeasures for the whole game-turn if it's
plotted to spend any of it airborne; only the Rame exception (23.2) is
worded per stage. We halve per stage. 8.23 is a Basic Game rule, written
when a game-turn had one plot, but the Standard Game keeps Basic rules
"except where specifically contradicted", so the literal reading is per
game-turn. Since a second-stage plot can't change the first stage after
it's played, the parameter only looks forward: a Terran or Orrin that
flew in stage 1 dodges at half in stage 2, wherever it is. The CPU's
estimate of held-back dodge (`halfAt` in `ai.js`) knows. 400 games a
pairing, the same seeds (110000 on) with and without:

| | Vell v Terrans | Vell v Orrin | Orrin v Terrans | Mirrors |
|---|---|---|---|---|
| Hard, Lighter | 40 → 40 | 34 → 35 | 48 → 46 | 48–52 → 48–52 |
| Hard, Standard | 48 → 51 | 42 → 43 | 53 → 53 | 48–54 → 48–55 |
| Easy, Lighter | 53 → 52 | 41 → 39 | 43 → 45 | 48–53 → 48–55 |
| Easy, Standard | 61 → 62 | 46 → 46 | 53 → 53 | 44–52 → 51–53 |

Nothing moves beyond the noise (about ±2.5). It can't, with this CPU:
the rule only matters when a Vell shoots or bombs a Terran or Orrin in
stage 2 that flew in stage 1 and is on the ground for stage 2, and the
Vell have almost nothing left in stage 2 (below). Counted over 100 games
a pairing, Hard, Lighter: 6–7% of the opponents' stage-2 trooper-stages
were newly halved; the Vell fired at one of them 3 times against the
Terrans and 6 against the Orrin, and bombed near one twice and never
(Easy: 3 and 2 shots, 2 and 5 bombs). Whether it matters once the CPU
keeps points for stage 2 is unmeasured.

**Hard against Easy, by faction.** Mirrors (`versus.js 400 b=level:easy`,
Hard's share of decisive games):

| | Terrans | Orrin | Vell |
|---|---|---|---|
| Lighter | 89% | 90% | 87% |
| Standard | 92% | 93% | 78% |

Hard is far the better player for every faction, a little less so as the
Vell on Lighter, much less on Standard. With each side's level set
separately (a scratch harness on the browser settings, 400 games a cell,
seeds 150000 on), the Vell's share:

| Vell's level, opponent's | Hard, Hard | Hard, Easy | Easy, Hard | Easy, Easy |
|---|---|---|---|---|
| Lighter, v Terrans | 36 | 82 | 16 | 48 |
| Lighter, v Orrin | 33 | 65 | 12 | 32 |
| Standard, v Terrans | 45 | 85 | 23 | 56 |
| Standard, v Orrin | 38 | 72 | 21 | 49 |

Averaged over the other side's level, Hard gains the Vell 27, 27, 25 and
20 points, and their opponent 39, 26, 37 and 31. The gap between Hard v
Hard and Easy v Easy is the difference: 11–12 points, except Lighter v
Orrin, where these seeds show none (33 against 32; Measurements 12 had
31 and 36). (Percentage points near the ends of the scale are worth more
than near the middle, so these are rough.)

**Where the points go** (per trooper and stage, Hard v Hard, then Easy v
Easy):

- **The Vell spend their turn in stage 1, at both levels:** 5.2–5.3 of
  5.6–5.8 points (Easy 5.0–5.1), leaving 0.5–0.6 for stage 2 (Easy 0.8).
  The Terrans have 3.2–3.4 in stage 2, the Orrin 5.2. In stage 1 the
  scorer almost never ranks first a candidate that keeps 2 or more points
  back (0–1% of Vell decisions with 4 or more points, 40 games a
  pairing); Hard picks one 15–17% of the time, Easy 23%.
- **The Vell take their damage in stage 2, standing still.** Shock the
  Vell took per game (raw table losses, overkill included; 200 games a
  pairing):

  | | Fire, stage 1 / 2 | Blasts, stage 1 / 2 | Stage-2 blasts in the air |
  |---|---|---|---|
  | Lighter v Terrans | 2.3 / 9.8; 1.7 / 7.8 | 6.8 / 16.1; 6.5 / 13.0 | 7.7; 3.4 |
  | Lighter v Orrin | 2.1 / 19.4; 1.8 / 17.4 | 4.3 / 10.4; 5.2 / 11.2 | 5.9; 3.4 |
  | Standard v Terrans | 2.6 / 15.8; 3.7 / 13.1 | 11.8 / 55.3; 12.3 / 27.1 | 37.0; 8.0 |
  | Standard v Orrin | 1.6 / 28.1; 2.1 / 24.8 | 6.1 / 38.9; 7.4 / 28.6 | 28.9; 10.3 |

  (Hard v Hard; Easy v Easy.) Nearly all the stage-2 blast damage lands
  on Vell that didn't move. Their opponents are the other way round: hurt
  in stage 1, when the Vell attack, and barely in stage 2.
- **The extra stage-2 bombing comes with the opponent's level, not the
  Vell's.** Standard, stage-2 blast shock on the Vell: Hard Vell against
  Easy Terrans 22.3, Easy Vell against Hard Terrans 62.3 (Orrin: 23.2 and
  41.9). Hard Terrans launched 38.4 bombs a game against Easy Vell, Easy
  Terrans 17.1 against Hard Vell (Orrin 26.1 and 14.6). Hard's bombs
  land 98% of the time, Easy's 95–96%: a Vell with no points left has no
  dodge to scatter them.
- **The Orrin hurt the Vell with fire in stage 2** (17–33 a game), with
  the 5 points they have left; the Terrans more with bombs.

So: Hard's better play pays most against a Vell that has spent its turn,
and both CPU levels leave the Vell that way. That's why Easy-to-Hard helps
their opponents more than it helps them. Guess, not measured: the scorer
values points kept back only by the fire they'd dodge in stage 2
(`dodgeSaving`), not the bombs they'd make scatter, and bombs are most of
what the Vell take in stage 2.

### 14. Kept points, bombs, and holding from the air

Issue #103, step 3, trying two CPU changes against the current CPU (both
CPU options, off by default), and one rule.

- **A, `bombReserve`:** the value of points kept back from stage 1 also
  counts the bombs they'd make scatter in stage 2, not only the fire
  they'd dodge (Measurements 13's guess). A foe's stage-2 bomb is taken
  as what it has left after a full first stage; the likeliest launcher is
  the one aiming best, weighted by how many could launch, as
  `threatNextTurn` weighs bombs. For every faction.
- **B, `keep`** for the Vell only: always hold 1 or 2 points back from
  stage 1 (never measured alone with the Vell starting in the air).
- **`airHold`** (a rule): 1 lets any flyer take and hold a hex, 2 only
  the Vell.

**Against the current CPU** (`versus.js 400 seed=180000`, B's margin in
games; one standard error is about 20 on a pairing, 49 on the total).
`versus.js` now takes options for one faction (`b.vell=keep:2`).

| | T mirror | O mirror | V mirror | T v O | T v V | O v V | All |
|---|---|---|---|---|---|---|---|
| A, Hard, Lighter | +37 | +1 | −29 | −14 | +88 | +5 | +88 |
| A, Hard, Standard | −6 | −18 | −53 | +20 | +86 | +38 | +67 |
| A, Easy, Lighter | +22 | −12 | +30 | +2 | +45 | −3 | +84 |
| A, Easy, Standard | +24 | −13 | +25 | +1 | +72 | −2 | +107 |
| `keep:1`, Hard, Lighter | | | −138 | | +39 | +36 | |
| `keep:1`, Hard, Standard | | | −86 | | +74 | +76 | |
| `keep:1`, Easy, Lighter | | | −82 | | −12 | +45 | |
| `keep:1`, Easy, Standard | | | −145 | | +47 | +30 | |
| `keep:2`, Hard, Lighter | | | −107 | | +49 | +72 | |
| `keep:2`, Hard, Standard | | | −12 | | +82 | +112 | |
| `keep:2`, Easy, Lighter | | | −127 | | −96 | +15 | |
| `keep:2`, Easy, Standard | | | −172 | | −50 | +16 | |

(`keep` changes only the Vell, so the pairings without them are the same
CPU on both sides and are left out.)

- **A is better play** at all four settings: +346 over 9,568 decisive
  games, about 3.5 standard errors. Its gains are against the Vell; in
  the other pairings it moves a few games either way.
- **A fixed `keep` isn't.** It helps the Vell against the Orrin, and
  against the Terrans on Hard, but loses their mirror heavily: kept
  points are wasted against an enemy that has nothing in stage 2 either.

**Balance** (`measure.js 400 seed=110000`, the same seeds as
Measurements 13's baseline). Vell's share v Terrans / v Orrin:

| | Hard, Lighter | Hard, Standard | Easy, Lighter | Easy, Standard |
|---|---|---|---|---|
| Current CPU | 40 / 34 | 48 / 42 | 53 / 41 | 61 / 46 |
| A | 56 / 36 | 68 / 53 | 54 / 40 | 72 / 48 |
| `keep:2` | 49 / 51 | 66 / 69 | 27 / 38 | 53 / 48 |
| `airHold:1` | 39 / 35 | 49 / 44 | 60 / 42 | 68 / 54 |
| `airHold:2` | 41 / 34 | 49 / 44 | 62 / 45 | 73 / 59 |

Orrin v Terrans and the mirrors stay within 43–55 throughout.

- **A closes the gap between Hard and Easy:** Hard and Easy are within
  2–5 points of each other in every Vell pairing (it was 8–13). All of
  it is the Vell's own play: with A for the Terrans or the Orrin only,
  the Vell pairings come out exactly as before, since against the Vell
  nobody expects a stage-2 bomb (a Vell has nothing left after a full
  stage). It leaves the Vell too strong against the Terrans on Standard
  (68–72%) and still short against the Orrin on Lighter (36–40%).
- **How A does it isn't settled.** On Standard against the Terrans (Hard,
  200 games) the Vell keep 0.9 points for stage 2 instead of 0.5, and
  their stage-2 blast damage falls from 55 to 38 a game, 36 of it
  standing still (was 54), though the Terrans' bombs still land 97% of
  the time. Guess, not measured: they end stage 1 in places bombs reach
  less, and move out of a few.
- **`keep:2` swings the other way:** much better on Hard than on Easy.
- **`airHold` does nothing on Hard** and helps the Vell 7–13 points on
  Easy, widening the gap. Holding from the air isn't the lever, at least
  with this CPU.
- **Adopted:** A is the CPU's default (`bombReserve: 0` for the CPU before
  it). The forces table isn't re-measured yet: swarms the original's way
  (#100) change how the Vell play, so the forces wait for that.

### 15. Swarms our way, the Vell matchups, and the forces

Issue #100, after #129's experiments. Browser settings, `measure.js 400`;
shares of decisive games, the first-named faction's (Vell's share against
Terrans / Orrin unless said). Seed blocks 110000 and 300000 differ by up
to 8 points in one cell, more than the coin-flip error (about 2.5): maps
add variance, so single cells within about 5 points are ties.

**The rule.** Stacks are gone. With swarms on, three Vell whose cells all
touch each other share their dodge against fire (each member defends with
the total) and against bombs (counted once, members outside the blast
included), and two or three can pool a shot (RULES.md, Swarms). The
opponents' CPU counts swarm dodge in its shots and bombs
(`expectedShock`, `planLaunch`), so it doesn't fire into a swarm as if
its members stood alone. Swarms off is unchanged (the baseline reproduces
exactly).

**The swarm planner** (`swarmPlan`, off by default). Planning one Vell at
a time never forms a triangle on purpose: a pair shares nothing, so the
second Vell sees no reason to stand by the first. So the planner tries
whole formations (three Vell that can reach a triangle near their goals)
and swarm shots as whole-side plans against its plain plan, as #129 tried
anchors. In the first stage a formation details an anchor that keeps at
least `anchorKeep` (4) points in the air, to dodge for the swarm in the
second: the original's "one detailed to provide defensive cover".

- **Without an anchor it loses:** a triangle with no points left in stage
  2 is a bomb target. Against the Terrans (Lighter, 200 games) blasts on
  the Vell went from 12.5 to 21.6 a game, bombs hitting 2+ Vell from 0.5
  to 1.7, with 1.5 points a Vell left for stage 2.
- **With anchors** (Hard, keep-weight 0.8, seed 110000): Lighter 5 Vell
  69 / 46 at `formWeight` 0.4 (no planner 75 / 47); 6 Vell 87 / 66 (88 /
  62) and 72 / 67 at `formWeight` 1; Standard 82 / 64 (84 / 64) and
  61 / 63 at 1.
- **Read with care:** at `formWeight` 1 the two Vell pairings come level,
  but by playing the Terrans worse (clustering into their bombs), not the
  Orrin better. A human wouldn't. Balance should be judged with each
  faction played as well as the CPU can, and so judged, swarms move the
  Vell 0 to 5 points against the Orrin and nothing against the Terrans.

**Keep-weights by matchup** (`STYLES`, now the CPU's default). What points
kept for the second stage are worth against dodge spent now
(`reserveWeight`, 0.4 for everyone before). A style can now change
against one foe (`vs`): a player knows whom they face. Hard, Lighter /
Standard, swarms off, seed 110000:

| Vell, Terrans v Vell, Orrin v Vell | Lighter | Standard |
|---|---|---|
| 0.4, 0.4, 0.4 (the CPU before) | 56 / 36 | 68 / 53 |
| 0.8, 0.4, 0.4 | 75 / 47 | 84 / 64 |
| 0.8, 1.2, 0.8 | 61 / 45 | 72 / 58 |
| 1.2, 0.4, 0.4 | 75 / 54 | 85 / 70 |
| 1.2, 1.6, 0.8 (adopted) | 63 / 53 | 63 / 63 |
| 1.6, 1.2, 0.8 | 47 / 55 | 57 / 63 |

Each step was the better player in its pairing with the other side held
fixed (the Terrans facing the Vell: 0.8 to 1.6 all beat 0.4 by 10 to 16
points; the Orrin: 0.8 beats 0.4 and 1.2). Orrin at 0.8 everywhere costs
them 6 points against the Terrans, so it's only against the Vell. The
Vell's cycle (strong against the Terrans, weak against the Orrin, which
no squad size can fix) shrinks from 15 to 20 points (the CPU before) to 0 to 10.

**The forces,** with the adopted styles, swarms off:

| | V v T | V v O | O v T | Mirrors |
|---|---|---|---|---|
| Hard, Lighter 4 / 6 / 5 (110000; 300000) | 63; 60 | 53; 45 | 48; 45 | 46–52 |
| Easy, Lighter 4 / 6 / 5 | 60; 52 | 44; 39 | 45; 43 | 46–53 |
| Hard, Standard 7 / 10 / 9 | 63 | 63 | 54 | 48–54 |
| Easy, Standard 7 / 10 / 9 | 55 | 59 | 53 | 48–55 |
| Hard, Standard 7 / 10 / 8 | 46; 50 | 48; 46 | 54; 55 | 48–54 |
| Easy, Standard 7 / 10 / 8 | 41; 40 | 45; 39 | 53; 49 | 47–55 |
| Hard, Lighter 4 / 7 / 5 | 40 | 53 | 27 | |
| Hard, Lighter 5 / 7 / 6 | 67 | 51 | 58 | |
| Easy, Lighter 4 / 7 / 5 | 26 | 44 | 24 | |
| Easy, Lighter 5 / 7 / 6 | 53 | 44 | 55 | |

- **Standard 7 / 10 / 8 is fair on Hard** (every pairing 46–55 on both
  seed blocks) and leaves the Vell about 9 points short on Easy; 9 Vell
  is 8 to 13 points too strong on both. Adopted, after Measurements 16
  fixed the Easy shortfall.
- **Lighter is too small to tune by squads:** one Terran more swings two
  pairings by 20 or more. 4 / 6 / 5 stays the best of those tried; what's
  left is the Vell's cycle (about 10 points each way on Hard, a little
  weaker overall on Easy).
- **The Vell now do worse on Easy than on Hard** (the other way round
  from Measurements 13): the adopted keep-weights help Hard more. Why,
  and the fix: Measurements 16.

**Swarms on,** with the adopted styles (seed 110000; Standard with 8
Vell). The plain CPU never forms a triangle on purpose, so it plays as
with swarms off; the swarm planner (`formWeight` 0.4) adds 2 to 7 points
against the Orrin everywhere and costs nothing against the Terrans except
on Easy, Lighter:

| | Plain CPU | Swarm planner |
|---|---|---|
| Hard, Lighter | 63 / 53 | 64 / 57 |
| Easy, Lighter | 60 / 44 | 53 / 46 |
| Hard, Standard 7 / 10 / 8 | 47 / 48 | 48 / 55 |
| Easy, Standard 7 / 10 / 8 | 41 / 45 | 41 / 48 |

### 16. Why Easy played the Vell worse, and Easy holding hexes

Issue #100. Standard with 8 Vell (`squads=vell:8`), swarms off, the
adopted styles; the Vell's share of decisive games, 400 a cell.

**Each side's level set separately** (`diag.js`, seed 110000; it and
`versus.js` now take `squads=`):

| Vell's level, opponent's | Hard, Hard | Hard, Easy | Easy, Hard | Easy, Easy |
|---|---|---|---|---|
| v Terrans | 45 | 82 | 10 | 40 |
| v Orrin | 46 | 77 | 17 | 42 |

Averaged over the other side's level, Hard gains the Vell 38 and 32
points and their opponents 34 and 28: the other way round from
Measurements 13.

**The keep-weights, one at a time** (`measure.js`, seed 110000):

| | Hard v T | Hard v O | Easy v T | Easy v O |
|---|---|---|---|---|
| Adopted styles | 46 | 48 | 41 | 45 |
| Vell at 0.4 | 37 | 28 | 43 | 35 |
| Terrans and Orrin at 0.4 against the Vell | 74 | 58 | 55 | 43 |
| `style: false` (all 0.4) | 50 | 31 | 49 | 35 |

With the plain CPU, Easy and Hard play the Vell alike. Every keep-weight
is worth about half as much on Easy, whoever has it; Easy keeps as many
points back as Hard (1.38 a Vell in stage 1, Hard 1.43) but gets less
out of them.

**Which stage** (`easyStage`, a measuring option: one stage played the
Easy way, the other Hard, against Hard). Vell's share, from 45 / 46:

| | Vell Easy in stage 1 | Vell Easy in stage 2 | Opponent Easy in stage 1 | Opponent Easy in stage 2 |
|---|---|---|---|---|
| v Terrans | 36 | 18 | 58 | 67 |
| v Orrin | 35 | 30 | 54 | 71 |

Most of what Easy costs is in stage 2, and against the Terrans the
Vell's stage 2 costs them most (27 points; the Terrans' own, 22).

**What goes wrong there.** Easy picks evenly among its top six
candidates, and each end spot is several candidates, one per way to
split the points left. A Vell in stage 2 has about 1.4 points, so a spot
on its hex is two or three candidates and the rest of the top six are
moves elsewhere; a Terran with 4 points or an Orrin with 5 has six or
more splits of the same spot. So Easy's mistakes about where to go grow
as a trooper's points shrink. Over 100 Easy games a pairing, in stage 2
an Easy Vell left a hex its best order held in 15% of decisions against
the Terrans and 12% against the Orrin; Terrans 6%, Orrin 8%. Easy Vell
captured 1.4 hexes a game against Hard Terrans, Hard Vell 2.25.

**Tried and dropped:** picking among end spots, each with its best split
(far worse play: 608–1,783 against the CPU before it); picking only
within 2, 3 or 4 points of the best (no change for the Vell: 39–43 /
42–46).

**`easyHold`:** when Easy's best order ends on its goal hex on the
ground, it picks among the orders that end there, with that chance.

| Easy (110000; 300000) | Vell v T | Vell v O | Orrin v T |
|---|---|---|---|
| Standard, CPU before | 41; 40 | 45; 39 | 53; 49 |
| Standard, `easyHold` 1 | 59; 57 | 57; 55 | 46; 46 |
| Standard, `easyHold` 0.5 | 47; 44 | 44; 44 | 44; 51 |
| Standard, Hard | 46; 50 | 48; 46 | 54; 55 |
| Lighter, CPU before | 60; 52 | 44; 39 | 45; 43 |
| Lighter, `easyHold` 0.5 | 68; 61 | 53; 51 | 46; 40 |
| Lighter, Hard | 63; 60 | 53; 45 | 48; 45 |

Mirrors stay 45–55 throughout.

- **Against the CPU before it** (`versus.js 400 seed=180000`, Easy):
  `easyHold` 1 wins 1,575–824, 0.5 wins 1,389–1,008 (about 8 standard
  errors). Both gain most in the Terran mirror and least in the Vell
  mirror (0.5: 258–140 and 203–196).
- **Easy stays easy.** Hard against Easy: 86% of decisive games before
  (mirrors: Terrans 92, Orrin 93, Vell 79), 82% with 0.5 (88, 89, 72).
- **Adopted:** `easyHold` 0.5 is Easy's default (0 for the CPU before
  it). Easy now plays the Vell about as Hard does, within 5 points in
  every cell but Lighter v Orrin on 300000 (51 against 45). Orrin over
  Terrans on Standard reads 44 and 51 on the two blocks, inside their
  spread. Not yet measured with swarms on or the swarm planner.

### 17. Swarms as part of the game, with the swarm planner

Issue #151. Swarms are on in every game (`?swarms=off` is a feature
flag), the player can plot swarm shots, and the CPU's swarm planner is
its default at both levels. Fresh seeds for `versus.js`, 400 games a
pairing; the Vell's share of decisive games below unless said.

**The planner against the CPU without it** (`versus.js 400
a=swarmPlan:1`, swarms on, seed 50000; A's wins–B's in the pairings with
Vell; the others are the same CPU on both sides):

| | Vell mirror | Terrans v Vell | Orrin v Vell |
|---|---|---|---|
| Hard, Standard | 257–142 | 199–200 | 243–157 |
| Easy, Standard | 241–158 | 211–189 | 219–181 |
| Hard, Lighter | 252–144 | 201–199 | 218–182 |
| Easy, Lighter | 249–151 | 203–197 | 223–175 |

Better in the Vell mirror by about five standard errors everywhere,
better against the Orrin, level against the Terrans: it plays the Vell
at least as well in every pairing, so its balance numbers can be
trusted. Adopted as the default.

**Balance** (`measure.js 400`, seed blocks 110000; 300000):

| | V v T | V v O | O v T | Mirrors |
|---|---|---|---|---|
| Hard, Standard 7 / 10 / 8 | 48; 48 | 55; 48 | 54; 55 | 48–54 |
| Easy, Standard | 47; 46 | 52; 44 | 44; 51 | 44–50 |
| Hard, Lighter 4 / 6 / 5 | 64; 62 | 57; 46 | 48; 45 | 47–55 |
| Easy, Lighter | 62; 63 | 56; 57 | 46; 40 | 48–51 |

- **Standard is inside 50 ± 7 in every pairing at both levels,** as
  with swarms off (Measurements 15 and 16): Vell over Orrin moves up 2
  to 7 points, the rest within the block-to-block spread.
- **Lighter:** Vell over Terrans stays 62–64 (#152, unchanged by
  swarms). Orrin over Terrans on Easy, 300000, reads 40, the same as
  before swarms (no Vell in it, so nothing here touches it); 46 on the
  other block.
- **Hard beats Easy** (`versus.js 400 cpu=easy a=level:hard seed=180000`):
  84% of decisive games on Standard (mirrors: Terrans 88, Orrin 89,
  Vell 75), 84% on Lighter (87, 86, 77).

### 18. Lighter's Vell against the Terrans: Terrans that mind the next shot less

Issue #152. After Measurements 17, Lighter's Vell beat the Terrans 62–64%
at both levels, and squads are too coarse to fix it (Measurements 15).
Browser settings, swarms on; the Vell's share of decisive games, 400 a
pairing, unless said.

**How the Vell win** (Hard, seed 110000; games won by holding all three
hexes / by wiping out the other side / at the turn limit):

| | Vell's wins | Terrans' wins |
|---|---|---|
| Lighter 5 v 6 | 245: 153 / 71 / 21 | 155: 43 / 98 / 14 |
| Standard 8 v 10 | 186: 137 / 36 / 13 | 213: 93 / 107 / 13 |
| Lighter, Vell v 4 Orrin | 217: 152 / 39 / 26 | 183: 26 / 133 / 24 |

The Vell's opening race (all three hexes held early: by turn 3 in 107
Lighter games, 78 Standard) is about the same on both forces and against
the Orrin. What differs on Lighter is the rest: the Terrans take the
hexes back half as often and are wiped out twice as often.

**How the Terrans spend and take damage** (`diag.js`, Hard, seed 110000;
shock a game):

| | Lighter | Standard |
|---|---|---|
| Terrans deal to the Vell: fire / blast | 17.5 / 8.9 (88% of the Vell's 30 points) | 30.4 / 24.2 (114% of 48) |
| Vell deal to the Terrans | 43.4 (80% of 54) | 66 (73% of 90) |
| Terran bombs a game; shock to the Vell per bomb | 10.0; 0.9 | 16.9; 1.4 |
| Bombs hitting two or more Vell | 0.7 | 2.6 |
| Vell in the air in stage 2; on a hex in stage 1 | 63%; 29% | 76%; 18% |

Each Terran launches as often on both forces; on Lighter the bombs do
less, since five Vell bunch less, stay in the air less and sit on hexes
more. Easy reads the same way.

**What was tried** (the Terrans' share against default Vell, `diag.js
400 vell terrans hard hard forces=lighter seed=50000`; 36 before):

| Terrans facing the Vell | Share |
|---|---|
| `reserveWeight` 1 / 2.4 (1.6 now) | 36 / 39 |
| `focusHexes` 2 (go for two hexes) | 39 |
| `keep` 1; `margin` 0.5; `swarmBombs` 1 | 37; 38; 36 |
| bombs valued 0.7 / 1.5 times | 37 / 33 |
| `deny` 1 / 2 / 4: ending next to a neutral hex an enemy could reach | 39 / 38 / 38 |
| `caution` 1.6 / 0.8 / 0.6 / 0.45 / 0.3 | 25 / 46 / 53 / 56 / 64 |

- **Denying the race delays it:** with `deny` 4, the Vell's wins by
  turn 2 fell from 80 to 48, and their wipe-outs rose from 71 to 85.
  Dropped, with the bomb weights.
- **`caution`** scales how much the CPU minds where it could be shot or
  bombed next stage (`threatNextTurn`, a deliberately pessimistic guess:
  every foe's biggest shot, no dodge). Against the Vell's Aim 4 every
  cell they can see looks dangerous, and the Terrans kept off the hexes.
  At 0.6 they stood on a hex in 22% of first stages (16% before),
  captured 1.80 hexes a game (1.25) and dealt 22 shock by fire (17),
  taking about as much. It isn't one stage: 0.3 in the first stage only
  gives 52, in the second only 50, in both 64.
- **The Vell already play best at caution 1.** The Vell's share,
  against Terrans at 1 / 0.6 / 0.3: Vell at 1, 64 / 47 / 36; at 0.6,
  62 / 47 / 33; at 0.3, 48 / 39 / 28.
- **Against the CPU before it** (`versus.js 400 forces=lighter
  a.terrans=caution:x`, Hard): 0.6 wins Terrans v Vell 235–165 and the
  Terran mirror 249–151, and is level against the Orrin (196–203); 0.3
  wins 254–146, 222–178 and 194–206.
- **Read with care:** 0.3 plays the Terrans against the Vell better
  still, and would put the Vell near 36. 0.6 is adopted, as Measurements
  15 adopted keep-weights: clearly better than the CPU before it, and
  level. Standard's balance leans on the same thing: at 0.6 on Standard
  the Terrans' share against the Vell goes from 50 to 65 (Hard, seed
  50000), so it stays at 1 there. If the CPU's Terrans get better
  against the Vell on Standard, the Vell will need it too.

**Adopted:** `STYLES` can change a `vs` entry for a small squad
(`small`, with `upTo` troopers or fewer: a player knows the forces). The
Terrans facing the Vell with 6 or fewer, so Lighter only, use `caution`
0.6. Against the CPU before it (`versus.js 400 forces=lighter
b=caution:1`): Terrans v Vell 235–165 on Hard, 230–170 on Easy; the other
pairings play the same.

**Balance** (`measure.js 400`, seed blocks 110000; 300000):

| | V v T | V v O | O v T | Mirrors |
|---|---|---|---|---|
| Hard, Lighter 4 / 6 / 5 | 46; 44 (64; 62) | 57; 46 | 48; 45 | 47–55 |
| Easy, Lighter | 52; 50 (62; 63) | 56; 57 | 46; 40 | 48–51 |
| Hard, Standard 7 / 10 / 8 | 48; 48 | 55; 48 | 54; 55 | 48–54 |
| Easy, Standard | 47; 46 | 52; 44 | 44; 51 | 44–50 |

- **Every faction pairing is inside 50 ± 7 on both forces at both
  levels,** but Easy Lighter Orrin over Terrans on 300000, which reads
  40, as in Measurements 15 and 17 (46 on the other block). No Vell are
  in it, so this change doesn't touch it.
- **Standard** plays as before (ten Terrans) and reproduces
  Measurements 17 exactly.
- **Hard beats Easy** (`versus.js 400 cpu=easy a=level:hard
  seed=180000`):
  83% of decisive games on Lighter (mirrors: Terrans 87, Orrin 86,
  Vell 77), 84% on Standard (88, 89, 75).

### 19. Unmirrored terrain, again: what makes a map lean

Measurements 8 was taken before the faction and CPU work of 10–18, so
the question was whether that work changed the answer. It didn't, and
the follow-up experiments say why a fair unmirrored generator is hard.
Same method as 8 (`fairness.js 240 20`: mirror matches between Hard
CPUs, Lighter, swarms on, seeds from 90000, a third of the maps for each
faction); a spread of 1.0 is chance, ±0.09 for 240 maps.

**Unmirrored terrain is still unfair, a little more than before:**

| Terrain / hexes | Spread vs chance | Lean | Maps 80/20 or worse | (In 8) |
|---|---|---|---|---|
| Mirrored / mirrored (the game) | 1.09 | 3 | 2% | 1.09, 3 |
| Unmirrored / mirrored | 3.98 | 19 | 23% | 3.37, 17 |
| Unmirrored / unmirrored | 5.29 | 23 | 35% | 4.44, 21 |
| Unmirrored / mirrored, Easy CPU | 2.34 | 13 | 10% | |

By faction (unmirrored / mirrored, Hard): Terrans 5.00, Orrin 3.27,
Vell 3.65. On Easy: 3.32, 2.17, 1.36.

**Simple features of a map don't predict its lean**
(`tools/map-features.js`). For each map, the difference between the two
sides in: cover and sight-blocking terrain in each half, cover just ahead
of each deployment zone, walking cost to the nearest cover and to the
hexes, cover on each side's approach to the hexes, and open ground in
each half that the other side's start row can see. On two sets of 240
unmirrored maps (seeds 90000 and 91000):

- The only one that holds up on both sets is sight-blocking terrain
  (forest, mountains, buildings) in your own half, at r ≈ −0.3: about
  12% of the lean, and **the side with more of it does worse**. It's
  strongest for the Terrans (r ≈ −0.4, about 20%) and weakest for the
  Vell (−0.1 to −0.3). A guess, not tested: blocking terrain in your own
  half slows a walking squad's start and hides the enemy's approach,
  and a flying squad cares less.
- All the features together, fitted on one set and scored on the other,
  explain none of the lean (0% both ways; 2–4% leave-one-out on the set
  they were fitted to).

**Nearly mirrored is nearly as bad as not mirrored** (`tools/jitter.js`).
Each map made the usual way, then every clump of terrain in side 0's
half (a connected group of non-clear cells, so a broken patch moves with
its mountains) moved up to j cells in a random direction, keeping its
shape, staying in its half, out of the deployment rows and off clear
ground only. Both sides have exactly the same terrain, cell for cell
in kind and count; the victory hexes stay mirrored. Same maps and games
as above (j=0 reproduces the mirrored row exactly):

| j | Clumps moved (cells, mean) | Spread vs chance | Lean | Maps 80/20 or worse |
|---|---|---|---|---|
| 0 | 0 | 1.09 | 3 | 2% |
| 1 | 0.7 | 2.25 | 13 | 9% |
| 2 | 1.2 | 2.55 | 14 | 13% |
| 3 | 1.7 | 2.85 | 15 | 15% |
| 5 | 2.5 | 3.11 | 16 | 16% |
| 8 | 3.3 | 2.53 | 14 | 13% |
| 1, Easy CPU | 0.7 | 1.23 | 5 | 3% |

- **Fairness isn't a dial here; it's a cliff.** Moving clumps a cell
  (most move one or none at j=1) costs most of what mirroring buys. After
  that it levels off around 13–16 points, against 19 for terrain grown
  without mirroring at all. So matching how much terrain each side has
  buys only a few points; where it sits is what matters.
- **The lean really is in the terrain** (`tools/map-pairs.js`). Turning
  each jittered map over top to bottom (`flip=1`), so the sides swap
  halves, reverses each map's lean: 92% of it at j=1, all of it at j=8.
  If the lean came from the CPU favoring a side, it wouldn't follow the
  terrain.
- **A map's lean belongs to the map and the CPU together.** The same
  mirrored map jittered two ways (j=1 and j=8) leans unrelatedly (17% in
  common), and the features above explain none of the jittered maps'
  lean either. On the j=1 maps the Easy CPU leans 5 points to Hard's 13,
  and only about 40% of Hard's lean, map by map, shows in Easy's. On
  fully unmirrored maps the two agree more (73%): big differences in
  terrain lean the same way for both, small ones depend on how the CPU
  plays them. Hard plays the same plan every game, give or take the
  dice, so a small edge comes up every game; a guess, not tested, is
  that people play a map less consistently and feel small edges less.

**What this says about the ways forward:**

- **Jittered symmetry is out** as a route to fair maps: any jitter at all
  gives most of the lean.
- **Grow, score and reject needs a score nobody has.** Cheap static
  measures of a map explain nothing of its lean, and the jitter results
  suggest the cause is fine-grained: a cell here or there, as the CPU
  plays it.
- **A curated pool of measured maps** is the one route these numbers
  leave open: grow unmirrored maps offline, play each one many times,
  and ship the seeds of the ones that measure fair. The catch is that a
  map that measured fair on a few games is partly lucky, so the pool has
  to be checked on fresh games (below). It would also have to be
  measured again whenever the generator, the rules or the CPU change,
  since the map comes from the seed, and it's fair against the CPU,
  which only partly agrees with itself across levels.

**A curated pool, tried once** (`fairness.js` with `round=` for fresh
games on the same maps and `maps=` for a list of them). 240 new
unmirrored maps (seed 93000), 100 games each, Hard; kept the ones side 0
won 45–55% of; then 100 fresh games on each kept map:

| | Maps | Spread vs chance | Lean | Outside 35–65% |
|---|---|---|---|---|
| All 240, first 100 games | 240 | 16.6 | 20 | |
| Kept, the same 100 games | 38 | | | 0 (by choice) |
| Kept, 100 fresh games | 38 | 2.22 (±0.23) | 6 | 3 |

(Kept by faction: Terrans 5 of 80, Orrin 17, Vell 16. On fresh games:
Terrans 3.41, Orrin 1.40, Vell 1.99; few maps, so rough.)

- **It mostly holds up.** The kept maps lean 6 points on fresh games,
  against 20 for maps as grown and 3 for mirrored ones. Some of what
  looked fair was luck (100 games is ±5 points on a map), but most of
  it was the map.
- **It's expensive:** about 630 games played for each map kept, 24,000
  games for 38 maps (roughly 25 minutes on four cores), before checking
  them again. A second round on the kept maps, keeping the ones that
  pass both, would tighten the pool for less than the first round cost.
- **The Terrans are the problem:** only one map in sixteen measured fair
  for them, against one in five for the others. Their games lean on
  maps more than the others' (spread 20.7 at 100 games, against 13.4
  and 16.2).
- **Mirror matches only, so far.** Every map here was measured with one
  faction on both sides. A pool for the game would need each map fair
  for the pairing being played (nine of them, each from both sides), and
  fair at both CPU levels, or at least the one being played. Not
  measured: whether a map fair for the Orrin mirror is fair for Orrin
  against the Vell.

### 20. Unmirrored terrain: what 19 measured, and what it left out

The owner wants unsymmetric maps with a typical lean of 7 points or less
and no badly skewed ones (#185). Before choosing a route, this checks
what 19's numbers are numbers *of*: 19 played one CPU (Hard) in mirror
matches only. Lighter, swarms on, seeds from 90000, 20 games a map (20
each way round for a pairing).

**Hard and Easy on the same maps** (`fairness.js 240 20 p=mirror:0 out=`,
with `cpu=easy`; `jitter.js 240 20 j=8 out=`; `rotate.js 240 20 out=`;
then `map-pairs.js` on the two files for the lean in common):

| Maps | Hard | Easy | In common |
|---|---|---|---|
| Unmirrored | 19 | 13 | 13 (73% of it) |
| Jittered, j=8 | 14 | 9 | 10 (74%) |
| Jittered, j=1 (from 19) | 13 | 5 | about 5 (40%) |
| Point-symmetric (`rotate.js`) | 14.5 | 5 | 6 (50%) |

- **Unmirrored terrain really is unfair.** Both CPUs lean on it and
  mostly on the same maps, so that part of 19 stands.
- **"A cliff, not a dial" was Hard alone.** On maps that are nearly
  symmetric, Easy leans about 5 points. For Easy it's a dial: 3, 5, 9,
  13 from mirrored to unmirrored.
- **Hard leans on maps that are fair by construction.** `rotate.js`
  turns the top half through 180 degrees instead of mirroring it, so the
  two sides have the same map but for the last cell of each odd row (the
  offset layout isn't exactly symmetric under rotation; those 12 cells
  are left clear). Side 0 wins 50% overall, and Hard still leans 14.5
  points map by map (Terrans 12, Orrin 13, Vell 17) to Easy's 5 (8, 0,
  5). A guess, not tested: Hard's tie-breaks were made mirror-symmetric
  (`reflect`), not rotation-symmetric, and it plays the same plan every
  game, so a left-right difference repeats. So some 12 points of what
  Hard reports on a near-fair map is Hard's own. Rotated maps aren't a
  candidate for the game (the owner doesn't want symmetric maps); this
  is a check on the instrument.

**The Terran CPU's caution** (#160; `fairness.js 120 20 p=mirror:0
faction=terrans ai=caution:x`):

| Caution | 1 (the mirror match's) | 0.6 | 0.3 |
|---|---|---|---|
| Terran mirror, lean | 21 | 16 | 15 |

- **About a quarter of the Terrans' lean is their caution.**
  `threatNextTurn` is all or nothing on line of sight, so one forest
  cell turns a hex from deadly to safe for a squad that minds it. At 0.6
  the Terrans lean as the others do (Orrin 17, Vell 17 on the same
  maps). That's why 19's curated pool kept so few Terran maps; it isn't
  why unmirrored maps lean.
- The same maps lean 75% the same way at 1 and 0.6, 51% at 1 and 0.3.

**A map's lean depends on who's playing it.** The same 120 unmirrored
maps, Hard: each faction's mirror match (`faction=`), and two pairings
played both ways round (`pairing=terrans,orrin`), where a map's skew is
side 0's share over both ways, so the factions' own balance cancels:

| | Lean |
|---|---|
| Terrans v Orrin | 17 (Easy 13.5; 88% in common) |
| Terrans v Vell | 12 |
| Terrans v Orrin, mirrored maps (the check) | 0 |

| The same maps in | Lean in common |
|---|---|
| Terrans v Orrin, and the Terran mirror | 90% |
| Terrans v Orrin, and the Orrin mirror | 68% |
| Terran mirror, and the Orrin mirror | 41% |
| Terrans v Vell, and the Terran mirror | 42% |
| Terrans v Vell, and the Vell mirror | none (−2%) |
| Terran mirror, and the Vell mirror | none (−5%) |
| Terrans v Orrin, and Terrans v Vell | 39% |

- **Cross-faction games lean about as much as mirror matches,** in the
  default pairing on both CPUs.
- **The walkers read a map alike; the Vell read it their own way.** A
  map that favors the bottom for the Terrans says nothing about which
  side it favors for the Vell.
- **So a pool has to be measured pairing by pairing.** 19's trial pool
  was fair in mirror matches; that doesn't carry to the other pairings.

**What this changes:**

- The route is still a pool of measured maps, now pregenerated layouts
  rather than seeds (a seed stops being the measured map when the
  generator changes), measured for each of the six pairings on both
  CPUs, with a second gate that drops any map outside 35–65% on fresh
  games.
- Two things should be settled before choosing maps with these CPUs:
  where Hard's lean on symmetric maps comes from, and whether the
  Terrans' caution (#160) changes first.
- Not tried yet: repairing a leaning map (moving a victory hex towards
  the side it disfavors) instead of throwing it away. 19 found that a
  flipped map's lean reverses, and RULES.md records 8 points from a
  flipped pair of hexes, so the lever exists; whether it's predictable
  is the question.
- The staged plan is #185.

### 21. Settling the instrument: Hard's handedness, the Terrans' caution, and a baseline

Stage 1 of #185: what the CPUs add to a map's measured lean before
choosing maps with them. Lighter, terrain `some`, swarms on, 120
unmirrored maps from seed 90000 (240 for `rotate.js`), 20 games a map
(20 each way round for a pairing). Lean is `fairness.js`'s `lean
(points)`; "in common" is `map-pairs.js` on the two saved files.

**Hard's lean on symmetric maps is its tie-breaking.** Every tie the CPU
breaks by order was made mirror-symmetric between the sides: the order
spots are listed in (`reflect` in `spots`), the direction order of its
path searches (`(6 - k) % 6`), goal ties (`reflect` in `assignGoals`),
planning troopers in id order (which is column order, for both sides),
fire and bomb targets in foe order, and the Vell's formation search. On
a mirrored map that's fair. On a rotated one it means side 0 breaks ties
towards its own left and side 1 towards its own right, and Hard, which
mostly takes its best order, does it every game. `ai=ties:1` (off by
default) breaks all of these from the CPU's own RNG instead; `tieParts`
picks which (a mask, for measuring; not measured part by part). With it
off, the CPU plays game for game as before (checked against the old code
on all three mirror matches at both levels: the same winners and turns).

| `rotate.js 240 20` | Lean | Terrans / Orrin / Vell | Spread vs chance |
|---|---|---|---|
| Hard (as 20) | 14.5 | 12 / 13 / 17 | 2.67 |
| Hard, `ai=ties:1` | 0 | 4 / 0 / 4 | 0.97 |

- All of it. With ties broken at random, Hard on point-symmetric maps
  is at chance (a spread of 1.0 is chance, ±0.09 for 240 maps).
- Hard still takes a clearly better order every time (`margin`); only
  orders it scores exactly the same are chosen at random. Exact ties are
  common on open or symmetric ground, where the same threat and cover
  numbers come out for many cells.
- A guess, not measured: Easy's 5 points on these maps is the same
  thing, diluted by its picking among its top six.

**On unmirrored maps it matters only where the Vell play.**
The same 120 maps with Hard at `ties:1`
(`fairness.js 120 20 p=mirror:0 ai=ties:1 faction=` / `pairing=`):

| Hard | Default | `ties:1` | Same lean in both |
|---|---|---|---|
| Terran mirror | 21 | 21 | 93% |
| Orrin mirror | 17 | 17 | 97% |
| Vell mirror | 17 | 8 | 65% |
| Terrans v Orrin | 17 | 16 | 96% |
| Terrans v Vell | 12 | 9 | 83% |
| Orrin v Vell | 14 | 11 | 92% |

- For the walkers, the lean of an unmirrored map is the terrain, not
  Hard's handedness. Handedness worth 12–13 points on a symmetric map
  adds nothing measurable here. A guess: a lean is a sum of small edges,
  and on terrain that differs everywhere, which way a tie falls is one
  more small edge pointing whichever way the terrain already does.
- Where the Vell play, some of it is Hard's: 3 points in each pairing
  with them, and half the Vell mirror's lean, as the low Hard/Easy
  agreement below already suggested. The Vell make the most
  tie-bound choices (paths through the air at one point a step, swarm
  formations ranked by whole cells).

**The Terrans' caution (#160) matters to the Terran mirror only**
(`fairness.js 120 20 p=mirror:0 faction=terrans ai.terrans=caution:0.6`;
for pairings, `pairing=… ai.terrans=caution:x`, new in `fairness.js`,
sets it for whichever side plays the Terrans). Lighter's Terrans already
play the Vell at 0.6 (`STYLES`), so for Terrans v Vell the comparison is
with `caution:1`. Hard:

| | Caution 1 | Caution 0.6 | Same lean in both | Terrans won (1 / 0.6) |
|---|---|---|---|---|
| Terran mirror | 21 | 16 | 75% | |
| Terrans v Orrin | 17 | 16 | 96% | 53% / 54% |
| Terrans v Vell | 13 | 12 (the default) | 88% | 40% / 55% |

- The Orrin mirror, the Vell mirror and Orrin v Vell have no Terrans,
  so caution can't change them.
- In cross-faction games caution moves the balance (Terrans v Vell, 40%
  to 55%, as in 18) but hardly the lean, and the same maps lean the same
  way. A pool curated before #160 lands would mostly hold for the
  pairings; the Terran mirror would need re-measuring.

**Baseline: typical lean for the six pairings**
(`fairness.js 120 20 p=mirror:0 faction=<f>` or `pairing=<a>,<b>`;
`cpu=easy` for Easy):

| Pairing | Hard | Easy | In common | First faction won (Hard / Easy) |
|---|---|---|---|---|
| Terran mirror | 21 | 17 | 18 (88%) | |
| Orrin mirror | 17 | 13 | 11 (58%) | |
| Vell mirror | 17 | 10 | 9 (45%) | |
| Terrans v Orrin | 17 | 14 | 14 (88%) | 53% / 58% |
| Terrans v Vell | 12 | 9 | 10 (83%) | 55% / 52% |
| Orrin v Vell | 14 | 10 | 11 (86%) | 54% / 52% |

- Every cell is two to three times the 7-point target, so no pairing is
  an easy place to start.
- Hard leans 3–7 points more than Easy everywhere.
- Where walkers are involved the two levels agree on which maps lean
  (83–88%), so a map kept on Hard there will mostly pass on Easy. The
  Orrin and Vell mirrors agree less; for the Vell mirror that's Hard's
  handedness (above).
- How many maps would pass all twelve cells at once, from these
  results: 16 of the 120 are within 30–70% everywhere (at 20 or 40
  games a cell, so partly luck), and the Terran mirror on Hard is the
  first cell to fail on about half of the rest.
- Easy's Terrans beat the Orrin 58%, outside 50 ± 7. That's faction
  balance, not maps (the both-ways method takes it out of each map's
  lean); noted, not followed up.

**Strength and balance with `ties:1`** (`versus.js 400 a=ties:1`, and
with `cpu=easy`; `measure.js 400` with and without `ai=ties:1`):

| `ties:1` against the CPU as it is | Hard | Easy |
|---|---|---|
| Terran mirror | 174–224 | 178–220 |
| Orrin mirror | 174–225 | 180–219 |
| Vell mirror | 197–202 | 187–211 |
| Terrans v Orrin | 196–204 | 220–180 |
| Terrans v Vell | 220–179 | 185–214 |
| Orrin v Vell | 191–207 | 218–182 |
| All | 1152–1241 (−89, one standard error 49) | 1168–1226 (−58) |

- **It plays a little worse**, in the walkers' mirror matches most
  (about 2.5 standard errors each on Hard). Not followed up: which of the
  four kinds of tie costs it (`tieParts`), or why. A guess: some of the
  orderings do a job besides breaking ties, such as troopers planned in
  column order not getting in each other's way, or one direction order
  keeping a trooper's path the same from turn to turn.
- **Faction balance doesn't move** beyond chance (`measure.js`, ±5):
  first faction's share with and without, Orrin v Terrans 43% / 45%,
  Terrans v Vell 55% / 51%, Orrin v Vell 51% / 47%; mirrors 52, 47, 51
  against 53, 47, 53.

**Left for the owner:** whether Hard should break ties at random (it
removes all of its lean on symmetric maps, half of the Vell mirror's
and 3 points of the Vell pairings' on unmirrored ones, and plays a
little worse as it stands; whatever is chosen should be in before maps
are chosen with it), and whether #160 lands before the pool is built (by
these numbers it matters to the Terran mirror's pool only).

### 22. Squad points: what an android and a heavy cost

Prices for building a squad from a budget (RULES.md, Squad points; the
prices are `UNIT_COST` in `src/costs.js`). Terran regular = 10. All on the
browser's settings (Hard, swarms on, command on, the "some" terrain), 100
games a pair unless it says otherwise, half from each side of the map.
Androids are `android0`/`android1` (RULES.md, Androids), off by default.

**The slope.** How much one trooper is worth, in mirror matches
(`tools/forces.js`, 120 games a cell, sim defaults: command and swarms
off, except the second Vell column). The bigger squad's win rate above 50:

| Squads | Terrans | Orrin | Vell | Vell, swarms |
|---|---|---|---|---|
| 3 v 4 | +35 | +38 | | |
| 4 v 5 | +34 | +35 | +40 | +35 |
| 5 v 6 | +26 | +30 | +28 | +23 |
| 6 v 7 | +24 | +27 | +24 | +23 |
| 7 v 8 | | | +28 | +18 |

About 1.5 points of win rate for each 1% of a squad's strength, the same in
every faction within the noise (±9 a cell). Games get much shorter as the
gap grows (about 8 turns equal, 3 turns at 3 v 7). Two extra troopers are
worth 32–43 points, so the second adds much less than the first.

**The ruler.** `tools/heavy.js` puts n − k regulars and k androids (or
heavies) against the usual opposing squad, beside squads of n − 1 to n + 2
regulars, and reads off where the special squad falls. 400 games a squad,
Lighter. Each android in regulars of its faction, against Terrans, Orrin
and Vell (k = 2, ±0.08):

| | v Terrans | v Orrin | v Vell | Mean |
|---|---|---|---|---|
| Terrans | 0.86 | 0.80 | 0.96 | **0.87** |
| Orrin | 0.91 | 0.86 | 0.95 | **0.91** |
| Vell | 0.73 | 0.89 | 0.77 | **0.80** |

And one heavy (k = 1, ±0.15): Terrans 2.38, 2.83 and 2.61 (mean **2.6**),
Orrin 1.93, 1.85 and 1.41 (mean **1.7**). The original's unit cost chart
prices a heavy section at about 2.5 times the squad average per head, and
List's STV (standard plus Efficiency) at 1.14; the Terran number is near
the chart. With more heavies (Terrans, k = 2, 3, 4) the squads won 92, 96
and 98% against Terrans (the ruler's top, 8 regulars, 91%), so past the
second they only give lower bounds (> 1.78 and > 1.61 each); the second
heavy was worth about 2.0.

**Why a heavy shoots so much better.** Rule 9.5 doubles Efficiency in the
attack strength, and our `fireAim` does the same (overwatch included; a
heavy's jam is plain, as in the original). The fire table climbs steeply
to +9, so doubling attack is more than doubling damage where the target
has defence (mean shock per shot, Terran regular against heavy):

| Target's defence | 3 points, regular | 3 points, heavy | 6 points, regular | 6 points, heavy |
|---|---|---|---|---|
| 2 | 5.4 | 9.4 | 9.4 | 9.4 |
| 6 | 0.0 | 7.1 | 7.1 | 9.4 |
| 10 | 0.0 | 2.6 | 2.6 | 9.4 |
| 12 | 0.0 | 0.0 | 0.0 | 9.4 |

A heavy gets a regular's shot for half the points, and still hits through
cover and jam that blank a regular. A Terran heavy dealt 21 shock a game in
direct fire, a regular 4.7 and an Orrin regular 9.5.

**The ruler was wrong.** `tools/roster.js` plays every roster a budget
buys, at equal cost, against every other (rows are rosters; R regular, H
heavy, A android). At the ruler's prices (android 9, heavy 26), mean
share against the field:

| 100 points | Mean | 60 points | Mean |
|---|---|---|---|
| 10R | 64 | 6R | 64 |
| 5R+5A | 55 | 3R+3A | 54 |
| 7R+1H | 52 | 3R+1H | 35 |
| 2R+3H | 21 | 2R+1H+1A | 33 |

All regulars was best and every extra android or heavy cost win rate, so
the ruler's 2.6 and 0.87 overstated both. A trooper's worth depends on the
squad around it, so a worth read off one squad doesn't carry to another. At android 7 and heavy 15 it flipped (10R fell to 21%, 2R+3H+5A rose
to 72%). Searching the Terran prices at 60 points, over android 7, 8, 9
and heavy 15, 18, 21, 24 (spread = best roster's mean minus worst's; flagged =
rosters three standard errors from 50):

| Android | Heavy 15 | 18 | 21 | 24 |
|---|---|---|---|---|
| 7 | 46 / 4 | 33 / 5 | 41 / 4 | 59 / 2 |
| 8 | 28 / 5 | 31 / 3 | 30 / 3 | 50 / 3 |
| **9** | 19 / 4 | **10 / 0** | **12 / 0** | 41 / 3 |

At 100 points with android 9 and heavy 20, 12 of 14 rosters landed at
48–56%. Squads of 4 heavies in 6 (2R+4H, 1R+4H+1A) were weak, at 35–36%, and
8R+1H and 6R+2H ran a little strong (55–56%). So heavy 21 and a cap.

The committed prices (android 9, heavy 21), checked at both budgets: nothing
flagged. At 100 points ten rosters averaged 47–54% (10R 50, the best
7R+1H+1A at 54); at 60 seven averaged 44–56% (6R 56, 3R+1H+1A 55,
1R+1H+3A 44). Four heavies no longer fit a budget of 100 with a regular
beside them (4 × 21 = 84, plus a regular and a leader's share), and three
don't fit 60. Against 7 Orrin at 100 (60 games a roster, ±6), the Terran
rosters ran from 45% (10R) to 65% (7R+1H+1A), and the ones with two or three
heavies and androids from 57 to 62%. So the prices make the Terran
rosters even with each other, not with the Orrin: a Terran who picks a roster
after seeing an Orrin squad has an edge the Orrin don't, about 10–20 points
at the best roster.

**The Vell android.** An all-regular Vell squad against Vell rosters with
androids swapped in, at equal bodies (android priced like a regular, 12;
8 bodies each; mean share): 8R 71, 7R+1A 69, 6R+2A 58, 5R+3A 55, 4R+4A 46,
3R+5A 41, 2R+6A 39, 1R+7A 38, 0R+8A 33. Each android costs about 5 points
(no swarm, Recovery 0). At 11, 8R beat 0R+9A and 1R+8A (65 to 41–45). At
10 an all-android squad of 10 matched 8 regulars (57 and 61) and the mixed
rosters were weakest (41–46). With swarms off all-android was 73% and 8R 28%
(the Vell regular's edge is the swarm). The break-even is about 10, a 17%
discount. The jump from 9 bodies to 10 is worth most of the gap in the
middle, but not obviously all of it.

**The Terrans against 7 Orrin** (100 points, 60 games a roster, at the
ruler's prices): every Terran roster lost (47% at best, for 8R+2A; 45% for
10R), and the ones with two or three heavies lost badly (12–28%), as the
forces table says.

**Left for the owner.**

- Heavy at 21 (the search says 18–21), and a cap on heavies per squad
  (about three).
- Whether the Vell offer androids at 10, or regulars only, as the Orrin do.
- A cap on squad size, for plotting on a phone and because bodies are worth
  so much (a roster of 13 troopers appeared at android 7).
- Whether leaders should cost something.
- The Terrans' roles beat the Orrin's regulars by 10–20 points at the best
  roster. Either offer the Orrin their heavy (24 from the ruler, never
  round-robined), or price the Terran roles from the Orrin matchup, or
  accept it as the Terrans' reward for choosing.
- The CPU doesn't know an android never heals. These prices are partly a
  measure of that, and need checking against human play.
- The ruler (`heavy.js role=`) stays for finding where a role falls on a
  scale of regulars, but it can't price one: use `roster.js`.

### 23. The baselines with swarms on, and what swarms are worth

Issue #232, after the sim's default became `swarm: 1`. The `measure.js`
and `forces.js` runs and the Hard `fairness.js` runs were made twice on the
same seeds, as the game plays and with swarms off (`p=swarm:0`; `swarm=0`
in `forces.js`), so the difference is what swarms do and not anything else
that changed since. The Easy `fairness.js` runs are swarms on only.

**The browser baselines reproduce exactly.** `measure.js 400` on both seed
blocks (110000; 300000), Hard and Easy, Lighter and Standard, gives the
table in Measurements 18 to the point, every pairing and the mirrors.
`fairness.js 120 20 p=mirror:0` for the three pairings with the Vell gives
Measurements 21's baseline to the point: Hard 17 / 12 / 14 (Vell mirror,
Terrans v Vell, Orrin v Vell; Terrans won 55%, Orrin 54%), Easy 10 / 9 / 10
(52%, 52%). Those tools went through `paramsFor`, which already played
swarms on, so nothing they measured was swarms off. #240 (which retired
the `swarms=off` switch) changed nothing in the game.

**What swarms are worth** (`measure.js 400`, the Vell's share with swarms
on minus with swarms off, in points, seed blocks 110000; 300000; each
share is about ±5, and the noise of the paired difference wasn't worked
out; the mirror column is side 0's share, on / off):

| | V v T | V v O | Vell mirror (side 0) |
|---|---|---|---|
| Hard, Lighter 4 / 6 / 5 | −2; −3 | +4; +1 | 55 / 51; 47 / 49 |
| Easy, Lighter | 0; −1 | +3; +6 | 51 / 55; 51 / 53 |
| Hard, Standard 7 / 10 / 8 | +2; −2 | +7; +2 | 51 / 51; 53 / 51 |
| Easy, Standard | 0; +2 | +8; 0 | 44 / 47; 50 / 52 |

- Swarms help the Vell against the Orrin by 0 to 8 points (4 on average)
  and make no measurable difference against the Terrans, at both levels
  on both forces, as Measurements 17 saw against swarms-off figures from
  15 and 16 (Vell over Orrin up 2 to 7). RULES.md had said swarms cost
  the Vell against the Terrans; on this CPU they don't.
- Swarms don't change the walkers' pairings (Orrin v Terrans is the same
  game either way), and the mirrors' shares stay fair.
- **The Vell mirror plays differently, though.** On Hard Standard, swarms
  on / off: draws 11 / 1 and 13 / 1 (of 400), games at the turn limit 15 /
  6% and 22 / 9%, 6.8 / 5.2 and 7.2 / 5.3 turns. Hard Lighter: draws 8 / 2
  and 5 / 3, 6.0 / 5.2 and 6.1 / 5.7 turns. On Easy it goes the other way:
  more games end in a wipe-out (Standard 51 / 33% and 45 / 37%, Lighter
  59 / 49% and 58 / 51%), 0.3–0.4 of a turn sooner on Standard and in
  about the same time on Lighter. The pairings with the Vell mostly run a
  little longer (12 of the 16 cells, 2 the same, 2 shorter; Hard Standard
  Orrin v Vell, 4.9 and 5.3 against 4.7 turns). A guess, not measured: Hard's swarms, each member
  defending with the three's jam, are hard to kill in the air, and two
  of them stand each other off.

**Map lean** (`fairness.js 120 20 p=mirror:0`, Hard, swarms on / off):
Vell mirror 17 / 20, Terrans v Vell 12 / 12 (Terrans won 55% / 57%), Orrin
v Vell 14 / 14 (Orrin won 54% / 57%). Swarms seem to take a little off the
Vell mirror's lean (spread vs chance 3.34 / 4.23, maps 80/20 or worse 20 /
27%; `fairness.js` gives no noise figure for the lean) and none off the
pairings'.

**`forces.js`** (raw sim defaults, which aren't the browser's: command
off, fixed seeds from 9000; 150 games each way, about ±6). Before this
change it played swarms off. The first-named faction's share of decisive
games, swarms on / off:

| | 4 | 6 | 8 |
|---|---|---|---|
| 4 Vell v Terrans | 70 / 72 | 15 / 18 | 9 / 11 |
| 6 Vell v Terrans | 98 / 97 | 67 / 69 | 38 / 46 |
| 8 Vell v Terrans | 100 / 100 | 92 / 91 | 79 / 75 |
| 4 Orrin v Vell | 79 / 81 | 30 / 34 | 8 / 9 |
| 6 Orrin v Vell | 98 / 98 | 68 / 73 | 29 / 43 |
| 8 Orrin v Vell | 98 / 98 | 91 / 88 | 66 / 68 |

- The one move well past the noise is 6 Orrin against 8 Vell, 43 to 29.
  6 Vell against 8 Terrans moves 8 the other way (46 to 38), and the other
  8-Vell cells move 4 or less, so this doesn't show swarms mattering more
  with more Vell.
- RULES.md's 1977-table force figures (6 / 8 / 8 at 53, 70, 55 and
  4 / 6 / 6 at 38, 68, 54) were made under earlier rules (before the Vell
  started in the air, Measurements 12) and an earlier CPU, and before
  the Vell had swarms (RULES.md says so in the same bullet). The comparable
  cells here, swarms off: Vell v Terrans 75 (was 70) at 8 a side and 69
  (68) at 6; Orrin v Vell 43 (55) for 6 against 8 and 34 (54) for 4
  against 6. They're history twice over, and the forces in play are the
  ones `measure.js` checks.

**Mixed Vell squads** (Measurements 22: a few regulars with androids
played worse than either alone). None of these runs field androids, so
they don't test it. A guess, not measured: an android never swarms, and
Measurements 22's rosters were the Vell mirror, where swarms were worth
far more (at price 10, all-android 73% and 8 regulars 28% with swarms
off, against 57 and 61 with them on), so a mixed squad with too few regulars to make triangles has
neither the swarm nor the extra bodies. `roster.js` can't turn swarms off
(it takes no `p=`), so checking it needs that first.

### 24. The curated map pool the game deals

The game deals one of 66 unmirrored maps (`src/pool.js`, RULES.md, Map).
They are the maps `tools/curate.js` kept in #185's search, less nine that
a fresh replay showed skewed. `?mirrored=1` deals random
mirror-image maps.

**What was measured.** `curate.js` grew unmirrored maps (`mirror:0`, every
other parameter at its default, so the victory hexes stay mirrored) and
played each in all six pairings on Hard and Easy, 200 games a cell, keeping
the 75 where side 0 won 40–60% in every cell. All of it at lighter forces,
terrain `some`, swarms on. Nothing was measured at standard forces or at
open or dense terrain. Forces don't change a map, so standard forces play
the measured maps with squads nobody measured; open and dense terrain grow
a different map from the same seed, one nobody measured. The pool is the
same for every setting anyway.

**It is fairer than random maps, not fair.** `curate.js check=1` replayed
the 75 on 100 fresh games a cell (numbered clear of the gates' games):

| | Lean (points), 75 maps |
|---|---|
| Hard mirrors, Terrans / Orrin / Vell | 13 / 11 / 12 |
| Easy mirrors, Terrans / Orrin / Vell | 11 / 8 / 6 |
| Pairings, Hard | 8–10 |
| Pairings, Easy | 4–7 |

Most cells miss #185's bar of 7. Part of that is selection: a map kept on
the games that picked it regresses on fresh ones. Cell for cell it is
still better than maps as grown (the baseline in 21): the Terran mirror on Hard leans
13 against 21, the Orrin and Vell mirrors 11 and 12 against 17, and Easy's
pairings 4–7 against 9–14. Thirty-five of the 450 map-and-pairing shares
(both levels together) fell outside 35–65%. Nine maps are left out
(`EXCLUDE` in `tools/make-pool.js`): six with a share beyond 75% or below
25% in some pairing (102766, 104126, 102744, 102817, 104694, 102859), and
three near that (103762 at 75%, 104094 at 73%, 103800 at 30%).

**One map, many games.** Each browser game deals a dice seed apart from the map
seed (`dice` in the params, the deal and the save), and in the browser
the CPU's seed comes from it, so the same pool map plays out differently
each time. The map itself comes from the map seed alone.

**Keeping it true.** The pool is measured against this generator, these
rules and these CPUs. Change any of them and measure again into a new
results file, because `curate.js` skips every seed already in its `out`:
`node star-troopers/tools/curate.js out=new.jsonl keep=N`, then `... out=new.jsonl
check=1`, then replace `EXCLUDE` in `tools/make-pool.js` with the seeds that
check shows skewed (a new search numbers its maps from the same seed, so
the old list means nothing) and run `node star-troopers/tools/make-pool.js
new.jsonl` to rewrite `src/pool.js`. If only a CPU changed, `check=1` on
the existing results file re-measures the kept maps (the pool and the nine
left out) without a search. The results file, `tools/pool.jsonl` (9,204
maps from the first search), is not in the repo.

## Names and ranks

Presentation only; `src/names.js` holds the lists and nothing in the sim
reads them. A trooper's name comes from its faction, side and place in the
squad, so both devices show the same one and nothing extra goes over the
wire. The sources give no ground-force ranks and no L'Chal-Dah names, so
what follows is our own reading of the setting:

- **Terrans:** a surname, with Sgt. or Lt. for a leader and Pvt. or Spc.
  for the rest (both ranks in a slot are used, by place in the squad).
- **Orrin:** a short hyphenated name, with Provost for a leader and
  Guardian for the rest. Invented, as are the names.
- **Vell:** a serial (digit, letter, digit, e.g. `Vell 3A7`) and no rank.
  The Rame have no leaders and no individual identity (StarSoldier 16.22).
- In a mirror match the second side starts halfway down the list, so the
  squads share as few names as the list allows. Names are unique inside a
  squad, and the Vell never share a serial.
- The roster chips show only the trooper's number. The selection bar shows
  the rank and name in the side's color, with a star: gold for a leader,
  silver under command, dark gray with an outline out of command.

## After this

**A better pool** (#185). The game deals 66 measured maps (24). Terrain
grown at random over the whole field leans 13–19 points (8, 19, 20), no
simple feature of a map predicts it, and a map's lean depends on the
factions playing it; the pool still leans 4–13 on fresh games, mostly
over #185's bar. A second round on the pool's maps, or a bigger search
with a stricter keep band, would tighten it. Then the Vell CPU (12: what's left of the balance is how it plays them),
and swarms the original's way (#100), then shared cells (rebased, with the
standoff it found on shared victory hexes fixed), then High Altitude and
craters. The review against the 1977 Rules of Play turned up more:
#76, #78–#82.

## Art

The board is pixel art in the style of early 16-bit strategy games, not
the plain look of the original's map and counters. The chits were an
homage, but they said "board game", and this isn't one.

- **Hexes are 24 pixels wide** (`pixgeom.js`): 27 tall, rows every 21,
  sloped edges at 2:1 so neighbours tile exactly. That's within about 1%
  of a true hex. The board is drawn at that size and scaled up by a whole
  number of device pixels with smoothing off, so zoom moves in steps
  rather than smoothly (a pinch steps when it passes halfway). On a 3×
  phone the whole board fits at 2× and the opening view is 5×.
- **Five worlds** (dusk, red planet, ice, moon, earth) are the same sprites in
  different palettes, picked from the seed. Earth is the green one: muted
  grass, with forest darker and bluer than the ground so the two separate
  by brightness (checked in grayscale), warm earth for broken ground and
  craters, and warm gray rock. Red troopers lose contrast on it for
  red-green colorblind players (checked with an approximate simulation),
  which the figures' light outlines only partly make up for. The moon also swaps what
  stands on terrain: faceted crystals for forest, thinned out (a third of
  the spots left empty), one large crater to each broken hex instead of
  rocks, and its lakes are pale ice with dark cracks. It's art only; the
  rules are the same everywhere.
- **Terrain is bare:** no fill under forest, hills or broken ground, just
  the features packed densely, with the ground a shade darker under each
  patch so its edge can be found. Water is the exception.
- **Figures** are 16×21, so they overhang the hex above. Each has a dark
  outline and a second, light one in its team's colour: the terrain uses
  dark outlines too, and without the light one a figure vanished against
  forest. Leaders wear gold shoulder pads. The Vell are amoebas with
  plasma rifles, after the Rame. A hurt trooper has a bar under its feet,
  green to yellow to red; no bar means unhurt. A bar reads in a glance
  and, shown only when hurt, keeps the opening board clean.
- **Figures have a little life** while you plot: jetpack flames flicker
  between two frames and each Vell's dome leans a pixel either way, out
  of step with its neighbours. Like the beacons, they hold still during
  playback, so the only motion then is what the stage is doing. A walking
  bob was tried and dropped: figures only walk during playback.
- **Swarms** of two or three Vell in one hex are drawn as that many
  half-size Vell on one base, rather than one figure and a "×3". Three
  overlapping full-size ones merged into a blob. Nobody stacks now (#100), so this is
  unused; `render.js` still has it.
- **Victory hexes** are landing pads with a beacon whose lights climb and
  flare, and whose ring of dashes turns, about every 1.3 s, so they stand
  out. The lights are white while no one holds the hex and the holder's
  colour once someone does (an outline round the hex did this first, and
  was too thin to see; cyan for unowned was too close to the blue side).
  It holds still during playback, and browsers stop it when the page is
  hidden. When a hex changes hands (#115), its beacon takes the new
  colour at the moment playback shows that capture, not when the beat
  starts, and flares for about half a second: white for a frame (so a
  recapture straight from red to blue still breaks cleanly), then every
  light on in the new holder's colour, a ring spreading out from the pad
  and a short column of light. Only a trooper on the ground takes a hex,
  so a figure always stands on the beacon then and covers most of it; the
  flare was drawn to show round the figure and above its head, under the
  callout. It plays even though the beacons otherwise hold still: it's an
  event, not a loop.
- **Playback effects** are pixel art too. A shot is a muzzle flash and a
  one-pixel beam that pulses with white, cyan for the blue side and orange
  for the red (near each side's hue but not the figure's own colour;
  overwatch looks the same). The shooter turns to face its target first,
  since figures otherwise always face the enemy's half. A hit flashes the
  target white twice; a miss is the beam at half strength, passing beside
  the target and on past it. A bomb is a blinking shell with a spark
  trail, then a four-frame boom where it lands, smaller ones in the hexes
  round it a beat later (so the whole blast shows), and smoke that drifts
  up and dithers away. Each faded frame of smoke is painted once and
  cached (#116), with its dither anchored to the puff rather than the
  board. With the CPU throttled 4× and the canvas flushed every frame,
  three blasts' smoke went from about 1.7 ms a frame to about 0.3. The
  beams, drawn pixel by pixel, are the bigger cost: four long ones add
  about 10 ms.
- **The fallen** kneel and lie down, and stay where they fell until a
  trooper on the ground walks into or through that hex or lands in it
  (flying over leaves them). `bodiesAfter` in `playback.js` works this
  out from each stage's events, so a replay shows them too. If several
  fell in one hex, the last is drawn.
- **Following the action** (#113). Two things made a stage hard to follow:
  every shot in a beat started at once, so four or five beams and their
  callouts landed together, and the view never moved, so at the opening
  zoom many hits landed off screen. Shots now go off 120 ms apart in the
  order the sim lists them (closer with many, spreading over 720 ms at
  most), and a trooper downed falls only after its own shots in the beat
  have landed, since the fire is simultaneous. For the view, scrolling to
  each beat, arrows at the screen edge, and both were mocked from real
  playbacks; scrolling to fit a whole beat still lost hits when the fire
  was spread across the board, and the arrows added little once every hit
  was on screen. What was kept: each beat's shots (bombs, captures) are put
  in groups that each fit on one screen, taken greedily in sim order
  (`clusterItems` and `beatPlan` in `playback.js`), and the camera glides
  (300 ms) to each group that isn't in view and plays it before moving on.
  Most beats are one group and nothing moves; zoomed out, nothing ever
  does. The whole stage is planned when playback starts, so its length is
  known (the online turn clock waits for it). Afterwards the view glides
  back to where the player had it. Dragging or zooming during playback
  stops the following for the rest of the stage. A shot too long for one
  screen is centred on its target, and its beam comes in from the edge.
  The cost is time: a fight on four fronts made one test stage about 4 s
  longer.
- **The replay** (#295). `replay.js` works out every stage when the replay
  opens, from the starting params and both sides' orders, so going to a
  stage only puts it in `show`, and the finished game is never touched. In
  12 hard CPU-vs-CPU games the stages took 44 to 110 s to play at the game's
  own speed, too long to sit through; at twice that, with a second of orders
  before each stage, they take roughly half a minute to a minute and a
  quarter. Quiet
  stages aren't skipped: there were 1 to 4 a game, 3 to 5 s in all. It shows
  the whole board, so the camera never moves and both squads can be followed
  at once. Playback and its effects run on the replay's own clock, which is
  what makes pausing and the speed work.
- **The opening drop.** A new game opens on the whole board, and both
  sides drop in from orbit, back rows first, 70 ms apart: each trooper
  falls from well above its hex through the dark beyond the board's edge,
  dithering in, with a streak above it while it's fast, its shadow
  growing on the hex, and its jets lit for the last stretch as it slows.
  Walkers kick up dust; the Vell stop at flying height. Then the view
  zooms in to the player's squad and plotting starts, about 3 s in all
  (the owner's pick). A tap skips it, and
  the bar says nothing meanwhile. It plays for a new game and online
  once the deal arrives, both devices alike, not for a restored save.
  The whole board is shown at its exact fit, not the largest whole zoom
  step: on a 2× phone that step is 1×, half the screen's width, with
  figures too small to follow. The uneven pixels of a fit between steps
  last only the drop, and the zoom in is smooth through the steps for
  the same reason (zooming a step at a time was mocked side by side and
  looked jerky). Falling troopers are drawn on a layer of their own with
  room above the board, since on the board canvas the far side's back
  row was cut off at its edge and appeared out of nowhere. Copying that
  whole layer to the screen each frame cost about 12 ms with the CPU
  throttled 4×; copying just each trooper's patch brings the drop to
  about playback's cost (`render-shots.cjs perf`). Tests skip it with
  `?drop=off`.
- **Reduced motion** (#114). With the system's setting on, the board's
  loops (beacons, flames, the Vell's wobble) hold still all the time, as
  they do in playback, and playback keeps what it shows but not how it
  moves: a hit blinks white once, a little longer, instead of twice; the
  beam doesn't pulse; the shell doesn't blink; smoke thins without
  drifting; callouts appear in place and stack in steps; the camera jumps
  to each group instead of gliding, then waits as long as the glide
  would have taken; and a capture's flare is its ring and column held,
  without the white or the spreading. There's no opening drop: the
  game opens on the squad, as it did before. Troopers still move: that's the
  stage. Flying and landed, owned and unowned, are shapes and colours, so
  they read the same. The stylesheet has no transitions or animations.
- **Plotted orders** are heavy: a move is a two-pixel line with a dark
  outline and a shadow, ending in a dashed ring of the same weight; a
  move that takes off or lands gets a pixel arrow; a fire order is a
  dashed line drawn the same way. The thin lines vanished over crags.
- **Beyond the board** stays flat near-black. A starfield in each world's
  colours was built and dropped: copying it to the screen every frame cost
  a slow device more than it was worth (measured with Chromium's CPU
  throttled 4×, it put the zoomed-out view about 7 ms a frame over the
  old renderer).
- Text (order numbers, playback callouts) is drawn over the board at
  screen resolution, where it can be read, not in pixels. A pixel font
  matched the art when zoomed in but was 3 CSS px tall zoomed out.
  Labels for plotting sit in dark boxes, which keep small symbols
  readable on busy ground; playback callouts have no box, just an outline
  and a drop shadow, and rise from above the figure's head as they fade.
  Several on one hex stack: each newer one pushes the older ones up a
  line, since with staggered shots fixed lines drifted into each other.
- Everything was drawn for this game, as character grids in
  `sprites.js`; no asset packs.
- To look at an art change, `tools/render-shots.cjs` draws fixed scenes
  (shots, a miss, a kill, a busy fire beat, bombs, beacons, captures, plotting, the opening drop, figures) with the real
  renderer at set moments in any world, flipped too, and with reduced
  motion (`reduced`); `perf` times `draw()` with the CPU throttled.
