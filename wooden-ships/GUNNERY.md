# Gunnery: real ranges and charged shots

What real Age of Sail guns could reach, set beside Wooden Ships' charged
shots, and why the player's version of charged shots is broken. It ends
with the fix.

Yards are as the sources give them; metres are converted (× 0.9144).
"Lengths" are lengths of the game's frigate, 40 m.

## Which real ship

The game's frigate is 40 × 12 m (about 131 × 39 ft). That's a small
frigate of the 1780s–1810s: a 32-gun 12-pounder or a 36-gun 18-pounder.
So the guns to compare are long 12- and 18-pounders, with 24s and 32s as
an upper bound.

## Terms

- **Point blank:** the bore laid level, measured to where the ball first
  grazes the water. Inside it a gunner aims straight at the target.
- **Elevation:** the breech raised with the quoin by a degree or a few.
  The ball goes much farther but flies over anything short of where it
  comes down. That's the same trade the game's lofted ball makes.

## Range tables

### Point blank

| Gun | Trial | Yards | Metres | Lengths |
|---|---|---|---|---|
| 12-pdr | Landguard Fort, 1776, round shot | 498 | 455 | 11.4 |
| 24-pdr, 9 ft 6 in | Sutton Heath, 1810, 6 lb charge: longest of three | 275 | 251 | 6.3 |
| 24-pdr, 9 ft 6 in | Same: mean of three | 248 | 227 | 5.7 |
| 24-pdr, 6 ft 6 in | Same | 200–222 | 183–203 | 4.6–5.1 |
| 24-pdr, 50 cwt, 9 ft 6 in | Sutton Heath, 1813, charge ⅓ of the shot | about 370 | 338 | 8.5 |
| 24-pdr, Blomefield, 8 ft and 7 ft 6 in | Same | 370–400 | 338–366 | 8.5–9.1 |
| 24-pdr, Congreve, 7 ft | Same | 505–640 | 462–585 | 11.5–14.6 |
| 32-pdr, 9 ft, 50 cwt | Douglas, 8 lb charge (1850s) | 610 | 558 | 13.9 |
| 32-pdr, same | Douglas, 2½ lb charge | under 300 | under 274 | under 6.9 |

The 6 ft 6 in 24-pounder's figures don't quite make sense as printed (a
"range" of 200 and a mean of 222); the scan is rough there.

### With elevation

| Gun | Source | P.B. | 1° | 2° | 3° | 5° | 6° |
|---|---|---|---|---|---|---|---|
| 12-pdr, round shot | Landguard Fort, 1776 | 498 | 818 | | | | 1,789 |
| 18-pdr | napoleonguide.com (no source given) | | 600 | 990 | 1,335 | 1,770 | |
| 32-pdr, long, 6 lb charge | Deal, 1839 | | 853 | | | | |
| 32-pdr, short, 6 lb charge | Deal, 1839 | | 734 | | | | |

All in yards. In metres, the 12-pounder is 455 / 748 / 1,636, which is
11 / 19 / 41 lengths.

### Where ships actually fought

- Decisive actions were "generally fought at ranges under 100 yd
  (91 m)": about 2 lengths (Wikipedia, *Carronade*).
- *Shannon* and *Chesapeake*, 1813, opened fire at about 35 m (Canadian
  Encyclopedia), at "half-pistol-shot" (Naval History). Accounts put that
  anywhere from about 50 to 100 yards. Either way, 1–2½ lengths.
- Douglas: close to point blank or inside it, and rely on "precision and
  rapidity of fire". Elevation brings "all the difficulty of determining,
  and the uncertainty in regulating" it. Reduced charges and double shot
  only "at close quarters, when it is scarcely possible to miss".

So real frigates could hit at 5–14 lengths level and reach 40 with
elevation, but chose to fight at 1–3.

## Against the game

| | Real (12–18-pdr) | Game now |
|---|---|---|
| Level shot | 455 m, 11 lengths (12-pdr, 1776) | 200 m, 5 lengths |
| 1° of elevation | 1.6–1.8 × point blank | |
| Full elevation in play | 2–3.6 × point blank (2°–6°) | 300 m, 1.5 × the level shot |
| Where fights happen | 1–3 lengths | CPU steers for 120 m, 3 lengths |

- **The shape is right.** A level shot that can hit anywhere along its
  path, and elevated shots that reach farther but only hit near where
  they come down, is how real gunnery worked.
- **The absolute ranges are compressed about 2–3×,** so a ship you can
  hit is on screen (RULES.md, Charged shots). That's deliberate, and the right
  call for a phone. The ball speed is far off real for the same reason.
- **The ratio is too small.** Full charge at 1.5 × the tap is less than
  a single degree of elevation gave. A 150 m level shot with 300 m at full
  elevation is 2 ×, about what 1½–2° gave: still modest, and closer.
- A shorter level shot also matches where real ships fought: inside point
  blank, in the middle of the screen, with elevation as the reach for a
  ship that stands off.

Not modelled, and not proposed: ricochet. Real gunners often fired short
to skip the ball across the water into the hull.

## Where to compromise on scale

Real ranges won't fit on a phone, so pick which proportions to keep:

- **Keep the ratios, not the metres.** Level to full elevation at about
  1 : 2 is what makes charging feel like elevation. The metres can stay
  compressed.
- **Keep everything on screen.** Don't push `gunRange` past 300 m to get a
  truer ratio: the view is 450 m across, and a shot you can't see land
  isn't a skill. Shorten the level shot instead.
- **Keep fights inside point blank.** That's where real frigates fought,
  and where the game is most fun to watch. At 150 m the level shot is
  about 4 lengths, so the CPU's 120 m beam position stays inside it.
- **Keep the balls slow.** They're the furthest thing from history in the
  game (2 s to cross 300 m), and they should stay that way: leading a
  moving ship is the skill.
- **Leave accuracy as it is.** Real elevated fire got much less accurate,
  but the game already gets that from the ±3° spread growing with range
  and the narrow landing window.

## Why the player's charged shots are broken

The guns start rising on the first tick a loaded side is held. The sim
counts ticks between `aim` and `fire` (`applyInput`, `fireBatteries`), and
every tick raises both the range and the peak (`rangeFor`, `peakFor`). A
tap's whole point is peak 1, so it can hit all along its path, but any
real press is a few ticks long:

| Held | Ticks | Range | Peak | Can't hit between |
|---|---|---|---|---|
| 0 ms | 0 | 200 m | 1.00 | (hits anywhere) |
| 33 ms | 1 | 203 m | 1.04 | 82–121 m |
| 100 ms | 3 | 210 m | 1.12 | 71–139 m |
| 150 ms | 5 | 217 m | 1.19 | 65–152 m |
| 300 ms | 9 | 230 m | 1.35 | 57–173 m |
| 1 s | 30 | 300 m | 2.16 | 40–260 m |

A quick tap at a ship 100 m off sails clean over her. A player can't make
a true tap at all; the CPU can, because it sends `fire` with no `aim` for
a tap (`ai.js`, `hold === 0`). That's also why the headless runs look
fine: 83% of CPU balls are taps, which no person can fire.

## The fix

1. **A level window.** Anything held for less than `levelHold` (0.25 s, 8
   ticks) fires level, at peak 1: the guns only start to rise once it's
   passed. See "How long a tap is" below for why 0.25 s.
2. **Elevation takes longer:** `chargeTime` 1 s → 1.25 s, counted from the
   end of the window, so a full charge is held 1.5 s.
3. **A shorter level shot:** `tapRange` 200 m → 150 m, with `gunRange`
   staying 300 m. Elevation rises evenly from 150 to 300 m, so the rings
   sit still at 150 m through the window and then slide out.

"More separation" could also have meant a jump in range, with the first
raised shot well beyond the level one (say 150 m level, raised from
200 m). That leaves a band, 150–200 m, that only a lucky edge of a lofted
ball can hit, so it's separation in time instead.

### How long a tap is

| Input | Press to release | Source |
|---|---|---|
| Keyboard key | Mean 116 ms (SD 24), 80–150 ms even for slow typists; 136 million keystrokes from 168,960 people | Dhakal et al., CHI 2018 |
| Touchscreen tap | Median 91 ms; 100 people typing on a phone | Sitová et al., HMOG |
| Physical button | "Around 100 ms" in all | Kim et al., Impact Activation |
| Mouse click | Nothing published with a figure that I could find; a mouse button is a physical button, so about 100 ms | (as above) |

Platforms draw the line between a tap and a long press much later:
Android's default long-press timeout is 400 ms (`ViewConfiguration`).

So a deliberate tap on any of the three is about a tenth of a second.
0.25 s is over twice that, room for a hurried or sloppy tap under
pressure, and still well short of the 400 ms where people start to mean
"hold". The e2e test checks that a 200 ms click still fires level.

### The CPU fires the way a person does

The CPU gets no shot a person can't make:

- **Every shot is a press and a release.** It sends `aim` then `fire`,
  never a bare `fire` (it used to, for a 0-tick tap no person can make).
  A tap is held 2–5 ticks (67–167 ms), picked at random: the spread of
  the published tap times, and always inside the level window.
- **It watches the rings rather than counting.** When it raises the
  guns it doesn't commit to a hold time. Every tick it works out where
  the ripple would land if it let go then, from where both ships are
  now, and lets go when it would hit. Committing up front failed: in a
  hard turn its guns swung by the time it let go, and the balls landed
  60–70 m off. Its hold error (±2 ticks hard, ±5 easy, about 4 m a tick)
  shifts that moment early or late. Easy reacts a second late, so it has
  to judge a second ahead.
- **It never lets go quicker than a tap,** even when a raised shot turns
  out to be on target the moment the guns are loaded.
- **It waits for a ship that's closing.** If she'll be inside tap range
  before a charge could be let go, it waits for her instead of raising
  the guns. At full with no shot it holds on, and lets go only once
  she's inside the arc. Without these it raised its guns for twice as
  many shots and wasted more than half of them.
- **It still can't press early.** A person can press during reload and
  have the guns rise the moment she's loaded; the CPU waits until she's
  loaded. That favours the player slightly.
- **What it still does better is judgement, not input.** It predicts
  where you'll be by assuming you hold your course; a person has to
  guess. Like the rings, it doesn't allow for its own turn during the
  ripple. Projecting its rudder forward made it worse, both when its
  rudder flicked from hard over one way to the other every few ticks and
  after that was fixed (#136; RULES.md, Notes).

Headless results are in RULES.md (Notes).

## Sources

- Sir Howard Douglas, *A Treatise on Naval Gunnery*, Arts. 131–132 and
  the 1776 Landguard Fort table
  ([Internet Archive](https://archive.org/details/atreatiseonnava01douggoog)).
- [Royal Navy Gun Ranges](https://www.napoleonguide.com/navy_gunrange.htm),
  napoleonguide.com: the 18-pounder elevation figures; it cites no source.
- [Carronade](https://en.wikipedia.org/wiki/Carronade), Wikipedia: "under
  100 yd".
- [HMS Shannon versus USS Chesapeake](https://thecanadianencyclopedia.ca/en/article/hms-shannon-versus-uss-chesapeake-war-of-1812),
  Canadian Encyclopedia.
- [Explaining defeat: the loss of USS Chesapeake](https://www.usni.org/magazines/naval-history-magazine/2007/august/explaining-defeat-loss-uss-chesapeake),
  Naval History.
- Dhakal, Feit, Kristensson and Oulasvirta,
  [Observations on Typing from 136 Million Keystrokes](https://userinterfaces.aalto.fi/136Mkeystrokes/),
  CHI 2018.
- Sitová et al.,
  [HMOG: New Behavioral Biometric Features for Continuous Authentication of Smartphone Users](https://arxiv.org/abs/1501.01199):
  "91ms ... the median duration of a tap in our training data".
- Kim et al.,
  [Impact Activation Improves Rapid Button Pressing](https://userinterfaces.aalto.fi/impact_activation/resources/impact-activation_CameraReady.pdf),
  CHI 2018.
- Android
  [`ViewConfiguration.java`](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/view/ViewConfiguration.java):
  `DEFAULT_LONG_PRESS_TIMEOUT = 400`.
