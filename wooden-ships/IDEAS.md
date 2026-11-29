# Wooden Ships — Ideas

Designs that have been talked about but not built. Some come from
playtests, some from working on the code. None of them is a rule until it
moves into [RULES.md](RULES.md). Bigger plans for the game (a campaign,
boarding, running aground, charged shots) are in RULES.md's last
sections; this file is for the smaller interface and gameplay ideas.

## The look: expressive, not technical

The game should tell you what's happening with things that belong at
sea, not with gauges and overlays. Show the wind as waves rather than a
vector, the rudder as a wheel rather than a slider, a broadside as a
cannon rather than a round button with a reload ring. When there's a
choice between a new HUD element and making something already on screen
say more, make the existing thing say more.

The reason is partly looks and partly legibility. A chart-like overlay
asks you to read it and translate it into the world. The first playtest
showed that: the faint no-go wedge ahead of the bow read as a line of
sight, not as "the wind is pushing against you here", so it was taken
out and the wind went into the waves instead. Text and numbers are a
last resort, kept short where they're needed at all.

This doesn't rule out a compass or a crew count. It's a tiebreaker:
when two designs work equally well, pick the one that looks like it
belongs on a ship.

## Steering and firing

From the first playtest, on a laptop with a mouse. The game felt
balanced on easy, but the controls got in the way: the ship ended up in
irons and the fight went static, and the fire buttons were too far apart.
A second laptop game with the same controls was enjoyable, so drag
steering stays the default and the wheel went in beside it as a setting
(see RULES.md, Controls), along with rotational keys and fire buttons
pulled in from the corners on wide screens.

- **The wheel springs back.** The first sketch had it stay where you
  left it, as a real one does. It centres when let go instead: a rudder
  left over while you watch the enemy turns you in circles into irons.
- **Wheel vs drag (open).** Which one to keep as the default, or whether
  to keep both, waits on playtests with each.
- **Reloading without a ring (open).** The cannons run in and out as
  they reload, and the ring is still there. If the cannon reads well
  enough on its own, the ring can go; a glowing slow match was the
  other idea.
- **Phone layout (open).** Not yet playtested on a phone. With the wheel,
  steering and both cannons sit together at bottom-centre, under one
  thumb, which may be cramped. Drag steering keeps its buttons in the
  corners on a phone. Decide after a phone playtest.
- **Set a course instead of a rudder** (set aside). Click where you want
  to go and a helmsman steers there. It's friendlier for a mouse, but it
  turns sailing into giving orders, and the wheel keeps more of the feel.
  Worth another look only if the wheel doesn't work out.

## The wind

- **Bow wave.** A wave at your bow that shrinks as you lose way, so
  slowing toward irons shows on the ship itself rather than on a speed
  readout.
- **Wind shifts you can see.** Shifts come without warning, and that
  should stay. But when one happens, something at sea could show it: the
  sails flog for a moment, or the crests turn visibly, rather than a text
  notice.

- **Calmer water in a wind shadow.** With wind shadow on, a ship just
  downwind of another gets half the wind, but the crests there look the
  same as everywhere else. They could shrink or fade inside the shadow,
  so you can see whose wind is being stolen.

## Crew

- **Quieter crew meters** (done). The pills used to read "You: 24 crew";
  now each shows just the number over its meter, and colour and side
  (yours on the left) say whose it is.
- **Later:** vertical pills, or a row of small crew figures that drop out
  as they're lost, in the spirit of Star Control's crew display. The
  sheet has `crew (1)` to `crew (6)` sprites that might do.

## Ship types

Only the frigate exists. `SHIP_TYPES` was written so more could be added
as data. This section collects what other ships could look like and the
one thing that has to change first.

### What each number does

| Field | What it controls |
|---|---|
| `lift`, `drag` | How close to the wind she sails. Drive is zero where `lift × sin a = drag × cos a`, so the no-go half-angle is `atan(drag / lift)`: 45° at 1/1, about 35° at `lift` 1.4, about 52° at `drag` 1.3. |
| `bowDrag` | Top speed. At top speed drive equals `bowDrag × v²`, so top speed goes as `1 / √bowDrag`. |
| `mass` | How fast she gathers way and loses it, not her top speed. A heavy ship is slow off the mark but carries her speed through a tack, which helps against irons. |
| `keelDrag` | Leeway, and how much a hard turn slows her. |
| `windage` | How quickly windage gets her out of irons, and how much she drifts downwind. |
| `turnRate`, `steerSpeed` | Agility, and how much way she needs before the rudder works. |
| `length`, `beam` | Size of target. Beam matters most: end-on she's beam-wide, and the ±3° spread is already ±16 m at 300 m. |
| `gunsPerSide`, `gunSpan` | The broadside. |

### Crew shouldn't come from guns

`makeShip` sets crew to `crewPerGun × guns`. That started as a guideline
for the duel's single ship and isn't meant as a rule. With more than one
type it gets in the way.

A short-handed ship shoots as well as a full one, so a fight is a race
rather than a battle of attrition. A sinks B in `crew_B / fire_A`
seconds, where `fire` is guns times the chance of a hit, so A wins
when

```
fire_A × crew_A  >  fire_B × crew_B
```

If crew follows guns, a ship with twice the guns has twice the fire and
twice the crew, and so about four times the fighting strength. No amount
of speed or handling makes up for that in a duel. With crew as its own
field (`type.crew`, falling back to the formula), guns × crew becomes the
balance currency, and different ships can be built to the same value:

| Type | Guns a side | Crew | Guns × crew | Character |
|---|---|---|---|---|
| Cutter | 2 | 48 | 96 | Small target, sails high, has to rake |
| Frigate | 4 | 24 | 96 | As now |
| Two-decker | 7 | 14 | 98 | Huge broadside, huge target, clumsy |

The numbers are guesses. The product leaves out the chance of a hit,
which is exactly where size and handling come in, so the real crew
figures would come from headless runs: fix each type's guns and
handling, then find the crew that wins about half its games against the
frigate, in each wind preset. A type whose right crew moves a lot
between steady and gusty wind is telling you something.

Fourteen crew on a ship of the line is silly as history. Here crew
means "fight left in her". If that grates, the meter could show hull
instead, and crew could come back as a separate number for boarding and
prizes.

Separate crew also allows types the formula can't make:

- **Privateer:** few guns, a big crew. Poor at broadsides, but she can
  take punishment while closing to board, and she has men for prize
  crews.
- **Merchant:** few guns, small crew, cargo. Prey.
- **Razee:** a cut-down two-decker. Frigate handling, heavy guns, thin
  crew.

One trap: once crew is separate, it's tempting to have losses silence
guns (guns manned = `min(guns, crew / crewPerGun)`). That's realistic,
but it turns the race into attrition, where the ship ahead pulls further
ahead. Gunnery in RULES.md keeps a short-handed ship fighting at full
strength so that a lead can always be overturned, and that should stay.

The "Crew per gun" setting would become a multiplier on each type's
crew.

### What headless runs showed

Tried in November 2026 with a scratch harness (not committed): the
frigate against a variant with the frigate's hull, sails and handling
but different guns and crew, hard CPU on both sides, 200 games each (100
seeds, each played with the variant on both sides), default wind and
islands. With 200 games a win rate is good to about ±7 points.
Frigate against frigate came out 48/48 with 5% draws.

**Guns × crew points the right way, and small differences decide
games.** Same hull, current CPU:

| Variant (guns × crew) | Guns × crew | Variant wins | Frigate wins |
|---|---|---|---|
| 4 × 30 | 120 | 81% | 19% |
| 4 × 18 | 72 | 17% | 82% |
| 8 × 24 | 192 | 92% | 8% |
| 2 × 24 | 48 | 0% | 100% |

Twenty-five per cent more crew on an identical ship turns an even fight
into 81%. CPU accuracy is high (around 77%) and fights are short, so
there's little luck to soften an edge. Balancing types by crew will need
steps of a couple of crew, not round numbers.

**Every reshaped ship lost at equal guns × crew,** and the CPU's firing
rule turned out to be most of the reason. The hard CPU fires when it
predicts at least 2 hits (`ai.js`). That suits 4 guns. A 2-gun ship
waits for both to hit and hardly fires (95% accuracy, a low rate); an
8-gun ship fires when a quarter of its guns will hit. Five rules were
tried, both sides using the same one. Variant wins, frigate wins in
brackets:

| Rule | 2 × 48 | 3 × 32 | 6 × 16 | 8 × 12 |
|---|---|---|---|---|
| Current: ≥ 2 predicted hits | 38 (55) | 39 (54) | 36 (59) | 35 (58) |
| Scaled: ≥ half the guns | 45 (52) | 39 (54) | 36 (58) | 37 (57) |
| Crew lead (below) | 45 (51) | 40 (53) | 38 (57) | 39 (56) |
| Lookahead (below) | 50 (45) | 45 (48) | 42 (53) | 37 (57) |
| Lookahead + crew lead | 50 (45) | 45 (49) | 42 (52) | 39 (55) |

- **Crew lead:** the scaled bar, times the ratio of time left
  (`(my crew / her guns) / (her crew / my guns)`, held to 0.5–1.5), so a
  ship that's behind takes worse shots. No effect bigger than the noise.
  Not worth keeping.
- **Lookahead:** the one worth keeping. Sketched below.

In frigate-against-frigate games no rule made a difference: each new
rule against the current one came out between 43/52 and 48/48. Adopting
the lookahead wouldn't change today's duel noticeably.

**Big broadsides are less efficient per gun, whatever the CPU does.**
Under every rule the 8-gun ship landed about 2.8 hits per gun per minute
to the frigate's 3.1. Two sim parameters account for it, 8 × 12 runs:

| Change | Current rule | Lookahead |
|---|---|---|
| Defaults (`ripple` 0.1 s, `gunSpan` 30 m) | 35 (58) | 37 (57) |
| `ripple` 0.02 s | 45 (52) | 45 (50) |
| `gunSpan` 15 m | 40 (54) | 46 (49) |
| `gunSpan` 60 m | 36 (57), 55% accuracy | 31 (64), 49% accuracy |

An 8-gun ripple takes 0.8 s, so both ships move before the last guns
fire, and a wide span spreads the balls along a 12 m target. Each cell is
within noise, but they agree across both rules. That's fine as a trait:
a big broadside costs efficiency per gun. It just belongs in each type's
design (length, `gunSpan`, maybe a per-type `ripple`) rather than being
patched over with crew.

So the order would be: lookahead CPU first, then pick each type's guns,
span and handling, then search for the crew that wins about half its
games against the frigate. The sample table above is untested and
probably too hard on the ships with more guns.

### Size, speed and turning

In the sim, `length` and `beam` don't touch speed or turning. They're
read only for the hit capsule, gun positions, land checks and
collisions. A bigger hull is just a bigger target unless its handling
numbers change with it.

**Size alone is worth a lot.** Frigate handling, 4 guns, 24 crew, only
the hull changed, current CPU, 200 games each:

| Hull (length × beam) | Variant wins | Frigate wins | Frigate's accuracy against her |
|---|---|---|---|
| 25 × 8 | 78% | 19% | 69% |
| 32 × 10 | 62% | 32% | 73% |
| 40 × 12 (frigate) | 48% | 48% | 77% |
| 48 × 14 | 35% | 60% | 79% |
| 55 × 16 | 33% | 63% | 80% |

Being a 25 m target is worth about as much as 25% more crew.

**Two scaling rules** were tried, with `s = length / 40`:

| Field | Scales as | Why |
|---|---|---|
| `lift`, `drag` | s² | Sail area. The no-go angle depends on their ratio, so it doesn't change |
| `mass` | s³ | Displacement |
| `bowDrag` | s ("fast") or s³ ("slow") | Top speed goes as √(drive / `bowDrag`), so roughly √s or 1/√s |
| `keelDrag`, `windage` | s² | Lateral and topside area |
| `turnRate` | 1 / s | Big ships turn slower |
| `steerSpeed` | √s | And need more way before the rudder bites |

"Fast" is closer to how hull speed works in real ships. "Slow" is closer
to ships built for firepower, like many real ships of the line.

What they do to handling, one ship alone in steady 14 kt wind, no CPU:

| Length | Rule | Broad reach | Close-hauled (60°) | To 90% speed | Hard 90° turn |
|---|---|---|---|---|---|
| 25 m | fast | 12.6 kt | 3.7 kt | 1.1 s | 1.4 s |
| 25 m | slow | 15.3 kt | 4.0 kt | 1.4 s | 1.4 s |
| 40 m | (frigate) | 14.0 kt | 3.9 kt | 2.0 s | 2.3 s |
| 55 m | fast | 14.9 kt | 4.0 kt | 3.0 s | 3.1 s |
| 55 m | slow | 13.1 kt | 3.8 kt | 2.5 s | 3.1 s |

Speed changes much less than √s predicts (−21% to +17% in theory,
−10% to +6% on a reach, about ±3% close-hauled). Drive depends on the
apparent wind, and a faster ship on a reach pulls the apparent wind
forward and gets less drive. Speed differences damp themselves out.
Turning and gathering way scale as intended. Every ship keeps about 45%
of her speed through a hard 90° turn.

In the fights (variant wins, frigate wins in brackets; 4 guns and 24 crew
throughout):

| Hull | Size only | Fast | Slow |
|---|---|---|---|
| 25 × 8 | 78 (19) | 89 (7) | 64 (31) |
| 32 × 10 | 62 (32) | 72 (22) | 52 (47) |
| 48 × 14 | 35 (60) | 36 (61) | 50 (46) |
| 55 × 16 | 33 (63) | 34 (63) | 44 (56) |

The unexpected part: the small ships do best under "fast", where they're
*slower*. The two rules differ only in `bowDrag`. The 25 m ship wins 89%
at 12.6 kt and 64% at 15.3 kt, and the frigate lands 9 hits a minute on
the slower one against 14.5 on the faster. Likewise, the big ships do
better when they're slower. I don't know why yet. A guess, not tested:
the CPU's steering is tuned for the frigate (its `POLAR` table and its
estimate of top speed are fixed), so a ship faster than it expects
overshoots her firing positions and gives the frigate more angles. If
that's right, these numbers say as much about the CPU as about the
ships, the same lesson as the firing rule. Neither rule changed how
often ships stopped head to wind (1–2% of the time either way).

Before tuning types against these: give the CPU each ship's own speeds
(measure a polar per type, or scale `POLAR` and the top-speed estimate),
then run the series again. The firing rule and the steering should both
be type-aware before the crew figures mean much.

### The lookahead firing rule

For when the CPU needs it. Hard level only; easy keeps firing on any
predicted hit.

```
hits = predictHits(now)
if hits < 1: hold
best = hits
for k in 5, 10, ... 45 ticks:
    move both ships k ticks ahead: each turns with its current rudder
    (turnRate × rudder × steering factor, as in sim.js), speed kept,
    velocity along the new heading
    best = max(best, predictHits(at those positions))
fire if hits >= 0.8 × best
```

`predictHits` is the existing one. To aim at the moved enemy, give it a
shallow copy of the game whose `ships` holds the moved copies, since
`aimGun` finds its target through `game.ships`.

What it does in practice: most of the time it fires where the current
rule does, with all four guns predicted to hit now and later. The
difference is a lone predicted hit with nothing better inside the
horizon. The current rule passes on it and the lookahead takes it. That
lowers accuracy (71% against 77% for the frigate), but it's exactly what
a 2-gun ship needs. Neither the 0.8 (0.6 and 1.0 were tried) nor the
horizon (20 and 90 ticks) made a difference worth measuring.

Costs and loose ends:

- It runs up to 9 extra ripple predictions per side per think when a
  shot is possible. Headless runs were about 8× slower. Not yet checked
  on a phone.
- Adopting it is a CPU rule change: update The CPU section of RULES.md
  (which says hard wants two predicted hits), add a test, run the
  headless tool.
- Only the frigate hull was tried, and only the default wind and
  islands.

### Scenarios rather than a menu

Even balanced, mixed ships may work better as uneven scenarios than as
a free choice:

- **Escape:** cutter against two-decker. The cutter wins by getting far
  enough away, or by surviving until the clock runs out. That turns
  today's two-minutes-without-a-hit draw into a goal.
- **Prize run:** a frigate against a merchant with a two-decker escort.

### Needs new rules, not just numbers

- **Light-air and heavy-weather ships.** Drive is linear in apparent
  wind and drag goes as v², so every ship's speed goes as √wind and no
  set of numbers makes one ship better in light air. A per-type cap on
  usable wind (reefing) would: the cutter wins in 8 knots, the
  two-decker in 20.
- **Per-type guns:** long guns against carronades (half the range, 2 crew
  a hit, which needs a per-hit damage figure), `traverse` per type, chase
  guns as a third battery with a narrow arc.
- **Draught,** which answers the open question in Running aground: a
  cutter crosses shallows that ground a two-decker.
- **Sweeps:** a little drive that ignores the wind, paid for in reload
  time. A way out of irons and out of a wind shadow.

### Drawing them

The ship sprites should be drawn to scale. Size is what sets the types
apart in play: the two-decker is a big target and the cutter is hard to
hit end-on, and a player should be able to see that. For the same reason
a small ship shouldn't be drawn bigger than she is to make her easier to
see. The picture would then promise a bigger target than the sim checks.

`drawShip` in `render.js` already scales hull, sail and flag with
`length` (`px = L / 108 × scale`), so another length is drawn to scale
already. Width is the problem: the scaling is uniform, so the width comes
from the sprite's shape. `hullLarge` is 50 × 108 px, which draws the
frigate about 18.5 m wide against a 12 m hit capsule. That's true today.
With several types it gets worse, because a slim cutter and a broad
two-decker would come out the same shape. There are two fixes:

- **Stretch the width to `beam`.** Exact, but it squashes the art, and
  the sail and flag need scaling apart from the hull.
- **Pick the sprite by shape.** `hullSmall` is 40 × 108 px (0.37 against
  `hullLarge`'s 0.46), closer to a slim hull, and has the same four
  damage stages.

Picking by shape seems better, along with bringing the frigate's drawn
width and hit capsule into line. That changes how the current ship looks,
so it's a decision of its own.

On a phone (`VIEW_SHORT` puts the frigate at about 35 px) a 25 m cutter
would be about 22 px and a 55 m two-decker about 48 px. That's small but
probably readable. If not, the view could zoom according to the smallest
ship at sea rather than drawing her bigger, but that changes how much sea
you see, and so the tactics. Try it on a phone first.

Scale only says bigger or smaller. The sheet can say what kind of ship
it is, in the spirit of The look above:

- **Masts and rig.** One square sail per mast, with mast positions part
  of the ship type: three for a two-decker. A cutter could use
  `sailSmall`, a long thin 42 × 9 sprite that might read from above as a
  fore-and-aft sail (not yet tried), which fits her pointing higher.
- **Guns on deck.** A small `cannon` sprite per gun along each side,
  spread over `gunSpan`. Gun count and spread show at a glance, and
  `gunSpan` turned out to matter in the headless runs.

To scale, rigged right and with her guns showing, a cutter, a frigate
and a two-decker should be told apart without a label.

## Not decided

- Whether the fight is still static once the controls are easier. The
  first playtest's standoff looked like a result of the controls, not the
  rules, so the rules stay as they are until a playtest with better
  controls says otherwise.
