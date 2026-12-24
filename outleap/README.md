# Outleap

Two civilizations jump fleets across a spiral galaxy, hunting for seven hidden relics. Hold four through your rival's turn to win.

Jumps are instant but inaccurate. Tap your fleets, tap a hex, and before you commit the game shows the odds of landing on target and every hex you might scatter to, with a red ✕ on the ones where you'd be lost. The longer the jump, the worse the miss. Settle hexes to make resources, build fleets, and research techs that stretch your range or steady your aim. A chain of settlements lets fleets cross half the galaxy in one turn.

The relics are scattered anywhere, balanced between the two homes as a set, and fleets find one only by landing near it. What you find, your rival doesn't see. Pick one up by holding its hex through your rival's turn, then deliver it to one of your settlements, where it stays. Relics can be captured: destroy a carrier and you take its relic, take a settlement and you take every relic in it. So four held at the end of your turn gives your rival one last turn to take one back. Four neutral systems sit in the arms, raiding fleets that come close. The core's glare can destroy fleets that end a turn there, and sometimes a relic is hidden in it anyway. Taking every one of your rival's settlements also wins. Each side is a named faction, and the board and the hex panel show only what your faction has found.

You play the CPU (Easy or Hard), or another person online, on a small, medium or large galaxy. Online games have a turn clock the host picks. The [full rules](RULES.md) cover the numbers, and [DESIGN.md](DESIGN.md) explains why the game works this way.

## Running it

No build step, but browsers won't load ES modules from `file://`, so serve the repo:

```
python3 -m http.server 8000
```

Then open <http://localhost:8000/outleap/>.

## Tests

```
npm test                                      # rules, the CPU's mirror check, what each player sees (node:test)
npm run typecheck                             # the // @ts-check files
node outleap/tools/headless.js 40      # CPU-vs-CPU games, for tuning
node outleap/tools/hunt-sim.js 300     # relic placement alone, no games
node outleap/tools/e2e.cjs             # turns and a whole CPU game in a browser; needs the repo served on port 8765
node outleap/tools/e2e-two-tab.cjs     # an online game between two tabs (RELAY=ws://... for a relay)
node outleap/tools/e2e-replay.cjs      # the end screen's replay, offline and online between two tabs
node outleap/tools/e2e-desync.cjs      # a forced desync between two tabs: both devices end on Out of step
```

`headless.js` takes any sim parameter as `key=value`, and a comma list sweeps it: `galaxy=small,medium,large`, `level0=hard level1=easy`.

## Rough edges

Things I know about:

- The hunt is tuned against CPU-vs-CPU games, not people. Between two Hard CPUs about half the games have a fight away from the center, the first civ to deliver a relic wins only a little over half, and games run 23–26 rounds. Whether that holds up against a person is the open question.
- The CPU almost never takes a neutral system (about one game in ten), so neutrals mostly work as obstacles. Its fleets sometimes go back and forth between neighboring hexes when two goals pull about evenly, and a few small-galaxy games stall at three relics each with the last one unfound behind the rival's lines.
- Hard beats Easy 65–85% of the time.
- Online play is tested between two browser tabs, over BroadcastChannel and through the Node relay, but not yet between two devices since the hunt went in.
- A greyed-out button says why only in its tooltip, which phones don't show.
- Stances (cooperate, neutral, hostile) and tech trading aren't in the game. See [IDEAS.md](IDEAS.md).
- Online play runs on the honor system: every device holds the hidden map, every relic and the dice seed, so a player with devtools open can cheat. It doesn't reconnect after a reload or a dropped connection either.
- No sound.
