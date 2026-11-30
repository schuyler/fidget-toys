# StarSoldier (1977) charts and tables

A transcription of the charts and tables from Tom Walczyk's *StarSoldier*
(SPI, 1977), for reference while tuning Star Troopers. The source is
photos of the charts sheet and page 20 of the rules folder. Bracketed
numbers are the rulebook's case numbers.

In the tables, `•` means no effect, as printed. A few cells are under an
ink stamp on the photo; the notes say where and how they were read.

Where the game already uses one of these, `src/sim.js` has it: `FIRE_CRT`
(26.1), `LW_CRT` (26.2) and `SCATTER_TABLE` (10.4) match the tables below
cell for cell, and `FACTIONS` uses the Standard Game species numbers
(6.42) and the leader shares from the unit organization chart (25.1).

Name mapping: Humans are our Terrans, the L'Chal Dah our Orrin, the Rame
our Vell, the Xenophobes our (planned) Xenos.

## [6.4] Species Capacity Chart

TPA is the Task Point Allowance (our pool), Eff Rtng the Efficiency
Rating (our Aim), Rcvry Rate the Recovery Rate.

### [6.41] Basic Game

| Species | TPA | Eff Rtng | Rcvry Rate |
|---|---|---|---|
| Human | 5 | 2 | 1 |
| L'Chal Dah | 6 | 2 | 1 |

### [6.42] Standard Game

| Species | TPA | Eff Rtng | Rcvry Rate |
|---|---|---|---|
| Human | 9 | 2 | 3 |
| Human Androids | 9 | 2 | 0 |
| L'Chal Dah | 12 | 2 | 1 |
| L'Chal Dah Androids | 12 | 2 | 0 |
| Rame | 6 | 4 | 2 |
| Rame Androids | 6 | 4 | 0 |
| Xenophobe | 9 | 1 | 1 |
| Ground Base (each hex) | 6 | 2 | 0 |

## [25.1] Unit Organization Chart

(Explanation on page 12 of the rules, case 25.2: the numbers are soldiers
in the unit; Preservation Levels add up when a side has several units.)

FT = Fire Team, SQ = Squad, HW = Heavy Weapons Section, AD = Android
Group, SW = Swarm. SS = StarSoldier.

| Soldier type | Human FT | Human SQ | Human HW | Human AD | L'Chal Dah FT | L'Chal Dah SQ | L'Chal Dah HW | L'Chal Dah AD | Rame SW | Rame SQ | Rame AD |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Regular SS | 3 | 6 | • | 4 | 2 | 2 | • | 3 | 3 | 6 | 4 |
| HW SS | 1 | 2 | 2 | • | • | 2 | 2 | • | • | • | • |
| Team Leader | 1 | 2 | • | • | 1 | 2 | 1 | 1 | • | • | • |
| Squad Leader | • | • | • | • | • | 1 | • | • | • | • | • |
| **Total soldiers** | 5 | 10 | 2 | 4 | 3 | 7 | 3 | 4 | 3 | 6 | 4 |
| Preservation Level | 23 | 54 | 9 | 24 | 18 | 50 | 18 | 32 | 13 | 26 | 17 |

The L'Chal Dah Fire Team's HW and Team Leader cells are under the
stamp on the photo; they're read from the printed sheet. The totals row
is added here, not printed.

With the cost chart below (41.3: every Squad costs 4 Tactical Points),
equal-cost squads are **10 Humans, 7 L'Chal Dah and 6 Rame**. The Basic
Game scenario (13.x) matches: the Humans field five soldiers including
one HW ("the equivalent of one Fireteam"), the L'Chal Dah seven
including two HW ("the equivalent of a Squad").

## [41.3] Unit Organization Cost Chart

| Cost | Unit |
|---|---|
| 5 Tac Pts | Support Platform, Base (per hex) |
| 4 Tac Pts | Squad |
| 2 Tac Pts | Heavy Section, Fireteam, Android team |
| 1 Tac Pt | Five individual Homing Missiles usable as mines |

## [7.1] Task Chart

"Basically, there are four different types of activity which may be
plotted: movement, projectile launching, fire combat, and
counter-measures. A Soldier or unit may undertake any combination of
tasks so long as the total TPA of the Soldier for that Game-Turn is not
exceeded. Each Task listed below has a short-hand code of two or three
letters which may be used in assigning particular Tasks during the Plot
Segment (See 5.0)."

| Code | Task Points | Description |
|---|---|---|
| MV | varies | **Movement**, hex-by-hex, across the map. Task Point expenditures vary with the terrain and movement "Mode." |
| GD | 3TP or 0TP | **Grounding.** The act of converting to Ground Mode (the Star Soldier equivalent of "hitting the dust"). |
| NE | 3TP | **Nap of Earth.** The act of moving to Airborne Mode from Ground Mode, only slightly above the terrain surface. |
| HA | 3TP | **High Altitude.** The act of moving to Airborne Mode from Nap of Earth at a higher altitude (about 5 km). |
| LP | 3+TP | **Launching a Guided Positron Bomb** toward a specific target hex. |
| LM | 3TP | **Launching a Free-Flight Missile Cluster** toward a specific target hex. |
| DF | varies | **Direct Fire** aimed against a specific target hex. |
| RF | varies | **Restricted Fire** aimed at a specific target soldier. |
| OF | varies | **Opportunity Fire** pre-allocated with no specific target, in the anticipation that one will present itself sometime during the Movement Phase. |
| CM | varies | **Counter-Measures.** A variety of techniques carried out to confuse Enemy detection efforts, in order to weaken or prevent attacks. |
| SE | 1TP | **Search** a particular hex; see Case 13.43. |
| TR | 3TP | **Transport** a wounded Soldier or non-combatant; see 13.44. |
| LG | 3+TP | **Launch Opacity Grenade** (Standard Game, see 18.0). |
| LH | 3+TP | **Launch Homing Missile** (Standard Game, see 19.0). |
| LN | 3+TP | **Launch Neutron Bomb** (Standard Game, see 24.0). |

The HA cost is partly under the stamp on the photo; the rulebook's own
summary chart gives 3TP.

## Sequence of play

### Basic Game

1. Plot Phase
2. Execution Phase
   - a. Fire Segment
   - b. Launch Segment
3. Movement Phase
4. Projectile Resolution Phase
   - a. Scatter/Interception Segment
   - b. Detonation Segment
5. Recovery Phase
6. Game-Turn Record Phase

### Standard Game

- A. Initial Stage
  1. Plot Phase
     - a. Command Communication Segment
     - b. Plot Segment
  2. Execution Phase
     - a. Command Fire Segment
     - b. Command Launch Segment
     - c. Independent Fire Segment
     - d. Independent Launch Segment
  3. Movement Phase
  4. Projectile Resolution Phase
  5. Recovery Phase
- B. Second Stage

## Summary of formulas used in combat procedures

- **Fire Combat Attack Strength** (see also Case 9.61) = Firing Soldier's
  Efficiency Rating × Number of Task Points Expended.
- **Defense Strength against Fire Combat Attack** (see also Case 9.62) =
  Range Attenuation + Target Counter-Measure + Movement Effect + Terrain
  Value.
- **Free-Flight Missile Interception Total** (see Table 10.24) = Range (in
  hexes) × Target Counter-Measure.
- **Scatter Differential** (see Case 10.12 and Table 10.4) = (Launcher's
  Efficiency Rating × Task Points Expended) − (Range Effect Rating + Target
  Counter-Measure).

## [9.8] Fire Combat Results Table (Basic Game)

Combat differential = attack strength minus defense strength. Task Points
lost by the attacked soldier.

| Two dice | +1 | +2 | +3 | +4 | +5 | +6 and up |
|---|---|---|---|---|---|---|
| 2 | 4 | 5 | 6 | 6 | 6 | 6 |
| 3 | 3 | 4 | 5 | 6 | 6 | 6 |
| 4 | 2 | 3 | 4 | 5 | 5 | 6 |
| 5 | 1 | 2 | 3 | 3 | 4 | 4 |
| 6 | • | 1 | 2 | 3 | 3 | 4 |
| 7 | • | 1 | 2 | 2 | 3 | 3 |
| 8 | • | • | 1 | 2 | 2 | 3 |
| 9 | • | • | 1 | 1 | 2 | 2 |
| 10 | • | • | • | 1 | 1 | 2 |
| 11 | • | • | • | • | 1 | 1 |
| 12 | • | • | • | • | • | • |

"Roll two dice and cross index with the Combat Differential to determine
the number of Task Points lost by the attacked Soldier (see 9.6, How to
Resolve Fire Combat). • = no effect. Attacks at less than "+1" are not
possible."

## [26.1] Standard Game Combat Results Chart

| Two dice | +1 | +2 | +3 | +4 | +5 | +6 | +7 | +8 | +9 |
|---|---|---|---|---|---|---|---|---|---|
| 2 | 8 | 10 | 12 | 12 | 12 | 12 | 12 | 12 | 12 |
| 3 | 6 | 8 | 10 | 12 | 12 | 12 | 12 | 12 | 12 |
| 4 | 4 | 6 | 8 | 10 | 11 | 12 | 12 | 12 | 12 |
| 5 | 2 | 4 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
| 6 | 1 | 3 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| 7 | • | 2 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| 8 | • | 1 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
| 9 | • | • | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
| 10 | • | • | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| 11 | • | • | • | 1 | 2 | 2 | 3 | 3 | 3 |
| 12 | • | • | • | • | • | • | • | • | • |

"Roll two dice and cross index the total with the Combat Differential
(see 9.6). The number (if any) indicates the number of Task Points that
are lost by the defending Soldier; • = there is no effect. Attacks at
less than "+1" are not possible; attacks at greater than "+9" are
treated as "+9"."

## [10.5] Launched Weapons Combat Results Table (Basic Game)

Columns are strength ratios. S = the attacked soldier is stunned.

| Two dice | 1-1 to 5-1 | 6-1 to 10-1 | 11-1 to 15-1 | 16-1 to 20-1 | 21-1 to 25-1 | 26-1 plus |
|---|---|---|---|---|---|---|
| 2 | 3 | 4 | 5 | 6 | 6 | 6 |
| 3 | 2 | 3 | 4 | 5 | 6 | 6 |
| 4 | 1 | 2 | 3 | 4 | 5 | 6 |
| 5 | S | 2 | 2 | 3 | 4 | 5 |
| 6 | S | 1 | 2 | 3 | 4 | 5 |
| 7 | S | S | 1 | 2 | 3 | 4 |
| 8 | • | S | 1 | 2 | 3 | 4 |
| 9 | • | S | S | 1 | 2 | 3 |
| 10 | • | • | S | 1 | 1 | 1 |
| 11 | • | • | • | S | S | S |
| 12 | • | • | • | • | • | • |

The note beside it is partly hidden on the photo. What shows: roll two
dice and cross index with the combat odds (see 10.3); a number is Task
Points lost by the attacked soldier; S = the attacked soldier may not
"recover" in the immediately subsequent phase (the chart says
"...tenance Phase"; rule 10.37 calls it the Recovery Phase, and says
that's the only effect of a stun); • = no effect.

## [26.2] Launched Weapons Combat Results Table (Standard Game)

| Two dice | 1-1 to 5-1 | 6-1 to 10-1 | 11-1 to 15-1 | 16-1 to 20-1 | 21-1 to 25-1 | 26-1 plus |
|---|---|---|---|---|---|---|
| 2 | 6 | 8 | 10 | 12 | 12 | 12 |
| 3 | 4 | 6 | 8 | 11 | 12 | 12 |
| 4 | 2 | 4 | 6 | 8 | 10 | 12 |
| 5 | 1 | 3 | 5 | 7 | 9 | 11 |
| 6 | S | 2 | 4 | 6 | 8 | 10 |
| 7 | S | 1 | 3 | 5 | 7 | 9 |
| 8 | • | S | 2 | 4 | 6 | 8 |
| 9 | • | S | 1 | 3 | 5 | 7 |
| 10 | • | • | S | 2 | 3 | 3 |
| 11 | • | • | • | S | S | S |
| 12 | • | • | • | • | • | • |

"Roll two dice and cross index the total with the Combat Odds (see
10.3). A number result indicates the number of Task Points lost by the
defending Soldier; S = defending Soldier is stunned (see 10.37); • = no
effect."

## [10.4] Scatter Table

Columns are the scatter differential (see 10.12). H = the Guided
Positron Bomb lands (and detonates) in the hex it was intended for. S =
it scatters; the number is how many hexes.

| Die | −1 | −2 | −3 | −4 | −5 | −6 (or less) |
|---|---|---|---|---|---|---|
| 1 | H | H | H | H | H | S1 |
| 2 | H | H | H | H | S1 | S1 |
| 3 | H | H | S1 | S1 | S1 | S2 |
| 4 | H | S1 | S1 | S1 | S2 | S2 |
| 5 | S1 | S1 | S1 | S2 | S2 | S3 |
| 6 | S1 | S2 | S2 | S2 | S3 | S3 |

"To determine the direction of scatter, refer to the Scatter Diagram
printed on the map. Each of the numbers from one to six corresponds to a
direction away from the intended hex of detonation. Roll one die for
each GPB that scatters to determine the direction of scatter."

## [10.24] Free Flight Missile Interception Table

"Roll one die and cross index the roll with the value obtained from
multiplying the CM total of all targets within the blast radius by the
Range total (see 10.22). The value obtained is the Interception Value."
D = missile destroyed; • = no effect on missile.

| Die | 1–10 | 11–15 | 16–20 | 20+ |
|---|---|---|---|---|
| 1 | D | D | D | D |
| 2 | • | D | D | D |
| 3 | • | • | D | D |
| 4 | • | • | • | D |
| 5 | • | • | • | • |
| 6 | • | • | • | • |

(The last column is printed "20+", overlapping 16–20.)

## [12.6] Terrain Chart

| Terrain type (and color) | Terrain Value | Blocks soldier's LOF when in… |
|---|---|---|
| clear (light beige) | 1 | NA |
| broken (yellow) | 2 | NA |
| organic cover (green) | 3 | Ground Mode |
| mountainous (brown) or urban (buildings) | 6 | Ground Mode and NOE |
| lake (blue) | 2 | Ground Mode (see 12.5) |
| crater (marker) | 2 | (see 12.4) |

NA indicates no effect on LOF.

## [21.5] Support Platform Damage Table

Roll two dice.

| Dice total | Result |
|---|---|
| 2 thru 7 | No Effect |
| 8 | TPA Reduced ½ |
| 9 | TPA Reduced ½ |
| 10 | Laser Cannon Destroyed |
| 11 | Laser Cannon Destroyed |
| 12 | Support Platform Destroyed |

"This table is used only when a result of six or more Task Points lost
is obtained against a Support Platform on either the Fire or Launched
Weapons Combat Results Chart (see 21.33). In lieu of the result listed,
roll two dice and refer to this table. "TPA Reduced ½" = 50% reduction
of Platform's TPA. Round any fractions up. A Platform that has already
been reduced 50% that incurs this result is Destroyed. "Laser Cannon
Destroyed" = Laser Cannon may not be fired for remainder of game. If
destroyed previously, treat this result as "TPA Reduced ½". "Support
Platform Destroyed" = Support Platform Destroyed."

## [41.6] Orbital Ground Support Availability Chart

"The following charts the number of Friendly StarForces orbiting a
planet occupied by at least one Enemy Strike Command against the
Civilian Density of the system, as explained in Case 40.51."

| StarForces | Civilian density 3 (or zero) | 6 | 8 |
|---|---|---|---|
| 1 | Full | Half | Half |
| 2 | Full | Full | Half |
| 3+ | Full | Full | Full |
