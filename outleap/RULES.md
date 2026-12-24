# Outleap — Rules

Two civilizations spread across a spiral galaxy by jumping their fleets
from star to star, hunting for seven relics hidden around it. Jumps are
instant but inaccurate: the farther you jump, the more likely you are to
land somewhere you didn't mean to go, and a fleet that strays too far
from home can be lost for good. Hold four relics in your settlements
through your rival's turn, or take every one of your rival's
settlements, to win. Relics can be taken from carriers and from
settlements, so none is safe until the game ends.

Turn-based. You play one civ; the CPU or another person online plays the
other (see Playing online). Built so that more civs can be added later
(see Later).

> **Tuning.** The numbers here were tuned with headless CPU-vs-CPU games
> (`tools/headless.js`), not yet with many people. The knobs live in
> `DEFAULTS` in `src/sim.js`. [DESIGN.md](DESIGN.md) has the reasoning
> behind the hunt and the measurements.

## The galaxy

- A hex map shaped like a two-armed spiral galaxy, generated from the
  game's seed. Small, medium and large galaxies reach up to 10, 12 and
  14 hexes from the center. The map ends 2 hexes past the galaxy.
- The layout is point-symmetric (turned 180° about the center), so
  neither civ has an advantage. Each civ starts at the outer end of one
  arm.
- Every hex is one of:
  - **Arm:** rich. Potential value 3–5.
  - **Periphery:** the arm's fringe. Potential value 1–3.
  - **Void:** the space between arms. Worth nothing and can't be
    settled, though stacks can jump through it and stand in it.
  - **Core:** every hex within 2 of the center. Can't be settled. A
    jump into or out of the core that scatters destroys the stack, and
    the core's glare can destroy fleets that end a turn there (see The
    core).
- **Beacons:** two very bright stars on each arm. Jumps aimed at a
  beacon hex get +1.
- **Dust lanes** run along stretches of the periphery, between the arm
  and the void. Dust blocks line of sight. A jump whose straight line
  crosses a dust edge is allowed only if it's one hex long, or goes from
  one of your settlements to another.
- **Potential values are hidden.** A hex's value is revealed to you the
  first time one of your stacks lands in it. Your rival learns it only by
  going there too.
- The core blocks line of sight through it (not into or out of it).
- **Seven relics** and **four neutral systems** are hidden around the
  galaxy (see Relics and Neutral systems).

## Pieces

- **Fleets** are the basic unit: ships, but also people. You spend them
  to found and grow settlements and to do research, so every fleet is a
  choice between strength and growth.
  - Fleets in the same hex form one **stack**.
  - You see your rival's stacks, but not their exact size. A stack shows
    as one of: 1, 2–3, 4–6, 7+. The CPU sees yours the same way.
- **Settlements** are permanent. They're never moved or destroyed, but
  they can change hands.
  - A settlement's **value** can be raised to the hex's potential.
  - Each turn it produces resources equal to its value.
  - It anchors your jumps (see below).
  - It keeps any relics delivered to it, for whoever owns it.

## Jumping

On your turn each fleet can jump once. A jump goes straight to the target
hex without crossing the space in between. You can split a stack and
send its fleets to different places.

- **Safe range** = 2 + Reach, in hexes.
- **Chaining:** fleets that land *on target*, within safe range, at one
  of your own settlements may jump again. A settlement founded or taken
  this turn doesn't count until your next turn. Inside a connected network of
  settlements a stack can travel any distance in one turn.
- **Over-range jumps** are allowed only *from* your own settlement (not
  one founded or taken this turn). They
  scatter more often and more severely, and always end the move.
- Landing anywhere else ends the move.
- A stack carrying a relic never chains.

### Scatter

A jump of 1 hex never scatters. For longer jumps, roll a die:

```
roll = d6 + Focus
          + 1 if the target is your own settlement
          + 1 if the target is a beacon
          - 2 if the jump is over range

need = 2 + floor(distance / 3)
```

- If `roll >= need`, the stack lands on target.
- Otherwise it **scatters**:
  - It lands `need - roll` hexes away from the target, in one of six
    random directions.
  - It loses one fleet for every 2 hexes of scatter (rounded down).
    Losses double on an over-range jump.
- **Lost in space:** a scattered stack is destroyed if it lands off the
  map, in the core, or somewhere not in sight of any of your
  settlements. In sight means within **sight range** (5 + Reach) and with
  a clear line of sight. A stack whose losses use up all its fleets is
  gone too.
- **Exception:** a jump aimed at your own settlement is never lost to
  the map edge, the core or sight. It falls short of the edge or the
  core instead. It can still lose fleets. (A jump out of the core that
  scatters is fatal regardless.)
- **Preview:** before you confirm a jump, the game shows the exact odds
  of landing on target and every hex you might scatter to, marking any
  where you'd be lost. Scatter is a risk you choose, never a surprise.

## Combat

Combat happens when a stack lands in a hex holding a rival stack, on
target or by scattering. It's fought to the finish:

```
strength = fleets + Force (+1 when defending at your own settlement)
hits     = floor(strength * d6 / 10), minimum 1
```

- Both sides roll and deal hits at the same time, round after round,
  until one side (or both) is gone. Each hit destroys one fleet.
- Destroying a stack that carries a relic captures it (see Relics).

### Taking settlements

- A stack in a rival settlement with no defending fleets tries to
  **take** it: when it arrives, and again at the start of each of its
  owner's turns while it stays.
- The attempt succeeds if `d6 + fleets + Force >= settlement value + 4`.
- A settlement with a rival stack in it is **besieged**: it produces no
  resources and nothing can be built there.
- A taken settlement becomes yours, with its value lowered by 1
  (minimum 0), **along with any relics it holds**. Like a new one, it
  isn't working until your next turn: it can't build or grow, anchor
  chain or over-range jumps, or take delivery of a relic.
- **Conquest roll:** each successful take also rolls for a tech. On a 5
  or 6 you copy one random tech of the loser's that you don't already
  have.

## Techs

Each tech has a name and belongs to one of four types. A tech's only
effect is +1 to its type, and techs of the same type stack.

| Type | Effect of each tech |
|---|---|
| **Reach** | +1 safe range and +1 sight range |
| **Focus** | +1 to scatter rolls |
| **Industry** | +1 fleet you can build per settlement per turn |
| **Force** | +1 strength in combat and when taking settlements |

There's no tech tree and no prerequisites. Relics give no tech bonus.

- **Research:** two named techs you don't know are on offer. They stay
  on offer until you research one; then a new one is drawn. Pay in
  fleets at one of your settlements:

  ```
  cost = 2 + floor(techs known / 3) fleets
         - 1 if your rival already knows the tech
  ```

- The names are pure flavor, six per type, taken from the StarForce
  setting's technology (`star-troopers/STARFORCE-SETTING.md`): *Tac-Shift
  Cycling*, *Gnostech Telesymbiosis*, *Improved Gravity Sleds*, *Heissen
  Field Modulation*, and so on. *Silverwolf Projection* is an invented
  eponym, after the cyborg who opened the first window.
- The two civs also get names, drawn from the game's seed (`src/names.js`):
  Terrans, Orrin and Vell, the *StarSoldier* peoples that Star Troopers
  plays, the Cepheids, Rigelians and Wezeni from *Outreach*'s scenarios, and
  the Wanderers and RxPexy from the League's later history (*Beyond 3000*),
  and Zoyem-A’harg, which is the owner's own. They change no rule.

## The core

- At the end of your turn, every one of your fleets in the core rolls a
  d6 and is destroyed on a 1, whether it moved this turn or not.
- A stack wiped out this way drops its relic where it stood.
- The danger of getting there is separate: a jump into or out of the
  core that scatters destroys the stack.
- The core isn't the goal any more, but relics can be hidden there like
  anywhere else (about two games in three on small galaxies, one in
  three on large), and it stands between the two civs, so crossing the
  galaxy means going around it or chancing it.

## Relics

### Where they are

Seven relics are placed at the start of the game and hidden. There are
never any more: nothing respawns.

- Two of them lie on the hexes of a mirrored pair of neutral systems,
  one each (see Neutral systems, Guarded relics).
- The other five can be on any hex that's:
  - at least 4 hexes from either home;
  - outside every neutral's territory;
  - either in the core, or within 2 hexes of an arm or periphery hex
    that's outside every territory too, so there's somewhere nearby to
    found a settlement.
- Relics are at least 3 hexes apart. Every such hex is equally likely.
- The five are drawn again until all seven are balanced between the two
  homes, by straight-line distance:
  - their total distance to one home equals their total distance to the
    other;
  - their median distance to one home equals their median distance to
    the other;
  - neither civ has four or more relics that are each 3 or more hexes
    nearer to it.
- No relic is put on any particular hex to achieve this, so where any
  one relic is can't be predicted. The rule balances the set. A typical
  game gives each civ one or two relics deep in its own side, and the
  rest in between or on the far side.
- Players know this rule, so finding relics tells you something about
  where the rest can be.
- If no balanced draw turns up after 4,000 tries, the spacing drops to 2
  hexes; after 4,000 more, the first draw that fits is used, balanced or
  not. Over 500 seeds per galaxy size, it never came to that.

### Finding them

- A relic is hidden until one of your stacks lands near it: within **1
  hex on small galaxies, 2 on medium and large**. On target or by
  scattering both count, even if the stack is destroyed on landing. A
  stack lost in space finds nothing.
- Then it's revealed **to you**. Your rival doesn't see it until they
  find it too.
- Your settlements don't find relics, however close. Searching is a
  stack's job.
- A relic a neutral guards is found with the neutral (see Neutral
  systems), wherever in its territory you land.
- **What's public:** stacks carrying relics, and how many relics each
  settlement holds, either civ's. Anything you could capture, your rival
  can see.

### Picking up and carrying

- A stack that lands in a hex with a relic and **holds it through the
  rival's turn** picks it up at the start of its owner's next turn. The
  rival gets one turn to knock it out.
- **A stack carries one relic at most.** It picks up one at a time and
  leaves any others lying there, and a stack already carrying one can't
  pick up another. Whoever jumps carries the relic with them. A jump that
  would put two of your relics in one hex isn't allowed, unless it's into
  one of your working settlements, where the relic is delivered on
  arrival.
- **Capture:** when a stack destroys a carrier in combat, attacking or
  defending, it takes the relic at once, unless it's already carrying
  one. Then the relic drops in the hex, and the winner knows it's there.
- A carrier destroyed by the core's glare or a neutral's raid, or one
  that wipes out with its attacker, drops its relic in the hex. Anyone
  can pick it up the same way: hold the hex for a turn. A dropped relic
  stays hidden from a civ that had never found it.
- A carrier lost in space loses its relic too: it turns up again in a
  random hex, hidden from both civs. It can be any hex a relic could have
  been hidden in at the start (away from both homes, outside every
  neutral's territory, in the core or near somewhere a settlement could
  go), as long as no settlement and no stack stands there, so it is never
  delivered or picked up the moment it lands.

### Holding them

- **Delivering:** a carrier delivers its relic when it reaches one of
  your working settlements that isn't besieged.
  - Founding a settlement where the carrier stands, or taking one, works
    too: the relic is delivered at the start of your next turn if the
    carrier is still there. Founding or researching can't spend a
    carrier's last fleets.
- **A relic lying loose in one of your settlements is delivered** at the
  start of your turn, unless the settlement is besieged. That happens
  when a carrier dies attacking it, or when the core wipes a stack out
  during a siege. Nobody has to arrive and hold the hex.
- **A delivered relic stays in that settlement for good.** Nobody can
  pick it up or move it. It counts for whoever owns the settlement, even
  while the settlement is besieged.
- **Taking a settlement takes its relics.** They stay where they are,
  now yours.
- So where you deliver is a choice. A new settlement near the relic is
  quick, but at value 1 it's easy to take (`d6 + fleets + Force >= 5`);
  carrying the relic home is slow and risky.

## Neutral systems

Four settlements that nobody owns, sitting in the arms with a garrison.
Each takes one of the four faction names the civs aren't using (see
Techs, where the names are listed), as "the Vell System" and so on.

- **Placement.** Two mirrored pairs (the layout is point-symmetric, so
  both civs face the same ones). Each is on an arm hex (not a beacon),
  outside the inner third of the map, at least 4 hexes from either home
  and at least 5 from each other. Its **value** is the hex's potential,
  and it starts with no fleets.
- **Guarded relics.** One of the two pairs has a relic on each neutral's
  hex. Finding the neutral finds its relic too, on every galaxy size. It's
  picked up like any relic: a stack that clears the garrison and holds
  the hex through the rival's turn picks it up, whether or not it has
  taken the neutral yet.
- **Territory.** Every hex within 2 of a neutral, its own hex included.
  Nobody can found a settlement in a territory until the neutral is
  taken, and then the territory goes with it. Stacks can still jump
  through and stand in one.
- **Finding.** A neutral is hidden until one of your stacks lands in its
  territory, the same way as finding a relic. Then it's revealed **to
  you**: its value, and its garrison as a size band (none, 1, 2–3, 4–6,
  7+). Your rival has to find it too.
- **Raids.** Right after a civ's turn ends, each neutral with 3 or more
  fleets raids that civ's weakest stack inside its territory (fewest
  fleets; a tie goes to the one nearer the neutral, then the lower hex).
  It sends all but 1 fleet. The fight happens where the stack stands: no
  jump, no scatter, and the stack gets its Force while the raiders get
  none. Raiders that survive go home. The landing that finds a
  neutral is safe: that stack isn't raided when the turn ends. Any later
  landing in a territory you've found is raided as usual. A neutral raids
  whether or not you've found it.
- **Attacking and taking.** Landing on a neutral's hex, aimed or
  scattered, fights its garrison, which defends at +1. If you win, the
  usual take roll follows: `d6 + fleets + Force >= value + 4`, with no
  conquest roll. A neutral you take becomes your settlement at value − 1,
  not working until your next turn, like any taken settlement. If the
  roll fails, your stack stays and tries again at the start of each of
  your turns.
- **Its economy.** Once a round, a neutral with no stack on its hex gains
  resources equal to its value, pays 1 resource for each fleet beyond the third, and,
  with 3 resources and fewer than value + 1 fleets, builds one fleet. So
  from none at the start it builds one a round up to value + 1, and a
  neutral that just raided is back at 1 fleet plus survivors.

## A turn

Civs take whole turns, one after the other. Against the CPU you go first;
online the host does. The civ going second starts with 1 extra resource to make
up for it.

At the start of your turn:

1. **Relic win:** if your settlements hold four or more relics, you win
   (see Winning).
2. Once a round, the neutrals' economy.
3. Carriers waiting at your settlements deliver their relics, and so do
   relics lying loose in them.
4. **Income and upkeep:** gain resources equal to the total value of your
   settlements that aren't besieged. Pay 1 resource for each fleet beyond the
   third in any one hex. Fleets you can't pay for are lost, from your
   biggest stacks.
5. Stacks holding a relic's hex pick one up.
6. Stacks in rival settlements and neutral systems try again to take
   them.

Then, in any order:

- **Jump** fleets.
- **Build**, using only fleets that began the turn in the hex (fleets
  that jumped in this turn have to wait until next turn):
  - **New fleet:** 3 resources, at a settlement of value 1 or more, not founded
    or taken this turn. Up to
    1 + Industry per settlement per turn. A new fleet can't jump until
    next turn.
  - **Found a settlement:** spend 2 fleets in a hex whose potential
    you've seen and that has no settlement, outside the void, the core
    and every neutral's territory. Fleets that jumped in this turn can
    found it straight away. The new settlement has value 1 (or 0 if
    that's the hex's potential).
  - **Grow:** spend 1 fleet for +1 value, up to the hex's potential. You
    can't grow a settlement in the turn it was founded, and you can't
    build fleets at a settlement in a turn you grow it (or grow it in a
    turn you built there).
  - **Research:** see Techs.

Then end your turn. Your fleets in the core roll for the glare, then the
neutrals raid.

## Winning

- **Relic win:** at the very start of your turn, before anything else,
  if your settlements hold four or more relics, you win. So reaching four
  during your turn, by delivering or by taking a settlement, gives your
  rival one turn to take one back.
- **Elimination:** a civ with no settlements is out, along with all its
  fleets (their relics drop where they stand). The last civ standing
  wins.
- **Time:** after 60 rounds, the civ holding more relics wins, then the
  one with more total settlement value. Equal is a draw. Between two
  CPUs, 1–2% of games get there.

## Start

- Each civ starts with:
  - one home settlement of value 3 (potential 5), at the end of its arm;
  - 4 fleets and 3 resources;
  - no techs, and two on offer.
- Home hexes and the hexes around them are revealed to their owner.

## Controls

- **Pan** by dragging, **pinch** or scroll to zoom. At the start of your
  turn the map fits your settlements and stacks. **Home** recenters on
  your home. **Next** visits each stack and settlement that can still do
  something (jump, settle, build, grow, research) that you haven't looked
  at this turn; it goes grey, and End turn pulses, once you've seen them
  all.
- **Jumping:** tap a stack (blue hexes are in safe range, gold ones over
  range), use − and + to choose how many fleets to send, tap a target
  to see the odds and scatter preview, then press Jump. Tapping the
  target again cancels the aim. Selecting a stack moves the map just
  enough to show where it can reach; aiming never moves it.
- **Settlement actions:** tap one of your settlements to build, grow or
  research there. Tap a stack on an empty hex to settle it. Costs show
  as icons: the coin for resources, the arrowhead for fleets. A button
  that can't be used now is greyed out; its tooltip says why.
- **The hex panel** (tap any hex) shows what your civ knows of it. Its
  title is whose world it is ("Cepheid Homeworld", "Orrin Settlement"),
  a neutral system's name, or the terrain, with besieged, beacon and
  dust lane after it. Under that, one line:
  - size as one disc per point of potential, filled in the owner's
    color, the rest dark ("?" where you haven't seen the potential);
  - ◆ n for relics held there, ◇ n for a loose relic you've found;
  - fleets as one arrowhead each: yours bright when ready to jump and
    dimmed when not; a rival's or a neutral's as its size band, the
    band's least bright and the rest up to its most dimmed (7+ shows
    seven and a "+"); past ten, "+ n"; a gold ◆ after a stack carrying
    a relic.
- **Aiming** shows the three ways the jump can go, each as a glyph and a
  whole percentage, adding up to 100: **On target** (green, an arrow
  dropping onto an oval), **Scattered** (gold, four arrows spreading out:
  the stack survives, maybe short of fleets) and **Lost** (red, a heavy
  cross: the whole stack is destroyed), with Jump and Cancel. The map badge
  over the target still shows the on-target chance alone.
- **On the map:** a relic you've found glows as a gold diamond where it
  lies; a stack carrying one shows a small diamond; a settlement holding
  relics has a gold ◆n badge. A neutral you've found is a grey ring with
  its value, its garrison and its territory's outline, and a gold diamond
  at its top left if you've found the relic it guards.
- **Status bar:** for each side, banked resources (coin), techs
  researched (flask) and relics held (◆ n/4). Tap either side to compare
  the two civs: resources, techs, each tech type's bonus and relics
  held.
- **End turn.** It pulses when you've seen everything that can still act.
- During your rival's turn the camera follows its jumps if they're off
  screen. Arrows at the screen edge point to rival stacks near your
  settlements that you can't see.
- **Watching the hunt again:** once it's over, **Watch replay** on the end
  screen plays the whole game, sped up (one to three minutes), on the
  whole galaxy. Nothing is hidden: every relic and neutral shows from the
  start, found or not, with both sides' exact fleets. The strip along the
  bottom leans to whoever held more relics; tap or drag it to go to a
  moment. Tap the galaxy to pause; drag and pinch still work. Online, each
  player can watch on their own. Replays aren't saved: the next game
  replaces it.

## Playing online

**Play online** makes a room and shows its code and a link; the other
player opens the link or types the code under **Join with code**. Games
go through the relay in [`multiplayer/`](../multiplayer/README.md).

- The host plays civ 0 and goes first; the host's galaxy size and turn
  clock apply. Each player sees their own civ in blue, and only what
  their own civ has found.
- Every move travels as you make it, and your rival's device plays it
  back at CPU pace, so you watch them move as you'd watch the CPU. Both
  devices run the same game from the host's seed and check they agree
  after every move.
- **Turn clock** (30 s, 60 s, 2 min or off; 60 s unless the host picks
  another). It runs from the start of each of your turns, except the
  game's very first turn. When it runs out, your turn ends and the moves
  you made stand. A civ with more stacks and settlements has more to do
  in the same time, which gives one that's behind a little room.
- If your rival goes quiet for their clock plus 30 seconds (a phone
  asleep in a pocket stops sending), a **Leave** button appears.
- Either player can ask for a rematch; the other accepts or declines. The host's settings rule and the host deals it.
- **Honor system.** Every device holds the whole game: hidden hex values,
  every relic and neutral, true stack sizes and the seed the dice come
  from. Anyone who opens the browser's developer tools can see through
  the fog, or find which jumps will land. Fine among friends; the fix is
  in [multiplayer/README.md](../multiplayer/README.md) under "Problems
  specific to turn-based games".

## How the rules got here

### From the draft to the first version

What the first playable version did differently from the draft rules,
and why. These still hold.

- **Whole turns, one civ after the other**, instead of both civs
  jumping in one shared phase and then building together. Against a CPU
  that's simpler to follow and needs one button, not two. The **reserve
  jump** (marked open in the draft) is gone: with whole turns there's no
  phase for it to react in.
- **Stances and tech sharing aren't in yet.** With two civs and no
  diplomacy, it plays as Neutral/Neutral: either side can attack. See
  Later.
- **Relics must be held through the rival's turn.** In CPU tests,
  instant pickup let whoever got to the relics first carry them all off
  while the other side watched. Holding the hex gives the rival one turn
  to strike. Relic carriers also can't chain: otherwise one stack
  delivered and dashed back out every turn.
- **Combat is fought to the finish**, rather than one exchange a turn.
  With whole turns, a fight left half done would leave both stacks
  sharing a hex until someone's next turn.
- **Lost in space needs a sight range.** The draft's line-of-sight-only
  rule meant almost nothing was out of sight. "Strays too far from home"
  now means more than 5 hexes (+ Reach) from your nearest settlement.
- **Upkeep starts after the third fleet in a hex**, not the first. As
  drafted, the 3 starting fleets cost 2 of the home's 3 resources, and nothing
  grew.
- **New settlements have value 1, and you start with 4 fleets.** A
  value-0 settlement needed another fleet and another turn before it did
  anything.
- **Splitting doesn't freeze the fleets left behind.** Each fleet jumps
  once (or chains), so sending two to settle and three to scout is
  allowed.
- **The research offer persists**, and the cost discount applies per
  tech, so you see both costs before choosing and can't re-roll the
  offer by backing out.
- **Taking a settlement** happens on arrival and then each turn you stay,
  rather than in a separate phase.
- **Turn limit** of 60 rounds, so a stalemate ends.

After the first playtests:

- **The core is dangerous to stay in.** The CPU won early by sitting in
  the core, and the player won by doing the same. Fleets that end a turn
  there now risk the glare, moved or not (a rule only for stacks that
  stayed put could be dodged by hopping one hex, which never scatters).
- **One relic per stack.** The player won by carrying two out at once.
- **Settle on arrival.** Waiting a turn to found was tedium with little
  point. To keep a new settlement from becoming an instant road or
  delivery point, it doesn't work until your next turn.
- **Voids can't be settled.**
- **Names.** Nucleus is now the core, arm core is the arm, arm edge is
  the periphery.
- **Relics don't give techs.** A delivered relic used to count as +1 to
  all four tech types, so the first relic made the next one easier: in
  CPU games whoever delivered first won 91–96% of the time.

### From the race to the hunt

The first version was a race: three relics at the center of the galaxy,
respawning when picked up, three delivered to win, and a delivered relic
could never be lost. It played, but the shortest path to winning was a
straight line down your own arm to the core and back. Most of the map
was never visited, the two civs met only in the core, and whoever
delivered first won about three games in four.

The hunt replaced it outright:

- Seven relics hidden anywhere, balanced between the homes as a set but
  not one by one, and found by searching.
- Relics stay where they're delivered and can be captured, so four has
  to be held, not just reached.
- Neutral systems (first tried as an optional setting) are always on,
  and found separately by each civ.

Between two Hard CPUs over 6,000 games, about half the games now have a
fight away from the center, about one relic a game changes hands, the
first deliverer wins 52–54%, and games run 23–26 rounds. The numbers and
what's left to try are in [DESIGN.md](DESIGN.md).

### Guarded relics

The CPU almost never took a neutral (0.08 a game), and neutrals were
mostly obstacles. A free neutral is worth a lot early and little by the
time a civ could gather the fleets to take one, so going round them was
right (#195). Now one mirrored pair guards a relic each, found with the
neutral, and garrisons start empty and build only to value + 1. Between
two Hard CPUs over 1,000 games, neutrals are taken about once a game,
the winner holds a guarded relic in 70% of games, and games run about
34 rounds instead of 21, 7% of them to the turn limit. Measurements in
`DESIGN.md`, Guarded relics.

## Later

Ideas that came up and were set aside, including stances, tech sharing
and more civs, are in [IDEAS.md](IDEAS.md).

## Notes

- **Deterministic core.** As in Dot Swarm, the game logic uses integer
  state and a seeded random generator, and nothing else. The spiral is
  drawn by an integer turtle walk, not trigonometry, so every device
  builds the same galaxy and hides the same relics from the same seed.
  That gives replays and headless tuning, and lockstep network play.
- The CPU sees what a player sees: potentials only where it has been,
  relics and neutrals only once it has found them, your stacks only as
  bands. It acts only through the same actions you do.
- **What changed from the 1976 game that inspired this:**
  - Tech comes from choices, not a random roll every turn.
  - Each tech does one small thing, instead of one "level" feeding every
    system.
  - Relics are the only big prize.
  - There are no random disasters. The core's glare is the one random
    loss, and you choose to risk it.
  - Scatter odds are always shown before you commit.
