# Wooden Ships experiments

Headless scripts behind the Ship types findings in
[IDEAS.md](../../IDEAS.md), with the CPU and sim changes they need kept
as patches. None of this is in the game.

```
./setup.sh                      # builds ./src: the game's src/ with both patches applied
node exp.mjs 200 2 48 look look aware=1     # frigate against a 2-gun, 48-crew variant
node why.mjs 200 0.1 aware=1 keep=1 keepD=6 keepV=100 keepMin=0 keepAng=120
node probe.mjs                  # handling by size and scaling rule, no CPU
node polar.mjs                  # closed-form speeds against the CPU's POLAR table
```

Each script's first lines list its options.

- `sim-sail.patch` adds a `sail` input (0 to 100%, eased at `sailRate`,
  default 50% per real second) that scales drive.
- `ai-experimental.patch` adds CPU options: `fire` (firing rules `abs`,
  `scaled`, `crew`, `look`, `lookcrew`), `aware` (type-aware steering),
  `noChase` (no chase turn) and `keep` (station-keeping with sail).
  With none of them set the CPU behaves as the game's.
- `exp.mjs` plays a frigate against a variant ship, swapping seats each
  seed. `why.mjs` breaks a fight down (time ahead, time in arc, end-on
  hits, rate of fire, first hits).

These are rough research scripts. The patches are against the `src/` of
the commit that added them and may need hand-fixing once the game moves
on. The sail state isn't in `makeShip` or `stateHash`, so the patched sim
isn't fit for online play. `npm test` and `npm run typecheck` don't look
here.
