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

> Status: the night (`src/script.js`) is the default game in the browser,
> with varied shapes and red herrings; the open-ended shift is the other
> setting. The simulation (`src/sim.js`), the orders and rating
> (`src/orders.js`), plant upsets (`src/upsets.js`) and the fixed-tick
> shift loop (`src/shift.js`) are built and tested, and `tools/headless.js` plays whole shifts with CPU
> operators (results under "Headless tuning"). A plain test panel
> (`index.html`, `src/main.js`: numbers and sliders, step 4) is playable
> at `/rbmk/`, with slow motion and a short-period warning. All headless checks
> pass; nobody has playtested it yet.
>
> Built: the main circulation pumps replace coolant pressure as the
> player's second control, and pressure is held automatically ("Pumps
> replace pressure"). The sim, the CPU operators, the tests and the panel
> use the pumps, and every headless check passes with them. Measurements in
> other sections were taken with the pressure slider unless they say
> otherwise, and are kept as records.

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
| Rod bank (target) | 0–60 rods inserted, in quarter rods | Rods move one after another toward the target at a fixed speed. A rod's full stroke takes ~18 s on the real plant; 8 s here. A whole rod is ~$0.20, too coarse to steer with, so the buttons and arrow keys move a quarter. |
| Main circulation pumps (flow target) | 4–8 pumps' worth; 6 is nominal | Flow follows the target with a lag of a few seconds as pumps spin up or coast down. Replaces the coolant-pressure slider ("Pumps replace pressure"). |
| AZ-5 | button | Drives all rods in at the normal rod speed (on the real plant scram rods weren't faster) and locks the controls. The game ends when power has fallen, or melts down. |

One bank of 60 instead of 211 individual rods. The number inserted is
the operational reactivity margin (ORM); the real rule was 15 rods
minimum.

## What the player sees

The test panel was cut down after the first playtest, which found most of
the readouts had no clear use. "Casual players won't read the rules" is
the test: each thing on the panel has to say what to do about it.

- **The order**, with the **shift clock** beside it and a bar of the
  order's ramp and hold with a "now" marker, and the **rating** bar.
- **Output** (MWe) on a bar with the order's band shaded, and a diamond
  for where output is heading in 15 s. The diamond is the period meter in
  a form you can act on: it's output × e^(15 s × growth rate), worked
  out in the interface, so it moves the moment reactivity changes. Keep
  it in the band. It turns red, and the trend word reads EXCURSION, at the
  short-period warning (`alarmDoubling`, 15 s). The doubling time itself
  isn't shown: as a number it had no visible consequence.
- **Fuel temperature** and **steam**, as small bars with their red zones
  (fuel damage above 1200 °C; dryout when power outruns the pumps).
- **Rods and pumps**: the slider thumb is the target, a mark under it
  where they really are. The rods slider is red below 15 rods (the rule).
  The pumps' mark is the flow actually reaching the core, so a trip shows
  as the mark dropping away from the thumb.
- **Lamps**: power surge (the short-period alarm), pump trip, cavitation
  (new, "Pumps replace pressure"), dryout, relief valves (now only in a
  turbine trip), fuel damage, scram (AZ-5 pressed), output low and output
  high (out of the order's band: amber before the deadline, red after).
  The grid is fixed, so cavitation took the relief valves' tile: they lift
  only in a turbine trip now, which is neither the operator's doing nor
  theirs to act on, and the teletype still prints them. The lamps' text went
  down a step (11 to 10 px) so CAVITATION fits a phone's tile.
  Amber stays lit; red flashes, except scram. In band, the order lamps are
  dark and the band on the output bar lights green. Slow motion has no
  lamp, since it only ever lit with the power surge and told the player
  nothing; the clock pulses while it holds time back.

Dropped from the panel: thermal power (always MWe ÷ 0.31), the separate
rods and flow gauges (the sliders show them; flow was dropped as a gauge
when it couldn't be controlled, and comes back as the pumps' slider), the
pressure slider (now automatic), and the **margin printout**. The sim still
computes the printout (the cautious bot reads it), but with rods moving
one at a time it equals the rods reading a few minutes ago; see "Open
questions".

Hidden: iodine, xenon, and total reactivity.

## State

```
C      precursor level (power-like, normalized: 1.0 = nominal at steady state)
n      power (fraction of nominal), derived from C and reactivity
rods   actual bank depth, 0..1   (rodsTarget)
flow   main pump flow, 1 = six pumps   (flowTarget; upsets cut it)
P      drum pressure, bar        (held at 70 by the regulator; turbine trips push it up)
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
  that; we cut to the explosion.) The game calls it at $0.985
  (`promptLimit`), a 0.13 s doubling time; see "Integration step" for why.
- A rod movement changes r, which changes n *at once* (the prompt jump),
  then C follows over seconds. A scram drops power promptly to
  `C/(1 − r)`, then it decays on the delayed-neutron time scale.
- λ is the knob that sets how fast the reactor feels. It can be raised
  for arcade pacing without changing the shape of anything.

## Steam and temperature

```
T_sat(P)  ≈ 270 + 1.0 · (P − 55) °C        steam tables: 55 bar ≈ 270, 70 ≈ 286, 80 ≈ 295
alpha_eq  = alphaMax · (n / flow) / (n / flow + n0) − kP · (P − 70) − kF · (flow − 1)    clamped
alpha     → alpha_eq   with τ ≈ 2 s
quality   → n / flow   with the same τ (1 at full power on six pumps)
dTf/dt    = (600 · n − (Tf − T_sat(P)) · h(quality)) / 5 s
            (steady state: Tf = T_sat + 600 · n / h)
```

- **`flow`** is main-pump flow, 1.0 with six pumps running. The player
  sets its target ("Pumps replace pressure"); plant upsets cut it
  ("Plant upsets"), and so does the turbine test's coastdown.
- **Flow divides power, and is an offset too.** In `alpha_eq`, halving
  flow does to the steam what doubling power does, so its effect is big
  at low power, where the curve is steep, and small near full power. That
  alone was too weak to replace pressure (measured below, "Pumps replace
  pressure"), so flow also takes a slice off the steam at any power
  (`alphaPerFlow`, kF = 0.2), the way pressure does (`alphaPerBar`). That
  term is a game number, not physics.
- **Why `n / (n + n0)`:** steam rises steeply with power at low power and
  flattens near full power. Paired with Doppler (linear in power), it
  makes the **power coefficient positive below roughly 25–35% power** and
  negative above. Tune that crossover with n0. The real RBMK had a
  700 MWt (22%) minimum-power rule for this reason. At low power the
  reactor wobbles and has to be ridden; at high power it settles itself.
- **Flow is a fast, double-edged control** (it takes over what pressure
  did; "Pumps replace pressure"):
  - Less flow → more steam → more reactivity, fast. It's a quick way to
    add power, and it destabilizes.
  - More flow → less steam → *less* reactivity. That has to be made up by
    pulling rods, so **steadying the reactor with the pumps eats your rod
    margin**. The coupling is real.
  - At high power and low flow, the channels dry out. Dryout is decided by
    steam *quality* (power over flow), not the steam fraction, as real
    dryout (critical heat flux) is: the fraction flattens out at high
    power, quality doesn't. Past `dryoutRatio` (1.35), `h` collapses and
    the fuel heats. Left alone, the hotter fuel's Doppler pulls power back
    and the fuel settles near 1000 °C, below damage; an operator who pulls
    rods to chase the lost output burns it (two rods melts it in two
    minutes on four pumps). That sets a floor on flow at high power.
  - At low power and high flow, the pumps cavitate (below). That sets a
    ceiling on flow at low power.
- **Pressure** is held at 70 bar by the regulator, as the real plant's
  turbine controls held the drums near 6.9 MPa. It still moves in a
  turbine trip, and above ~78 bar the relief valves lift.
- **Plant efficiency is fixed** at ~31%: MWe = MWt × 0.31. If playtesting
  shows everyone parks at full flow at high power, the first cost to add
  is the pumps' own draw: each main pump's motor takes several MW of the
  unit's output (5.5 MW, from memory, not checked), so more pumps means
  more reactor power for the same order **(open)**.

## Pumps replace pressure (built)

The player's second control becomes the main circulation pumps, and drum
pressure goes back to being held automatically. Decided in conversation
with the owner, December 2026, while talking through two-player co-op.

**Why.** In the real RBMK, drum pressure was a regulated quantity, held
near 6.9 MPa by the turbine control system; operators had the setpoint,
but nobody steered the reactor by moving it. The pumps were the operator's
equipment: eight main circulation pumps, normally six running and two on
standby (from memory, not checked). The pressure slider was a game
invention, chosen because it's a fast, double-edged control (Steam and
temperature). Flow does the same job through the same formula, so the
swap keeps the game and makes it truer. It also gives a two-player mode a
second job a person would recognize ("Two-player co-op"). (Not quite the
same job, it turned out: "Measured, and what changed", below.)

Found since (December 2026): flow was matched to power by large throttle
valves on the pump discharges, and fewer pumps ran during start-up and
shutdown ([NEI](https://www.neimagazine.com/analysis/chernobyl-26-april-1986_3602864-3602864/),
[INSAG-7](https://www-pub.iaea.org/MTCD/publications/PDF/Pub913e_web.pdf));
below 500 MWt each pump was throttled from 8000 to 6000–7000 m³/h (a
Wikipedia copy, not checked further). So a continuous throttle is true to
the plant. Nothing found supports running far below four pumps' worth.

**The control.**

```
flowTarget  0.67–1.33        4 to 8 pumps' worth; 1.0 = six pumps, nominal
pumpFlow    → flowTarget     lag pumpTau ≈ 3 s (pumps spin up, coast down)
flow        = max(minFlow, pumpFlow · (1 − upset losses))
```

- `setControls` takes `flowTarget` in place of `pTarget`; `pTarget` stays
  in the state, fixed at 70 bar, so turbine trips still push pressure up
  past it.
- Flow linear in pump count is a game simplification; real pumps in
  parallel give less than proportional flow.
- **Continuous, as a throttle** (decided with the owner): the running
  pumps are throttled, so the setting is continuous, drawn as pumps (the
  slider spans 4 to 8, the lit pumps follow it, the last one partly).
  The keys move it a quarter pump, as they move the rods a quarter rod.

**Cavitation: the cost of too much flow.** At low power the unit makes
little steam, so little cold feedwater is added to replace it, and the
water coming back to the pumps is close to boiling. Run many pumps then
and the water flashes to steam at the impellers. That was a known risk in
the 1986 test, with all eight pumps on at low power.

```
inlet margin ∝ n / flow          feedwater ∝ steam made ∝ n; recirculation ∝ flow
cavitating   when n / flow < cavRatio
```

- Amber lamp as the margin nears `cavRatio`, red while cavitating.
- While red, a dose builds; at a threshold one pump trips (a pump-trip
  upset, decided by state alone, so lockstep-safe). So overcooling a
  reactor in a pit gets you exactly the upset that hurts most in a pit.
- `cavRatio` 0.08, amber below `cavWarn` 0.1, a trip after `cavTrip` 5
  physics s of red (the dose decays as fast when not): eight pumps
  cavitate below about 11% power, six below 8%, four below 5%. The pit's
  lowest orders are 100 MWe (10%), so eight pumps there cavitate and six
  show amber. Not playtested.
- Cavitation is watched only while the operator has the controls: after
  AZ-5, power falling away isn't the pumps' doing.
- In a pit the reactor wants reactivity, and cutting flow gives it (more
  steam), but low-power steam is the unstable kind (positive power
  coefficient). The pumps are pulled both ways there, which is the point.

**What pressure's three jobs become.**

| Job | With pressure | With pumps |
|---|---|---|
| Fast reactivity lever | Lower pressure, more steam | Less flow, more steam |
| Cost of playing safe | High pressure eats rod margin | High flow eats rod margin |
| Cost of the other extreme | Low pressure at high power: dryout | Low flow at high power: dryout |
| Hard limit | Relief valves above 78 bar | Cavitation at low power, natural circulation (30%) at the bottom |

**What else changes.**

- **The rules.** "By the book" was at least 15 rods and never setting
  pressure above the relief valves. The pressure half goes, since the
  operator no longer sets it. Running cavitating doesn't break the rules:
  its cost is the pump trip.
- **The rating** loses "−10 per hour the relief valves are open": with
  pressure automatic they only lift in turbine trips, which were never
  charged.
- **Plant upsets.** A pump trip's loss becomes a share of the running
  flow. The standby pump still starts by itself after the hold in the
  one-player game; whether the pump operator starts it by hand in co-op
  is in "Two-player co-op". A turbine trip still raises pressure, and an
  operator who pulls rods through its dip still gets a surge when it
  falls back.
- **The night's opening** balanced quarter-rod rounding with pressure
  (69.4–71 bar); it balances it with flow instead.
- **The CPU operators** move flow where they moved pressure: cautious
  throttles down for steam at its rod floor in a pit (as it lowered
  pressure), opens the pumps up and drives rods in on dryout; greedy
  throttles down when out of rods; every operator throttles down while
  the cavitation lamp is lit; the human bot moves the pumps a quarter
  pump a look. The numbers under "Headless tuning", "The night plan" and
  "Difficulty and pacing" were measured with pressure.
- **The panel** swaps the pressure slider for the pumps (keys ← →, as
  before) and adds the cavitation lamp. The How to play card's pressure
  lines are rewritten, proposed to the owner word for word.


**Measured, and what changed.** Through `n / flow` alone, the pumps'
whole range (4 to 8) moved the steam fraction far less than the pressure
slider's 55–80 bar did (`alphaEq`, December 2026):

| Power | Steam swing, 4→8 pumps | Steam swing, 55→80 bar |
|---|---|---|
| 10% | 0.094 | 0.250 |
| 50% | 0.051 | 0.250 |
| 100% | 0.030 | 0.250 |

Two consequences, and what was done about each:

- **Dryout became unreachable** (the most steam any flow gave was 0.49,
  under the 0.58 dryout point). The physics agrees that the steam
  fraction flattens at high power; what the game had wrong was deciding
  dryout by it. Dryout now follows quality (power over flow), above.
- **A by-the-book player couldn't hold a xenon pit.** Cautious held
  150–300 MWe pits by going down to 58–61 bar (about +0.12 steam); four
  pumps give about +0.03 there. Cautious shifts sacked within 10 hours
  went from 4 to 10 of 40 (the check allows 6), with or without
  cavitation, and a throttle down to two pumps' worth still left 8. So
  flow also moves the steam directly (`alphaPerFlow` 0.2): four pumps now
  give a pit +0.11, about what 58 bar did. Since that makes every flow
  loss make more steam, the upset losses were shrunk to make the steam
  they made before, matched at ~30% power, where upsets are dangerous:
  pump trips 10–15% → 4–5%, bus losses 60–70% → 23–28%, the coastdown
  50–65% → 19–26%, a cavitation trip 6%. They're game numbers now, smaller
  than the flow really lost. At full power a trip is a little stronger
  than before (doubling ~290 s against over 300 s).
- **Side effect:** throttling down at full power is a real power lever
  now. Five pumps left alone take power to ~117%, which dries out; held
  at the order with rods, five pumps are fine.

With the pumps, every check passes: `headless.js 40`, `100 seed=101`,
`200 script=1` and `200 levels=1` (55 of 55). Night scores (handovers,
meltdowns), 200 nights a level:

| | cautious | human | gentle | greedy |
|---|---|---|---|---|
| easy | 90.9 (200, 0) | 89.7 (200, 0) | 81.3 (170, 24) | 78.5 (151, 24) |
| normal | 90.6 (198, 0) | 84.7 (191, 0) | 80.0 (167, 21) | 75.3 (149, 20) |
| hard | 87.3 (194, 0) | 82.1 (190, 0) | 80.4 (169, 22) | 75.0 (150, 27) |

The human bot does a little better than it did with pressure (86.7,
80.0, 80.0): the night got slightly easier for a careful person. In the
open-ended game, cautious's median shift is 48 h (51 with pressure) and
greedy melts down in 7 of 40.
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
- **No automatic AZ-5.** There was one: below a 10 s doubling time
  (`tripDoubling`) AZ-5 fired by itself, so that a low margin was fatal
  even to an operator who never pressed it. The first playtest took it
  out: it ended shifts with a fumble on the slider (three rods out at
  full power tripped in 0.4 s), and it took away the one decision that
  makes AZ-5 dramatic, whether to press it. Now a short period
  (`alarmDoubling`, 15 s) is only a warning, slow motion eases time down,
  and the player chooses how to wind it down: insert rods steadily (one
  at a time, no tip effect, always safe, slow) or press AZ-5 (fast, safe
  with a healthy margin, prompt critical from a pit with few rods in).
  From full power, ten rods yanked out and put back within 6 s is
  survivable either way; inserting does less fuel damage. Without the
  trip, the headless rule-breakers only melted down when their CPU
  panicked into AZ-5 (see "Headless tuning"), which is the point: the
  1986 lesson is now the player's own hand on the button.
- **Plant upsets** don't end the shift by themselves. They make steam
  surge, and a surge you don't catch with rods runs away.
- **AZ-5**: rods drive in. Once they're all in, with power falling and
  the fuel cooling, the shift ends cleanly. Score = shift time. Scrammed from
  30 rods it's dull and safe. Scrammed from 5 rods in a xenon pit with
  flow cut back, the tip effect plus steam can push r past $1.
- **What the authorities make of AZ-5** (`scramVerdict` in `shift.js`,
  worked out the moment it's pressed, on a copy of the game):
  - **Decorated for heroism**: the operator kept to the operating rules
    all shift (never fewer than 15 rods in, never above the 78 bar relief
    pressure: `byTheBook`, from `game.book`; the pressure half goes with
    the pressure slider, "Pumps replace pressure") and the reactor, left alone,
    would have melted down within 30 physics seconds (`wouldMelt`: the
    rods stopped where they are, pressure held, upsets still arriving).
  - **Sacked**: a meltdown was coming but the rules had been broken, or
    a warning was showing (a lamp, or power doubling in under 30 s) but
    nothing worse was coming.
  - **Put on trial for sabotage**: nothing was wrong at all.
  - A scram that goes prompt critical is a meltdown, whatever the verdict.

  Why the rules and not "was AZ-5 necessary": probed on the headless
  bots' scrams, steady rod insertion saved every one, even started 20 s
  late, so AZ-5 is never strictly necessary,
  and "left alone, it melts" alone held for almost every scram during a
  surge, including the operator's own rod pulls. The rule is what the
  inquiry would ask. The look-ahead is physics time because 30 real
  seconds in slow motion is only ~7.5 s of reactor. It's short because
  each physics second is two game minutes of xenon: at 60 s, a night's
  xenon burning off ran almost any frozen reactor away, and the headless
  quitter (below) was decorated 75 times in 100 for scramming at its
  first warning. At 30 s it's 0; at 20 s the greedy bot's heroic scrams
  in the open-ended game go too. Seeds 101–200, open-ended: greedy's 44
  safe scrams were 15 heroic and 29 sacked; cautious never scrams. How to
  score these is the night plan's experiment (below).

**Score.** Open-ended: total hours on shift (the rating already punishes
time out of tolerance, so the score doesn't count it a second time); 0
for a meltdown. The night: the rating at the 08:00 handover, or at a
heroic AZ-5. Any other safe AZ-5 is a bail-out and scores the rating
times the share of the night worked. A sabotage AZ-5, a sacking or a
meltdown scores 0. (The night first scored only handover and heroism;
once AZ-5 turned out never to be necessary, below, a safe shutdown had
to be worth something, or AZ-5 had no use.)

## Is AZ-5 ever necessary? (no)

The first open question asked for heroism judged by necessity: after a
reaction delay, would steady insertion still melt where AZ-5 saves the
reactor? Measured, it can't be met in this model without breaking
something else.

- **The probe** (`headless.js probe=1`, `tryResponse` in `shift.js`): at
  every upset in 200 nights, on copies of the game, hands off, insertion
  now, insertion after 1.5 physics s, AZ-5 after 1.5 s. Of 1,365 upsets,
  insertion after the delay saved every one; AZ-5 only ever made things
  worse, and only below 15 rods.
- **Hands off isn't a danger measure.** Every hands-off meltdown after an
  upset is fuel melting, 26–58 s in, whatever the upset: a single pump
  trip at full power melts as surely as a bus loss in a pit. So "would
  melt if left alone" (the old verdict, and the "procedure" alternative)
  only measures whether the operator touched anything for 40 s.
- **Why insertion always wins.** The normal drive moves the bank at a
  scram's speed (`travel = h / strokeTime`: 7.5 rods/s, ~$1.5/s), at full
  rate from the start and with no tip, while AZ-5 starts slowly (a
  smoothstep) and adds reactivity for its first ~1.5 s. A surge does its
  damage in 2–5 s, exactly that window. Most of a surge is feedback
  (steam → power → steam), which any insertion breaks.
- **The danger map** (`tools/danger.js`): for steady states across
  power and xenon, each upset with insertion and with AZ-5 after the
  delay, as routine (.), needs AZ-5 (!), AZ-5 fatal (x) or lost (#).
  With the defaults there's no "!" anywhere. Where insertion does lose
  (#), the margin is low, and a low margin also makes the tip fatal: the
  two come from the same cause.
- **Tried, none made AZ-5 necessary:** the normal drive at 3, 2, 1.5, 1
  and 0.5 rods/s; void worth growing with xenon; faster steam (`alphaTau`
  1, 0.5); deeper flow losses (natural circulation down to 10%); a slow
  coastdown (flow falling over 15–30 s). At 1.5 rods/s or less the
  greedy bot's ramps overshoot and it panics into AZ-5.
- **The one window**: a drive of 0.25 rods/s (what "one rod after
  another, 8 s each" above literally says; the code is ~30× faster).
  Then a diagonal band of low-power states needs AZ-5. But on Hard that
  is 7.5 rods a game hour, slower than xenon burns off after a pit, so
  cautious was sacked 55 times in 200 nights; and part of the band was
  xenon burning off during the map's 60 s look-ahead (two game hours on
  Hard). At Easy's pace it vanished.
- **What the map does show**: in some states that keep the rules, AZ-5
  is the deadly response. At 4–6% power, xenon 1.3 and 20–21 rods, a bus
  loss is routine with rods and prompt critical with AZ-5. That's the
  deception the night wants, and the reason the cautious bot now reads
  the margin before pressing AZ-5 (below).

So AZ-5 became a bail-out (Score, above), and the medal stays as it was:
a rare verdict, not a goal.

## Plant upsets

Implemented in `src/upsets.js` (the schedule) and `sim.js` (`startUpset`,
the flow profile). Main circulation pumps trip; flow falls, steam surges,
and the period shortens. That's the 1986 trigger: the pumps coasting down
during the turbine test.

| Kind | How often | Flow lost | Profile (physics s) |
|---|---|---|---|
| Pump trip (one pump) | gaps 1 min–8 h: ~every 4 game hours | 10–15% | falls over 1 s, holds 5–15 s while the standby pump starts, recovers over 5 s |
| Bus fault (a 6 kV bus and its pumps) | gaps 1 min–48 h: ~once a game day | 60–70% | falls over 1 s, holds 10–30 s, recovers over 5 s |
| Turbine trip (the night plan only) | 0–3 a night | none: pressure rises 6–10 bar | rises over 1 s, holds 10–20 s, falls back over 5 s |

A **turbine trip** shuts the steam in: pressure rises past whatever the
operator set, the relief valves lift, steam falls and power dips. Left
alone it's harmless; an operator who pulls rods to hold the band through
the dip gets a surge when the pressure comes back. It doesn't light the
pump lamp, its relief-valve time isn't charged to the rating, and it
doesn't break "by the book" (which now counts the pressure the operator
set, not the pressure in the drums).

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
  rods in and 28 s with 13 rods, in two seconds. Catch it with rods; an
  operator who panics into AZ-5 mid-surge in a pit below the rule melts
  the core.
- **What the player sees:** `readouts()` has `flow` and `pumpLamp`.
  `startUpset` returns an `upset` event and the sim emits `upsetEnd`;
  the teletype will print them ("02:14 MCP-4 TRIPPED. STANDBY
  STARTING.", "02:14 6 kV BUS 2 LOST. MCP-1,2,3 TRIPPED."). No warning
  beforehand.
- **Tried and dropped: a low-flow trip.** The real plant had AZ-5
  signals on loss of pumps, so the first version tripped below 70% flow.
  But a trip that fires on the upset itself fires at r ≈ 0, before the
  surge: from almost any state it's a safe, shift-ending scram, so it
  cost every operator the same and never told them apart. (The period
  trip that replaced it is gone too; see "Losing and ending".)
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
- **Rating** starts at 80, so good play shows (it started at 100, the
  cap, and the first playtest found it only ever went down):
  - +20 per hour in band after the ramp allowance (`holdRate`), fading
    linearly to nothing by 18 game hours (`holdFade`, 9 real minutes);
  - −40 per hour out of band after the ramp allowance (about 1 real
    minute out of band from the start to sacked);
  - +5 when an order ends with at least 80% of its hold in band ("met"),
    capped at 100. Otherwise it's "missed", with no extra penalty;
  - −10 per hour the relief valves are open. (Goes with the pressure
    slider: once pressure is automatic they only lift in turbine trips,
    which aren't charged.)
  - At 0 you're sacked. After AZ-5 or a meltdown the rating freezes.

  Why the fade: what ends a good shift is the trap, an urgent rise out
  of a xenon pit that a rule-follower can't make in 15 minutes (each one
  costs 35–70 points). A steady gain that lasts all shift heals that
  between traps, and the cautious bot then reached the 96 h cap in 28 of
  40 shifts, even at +5 an hour. Fading the gain keeps the early shift
  forgiving and the late shift as hard as before, the way tolerances
  tighten.
- **Inspections**: about one every 8 hours (gaps uniform between 1 minute
  and 16 hours). The inspector checks the *true* margin, and the visit
  reaches the teletype 30–60 minutes later ("Inspector visited 03:40.
  Margin 11 rods. Reprimand."), so its timing can't be gamed. Below 15
  rods costs 25 points, charged when the report arrives. The rule exists
  but is enforced only sometimes, which is also faithful, and it gives
  the player a reason to keep out of the slider's red zone.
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

**Slow motion**: when the doubling time drops below ~20 s, the global
multiplier eases from 1 down to ~0.25 (sound drops in pitch, alarms
sound). The player gets a few extra seconds to react near the edge. Past
prompt critical it's over, in slow motion.

Built as `slowFactor` and `advance` in `sim.js`. The factor is linear in
the growth rate λr/(1−r) (no log), from 1 at a 20 s doubling time
(`slowDoubling`) to 0.25 (`slowMin`) at 10 s (`slowFull`), and it
stays at 0.25 for anything shorter, a scram's tip excursion included.
`advance(s, dt)` works it out once from the last step's r and steps `dt ×
slow` of physics; `shift.js` calls it every tick, so a tick is always the
same real time and two devices agree. `slowMin` 1 turns it off. In the
browser, it's what gives a player time to react to the short-period
warning.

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

A 1980s control desk on the night shift, dark like the rest of the toys:
amber seven-segment LED counters (unlit segments faintly visible, a
fixed number of digits so nothing changes width), LED bar graphs,
annunciator lamps behind frosted lenses that glow like incandescent bulbs
(and warm up and fade over about 0.1 s), and a teletype printing on paper.
No props: no round dials, levers or knobs. The playtests settled what's on
the panel ("What the player sees") because each readout says what to do;
the look changes how it's drawn, not what it shows. A bar with a band and
a diamond reads faster than a needle on a dial.

- **Panel**: built (step 5). Counters are `src/seg7.js` (inline SVG,
  redrawn only when the text changes); bar graphs, lamps and paper are
  CSS. The digits stay amber, though amber is also the warning color:
  red would mean danger everywhere.
- **Cutaway** (step 6): the reactor and its steam circuit as an 80s
  educational comic panel (bold ink outlines, flat spot colors,
  halftone shading), drawn in SVG from a few readouts: the six rods drawn
  move as the 60 do (some fully in, one moving), channels pale from
  water to steam, fuel glows with temperature, pipes carry flow at the
  pumps' speed. Each rod shows its graphite displacer and the water
  column below it, which is the tip effect in one picture. No lettering
  on the panel (the owner's call); a labeled copy for How to play is an
  open question. Dimmed slightly, as a wall chart under night lighting.
  For effect only: it shows sim state and takes no input. Placement: on
  desktop above the teletype, on phones at the top of the scrolling
  middle, sideways under the gauges. To do from the mockup: boiling that
  shows (bubbles thickening with steam), a stronger fuel glow, a cleaner
  line out to the grid.
- **Not planned**: the round core map and the dot-matrix printer (the
  margin printout is off the panel).
- **Phone**: portrait pins the order and output above, the controls
  below, the rest scrolls between; held sideways, everything fits on one
  screen (#154).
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
  pump control, canvas), and `preventDefault` on `gesturestart` and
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
  when out of rods. It presses AZ-5 the way a person seeing a runaway
  would: on fuel damage, when the warning is lit with output over the
  band, or below an 8 s doubling (`panicDoubling`). Before the automatic
  AZ-5 was removed it only scrammed on fuel damage, which is too late to
  matter; with the trip gone and that habit kept, greedy scored 56 h to
  cautious's 47 and almost never melted. The trip had been standing in
  for the operator's panic.
- **gentle**: greedy's habits ramping at a ~15 s doubling (`gmax`
  0.045), so its ramps stay out of the warning. The smooth
  rule-breaker: it dips below 15 rods only when a deep pit demands it
  (~3% of the shift), which is exactly when the rule binds.
- **idle**: touches nothing.

Results with the defaults, slow motion on (seeds 1–40 / 101–200),
after the automatic AZ-5 was removed and the rating changed:

| | cautious | greedy | gentle | idle |
|---|---|---|---|---|
| Sacked | 37/40 · 82/100 | 6 · 12 | 14 · 32 | 40 · 99 |
| Meltdown | 0 · 0 | 7 · 17 (all prompt, all after a pit) | 13 · 28 (same) | 0 · 1 (fuel) |
| AZ-5, safe | 0 · 0 | 19 · 44 | 6 · 14 | 0 · 0 |
| Reached the 96 h cap | 3 · 18 | 8 · 27 | 7 · 26 | 0 · 0 |
| Median hours | 52 · 53 | 17 · 38 | 41 · 60 | 3 · 3 |
| Mean score (h) | 50 · 53 | 38 · 45 | 42 · 48 | 3 · 3 |

All checks pass on both seed sets. Obeying the rule pays, against the
gentle rule-breaker by 5–8 h; it's still the most fragile check, and
cautious reaching the cap in 18 of 100 is close to the 20% limit.
Every meltdown is the CPU's own AZ-5 from a pit. That depends on how the
CPUs panic (`panicDoubling` and the over-the-band rule), which is a model
of a person, not a measurement of one: a player who never presses AZ-5
won't melt that way, but will be sacked in the traps, as cautious is.
Idle can melt down: untended, a pump trip nudges the reactor off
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

### Integration step, and why the cutoff is $0.985

Adding slow motion cut the meltdowns (greedy 7 → 4 of 40), and the
reason was the physics step. `step` uses explicit Euler with sub-steps
of up to 20 ms (`maxDt`). Snapshotting every greedy trip in seeds 1–40
and replaying only the scram at finer steps:

- All 7 of greedy's meltdowns were scrams whose peak reactivity, at a
  converged step, is $0.987–0.993: just under the old $0.995 cutoff.
  At 20 ms Euler overshoots by $0.01–0.02 and tipped them over. By 5 ms
  the peaks converge and all 7 are safe.
- The clear-cut cases (the `sim.test.js` scrams in a deep pit) melt at
  every step size, so the trap was real; its *margin* was numerical.
- Slow motion takes a quarter-size step during the excursion, so it
  landed near the converged answer, and "greedy: meltdown in 15–60%"
  failed. With a converged step and no slow motion, greedy and gentle
  melted 0/40. A stronger tip (`tipXenon` 4–5) only got greedy to
  2–4/40.

**Fix: lower the cutoff, not the step.** `promptLimit` 0.995 → 0.985
puts the line below that cluster of near misses, so they melt whatever
the step. The outcome no longer hangs on the integration error: greedy
melts 10/40 at 20 ms and 10/40 at 5 ms (at 0.98: 19 and 18). That also
means slow motion's speed, or a Pace setting, can't change who melts.
The step stays 20 ms. A finer one would have been cheap (5 ms is still
40 shifts in about a second), but it isn't needed. $0.985 is still a
runaway: a 0.13 s doubling time. 0.98 was the other candidate (greedy
19/40, gentle 17/40); 0.985 was picked as the smaller change, with
gentle still clearly behind cautious.

## The night in the browser

- **Start**: the teletype opens with the day shift's history, the clue to
  how much xenon is coming: "SHIFT 7 BEGINS. UNIT AT HALF POWER SINCE
  16:00, 23.5 RODS IN." (the hour is 24 − `dayHours`).
- **Teletype**: the plan's notes (test scheduled, postponed, cancelled),
  the test order ("DISPATCH: TURBINE TEST. HOLD 180 MWe ±40 TO 04:10."),
  the coastdown ("TURBINE 8 RUNDOWN STARTED. MCP-5,6,7,8 COASTING DOWN.")
  and handover. An order that runs past 08:00 says "HOLD TO HANDOVER", and
  on the last order the timeline reads "handover 08:00".
- **End**: at 08:00, SHIFT HANDED OVER, scored by the rating. A heroic AZ-5
  scores the rating at the scram, any other safe AZ-5 the rating times
  the share of the night worked; a sabotage AZ-5, a sacking or a meltdown,
  0. The open-ended shift still scores hours.
- **Turbine trips** have teletype lines of their own: "TURBINE 7
  TRIPPED." and "TURBINE 7 BACK ON LINE." (turbine 8 is the test
  turbine).
- Refusal stays off (it wasn't a real decision; below).
- `?debug&handover=H` ends the night at H:00, for the e2e.

## The night: design intent

Decided after the night plan experiment, for the night as the main game:

- **Unpredictable, for replay value.** Telling which events only need
  rebalancing and which lead to an excursion should take a real
  understanding of the reactor's state (xenon, rod margin, power level,
  flow), not of event names. The same event should be harmless in one
  state and deadly in another, and the order of events should mislead,
  not just vary.
- **Every night guarantees the 1986 conditions** at some point: low power,
  a xenon pit, and the temptation to pull rods below the 15-rod minimum.
  What happens in or around them must not be predictable.
- **No fixed shape.** The first plan always runs load following, one pit,
  then a trigger at the end of the pit, so a player learns that danger
  comes when the pit ends. Triggers should land mid-pit or later too; the
  same events should come at harmless moments (a test or an urgent rise
  from a healthy state, a bus loss at full power with plenty of margin);
  quiet stretches can come right before danger.
- **Red herrings**: scary but harmless events (big surges at full power
  with margin, relief valves, short power surges you can catch). Scramming
  at every alarm should lose, and so should ignoring every alarm.
- **Clues, not labels.** A skilled player should have things to read, such
  as the day shift's history on the teletype (how long the unit has held
  half power). Clues inform; they never give it away.
- **Difficulty is a setting** (above, "Settings"): with a fixed 8 game
  hours, shift length is pace, plus possibly tolerances, pit depth and
  trigger danger.

Plan of work, in order: (1) settings, *built*; (2) the night playable in
the browser, *built*; (3) earn heroism (the first open question), *merged
into (4)*: AZ-5 is never necessary here, see "Is AZ-5 ever necessary?";
(4), *built*: variety and
deception, with headless checks that every event type, red herrings
included, sometimes ends harmlessly and sometimes doesn't, that a bot
scramming on event names does worse than cautious, that cautious never
melts, and that where danger arrives varies; (5) difficulty and pacing,
each level with its own checks, and the rating retuned for 8-hour nights
(`holdFade` is 18 game hours, which a night never reaches), *built*: see
"Difficulty and pacing".

## The night plan (experiment, off by default)

A fixed 8-hour shift (00:00–08:00) that guarantees the 1986 conditions
at some point, and keeps what happens there unpredictable. It's
`src/script.js`, switched on with `script: 1` (`createGame` parameters;
`node rbmk/tools/headless.js 200 script=1`). In the browser it's the Night
shift (the default setting).

- **Start**: the day shift's half power, held 2–10 hours (the seed's
  pick) after full power, so iodine and xenon start high and the pit
  comes inside the shift (1986: cut to half power at 13:05 on 25 April,
  held until about 23:10; WNA's sequence of events). A first try started
  from equilibrium at half power: the pits only reached Xe 1.0–1.1,
  greedy never went below 28 rods, and nobody melted in 100 nights.
- **The pit**: one low hold, 100–250 MWe, given any time from 00:00 to
  05:30 and held 1–2.5 hours, over 45 minutes before handover if it can
  be. The only low hold of the night; the other orders are load
  following. (It was 00:30–02:00 and 2–3 hours, so every night had the
  same shape: load following, the pit, the trigger at its end.)
- **What happens to it**, equally likely: nothing; an urgent rise; the
  turbine test (an order to hold a target, with a coastdown 5–20 minutes
  in that takes 50–65% of the flow for 20–40 s); the test postponed
  45–90 minutes; a 6 kV bus lost; or a turbine trip. **And when**
  (2 : 1 : 1): at the end of the pit; in the middle of it (a bus loss or
  a trip in the pit, a test inside it, an urgent rise that cuts it
  short); or 20–90 minutes after it, while the xenon burns off (the test
  put off to then, at whatever power the unit has climbed to). Half the
  nights without a test announce one anyway and then cancel it. About 1
  night in 20 the trigger would fall after handover, and the night has
  none.
- **Starting in the pit**: a third of nights (`startPit`, seed-only on its
  own stream, `nightStart`), the evening shift has already cut to 150–300
  MWe, 30–90 minutes before midnight; the pit is the first order, already
  reached, and lasts 30–90 minutes (xenon is climbing all the while). The
  teletype opens "SHIFT 7 BEGINS. UNIT AT 180 MWe SINCE 22:40, 17.5 RODS
  IN.": low power, a recent cut and rods near 15 are the clues. A night
  never starts below the rule: if it would, the cut came later, 15
  minutes at a time, until 16 rods are in. Below ~30% power the power
  coefficient is near zero, so the start balances the quarter-rod rounding
  with pressure (69.4–71 bar) instead of power. Tuning: 100–250 MWe cut up
  to 2 hours before brought meltdowns as early as 00:00 but sacked the
  human bot on 1 night in 6 on Hard; 200–350 cut 15–60 minutes before
  brought none before 03:00. With the chosen numbers, on seeds 1–200 the
  rule-breakers' meltdowns by hour are 00h 8, 01h 2, 02h 1, 03h 4, 04h 8,
  05h 9, 06h 4, 07h 6 (18–24% before 03:00 on three seed sets), and the
  human bot's floors were lowered (Easy 80 / 88% handovers, Normal 75 /
  87%, Hard 72 / 85%). Starting in the pit is on at Normal and Hard only
  (`startPit` in main.js `CHOICES.level`): Easy is the default, so it's
  most people's first night, and opening a first game on a poisoned
  reactor near the rule teaches nothing; the predictability it fixes is a
  skilled player's problem. Easy keeps its floors (80 / 90%), and its
  danger bunches late again (the busiest hour up to 38% of meltdowns; the
  timing check allows 40% without pit starts, 35% with).
- **Red herrings**: 1–3 a night, the same events at harmless moments, in
  load following an hour clear of the pit and its trigger and at 500 MWe
  or more: a bus loss, a turbine test at the power the unit is at
  (announced an order ahead), an urgent rise from a healthy state, or a
  turbine trip. Herrings never move the schedule: an urgent rise or a
  test takes a whole clear order (or becomes a turbine trip), and the
  next order's ramp comes out of its own hold. Herrings are also an hour
  clear of one another, and a herring with no room left is dropped. At
  first nothing kept them apart: over seeds 1–1000, 103 nights had two
  on the same minute (74 of them two turbine trips: twice the pressure
  rise), 69 had a bus loss or turbine trip inside an urgent rise or a
  test, and most nights with several herrings showed them as one
  moment. Spaced, the herrings placed fell from 1765 to 1481, but
  nights with two or three separate moments rose from 264 to 433. The
  night's balance barely moved (seeds 1–200: human 79.4 to 80.0 on
  Hard, cautious unchanged, herrings still never deadly).
- **A postponement is news, not a plan.** The pit order ends at the time
  the test was announced for; the postponement reaches the teletype then,
  with a fresh order to hold the same target to the new time. (At first
  the pit order itself ran to the postponed time, so its HOLD TO, and the
  timeline's "next order", gave the postponement away when the test was
  announced.)
- **The start** is exactly critical with the rods on a quarter-rod mark,
  as the controls set them (`createReactor`'s `rodStep`). Solving for the
  rods alone left them at, say, 23.13, so the first key press jumped
  further than a quarter. Power moves instead: at half power the power
  coefficient is small, so the night starts anywhere from 461 to 527 MWe,
  always inside the first order's band.
- **Refusing** (`refuse: 1`, `refuseCost`): an urgent rise or a test can
  be turned down for rating; the order becomes a hold at the last target
  and a test's coastdown is called off.
- The plan is seed-only, on its own RNG stream, and draws the same numbers
  whatever it draws.

**Results with variety and red herrings** (200 nights each; seeds 1–200,
checked on 1001–1200 and 2001–2200). New operator: *nervous* (cautious,
but AZ-5 whenever the teletype names a bus loss or a coastdown, the
relief valves lift, or an urgent rise or a test is ordered). Cautious
now presses AZ-5 on an alarm only with 25 rods or more in, and drives
rods in hard otherwise: with "scram on any alarm" it melted once in 200
(seed 1151: AZ-5 in a bus loss at 16.5 rods, xenon 1.55, 23% power, a
legal state where AZ-5 is fatal). Counts are seeds 1–200 (cautious: all
three sets); night scores are all three sets.

| Operator | Handover | Sacked | Meltdown | AZ-5 | Night score |
|---|---|---|---|---|---|
| cautious | 200 · 198 · 196 | 0 · 2 · 4 | 0 · 0 · 0 | 0 | 93.6 · 88.5 · 89.2 |
| gentle | 179 | 0 | 19 | 2 | 88.2 · 85.5 · 84.8 |
| greedy | 162 | 0 | 27 | 11 | 84.7 · 81.4 · 81.0 |
| nervous | 6 | 0 | 0 | 194 (152 sacked, 42 sabotage) | 30.6 · 31.9 · 29.0 |
| quitter | 0 | 0 | 0 | 200 | 8.1 · 10.2 · 9.0 |
| idle | 0 | 70 | 130 | 0 | 0 |

- **Every event is sometimes harmless and sometimes deadly** (a meltdown
  within the next game hour, among cautious, greedy, gentle and
  nervous; seeds 1–200): bus 8 of 560, coast 6/324, pump 6/1064, test
  orders 8/225, turbine 2/796, urgent 6/93. Deadly ones come at a median
  9–14% power and 14–16 rods; harmless ones at 20–75% and 21–26 rods.
  The herrings themselves are never deadly; their kinds are, elsewhere.
  Turbine trips are the thinnest (2 of 796 here, 11 of 726 on 1001–1200).
- **Nervous loses**: reacting to names scores a third of cautious, and
  42 of its 194 AZ-5s are judged sabotage (a relief valve lifting in a
  turbine trip).
- **Where danger arrives varies, but not before 03:00.** The rule-
  breakers' meltdowns spread over five hours (03h 6, 04h 11, 05h 13, 06h
  8, 07h 8), none above 29%. A pit takes about three game hours to dig
  deep enough to tempt anyone below the rule, so even with pits from
  00:00 nobody melts earlier. A player could learn that the first three
  hours are safe (open, below).
- **Boredom proxy**: 74% of cautious's 10-game-minute stretches ask
  something of it (a correction of half a rod or a bar, or a lamp); its
  longest quiet stretch is a median 60 game minutes (30 real seconds on
  Hard). No baseline from the old plan; it's a number to tune against.

The results below are the first plan's (one shape a night), kept for
the reasoning.

**Results** (200 nights each, seeds 1–200, checked on 1001–1200; measured
before the postponement and start fixes above, which moved them by a
few nights: cautious 194 handovers, greedy 56 meltdowns, gentle 49). New
headless operators: *quitter* (cautious, but AZ-5 at the first warning),
*refuser* / *always* (cautious, refusing in a pit / always), and
*greedy+r* / *greedy+a* (greedy, refusing below the rule / always).

| Operator | Handover | Sacked | Meltdown | AZ-5 |
|---|---|---|---|---|
| cautious | 193 | 7 | 0 | 0 |
| greedy | 121 | 0 | 59 | 20 (all sacked) |
| gentle | 133 | 0 | 49 | 18 (all sacked) |
| idle | 0 | 64 | 136 | 0 |
| quitter | 0 | 0 | 0 | 200 (all sacked) |

- **Deceptive, as asked.** Every trigger melts the rule-breakers
  sometimes and not always, and the quiet night is the deadliest
  (meltdowns among greedy and gentle: nothing 31/74, test 22/88, bus
  20/90, urgent 20/70, postponed 15/78). The pit is the danger; what
  ends it only sometimes is. Cautious never melts down under any trigger.
- **Refusing isn't a real decision, and is dropped for now.** For the
  careful bot it's only a rating trade: at 10–20 points always refusing
  scores as well as refusing in a pit or better (cost 10: 86.1 vs 84.8 vs
  81.9 never), and at 40 never refusing is best. It never decides whether
  the reactor survives, because cautious is safe either way. For greedy
  it makes things worse: 59 meltdowns in 200 become 68–71, because a
  refusal keeps it in the pit, pulling rods against the xenon, where
  accepting the urgent rise would climb out and burn the xenon off. The
  1986 lesson isn't "refuse and stay low with the rods out"; it's not
  being in that state. A refusal that meant something would probably
  have to end the shift with a sanctioned shutdown, which is a different
  mechanic (open).
- **Scores.** Four candidates, scored on the same nights:

  | Score | cautious | gentle | greedy | quitter | idle |
  |---|---|---|---|---|---|
  | hours (0 for a meltdown) | 8.0 | 5.8 | 5.4 | 1.2 | 1.3 |
  | handover: the rating at handover or a heroic AZ-5, else 0 | 81.9 | 63.8 | 59.4 | 0 | 0 |
  | rating × share of the shift (heroic: whole; sabotage, meltdown: 0) | 81.9 | 70.1 | 66.4 | 14.3 | 0 |
  | tiered: handover; heroic +25; sacking AZ-5 half of rating×time; sabotage −25; meltdown −50 | 81.9 | 54.7 | 48.2 | 7.2 | −34.0 |

  All four rank cautious first and never reward quitting. Hours can't
  tell two finished shifts apart, so it's out. Greedy's surviving nights
  end with a higher rating than cautious (98.6 against 81.9): meeting
  every order pays per night, and only the meltdowns bring its average
  down, which is the tension the game wants. Of the rest, **handover** is
  the simplest to explain (finish the shift, or be decorated, and your
  rating is your score; anything else is 0) and separates the careful
  from the reckless as well as the others. Tiered separates more but adds
  four numbers to tune. No bot ever reached heroism or sabotage in the
  night, so those parts of each score are untested by bots: heroism
  needs a runaway inside the rules, which cautious never has.

## Difficulty and pacing (step 5)

**A bot that feels pace.** The other bots look every half physics second
and move any number of rods, so pace can't touch them: they score the
same at every level. A person's limit is bandwidth: a faster clock asks
for more rods and more corrections per real second. The *human* bot is
cautious with a person's hands: it looks every 1.5 real seconds (slow
motion gives it more looks, as it gives a person more time) and moves
the rods at most a rod and the pressure half a bar a look, dragging the
slider only on an alarm. `headless.js 200 levels=1` plays the night at
all three levels and checks them.

**The rating, retuned for the night** (`nightStartRating`,
`nightHoldRate`, `nightMissRate` in `script.js`; the open-ended shift
keeps `ORDER_DEFAULTS`). As it was (start 80, +20 an hour in band
fading over 18 h, which a night never reaches), almost every surviving
night ended at the 100 cap: cautious's night score p10/p50/p90 was
77/100/100, and the levels couldn't show. Now: start 60, +4 an hour in
band all night, −25 an hour out of band, +5 an order met. With −40 out
of band the smaller gain let the gentle rule-breaker match cautious on
Hard (77.3 to 77.1 on seeds 1001–1200); −25 costs cautious less in the
pits it can't reach within the rule than it saves gentle. Sacking from
the start now takes 2.4 game hours out of band.

Before nights could start in the pit (the floors are lower now; see the
night plan):

| Level | Real min | cautious | human | gentle | greedy |
|---|---|---|---|---|---|
| Easy | 8.0 | 90.8 · 87.7 · 88.8 | 86.8 · 83.4 · 85.1 | 81.3 · 79.1 · 80.8 | 80.1 · 76.8 · 78.8 |
| Normal | 5.0 | 89.6 · 85.6 · 87.0 | 84.0 · 80.9 · 80.8 | 82.1 · 78.9 · 81.8 | 79.3 · 75.6 · 77.7 |
| Hard | 4.0 | 87.3 · 82.4 · 84.0 | 81.4 · 78.2 · 78.2 | 82.9 · 79.4 · 80.1 | 79.3 · 75.8 · 76.4 |

Night scores, seeds 1–200 · 1001–1200 · 2001–2200. The checks, per
level: cautious never melts down; the human bot scores at least 80, 77
and 74 and hands over at least 90% of nights; cautious beats gentle and
greedy; and the human bot's scores fall from Easy to Normal to Hard.
All pass on all three seed sets. The rule-breakers barely notice the
level (they react in physics time, like cautious); only bandwidth does.

**Fast-forward** (parked). Cautious's longest quiet stretch is a median
60 game minutes: a minute of real time on Easy, 30 s on Hard. Easy is
where fast-forward through stable stretches would help most, if the
8 minutes feel long in a playtest.

## Settings (presets, as in the other toys)

Two settings on the start screen (and the end screen), `CHOICES` in
`main.js`, kept in localStorage (`prompt-critical-settings-v1`):

| Setting | Choices | Default | What it sets |
|---|---|---|---|
| Shift | Night, Open-ended | Night | `script` 1 or 0: the night plan (00:00 to the 08:00 handover) or the shift that lasts until it ends badly |
| Difficulty | Easy, Normal, Hard | Easy | `xenonScale` 60, 96, 120: a game hour takes 60, 37.5 or 30 real s, so the night takes about 8, 5 or 4 minutes before slow motion |

- **Measured (step 5)**: the night takes 8.0, 5.0 and 4.0 real minutes
  (slow motion adds under 0.2). Pace alone separates the levels for a
  person, so tolerances, pit depth and trigger danger stay the same at
  every level, and the Settings hint ("mostly how fast the clock runs")
  stays true. See "Difficulty and pacing" below.
- **Difficulty is pace.** Xenon, the orders, the rating and the clock run
  in game time; kinetics, rods, steam and pump surges in physics time. So
  a slower clock gives a player more real time to see a pit coming and to
  follow xenon burning off, while a pump surge is the same reflex test at
  every level. Hard is the tuning every headless result in this file was
  measured at. Tolerances, pit depth and trigger danger don't vary by
  level yet (step 5 of the night's plan of work, below).
- **The bots can't see pace.** They look every half physics second, which
  pace doesn't change, so at `script=1` cautious's handover score is
  81.9 / 85.2 / 86.1 at Hard / Normal / Easy and the meltdown counts
  barely move. Checking each level headless needs a bot whose reaction
  delay counts in real time (ticks), as a person's does.
- Earlier ideas, not built: Dispatcher (calm / demanding) and Instruments
  (full / 1986: whether the margin printout exists).

## Two-player co-op (later)

Two players on separate devices, in the style of Spaceteam: one runs the
control rods, the other the main circulation pumps. Each has half the
controls and half the instruments, so they have to talk. The 1986 control
room was split the same way, among operators who each saw part of the
picture. Online only (the repo has no local multiplayer). Nothing is
built yet. It depends on "Pumps replace pressure".

**What's already in place.**

- **Networking is the repo's lockstep** (`multiplayer/lockstep.js`, as
  Dot Swarm and Wooden Ships use it). Each device runs the whole shift,
  dispatcher, upsets and night plan included, and only inputs are
  exchanged. All of those are seed-only or state-driven, so they agree.
- **A fixed tick**: `shift.js` steps 1/30 s (`TICK`) and `main.js`
  already uses it.
- **Slow motion lives in `sim.js`** (`advance`), worked out from the
  reactor's state, so both devices slow down together.
- **Floats are safe**: the + − × ÷ / min / max rule gives the same
  results on every engine, as in Wooden Ships.

**The seats.** The adapter's `applyInput` takes rod inputs only from the
rod seat and pump inputs only from the pump seat. Each client draws only
its own half of the panel. A starting split, to playtest:

| | Rod operator | Pump operator |
|---|---|---|
| Controls | rod lever, AZ-5 | pumps, AZ-5 |
| Sees | the teletype (orders, upsets), the order and its band, output and the 15 s diamond, the rating | steam, fuel temperature, pumps' flow, the lamps (surge, pump trip, cavitation, dryout, relief, fuel damage) |

The rod operator knows what power is wanted; the pump operator sees how
close the reactor is to running away. What each is told concerns the
other's controls, which is what makes Spaceteam work.

**The turbine test is the climax.** The night plan already has it: a
test order with a coastdown that takes four pumps' worth of flow ("The
night plan"). In co-op, the pumps on the coasting generator show on the
pump operator's side as they run down, and the rod operator has to hold
power on a positive void coefficient with a thin margin. Whether the pump
operator starts the coastdown by hand **(open)**.

**Open.**

- **Who sees what** is a guess until two people play it. Hiding the
  output from the pump operator may be too much; hiding the steam from the
  rod operator may be too little.
- **AZ-5**: either seat can press it, and the verdict falls on the shift.
  Needing both players would be dramatic but may just be frustrating in a
  fast emergency.
- **The standby pump**: starts by itself, as in the one-player game, or
  the pump operator starts it by hand, giving that seat its own work in
  every pump trip.
- **Slow motion** eases time for both, so neither can rush the other.
  Pausing needs both, or either with a notice.
- **Scoring**: one shared rating and one end screen for both.
- **Settings and the lobby**: the host's Shift and Difficulty travel in
  the deal, as in the other online games; who takes which seat.

## Order of work

1. `sim.js` with tests: xenon pit timing, prompt-jump power, steam and
   temperature, the tip effect, scram outcomes, prompt-critical cutoff.
2. `orders.js` and the rating, with tests.
3. `tools/headless.js` with the cautious, greedy and idle operators.
   Tune `DEFAULTS` until they behave as described above.
4. A plain playable UI: numbers and sliders, real-time loop, time
   scaling, slow motion. Check the feel in a browser. *Built* (the
   panel, slow motion, `tools/e2e.cjs`). First playtest: the panel was
   cut down to what says what to do, the automatic AZ-5 removed, and the
   rating made to climb as well as fall. Second playtest: the lamps
   became a fixed annunciator grid (amber for getting close, red for act
   now; the pump-trip lamp's changing text was resizing the panel). The
   band status is its eighth tile: in band, or below/above order, amber
   before the deadline and red after. AZ-5 got a cover that lies flat
   beside it when open, instead of a checkbox. The rating got a trend
   arrow, the end screen says where the rating went (`shift.ledger`), and
   AZ-5 ends in a verdict (above, "Losing and ending").
5. The control-panel look. *Built*: amber LED counters, LED bar graphs,
   incandescent lamps, the teletype on paper ("Look").
6. The cutaway ("Look").
7. End screen: replay chart and point of no return.
8. `RULES.md`, the How to play card, links from the site index and
   `CLAUDE.md`, an e2e script.

Next: pumps replace pressure (above), then two-player co-op (above).
Later: the pumps' own power draw, if full flow needs a cost at high power.

## Open questions

- **Heroism: settled.** AZ-5 is never necessary in this model (see "Is
  AZ-5 ever necessary?"), so it's a bail-out scored by the rating times
  the share of the night, and the medal stays a rare verdict. The plan
  that was here, kept for the record:
- *Earlier plan: earn heroism, and tune the night* (decided after the night
  plan experiment). Heroism as built rewards the worse response: AZ-5 is
  never necessary (steady insertion saved every bot runaway, even 20 s
  late), the verdict swings on the look-ahead (75 → 0 → 0 quitter medals
  at 60, 30, 20 s), and a by-the-book player only gets a runaway from a
  sloppy rod pull, which insertion handles better than AZ-5. Plan: tune
  some upsets (a bus loss or coastdown at low power) to surge faster than
  the rods can follow even with a healthy margin, then judge necessity
  instead: after a reaction delay, would steady insertion still melt
  where the scram saves it? Then AZ-5 is right with a healthy margin and
  deadly in a pit, which is the 1986 lesson. (How to play no longer
  promises that inserting rods is always safe, so it wouldn't change.)
  Check the open-ended balance and the night's deception checks after.
- **A by-the-book night may be boring** (the owner's worry). Cautious
  never needs anything but a few rods; the tension is the temptation to
  break the rule. Levers to weigh: danger that reaches rule-followers
  (low-power surges that need fast, correct rod work), uncertainty about
  the margin (the rod readout equals the true margin; below), and
  moments where the order, the margin and a surge pull different ways.
  The boredom proxy (above) is the number to tune against.
- ~~**Danger never comes before 03:00.**~~ Settled: a third of nights
  start in the pit ("The night plan", below).
- ~~**Text for the copy pass.**~~ Done: the owner rewrote How to play
  line by line, as five pages (Reactor operation, Controls 1/2 and 2/2,
  Failure modes, Reactor shutdown). It leaves out the scoring, the
  deadline, the red diamond and steady rod insertion on purpose, for
  players to find; the end screen explains the score. Turbine trips got
  teletype lines.
- **Decided so far**: score a fixed-length shift by the rating at
  handover (or at a heroic AZ-5), anything else 0; refusal dropped (it
  wasn't a real decision); the sabotage trial stays as flavour (easy to
  judge, but under handover scoring it scores the same 0 as a sacking).
  The night plan is in the browser, and difficulty is pace (Settings);
  per-level tuning is still to do.

- Visual details of the comic style, once there's something to look at.
- Settings presets (see above).
- ~~**The wait after AZ-5.**~~ Settled: the shift ends once every rod
  is in, reactivity is negative and the fuel is cooling (about 8 real
  seconds from full power), not when power falls below 1% (~35 s).
- **The rod readout is the true margin.** Rods go in one at a time and
  fully, so `readouts().rods` equals the margin the inspector checks,
  and the printout told the player nothing new (it's off the panel now). Real ORM was a
  computed rod-equivalent; one fix is to make the margin the
  rod-equivalent of the reserve reactivity, lowered by xenon's skew of
  the flux, so it differs from the lever.
- The period meter shows `λr/(1−r)`, so reactivity can be worked out
  from it. That's faithful (a real period meter tells you the same), but
  reactivity isn't fully hidden.
