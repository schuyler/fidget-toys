# Star Troopers: terrain and flight (design)

The next change to Star Troopers: the original StarSoldier's terrain types,
a bigger map with terrain in big clumps, and troopers that fly at Nap of
Earth. It's one PR, because neither half works alone. The original's
walking costs (forest 3, city 6) only make sense when soldiers can fly
over them, and flying only matters when terrain makes walking slow and
hides people.

This is a plan, not rules yet. When it's built, what became rules moves
into `RULES.md` (and the How to play card), and this file keeps the
reasoning and the measurements.

Decided with the owner. The reasons are summarised under each point;
rule numbers are the 1977 rulebook's.

## What stays as it is

- **Damage is flat with distance, on purpose.** Range adds +1 defence per
  10 cells or part of 10 (rule 9.62), so on today's map a shot at 15 cells
  hurts as much as one at 2. That fits the setting: if you can see it,
  you can hit it. Protection comes from terrain, moving and dodge, as in
  the original. Don't bring back the draft formula's +1 per 2 cells.
- **One trooper per cell, at either height,** and a flyer can't pass over
  someone. It's today's rule and no worse than now. Rules per height would
  only be thrown away by the shared-cells change, which comes after this
  one (it's saved on `claude/star-troopers-shared-cells`, with its own
  notes in that branch's `RULES.md`).
- **Mirrored maps** (top to bottom) for Meeting, for now. Whether flight
  lets us loosen that is measured afterwards (see Measuring).
- **No faction rebalancing in this PR.** The Vell are currently weak
  (Terrans beat them 81% on Lighter, see `RULES.md`), but flight is their
  missing strength, so the forces table (`FORCES` in `settings.js`) is
  re-measured with `tools/forces.js` after this lands, not before.

## Terrain

The original's types (rule 12.6), replacing ours:

| Type | Terrain value (defence) | Walking cost | Blocks sight |
|---|---|---|---|
| Clear | 1 | 1 | no |
| Broken | 2 | 2 | no |
| Forest | 3 | 3 | if either end is on the ground |
| Mountain | 6 | 6 | always (at our two heights) |
| Urban | 6 | 6 | always |
| Lake | 2 on the ground, 1 flying | 2 | no |

- Walking costs the terrain value (rule 8.11). Blasts already spread by
  these costs (rule 10.3, `blastCells`).
- **Sight works both ways.** The original states line of fire from the
  firer's height only (rules 9.11–9.13). Here a cell blocks a line if it
  blocks for the lower of the two ends, so if A can see B, B can see A:
  forest blocks unless both ends are flying; mountain and urban always
  block.
- **Rock and high ground go.** Nothing in the original is impassable, and
  height belongs to the trooper now. Ruins become broken ground, brush
  becomes forest, buildings become urban.
- Victory hexes are urban, so walking into one costs a whole stage: the
  way in is to fly and land.
- Lakes follow rules 12.5 and 12.42 for defence; the lake's line-of-fire
  quirks and craters (rule 10.36) are left for later.
- Art: the forest, broken (from ruins) and mountain (from rock and high
  ground) pictures exist in `art/terrain/`; lakes and the urban look need
  drawing.

### The generator

The original map, measured by counting colours in a photo of it (rough:
about a quarter of the pixels were hex lines and labels, and the lakes
are surely undercounted): about **68% clear, 15% forest, 10% urban, 6%
mountain, and 2–3% lake.** And it comes in **big clumps**: forests of
20–60 hexes, towns of 10–40, mountains up against towns, one town ringed by
forest, two lakes. Between them, a lot of open ground, which is where
you're exposed.

Aim for that mix, scaled to the map, with clumps rather than today's
scattered 2–5-cell blobs:

- Towns around the victory hexes (each victory hex inside a town).
- A few large forests, some touching towns.
- Mountains beside towns or forests, not alone in the open.
- Zero to two lakes.
- Still mirrored top to bottom, still checked for a connected map (all
  terrain is passable now, so "connected" is automatic; keep the check
  for victory hexes being reachable in reasonable cost if it helps).

## The map and the phone

- **17×25**, up from 13×19. At ½ point a cell, a 6-point stage carries a
  flyer 12 cells. Squads start 22 rows apart, so an all-out flight takes
  about two stages to cross, and long shots get +3 from range. (On the
  original's 39×54 map a crossing at Nap of Earth took 4–5 stages;
  matching that on a phone means a lot of scrolling, so 17×25 is a
  compromise. Measuring tells us if flight is too strong because of it.)
- **The game opens at a fixed, comfortable zoom,** centred on your squad,
  not fitted to the map's width. Fitting the width already shrinks things
  on an iPhone SE: at 13×19, hexes are 27 pt across and troopers 18 pt
  (SE 2nd/3rd gen, 375 pt wide), or 23 and 15 pt (SE 1st gen, 320 pt);
  at 17×25 they'd be 21/14 and 18/12 pt. Apple's comfortable tap target
  is 44 pt. So: open with hexes about 42 pt across (`BASE_SIZE`), and let
  the map scroll both ways. Pinching out still shows the whole map (21 pt
  hexes on SE 2/3, 17 on SE 1). Tapping a trooper's chip already scrolls
  to it.
- Check it in the browser at 375×667 and 320×568, with screenshots, before
  calling it done. `tools/e2e-local.cjs` should still pass, and gain an SE
  viewport.

## Flight

Two heights: on the ground, and **Nap of Earth** (tree-top). High Altitude
(seen from everywhere, terrain value 1, out of reach of ground blasts)
comes later, once there's a measured baseline: on a map this small its
value is hard to predict.

- **One new order field: the height to end the stage at.** A move is
  airborne if the trooper starts or ends the stage in the air. That covers
  everything: walk; take off and fly; fly; fly and land. A flyer that
  wants to walk lands in place first.
- **Take-off costs 3 points; landing is free** if plotted (rules 8.13,
  8.25; the task chart's grounding cost is "3TP or 0TP").
- **Flying costs 1 point per 2 cells, rounded up,** whatever the terrain
  (rule 8.21: ½ per hex). Whole numbers throughout.
- **Defence in the air** is the cell's terrain value (rule 8.22), except a
  lake, which is 1. **Take-off points count as movement** for the
  movement effect (+1 defence per point moving): rule 8.0 counts changing
  height as movement.
- **Dodge is halved** for Terrans and Orrin if they spend any of the stage
  in the air (rule 8.23). **The Vell are the reverse:** halved if they
  spend any of it on the ground (rule 23.2). This is the Vell's signature
  from the original. It applies to bomb scatter too, since that counts the
  same countermeasures.
- **Bombs:** a ground-level blast reaches both heights (rule 10.34).
- **Victory hexes:** only a trooper on the ground takes or holds one. An
  enemy next to the hex, at either height, contests it.
- Overwatch, pinning, command and recovery work as now, at either height.
  A pinned flyer stays in the air.

## The CPU

Since #68 the CPU judges cover, defence and damage with the rules' own
functions (`coverValue`, `defenceOf`, `meanFireShock`), so it sees the new
terrain values and sight rules without changes. What it has to learn:

- **Candidate moves walking and flying,** from a ground reach (terrain
  costs) and an air reach (½ per cell, +3 to take off if on the ground).
- **Distance to its goal** by the cheaper of the two.
- **Landing on the hex it means to take,** since only the ground holds.
- **Its danger estimates** allowing for halved dodge in the air (reversed
  for the Vell), and sight that depends on height.

This is the biggest and riskiest part: a CPU that flies badly makes flight
look broken. Two lessons from #68 apply. Anything valued against "the
biggest shot" can saturate the 1977 table and make dodge look worthless.
And any tuning number should be measured from CPU games, not guessed (see
`OVERWATCH_FIRES` and `MOVER_DEFENCE` in `ai.js`).

## Measuring

Everything on browser settings (`paramsFor`), Hard and Easy, swarms on and
off.

1. **New CPU against the current one.** The current CPU can't fly, so play
   it on the new rules and map as a walker: that's the baseline it has to
   beat, and a check that flying helps. 200 games a pairing on fresh seeds,
   half from each side, half with each faction. Then the same against a
   flying CPU with one part switched off at a time, to see which parts
   earn their keep (that's how #68 found its two bad estimates).
2. **How the CPU flies:** how often each faction is in the air, where it
   lands, how often it takes a hex, how much shock it takes in the air
   against on the ground.
3. **Faction balance and game length:** the table in `RULES.md`, 300 games
   a pairing.
4. **Range,** against this baseline from today's map (200 games, Hard,
   Lighter, four pairings):

   | Shot distance | Share of shots | Attack vs defence | Missed | Average shock |
   |---|---|---|---|---|
   | 0–3 cells | 34% | 9.9 vs 7.1 | 21% | 3.7 |
   | 4–6 | 33% | 10.9 vs 7.8 | 18% | 3.9 |
   | 7–10 | 20% | 9.9 vs 6.7 | 17% | 3.9 |
   | 11–20 | 13% | 11.8 vs 9.1 | 28% | 3.9 |

   About a quarter of enemy pairs can see each other at any moment, at a
   median of 6 cells. Flat damage is intended; what should change is how
   much of each squad is in sight, now that forest hides troopers on the
   ground.
5. **Map fairness, if there's time:** the spread of single maps' win rates
   on unmirrored maps (the method is under "Why victory hexes are placed
   symmetrically" in `RULES.md`). Flight should make walking routes matter
   less, so an uneven map may lean less. That's a guess to test, and if it
   holds, mirroring can loosen.

## Order of work

1. Terrain types, costs and sight; tests.
2. The generator; check proportions and clumping over a few hundred seeds.
3. Flight in `sim.js`; tests (take-off, cost rounding, defence, dodge both
   ways, holding hexes).
4. The interface: a fly/land control in the trooper popover, move range
   shading for both modes, the fixed zoom, SE screenshots.
5. The CPU; measure as above.
6. `RULES.md` and the How to play card together; the headless tool;
   `e2e-local.cjs`.

After this: the forces table re-measured, then shared cells (rebased, with
the standoff it found on shared victory hexes fixed), then High Altitude
and craters.
