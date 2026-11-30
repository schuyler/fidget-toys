# fidget-toys

Experiments in smol browser strategy gaming. JavaScript games, one per directory, no fancy build pipeline.

- [Dot Army](dot-army/) — two swarms of dots fight over spawn points. You vs the CPU, or another person online.
- [Wooden Ships](wooden-ships/) — a two-ship sailing duel. You steer, the wind sets your speed. You vs the CPU, or another person online.
- [Coreward Bound](coreward-bound/) — jump fleets across a spiral galaxy and race to bring three relics home from the core. Turn-based. You vs the CPU, or another person online.
- [Star Troopers](star-troopers/) — turn-based squad tactics, after SPI's *StarSoldier* (1977). Plot every trooper's orders in secret, then watch them play out. You vs the CPU, or another person online. Still being balanced: it's here to be playtested.

Every two-player game is one player per device: there's no pass-and-play. Online games go through a small relay in [multiplayer/](multiplayer/).

To play, serve the repo with `python3 -m http.server 8000` and open <http://localhost:8000/>. Run every toy's tests with `npm test`, after one `npm install` (the network relay's only dependency, `ws`).

It's MIT licensed, yo. See [LICENSE](LICENSE). The SPI game rules transcribed in a few `.md` files are the exception: they belong to their owners and are here as a convenience for players. See [NOTICE.md](NOTICE.md).
