# Live games: foundation

- **Slug:** `live-games` · **Branch:** `feat/live-games` · **Owner:** Claude · **Status:** in progress
- **Issue:** [#473](https://github.com/cash1981/playciv/issues/473)

`feat/live-games` is the shared integration branch for all live-game work. Start new live-game branches from it,
open their pull requests against it, and claim paths in the task board as usual.

## Goal

A live game can be created and listed apart from turn-based games, starts only when every player has confirmed they
are ready, and cannot be ended by one player alone. The human's words: the creator must not be able to just end the
game and declare themselves winner; ending needs a vote, as on Board Game Arena.

## Scope

**In:** the live flag, a Live tab in the games list, the 60-second ready check, the vote to end a started live game,
and blocking the ways one player could get out alone (end, delete, withdraw).

**Out (later tasks in #473):** presence and availability, clocks, kick and leaving with several winners, alerts,
reputation, WebSockets.

## Claimed paths

- `packages/engine/src/{state,create-game,migrate,index,cancellation}.ts`, `packages/engine/src/actions/{game,live}.ts`
- `packages/server/src/{context,errors,notifications}.ts`, `packages/server/src/routes/{games,cancellation}.ts`
- `packages/web/src/lib/api.ts`, `packages/web/src/views/{LandingView,GameList,GameView}.tsx` and new `Live*` views
