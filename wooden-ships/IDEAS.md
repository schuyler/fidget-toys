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
  RULES.md first (and boarding, in Embellishments, wants slow contacts
  between ships to stay harmless).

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

## Not decided

- Whether the fight is still static once the controls are easier. The
  first playtest's standoff looked like a result of the controls, not the
  rules, so the rules stay as they are until a playtest with better
  controls says otherwise.
