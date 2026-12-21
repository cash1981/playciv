# Live games: clocks, kick and leaving (#473, parts 3 and 4)

## Scope

- A time control chosen when a live game is created: a starting bank plus an increment per newly completed phase.
- One clock runs: that of the player the game waits for (turn holder, the side to act in a battle, or the player asked
  about a cancelled action). The engine stays pure; the server passes the time in.
- Nothing happens at 0:00. Any other player may then start a 30-second kick, called off when the late player ends their
  phase or battle turn.
- A completed kick, or leaving a started live game, ends it: that player loses, all the others win.
- Several winners in title, lists, log, highscore and rating.

## Out

Pause, reputation, sounds and notifications, continuing after a kick, clocks for turn-based games, WebSockets.

## Choice that differs from the issue

The clock lives in `GameState`, not in its own table: it is then saved with the action under the same `rev` guard, and a
cancellation rewind keeps the current one (tested).

## Done when

Turn-based games behave as before; undo and rewind never give time back; a kick ends the game even if the late player
closes the browser; no hidden information leaks; typecheck, tests, build and review pass.

## Claimed paths

`packages/engine/src/{clock,state,create-game,cancellation,errors,highscore,index}.ts`, `engine/src/actions/{live,game}.ts`,
`packages/server/src/{context,errors}.ts`, `server/src/routes/{live,games}.ts`, `server/src/store/{rating,d1,json-file}.ts`,
`packages/web/src/lib/api.ts`, `web/src/views/{LivePanel,GameView,LandingView,HomeView,GameList,Navigation}.*`, their tests.
