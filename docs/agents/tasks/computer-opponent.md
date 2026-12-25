# Play against the computer

- **Slug:** `computer-opponent` · **Branch:** `feat/computer-opponent` · **Owner:** Claude (Opus 5.6) · **Status:** in progress

## Goal

"After you are finished start the real implementation. Do your best to create a good computer" (human, 2026-12-25; issue #195).
One person plays a 1v1 turn-based game against the computer.

## Scope

**In:** a computer player in the engine that makes legal moves in every phase, fights battles and answers what the game waits
for from it; tuning by self-play; creating such a game; the page playing the computer's moves one at a time.

**Out:** more than one opponent, live games, free-text trade offers, reading chat.

## Approach

- **It cannot cheat.** Before each decision `imagine` replaces everything the computer's player cannot see (the opponent's hidden
  cards, techs and policies, the order of every deck, private notes and log lines) with a shuffled guess from the same pool. The
  policy only ever gets that state, so it may use every engine function on it. A test changes the hidden parts and expects the
  same decision.
- **Moves are data.** `ComputerMove` names an existing reducer and its input; `applyComputerMove` runs it on the real state. The
  computer gets no reducer of its own and no rule is relaxed for it.
- **Scoring.** Each candidate is tried on the imagined state and scored by one evaluation with tunable weights.
- **One move per request.** `computerStep` makes one move. The page asks for the next while the game waits for the computer, so no
  background job is needed and each move is saved, logged and visible.

## Reference

`docs/agents/decisions.md` (Victories, battles, setup), rulebooks in `packages/web/public/help/`.

## Acceptance criteria

- [ ] Self-play games reach a victory without a stuck or refused step, over hundreds of seeds and all civilizations
- [ ] It beats the random bot nearly always, and each tuned version beats the one before over hundreds of games, seats swapped
- [ ] Hidden information: the same decision when only hidden parts differ; no private card in a public line
- [ ] A person can create a game against it and play it on a phone
- [ ] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass

## Left to do (2026-12-25, 21:30)

- The findings of the first review round are fixed and committed. Typecheck passes in all packages, and so do the changed tests.
- Not run since those fixes: the full test suites, `pnpm -r build`, and a strength match of the new engine against `eddb70ce`.
- The second review round was started and stopped before it reported. It has to be run again, for the engine and for server and web.
- A second training run writes to a scratch copy, not to the repository. Its first round won 60% of 144 games. Use those weights only
  after they have won a match on the current engine.
- Then: delete this brief and the task-board block, push, and open the pull request on top of `feat/economic-victory` (PR 505).
