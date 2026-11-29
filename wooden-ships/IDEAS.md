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

## Not decided

- Whether the fight is still static once the controls are easier. The
  first playtest's standoff looked like a result of the controls, not the
  rules, so the rules stay as they are until a playtest with better
  controls says otherwise.
