# Leaderboards — design

Shared high score boards for the toys, with arcade initials. A board is
one game at one combination of settings, against the CPU. Scores show up on the board as soon as they're sent, and
a checker on the owner's machine replays every game afterward and takes
off any score that doesn't reproduce.

> Status: design only, nothing built. The shared parts below are agreed in
> outline; each game's score is being settled one game at a time (see
> Games). Questions still open are marked **(open)**.

## What counts

- Only games against the CPU. Online games against a person never go on a board:
  either side could lie about the result, and a win depends on who you
  played.
- The score is worked out by the game's own pure code from the final
  state (a `scoreOf(game)` beside `sim.js`), never by the
  interface. The browser and the checker call the same function.
- No accounts. A score is three letters, A to Z, plus the number and the
  date.

## How a score gets on the board

1. **Ticket.** When a scored game starts, the browser asks the Worker for
   a ticket: `{ game, version, settings, seed, id, sig }`. The seed comes
   from the Worker, and `sig` is an HMAC over the rest with a secret only
   the Worker knows. Without a ticket (offline, Worker down, `?seed=`, a
   debug parameter) the game plays as now and simply isn't scored. The
   ticket is what stops a player picking a favorable seed, or replaying a
   seed they've learned until it goes their way.
2. **Play.** Unchanged, except that the human's inputs are recorded: for
   each tick (real-time games) or action/turn (turn-based games), the
   inputs that took effect there, as changes only. This is the same data
   the online code already sends (`lockstep.js` `{ t, i }`, `turns.js`
   actions and orders), so most of the format exists.
3. **Submit.** At the end, the browser shows initials entry if the score
   would make the board, then sends `{ ticket, initials, score, log }`.
   The Worker checks the signature, checks the ticket is unused and not
   expired, caps the size, and stores the entry as *pending*. It's on the
   board at once.
4. **Check.** `node multiplayer/tools/verify.js`, run from cron on the
   owner's machine, fetches pending entries, replays each with the game's
   own `sim.js` and `ai.js` (as the headless tools do), and posts a
   verdict: *verified*, or *rejected* with a reason. Rejected entries come
   off the board; their logs are kept for a look.

The machine running the checker only makes outgoing requests, so nothing
at home is exposed. If it's down, entries stay pending longer and nothing
else changes.

### Why the replay isn't in the Worker

Measured with the headless tools (1 game against 21, the difference per
game, two CPUs playing): Dot Army ~60 ms, Coreward Bound ~60 ms, Star
Troopers ~63 ms, Prompt Critical ~50 ms, Wooden Ships ~175 ms. The Workers
free plan allows 10 ms of CPU per request, and the same for a Cron Trigger.
Durable Objects' docs say 30 s by default but also "the same per
invocation CPU limits as any Workers do", so that's unclear without a
test. Workers Paid ($5/month) would do it outright. Replaying at home
costs nothing and has no limit, so the Worker only stores and serves.

## The Worker

The leaderboard routes go in the existing relay Worker
(`multiplayer/worker.js`, `fidget-rooms`), which today answers only
WebSocket upgrades. Plain HTTP requests under `/scores/` get routed to the
board code; everything else is unchanged. The same origin allowlist
applies (`ALLOWED_ORIGINS`).

| Route | Who | Does |
|---|---|---|
| `POST /scores/ticket` | browser | issues a ticket for `{ game, version, settings }` |
| `POST /scores/submit` | browser | stores a pending entry |
| `GET /scores/board?game&version&key` | browser | top 20 of one board |
| `GET /scores/boards?game` | browser | boards that have entries, for the boards list |
| `GET /scores/pending` | checker | pending entries with their logs |
| `POST /scores/verdict` | checker | verified or rejected, per entry |

The checker's routes take a bearer token kept as a Worker secret
(`wrangler secret put SCORES_TOKEN`); the ticket key is another secret.

Storage is D1 (SQLite), free plan:

```sql
CREATE TABLE tickets (
  id TEXT PRIMARY KEY, game TEXT, version INTEGER, board TEXT,
  seed INTEGER, issued INTEGER, used INTEGER DEFAULT 0
);
CREATE TABLE entries (
  id INTEGER PRIMARY KEY, ticket TEXT UNIQUE REFERENCES tickets(id),
  game TEXT, version INTEGER, board TEXT,   -- board: canonical settings key
  initials TEXT, score REAL, tiebreak REAL, submitted INTEGER,
  status TEXT,          -- pending | verified | rejected
  reason TEXT, log BLOB
);
CREATE INDEX entries_board ON entries (game, version, board, status, score);
```

Tickets expire unused after a day, and are deleted then. Logs of entries
that fall below the top 20 of their board can be deleted; a board keeps
its top 20 replays for auditing.

## Rules versions

A replay only reproduces under the exact rules it was played on, and this
repo changes its sims often. Each game gets a `RULES_VERSION` integer in
its `sim.js`, sent with every ticket.

- A board is `(game, version, settings)`, so bumping the version starts
  fresh boards. Old ones stay readable as an archive **(open: shown
  anywhere, or just kept?)**.
- Any change that alters what a recorded game replays to bumps it. That
  joins the rule-change checklist in CLAUDE.md, and a test can catch
  forgetting: a stored replay with an expected score, per game, fails
  when the sim changes under the same version.
- Pages deploys each merge, browsers cache for ~10 minutes, and the
  checker's checkout can lag, so the checker doesn't assume its checkout
  matches. It finds the commit where each version was set (`git log -S`)
  and replays in a worktree of that commit.

## Boards and settings

Every combination of the player's settings is its own board, with the
settings that don't change the game against the CPU left out (turn
clocks are online only). The board key is the settings in a fixed order,
e.g. `size=medium,speed=fast,...`.

That makes a lot of boards: Dot Army 486, Star Troopers 216, Wooden Ships
108, Coreward Bound 6. They're stored as they come.
The end screen and the board button show the board for the settings just
played; a boards list shows only boards that have entries. A small
audience will see "#1 of 1" often, which is fine.

## Initials and the board screen

- After a game whose score would make the top 20 of its board: three
  letters, each changed by tapping above or below it (or arrow keys,
  type-ahead), starting from the last initials used on this device
  (`localStorage`). Then the board, with the new entry highlighted.
- A board button on the start screen opens the board for the current
  settings, with a way to the boards list.
- A short blocklist of three-letter words, checked in the browser and in
  the Worker.
- Pending entries look the same as verified ones **(open)**. Rejections
  should be rare, and a mark would make every new honest score look
  doubtful.
- All wording on these screens comes to the owner word for word before
  it's committed.

## What this stops, and what it doesn't

- **Stops:** made-up scores (they don't replay), chosen or reused seeds
  (tickets), replays from old rules (versions), oversized or malformed
  logs (size caps, and the checker applies inputs through the same
  validation as online play; any exception is a rejection, and replays
  have a tick or turn cap).
- **Doesn't stop:** a script playing the human side, or tool-assisted
  play. That would take accounts and much more, and isn't worth it here.
- **A fake score is up until the next check.** Cron every 5 to 15
  minutes keeps that short.

## Games

Settled one at a time, in this order. Each section says what the score
is, what breaks ties, which settings split boards, what the log holds,
and what has to change in the game.

### Prompt Critical

Left out, for now. It has a score already (the night: the rating at
handover; open-ended: hours on shift), but with a fresh seed per game
both boards would mostly rank the seed:

- The night's rating is capped at 100, and headless nights (200 seeds)
  score 62 / 94 / 100 at p10 / p50 / p90 for the cautious bot, 40 / 91 /
  100 for the human bot. The top of a board would be a pile of 100s.
- The same bot scores anywhere from 62 to 100 on the night, and lasts
  8.9 / 53.8 / 96 h at p10 / p50 / p90 on the open-ended shift: the
  same player, ten times apart, from the seed alone.

The orders and upsets come from the seed, so what would fix both is
everyone playing the same seed (a daily seed). Not now.

### Dot Army

To discuss. Starting suggestion: fastest win, in sim ticks, shown as
seconds.

### Star Troopers

To discuss. Starting suggestion: fewest troopers lost in a win, ties
broken by fewer turns.

### Wooden Ships

To discuss. Starting suggestion: a gauntlet of CPU matches on the same
sea (the online rule: the winner keeps her damaged ship), scored by
matches won before you strike. A new mode for CPU play.

### Coreward Bound

To discuss after the relic hunt (`coreward-bound/DESIGN.md`) lands, so
its boards don't start on rules about to be replaced.

## Build order

1. Shared parts: Worker routes and D1, tickets, `verify.js`, initials
   entry and the board screen, in `multiplayer/`.
2. The first game whose score is agreed, then the others in the order
   above.

## Open questions

- Daily seed: one seed per board per day, the same for everyone, so
  scores compare directly. It's what Prompt Critical would need. Not
  now.
- Archived boards: shown, or just kept?
- Pending entries: marked or not?
