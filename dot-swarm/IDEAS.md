# Dot Swarm — Ideas not in the game yet

Rules and features that came up and were set aside, so they don't get lost
or re-argued from scratch. None of this is in the game. Each entry says
what it would fix and what we know about it, which is often not much:
nothing here is measured. The rules that are in the game are in
[RULES.md](RULES.md).

## Power-ups

Small items that appear on the board for a span of time and give a timed
boost to the player whose dots collect them. Tracked in
#180. A power-up is larger than a dot and smaller than a spawn: a few cells.

- **The four effects.** Each lasts a set number of ticks:
  - **Faster dot spawn.** The production pool (RULES.md, Spawning) fills
    faster. That rate already falls as the swarm grows, so the effect
    fades as the swarm gets big.
  - **Hardier spawn defense.** Dots attacking your spawns drop its control
    meter more slowly: only every other attacker counts, or the meter
    regenerates faster (`meterRegen` lower).
  - **Tougher spawn offense.** Each of your dots that attacks an enemy or
    neutral spawn drops its meter by 2 instead of 1.
  - **A burst of new dots, once.** A whole number of dots added at once, a
    percentage of the dots on screen. See the questions below for which
    dots, and where they appear.

  Combat between dots is decided by which way each faces and has no
  strength to boost, so the two spawn effects only touch spawn attacks
  (RULES.md, Spawn attacks).
- **Color-specific, and more often for whoever is behind.** A blue
  power-up can only be collected by blue dots, red by red. It appears more
  often for the player who is losing, as a catch-up mechanic. Owner-only
  collection removes several problems of a contested version: nobody races
  for it, so where it lands relative to the two homes doesn't need to be
  fair, two sides touching it in the same tick needs no rule, and winning
  the middle of the board doesn't win the prize.
- **How the drop rate could work.** A per-player power-up pool, in the
  idiom of the production pool: it fills every tick, and each time it holds
  a whole unit, one power-up appears for that player.

  ```
  fill per tick = base + k × (how far behind you are)
  ```

  Everything is integer. The seeded RNG picks only the type and the
  position, and both devices work out the same deficit from the same
  state, so lockstep play online holds.
- **A bet, not a race.** A power-up only counts if one of your dots walks
  into it, and dots go to targets. With the default of one target,
  collecting one means pulling your whole swarm off its attack, the same
  trade as extra targets (RULES.md, Targets). How far from your spawns it
  appears is the dial: close is nearly free, far is a real risk.
- **Why.** The production pool was given diminishing returns to stop
  snowballing (RULES.md, Notes). This is a second, more direct brake. It
  should also raise lead changes, which earlier tuning counted as good
  (2.1 to 3.3 a game).
- **A contested version, set aside.** Either player may take any
  power-up, and the first to touch it gets it. It makes a race, but it
  needs a fair placement rule (equal path distance from both homes, or
  mirrored pairs, so it isn't a race for one prize), a rule for a
  simultaneous touch (the neutral spawn rule would do: whoever used up
  more dots takes it, a tie leaves it for the next tick), and it rewards
  whoever already holds the middle, which is the snowball it was meant to
  prevent.

Open questions, all untested:

- **What counts as losing.** The difference in spawns owned is the
  cleanest measure, since the win condition is spawns and dots. Dot counts
  are noisy: a bigger swarm produces more slowly, so it isn't clearly
  winning. Total meter is an alternative. A deficit threshold (say two
  spawns) stops anyone staying behind on purpose to farm power-ups, which
  is already costly since falling behind means losing real spawns.
- **Floors and caps for the burst.** A player with no spawns and a
  handful of dots is losing hardest, but a percentage of a handful is
  nothing. Basing it on both players' dots combined makes it larger just
  when the loser needs it. Either way, add a minimum burst size.
- **Where the burst appears.** New dots come out at the free exit nearest
  the owner's target, round robin (RULES.md, Spawning). A burst of 20 may
  find the exits full, and it interacts with `maxDotsPerPlayer`.
- **Placement and the field's rules.** Every cell holds one thing and
  every spawn must stay reachable (RULES.md, The field). A power-up that
  appears and disappears mid-game must not wall off a corridor or a
  spawn's exits, so each placement needs a reachability check.
- **Stacking.** Whether you can hold two effects at once, or two of one
  type. Simplest to start: one per type, and a second pickup of that type
  refreshes the timer.
- **Duration.** In ticks, scaled by the Speed setting (5, 8 or 12 ticks a
  second), so Slow and Fast feel the same in real seconds.
- **Over-correcting.** The leader's lead gets taxed, so games that stay
  close run longer. Check every headless game still finishes. The numbers
  to watch are the ones production was tuned against (game length, lead
  changes, peak swarm) plus wins split by power-ups collected.
- **The CPU.** It acts only through its own targets, so it needs a rule
  for sending a target at a power-up when that's worth it, at both levels,
  and the headless runs need counters to show whether it gets exploited.
- **Interface.** Four types readable at a glance, with a visible effect
  while one is active, using icons and no sentences. Any text goes to the
  owner word for word first.
- **A setting.** A preset in `CHOICES`, off by default, so the balance
  work on production and spawns isn't disturbed. Online, the host's
  setting applies to both devices.
- **Determinism.** Timing, type and position come from the seeded RNG and
  the tick count only (`CLAUDE.md`, Rules for dot-swarm code), and the
  power-up state goes into `stateHash`.
