# Task: play against the computer in the browser, and offline (issue #506)

## Wanted

- "Play on this device": an unrated 1v1 game against the computer, run in a Web Worker with the shared engine, saved in
  IndexedDB after each completed action, resumed after a reload (also during the computer's turn) without repeating moves.
- Storage failures are reported. The computer keeps its hidden-information restrictions and only the human's view is shown.
- A local game is never sent to the server, ranked or highscored. Hosted games behave as before.
- Offline and installable: the site, engine and board pictures are cached; a cold start works without a connection.
- Out of scope: training on the device, native apps, cross-device saves, notifications.

## Done means

`pnpm -r typecheck && pnpm -r test && pnpm -r build` pass; checked in a browser at 375 px.
