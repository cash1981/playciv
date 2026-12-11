# Culture cards, the rest of #352

- **Slug:** `culture-cards-352b` · **Branch:** `feat/culture-cards-352b` · **Owner:** claude (Sonnet 5.5) for the human · **Status:** in progress

## Goal

Automate the culture cards of issue #352 that are still only logged (human, 2026-12-11). Supply Drop's Start of Turn half
(7 trade) is already done (`assisted-cards.ts`, `culture-hammers-trade.test.ts`) and stays as it is.

1. **Barbarian Encampment** (Start of Turn): "Choose an empty square not in the outskirts of a city. Place a village token on that
   square." Human: mountains are allowed (card text and ruling 245, no water, are the only limits).
2. **Migrants, Colonists, Immigrants, City Management half**: switch up to 1/2/3 own social policies. Human: Play opens a dialog;
   tick up to N held policies and choose the replacement of each (the reverse side, or a card not in use). The system does the
   switch at once, the new policy needs no reveal (it is public: everything is logged). Ruling 290: the new policies count only
   once the card has resolved, so the whole switch is one atomic action.
3. **Roaming Horde** (Movement): "Choose an army figure or city token within four squares (no diagonals) of a village token or
   revealed village icon. That figure or city is immediately attacked by rank II barbarians." Human: playable only when the rules
   allow it, judged as Defection does (the map highlights the legal targets); only in the player's own Movement phase and turn.
   The card gives the player 3 rank II barbarian units in the hand, which they place out (level 2 strength, rotated by hand if that
   is hard). The opponent places their units first (the reverse of an ordinary barbarian fight). Code of Laws counts only for the
   opponent: if the target wins they gain the coin. Killed units are discarded as in an ordinary battle. The rest is as usual.
4. **A Gift from Afar**: the coin token for the chosen player. Human: when the card is used as a resource the payer must choose
   another player; the engine puts a coin in that player's area and raises their Coins panel by 1. Ruling 249 concerns Bread and
   Circuses only: it cannot cancel a Gift, A Generous Gift or A Princely Gift used as a resource (the card is not played against
   anyone), except A Gift from Afar for the player who gets its coin. Jousting Tourney (and the other cancellers of a culture
   event) can cancel any culture card. Cancelling an action paid with a Gift rewinds the action, the card stays discarded and
   the coin is returned.

## Scope

**In:** engine reducers, server args/routes where a choice is sent, web pickers, undo/cancel, tests, one decisions.md note per card.

**Out:** killing the target of Roaming Horde or razing its city by the engine (battle results stay by hand), loot.

## Reference

- decisions.md: "Culture events that are applied" (Disasters, Defection, Coin discards), "Playing a card is a log line", Figure movement.
- Source patterns: `culture-disasters.ts` (map square + token), `culture-defection.ts` (map targets, reach), `culture-coins.ts`,
  `culture-unit-cards.ts`, `assisted-resources.ts`, `coin-marker.ts`.
- Rulebooks (`Civilization/`, untracked): W&W p. 10 (switching policies), rulings 245, 249, 290-298, W&W "New Culture Event Cards".

## Claimed paths

- `packages/engine/src/` (card-timing, assisted-cards, assisted-resources, state, new culture-*.ts files), `packages/engine/test/`
- `packages/server/src/routes/` (args for the new choices)
- `packages/web/src/views/` (pickers)
- `docs/agents/decisions.md`

## Acceptance criteria

- [ ] Each card works, is refused when the rules forbid it, and undo vote / cancel take the effect back
- [ ] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass
- [ ] Hidden information: policy switch, Gift and Horde reveal nothing a player holds hidden (tests)
- [ ] Browser check of each picker where one is added

## Open questions

- None open.
