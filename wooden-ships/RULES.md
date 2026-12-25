# Wooden Ships — Rules

Two sailing ships fight a duel on a small patch of sea. You don't control
your speed, only your rudder: the wind does the rest, and it doesn't care
which way you'd like to go. Line up a broadside before your rival does,
rake them from astern if you can, and don't get caught head-to-wind with
no way on.

Real time, you vs the CPU or another person online. Fidget Toys never
puts two players on one device.

> **Prototype.** The sailing model comes from my 2022 Phaser prototype
> ([schuyler/wooden-ships](https://github.com/schuyler/wooden-ships)),
> which had the physics and no game. The duel below is built and
> playable. Most numbers are still the draft's starting guesses; the ones
> headless CPU-vs-CPU games have checked so far are under Notes. Questions
> still open are marked **(open)**.

## The sea

- A square 448 tiles of 22 m on a side, about 10 km or 250 ship
  lengths, far bigger than the screen and the same on every screen. Blue
  starts south of the centre, red north of it.
- **The sea wraps round:** sail off the east edge and you come back at
  the west, and the same north and south (a torus). There's no edge to
  hit. Everything measured between two things (aim, range, wind shadow,
  collisions, the off-screen arrow) goes the shortest way round, so the
  enemy is never more than about 7 km away.
  - Why: a running fight drifts downwind, about 1 km a minute in
    headless hard-vs-hard games, so on the old 3 km sea with a wall
    round it, a long fight reached the wall even while both ships were
    still engaging. The sea is big so a drifting fight doesn't come back
    round to the same islands for about ten minutes.
- **The camera** shows 450 m across the screen's short side (about 11
  ship lengths) and follows your ship, leading a little the way you're
  moving. When the enemy is near, it pans toward the point between you so
  both fit, but never so far that your ship leaves the middle 60% of the
  screen. It follows you over the seam: there's no edge for it to stop at.
- When the enemy is off screen, an arrow on the screen's edge points at
  her, the shortest way round, with how far away she is.
- The sea is laid out on a grid of square tiles, 22 m on a side, drawn
  with the prototype's terrain tiles (see Art).
- The ships start 700 m apart, either side of the centre, each 60 m to its own
  side of the centre line, pointing at each other with a little way on
  (3 m/s), so they pass rather than collide unless someone steers.
- If the phone turns during a game, the camera shows 450 m across the
  new short side.
- **Islands:** none, some (the default), or many. Generated from the
  game's seed, point-symmetric (rotated 180° about the centre), free to
  straddle the seam, and kept
  clear of the start positions. The number of blobs scales with the
  sea's area: 0.8 per 1,000 tiles for *some* (161 on the default sea,
  each with its mirror image) and 1.6 for *many* (321). Each is 1.5–4
  tiles in radius with a ragged edge,
  kept at least 160 m (plus their radius) from either start and out of
  the middle of the sea.
- **Shallows** ring every island, one tile wide (see Hazards).
- **Rocks** come with the islands: none with *none*, and with *some* or
  *many*, a reef off 60% of the islands and a few lone rocks in open sea
  (0.15 per 1,000 tiles, each with its mirror image). A reef is one to
  three rocks a tile or two apart on a line out from the island, starting
  3–5 tiles out from its middle, beyond the shallows. That comes to about
  330 rocks on the default sea with *some* and 480 with *many*. Each rock
  is 5–9 m in radius, sits inside one tile, in deep water with deep water
  all round its tile, with no other rock in the tiles next to it, and at
  least 200 m from either start.
  - Rocks come from their own random stream (the seed, mixed with a
    constant), so adding them didn't change the islands or wind of any
    seed.
- **How islands are generated:** terrain is decided at tile *corners*,
  not tiles. Each corner is deep water, shallows or land, and each tile
  is drawn with the piece that matches its four corners. The prototype's
  Tiled map already labels which piece goes with which corners: a
  two-level "corner" terrain set, shallows over open water and beach over
  shallows. Each level has 14 of the 16 possible pieces. The missing two
  are the diagonals (two opposite corners set, the other two not), so the
  generator smooths those away before tiles are picked: any tile with
  only a diagonal pair gets one more corner raised to match (and so does
  its mirror image, which keeps the map symmetric).
- For ships and balls, the terrain at a point is the terrain of the
  nearest tile corner.

## The wind

- One wind for the whole sea, with a direction and a speed (8–20 kts).
- At the start it blows across the line between the two ships, from one
  side or the other at random, so neither starts upwind of the other
  (the *weather gauge*; see Notes).
- **Shifts:** every 20–40 real seconds (chosen at random), the wind
  turns by up to 30° either way and changes speed by up to 4 kts (kept
  within 8–20), easing to its new value over 5 s. The next shift is
  never announced.
- Wave crests roll downwind across the sea, each a short arc bowed the
  way it's going, bigger in a stronger wind. The view follows your
  ship, so they move past you at roughly the apparent wind: sail into
  the wind and they come at you, run before it and they barely move. A
  small compass in the corner shows the wind's direction and speed.

## Sailing

Each ship has a position, a velocity, a heading (the way the bow
points) and a rudder setting from −100 (hard to port) to +100 (hard to
starboard). Sails trim themselves: you never set them.

Every tick (30 per second, `dt` = 1/30 s):

1. **Apparent wind** = true wind − ship velocity. This is the wind the
   sails actually feel. It's why a fast ship sailing across the wind
   feels it coming from further ahead than it really is.
2. **Angle of attack** `a` = the angle between the bow and the direction
   the apparent wind blows *from*. 0° is head to wind, 180° is dead
   downwind.
3. **Drive** (forward push, along the heading only):
   ```
   drive = max(0, lift × |sin a| − drag × cos a) × |apparent wind|
   ```
   With `lift` = `drag` = 1 this is zero until the apparent wind is more
   than 45° off the bow, the **no-go zone**. It peaks around 135° (a
   broad reach) and is 1 dead downwind.
4. **Hull drag.** Split the velocity into a forward part `vf` (along the
   heading) and a sideways part `vs`:
   ```
   forward drag  = bowDrag  × vf × |vf|
   sideways drag = keelDrag × vs × |vs|
   ```
   `keelDrag` is much bigger than `bowDrag`, so the keel holds the ship
   on course. Sideways motion dies quickly. Forward motion carries on.
5. **Turning:**
   ```
   heading += rudder × turnRate × clamp(vf / steerSpeed, minSteer, 1) × dt
   ```
   The rudder needs water flowing past it to work well, but it always
   keeps 15% of its bite (`minSteer`): a stopped ship at full rudder turns
   6° a second. It never reverses, though a real one does going astern, so
   the bow always goes the way the wheel says (see Notes).
6. **Windage:** the hull and rigging catch a little wind whatever the
   sails are doing: `windage × apparent wind`, pushing the way the
   apparent wind blows.
7. velocity += (drive + windage) / `mass` × dt, then the hull drags;
   position += velocity × dt.

Here `dt` is in game seconds (`timeScale` / `tickRate`), except for
turning, where `turnRate` is per real second. The drags are applied in
closed form, `v / (1 + k × |v| × dt / mass)`, which is the exact
solution of `dv/dt = −k × v × |v| / mass` over one tick and so can't
overshoot however strong the keel. `mass` is new since the draft: it
sets how quickly a ship gathers way and loses it (about 2 real seconds
to reach speed), without changing her top speeds.

None of this is coded as a special rule, but it all comes out of the
model:

- **Beating:** you can't sail straight upwind. To get somewhere upwind
  you zigzag, tacking through the no-go zone.
- **In irons:** tack too slowly and you stop head to wind, with hardly
  any rudder. Hold the wheel the way you want the bow to go and she comes
  round until the sails fill: slowly, 6–8 s from a standstill 20° off the
  wind, while your rival lines up a broadside.
- **Turning costs speed:** when you turn, the keel kills the sideways
  part of your old velocity. A hard turn is a brake.

**Wind shadow (setting, on by default):** a ship within 4 lengths
directly downwind of the other (inside a 30° cone) gets half the wind.
Getting upwind of your rival lets you steal their wind. **(open)**

## Gunnery

- Each ship carries **4 guns a side** (port and starboard).
- Each player has two fire buttons, one per broadside (see Controls).
  Holding one raises that side's guns, and letting go fires its loaded
  guns as a ripple, bow to stern, 0.4 s apart (1.2 s from first gun to
  last; see Charged shots).
  The guns are spaced along the middle 30 m of the hull.
- **Traverse:** each gun can swing up to `traverse` (20°) forward or aft
  of square to the hull. When it fires, it aims at the centre of the
  nearest enemy ship as it is at that moment, with no lead. If the enemy
  is outside its arc, it aims as close as the arc allows. **(open: in
  the campaign, whether "nearest" is the right enemy to aim at when
  there are several)**
- A ball leaves the gun at `muzzleSpeed` in the direction it's aimed,
  plus the ship's own velocity, with a random spread of up to ±3°. It
  flies straight over the water and splashes harmlessly at the range the
  guns were raised to, rising and falling on the way (see Charged
  shots).
- A side reloads in `reload` seconds from the moment its button is let
  go (the first gun fires then; the last follows 1.2 s later). Each side has its
  own reload, so you can fire one broadside, turn, and fire the other.
  An arc beside each button shows its reload.
- **Charged shots.** The longer you hold a fire button, the farther that
  broadside flies.
  - **A setting, off by default.** Ranged shots (Off, On) in the
    browser game turn them on, and the dashed arc with them
    (`?arc=0` still hides the arc). Off, the page starts the game with `tapRange` = `gunRange`, and a fire
    button fires the moment it's pressed, flat to full range, as before
    charged shots. Online, the host's setting decides and the start message
    carries it (`charged`), so both devices play the same rules. The
    sim's `DEFAULTS` still have them on, so the tests and the headless
    tool cover them; `tapRange=300` there gives the game players get.
  - A tap fires level and flies `tapRange` (150 m). Anything held for
    less than `levelHold` (0.25 s) is a tap: a person's tap takes about a
    tenth of a second (a keypress averages 116 ms, a touchscreen tap
    91 ms; see [GUNNERY.md](GUNNERY.md)), so a quick or a sloppy tap
    never raises the guns. Held past that, the guns rise evenly, out to
    `gunRange` (300 m) after another `chargeTime` (1.25 s), 1.5 s in all;
    holding longer adds nothing. Full charge goes twice as far as a tap,
    about what 1½–2° of elevation gave a real gun over point blank (see
    GUNNERY.md: the game keeps that ratio and shrinks the distances).
    In portrait, gun range fits the view, so a ship you can hit is on
    screen and you see where your shots fall around her: a tap reaches
    the middle of the screen and charging the edges. In landscape it
    doesn't always: the controls take the bottom of the screen, so on a
    phone a ship off the beam up or down the screen can be off the top at
    300 m, or behind the wheel from about 200 m. A 150 m tap
    flies for 1 s, and a ship at full speed moves about 20 m in that
    time, half her length, so a tap at a ship broadside-on to you mostly
    still hits.
  - The guns rise only once the side is loaded. A press during reload
    is remembered, and the guns start rising as soon as she's loaded, so
    you can press early but holding always costs time: at 40°/s a ship
    turns 40° in a full charge, twice the traverse, and a ship you're
    about to rake may get out of your arc. Letting go before she's
    loaded fires nothing. The level window counts from when she's loaded
    too, so a button held through the reload and let go just after still
    fires level.
  - Traverse still aims for you, at where the enemy is when you let go,
    with no lead. So the player decides *when* and *how far*, and the
    ball still takes up to 2 seconds to arrive.
  - **Height.** There's no physics. A ball's height, in hull heights, is
    peak × 4f(1−f), where f is the share of its flight it has flown, and
    it can hit a hull only while that's at most 1. A tap's peak is 1, so
    it can hit anywhere along its path. Past the level window the peak
    rises evenly with range to the height that leaves only the last
    `landWindow` (40 m) of a
    full-range shot low enough to hit, about 2.2 hulls. So a long shot
    can hit only near where it lands, and within about 40 m of the gun
    before it has risen; it sails clean over a ship in between. Against
    a ship broadside-on to you, 12 m deep, a full charge has about 52 m
    of range to land in, roughly ±9%: fair with the marker on screen
    (see Controls). Much narrower, and spread and her own way make hits a
    coin flip; much wider, and charging stops mattering. (Fixed windows
    of one length don't work: a 150 m tap would need 75 m windows to
    cover its whole flight, and on a 300 m shot that would be a quarter
    of it.) **(open: the window at full range)**
  - Land stops a ball by the same test: only where it's low enough to
    hit a hull. A tap stops on any island in its way. A lofted ball
    passes over an island in the middle of its flight, but not land near
    the gun or where it comes down, so a long shot can reach a ship
    sheltering behind an island and a tap can't. **(open: later, chain
    shot reaching rigging)**
  - Pressing and letting go are separate inputs (`aim` and `fire`), and
    the sim counts the ticks between them, so it stays deterministic
    online. A `fire` with no `aim` before it is a tap. The CPU always
    sends both, the way a person does (see The CPU).
  - `tapRange` = `gunRange` gives the game without charged shots: every
    shot flat to full range.
- **Hits:** a ball that crosses another ship's hull (a 40 × 12 m
  capsule, checked twice per tick) hits it and is removed. A ship can't
  hit itself. Every hit kills 1 crew. A ship that has struck (including
  a hulk from an earlier match online) still stops a ball, but that's no
  hit: it isn't counted and doesn't restart the draw clock, so shooting
  a wreck can't hold off a draw.
- **Crossing the T.** Raking needs no special rule. It comes from the
  geometry:
  - Broadside to broadside, the target is 40 m long across your line of
    fire. Every gun that bears can hit it, but every one of its guns
    can hit you back.
  - Across its bow or stern, the target is only 12 m wide. Guns firing
    parallel, 10 m apart, would mostly miss either side of it. Traverse
    lets all of them converge on it instead, so the whole broadside
    still lands. Meanwhile its own guns can only aim between 70° and
    110° off its bow, so from within 70° of dead ahead or dead astern
    it can't reply at all.
  - So the best move in the game is to cross your rival's bow or stern
    at close range: a full broadside in, nothing back. Range still
    matters, because the ±3° spread is about ±8 m at 150 m but ±16 m at
    300 m, which is wider than an end-on ship.
- **Crew is your hit points,** as in Star Control. A ship's crew is
  `crewPerGun` × its total guns: 3 × 8 = 24 for the duel's ship, so it
  strikes after about six full broadsides land. Losing crew changes
  nothing until you have none: a short-handed ship sails and shoots as
  well as a full one, so a lead can always be overturned. **(future
  option: damage slows a ship. See Notes)**

## Hazards

- **Shallows:** `bowDrag` and `keelDrag` are tripled. You can sail
  through, slowly.
- **Islands:** a ship that touches an island stops dead and is pushed clear: her move that tick is undone (her
  turn isn't, so she can't get pinned) and she's left drifting away
  from where she touched at `bounce` (1 m/s). It loses no crew. The cost is the speed it lost and the time it
  takes to get going again. A ball that meets an island
  while it's low stops there; a lofted ball can pass over one (see
  Charged shots).
- **Rocks:** a ship whose hull touches a rock strikes it. As with an
  island, her move that tick is undone (her turn isn't). She loses all her
  way toward the rock and 40% of her way along it, and is pushed off at
  `bounce`. A head-on strike stops her; a glancing one slides her past at
  part of her speed. Getting going again takes about 2–3 real seconds.
  - **Crew:** striking faster than `rockSafe` (4 kts of *closing* speed,
    the part of her speed aimed at the rock) costs `rockCrewPerKt` (½)
    crew per knot over, scaled to her crew (that's for a ship of 24) and
    rounded to whole crew. At the default 24 crew, 5 kts costs 1 (½
    rounds up), 8 kts costs 2, and a full-speed 16-kt strike head-on
    costs 6, about a broadside and a half. With 40 crew the same strike
    costs 10.
  - Pressing gently against a rock costs nothing: her closing speed is
    too low.
  - A rock can bring a ship's crew to none: she strikes, as if shot. A
    rock strike is not a hit, so it doesn't reset the draw clock.
  - Balls fly over rocks.
  - Why these numbers: in headless games ships sail at a median 10.6 kts
    (p90 16), and strike rocks at a median 5–8 kts closing (p90 about
    15). With CPUs that don't look out for rocks, as a careless player
    wouldn't, 4 kts and ½ a knot cost 1.0 crew a game and finished a ship
    in 3 games of 100 (most already shot up). 3 kts and 1 a knot cost 2.1
    a game and finished one in 11: a single careless strike could take
    half the ship. How much way she keeps along the rock (0, 30% or 60%
    tried) hardly changes the time lost (median 3.0, 2.9 and 2.1 real
    seconds back to 80% of her speed), but at 60% a glancing blow slides
    her past instead of leaving her grinding against it.
- **Collision:** ships that touch bounce apart and lose most of their
  speed (each keeps a fifth of her velocity, plus a push apart). Neither loses crew.

## Winning

- Each ship has **24 crew** (see Gunnery). A ship with none left **strikes her
  colours** (surrenders). Her flag comes down, her rudder is lost and her
  sails are let fly (no drive), so she drifts on windage with her bow
  wherever it was.
- **The game isn't over the moment a ship strikes.** Once one side has no
  ship left afloat, the fight is decided, but the sea plays on: balls
  already in the air still fly, and the end screen waits until nothing has
  been in the air or firing for `endDelay` (3) seconds. Until then the
  loser drifts and the winner can still steer, but nobody can fire.
- The winner is whoever still has a ship afloat when the end screen
  comes. A ball already in the air when a ship strikes can finish off the
  other one too, so both ships strike and it's a draw. Both striking on
  the same tick is a draw too.
- **Two minutes without a hit is a draw.** The clock starts with the
  game and starts again whenever a ball hits either ship. It can't run
  out while a ball is in the air or a ripple is firing, since one of
  those could still land. When it does run out, the fight is over as if
  a ship had struck (nobody can fire, the end screen comes `endDelay`
  later), and it's a draw whatever lands after.
  - In the last minute, a countdown ("Draw in 0:59") shows under the
    crew meters. Any hit takes it away.
  - Why: a ship that runs can't be caught. A stern chase between equal
    ships barely closes, damage doesn't slow a ship, and the sea wraps
    round, so there's no wall to pin her against (see Notes). Ending a
    chase in a draw means running never wins: the ship that's ahead has
    to close and finish the fight. A clock that counts from the last hit,
    not from the start, never cuts off a fight that's still landing hits,
    however long it runs.
  - Why two minutes: real fights seldom go that long without a hit. Over
    800 hard-vs-hard headless games (200 each at the defaults, many
    islands, no islands and gusty wind), the longest silence in a typical
    game was 10–16 s, 99% of games never went quiet for more than about
    1:48, and 2 games (both among islands) did for over 2 minutes. People miss more than the CPU, so their silences will run
    longer; if two minutes is too short, it's `drawAfter`.

## Free sailing

**Free sailing** on the start menu is the same sea, wind and guns with
nobody to fight, for learning to sail before you're shot at.

- **The target** is a red ship with her sails furled and nobody aboard. She
  has no drive, so she drifts on her windage, about 80 m a minute, and
  never steers or fires. (With her sails set and nobody steering she'd go
  about 1 km in that minute, and a learner would spend it chasing her.)
- **It doesn't end.** There's no draw clock, end screen or replay. When the
  target strikes, her wreck stays, and once the sea has been quiet for
  `endDelay` another comes in `startGap` away, as the loser does in the
  next match online. You keep your ship as she is.
- **Rocks still cost you crew.** Lose them all and you get a fresh ship the
  same way, on the same sea.
- The settings apply, except CPU. Changing them from the ☰ menu starts
  free sailing afresh; New game there is a duel, and Leave game goes back to
  the start menu.

## Controls

You're blue, and you have the whole screen.

- **Steering** is the wheel, on every device: a ship's wheel at the
  bottom of the screen. There's no setting for it, and an old `?steer=drag`
  link just gets the wheel. Drag round it: a quarter turn either way is
  full rudder, and turning past that does nothing more. Let go and it
  spins back to centre, so you never have to remember to straighten up.
  Dragging the open sea doesn't steer.
  - Clockwise on the wheel is starboard rudder, and starboard rudder
    turns the ship clockwise on screen whatever her heading, so there's
    nothing to flip. The king spoke (straight up when centred) has a pale
    handle so you can see where centre is.
  - The fire buttons sit either side of it, drawn as cannons that point
    where that side's guns point, run in when they fire, and run out
    again as they reload.
- **Fire:** two buttons along the bottom, **left** and **right**
  as *you* see the screen, not port and starboard, either side of the
  wheel. The left button
  fires whichever broadside is facing your left right now. Each button
  shows a small arrow pointing the way its guns point.
  - With Ranged shots on (see Charged shots; off, pressing fires at
    once, and none of this sub-list applies): **hold to fire farther**; a tap (anything
    under a quarter of a second) is a level 150 m shot. Letting go fires the side you pressed, even if the
    buttons have swapped sides meanwhile, and even if your finger has
    slid off the button.
  - Once the guns start to rise, a faint ring per gun fades in on the
    water where that broadside would land if you let go now, as wide as
    the ±3° spread, so you can see long shots are looser. The rings
    slide out from tap range as the guns rise; there's no charge gauge.
  - A dashed grey arc runs from your guns to the rings, drawn the same
    way as the balls, so it shows the shape they'll fly. This breaks the
    nautical look IDEAS.md asks for, on purpose: the arc teaches you to
    read a ball's height against its shadow. `?arc=0` turns it off for a
    playtest without it; it isn't a setting. **(open: whether it stays
    once the shadows read well on their own)**
  - Nothing shows during a tap or the level window, or while she's
    loading, so the rings appearing is the cue that the guns are rising,
    and they never promise a raised shot the guns won't fire. **(open:
    whether a press during reload needs showing, on the button rather
    than the water)**
  - The rings take the guesswork out of range, but not the skill. Each
    gun aims as it fires, so each ring is where that gun's ball comes down
    if both ships hold their course through the 1.2 s ripple. But they
    stop there: she keeps sailing for the up to 2 seconds each ball takes
    to arrive. So a miss always means she moved (or someone turned),
    never that you misjudged the range.
    That's the leading skill the slow balls are there for (see Scale).
  - So you never have to work out port and starboard when your ship is
    coming toward you. That's the mirror-image problem anyone who's
    steered a remote-control car toward themselves knows about.
  - When your bow points straight left or right, one broadside faces
    you and the other faces away, and neither is clearly "left". The
    buttons only swap sides once the bow is 15° past that line, so they
    don't flicker while you sail across the screen.
- There's no marker for the no-go zone. The waves show it: point your
  bow within 45° of where they're coming from and you lose way. See
  [IDEAS.md](IDEAS.md) for the look the interface is aiming for.
- On a keyboard: → (or D) is always starboard rudder (clockwise) and ←
  (or A) port, as on the wheel; Z (or Q) and X
  (or E) are the left and right buttons (held to fire farther, with
  Ranged shots on).
- The camera keeps your own ship above the controls along the bottom.
- **Ship-up view (experiment, #271):** with `?up=1` in the URL, your
  ship stays in one spot on screen, bow up, and the sea turns round her,
  easing after her heading so a turn doesn't whip it round. The left
  button is always port, so the buttons never swap. The sun is fixed to
  the sea rather than the screen, since the sea keeps turning. Reduce
  Motion keeps the usual view. It isn't a setting. **(open: whether it
  reads the sails and wind better, whether it makes anyone sick, and how
  you keep track of the other ship and the rocks)**
- **Reduce Motion.** With the system's Reduce Motion setting on (iOS,
  Android, macOS and Windows all have one), a hit or a hard rock strike
  doesn't shake the screen, and the band of ripples that shows a wind
  shift fades in and out across the middle of the screen instead of
  sweeping over it. Planks off a struck ship don't fly or spin: they're
  just there on the water, and fade. The setting is followed while you play. Everything
  that tells you about the wind and the ships (crests, wakes, sails)
  moves as before.

## The CPU

- It steers toward a point 120 m beside you: on your beam to trade
  broadsides, or across your bow or stern to rake. It picks whichever it
  can reach soonest, given the wind, leading you by its time to get
  there. Close to the point, it lies alongside (beam) or crosses your
  line (rake).
- **Upwind of you, hard stands off broadside** rather than run down on
  you bow first: while you're 100–220 m away, within 60° of dead
  downwind of it, and it's within 40° of square off your side, where
  your guns bear or nearly do. It only does this from upwind, because
  from there it can still run down on you. From anywhere else you'd get
  away while it stood off (see Notes, the weather gauge). Easy runs
  straight in.
- **Chased,** it turns and rakes: when you're within 40° of dead astern
  of it, it's within 35° of your bow (where your guns can't bear) and
  you're within gun range plus 60 m, it turns square across your line,
  on the side nearer its heading unless that side is too close to the
  wind to sail. Hard keeps to that side for the whole chase; easy picks
  again as you turn. If the chase starts 135 m or more apart, hard turns
  on until you're 60° off its bow, or square on its beam if that's too
  close to the wind, and easy turns only halfway from square across your
  line toward putting you square on its beam.
  Without this, two equal ships could follow each other round the sea
  for ever: each steers for a point beside the other, and that point
  moves as fast as she does, so neither ever arrives. Once it's turning,
  it carries on while you're in reach and it's off your bow, without
  asking again whether you're astern: the turn itself takes you off its
  stern, and asking again ended the turn halfway, so its helm went hard
  over one way and back every few ticks.
- When that point is upwind, it beats close-hauled (65° off the wind),
  tacking only when it has the speed to get through (1.2 m/s). If it's
  too slow to tack for long, it wears instead (turns away, round through
  downwind).
- In irons (nearly stopped, within 50° of the wind), it bears away to a
  beam reach on the side it's on, and keeps to that until it has the
  speed to tack (1.2 m/s). In light air it can turn back across the wind
  too soon and stop again, but it gets clear in the end.
- It looks a few lengths ahead and turns away from land and rocks (hard
  also from shallows when it can), and gets itself out of irons. It
  still strikes a rock now and then, mostly turning hard in a fight:
  0.25–0.45 times a game in hard-vs-hard games.
  - Looking out for rocks helps it rather than costing it the fight: over
    1,200 hard-vs-hard games (sides swapped half the time), a CPU that
    avoids rocks beat one that ignores them 613 to 530. That one doesn't
    try to lead its rival onto rocks, though, so this says nothing about a
    player who does.
- It fires a side when a simulated ripple from that side would hit you,
  assuming you hold your course: hard wants two predicted hits, easy
  one. It tries a tap first, then charges every 3 ticks out to a full
  one (both ships sailing on while it holds, the balls' height counted),
  and takes the shortest that's good enough.
- **It fires the way a person does,** so it gets no shot you can't make.
  Every shot is a press and a release. A tap is held 2–5 ticks (67–167
  ms), like a person's, inside the level window. When it raises the
  guns, it doesn't commit to how long: like a person watching the rings,
  it checks every tick where the shot would land if it let go, from
  where both ships are now, and lets go when it would hit, give or take
  a hold error picked for each shot: ±2 ticks on hard, ±5 on easy (a
  tick is about 4 m of range). It never lets go quicker than a tap. It
  can't press during reload, as a person can; that's a small edge to
  the player. Easy, a second late, has to judge a second ahead. At full
  with no shot it holds on for you to sail into it, and lets go only if
  you've come in under the arc, closer than a full charge comes down. If
  you're closing so fast you'll be in tap range before it could let go,
  it waits for you rather than raise the guns. What it does better than
  a person is judgement, not input: it predicts where you'll be by
  assuming you hold your course. Like the rings, it doesn't allow for
  its own turn while it fires, so a ripple fired in a hard turn spreads.
  Allowing for it made it worse, twice (see Notes).
- **Easy** reacts 1 s late, judges your position ±25 m, steers in coarse
  steps, only rakes when it's being chased, and looks for rocks only 70 m
  ahead (land as far as hard does), so it spots them late. With a rock
  put on or near its line, at 4–8 m/s, in 180 runs: hard struck 6 (6
  crew lost); easy looking as far as for land struck 34 (45 crew), at
  70 m 58 (98 crew), at 50 m 127 (195 crew), and with no look at all
  about 130 (375 crew, at 10 kts median). It samples every 20 m from
  30 m, so only 50, 70 and 90 m are different steps. In whole easy-vs-
  hard games it rarely meets a rock either way (0.11–0.15 a game). **Hard** doesn't hold back.

## Settings

| Setting | Choices |
|---|---|
| CPU | Easy (default), Hard |
| Islands | None, Some, Many (rocks come with them) |
| Wind | Steady, Shifty (default), Gusty |
| Wind shadow | Off, On |
| Crew per gun | 2, 3 (default), 5 |
| Ranged shots | Off (default), On |

*Steady* never shifts. *Gusty* shifts twice as often, by up to 45° and
6 kts.

## Parameters

| Name | Default | Meaning |
|---|---|---|
| `tickRate` | 30 | Ticks per second |
| `timeScale` | 4 | Game seconds per real second |
| `lift`, `drag` | 1.0, 1.0 | Sail coefficients; set the no-go zone and drive |
| `mass` | 6 | Divides every force: how quickly a ship gathers and loses way |
| `bowDrag` | 0.05 | Hull drag going forward |
| `keelDrag` | 1.0 | Hull drag going sideways |
| `windage` | 0.02 | Push of the apparent wind on hull and rigging |
| `turnRate` | 40°/s | Turn rate at full rudder and full steering speed |
| `steerSpeed` | 3 kts | Forward speed at which the rudder is fully effective |
| `minSteer` | 0.15 | Share of the full turn rate the rudder always has, stopped or going astern |
| `muzzleSpeed` | 150 m/s | Ball speed relative to the ship, on screen |
| `gunRange` | 300 m | Distance a full charge flies before it splashes |
| `tapRange` | 150 m | Distance a tap (a level shot) flies; `gunRange` turns charging off |
| `levelHold` | 0.25 s | Real seconds a loaded side can be held and still fire level |
| `chargeTime` | 1.25 s | Real seconds of holding, after `levelHold`, for a full charge |
| `landWindow` | 40 m | Where a full-range ball is low enough to hit: its last (and first) this many metres |
| `spread` | ±3° | Random error per ball |
| `reload` | 5 s | Per side, in real seconds |
| `traverse` | 20° | How far each gun can swing forward or aft of square |
| `crewPerGun` | 3 | Crew = this × total guns; at 0 she strikes |
| `endDelay` | 3 s | Real seconds with no ball in the air or gun firing, after the fight is decided, before the end screen |
| `drawAfter` | 120 s | Real seconds without a hit (from the start or the last hit) before the game is a draw; 0 = never |
| `shallowsDrag` | 3 | Hull drags are multiplied by this in shallows |
| `shadowRange`, `shadowCone`, `shadowFactor` | 160 m, 30°, 0.5 | Wind shadow: how far downwind, how wide, how much wind is left |
| `target` | off | Free sailing: red is a drifting target with her sails furled |
| `startGap`, `startOffset`, `startSpeed` | 700 m, 60 m, 3 m/s | Where and how the ships start |
| `bounce` | 1 m/s | How hard land or another ship pushes a ship off |
| `width`, `height` | 448, 448 tiles | Size of the sea (22 m tiles), which wraps round |
| `islandsSome`, `islandsMany` | 0.8, 1.6 | Island blobs per 1,000 tiles of sea |
| `reefOdds` | 60 | Chance out of 100 that an island has a reef off it |
| `rocksOpen` | 0.15 | Lone rocks per 1,000 tiles of sea, with islands on |
| `rockSafe` | 4 kts | Closing speed a ship can strike a rock at without losing crew |
| `rockCrewPerKt` | 0.5 | Crew lost per knot over `rockSafe`, for 24 crew (scaled to her crew, rounded) |
| `rockKeep` | 0.6 | Share of her way along a rock a ship keeps after striking it |
| `seed` | random | Same seed and same inputs = same game |

The ship's coefficients (`lift` to `minSteer`, guns, length) live in a
ship type in `sim.js` (`SHIP_TYPES`); the rest in `DEFAULTS`.

**Scale.** At real speed, a ship making 10 kts (5 m/s) would take over
three minutes to cross the sea. So the sea runs at `timeScale` times
real speed. Wind and ship speeds on the compass read like real ones,
but a ship covers its own length in about 2 real seconds. Gunnery is
set on screen instead, in real seconds: a ball crosses `gunRange` in 2
real seconds, so leading a moving target is a skill. That makes balls
far slower than real ones relative to the ships. **(open: whether 4× is
fast enough to feel like a fidget toy)**

## Playing online

- **Play online** on the start menu makes a room and shows its code and
  a link to send. The other player opens the link, or picks **Join with
  code** and types the code. The game starts when they arrive.
- The host sails blue and picks the settings (islands, wind, wind
  shadow, crew); the guest sails red. There's no CPU. The guest's view is turned round, so
  each player starts at the bottom of their own screen, heading up.
- Both devices run the same game from the same seed, and only rudder
  and fire inputs cross the network, through the repo's shared relay and
  lockstep (as in Dot Swarm). An input takes effect 4 ticks (133 ms)
  after you give it, on both devices at once. The host's device sets
  that delay and sends it to the guest's with the settings.
- ☰ pauses your device, and the other one waits for you with WAITING.
  Online, the pause menu has **Leave game** instead of New game and
  Settings.
- **Matches on the same sea.** When the fight's over, the end screen
  shows the score under VICTORY or DEFEAT: matches each of you has won
  since the room opened, like **BLUE 3 – RED 2** (draws count for
  neither). Each player taps once, and once both have, the next match
  counts down on the same sea, with the same settings, wind and islands.
  It plays on from where the last one ended:
  - **The winner keeps her ship** where she is, damage and all. Her crew
    don't come back. Like the ships in Star Control, a winning streak
    gets harder to keep up.
  - **The loser comes in with a fresh ship**, 700 m from the winner,
    across the wind so neither has the weather gauge, pointing to pass
    120 m beside her (as at the start of a game). If that spot is within
    160 m of land or 200 m of a rock or another ship, she tries the other side,
    then turns the line round 15° at a time, then tries further out.
  - **The struck ship stays where she is as a hulk**, drifting on the
    wind. Hulks from every match stay for as long as the room does. They
    bump like any ship and stop balls (see Gunnery).
  - **After a draw:** if both struck, both come in fresh, 700 m apart
    either side of the point between the two hulks, across the wind,
    blue on the south side. If the draw clock ran out, nobody struck, so
    there's no hulk: red comes back 700 m from blue in the same way,
    keeping the crew she had.
- If the other player leaves, the connection drops or the two devices
  ever compute different games (OUT OF SYNC), the game stops and says
  so.

## Room for a campaign (not the MVP)

A campaign could come later: run down cargo ships and loot them, escape
from heavier and better-armed ships, bombard enemy ports, refit at
friendly ones, dodge storms. None of that is in the first version, but
the duel shouldn't be built in ways that rule it out:

- **Any number of ships,** each with a side (blue, red, neutral, or
  later more) rather than hardcoded as "blue" and "red".
- **Ship types are data:** length, sail and hull coefficients, guns per
  side, crew, and later cargo. The duel uses one type. The
  prototype already kept its coefficients in a `Specs` record.
- **Guns are batteries** that belong to something. A ship has two (port
  and starboard). A fort at a port would be a battery on land with its
  own arc.
- **Wind is a function of position and time,** not one global value.
  In the duel it's the same everywhere. A storm would be a moving patch
  of strong, shifting wind.
- **The sea can be bigger than the screen.** It already is, and the
  islands are drawn in chunks as they come into view, so a bigger sea
  still is a parameter change.
- **The map is data in the sim:** a corner grid with places on it.
  Ports would be special tiles with a side and a battery.
- **The CPU steers by goals** (close to fire, rake, flee, follow a route,
  make for port), so a cargo ship that runs and a frigate that hunts are
  the same machinery with different goals.
- **Crew is state that can persist** between encounters. A refit at a
  friendly port is mostly recruiting.
- **Prize crews.** A ship that strikes can be taken instead of left
  adrift: come alongside, and move some of your crew across to sail her
  home or loot her. Those crew come out of your own hit points, so every
  prize makes you weaker until you reach port. That trade is the point
  of using crew as hit points: taking a prize is a real cost. Captains in
  the age of sail really did run short of men this way.
- **State can be saved:** the whole sim state is plain data plus the
  seed, so a campaign save is a serialised state.

### Embellishments after the MVP

These are for the episodic game, once the duel is built and playable.
Each is a sketch, not a rule yet.

- **Shore batteries.** Guns on land at a port or headland: a battery
  with a fixed arc, longer range than a ship's guns, and its own reload.
  A battery has its own gun crew and goes silent when it has none left,
  so bombarding a port means silencing its guns first. Only a fort can hit you out to
  its full range, so you can't trade broadsides with it. You have to
  run past it or come in from outside its arc. **(open: whether a
  silenced battery comes back after a while)**
- **Running aground.** In the MVP, shallows only slow you and touching
  an island bounces you off. With grounding, a ship that enters a
  shallows tile faster than a set speed, or touches a beach, goes
  aground. It stops and can't steer. It loses no crew: the cost is
  time. Only windage can get it off: it floats free if the apparent
  wind pushes it back toward deeper water for long enough. Otherwise a
  **kedge** button frees it slowly. A grounded ship is a sitting target,
  so the charts suddenly matter. **(open: tides; whether heavier ships
  draw more water and ground on shallows a light ship can cross, which
  would give a small ship somewhere to run)**

- **Charged shots** are built, as the Ranged shots setting (off by
  default) until the controls are reworked: see Gunnery and Controls. Still to do from
  the sketch: the other player seeing your guns rise, as a cue to turn
  away (the sim knows, as a battery's `aiming`, but nothing shows on
  her screen yet), and chain shot carried to the rigging.
- **Magazine explosions** (optional): a hit that kills the last of a
  ship's crew has a small chance of blowing her up instead of making her
  strike. That brings back a dramatic sinking without a second damage
  track. It also destroys the prize. **(open)**

## Notes

- **Damage slows a ship (future option).** Fewer crew means sails
  handled more slowly, so less drive and slower turns. That would feel
  more realistic, but it risks unbalancing the game: whoever lands the
  first broadside gets faster relative to their rival, so the gap keeps
  growing. It's out of the MVP. If it's tried, the headless games should
  show how often the side that kills crew first goes on to win, with and
  without it.

- **Headless results** (`node wooden-ships/tools/headless.js 40`,
  hard CPU vs hard CPU, 40 games per row, draft numbers). This table is
  from the first prototype's screen-shaped sea of about 1 × 2 km; on the
  3 km sea, defaults finish 100% (mean 89 s), many islands 100% (102 s),
  no islands 100% (78 s), and easy vs hard 100% (70 s, hard wins 93%).
  CPUs always close on each other, so those runs don't show running
  away. A blue ship that just holds her starting course does: the easy
  CPU took 80–534 s to beat her over 12 seeds (one still going after 10
  minutes), the hard one 63–288 s, often only once she'd pinned herself
  on the edge of the sea. A stern chase between equal ships barely
  closes.
- **On the wrapped 10 km sea**, wrapping alone left some games running
  past 6 minutes (no islands finished 95% of 100 games, against 100%
  with the wall): long chases the wall used to end. In one, red sailed
  170–190 m dead ahead of blue, on the same course at the same speed,
  for the whole six minutes, neither able to bring her guns to bear.
  With the CPU turning to rake when it's chased (see The CPU), defaults
  finish 100% (mean 70 s, 48% / 48%, 5% draws), many islands 100% (86 s),
  gusty wind 100% (79 s), no islands 100% of 100 games (61 s, 9% draws),
  and easy vs hard 96% of 100 (62 s, hard wins 88%). The easy-vs-hard
  games that don't finish have the easy ship stuck in shallows against
  an island for minutes; the code before wrapping did that as often (6
  in 200 games, against 3 in 200 after). A person who runs away is still
  never caught: a runner steering a broad reach away from the enemy,
  with no islands, was still free after 15 minutes in all of 20 games
  against each CPU.
- **With two minutes without a hit as a draw** (see Winning): every
  row finishes 100%. The hard-CPU rows are unchanged, with no games
  timing out (defaults 70 s mean, many islands 86 s, no islands 61 s,
  gusty 79 s); over 100 games with many islands, 1% time out. Easy vs
  hard finishes 100% of 100 (65 s, hard wins 87%), 5% by timing out:
  those are the games with the easy ship stuck in shallows. The
  broad-reach runner draws at exactly 2:00 against both CPUs. A ship
  that just holds her course is still caught by the hard CPU in 11 of 20
  games, and the rest draw by 4:32 (easy: 9 caught, the rest draw by
  5:09).
- **With charged shots** (40 games a row, against the same seeds with
  `tapRange=300`, the old game): defaults 78 s mean against 73 s,
  accuracy 67% against 75%, blue / red 43% / 55% (48% / 48% before);
  many islands 80 s against 77 s, no islands 63 s against 61 s; easy vs
  hard 62 s against 61 s, hard winning 88% against 90%. Every row still
  finishes 100%. One run of 40 with many islands had blue winning 73%;
  over 100 it was 57% / 41%, and the old game leans blue on that map
  too. The CPUs still fight at close range: 83% of their balls are
  200 m taps (about 80% hit), about 15% part charges (40–50% hit) and 2%
  full charges (about 20% hit). A CPU only charges when a tap won't
  reach, and two CPUs closing on each other rarely leave it the gap, so
  changing `tapRange` (150 or 250 m), `landWindow` (25 or 60 m) or the
  hold error (0 to 6 ticks) barely moves length or accuracy. What
  charging is worth shows against a person who stands off. Letting
  lofted balls pass over islands changed little either: defaults 76 s,
  many islands 81 s (58% / 41% over 100 games), easy vs hard 63 s.
- **With a 150 m level shot, the level window and a CPU that presses
  like a person** (40 games a row, against the same seeds before the
  change): defaults 77 s against 76 s, accuracy 70% against 69%, blue /
  red / draws 45% / 50% / 5% against 43% / 55% / 3%; many islands 88 s
  against 81 s; no islands 65 s against 63 s; easy vs hard 67 s against
  63 s, hard winning 98% against 90%. Every row finishes 100%. Easy got
  weaker: its raised shots now have to judge a second ahead. Of the CPUs'
  balls, 88% are level shots (76% hit), 7% part charges (48% hit) and 5%
  full charges (about 1% hit: most are let go because the enemy came in
  under the arc). Before it waited for a ship closing into tap range,
  the CPU raised its guns for twice as many shots and wasted more than
  half of them that way. Hard's rake (see The CPU) is sensitive to the
  gap it starts from: a pursuer 120–190 m astern often isn't hit within
  20 s, before this change as well as after.
- **With the chase turn held and no flapping at a standstill** (#136; 40
  games a row against the same seeds before the change): the CPU's helm
  had been going hard over one way and then the other about 30 times a
  minute, mostly (about 60%) because the chase turn (see The CPU) ended
  itself halfway, then because the point it steered for swapped sides,
  arriving at it, and, with many islands and on easy, a nearly stopped
  ship flipping the helm with every change of sign. Holding the chase
  turn and a −0.3 m/s threshold for going astern (gone since, with the
  reversed rudder) took hard-over
  reversals per ship from 29.8 to 16.6 a minute at the defaults, 45.6
  to 22.3 with many islands and 20.7 to 18.0 easy vs hard. Defaults 62 s
  against 77 s, accuracy 74% against 70%, blue / red / draws 48% / 43% /
  10% against 45% / 50% / 5%; many islands 70 s against 88 s, 67%
  against 64%; easy vs hard 68 s against 67 s, 61% against 62%, hard
  winning 95% against 98%. Every row finishes 100%. Over 100 games:
  defaults 67 s against 79 s, 71% against 68%, draws 8% against 5%;
  many islands 69 s against 85 s, 68% against 65%, draws 9% against 0%;
  easy vs hard finishes 100% against 99%. More draws come with shorter,
  closer fights: both ships striking in the same exchange. Rocks don't
  cost more: crew lost to them per game went from 0.07 / 0.20 to 0.09 /
  0.15 hard vs hard, and 0.26 / 0.19 to 0.28 / 0.25 easy vs hard (100
  games each).
  - What didn't help: holding the rudder 0.5 s before reversing it only
    put off each reversal, since the decision underneath kept
    alternating (26.4 to 19.5 a minute). Margins on which point it
    steers for and on arriving there took off another tenth at most.
  - The rake moved: hard now rakes a pursuer 120–180 m and 240–300 m
    astern within 20 s (13 of 19 gaps 10 m apart, against 9: 210–300 m
    before). From 190–230 m it turns square across too far ahead of
    her, she's aft of its beam where its guns can't bear, and it ends
    the turn once it's more than 35° off her bow. The test now starts
    the chase 160 m apart. (Fixed in #137, below.)
  - Ripples still see the helm reverse about as often as before (14% of
    them against 11%), and the heading swings a little more across a
    ripple (4.7° against 3.6°): close to the enemy the point it steers
    for moves fast, and a steady turn swings further than one that keeps
    reversing. Steadying the helm while a ripple fires brought the swing
    to 1° but barely moved accuracy (71% against 70%). Allowing for its
    own turn in the shot prediction made it worse again (accuracy 64%
    against 74% at the defaults, 55% against 67% with many islands), so
    it still assumes it holds its course.

  | Settings | Finished in 6 min | Mean length | Blue / red wins |
  |---|---|---|---|
  | Defaults | 100% | 81 s | 43% / 58% |
  | No islands | 100% | 86 s | 53% / 48% |
  | Many islands | 100% | 95 s | 53% / 48% |
  | Steady wind | 100% | 81 s | 48% / 53% |
  | Gusty wind | 100% | 96 s | 58% / 40% (1 draw) |
  | Wind shadow off | 100% | 88 s | 48% / 53% |
  | 5 crew per gun | 100% | 128 s | 40% / 60% |
  | Easy (blue) vs hard | 98% | 82 s | 28% / 70% |
  | Square sea (45 × 45) | 100% | 87 s | 60% / 40% |

  - Games finish: no long standoffs. (On the wrapped sea they do: see
    above, and Winning.)
  - Lengths are to the moment the fight is decided, not the end screen,
    which comes 3 s or more later. With balls allowed to land after a ship
    strikes, a run of 40 hard-vs-hard games at the defaults had 5% draws.
  - The CPUs land about two thirds of their balls, because they fight
    at close range. People will do worse.
  - The side upwind at the first shift won only 30–43% of games. That
    says little about the weather gauge (see below).
  - Measured polar at 14 kts of wind: 0.9 kt at 50° off the wind, 3.9 at
    60°, 10.3 abeam, 14.0 at 135° (a broad reach), 11.0 dead downwind.
    Best progress upwind is about 2.2 kts, at 65°. A tack from 65°
    comes through in 5 s in 20 kts of wind and 7 s in 14. In 8 it takes
    11 s and stops her dead on the way. **(open: whether upwind is too slow
    to be fun)**
  - **Ships were small on a phone:** with the whole sea on screen, 25
    lengths across a 390 px screen made a ship about 16 px long. The
    camera now zooms in to 450 m across (about 35 px per ship) and an
    arrow points at the enemy when she's off screen. **(open: whether
    450 m is the right zoom, and whether gun range, 300 m, should still
    fit comfortably on screen)**

- **The weather gauge.** In real fleet actions the upwind ship chose
  whether and when to fight, and the downwind ship could only run or
  wait. The upwind ship here can run down on you at any angle, while you
  have to beat up to reach it, and wind shifts keep upsetting that.
  Between hard CPUs, starting upwind is now a clear edge. It was a
  handicap until the CPU learned to use it (#320). None of this has been
  measured with a person playing.
  - **The CPU used to waste it (#146).** With the wind turned at the
    start so one of two hard CPUs is straight upwind of the other, the
    upwind ship won 43% of decided games at the defaults (1,100 games),
    41% with many islands (800), 38% in gusty wind (300) and 32% with no
    islands (300). It steered straight for a point beside the enemy,
    which from upwind means running down on her bow first. As they
    closed to 200 m, the upwind ship had the enemy within 20° of its
    beam, where its guns bear, in 1% of games at the defaults, and the
    downwind ship in 61% (300 games).
  - **Now it stands off broadside from upwind (#320;** see The CPU). The
    upwind ship wins 72% at the defaults, 65% with many islands and 74%
    with none (260 games each). From the usual start, with the wind
    across, the new CPU beat the old in 57% of decided games: 56% at the
    defaults, 53% with many islands, 57% with none and 61% in gusty wind
    (400 each, sides swapped). At the defaults and with many islands,
    fights are as long as before.
  - **Why only from upwind, and only when her guns bear.** Standing off
    whenever she was 100–220 m away did well against the old CPU, but
    against a ship that just holds her course it won 4 games of 48,
    where the old CPU won 33: she sailed off while it stood off. With
    both conditions it does as well as the old one against her (82 of
    120, against 83) and against a ship that runs on a broad reach (20
    of 120, against 19). A test against another CPU can't show this,
    since CPUs always close.
  - The distances were picked from a few tries of 120 games, where a
    far end of 180 or 260 m, or a near end of 70 or 130 m, won 42–53%
    against the old CPU. That's too few games to say how much they matter.
  - **Trying for it doesn't get it** (this entry and the next are from
    before #320). A hard CPU that beat to windward whenever it was out
    of gun range and less than 100 m upwind, against the hard CPU as it
    is, sides swapped, won 55% of decided games at the defaults and 57%
    with many islands (1,400 games each), 56% in gusty wind and 60% with
    no islands (300 each). At the defaults and with many islands, fights
    were no longer than usual. But it was upwind at the first hit only
    about half the time, as without it: beating makes about 2 kts, and a
    fight is joined in about 20 s. So its edge isn't from holding the
    gauge; where it does come from isn't known. It landed the first hit
    in 63–77% of games. At the defaults, starting downwind, where it
    needs the gauge most, it won 51% (300), no better than the 57% the
    downwind ship wins anyway, and beating whenever out of range,
    already upwind or not, won 49% (600). Steering for a point upwind of
    the enemy instead won 46% at the defaults and 51% with many islands
    (800 each).
  - **Favouring the upwind side of the enemy** when choosing where to
    fight from won 60% at the defaults (800 games), but so did favouring
    the downwind side (400). Favouring whichever point it was already
    making for, with no eye to the wind, won 58% (700). So that gain
    isn't from the wind, and is probably from changing its mind less.
    With many islands, favouring upwind won 51% (400) and favouring the
    point it was making for 55% (300).
  - So the CPU uses the gauge when it has it, but still doesn't try for
    it. The headless tool's "upwind at the first shift" figure says
    little about it: the first shift comes at 20–40 s, by when the fight
    is usually joined.
- **What carried over from the 2022 prototype,** and what was fixed:
  - Apparent wind, the `|sin| − cos` drive with its 45° no-go zone, and
    drag rising with the square of speed are kept as they were.
  - **Turn rate was per frame,** not per second, so the ship turned
    twice as fast on a 120 Hz screen. It's per tick now, at a fixed
    tick rate.
  - **The ship could turn while stopped.** Turning now scales with
    forward speed, which is what makes being in irons possible. (It never
    drops below 15%: see the last entry here.)
  - **There was no keel.** The prototype blended one drag coefficient
    between bow and beam values depending on how far the ship was
    slipping sideways, so it crabbed out of turns. Separate forward and
    sideways drag fix that.
  - **The rudder bent the drag vector** (drag pointed along velocity
    minus the turn). That's gone. The rudder only turns the bow.
  - **The two scenes didn't agree where 0° was.** There's one
    convention now: 0 is east, angles increase clockwise (screen y
    points down), and wind direction is where it blows *from*.
  - Drive is still proportional to apparent wind speed, not its square
    as in real life. Linear was easier to tune in 2022, and squaring it
    would make gusts swing too hard. **(open)**
- **Deterministic core.** As in the other toys, `sim.js` runs on a
  seeded random generator and fixed ticks, and nothing else. State is
  in floats, unlike the integer state of Dot Swarm, because sailing is
  continuous. Floats stay deterministic across browsers as long as the
  sim only uses `+ − × ÷` and `sqrt`, which IEEE 754 defines exactly.
  `Math.sin` and `atan2` aren't defined exactly, so headings are stored
  as integers (65,536 to a full turn), sines come from a lookup table,
  and the angle of attack is never computed as an angle: `sin a` and
  `cos a` come straight from the cross and dot products of the bow and
  the apparent wind. Lockstep network play depends on that.
  - The draft said the table would be committed to the repo. It's built
    at load instead, from a Taylor series that uses only `+` and `×`, so
    every engine builds the same table without shipping a megabyte of
    numbers. The CPU finds headings from vectors by binary search on the
    same table, never `atan2`.
- **Art.** This uses the prototype's sprites and terrain, copied into
  `wooden-ships/assets/`: the ship sheet
  (`shipsMiscellaneous_sheet`) and the terrain tiles (`tiles_sheet`). The sheet names match Kenney's
  [Pirate Pack](https://kenney.nl/assets/pirate-pack), which is CC0, but
  the files haven't been checked against the pack itself yet. It's
  drawn on a plain canvas to start, reading the sheet's XML atlas
  directly. If the game turns out to be worth polishing, porting to
  Phaser for its particles, tweens and atlas loading only touches
  `render.js` and `main.js`, because the sim never depends on the
  renderer.
  - Ships are drawn as a hull (`hullSmall`, its length scaled to the
    ship's length and its width to her beam, so the hull you see is the
    capsule a ball hits) with a separate sail (`sailLarge`) on top, rotated to the sail's trim angle, so you can
    see how the ship is set to the wind. The four hull pictures show
    damage: (1) above two-thirds crew, (2), (3), and (4) once she
    strikes. The ready-made `ship (n)`
    sprites have their sails fixed fore and aft. The sheet has sails in
    several colours, including blue (`sailLarge (5)`) and red
    (`sailLarge (3)`).
  - **Light and shadow.** The sun is fixed to the screen, high in the
    upper left, so shadows fall down and to the right on both devices.
    A guest's view is turned round, so in world terms their shadows fall
    the other way; light from below the screen would make raised things
    look sunken. (`SHADOW_DIR` in `render.js`; the island layer is drawn
    again when the view turns round.)
  - A ship sits on the water rather than over it: a pale rim of foam
    round the hull (brighter as she makes way), and the hull's own soft
    shadow, tight to her (1.6 m), falling across the foam so the foam
    shows on the sun's side. The sail casts its shadow farther (5 m),
    because it's higher, so the shadow turns with the trim and shows it
    a second time. Shadows are the sprites' own shapes, made once at
    load. A long drop shadow would make her look like she's hovering.
  - Cannonballs have a small soft shadow on the water. The shadow runs
    along the ball's track, a little toward the sun's side, and the ball
    is drawn above it by its height in the sim (see Charged shots), 9 m
    per hull height so the arc reads from above: a tap rises 9 m at
    most, a full charge about 20. The ball is raised toward the top of
    the screen, not along a world direction, so it reads the same in the
    guest's turned view.
  - `cannonBall`, `explosion1–3` and `fire1–2` cover shots and hits.
    `flag (n)` can be lowered when a ship strikes. `wood (n)` can be
    wreckage from a magazine explosion.
  - Islands are sand with a beach and shallows, from the corner terrain
    set above. Now and then a straight beach edge is one of the three
    the prototype's map lists as alternates (a wreck, a cannon, a rock
    washed up), turned to face the sea.
  - Bigger islands have grass inland. A tile is grass when its corners
    are land and so are the eight tiles round it, so every island keeps
    at least a tile of beach. The sheet has whole grass tiles and a sand
    clearing in grass, but its grass edges only come as part of a
    ready-made island with a beach rim, so the renderer cuts the rim
    off and lays the edges over the sand next to the grass. Sand caught
    between grass on opposite sides, or in a corner of grass, becomes
    grass, because there are no pieces for those. Grass and debris are
    picked when the island layer is drawn, not by the sim: ships and
    balls treat grass as land like any other. The grass is blended 40%
    of the way toward the sand's colour (`GRASS_SOFTEN` in `render.js`),
    so it sits with the pale sea; the plants keep the sheet's green.
  - Palms and plants (69–71, 86, 87) stand on inland tiles: about 1 in
    14 sand tiles and 1 in 8 grass tiles, nudged off the tile's middle,
    turned any way and given a soft shadow so they show on grass of
    their own green. Tiles without a plant may get a rock instead (about
    1 in 11 sand tiles and 1 in 14 grass tiles of those): plain rocks
    mostly on sand, mossy ones (64–66) mostly on grass, with a tighter
    shadow. That scenery is only ever on land.
  - The islands are given depth when their layer is drawn, lit from the
    same sun: water paler toward the shore across the shallows; a broken
    white line of surf 1.8–3.8 m off the beach; and a faint grain on the
    sand. The beach has a thin rim all round, light on the sides facing
    the sun and a darker sand on the sides facing away (its own shape
    moved 1.6 m down-sun), with a lighter band just inside its sunny
    edges, so it reads as raised; an even, heavier rim all round read as
    an outline. The grass is done the same way (a light green rim,
    darker on its shadow side) and casts a soft shadow onto the sand.
    The rims make the beach look a little wider than where the sim's
    land begins, which doesn't matter: the sim takes the terrain at a
    point from the nearest tile corner anyway.
  - All of that is drawn once, when a chunk of 16 × 16 tiles first comes
    near the screen, and costs nothing a frame after. The surf, the rims
    and the grass's shadow are made once per tile piece and stamped
    under each piece, like the tiles themselves, which draws the same as
    working them out for a whole island but much faster. (The beach's
    lighter band can't be done that way, since every tile's edge would
    light up, so it's worked out on the whole beach.) The surf's
    breaks repeat every two tiles, so they run on unbroken from one
    piece to the next. On a frame that draws no new chunk, the renderer
    draws one just off screen, so chunks are usually ready before they
    come into view. Even so, a chunk with land takes about three times as
    long to draw as before (in a desktop browser, about 45 ms instead of
    15 for the slowest frame while sailing past islands; ordinary frames
    are unchanged), so it may drop a few frames on a slow phone; that's
    not been measured on a phone.
  - Offshore rocks (the sim's hazard) are the plain grey rocks (48–50),
    sized to the sim's rock, with a tight shadow on the water, on a
    lumpy pale patch of broken water inside a broken ring of foam, so
    they read as something to steer clear of.
    Striking one throws up a ring of spray, and planks and a crunch
    when it costs crew.
  - Planks fly off a ship when a ball hits her (three a ball), clear of
    the explosion and the smoke. They splash down and float for a couple
    of seconds, so she leaves a trail of wreckage. They're drawn well over
    life size: before, they were about 5 × 3 px on a phone and faded under
    the explosion, and players missed them.
  - A hull sprite is 108 px long for a 40 m ship. So 64 px terrain
    tiles come out at about 22 m, which sets the tile size above.

- **The ripple is 0.4 s a gun (#139).** It was 0.1 s, which ran the four
  booms together and made a broadside land as one group. At 0.4 s it
  rolls out over 1.2 s: turning while it fires fans the balls across
  four bearings, and a target that moves between the first ball and the
  last makes a crossing shot more forgiving and a square-on one less so.
  Hard against hard, 100 games, 0.1 s then 0.4 s: every game finished;
  accuracy 71% then 63%; mean length 67 s then 73 s; blue/red/draw 46/46/8
  then 39/51/10 (inside the noise at that size). The CPU reads the
  parameter, so it allows for the spread. The aim rings do too (#211):
  each gun's ring is aimed from where both ships will be when that gun
  fires, if they hold their course, so against a moving foe the four
  rings string out along her track instead of sitting in a row.

- **The chased CPU's rake lands from further off (#137).** Turning square
  across a pursuer's course, hard missed her from 140 m and 180–240 m
  astern (the test's setup: wind astern, both at 6 m/s, 8 seeds a gap,
  a hit within 20 s). As it sails off square and she comes on, she slides
  aft of its beam: from 200 m, from 102° to 128° off its bow in 4 s,
  inside the arc for about 1.5 s at charged range. Then it's more than 35°
  off her bow, the chase ends, and it settles on a parallel course ahead
  of her. Wanting one predicted hit instead of two changed nothing: it's
  the geometry. With the wind from 225°, the square side nearer its
  heading was inside the no-go zone, so it beat, lost way and lay in irons
  while she sailed past (140–220 m all missed).
  - Now it takes the other square side when the nearer one can't be
    sailed, and a chase that starts 135 m or more apart turns halfway from
    square across her course toward square to the line between them.
    Most chases in CPU games start closer than that (in 200 games, 1,380
    chase starts: 63% under 120 m, 84% under 150 m), where square across
    already lands.
  - Gaps 100–300 m, 10 m apart, 8 seeds, by where the wind blows from,
    hits before then after: 180°, 102 then 168 of 168; 135°, 168 then 168;
    225°, 72 then 168; 90°, 56 then 136; 270°, 144 then 136; 0°, 90 then
    103; 45°, 125 then 149; 315°, 124 then 144. In all, 881 then 1,172 of
    1,344. With the wind abeam it still missed from 210–240 m, and from
    the north (0°) from 250 m out. (Both settled below.)
  - Turning square to the line between them in every chase landed from
    every gap in the test's setup but lost whole games against the CPU as
    it was: 168–210 at the defaults, 152–219 gusty, 168–197 with many
    islands (400 games each, sides swapped every other game; the same CPU
    against itself, 187–183). A guess, not checked: it swings onto her
    beam sooner, where her guns bear too.
  - Against the CPU as it was, the change is even in whole games: 191–181
    at the defaults, 186–185 gusty, 183–189 with many islands, and easy
    against easy 167–175 (400 games each, sides swapped). The rake rarely
    decides a CPU game; against a player who holds a stern chase it should
    matter more. Easy, a second late, still misses from about 200 m.
- **The hard CPU rakes a pursuer who follows (#137).** Every chase above
  had her hold her course. When she steers for the CPU instead, as a
  player would, hard hit her in none of 220 runs (wind from 90°, 135°,
  180°, 225° and 270°, gaps 100–300 m, 20 m apart, 4 seeds, a hit within
  20 s), and easy in 190. Two causes:
  - It picked the side to cross on afresh every few ticks. As she turned
    after it the nearer side changed, and it swung back without firing.
    Keeping the side: 140 of 220.
  - Balls carry the ship's own way and the guns point straight at her, so
    a shot at a ship on the beam lands off to the side: about 40 m at
    200 m with the wind abeam, against a ship end on. So being in the arc
    isn't enough, which the entry above missed. Turning on until she's
    60° off the bow, forward of the arc, lets the drift carry the balls
    to her. With both: 176 of 220, and against a pursuer who holds her
    course 220, up from 204, which closes the gap with the wind abeam.
  - The misses with the wind from the north weren't chases: she's pointed
    into the wind and drifts almost to a stop. The tests leave them out.
  - Neither is for easy: keeping the side took it from 190 to 83 against a
    pursuer who follows, and with the 60° turn as well it was 153.
  - Whole games against the CPU as it was, sides swapped: 191–171 at the
    defaults (400 games), 133–134 gusty (300), and with many islands
    130–153 (300), then 473–455 over 1,000 fresh seeds. Even. The
    pursuer in these runs never fires back, and no one has played it yet.
- **The rudder never reverses, and always bites a little.** A player kept
  ending up in irons, even coming off a downwind run with way on. Two
  causes, measured in steady wind on open sea, the wheel hard over:
  - Turning from dead downwind up through the wind, she stopped short at
    8, 11, 14 and 17 kts of wind and came through only at 20. She turns
    faster than her way can follow, so the keel kills it: in 14 kts, 11.0
    kts of way is 7.9 with the wind abeam, 4.1 at 45° and 1.5 head to wind.
  - Then she stayed there. Holding the wheel the way you wanted the bow to
    go, she drifted astern, the rudder reversed and swung her back into
    the wind, for as long as you held it (a minute, at 8, 14 and 20 kts).
    The way out was to put the wheel over the wrong way whenever she went
    astern, which nothing on screen says.
  - With `minSteer` she comes through from downwind in 18 s, 12 s and 8 s
    at 8, 14 and 20 kts, and gets out of irons in 6–8 s. A careless turn
    still costs her nearly all her way.
  - Why 15%: anything from 5% up frees her, so it only sets what irons
    cost. At 5% getting out takes 16–18 s, at 10% 9–10 s, at 30% 4–5 s.
    At 15% it's a little over one reload (5 s). A choice, not yet
    playtested.
  - Only stopping the reversal wasn't enough: at 17 kts she still stuck.
    Nor was a heavier ship (`mass` 9 or 12) or a faster helm (`turnRate`
    55). Keeping half the speed a turn loses worked for the turn but not
    for getting out of irons, and makes turning cheap; it wasn't taken.
  - The hard CPU got stuck too: stopped within 40° of the wind with an
    enemy 600 m off, all round, it wasn't 60° off and making 3 kts within
    90 s in 85 of 120 starts, because its rule for irons let go as soon as
    it moved. Now it keeps to it, and always is (42 s at worst, in 8 kts
    of wind). Both levels reach the speed to tack within 20 s every time.
  - Whole games, 200 a row, wins for each CPU (they swap sides every
    game; the rest are draws), before then after: hard against hard at the
    defaults 92–92 then 90–93, with many islands 92–90 then 88–93, gusty
    104–78 then 93–86, 8–10 kts of wind 83–102 then 88–96, and hard
    against easy 196–1 then 198–2. Lengths are within 7 s. Helm hard over
    one way then the other: 11.6 then 8.2 times a minute at the defaults.
  - The hard CPU catches more ships that only sail away, with islands: on
    a broad reach 92 then 136 of 200, holding their course 148 then 159.
    With no islands, 110 then 110 and 162 then 170.
  - **(open: whether a stopped ship turning 6° a second to bring her guns
    round is too easy)**
