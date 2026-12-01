# Outleap — Ideas not in the game yet

Rules and features that came up in playtesting and were set aside, so they
don't get lost or re-argued from scratch. None of this is in the game.
Each entry says what it would fix and what we know about it, which is
often not much: most of these are untested. The rules that are in the game
are in [RULES.md](RULES.md).

The playtest that started this list: the CPU raced for the core, the
player raced back, and nobody fought. In 40 headless CPU games before
these changes, 100% ended by relics in about 10 rounds, the civ that
delivered the first relic won 95% of them, and only 7% of arm and
periphery hexes were ever visited. The relic hunt replaced that race
(RULES.md, How the rules got here); entries tested during the race say
so, since their numbers may not carry over.

## Economy

- **Supply upkeep.** Fleets standing in your own settlements are free
  (up to the usual 3 per hex); every fleet anywhere else costs 1 resource
  a turn. If you can't pay, fleets out of supply are lost first. Makes
  long expeditions cost money while garrisons and a network that creeps
  outward don't. This is the upkeep rule the owner had in mind; during
  the race it was postponed to measure the core hazard on its own. In
  the hunt it would also tax searching, which the game wants more of.
- **Flat upkeep, 1 resource per fleet.** Rejected for now. With a
  value-3 home and 4 starting fleets you'd be short from the first turn
  (the draft had nearly this rule and nothing grew). It also taxes big
  stacks, which are what fighting needs, more than it taxes a few fast
  scouts.
- **An economic win.** The first civ to reach some total settlement value
  wins. Tested during the race; see "A value win" under Relics.

## Relics

- **Homeward carrier chain.** Relics can only be delivered at your home,
  but a carrier may chain-jump through your settlements. A connected
  network from the relic to your home delivers in one turn; without one
  you walk. Taking a settlement in the middle of a rival's chain cuts
  their road. Rewards expansion and gives fights a point. Pairs well
  with supply upkeep. Tested during the race (100 CPU games per galaxy
  size), when relics sat at the center: it changed almost nothing. The
  CPU's dash to the core already built a connected two- or three-link
  road home, so carriers chained home in the same turn and almost never
  walked. Even forbidding carriers long jumps changed nothing
  measurable. With relics spread around the galaxy, roads would be
  longer and more varied, so it might bite now; untested.
- **Delivery only at your home, with no chaining.** Considered and
  rejected during the race: carriers couldn't chain, so the trip from
  the core to the end of an arm was 4–6 risky single jumps. In the hunt
  carriers already never chain, but can deliver at any of your working
  settlements.
- **Relics give everything except Focus.** A middle ground, if relics
  that give nothing (now the rule) feel too flat: the leader gets
  stronger, but scatter stays as risky for it. In the hunt a delivered
  relic stays in its settlement and goes to whoever takes it, so the
  bonus would change hands with it. When relics gave +1 to every type,
  whoever delivered first won 91–96% of race games.
- **A value win.** Whoever's settlements first total some value wins,
  alongside the relic win. Tested during the race at 12 / 12 / 15
  (small / medium / large): games got shorter and peaceful, going first
  became a 62–74% edge, and the CPU reached the threshold just by
  growing normally. At 16 / 16 / 20 wins split evenly between relics and
  value, still with no fights in the arms. The hunt uses value only as
  the tiebreak after 60 rounds.
- **Why the arms stay quiet.** During the race, each civ started at the
  end of its own arm and the relics were at the center, so nothing on
  the rival's arm was worth the trip, and no victory experiment changed
  that. The hunt spreads relics around the galaxy, and its headless runs
  (DESIGN.md, the step 4 measurements) show fights in all three thirds
  of the map, most in the middle, with contact mostly over relics
  between the civs. Play still reaches only about 30% of hexes, and
  pickups from the rival's side are rare (0.2–0.3 a game). The Precursor
  sites under "The map" are aimed at what's left.
- **Floor relics at your own settlement deliver themselves.** A relic
  lying in one of your working settlements (dropped when a carrier and
  its attacker wipe each other out there, or one you founded a
  settlement on top of) would be delivered at the start of your turn.
  Today a stack has to hold the hex through your rival's turn to pick
  it up, like anywhere else.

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

## Neutrals

- **Neutral diplomacy.** Neutral systems are in the game (RULES.md,
  Neutral systems): hidden garrisons in the arms that block founding in
  their territory, raid any stack there, and can be taken by force. This
  is the earlier design's other half, left out: neutrals that hold an
  attitude toward each civ, which players change by courting or
  offending them. It would make a neutral something to win over as well
  as an obstacle, and give the two civs a reason to compete for the same
  one. All numbers untested:
  - **Attitude.** Each neutral holds one toward each civ, on a ladder:
    Hostile ← Indifferent → Friendly → annexed. All start Indifferent.
    Nothing is rolled; attitudes change only through what players do.
  - **Indifferent:** blocks founding in its territory, as today, but
    doesn't raid.
  - **Hostile:** raids as every neutral does today. Attacking a neutral
    makes it Hostile toward that civ.
  - **Friendly:** works like your own settlement for jumping (chaining,
    +1 to aim at it, sight), but pays no resources, builds nothing and
    takes no relic deliveries. You may found settlements in its
    territory, and if your rival founds one there it turns Hostile
    toward them: a Friendly neutral guards your frontier.
  - **Courting.** Indifferent → Friendly: spend fleets equal to its
    value, from fleets that began the turn in or next to it. Friendly →
    annexed: pay resources equal to its value with one of your fleets
    present. Fixed prices, no roll, like research.
  - **Attacking** stays as in the game: beat the garrison, which defends
    at +1, then the take roll. You get it at value − 1, not working
    until your next turn.

  Courting should pay at least as well as attacking, because attacking
  destroys what courting buys:

  | | Attack and take | Court and annex |
  |---|---|---|
  | Cost | Fleets lost fighting the garrison, then the take roll | Fleets equal to its value, then resources equal to its value |
  | Speed | A turn or two | At least two turns, in the open |
  | Settlement | Value − 1, waits a turn | Full value, working at once |
  | Garrison | Destroyed | Joins you |
  | Its territory | Yours | Yours |

  For a value-4 neutral, courting costs about 5 fleets' worth (4 fleets
  plus 4 resources) and returns its garrison (value + 1 to value + 3
  fleets), a value-4 settlement and its territory. That may be too
  generous; what balances it is that courting is slow and exposed.
  Attacking stays right for speed, for denial (your rival is courting
  it, or it guards their border), and for a Hostile neutral you'd rather
  not pay off. So courting is the way to grow and attacking is the way
  to interfere, which makes neutrals something to fight over.

  Open questions:
  - **Winning back a Hostile neutral.** Perhaps hostility can be bought
    off (Hostile → Indifferent for twice its value in fleets). Otherwise
    one attack locks a neutral out for the game.
  - **Your rival attacks a neutral that's Friendly to you.** Simplest:
    an ordinary fight, it turns Hostile toward them, and if they take it
    your courting is lost. Courting is a stake your rival can burn.
  - **Friendly neutrals as roads.** A Friendly link midway up an arm is
    a free chain across the galaxy. Relic carriers already never chain,
    so it can't speed a delivery, but it speeds searching and raids.
  - **Reputation.** Attacking one neutral could make the others less
    friendly toward you (Outreach's "domino effect", loosely). Probably
    unnecessary with annexation already this much better; leave it out
    at first.
  - **The CPU** has to court neutrals near its path and attack the
    rival's Friendly ones. Today it takes 0.06–0.18 neutrals a game
    (DESIGN.md), so this is the biggest piece of work.
  - **Interface:** each neutral needs a marker for its attitude toward
    you. Its attitude toward your rival should probably stay hidden, as
    stack sizes are.

- **Dissolution, as one settlement breaking away.** Each turn, one of
  your settlements may break away and become a neutral system (RULES.md,
  Neutral systems), keeping its value, with the chance rising with
  distance from your home. Its fleets there become its garrison, it gets
  a territory like any neutral (nobody can found inside it; it raids
  stacks there), and it takes one of the unused faction names. Anyone
  can take it back the usual way: beat the garrison, then the take roll.
  An anti-snowball tax that bites hardest on long reaches toward relics
  far from home, and turns where to settle into a risk you can see on
  the map. It would also put fights in your own arm, where today almost
  nothing happens. Problems:
  - **Luck.** A single roll that costs you a settlement you could do
    nothing about is the luck complaint again, so show each settlement's
    chance on the map and let a fleet stationed there, or resources,
    lower it.
  - **Relics.** Neutrals never hold relics, and a roll that takes away a
    held relic would decide games by luck. Simplest: a settlement holding
    relics never breaks away, and neither does your home.
  - **Its territory lands on yours.** A breakaway near your other
    settlements puts them inside a neutral's territory, and its raids
    then hit your stacks there. Maybe that's the price; maybe a
    breakaway raids only after a grace period.
  - **"Distance"** needs defining: hexes from home is simplest; jumps
    through your network would reward a connected chain (see "Homeward
    carrier chain" under Relics).
  - Too strong and nobody expands.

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
  rivals on neighboring arms and make the core a crowd.
- **Network play without the honor system.** Two-player network play is
  in (see "Playing online" in RULES.md), but on trust: with a shared
  seed, the scatter odds a jump shows are a known outcome to anyone who
  looks, and every device holds everything hidden: potentials, true
  stack sizes, and since the hunt, where every relic and neutral is.
  `src/knows.js` only decides what the interface shows. Jumps could use the networked dice in `multiplayer/dice.js`;
  the fog leak needs a server that runs the game. See "Problems specific
  to turn-based games" in [multiplayer/README.md](../multiplayer/README.md).
- **A CPU for more than one rival.** `src/ai.js` assumes exactly one
  (`1 - civ` throughout).
- **Stances.** Each civ holds a stance toward each other civ:
  **Cooperate**, **Neutral** or **Hostile**. Everyone starts Neutral. You
  can change your stance only while in contact (stacks or settlements in
  the same or neighboring hexes). Changes are chosen secretly and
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
  for a tech, or a tech for resources.

## The map

- **Map size, number of beacons, and how much dust.** Still guesses
  from the first version. Now that the hunt spreads play across the
  galaxy, the middle of the arms matters, and these shape how hard
  searching is and how far a scout can see.
- **Why hide more Precursor sites.** In the hunt's headless runs, play
  reaches about 30% of the galaxy's hexes, fights cluster in the middle
  third, and neutrals are mostly obstacles (DESIGN.md, the step 4
  measurements). The entries below give scouting something to find
  besides relics, and give the arms something to contest. They reuse the
  hunt's machinery: things hidden at the start, found per civ (from the
  reveal distance, 1 hex on small galaxies and 2 on medium and large,
  except encounters), and shown to each player through `src/knows.js`. None is measured. If
  all go in, players scout for five kinds of hidden thing (relics,
  neutrals, anomalies, ruins, encounters); ruins and encounters are the
  simplest and could go in first. Rescue encounters aren't Precursor
  sites, but they're placed and hidden the same way.

- **Precursor anomalies.** Hexes the Precursors left behind where a jump
  aimed at one always scatters. Nobody can found a settlement on one.
  Meant to put terrain in the arms and make scouting worth something.
  The design so far, all numbers untested:
  - **Placement.** Mirrored pairs (2 pairs to start, a `DEFAULTS` knob),
    like the neutrals, so both civs face the same ones. Arm and periphery
    hexes only, so each one costs a good settlement site; in the void,
    "can't be settled" would change nothing. Never in the core, on a
    beacon, on a relic's hex, inside a neutral's territory, or within 4
    hexes of a home. Mirroring means finding one tells you where its twin
    is; acceptable for terrain, unlike relics.
  - **Effect.** A jump aimed at an anomaly scatters `max(1, need − roll)`
    hexes, one-hex jumps included (otherwise you'd just hop in). That's
    the normal scatter rule with the hit taken away, so losses and lost
    in space work as they do today. A lucky roll still scatters 1 hex,
    which costs nothing.
  - **Scattering onto one** from a jump aimed elsewhere just lands
    there, and the stack can stand in it, but can't found a settlement
    there. Only aiming at an anomaly triggers it, so there are no chains
    of scatter the preview can't show.
  - **Finding, per civ.** Like a relic: one of your stacks lands within
    the reveal distance. Aiming a jump at one finds it too, since the
    scatter gives it away. Once found, it's marked on your map for the
    rest of the game, and the preview shows 0% on target there. Your
    rival has to find it themselves.
  - **It breaks a stated rule.** RULES.md says scatter is "a risk you
    choose, never a surprise", and an anomaly you haven't found makes
    the preview wrong, and can lose a stack in space without warning.
    Accepted as the one documented exception; finding them from the
    reveal distance is the softening.
  - **Preview and jump part ways.** Today `preview` decides the real
    jump too ("the preview is never wrong"). With anomalies, the preview
    uses what the jumping civ has found and the jump uses the truth. The
    CPU plans with `preview`, so that's also what keeps it from cheating.
    Needs a test that the CPU doesn't avoid anomalies it hasn't found.
  - **Seeds.** Placed after the relics, so existing seeds keep their
    galaxies, neutrals and relics.
  - **Work:** `sim.js` (placement, a `seen` mask per anomaly, preview vs.
    jump, `found`, `stateHash`), `knows.js`, tests, RULES.md, the How to
    play card, a marker in `render.js`, and `ai.js` so it stops picking
    found anomalies as settle targets. Then headless runs for game length.

- **Precursor ruins.** Hidden sites where the first civ to arrive gains
  a free tech. After that the ruin is looted. Nobody can ever found a
  settlement on one, looted or not. Meant to pay off early scouting
  before any relic turns up, and to put something worth racing for
  between the civs. The design so far, all numbers untested:
  - **Placement.** Evenly across the galaxy, by the same balance rule as
    relics: the ruins' total distance to each home is equal, so is their
    median distance, and a tail check stops one civ getting most of them
    deep in its own side. No ruin is put on any particular hex, so they
    can't be predicted. Candidates are arm and periphery hexes outside
    every territory, at least 4 from either home, never in the core
    (unsettleable already, and the glare makes looting a gamble), a few
    hexes from any relic and from each other. Drawn after the relics (and
    after anomalies, if those go in first), so existing seeds keep their
    galaxies.
  - **How many.** 4 to start (a `DEFAULTS` knob). The count should be
    even: with 2, equal mean distance comes close to forcing a mirrored
    pair, which is the predictable layout the relic rule avoids. The
    tail check needs restating for 4 (say, neither civ has 3 or more
    that are each 3 or more hexes nearer); `tools/hunt-sim.js` can
    measure draws needed and how many fall between the civs.
  - **Finding, per civ.** Like a relic: one of your stacks lands within
    the reveal distance. A ruin you've found shows whether it's been
    looted. Your rival's tech count is public, so a tech out of turn
    tells you they've looted one, but not where.
  - **Looting.** The first stack to end a jump on the hex, aimed or
    scattered, and still be standing there once any fight is over, loots
    it at once. Landing nearby only finds it; otherwise the reveal
    distance would loot from 2 hexes away and there'd be nothing to race
    for. A stack lost in space or destroyed on landing loots nothing.
    The tech can't be captured afterwards.
  - **Which tech: open.** Two options:
    - One of your two techs on offer, chosen, at no cost; a new one is
      drawn as after research. Keeps "tech comes from choices"
      (RULES.md, Notes), but needs a choice in the
      middle of a move, and a pick rule for the CPU (it already picks
      research).
    - A random tech you don't know. No interface, but it's a roll, like
      the conquest roll.
  - **Snowball risk.** Techs compound: when delivered relics counted as
    +1 to every type, whoever delivered first won 91–96% of CPU games.
    A ruin's tech is much smaller (one tech, worth `2 + floor(known / 3)`
    fleets at research prices), but it comes early, and early Reach or
    Focus speeds up the rest of the hunt. Balanced placement doesn't
    stop the faster scout taking most of them. Headless runs should
    split wins by ruins looted; if the civ with more ruins wins far more
    than half the time, a fallback is to give the tech's research cost
    in fleets instead of the tech.
  - **Work:** `sim.js` (placement, `seen` and `looted` per ruin, looting
    in `arrive`, `found` refusing ruins, `stateHash`), `knows.js`,
    tests, RULES.md, the How to play card, a marker for found and looted
    ruins in `render.js`, `ai.js` (a search goal for found ruins, no
    settling on them, and a test that it ignores ruins it hasn't found),
    and `headless.js` counters. Then headless runs.

- **Precursor inscriptions.** Hidden sites placed about twice as often
  as ruins (8 to the ruins' 4). Finding one reveals the location of the
  nearest ruin. Unlike a ruin, an inscription world can be settled, which
  removes the inscription. Meant to turn ruins from a lucky find into
  something a scout can follow, and to give the arms worlds worth
  settling. Needs ruins first. Found per civ like a relic, so a civ
  that settles on one has already found it and keeps the pointer; the
  rival loses their route to that ruin. All numbers untested, and open
  questions:
  - **Nearest to what.** The nearest ruin to the inscription is
    deterministic and a fixed fact of the map, with a tie-break. A ruin
    already looted should be skipped for the nearest unlooted one: a
    looted ruin is no use to the finder, and showing it would tell them
    their rival got there.
  - **Uneven coverage.** With 8 inscriptions and 4 ruins, each pointing
    at its nearest ruin, some ruins would have several pointing at them
    and some none. `tools/hunt-sim.js` can measure the spread. The
    placement balance rule (equal total and median distance to each home,
    and a tail check) would need to cover inscriptions, and maybe the
    pairing of each with its ruin.
  - **The snowball risk grows.** The ruins entry's risk is that the
    faster scout takes most of them and an early tech compounds. A
    pointer sharpens it: the scout who finds an inscription first also
    gets a head start in the ruin race. Split headless wins by
    inscriptions found as well as ruins looted.
  - **What settling does.** Founding on an inscription removes it. That
    is a new choice (denying the rival a route), so the CPU needs a rule;
    the simplest is that it settles by its normal evaluation and ignores
    the denial.
  - **Crowding.** Seven relics, four neutrals, four ruins and eight
    inscriptions on a galaxy where play reaches about 30% of the hexes,
    with spacing rules between them. The small galaxy may run out of
    candidate hexes; `hunt-sim.js` measures draws needed.
  - **Seeds.** Draw them after relics, ruins and anomalies, so existing
    seeds keep their galaxies.

- **Rescue encounters.** A stack that lands on the right hex finds
  someone in trouble, and they join your fleet: "You rescue an alien
  trader from a Heissen stasis field. They gratefully join your fleet."
  Or "You save an alien flotilla from marauding corsairs, and they join
  forces with your faction." It fits the setting: every StarForce ship
  is a merchantman, and a Heissen field "puts everybody to sleep"
  (`star-troopers/STARFORCE-SETTING.md`). Corsairs aren't in the
  setting, whose guild crews refuse to kill one another, but nothing
  rules them out. Naming the rescued ship after one of the factions the
  civs aren't using ("a Rigelian trader"), as the neutrals do, would
  lean into it. Meant as a small reward for scouting that feels like
  luck. The design so far, all numbers untested:
  - **Hidden sites, never found from a distance.** Encounters are placed
    at the start by the relic balance rule (equal total and median
    distance to both homes, a tail check), on arm and periphery hexes
    outside every territory, at least 4 from either home. Unlike relics,
    nothing reveals one from the reveal distance: only a stack ending a
    jump on the exact hex, aimed or scattered, and still standing there
    once any fight is over, triggers it. Then it's spent. To a player it
    feels like chance, because nothing on the map hints at it, but over
    a game both civs face the same odds. 6 to start (a `DEFAULTS`
    knob), an even number for the same reason as ruins.
  - **The alternative, a true roll.** Each time a stack lands on a hex
    its civ has never landed on, roll (say 1 in 20) for an encounter.
    `arrive()` already marks first landings (`civs[c].known`), so the
    hook is there. Real chance, and it rewards exploring, but the swing
    between two players is pure luck, which the hunt's balanced
    placement was built to avoid. Hidden sites are preferred.
  - **What you get.** 1 fleet, joining the stack that landed, ready on
    your next turn like a new one. A new fleet costs 3 resources, so
    it's a small boon, and it counts toward upkeep (beyond the third
    fleet in a hex) like any other. Much less snowball risk than a
    ruin's tech. A larger flotilla (2 fleets) is a possible second kind.
  - **What the rival sees.** Nothing directly. Stacks show as size
    bands, so a gained fleet may bump a band.
  - **Stories.** A few rescue texts, picked by the seeded RNG so both
    devices show the same one. They'd be longer than most of the game's
    toasts, though the opening toast already runs to two sentences. Any
    text is in-game copy, proposed word for word.
  - **CPU.** It can't seek encounters it can't see, so there's nothing
    to cheat with; it gains from them as a side effect of scouting.
    Needs a test that its choices don't depend on unfound encounters.
  - **Seeds.** Placed after relics (and anomalies and ruins, if those
    go in first), so existing seeds keep their galaxies.
  - **Work:** `sim.js` (placement, a `spent` flag per site, the rescue in
    `arrive`, an event for the interface, `stateHash`), tests, RULES.md,
    the How to play card, the toast in `main.js`, and `headless.js`
    counters (rescues per civ, and wins split by rescues). Then headless
    runs.

## Interface

- **Next counts only what's easy to forget** (jumping, settling, building
  with banked resources), ignoring growing and research. Simpler than
  "visited counts as handled", which is what Next does today, but a
  fleet you meant to grow with can slip past.
- **Income and settlement count in the status bar.** Left out: both can
  be read off the map. Banked resources, tech count and relics held
  can't, so those are what the bar shows.
- **"Lost!" where the stack was lost.** The label appears over the hex
  you aimed at, not where the stack went.
