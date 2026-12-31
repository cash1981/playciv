# A stronger computer opponent (issue #195)

The human asked for this list on 2026-12-26, to be done in order, on PR 507's branch; it is not deployed until the whole
list is ready and they are happy with how the computer plays. Some of it may already exist: check
before building. Rules come from the cards, rulebooks and recorded rulings; ask for missing ones.

1. **Audit social policies.** Does the computer use their effects? Gaps named: Bureaucracy switching, Urban Development
   production.
2. **Civilization-specific strategy.** Sparse per-civilization weight adjustments, trained per civilization.
3. **Wins and threats.** Take immediate wins; find legal ways to stop an opponent about to win.
4. **Plan several moves ahead.** Bounded search over actions and phases; then hidden cards and likely replies.
5. **Difficulty levels.** Calibrate against the baseline and other play styles, measure CPU cost, playtest.

Out of scope: browser-local play (#506).

## Audit, 2026-12-26

Eight games per policy, with the computer made to take it first:

- Expansionism, Pacifism, Patronage, Rationalism and Military Tradition: chosen, revealed and their buttons pressed.
- Natural Religion, Pacifism's huts, Organized Religion (coin and extra Great Person): the shared engine applies them.
- **Fixed:** Urban Development's +3 production was not counted, for anyone.
- **Fixed:** the computer kept a policy over the maximum after losing a city (W&W p. 10: the player returns one).
- **Left for item 2:** switching with Bureaucracy. It would seldom gain while the ranking of policies is nearly the same
  in every position, though it could: after a weak opening, or once a city has Urban Development's two buildings. The
  weight of Urban Development was also trained before its production counted.

## Status, 2026-12-26

Items 1 to 5 are built and recorded in decisions.md ("Computer opponent"). Hard was not measurably stronger than normal,
and the human had it removed: the levels are easy and normal.
The training of `computer-weights.json` and `computer-civilizations.json` is run by the human; commit what it saves.

## Second round, 2026-12-30 (branch `computer-issue-195`)

The human asked for what was partly done, nearly done or not started in issue #195, except browser play (#506): policy
tests and the Expansionism spelling, defence against attacks and victories, training of techs and policies within limits,
planning past the end of a phase, a tree search prototype, and benchmark results per civilization. Recorded in
decisions.md; what is left is in limitations.md.

## Third round, 2026-12-31: cards and Great Persons

The human asked that the computer play every culture card and Great Person, with their advice on targets (recorded in
decisions.md), and that they be asked when a card's use is unclear. Done when the self-play card count shows the cards
played, the computer tests pass and a review finds nothing above a nit.
