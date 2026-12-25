# Wooden Ships — Ideas

Designs that have been talked about but not built. Some come from
playtests, some from working on the code. None of them is a rule until it
moves into [RULES.md](RULES.md). Bigger plans for the game (a campaign,
running aground) are in RULES.md's last
sections; this file is for the smaller interface and gameplay ideas, and
for designs worked out further than those sketches (share hits and
boarding, below).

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
A second laptop game with the same controls was enjoyable. The wheel has
since become the steering (see RULES.md, Controls), along with
rotational keys and fire buttons pulled in from the corners on wide
screens. Drag steering is gone (#184); an old `?steer=drag` link gets the wheel.

- **The wheel springs back.** The first sketch had it stay where you
  left it, as a real one does. It centres when let go instead: a rudder
  left over while you watch the enemy turns you in circles into irons.
- **Wheel vs drag (decided, done).** The wheel is the steering, on every
  device. Drag steering was removed in #184; the e2e scripts steer with
  the wheel.
- **Reloading with a ring (decided).** The cannons run in and out as
  they reload, and the ring stays: the two together read well. Dropping
  the ring, or a glowing slow match, were the other ideas.
- **Phone layout (done).** Played on a phone, the wheel with both cannons
  together at bottom-centre works well, so it stays.
- **Set a course instead of a rudder** (set aside). Click where you want
  to go and a helmsman steers there. It's friendlier for a mouse, but it
  turns sailing into giving orders, and the wheel keeps more of the feel.
  Worth another look only if the wheel doesn't work out.

## The wind

- **Bow wave (done).** A wave at your bow that shrinks as you lose way, so
  slowing toward irons shows on the ship itself rather than on a speed
  readout. Water heaps up at the stem and two lines of foam flare aft at
  about the Kelvin angle. Nothing below about 1.5 kts of forward speed,
  full size at about 14 kts, on a square-root curve so the drop from 10
  to 4 kts shows. Drawn fresh each frame from her forward speed, so it
  answers at once. The wash behind her was two lobes of foam, which read
  as twin propellers; it's one lobe down her track now, each blob
  spreading as it fades so the wash widens behind her. (Wave arcs and
  wave lines were tried for the wake and didn't look right.)
- **Wind shifts you can see (done).** Shifts come without warning, and that
  should stay. But when one happens, something at sea could show it: the
  sails flog for a moment, or the crests turn visibly, rather than a text
  notice. Both ships' sails flog for 1.2 s (the yard shakes, the canvas
  empties and fills, the ensign flutters), and a cat's paw, a band of
  small crests already turned to the new wind, sweeps across the view
  from upwind in 2 s. The crests themselves already turned with the wind,
  but over the 5 s the shift eases in, and by at most 30°, too gently to
  notice.

- **Calmer water in a wind shadow (done).** With wind shadow on, a ship just
  downwind of another gets half the wind, but the crests there look the
  same as everywhere else. They could shrink or fade inside the shadow,
  so you can see whose wind is being stolen. Done on the ship instead:
  while she's in another ship's wind shadow her sail hangs slack, about
  a third shallower, and luffs gently, filling again when she's clear.
  Fading the crests alone doesn't show, because the cone (160 m, 30°)
  holds about half a crest on average. Three ways of showing the cone
  on the water were tried: a tinted patch read as a searchlight beam,
  three times the crests made the sea busy without showing the gap, and
  fine ripples round each ship with a calm lane in every cone worked
  but were too fussy for a rule that matters now and then. The sail
  doesn't warn you before you sail in; it tells you the moment you do.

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
| `windage` | How much she drifts downwind. |
| `turnRate`, `steerSpeed`, `minSteer` | Agility, how much way she needs for full rudder, and how fast she turns with none (which gets her out of irons). |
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

Tried in November 2026 with the scripts in `tools/experiments/`: the
frigate against a variant with the frigate's hull, sails and handling
but different guns and crew, hard CPU on both sides, 200 games each (100
seeds, each played with the variant on both sides), default wind and
islands, and before offshore rocks went in (#63). With 200 games a win
rate is good to about ±7 points.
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
| Defaults (`ripple` 0.1 s then, `gunSpan` 30 m) | 35 (58) | 37 (57) |
| `ripple` 0.02 s | 45 (52) | 45 (50) |
| `gunSpan` 15 m | 40 (54) | 46 (49) |
| `gunSpan` 60 m | 36 (57), 55% accuracy | 31 (64), 49% accuracy |

An 8-gun ripple takes 0.8 s, so both ships move before the last guns
fire, and a wide span spreads the balls along a 12 m target. Each cell is
within noise, but they agree across both rules. That's fine as a trait:
a big broadside costs efficiency per gun. It just belongs in each type's
design (length, `gunSpan`, maybe a per-type `ripple`) rather than being
patched over with crew.

So the order would be: the lookahead firing rule and type-aware steering
(below) first, then pick each type's guns, span and handling, then search
for the crew that wins about half its games against the frigate. Check
speed in human games too (see Size, speed and turning). The sample table
above was a guess; Heavy or light, below, has measured figures.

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
apparent wind, and the formula works out so that apparent wind cancels:
steady speed solves

```
bowDrag × v² + drag × v = W × (lift × sin θ − drag × cos θ)
```

where W is the true wind and θ the heading off it. The `drag × v` term
is the damping: a faster ship on a reach pulls the apparent wind forward
and loses drive. Turning and gathering way scale as intended. Every ship
keeps about 45% of her speed through a hard 90° turn.

In the fights, variant wins with frigate wins in brackets, 4 guns and 24
crew throughout. "Current CPU" is today's steering. "Type-aware" is the
steering sketched below.

| Hull | Size only | Fast | Slow | Size only, type-aware | Fast, type-aware | Slow, type-aware |
|---|---|---|---|---|---|---|
| 25 × 8 | 78 (19) | 89 (7) | 64 (31) | 74 (22) | 87 (8) | 65 (29) |
| 32 × 10 | 62 (32) | 72 (22) | 52 (47) | 66 (31) | 65 (24) | 53 (44) |
| 48 × 14 | 35 (60) | 36 (61) | 50 (46) | 39 (60) | 29 (70) | 42 (56) |
| 55 × 16 | 33 (63) | 34 (63) | 44 (56) | 29 (69) | 18 (80) | 38 (61) |

**The slower ship wins, and that isn't the CPU misjudging speed.** The
small ships do best under "fast", where they're *slower*, and the big
ships do best under "slow". The first guess was that the steering,
tuned for the frigate's speeds, makes a faster ship overshoot. Type-aware
steering didn't change it. A frigate-sized ship with only `bowDrag`
changed (type-aware steering on both sides) shows it plainly:

| `bowDrag` | Mean speed (her / frigate) | Her wins | Chase turn off |
|---|---|---|---|
| 0.025 | 12.1 / 11.3 kt | 30 (69) | 39 (56) |
| 0.035 | 11.6 / 11.4 kt | 34 (63) | |
| 0.05 (frigate) | | 48 (48) | 46 (46) |
| 0.07 | 10.6 / 10.9 kt | 62 (35) | |
| 0.1 | 9.9 / 10.7 kt | 75 (22) | 67 (29) |

Part of it is the CPU's chase turn: the ship ahead with the enemy astern
turns across and rakes her. With that turn off on both sides the effect
shrinks but doesn't go away. The rest turned out to be that no ship can
slow down. See Holding station, below.

Type-aware steering made the big "fast" ships worse (55 m: 34% to 18%),
presumably because their slow helm and long tacks are now honoured
rather than hidden. It made no measurable difference between frigates:
type-aware against current came out 45/51.

### Holding station: sail control

**Why the slower ship wins.** Sails trim themselves and there's no way to
take any in, so nobody can slow down. The CPU steers for a spot alongside
the enemy. If she's slower, the faster ship overshoots it, ends up ahead
of her, and has to turn away and come back. Meanwhile the slower ship,
just by falling behind, sits where the CPU's stern-rake spot is.
Measured within 300 m of the enemy, frigate hulls, only `bowDrag`
changed, type-aware steering:

| | Faster ship | Slower ship |
|---|---|---|
| Time ahead of the enemy | 58–59% | 15% |
| Time with hard rudder (whole game) | 42% | 35–36% |
| Hits taken end-on | 24–36% | 16–17% |
| Hits taken per game | 23.4–23.8 | 18.0–19.9 |

Ruled out on the way: wind shadow (turning it off changed nothing), the
approach (each lands the first hit about half the time), and accuracy
(the same both ways). The difference was converting a lead: the slower
ship won 86% of the games where she hit first, the faster ship 57%.

**Sail control fixes it.** Tried with a `sail` input, 0 to 100%, that
scales drive and changes by at most 50% per real second (a crew can't
reef at once). The CPU uses it to keep station: within 300 m of the
enemy and within some angle of her heading, shorten sail by
`keepD × (metres ahead of her beam) + keepV × (m/s gaining on her)`.
Wins for a frigate-sized ship with another `bowDrag` against the frigate:

| Her `bowDrag` | No sail control | Gentle (1.2, 30, ≥ 25%, 45°) | Firm (6, 100, ≥ 0%, 120°) |
|---|---|---|---|
| 0.025 (faster) | 30 (69) | 44 (53) | 49 (45) |
| 0.05 (frigate) | 48 (48) | | 48 (48) |
| 0.1 (slower) | 75 (22) | 65 (32) | 50 (45) |

With firm station-keeping, time ahead, end-on hits, rate of fire and
accuracy all even out, chase turn on or off. Between two frigates, time
with the enemy in the arc goes up from 34% to 57%, so fights become more
broadside to broadside.

**Speed is now neutral, not an advantage.** Our guess at why: the duel is
symmetric, and both captains always want to close. Historically, speed
gave a captain the choice of whether, when and at what range to fight,
and a duel where nobody wants to avoid action never uses that choice.
Speed should start to pay when the sides want different things:
escaping, long guns against carronades (the faster ship picks the
range), or holding the weather gauge. Not simulated yet.

**As a player control.** Ships cleared for action often fought under
reduced "battle sail", partly to make handling easier, so it fits the
period. Open questions:

- Three steps (full sail, battle sail, backed to stop) rather than a
  slider. Easier on a phone beside the wheel and two fire buttons.
- The rudder needs way. With little sail a ship drops below
  `steerSpeed` and her helm goes soft, and taking in sail head to wind
  puts her in irons. That's realistic, but the player needs to be able
  to see it.
- How fast sail comes in and out. 50% per second was a placeholder.
- Online play: a new input type, carried like the rudder, as a whole
  number so it stays deterministic. The experiment's sail state isn't in
  `makeShip` or `stateHash` yet.
- The CPU's station-keeper is about 15 lines. The firm gains worked and
  the gentle ones didn't. They'll need tuning against a human.

The patches and scripts are in `tools/experiments/` (see its README).

### Sail control: a playtest plan

Not decided. A plan for trying it without touching the interface most
people see, written down so it's ready if wanted. Tracked in #182.

**Is it worth it?** With one ship type, both ships have the same speed,
so the overshoot problem it fixes barely comes up. Its main effect in
frigate-against-frigate CPU games is pacing (enemy in the arc 34% → 57%
of close time), which may make fights more static rather than better. It
would also be a third thing to manage beside the wheel and two cannons.
It earns its place once ship types differ in speed. Until then, the
cheapest test is a build behind a URL flag with no new button.

**Two steps are enough, if battle sail is deep.** Station-keeping
limited to a few sail settings, same runs as above (variant wins,
frigate wins in brackets):

| Sail settings | Faster (`bowDrag` 0.025) | Slower (`bowDrag` 0.1) |
|---|---|---|
| None | 30 (69) | 75 (22) |
| Any, 0–100% | 49 (45) | 50 (45) |
| Full or 50% | 38 (59) | 64 (34) |
| Full or 30% | 49 (49) | 56 (42) |
| Full, 60% or 25% | 40 (57) | 55 (41) |

Half sail can't drop the faster ship far enough below the enemy's speed
to fall back alongside. A three-step control does no better than two.

**The plan:**

- **Behind `?sail=1`.** Without it the game plays exactly as now. The
  host's flag travels in the online `start` message, as the input delay
  does.
- **Two settings:** full, and battle sail at 30% of drive (about a third
  of top speed on a reach), easing between them at 50% a real second
  (about 1.4 s).
- **Control:** tap your own ship to switch. Keys: ↓/S battle sail,
  ↑/W full. If tapping a moving 35 px ship is too fiddly mid-fight, the
  fallback is a small sail button above the wheel.
- **Shown on both ships:** the sail drawn shortened while battle sail is
  set, so you can see the enemy's too.
- **Sim:** `DEFAULTS` gains `sail` (the flag), `battleSail` (30) and
  `sailRate` (50). Ships get `sailSet` and `sail`, whole numbers from 0 to
  100, in `makeShip`, the typedef and `stateHash`. A
  `{ type: 'sail', value: 0 | 1 }` input, ignored without the flag or by
  a struck ship. Drive × `sail / 100`. Nothing else in the physics
  changes: less way softens the helm through the existing `steerSpeed`
  rule.
- **Network:** `merge()` lets a newer sail input replace one still
  waiting, like the rudder. Bump `PROTOCOL`.
- **CPU, both levels, only with the flag:** the two-step station-keeper
  (within 300 m and 120° of her heading, battle sail when
  `6 × metres ahead of her beam + 100 × m/s gaining ≥ 25`), and a guard:
  full sail when close-hauled or slower than 1.5 × `steerSpeed`. Easy
  uses it through its usual delay. If easy never used it, the
  overshoot-and-rake trick would beat the default opponent every time.
- **Docs and tests:** RULES.md (Sailing, Controls, The CPU, Parameters);
  leave the How to play card alone while it's flag-only. Sim tests: no
  effect without the flag, easing rate, less drive, `stateHash` covers
  it, struck ships ignore it. Add mean game length to the headless
  report and compare with and without. e2e: `?sail=1` in
  `e2e-local.cjs` (tap and keys) and once in `e2e-two-tab.cjs`.

**Things that could go wrong:** a tap on your ship read as the start of
a wheel drag; a player drifting into irons after taking in sail while
beating, with nothing on screen to say why; the CPU switching back and
forth between settings (needs separate thresholds or a minimum hold);
sail state missing from `stateHash`, which would desync online play
without a word.

**Playtest questions:** Do you use it without being told? Does the
overshoot-and-rake trick work on the CPU, and does the CPU's own use of
it feel fair? Are fights better or worse paced? Does tapping your ship
work on a phone mid-fight?

### Heavy or light: a choice of ship

The idea: let a player choose between a heavier, harder-hitting but
sluggish ship and a lighter, nimbler one, as a setting before the fight,
so the fight's controls stay as they are. Runs from December 2026, on
main with offshore rocks, 200 games each, the lookahead firing rule and
type-aware steering on both sides unless noted.

**Keep top speed the same for every choice.** Differences in top speed
are what caused the overshoot problem (see Holding station), which only
sail control fixed. With equal top speeds the problem doesn't come up
and sail control isn't needed. Hull size and `mass` don't change top
speed in the sim, so leaving `lift`, `drag` and `bowDrag` alone is
enough.

**What agility is worth on its own.** A frigate-hulled ship with one
number changed, against the frigate:

| Change | Her wins |
|---|---|
| `turnRate` 20 | 38 (54) |
| `turnRate` 28 | 37 (59) |
| `turnRate` 40 (frigate) | 50 (50) |
| `turnRate` 55 | 52 (46) |
| `turnRate` 70 | 49 (45) |
| `mass` 3 | 37 (60) |
| `mass` 4 | 44 (53) |
| `mass` 9 | 51 (46) |
| `mass` 12 | 59 (39) |

- **Turning slower than the frigate costs a lot. Turning faster gains
  nothing measurable,** at least the way the CPU sails. A human might
  make more of a quick helm.
- **Heavier is better.** In this sim `mass` is momentum. A heavy ship is
  slow from a standstill but keeps her way through turns:

  | `mass` | To 90% speed from rest | Slowest point heading up 60° |
  |---|---|---|
  | 3 | 1.0 s | 63% of top speed |
  | 6 (frigate) | 2.0 s | 66% |
  | 12 | 4.1 s | 72% |

  Ships are almost never at a standstill mid-fight, so momentum is nearly
  free. A light ship can't buy agility with low mass. Low mass belongs to
  the light ship as a cost and high mass to the heavy one as a benefit.

**Two candidates built on that,** same top speed as the frigate:

| | Hull | Guns a side | `mass` | `turnRate` |
|---|---|---|---|---|
| Heavy | 48 × 14 m | 6 | 10 | 28 |
| Frigate | 40 × 12 m | 4 | 6 | 40 |
| Light | 32 × 10 m | 3 | 3.5 | 55 |

Searching crew against the frigate (24):

| Heavy crew | 16 | 20 | 24 | 28 |
|---|---|---|---|---|
| Heavy wins | 30 (67) | 66 (30) | 88 (11) | 94 (6) |

| Light crew | 14 | 22 | 26 | 30 | 34 | 38 |
|---|---|---|---|---|---|---|
| Light wins | 11 (90) | 22 (78) | 29 (71) | 43 (51) | 79 (19) | 89 (10) |

So about **18 crew for the heavy ship and 31 for the light one.** That
reverses the history (the bigger ship has the smaller crew), so the
meter may want to read as something other than crew; see Crew shouldn't
come from guns. Guns × crew comes out 108, 96 and 93, close to equal but
not quite, as the earlier runs suggested.

**At those crews the three are about even, and the sea decides the
rest:**

| Matchup | Wins |
|---|---|
| Heavy (6 × 18) against the frigate | 53 (42) |
| Light (3 × 31) against the frigate | 51 (42) |
| Light against heavy | 54 (43) |
| Light against heavy, no islands | 50 (49) |
| Light against heavy, steady wind | 48 (49) |
| Light against heavy, gusty wind | 56 (38) |
| Light against heavy, many islands | 61 (35) |

Islands favour the light ship and open sea is even. That gives the
choice some character: pick by the sea you're on, not only by taste.

**It depends on the CPU, again.** With the game's current CPU (firing at
two predicted hits, frigate-tuned steering) the heavy ship is too strong:
64 (36) against the frigate and 53 (43) against the light ship. The light
ship is unchanged (52 against the frigate). The crew figures above assume
the lookahead firing rule and type-aware steering go in first.

**How it would look:** a Ship setting (light, frigate, heavy) beside
the five presets, each player choosing their own online. The fight's
controls don't change. Drawing the three to scale (see Drawing them)
shows the difference.

**Open questions:**
- Does a human get more out of a quick helm than the CPU does? Faster
  turning gained nothing in CPU games, so the light ship's edge is
  mostly being a small target with a big crew.
- The race is sharp: two crew either way swings about 35 points. The
  numbers need re-checking with every change to gunnery or the CPU.
- Whether to show crew or something like hull: 18 crew on the heavy ship
  and 31 on the light one reads oddly if the meter says crew.

The earlier sample table (cutter 2 × 48, two-decker 7 × 14) is
superseded by these.

### Type-aware steering

For when there are several ship types. Each frigate-tuned constant in
`steer` and `clearHeading` gets replaced:

- **Speeds.** Replace the frigate's measured `POLAR` table and its
  "1 knot per knot of wind" top speed with the closed form above, worked
  out for `me.type` at the current wind (cached on type and wind speed).
  For the frigate it matches the measured table to within 0.05 of top
  speed, reading a little high near the wind, where leeway and windage
  (left out) matter most. Arrival times, and so which spot to steer for
  and how far to lead the enemy, use the ship's real speeds.
- **Beating angle.** Instead of `BEAT` = 65°, the angle that maximises
  `speed × cos θ`, from the same table: 66° for the frigate. It changes
  only if `lift` and `drag` change in different proportions.
- **Turn timing.** With `turnK = 40 / turnRate` (1 for the frigate):
  the rudder reaches full at 25° / `turnK` off course rather than 25°;
  the tack and wear timers (60, 90, 300, 400 ticks) and the 50 m
  "arrived" radius are multiplied by `turnK`; the speed needed to tack
  (1.2 m/s) scales with `steerSpeed / 3`.
- **Land.** `clearHeading` looks `beam / 2 + 2` m to each side instead of
  8 m, and its look-ahead distance is multiplied by `turnK`.

Easy level is the same apart from its own delay and heavy helm.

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

**Drawn width matches the hit capsule (done).** The frigate is now
`hullSmall`, with its width stretched to `beam`: 40 px drawn 12 m wide,
a squash of about a fifth, which doesn't show at phone size. `hullLarge`
was only 50 px at its flared stern; through the waist it's 40 px too, so
`hullSmall` is the same hull without the flare. Another type would get
the same treatment, its width from its own `beam`. The sail still spans
about 24 m when squared, so a ball can pass under a yardarm without
hitting her, as it could before.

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

## Rocks: what can be tuned

Rocks went in before anyone played with them (see RULES.md, Hazards, for
the rules and the headless numbers behind them). These are the knobs, so
a playtest can turn into a change without re-reading the code. Names in
`code` are `DEFAULTS` in `sim.js` unless they say otherwise; "fixed"
means a number in the code, not a parameter, and making it one is the
first step.

### Collision damage

- **`rockSafe`** (4 kts): closing speed a strike costs no crew below.
  Raising it lets glancing blows go free; most strikes are 5–8 kts
  closing, so moving it across that range changes a lot.
- **`rockCrewPerKt`** (½): crew per knot over `rockSafe`, for a ship of
  24. This sets how much a hard strike hurts: at ½, a 16-kt head-on
  strike costs 6, at 1 it costs 12, and careless CPUs had a ship
  finished by a rock in about 3 games in 100 against 11.
- **Scaling to crew** (fixed, `maxCrew / 24` in `rockCollision`): keeps
  the cost the same share of a ship on every Crew per gun setting.
  Dropping it would make rocks deadlier on 2 crew per gun and milder on 5.
- **Rounding** (fixed, `Math.round`): ½ rounds up, so the first crew is
  lost at 5 kts. `Math.floor` would make it 6 kts and shave a crew off
  most strikes.
- **Closing speed, not speed** (fixed): the cost counts only the part of
  her speed aimed at the rock, so scrapes are cheap. Counting her whole
  speed would make any touch at speed expensive.
- **`rockKeep`** (0.6): share of her way *along* the rock she keeps; her
  way toward it always goes. It shapes glancing blows only: 0 makes rocks
  stop you like islands. Recovery barely changes (2–3 real s either way);
  lower values leave ships grinding against rocks more.
- **`bounce`** (1 m/s): how hard she's pushed off. Shared with islands
  and ship-to-ship collisions, so changing it changes all three.
- **Other collisions cost no crew** (fixed): islands and ships touching
  each other only cost way. The same formula could make ramming, or
  running onto a beach at speed, cost crew too. That's a rule change for
  RULES.md first (and boarding, below, wants slow contacts between
  ships to stay harmless).

### Obstacles

- **Rocks come with the Islands setting** (none, some, many). A Rocks
  setting of its own is the other option if people want rocks on an open
  sea or islands without them.
- **`reefOdds`** (60): chance out of 100 that an island gets a reef.
  This is the main density knob: about 330 rocks on the default sea, 480
  with many islands.
- **Reef shape** (fixed, in `placeRocks`): 1–3 rocks, the first 3–5
  tiles from the island's middle, then 1.5–2.5 tiles apart, each up to a
  tile to either side of the line. Longer reefs make headlands to round;
  closer ones hug the shallows and read as part of the island.
- **`rocksOpen`** (0.15 per 1,000 tiles): lone rocks in open sea. You
  can't plan round them, so they may be surprise more than decision;
  0 is worth trying.
- **Rock size** (fixed, `ROCK_MIN`/`ROCK_MAX`, 5–9 m): bigger rocks are
  easier to see and to hit. They have to fit inside a 22 m tile.
- **Spacing** (fixed): deep water all round a rock's tile, no rocks in
  neighbouring tiles, 200 m clear of the starts.
- **How they look** (`render.js`): the pale patch, the foam ring and
  `ROCK_FILL` (how much of the sprite the rock fills, so it's drawn at
  the sim's size). If players don't see rocks in time, a bigger patch or
  ring is cheaper than bigger rocks.

### CPU players

- **`EASY_ROCK_LOOK`** (`ai.js`, 70 m): how far ahead easy looks for
  rocks. It samples every 20 m from 30 m, so it moves in steps: 50 is
  nearly blind (strikes 127 of 180 rocks put in its path), 70 is the
  default (58), 90 hardly differs from looking as far as for land (34
  to 39).
- **Hard's look-ahead** (`ai.js`, `clearHeading`): the same as for land,
  40 m plus 18 m for each m/s of speed, at most 220 m. Hard still clips a
  rock 0.25–0.45 times a game, mostly turning hard in a fight.
- **Rock margin** (fixed, 12 m round each sample, centre line only):
  wider makes the CPU give rocks more room, and swing further off its
  line to do it.
- **What it checks** (fixed): only the heading it wants, not the arc it
  turns through to get there. Checking the arc would cut hard's strikes
  further.
- **Easy's other handicaps** also make it hit rocks: it reacts 1 s late
  and steers in coarse steps. With rocks seen as far as land, it already
  struck 34 of 180 against hard's 6.
- **Baiting reefs** (not built): neither CPU leads its rival onto rocks.
  A hard CPU that ran past a reef with you behind it would test whether
  rocks are a tactic or just scenery. So far, avoiding rocks only helps
  the CPU: one that avoids them beat one that doesn't 613 to 530 in
  1,200 games.

## Share hits: a crowded deck loses more

Now every hit kills 1 crew. The idea: a hit kills a share of her crew
instead, `hitShare` (⅛), rounded up, so a ball into a full deck kills
more than one into a thinned one. A ship of 24 loses 3 to her first hit;
below 8 crew every hit kills 1, as now. She strikes after about 14 hits
instead of 24.

It does what the one-track crew rule was chosen for (a short-handed ship
fights as well as a full one, so a lead can be overturned), and does it
more strongly: in an even exchange of hits, the bigger crew loses more
men than it kills, so a lead wears away at range. It also sets up
boarding (below): a leader whose lead is wearing away has a reason to
close and finish it.

Why not also count hits on rigging and masts, the other half of real
damage? Because damage that slows a ship or silences guns snowballs (see
Notes in RULES.md). And ships of the period seldom sank: guns killed men,
and a fight ended when one side struck or was boarded.

How often the smaller crew wins at range, 200 hard-vs-hard games each
(a scratch copy of `sim.js`, the crews set after `createGame`, which
ship is short swapped every game, charged shots off):

| A hit kills | 9 v 12 | 6 v 12 | 12 v 18 | 24 v 24: length, draws |
|---|---|---|---|---|
| 1 crew (now) | 30% | 9% | 11% | 71 s, 10% |
| ⅛ of her crew, rounded up | 34% | 20% | 35% | 50 s, 6% |
| ⅙ of her crew, rounded up | 34% | 26% | 35% | 46 s, 13% |

Still to find out: the headless runs across every setting (islands,
gusty wind, the Crew per gun presets), whether ⅛ is the right share, how
the crew meters show a hit that takes 3, and whether the How to play card
needs a line. **(open)**

- **Guns she can man (tried, not recommended yet).** Fire only
  min(4, crew ÷ 3) guns a broadside, so losses silence guns. Expected to
  bring the snowball back and balance share hits; in CPU games it
  didn't, and shrank leads further:

  | Hits | Guns | 9 v 12 | 6 v 12 | 12 v 18 | 24 v 24: length, draws |
  |---|---|---|---|---|---|
  | 1 crew | manned | 36% | 12% | 20% | 79 s, 0% |
  | ⅛ share | manned | 45% | 29% | 39% | 56 s, 1% |

  Part of why: it cuts both ships once they're under 12 crew, and a
  shorter broadside hit more often (9 v 12: the short-handed ship's hits
  per ball went from 61% to 66%). Whether that's a shorter ripple
  spreading the balls less or the CPU's aim suiting a shorter broadside
  isn't known; if it's the CPU, people would see something else.
  Splitting the crew between both broadsides (crew ÷ 6 a side) made
  fights much longer (97 s at 24 v 24) and is out. It nearly ends draws
  and is good history, so it's worth a second look once share hits are
  settled. **(open)**

## Boarding: the leader's finisher

Nothing here is built. This is a frantic duel. It assumes share hits
(above): with them, a ship that's ahead wants to board to finish the
fight before her lead wears away, and a ship that's behind wants to keep
the range open. That's also what boarding was for historically: guns
thinned the enemy's crew, then boarders took the ship, as *Shannon* took
*Chesapeake* in 1813, within about fifteen minutes of the first shot. A
captured ship was prize money; a sunk one was nothing.

- **Alongside.** Within `boardRange` (30 m) beam to beam, heading within
  `boardAngle` (25°) of each other the same way, closing slower than
  `boardClosing` (3 kts). While they are, a boarding button shows on both
  screens and either player can press it. These numbers are guesses to
  measure: first, how often CPUs end up alongside at all, and how long
  it lasts. **(open: where the button goes; your thumb is on the wheel
  just then)**
- **Grappled.** The ships lock together, sails let fly, and drift as one
  on windage. The sea still matters: the pair can drift onto a rock
  (crew lost as usual, which can end it) or into a hulk. Balls already
  in the air still land. The fire buttons don't work. The draw clock
  stops.
- **The duel.** Each round one sailor is drawn from each crew (seeded
  RNG; which one is only for the art) and each player picks one of three
  moves, each beating one other and losing to the third.
  - The round ends as soon as both have picked, or after `duelTime`
    (1 s). Frantic, not tactical: the limit is there to keep a boarding
    short and to punish slowness.
  - The winner keeps her sailor; the loser's dies (1 crew) and she draws
    another.
  - The same move from both: whoever picked first wins. Picks within
    `duelTie` (0.1 s) are a true tie: nobody dies. **(open: the two
    devices may run a tick or two apart online, which would tilt "first"
    to one seat; `duelTie` keeps that from deciding a round)**
  - Picking nothing in time loses the round. Neither picking is a true
    tie.
  - The result shows for `duelShow` (0.5 s).
  - The move names are in-game text, still to be proposed. They must
    read as a cycle at a glance: "lunge" and "thrust" are the same thing
    in fencing.
- **Cannon.** Under the moves, one button for the side facing the enemy.
  It starts from that battery's reload at the moment of boarding (so
  boarding a ship that's just fired pays) and reloads in the usual
  `reload` (5 s). A shot is her broadside at point blank: one ball per
  gun, every one hitting, each killing a share of the crew it lands in,
  as at range.
- **The end.** When one crew is gone she strikes and the game ends as
  usual. Online, she stays as a hulk. No prize yet.
- **The CPU** boards when it's ahead and alongside, and keeps the range
  open when it's behind **(open: the exact rule)**. In the duel it waits
  a short, varied time before picking: easy picks at random, hard reads
  the player's habits and picks a little faster. Random picking can't
  be beaten; people aren't random, so a CPU that learns their habits
  wins more.
- **Why it suits the leader.** A model of boarding (random picks, rounds
  of about 1 s, both reloads at a random point when boarding starts),
  against fighting on at range, with ⅛ share hits; how often the smaller
  crew wins:

  | | 9 v 12 | 6 v 12 | 12 v 18 |
  |---|---|---|---|
  | At range (CPU games) | 34% | 20% | 35% |
  | Boarding | 37% | 15% | 11% |

  The duel's one sailor a round favours the bigger crew, where share
  hits at range don't. The boarding numbers jump about with the rounding
  on four balls in a row; trust the direction more than the figures. A
  boarding lasts about 5–8 s.
- **If share hits don't go in.** With 1 crew a hit, every cannon rule
  that kills a set number favours the bigger crew more in boarding than
  at range (9 v 12: 30% at range, 14% boarding with guns she can man,
  14% with a fixed 4, 26% with the duel alone), so boarding would be
  something no one behind should try. A cannon that kills a third of the
  enemy's crew, rounded up, matched or beat the range (30%, 12%, 22%) and
  made boarding the trailing ship's gamble instead. That's the fallback
  design. **(open)**
- **The earlier sketch** (moved from RULES.md, Embellishments). Ships
  that touch below a set closing speed grapple instead of bouncing. They
  stay locked together, and neither can fire into the other. Each
  second, both sides lose crew in proportion to the other side's crew,
  until one side has none and strikes. Because crew is also hit points,
  softening a ship with broadsides first and then boarding comes
  naturally: you're judging when they're weak enough to grapple. The
  winner takes the ship as a prize. Either ship can cut free (a button)
  while the fight is still on. Two of its questions carry over to the
  duel: whether either ship can cut free, and whether a third ship can
  fire into a grappled pair, hitting both. **(open)**

## Not decided

- Whether the fight is still static once the controls are easier. The
  first playtest's standoff looked like a result of the controls, not the
  rules, so the rules stay as they are until a playtest with better
  controls says otherwise.
