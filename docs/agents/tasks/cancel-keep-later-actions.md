# A cancellation keeps what was played after the action

- **Slug:** `cancel-keep-later-actions` · **Branch:** `feat/cancel-keep-later-actions` · **Owner:** Claude (Sonnet 5.5) for the human · **Status:** in progress

## Goal

When a cancellation hits an action and play went on after it, only that action is taken back and its owner is asked whether to undo
everything played after it too. Human: the later moves and hut draws were undone with the card, and the log and history
were lost; the owner should choose, with playing on counting as "keep", and nothing should be deleted. A countered cancellation
must not bring back an old undo request as a question.

## Scope

**In:** the keep path and the question (`cancellation.ts`, route `POST /cancellations/answer`, `LaterUndoPrompt`, the warning in
`GameView`'s `run`); board history kept by a rewind (`undoOf`); withdrawing the undo vote on a countered action.

**Out:** a per-effect reversal of actions the undo vote cannot reverse (those fall back to the full rewind, see limitations.md).

## Reference

`decisions.md` "Cancellation" (Play after the cancelled action, History is kept, Open undo votes); `limitations.md` "Cancellation".

## Approach

Engine: `cancelAlone` (reverse the action, keep its cost spent), `PendingLaterUndo` in `CancellationHistory`, `answerLaterUndo`,
`cancellationView().laterUndo`, `keepBoardHistory` with the `undoOf` board change. Server: the answer route. Web: `LaterUndoPrompt`
in Your actions and `RunOptions.playsOn`.

## Claimed paths

- `packages/engine/src/cancellation.ts`, `board.ts`, `index.ts`, `migrate.ts`
- `packages/server/src/routes/cancellation.ts`
- `packages/web/src/views/GameView.tsx`, `LaterUndoPrompt.tsx`, `LogPanel.tsx`, `PhaseTabs.tsx`, `TradeOffers.tsx`, `AssistedActions.tsx`; `packages/web/src/lib/api.ts`

## Acceptance criteria

- [x] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass
- [x] Hidden information: the question reaches the owner only (`cancellationView` tests); its text is public log text
- [ ] Independent review (`/review-gate`) not run yet
- [ ] Browser check not done

## Open questions

None.
