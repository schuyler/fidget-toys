# Coreward Bound — Ideas not in the game yet

Rules and features that came up in playtesting and were set aside, so they
don't get lost or re-argued from scratch. None of this is in the game.
Each entry says what it would fix and what we know about it, which is
often not much: most of these are untested. The rules that are in the game
are in [RULES.md](RULES.md).

The playtest that started this list: the CPU raced for the core, the
player raced back, and nobody fought. In 40 headless CPU games before
these changes, 100% ended by relics in about 10 rounds, the civ that
delivered the first relic won 95% of them, and only 7% of arm and
periphery hexes were ever visited.

## Economy

- **Supply upkeep.** Fleets standing in your own settlements are free
  (up to the usual 3 per hex); every fleet anywhere else costs 1 RP a
  turn. If you can't pay, fleets out of supply are lost first. Makes core
  runs and long expeditions cost money while garrisons and a network that
  creeps coreward don't. This is the upkeep rule the owner had in mind;
  postponed to measure the core hazard on its own first.
- **Flat upkeep, 1 RP per fleet.** Rejected for now. With a value-3 home
  and 4 starting fleets you'd be short from the first turn (the draft had
  nearly this rule and nothing grew). It also taxes big stacks, which are
  what fighting needs, more than it taxes a race, which needs few fleets.
- **An economic win.** The first civ to reach some total settlement value
  wins. Tested; see "A value win" under Relics.

## Relics

- **Homeward carrier chain.** Relics can only be delivered at your home,
  but a carrier may chain-jump through your settlements. A connected
  network from the core to your home delivers in one turn; without one
  you walk. Taking a settlement in the middle of a rival's chain cuts
  their road. Rewards exactly the expansion the race skips, and gives
  fights a point. Pairs well with supply upkeep.
  Tested in a throwaway experiment (100 CPU games per galaxy size): it
  changed almost nothing. The CPU's dash to the core already builds a
  connected two- or three-link road home, so carriers chained home in the
  same turn and almost never walked. Even forbidding carriers long jumps
  (the carrier limit) changed nothing measurable. It would only bite if
  roads had to be longer or more fragile.
- **Delivery only at your home, with no chaining.** Considered and
  rejected: carriers can't chain, so the trip from the core to the end
  of an arm is 4–6 risky single jumps.
- **Relics give everything except Focus.** A middle ground, if relics
  that give nothing (now the rule) feel too flat: the leader gets
  stronger but the core stays dangerous for it.
- **A value win.** Whoever's settlements first total some value wins,
  alongside the relic win. Tested at 12 / 12 / 15 (small / medium /
  large): games got shorter and peaceful, going first became a 62–74%
  edge, and the CPU reached the threshold just by growing normally. At
  16 / 16 / 20 wins split evenly between relics and value, still with no
  fights in the arms.
- **Why the arms stay quiet.** None of the victory experiments put the
  two civs in contact away from the core. Each civ starts at the end of
  its own arm and the relics are at the centre, so nothing on the
  rival's arm is worth the trip. Fights in the arms probably need
  something worth contesting between the civs (relics that sometimes
  appear in the arms, neutrals both can reach, arms that come close),
  not a different win condition. Untested.
- **One relic on the board at a time.** Should slow the race a lot
  (untested). The game keeps three at once for now.
- **Are games long enough?** About 14–15 rounds in CPU games since
  relics stopped giving techs, almost all ended by relics. Headless runs
  needing 4 or 5 relics ran longer (medium: about 16 and 18 rounds) and
  the first relic decided less; not tried in play.
- **Floor relics at your own settlement deliver themselves.** A relic
  lying in one of your working settlements (dropped by a carrier killed
  attacking it, or by the core hazard during a siege) is delivered at
  the start of your turn. Today a stack has to arrive and hold the hex.
- **Respawn timing.** A relic picked up by the second player comes back
  after about 2.5 rounds, by the first player after 3, because the timer
  ticks at the start of each round. Old quirk; harmless so far.
- **A cap on relic supply.** A relic that comes back to the board when
  no respawn is pending can make four in play. A cap would need its own
  bookkeeping.
- **The respawn pause.** A relic's countdown pauses while a stack sits
  on its hex. Superseded by "never appears on an occupied hex", which
  does the same job without a timer that stops.
- **More starting layouts.** Relics start on the centre and an opposite
  pair of its neighbours, to keep the galaxy fair; that's only three
  layouts.

## The core

- **Hazard: a third of the stack on a 1–2.** The first version proposed.
  Averages a ninth of a stack a turn, but swings harder than the per-fleet
  roll the game uses.
- **Hazard only for stacks that didn't move.** Rejected: a camper hops one
  hex to the next core hex each turn, which can't scatter, and never pays.

## Settlements

- **Taken settlements work at once.** Only newly founded settlements
  would wait a turn. Today a settlement taken this turn waits too: no
  building, chaining or delivery until its new owner's next turn.
- **No research at a new settlement.** Research is still allowed with
  fleets that began the turn there.
- **CPU research pace.** The CPU researches on a schedule: one more tech
  every 4 rounds on Hard, every 7 on Easy. Easy can look like it isn't
  researching at all.

## Neutrals

- **Neutral systems.** Settlements nobody owns, sitting in the arms with
  a garrison. Meant to put risk and reward in the arms, which today are
  empty, and to give fights a reason to happen away from the core. The
  design so far, all numbers untested:
  - **Placement.** Two mirrored pairs per galaxy, fixed when the map is
    made, so both civs face the same neutrals. Hidden until one of your
    stacks lands on the hex, like potential values. In arm hexes, none
    within about 3 hexes of a home (so no home starts inside one's
    territory). Value equal to the hex's potential; garrison about
    value + 1 fleets.
  - **Attitude.** Each neutral holds one toward each civ, on a ladder:
    Hostile ← Indifferent → Friendly → annexed. All start Indifferent.
    Nothing is rolled; attitudes change only through what players do.
  - **Territory.** Every hex within 2 of the neutral (19 hexes). Nobody
    can found a settlement on the neutral's own hex, since it already
    is one.
  - **Infringement.** Attacking a neutral, or founding a settlement in
    its territory, makes it Hostile toward that civ. Jumping through or
    standing in its territory doesn't count, and neither does growing a
    settlement that was there before.
  - **Indifferent:** does nothing, but blocks its hex.
  - **Hostile:** at the start of each round, gains a fleet if below a
    cap (value + 3?). With 3 or more fleets, sends all but one at the
    weakest settlement or stack of the offending civ inside its
    territory, using the ordinary jump, scatter and combat rules. A
    small routine in `sim.js` on the seeded RNG, so it stays
    deterministic.
  - **Friendly:** works like your own settlement for jumping (chaining,
    +1 to aim at it, sight), but pays no RP, builds nothing and takes no
    relic deliveries. You may found settlements in its territory without
    offence, and if your rival founds one there, it turns Hostile toward
    them: a Friendly neutral guards your frontier.
  - **Courting.** Indifferent → Friendly: spend fleets equal to its
    value, from fleets that began the turn in or next to it. Friendly →
    annexed: pay RP equal to its value with one of your fleets present.
    Fixed prices, no roll, like research.
  - **Attacking.** Beat the garrison (it gets +1 defending, as at any
    settlement), then the usual take roll. You get it at value − 1, not
    working until your next turn, as with any taken settlement.

  Courting should pay at least as well as attacking, because attacking
  destroys what courting buys:

  | | Attack and take | Court and annex |
  |---|---|---|
  | Cost | Fleets lost fighting the garrison, then the take roll | Fleets equal to its value, then RP equal to its value |
  | Speed | A turn or two | At least two turns, in the open |
  | Settlement | Value − 1, waits a turn | Full value, working at once |
  | Garrison | Destroyed | Joins you |
  | Its tech (if neutrals hold one) | Only on the conquest roll (5–6) | Yours for certain |
  | Its territory | Nothing | Yours to settle |

  For a value-4 neutral, courting costs about 5 fleets' worth (4 fleets
  plus 4 RP) and returns a 5-fleet garrison, a value-4 settlement and its
  territory. That may be too generous; what balances it is that courting
  is slow and exposed. Attacking stays right for speed, for denial (your
  rival is courting it, or it guards their border or carries their chain
  coreward), and for a Hostile neutral you'd rather not pay off. So
  courting is the way to grow and attacking is the way to interfere,
  which makes neutrals something to fight over.

  Open questions:
  - **Winning back a Hostile neutral.** Perhaps hostility from founding
    can be bought off (Hostile → Indifferent for twice its value in
    fleets) while hostility from an attack is permanent. Otherwise one
    careless settlement locks a neutral out for the game.
  - **Your rival attacks a neutral that's Friendly to you.** Simplest:
    an ordinary fight, it turns Hostile toward them, and if they take it
    your courting is lost. Courting is a stake your rival can burn.
  - **Friendly neutrals as a road to the core.** A Friendly link midway
    up an arm is a free chain toward the core, which could feed the race.
    Fixes: keep neutrals out of the inner third of the arms, or don't let
    a relic carrier chain through one.
  - **Reputation.** Attacking one neutral could make the others less
    friendly toward you (Outreach's "domino effect", loosely). Probably
    unnecessary with annexation already this much better; leave it out
    at first.
  - **The CPU** has to understand territory (don't found inside an
    unfriendly one), court neutrals near its path, and attack the
    rival's Friendly ones. Without that, headless runs measure nothing.
    This is the biggest piece of work.
  - **Interface:** each neutral needs a marker for its attitude toward
    you. Its attitude toward your rival should probably stay hidden, as
    stack sizes are.

- **Dissolution, as one settlement breaking away.** Each turn, one of
  your settlements may break away and become an Indifferent neutral (as
  above), keeping its value, with the chance rising with distance from
  your home. Anyone can win it back by courting. An anti-snowball tax
  that bites hardest on long reaches, including the road to the core,
  and turns where to settle into a risk you can see on the map. Problems:
  a single roll that costs you a settlement you could do nothing about is
  the luck complaint again, so show each settlement's chance on the map
  and let a fleet stationed there, or RP, lower it. "Distance" needs
  defining: hexes from home is simplest; jumps through your network would
  reward the connected chain from the homeward-carrier entry. Too strong
  and nobody expands.

- **What Outreach does.** Both entries above come from Outreach, as did
  the stance table under "More players". Sources: a reproduction of rules
  1.0–19.0 on [RulesPal](https://rulespal.com/outreach/rulebook), and
  fan-made revised rules, rules summary and Fate Table, freely
  downloadable from the game's files on BoardGameGeek. The fan table may
  differ from SPI's original chart.
  - **The Fate Table.** Every turn each player rolls a d6 against their
    total SP (the summed value of their star gates, which is also their
    income). Low rolls are bad. +1 per X result on that turn's
    exploration rolls (capped at 6), +1 per 50 RP spent (capped at 8),
    and 5 RP shifts one column left. Results A–F are Dissolution (10%,
    30%, 50%, 70%, 80%, 90% of your SP; E and F also cost a
    Civilization Level), G–J create an autonomous force, K and L raise
    your Civilization Level if you've spent Wisdom Chits. Below 20 SP
    nothing happens; at 60–69 SP, five unmodified rolls in six are
    Dissolution; at 70+, all six.
  - **Dissolution** neutralizes your star gates worth that share of your
    SP; you choose which. Each result can hit you only once a game, and
    B (30%) makes you immune to the rest. Neutralized gates stay on the
    board, and any player can win one back by paying RP equal to its
    value plus fleets equal to its value minus their Civilization Level.
  - **Autonomous forces** (2–5 star gates, 5–12 fleets) are placed
    around a hex the rolling player explored that turn; no exploration,
    no force. At most four on the board. They never move, attack or
    build until contacted. The first player to contact one runs it, as
    "caretaker". Their stance toward each player is rolled on the
    Random Interaction Option Table at first contact and may be
    re-rolled later; attacking one makes it hostile toward you. A
    hostile force keeps one fleet per star gate at home and sends the
    rest at the nearest of your star gates in sight.

- **A neutral guards a relic.** In the relic hunt (`DESIGN.md`), put a
  relic inside a neutral's territory, or on its hex, so taking the
  neutral is the way to it. Set aside because the CPU almost never takes
  a neutral: guarded relics were picked up 1–2% of the time in the relic
  experiments (`RELIC-FINDINGS.md`), and with no respawns a relic nobody
  takes can stall a game. Revisit once the CPU can gather a force. A
  mirrored pair of neutrals on hexes equally far from both homes would
  stay fair under the hunt's balance rule.

## Turns

- **Plotted turns, like StarSoldier.** Both civs plot their jumps in
  secret, then the plots resolve together, the way Star Troopers runs its
  stages (`star-troopers/RULES.md`, Orders; `src/plot.js` drafts orders
  and `resolveTurn` plays them). The game now takes whole turns, one civ
  after the other, with every action resolving the moment it's taken
  (RULES.md, A turn). Outreach did neither: players shifted one after
  another in an order redrawn each turn, then everyone's fights and
  building happened together in later phases (`OUTREACH-RULES.md`, 4.2).
  What plotting would change:
  - Going first stops mattering: nobody sees the other's moves before
    committing their own, so the second player's extra resource goes.
  - "Hold through your rival's turn" (picking up a relic, winning with
    four held) needs a new meaning, such as holding through one
    resolution.
  - Resolution needs an order for what happens when both civs land in
    the same hex, chain through settlements that change hands, or scatter
    into each other, and the dice have to be drawn in a fixed order so
    both devices agree.
  - The CPU plots without seeing your moves, and online play exchanges
    plots (as Star Troopers' `net.js` does) instead of single actions.
  - The interface needs a plotting mode and a playback, which Star
    Troopers has (`plot.js`, `playback.js`).

  Nothing is measured. It's the biggest change on this list: the sim's
  turn, the CPU, the online code and most of the interface.

## More players

- **Three or six civs.** A hex grid only maps onto itself under
  rotations by 60°, so a spiral with three arms (120°) or six (60°) gives
  every civ the same arm. Four can't be exactly fair. More civs would put
  rivals on neighbouring arms and make the core a crowd.
- **Network play without the honour system.** Two-player network play is
  in (see "Playing online" in RULES.md), but on trust: with a shared
  seed, the scatter odds a jump shows are a known outcome to anyone who
  looks, and every device holds the hidden potentials and true stack
  sizes. Jumps could use the networked dice in `multiplayer/dice.js`;
  the fog leak needs a server that runs the game. See "Problems specific
  to turn-based games" in [multiplayer/README.md](../multiplayer/README.md).
- **A CPU for more than one rival.** `src/ai.js` assumes exactly one
  (`1 - civ` throughout).
- **Stances.** Each civ holds a stance toward each other civ:
  **Cooperate**, **Neutral** or **Hostile**. Everyone starts Neutral. You
  can change your stance only while in contact (stacks or settlements in
  the same or neighbouring hexes). Changes are chosen secretly and
  revealed together.

  | You | Them | Effect |
  |---|---|---|
  | Cooperate | Cooperate | **Allied.** Each can chain-jump through the other's settlements and gets the settlement bonus when aiming at them. Neither can attack the other. Tech sharing is open. |
  | Cooperate | Neutral | They can use your settlements as if allied; you can't use theirs. Neither can attack. |
  | Neutral | Neutral | Either side may attack the other. |
  | Hostile | Neutral | You may attack at +1 to your combat rolls. |
  | Hostile | Cooperate | You may attack at +2, and they can't hit back. Betrayal pays. |
  | Hostile | Hostile | Fighting is mandatory wherever you meet. |

- **Tech sharing.** Allied civs in contact can share techs. Sharing
  copies the tech, so both sides keep it. Trades can be uneven: a tech
  for a tech, or a tech for RP.

## The map

- **Map size, number of beacons, and how much dust.** Still guesses,
  carried over from RULES.md's open questions. Worth revisiting once
  games stop being a straight race, since then the middle of the arms
  matters.
- **Precursor anomalies.** Hexes left by whoever left the relics:
  a jump aimed at one always scatters. Once found, an anomaly is marked
  on your map for the rest of the game, and nobody can settle it. Meant
  to put terrain in the arms, which today are empty, and to make
  scouting worth something. The design so far, all numbers untested:
  - **Placement.** Mirrored pairs (2 pairs to start, a `DEFAULTS` knob),
    fixed when the map is made. Arm and periphery hexes only, so each one
    costs a good settlement site; in the void, "can't be settled" would
    change nothing. Never in the core, on a beacon, or within a couple of
    hexes of a home.
  - **Effect.** A jump aimed at an anomaly scatters `max(1, need − roll)`
    hexes, one-hex hops included (otherwise you'd just hop in). That's
    the normal scatter rule with the hit taken away, so losses and lost
    in space work as they do today. A lucky roll still scatters 1 hex,
    which costs nothing. "Can't be settled" comes free: nobody ever
    lands on target.
  - **Scattering onto one** from a jump aimed elsewhere just lands
    there, and the stack can stand in it. Only aiming at an anomaly
    triggers it, so there are no chains of scatter the preview can't
    show.
  - **Discovery, per civ.** Like potential values: you find an
    anomaly by aiming a jump at it, or by landing one of your stacks next
    to it. Your rival has to find it themselves. Once found, the preview
    shows 0% on target there.
  - **It breaks a stated rule.** RULES.md says scatter is "a risk you
    choose, never a surprise", and an anomaly you haven't found makes
    the preview wrong, and can lose a stack in space without warning.
    Accepted as the one documented exception; discovery by landing next
    door is the softening.
  - **The CPU must not cheat.** `ai.js` plans with `preview`, so the
    preview has to use what the jumping civ knows, and only the real
    jump uses the truth. Needs a test that the CPU doesn't avoid
    anomalies it hasn't found.
  - **Seeds.** Place anomalies last in `makeGalaxy`, after every other
    RNG draw, so existing seeds keep their galaxies.
  - **Work:** `sim.js` (generation, a per-civ known-anomaly map, preview
    vs. jump, `stateHash`), tests, RULES.md, the How to play card, a
    marker in `render.js`, and `ai.js` so it stops picking found
    anomalies as settle targets. Then headless runs for game length.

## Interface

- **Next counts only what's easy to forget** (jumping, settling, building
  with banked RP), ignoring growing and research. Simpler than "visited
  counts as handled", but a fleet you meant to grow with can slip past.
- **Techs spelled out in the status bar** ("Focus 1"). Fits now; won't
  fit at phone width once each side has a few tech types.
- **Income and settlement count in the status bar.** Left out: both can
  be read off the map. Banked RP can't, so that's what the bar shows.
- **"Lost!" where the stack was lost.** The label appears over the hex
  you aimed at, not where the stack went.

## The setting: the Precursor artifact

A story for the relic hunt, and a rule change that would come with it.
The Precursors built one artifact of godlike power over matter, energy,
time and space, then vanished from the galaxy long before any of
today's factions existed. The seven relics are its fragments, dormant
until one faction brings enough of them together to remake it. Today's
copy calls them "seven powerful artifacts", seven separate things; the
idea is one thing in pieces, and winning is reassembling it. Nothing
here is decided; the pieces are written down to be put together later.

### Why it fits the hunt

- **Hidden and dormant.** Relics are hidden until a stack comes near,
  and settlements don't find them. Dormant fragments that are hard to
  sense explain both.
- **Four of seven.** "Enough of the pieces to remake it" is the win
  condition.
- **The hold.** Holding four through your rival's turn becomes the
  artifact waking up, and that turn is the rival's last chance to stop
  it. Today the rule has no reason in the fiction.
- **Jump scatter.** The losing text below has the artifact blank the
  pilots' "telesthetic foresight", so jumps rely on pilots seeing
  ahead, and inaccurate jumps are that foresight failing. Could seed a
  line on the How to play card's Jumping page.
- **Precursor anomalies** (under The map) become the Precursors' other
  leftovers.
- **Keep it flavor.** Relics granting powers or techs fed the snowball
  before (see Relics), so "godlike powers" stays in the text.

### Reassembly: four relics in one place

The owner's version: all four relics must be brought to one system to
reunite them. That puts the civ about to win in a vulnerable spot, where
today four relics spread across any settlements win. Three ways it
could work:

- **A. One settlement, relics still fixed once delivered.** The
  smallest change, but a relic delivered anywhere else is wasted, so
  everyone carries every relic to one place from the start, almost
  always home. DESIGN.md rejected movable relics for exactly that
  ("pile every relic into its home… pulls the fight back to the
  homeworlds").
- **B. Delivered relics can be picked up again.** Collect where it's
  convenient, then consolidate. Carriers don't chain, so the last haul
  is a slow convoy anyone can intercept, which is the vulnerability.
  But the gathering point is still usually home.
- **C. Reassembly at the core.** The favorite, untested. The winning
  text already has the core flare. The game gets two phases: hunt at
  the edges, then a run coreward to the one place nobody can settle and
  whose glare kills fleets. Neutral, symmetric ground, so the finale
  isn't at anyone's home, and it makes the name *Coreward Bound* true
  again (DESIGN.md's open question). What it needs:
  - Relics set down in the core, lying loose while your fleets hold the
    hex: today a stack carries one relic and a jump can't put two of
    your relics in one hex outside a working settlement.
  - Choosing where: the center hex, or anywhere in the core's 19.
  - Garrisoning four relics' worth of fleets in one hex runs past three
    fleets, so supply strains. Probably fine: it's part of the price.
  - A CPU endgame in `ai.js`.
  - Headless runs to check the civs still fight at the edges first.
    DESIGN.md set out to stop them meeting only in the core; here the
    core would be the finale, not the whole game.

**A swing in A and B:** taking the assembly settlement takes all four
relics at once, which puts the captor at match point. Retake it within
a turn or lose. Either the drama we want, or one lucky capture decides
too many games; headless runs would say which.

Any of these is a full rule change: `sim.js`, tests, `RULES.md`, the How
to play card, `ai.js`, then headless runs.

### Where the story shows

- **Match point** is where the fiction and the rules meet: the relics
  waking. Today's toasts are "Four relics! Hold them one more turn." and
  "{Rival} hold four relics. Take one back, or lose." The renderer already
  marks the settlements holding them (`render.js`, after a civ reaches
  four); a visual that builds over the rival's turn would say it better
  than text. Presentation only.
- **Start screen.** Today the title, the tagline ("Settle the galaxy in
  the wake of the Precursors.") and buttons. Room for a line of story.
- **End screens.** The owner's drafts are below. Elimination keeps
  "Your faction has fallen." A timeout could borrow the losing text's
  last line ("…fragments of an ancient artifact lie dormant, awaiting
  discovery").
- **How to play, page 1.** One sentence changes, from "Seven powerful
  artifacts" to one artifact in seven pieces.
- **Nouns.** Keep "relics" for the pieces and add "the artifact" for the
  whole. "Fragment" is more literal but longer in the floating text, and
  "relic" is already in about fifteen strings, the compare panel,
  `RULES.md` and the README. The losing text's closing "fragments" may
  be a deliberate exception.
- **Set aside:** matching the four powers to the four tech tracks (Reach,
  Focus, Industry, Force). Nothing stands for time and Focus has no
  match. An artifact silhouette filling in on the top bar instead of
  `◆ 2/4`: appealing, but real design work, and ◆ is used in a dozen
  places.

### The owner's end-screen drafts

Not yet proposed as final copy. Both need rendering in the real page
at phone width: they're much longer than today's one line, and share
the dialog with the round count and two buttons.

**Winning:**

> Your faction has assembled and activated the Precursor artifact. The
> very core of the galaxy flares with intense light, and a massive burst
> of psionic energy pours forth.
>
> Understanding is yours, beyond imagining, and without limit. Your
> people ascend to the godlike pinnacle of your true sentient nature,
> free to roam the Universe and to bend time and space to your will.

("your wills" in the first draft; "will" suggested.)

**Losing:**

> Late one night, the very core of the galaxy pours forth an awful
> light. The {rival} have activated the Precursor artifact. Soon a wave
> of terrible psionic energy roils your worlds, blanking your spacecraft
> pilots and rendering them incapable of telesthetic foresight.
> Interstellar travel becomes impossible. Civilization collapses into
> darkness. Somewhere, among the stars, fragments of an ancient artifact
> lie dormant, awaiting discovery.

("Civilization collapses" is the owner's choice over "Your faction":
more dramatic. `{rival}` is the faction's name: "The Orrin have…")
