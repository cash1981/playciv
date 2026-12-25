# The first victory wins and ends the game

- **Slug:** `economic-victory` · **Branch:** `feat/economic-victory` · **Owner:** Claude (Opus 5.6) · **Status:** in progress

## Goal

"Add economic victory", then: "we will also use the rule that the first victory condition wins and ends the game" (human,
2026-12-25). The later message replaces the first request's "does not end the game".

## Scope

**In:** detecting 15 coins; ending the game and naming the winner at the first Economic, Tech, Culture or Military victory; the
"Game ended" mail; the banner wording; decisions and limitations.

**Out:** the FAQ's Advanced Tiebreaker variant; reopening an ended game; ending games already past a victory when this ships.

## Reference

Base rules p. 22-23 and 26; Fame and Fortune p. 6 and 12; FAQ 2.0 p. 2, 4 and 6 (all in `packages/web/public/help/`).

## Approach

`settleVictory(before, after)` in a new `packages/engine/src/victory.ts`, run last in the server's `applyToGame`. `turnOrderOf` is
taken out of `turnHolderStage` for the tie rule. Reducers are unchanged.

## Acceptance criteria

- [ ] Each of the four victories sets `winner`, ends the game and writes a public line; 14 coins do not
- [ ] A coin freed on the board counts; an invested one does not
- [ ] Two winners in one action: the first in the turn order of that turn
- [ ] A face-down Space Flight ends nothing and tells nobody
- [ ] An already-won saved game is not ended by an unrelated action
- [ ] One "Game ended" mail per player and no "your turn" mail; other actions are refused afterwards
- [ ] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass
