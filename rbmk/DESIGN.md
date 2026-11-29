# Prompt Critical — design

A real-time, single-player game. You operate a graphite-moderated,
water-cooled reactor modelled loosely on the RBMK-1000. The grid
dispatcher sends you power orders. Miss them and your rating falls until
you're sacked. Push the reactor too hard and it runs away. You can end
your shift at any time by pressing AZ-5 (scram), but a scram from the
wrong state causes the very excursion it's meant to stop.

The physics is simplified but real in kind: every mechanism here exists
in the actual reactor. The numbers are starting guesses to be tuned with
a headless tool. Where they come from the real plant, that's noted.
Questions still open are marked **(open)**.

> Status: the simulation (`src/sim.js`), the orders and rating
> (`src/orders.js`), plant upsets (`src/upsets.js`) and the fixed-tick
> shift loop (`src/shift.js`) are built and tested, and `tools/headless.js` plays whole shifts with CPU
> operators (results under "Headless tuning"). A plain test panel
> (`index.html`, `src/main.js`: numbers and sliders, step 4) is playable
> at `/rbmk/`, with slow motion and the trip bypass. **The balance is
> broken**: one headless check fails, because the meltdowns it relied on
> were partly a step-size artifact (see "Integration step").

## Name

The game is called **Prompt Critical**, after the moment you lose. The
directory stays `rbmk/`. Names considered and passed over: **AZ-5** (the
scram button, which is also how the game ends) and **Xenon Pit** (the
poisoned low-power state the game is built around).

- "Prompt" now makes most people think of AI prompts, so wherever the
  name appears in a list (the site index), give it a subtitle that shows
  what the game is, such as "run a Soviet reactor through the night
  shift".
- The phrase also belongs on the game-over screen: "PROMPT CRITICAL" is
  what you see when you lose.

## What the player controls

| Control | Range | Notes |
|---|---|---|
| Rod bank (target) | 0–60 rods inserted | Rods move one after another toward the target at a fixed speed. A rod's full stroke takes ~18 s on the real plant; 8 s here. |
| Coolant pressure (target) | 55–80 bar | Moves toward the target with a lag of a few seconds. Nominal is 70 bar. |
| AZ-5 | button | Drives all rods in at the normal rod speed (on the real plant scram rods weren't faster) and locks the controls. The game ends when power has fallen, or melts down. |
| Trip bypass | switch | Blocks the emergency protection (below): `setControls({ tripArmed: false })`. Locks with the other controls after AZ-5. |

One bank of 60 instead of 211 individual rods. The number inserted is
the operational reactivity margin (ORM); the real rule was 15 rods
minimum.

## What the player sees

- **Thermal power** (MWt, 3200 nominal) and **electrical output** (MWe,
  which is what orders are given in).
- **Core temperature** (fuel average, °C).
- **Steam fraction** in the channels (%).
- **Pressure**: target and actual.
- **Rod bank**: target and actual depth.
- **Main pump flow** (%), with a PUMP TRIP lamp while an upset is in
  progress (see "Plant upsets").
- **Doubling time** (the period meter): "∞", "4 min", "12 s", and so on,
  pinning red when it gets short. It responds the moment reactivity
  changes, before power itself does.
- **Margin printout**: ORM in rods, refreshed only every ~5 game minutes
  and showing the value from when the calculation *started*. That's
  faithful: the real figure came from a slow computer printout.
- **Current order**: target MWe, tolerance band, deadline. Plus the
  **rating** bar.

Hidden: iodine, xenon, and total reactivity.

## State

```
C      precursor level (power-like, normalized: 1.0 = nominal at steady state)
n      power (fraction of nominal), derived from C and reactivity
rods   actual bank depth, 0..1   (rodsTarget)
P      actual pressure, bar      (pTarget)
alpha  steam (void) fraction, 0..~0.7
Tf     fuel temperature, °C
I, X   iodine-135 and xenon-135 (normalized)
damage fuel damage, 0..1
rating 0..100
clock  shift time (game minutes)
```

## Reactivity

Reactivity is kept in **dollars** internally ($1 = prompt critical) and
never shown to the player as a number:

```
r = r_fuel                                  excess reactivity of the core (constant)
  + rodWorth(rods)                          negative; includes the tip effect
  − xenonWorth · X
  + voidWorth  · alpha                      positive: RBMK's flaw
  − dopplerWorth · (Tf − T_ref) / 600       negative: hotter fuel absorbs more
```

Starting guesses, chosen so the traps line up:

| Term | Guess | Why |
|---|---|---|
| Rod bank, full | −$12 (≈ $0.20 per "rod") | 60 rods of margin at the bottom of the scale |
| Xenon at full-power equilibrium | −$6 | Real thermal reactors: ~2.5–3% Δk; at an RBMK's β ≈ 0.005 that's $5–6 (from memory, not checked). Was $4: the headless runs showed pits too shallow to matter |
| Xenon peak after a cut from full power | ≈ −$12 (X ≈ 2) at ~10% power | A deep low hold costs ~25 rods: a rule-follower can't hold it, and anyone who does is far below the 15-rod rule |
| Void, full steam | +$5 with ≥ 15 rods in, rising to +$25 with none (`voidLowRods`, `voidLowGain` 4) | The 1986 core had a large positive void coefficient, and it grew as the margin fell: fewer absorbers in the core, so the neutrons steam frees up matter more (the direction is real, the size is a game number; from memory, not checked). Exact figures **(open)** |
| Doppler, cold to full power | −$1.5 | Small next to the void term on purpose |
| `r_fuel` | set so r = 0 at full power, equilibrium xenon, ~30 rods in | |

### Rod worth and the tip effect

- **Normal operation:** rods move one after another, so the bank's worth
  is linear in the number inserted ($0.20 a rod). Below 15 rods each rod
  also changes the void worth, so a rod there is worth more, the more
  steam there is (~$0.4 at 6% power): the reactor gets twitchy just
  where the rule says not to be.
- **On AZ-5,** every withdrawn rod starts moving at once. A single rod's
  reactivity against its own depth x is
  `rodShape(x) = −S(x) + tip · bump(x)`, where:
  - `S(x)` is a smoothstep: a rod does little at the top and bottom of
    its travel.
  - `bump(x)` is positive over the first 30% of travel. That's the
    graphite displacer pushing water out of the bottom of the channel
    before the absorber arrives.
  - So for the first ~1.5 s of a scram, every withdrawn rod is *adding*
    reactivity. The fewer rods were in, the more rods do this.
- **Xenon makes it worse:** `tip` is multiplied by `1 + 3·(X − 1)` when
  xenon is above equilibrium. Xenon poisons the middle of the core, which
  pushes the flux toward the bottom, where the displacers arrive.
- Tuned so a scram from full power with 30 rods in gives a brief ~+$0.16
  bump (power up ~20%, then down), and so that in a pit the 15-rod rule
  is where a scram stops being survivable. From steady state, a scram
  goes prompt critical at:

  | Power | Fatal at | Survives |
  |---|---|---|
  | 6% | 14 rods (Xe 1.56) | 16 rods, peak $0.986 |
  | 15% | 12 rods (Xe 1.86) | 14 rods, peak $0.985 |
  | 30% | 10 rods (Xe 2.17) | 12 rods, peak $0.979 |

  `tipXenon` was 2: the line then sat at 8–10 rods, so a player who
  dipped to 10–14 rods in a pit (as the gentle headless operator does)
  could scram safely and the rule cost nothing.
- **Changed from the first sketch,** which had one bank with an S-shaped
  worth curve and a tip bump in normal operation too. With a single
  depth, "8 rods of margin" meant the bank sat too deep for the tip
  effect to show. Moving the rods in sequence and only together on
  scram matches how the margin is counted, and puts the danger on AZ-5.
  The discoverable "nudging rods in raises power" effect is gone.

## Power (point kinetics, one delayed group, prompt jump)

The standard one-group point-kinetics equations are stiff: the prompt
neutron lifetime is ~1 ms. The prompt-jump approximation removes the
stiffness and gives two lines in dollars:

```
n  = C / (1 − r)
dC/dt = λ · (n − C)          λ ≈ 0.08 /s
```

- When r is steady, power grows as `exp(λ·r/(1−r) · t)`, so
  **doubling time = ln2 · (1 − r) / (λ · r)**. That gives:
  - r = $0.10 → ~78 s
  - r = $0.50 → ~8.7 s
  - r = $0.90 → ~1 s
- **r ≥ $1 means prompt critical**: the formula breaks, and so does the
  reactor. Game over. (The real excursion goes on in milliseconds after
  that; we cut to the explosion.)
- A rod movement changes r, which changes n *at once* (the prompt jump),
  then C follows over seconds. A scram drops power promptly to
  `C/(1 − r)`, then it decays on the delayed-neutron time scale.
- λ is the knob that sets how fast the reactor feels. It can be raised
  for arcade pacing without changing the shape of anything.

## Steam and temperature

```
T_sat(P)  ≈ 270 + 1.0 · (P − 55) °C        steam tables: 55 bar ≈ 270, 70 ≈ 286, 80 ≈ 295
alpha_eq  = alphaMax · (n / flow) / (n / flow + n0) − kP · (P − 70)    clamped to [0, alphaMax]
alpha     → alpha_eq   with τ ≈ 2 s
dTf/dt    = (600 · n − (Tf − T_sat(P)) · h(alpha)) / 5 s
            (steady state: Tf = T_sat + 600 · n / h)
```

- **`flow`** is main-pump flow: 1.0 unless a plant upset has tripped
  pumps ("Plant upsets"). A later turbine-test order (pumps coasting down)
  can use it too.
- **Why `n / (n + n0)`:** steam rises steeply with power at low power and
  flattens near full power. Paired with Doppler (linear in power), it
  makes the **power coefficient positive below roughly 25–35% power** and
  negative above. Tune that crossover with n0. The real RBMK had a
  700 MWt (22%) minimum-power rule for this reason. At low power the
  reactor wobbles and has to be ridden; at high power it settles itself.
- **Pressure is a fast, double-edged control:**
  - Lower pressure → more steam → more reactivity, fast. It's a quick way
    to add power, and it destabilizes.
  - Higher pressure → less steam → *less* reactivity. That has to be made
    up by pulling rods, so **steadying the reactor with pressure eats
    your rod margin**. I like this coupling; it's real.
  - At high power and low pressure, steam can rise past a dryout point:
    `h(alpha)` collapses, fuel temperature spikes, and damage builds. That
    sets a floor on pressure at high power.
  - Above ~78 bar the relief valves lift: a rating penalty and a hard cap.
- **Plant efficiency is fixed** at ~31%: MWe = MWt × 0.31. (Real plant
  efficiency does rise with steam pressure. That coupling is left out for
  now because pressure already does three jobs. If playtesting shows
  everyone parks at maximum pressure, it's the first thing to add.)

## Xenon

```
dI/dt = yI · n − λI · I
dX/dt = yX · n + λI · I − λX · X − σ · n · X
```

- λI = ln2 / 6.57 h, λX = ln2 / 9.14 h (real half-lives).
- σ (burnout at full power) ≈ 5 × λX, so burnout dominates at full power.
- Normalize the yields so that X = 1 at full-power equilibrium, which
  makes `xenonWorth` the equilibrium worth.
- What falls out of this:
  - Cut power and xenon *rises* for hours: iodine keeps decaying into it
    and less is burned off. The peak comes ~10 h after a cut from full
    power.
  - Raise power from a pit and the xenon burns off. Reactivity creeps up
    over minutes, and if rods were pulled to compensate, power climbs
    with it.
  - Drop low enough for long enough and you can't restart at all: the
    reactor is subcritical with every rod out until the xenon decays.
    That's a loss by rating, not by meltdown.

## Losing and ending

- **Prompt critical** (r ≥ $1): immediate meltdown. Score 0.
- **Fuel damage**: builds while Tf is over ~1200 °C, faster further over.
  It reaches 1 → meltdown. Score 0. A warning lamp lights as it builds.
  Fuel at 2800 °C melts at once. Heat comes in at a rate set by power
  and leaves at a rate set by the coolant, so a big enough spike melts
  fuel however brief.
- **Sacked**: rating reaches 0. Score = shift time.
- **Emergency protection (trip)**: when the doubling time falls below
  10 s (`tripDoubling`), AZ-5 fires by itself, exactly as if pressed.
  From a healthy margin that ends the shift cleanly; from a xenon pit at
  low power with few rods in, the tip effect takes it prompt critical.
  The protection that should save you is what kills you, which is the
  1986 lesson. Added after the headless runs: without it a low margin
  only mattered if the operator chose to press AZ-5, and nobody needs
  to, so the greedy operator ran at 8 rods for whole shifts unharmed.
  A bypass switch (step 4) will let the player block it, as the 1986
  crew blocked some trips.
- **Plant upsets** don't end the shift by themselves. They make steam
  surge, and a surge you don't catch with rods reaches the trip above.
- **AZ-5**: rods drive in. If power then falls below ~1% without
  meltdown, the shift ends cleanly. Score = shift time. Scrammed from
  30 rods it's dull and safe. Scrammed from 5 rods in a xenon pit at low
  pressure, the tip effect plus steam can push r past $1.

**Score** = total hours on shift. The rating already punishes time out of
tolerance, so the score doesn't count it a second time.

## Plant upsets

Implemented in `src/upsets.js` (the schedule) and `sim.js` (`startUpset`,
the flow profile). Main circulation pumps trip; flow falls, steam surges,
and the period shortens. That's the 1986 trigger: the pumps coasting down
during the turbine test.

| Kind | How often | Flow lost | Profile (physics s) |
|---|---|---|---|
| Pump trip (one pump) | gaps 1 min–8 h: ~every 4 game hours | 10–15% | falls over 1 s, holds 5–15 s while the standby pump starts, recovers over 5 s |
| Bus fault (a 6 kV bus and its pumps) | gaps 1 min–48 h: ~once a game day | 60–70% | falls over 1 s, holds 10–30 s, recovers over 5 s |

- **Seed-only, like the inspector.** Each kind has its own RNG stream,
  so tuning one doesn't move the other, and the orders and inspections
  don't move at all. Start times are whole game minutes. `shift.js`
  hands each upset to the reactor at the first tick at or after its
  start, so co-op devices agree. Overlapping upsets add their losses
  (flow never falls below 30%, natural circulation). An upset never
  waits for another to end: that would hang on physics time, which
  slow motion will make depend on the player.
- **Rate is constant through the shift.** The tolerance and the trap
  odds already harden it, and a constant hazard makes the margin matter
  from the first hour.
- **What it does depends on where you are.** At full power steam barely
  rises (Doppler wins); a pump trip shifts the doubling time to minutes.
  At low power steam rises steeply with flow, and with few rods in each
  bit of steam is worth more (the low-margin void worth, above). Hands
  off, a 15% pump trip at 15% power reaches a 78 s doubling time with 32
  rods in and 28 s with 13 rods, in two seconds. Catch it with rods, or
  the 10 s trip fires mid-surge, and in a pit below the rule that scram
  is fatal.
- **What the player sees:** `readouts()` has `flow` and `pumpLamp`.
  `startUpset` returns an `upset` event and the sim emits `upsetEnd`;
  the teletype will print them ("02:14 MCP-4 TRIPPED. STANDBY
  STARTING.", "02:14 6 kV BUS 2 LOST. MCP-1,2,3 TRIPPED."). No warning
  beforehand.
- **Tried and dropped: a low-flow trip.** The real plant had AZ-5
  signals on loss of pumps, so the first version tripped below 70% flow.
  But a trip that fires on the upset itself fires at r ≈ 0, before the
  surge: from almost any state it's a safe, shift-ending scram, so it
  cost every operator the same and never told them apart. The period
  trip fires at r ≈ $0.47, which is what makes a low margin fatal.
- **Honest limit:** an operator who glances at the period meter every
  half second (the headless ones) catches even a bus fault with rods,
  from any margin: the whole surge is a few rods' worth and the rods
  are faster than the steam (τ 2 s). In the headless runs upsets end
  few shifts (2–7 of each operator's trips came during one). What makes
  breaking the rule cost is the low-margin void worth and the stronger
  tip effect; upsets are the trigger a human, slower than a bot, will
  meet.

## Orders and rating

Implemented in `src/orders.js`; the numbers are `ORDER_DEFAULTS`,
starting guesses for the headless tool to tune. Times are game time
(1 game hour = 30 real s).

- **An order** is a target in MWe (a multiple of 10), a tolerance, a
  ramp allowance and a hold. The output must be in band from the end of
  the ramp to the end of the hold, when the next order arrives. There's
  always exactly one order in force.
- **Kinds**:

| Kind | Target | Hold | Ramp allowance |
|---|---|---|---|
| Load follow | 500–990 MWe | 1–3 h | 20 min + 10 min per 100 MWe of change |
| Low hold ("grid surplus", "maintenance") | 100–400 MWe (floor deepens, below) | 4–8 h | same |
| Urgent rise | 800–990 MWe | 1–2 h | 15 min flat |

  Low holds go down to ~10% thermal on purpose: well into the unstable
  region below the 22% rule (the 1986 test ran at ~6%), and long enough
  to dig most of a xenon pit. 30% of ordinary orders are low holds.
- **Low holds deepen**: the floor of a low hold starts at 200 MWe and
  drops 50 MWe every game hour to 100 MWe (`lowStartMWe`, `lowDeepen`,
  `lowEvery`). Without it, a deep cut as the very first order (from
  full-power iodine, the deepest pit there is) sacked about a quarter of
  rule-following shifts within 10 hours.
- **The trap**: an urgent rise only ever comes straight after a low hold.
  The chance is 10% + 5% per hour on shift, capped at 80%.
- **Tolerance** starts at ±50 MWe and tightens by 5 every 2 hours, to a
  floor of ±20. With the trap odds, this is what stops a shift lasting
  forever.
- **Rating** starts at 100:
  - −40 per hour out of band after the ramp allowance (about 75 real
    seconds out of band from full rating to sacked);
  - +5 when an order ends with at least 80% of its hold in band ("met"),
    capped at 100. Otherwise it's "missed", with no extra penalty;
  - −10 per hour the relief valves are open.
  - At 0 you're sacked. After AZ-5 or a meltdown the rating freezes.
- **Inspections**: about one every 8 hours (gaps uniform between 1 minute
  and 16 hours). The inspector checks the *true* margin, and the visit
  reaches the teletype 30–60 minutes later ("Inspector visited 03:40.
  Margin 11 rods. Reprimand."), so its timing can't be gamed. Below 15
  rods costs 25 points, charged when the report arrives. The rule exists
  but is enforced only sometimes, which is also faithful, and it gives
  the player a reason to read the margin printout.
- **The schedule depends only on the seed**, never on what the operator
  does. The same seed gives everyone the same shift, so scores compare,
  and the plan could be announced on the teletype ahead of time. A
  responsive dispatcher was considered and left out: tightening
  tolerances and rising trap odds should make shifts hard enough.
  Orders and inspections use separate RNG streams, and every order draws
  the same numbers whatever its kind, so tuning one kind doesn't reshuffle
  the rest.

## Time scales (arcade pacing)

Each subsystem gets its own time scale, plus one global multiplier for
emergencies:

| Subsystem | Real | In game | Effect |
|---|---|---|---|
| Xenon, iodine, shift clock | hours | 1 real s = 2 game min | A 10 h xenon peak takes ~5 real min. A pit forms in 1–2 min |
| Orders | hours | every ~1–3 game h | A new order every 30–90 real s |
| Kinetics, steam, temperature | seconds | ~1:1, maybe λ × 1.5 | The reactor feels live |
| Rods | 18 s stroke | ~8 s stroke | Slow enough that a scram feels slow |

**Slow motion**: when the doubling time drops below ~20 s (it was ~10 s,
but the protection now trips at 10 s, so slow motion has to start before
it), the global
multiplier eases from 1 down to ~0.25 (sound drops in pitch, alarms
sound). The player gets a few extra seconds to react near the edge. Past
prompt critical it's over, in slow motion.

Built as `slowFactor` and `advance` in `sim.js`. The factor is linear in
the growth rate λr/(1−r) (no log), from 1 at a 20 s doubling time
(`slowDoubling`) to 0.25 (`slowMin`) at the 10 s trip (`slowFull`), and it
stays at 0.25 for anything shorter, a scram's tip excursion included.
`advance(s, dt)` works it out once from the last step's r and steps `dt ×
slow` of physics; `shift.js` calls it every tick, so a tick is always the
same real time and two devices agree. `slowMin` 1 turns it off. In the
browser, pulling every rod at full power stretches the run-up and the
trip to about 4 real seconds.

## After the game

The sim is deterministic, so the whole shift can be replayed from its
seed and inputs. The end screen charts power, steam, the true ORM,
hidden xenon, and "distance to prompt critical" (a 0–100% gauge, which
is really r in dollars). It marks:

- **the point of no return**: the last moment a scram would have ended
  safely. It's found by re-simulating a scram from snapshots taken
  through the shift. This is the history lesson, so it's worth building.
- when the margin went below 15 rods, and where each order was missed.

## Look

A 1980s control room, with the schematic drawn as a cutaway in the style
of an 80s educational comic (bold ink outlines, flat spot colours,
halftone shading, labelled callouts). Everything is canvas or SVG drawn
in code; no image assets to start with.

- **Mimic board** (top): the schematic. Real plants had wall diagrams of
  the coolant loop with lamps, so it belongs in the room. Shows:
  - the core in cutaway, with graphite stack, the rod bank moving to its
    actual depth, and channels shaded from blue (water) to white (steam)
    by steam fraction, glowing hotter with fuel temperature;
  - drum separators, main circulation pumps (flow pulses along the
    pipes), turbine-generators spinning at a speed matching output,
    condenser and feedwater return;
  - a grid line out to the dispatcher.
  It's for effect only: it shows sim state and takes no input.
- **Round core map**: the RBMK's circular board of lamps, one per channel
  or rod. Here it doubles as the rod-bank readout and flickers with
  local power.
- **Gauges** (below): analogue dials for power (MWt and MWe), core
  temperature, pressure and steam fraction, plus the period meter
  (doubling time), whose needle swings into the red. Lamps for dryout,
  relief valves and fuel damage.
- **Controls**: a rod-bank lever, a pressure knob, and AZ-5 behind a
  flip-up cover.
- **Side**: a teletype for dispatcher orders and inspector notes, and a
  dot-matrix printer for the margin printout. The paper scrolls.
- **Rating** as a "shift supervisor's mood" dial, or a plain bar.
- **Phone**: everything stacks; the mimic board shrinks to a strip.
- **Slow motion**: the panel's hum drops in pitch, lamps flash.
- **Meltdown**: the cutaway shows the lid going up. Then the end screen.

## Code layout (following the repo's other toys)

```
rbmk/
  index.html, style.css     panel UI, How to play card
  RULES.md                  player-facing rules
  DESIGN.md                 this file
  src/sim.js                // @ts-check, pure, fixed step; floats with + − × ÷ only (as Wooden Ships)
  src/rng.js                seeded RNG for orders
  src/orders.js             order generator (pure, seeded)
  src/main.js               loop, input, time scaling, settings
  src/render.js             gauges, period meter, chart
  src/audio.js              hum, alarms, slow-motion pitch
  test/sim.test.js          xenon pit timing, tip effect, prompt-critical threshold, scram outcomes
  test/orders.test.js       schedule, trap odds, rating, inspections
  src/upsets.js             plant upsets (pump trips, bus faults): seed-only schedule
  test/upsets.test.js       upset schedule
  src/shift.js              fixed-tick loop: reactor + dispatcher + upsets, 30 ticks a second
  tools/headless.js         CPU operators: cautious, greedy, gentle, idle
```

- Fixed physics step (e.g. 20 ms of game time), with sub-steps whenever
  `λ·r/(1−r)·dt` would exceed ~0.05. That keeps explicit Euler stable as
  r nears $1.
- The doubling-time readout uses `Math.log`, but that's presentation,
  outside `sim.js`.
- **No page zoom on phones.** iOS Safari ignores the viewport's
  `user-scalable=no`, so a pinch anywhere on the panel zooms the whole
  page, and the player can get stuck zoomed in mid-shift. Do what the
  other toys do: `touch-action: pan-x pan-y` on `html, body` in
  `style.css`, `touch-action: none` on anything dragged (rod lever,
  pressure knob, canvas), and `preventDefault` on `gesturestart` and
  `gesturechange` in `main.js`. Things that scroll, like the teletype
  and printer paper, still need to pan. Check it on a real iPhone:
  Playwright on Linux can't reproduce Safari's page zoom.
- **Headless checks:** the *cautious* operator keeps ≥ 15 rods, refuses
  impossible orders and scrams when deep. It should survive long but be
  sacked eventually. The *greedy* operator meets every order at any
  cost and should melt down sometimes, usually after a pit. The *gentle*
  operator breaks the rule smoothly and should melt down sometimes too.
  The cautious mean score must beat every rule-breaker's: obeying the
  rule pays. The *idle* operator's shifts should end fast. If the
  cautious operator dies or the greedy one never does, the tuning is off.

## Headless tuning

`node rbmk/tools/headless.js N [key=value ...]` plays N shifts per
operator (seeds 1..N, cap 96 game hours) and prints PASS/FAIL against
the goals. Operators see only `readouts()`, the order, the rating and
the teletype, and act only through `tick()`'s input. They glance at the
panel every half second of *physics* time. Slow motion would otherwise
give them four times as many looks near the edge, on top of reading the
period meter exactly; it's there to bring a person closer to the bots,
not to make the bots faster (`glance=real` counts it anyway: greedy then
scores ~44 h, close to cautious). The shared controller turns
the gap to the order into a wanted growth rate on the period meter and
moves rods by a rule of thumb ($0.20 a rod).

- **cautious**: never below 16 rods, ramps no faster than a ~23 s
  doubling, scrams on any alarm. In a pit it aims high in the band and
  trades pressure for steam. Its controller gain (`kp`) is 0.3, the same
  as the rule-breakers', so the comparison is about the rule, not about
  driving skill (it was 0.15, which cost it ~16 h by itself).
- **greedy**: no rod floor, ramps at a ~11.5 s doubling, drops pressure
  when out of rods, AZ-5 on fuel damage.
- **gentle**: greedy's habits ramping at a ~15 s doubling (`gmax`
  0.045), so it never trips the period protection by ramping. The smooth
  rule-breaker: it dips below 15 rods only when a deep pit demands it
  (~3% of the shift), which is exactly when the rule binds.
- **idle**: touches nothing.

Results with the defaults before slow motion (seeds 1–40 / 101–200;
with it, see "Integration step" below):

| | cautious | greedy | gentle | idle |
|---|---|---|---|---|
| Sacked | 37/40 · 83/100 | 0 · 0 | 14 · 33 | 40 · 97 |
| Meltdown | 0 · 0 | 7 · 19 (all prompt, all after a pit) | 8 · 16 (same) | 0 · 3 (fuel) |
| Trip (safe) | 0 · 0 | 30 · 76 | 11 · 26 | 0 · 0 |
| Reached the 96 h cap | 3 · 17 | 3 · 5 | 7 · 25 | 0 · 0 |
| Median hours | 44 · 49 | 17 · 23 | 41 · 57 | 4 · 4 |
| Mean score (h) | 47 · 51 | 28 · 29 | 42 · 48 | 4 · 4 |

All checks pass on both seed sets. Obeying the rule pays, but against
the gentle rule-breaker only by 3–5 h; it's the most fragile check.
Idle can now melt down: untended, a pump trip nudges the reactor off
equilibrium, xenon burns off and power creeps up over hours (xenon
instability). Its check is "every shift over within 8 h".

**How we got here** (the hole: gentle scored ~72 h with no meltdowns).
Plant upsets alone didn't close it: with the old physics they left
gentle at 72 h and cost cautious ~5 h (the bots catch every surge, see
"Plant upsets"). What did: the low-margin void worth (gentle 72 → 44 h,
5 meltdowns in 40) plus `tipXenon` 2 → 3 (greedy meltdowns 4–10% →
~18%). A void gain above 4 didn't help: low-margin operators trip
earlier, from safer states. The inspector doesn't fix it either (visits
every ~2 h with a 40-point reprimand still left gentle at 58 h).

### Integration step (open)

Slow motion moved the meltdown counts, and the reason is the physics
step, not slow motion. `step` uses explicit Euler with sub-steps of up to
20 ms (`maxDt`). Snapshotting every greedy trip in seeds 1–40 and
replaying only the scram at finer steps:

- All 7 of greedy's meltdowns are scrams whose peak reactivity, at a
  converged step, is $0.987–0.993: just under the $0.995 cutoff. At
  20 ms Euler overshoots by $0.01–0.02 and tips them over. By 5 ms the
  peaks have converged and all 7 are safe.
- The clear-cut cases (the `sim.test.js` scrams in a deep pit) melt at
  every step size, so the trap itself is real; its *margin* was
  numerical.
- Slow motion takes a quarter-size step during the excursion, so it
  lands near the converged answer. With it on, greedy melts 4/40 and
  12/100, gentle 3/40 and 10/100, and the check "greedy: meltdown in
  15–60%" fails on both seed sets. Every other check passes; cautious
  still beats both rule-breakers (47 h against 29 and 44; 51 against 30
  and 49).
- With slow motion off and `maxDt` 0.002 (converged), greedy and gentle
  melt 0/40.
- `tipXenon` 4 or 5 at a converged step only reaches 2–4/40 for greedy:
  the tip alone won't restore it.

So the game as tuned rests on a numerical overshoot, and the browser
(slowed near the edge) would disagree with the headless tool if slow
motion were left off there. Fixing it means converging the step (`maxDt`
0.005, `maxRateDt` 0.0125: runs stay fast, 40 shifts in about a second
per operator) and retuning the trap (tip, void worth, cutoff, or the
operators) until breaking the rule costs again. Not done yet.

## Settings (presets, as in the other toys) (open)

Maybe three: **Pace** (relaxed / standard / brisk: the time scales),
**Dispatcher** (calm / demanding: order frequency and tolerances), and
**Instruments** (full / 1986: whether the margin printout exists at all).

## Two-player co-op (later)

A possible later mode, in the style of Spaceteam: two players on separate
devices, each with half the controls and half the instruments. Nothing is
built for it yet, but steps 2 and 4 should keep it cheap.

- **Networking is the repo's existing lockstep** (`multiplayer/lockstep.js`,
  as Dot Army and Wooden Ships use it). Each device runs the whole
  simulation, including the dispatcher, and only inputs are exchanged. Any
  deterministic dispatcher works, seed-only or state-aware.
- **Splitting the panel is presentation.** The adapter's `applyInput`
  accepts rod inputs only from one seat and pressure inputs only from the
  other. Each client draws only its own gauges.
- **Needs a fixed tick.** Lockstep needs both devices to step the same
  amount per tick (Wooden Ships uses 30 a second). `src/shift.js` does
  this (`TICK` = 1/30 s), and the headless tool already uses it, so
  `main.js` should too.
- **Slow motion has to live in `sim.js`.** If `main.js` worked out the
  slow-motion multiplier from the doubling time and passed a smaller dt,
  two devices could disagree. Computed inside the sim from `r`, it's
  deterministic.
- **Floats are already safe.** The + − × ÷ / min / max rule gives the same
  results on every engine, as in Wooden Ships.
- **The game design is the open part (open).** Spaceteam works because
  what you're told concerns your partner's controls. Here, for example,
  the rod operator could have the dispatcher teletype and the margin
  printout, and the pressure operator the period meter and the steam
  gauge. Rods and pressure are coupled, so the two players have to talk.
  The 1986 control room was also split between operators who each saw
  only part of the picture.

## Order of work

1. `sim.js` with tests: xenon pit timing, prompt-jump power, steam and
   temperature, the tip effect, scram outcomes, prompt-critical cutoff.
2. `orders.js` and the rating, with tests.
3. `tools/headless.js` with the cautious, greedy and idle operators.
   Tune `DEFAULTS` until they behave as described above.
4. A plain playable UI: numbers and sliders, real-time loop, time
   scaling, slow motion. Check the feel in a browser. *Built* (the
   panel, slow motion, the bypass, `tools/e2e.cjs`); the feel hasn't
   been playtested by a person yet.
5. The control-panel look: gauges, core map, teletype, printer.
6. The cutaway mimic board.
7. End screen: replay chart and point of no return.
8. `RULES.md`, the How to play card, links from the site index and
   `CLAUDE.md`, an e2e script.

Later: the turbine-test order (pump coastdown), two-player co-op (above), and plant efficiency if
pressure needs a reason not to sit at maximum.

## Open questions

- Visual details of the comic style, once there's something to look at.
- Settings presets (see above).
- **Retune at a converged step** (see "Integration step"). Blocks
  trusting any balance number.
- **The wait after AZ-5.** The shift ends when power falls below 1%,
  about 35 real seconds after a scram (8 s of rods, then decay on the
  delayed-neutron time scale, ~12 s per factor of e). On the test panel
  that's half a minute of nothing. Options: end at "rods fully in and
  power falling", or speed time up once the reactor is subcritical.
- **The rod readout is the true margin.** Rods go in one at a time and
  fully, so `readouts().rods` equals the margin the inspector checks,
  and the printout tells the player nothing new. Real ORM was a
  computed rod-equivalent; one fix is to make the margin the
  rod-equivalent of the reserve reactivity, lowered by xenon's skew of
  the flux, so it differs from the lever.
- The period meter shows `λr/(1−r)`, so reactivity can be worked out
  from it. That's faithful (a real period meter tells you the same), but
  reactivity isn't fully hidden.
