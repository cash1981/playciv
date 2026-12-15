# Loot: the winner takes it

- **Slug:** `loot-claims` · **Branch:** `feat/loot-claims` · **Owner:** orchestrator (Claude) · **Status:** in progress

## Goal

Loot follows the printed rules and the winner chooses it. Issues #420 (scouts) and #368 (Mongol loot) belong to it.
The human's words: "den som vinner kampen som velger hva de ønsker i loot. Idag er det omvendt, at man sender loot".

## Rules (Fame and Fortune p. 7, Wisdom and Warfare p. 6, FAQ 2.0, human rulings 2026-12-15)

- **Amount.** The loser had one or more figures in the square: **1 loot**. The loser defended a non-capital city: **2 loot**
  and the city is destroyed. The loser defended the capital and the attacker won: **military victory, no loot**. A
  defender who wins at the capital gets 1 loot (human). Nothing to loot, nothing gained: no claim is made (human).
- **Received at once, then taken.** The winner gets the loot at once and takes it as 1-loot effects (one each) or 2-loot
  effects. With 2 loot: two 1-loot effects (the same twice is allowed) or one 2-loot effect (human).
  - 1 loot: up to 3 trade from the loser's dial; up to 3 culture tokens; one resource token (a facedown hut or village
    may be chosen unseen); force the loser to discard one coin token of the winner's choice (never an investment).
  - 2 loot: learn a tech the loser knows and the winner does not, free, at a legal pyramid spot; steal a culture event
    card (the winner sees only the backs); steal one coin token onto the winner's sheet.
- **Scouts alone** on the square an army enters: the army's move ends there, the scouts are killed at once (no battle) and
  the attacker gets loot as if a battle was won (1 loot). A square with an army, or army and scouts, keeps the battle; the
  loser's scouts die with the armies.
- **Mongols** (#368): +1 loot when they attack and gain loot.
- **Loser's figures** in the square are killed when the battle ends, and the loser's non-capital city is razed: marker back
  to its owner's sheet, its buildings to the market, its wonders and Great Persons out of the game (human: automate).

## Scope

**In:** `LootClaim` state, creation at the end of a battle and at a scout kill, winner's taking actions with undo, the Mongol
bonus, removal of the loser's figures and razing, the military-victory line, the winner's Loot panel, removal of the old
loser-side Loot button and route, decisions, tests.

**Out:** the winner's own figure losses (one army per two units killed): still by hand. Ending the game on a military victory:
only a public line and a banner, like the Culture and Tech victory (decisions.md, human 2026-11-15).

## Reference

`engine/src/actions/draw.ts` `loot` (to be replaced), `actions/arena.ts` `endBattleAction`/`undoEndBattle`,
`actions/token-collection.ts` `contactBattleOpponent`, `movement.ts` `occupancyOf`, `conquest.ts` (the pattern: a list in state,
a view for the owner, an undo that refuses while answered), `city-defence.ts`, `culture-sabotage.ts` (buildings to the market).

## Approach

1. `engine/src/loot.ts`: `LootClaim` (id, winnerId, loserId, total, remaining, source `battle|scouts`, square, taken[] with
   what is needed to undo), `lootOfBattle`, `lootOfScouts`, availability per effect from the loser's hand, and the Mongol bonus.
2. `takeLoot` (winner only, claim open, effect fits `remaining`) and `undoLootTaking`, `dismissLoot`. Reuse `loot()`'s seeded
   shuffle for hidden items, `techGrants` (phase `ANY`, so a defender who wins on another player's turn can use it) for the tech, the culture hand-size check of `tradeToPlayer`.
3. `endBattleAction`: claim, loser's figures removal, razing, victory line; `undoEndBattle` restores all of it.
4. `travelFigureCollecting`: scouts-only contact kills the scouts as grouped board entries, then makes the claim.
5. Projection: the winner sees the open claim with the effects open to them, the loser a read-only line; tests for leaks.
6. Web: Loot panel replaces `LootControls`; new route replaces `/loot/:category/:targetPlayerId`; the "settle any loot by hand"
   texts change.

## Claimed paths

- `packages/engine/src/loot.ts`, `loot-board.ts`, `sot.ts`, `build-options.ts`, `actions/player.ts`, `actions/board.ts`, `actions/draw.ts`, `actions/arena.ts`, `actions/token-collection.ts`, `actions/travel-group.ts`,
  `movement.ts`, `state.ts`, `index.ts`, `errors.ts`, `migrate.ts`, `packages/engine/test/`
- `packages/server/src/routes/play.ts`, `routes/games.ts`, `errors.ts`, `packages/server/test/api.test.ts`
- `packages/web/src/views/GameView.tsx`, `BoardView.tsx`, `AssistedActions.tsx`, `FaqView.tsx`, `lib/api.ts`
- `docs/agents/decisions.md`, `limitations.md`, `state.md`

## Acceptance criteria

- [ ] Scouts alone: move ends, scouts gone, one public line, 1 loot (2 for Mongols); Undo takes it all back, refused while a taking stands
- [ ] A won battle gives 1 or 2 loot only when the loser has something to take; capital: attacker wins = victory line, no loot
- [ ] Every effect of the table works, the 2-loot split works, over-taking is refused, the loser cannot take
- [ ] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass
- [ ] Hidden information: the loser's hand, culture card identities and hut/village faces never reach the winner's projection or the public log before they are lawfully revealed
- [ ] Browser check: the Loot panel for the winner and the read-only line for the loser

## Open questions

None blocking. Assumptions to confirm in the PR: which coin sources count as lootable tokens; a battle with no known square gives 1 loot.
