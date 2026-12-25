# The computer follows a player's strategy advice

- **Slug:** `computer-strategy` · **Branch:** `feat/computer-strategy` (on top of PR 507) · **Owner:** Claude (Sonnet 5.6) · **Status:** in progress

## Goal

The human, 2026-12-26 (translated), "can you implement this somehow?":

1. Get techs as fast as possible. Place the capital where setup gives at least 3 trade, so that with Agriculture and the metropolis
   there is at least 6 trade in turn 2. Otherwise consider Expansionism or Organized Religion as the social policy.
2. Try to have a second city in turn 2 and a third in turn 3. Explore with the army so the scout, at 2 movement, can found them.
3. Metalworking is useful (barracks). Irrigation is nearly always the first level 2 tech. Then Chivalry (Feudalism, incense for
   culture) and Metal Casting (unit upgrade, incense for culture), good when a city has incense.
4. An economic victory is hard because coins can be looted. Military and culture are the easiest, then space, then economic.
5. Culture: tech up to at least one level 3 tech first, since culture levels 2 and 3 cost trade. Then keep enough combat bonus to
   ward off an attack until the culture victory is reached.

## Approach

Each piece of advice is something `evaluate` values, with its own number in `computer-weights.json`, so it can be switched off
(0) to measure it, and training can tune how hard it is pushed. Nothing overrides what the rules allow or what the computer knows.

## Acceptance criteria

- [ ] Each piece of advice has a test showing the computer acts on it
- [ ] Measured against the computer without the advice; the result is reported honestly, also where it does not help
- [ ] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass
