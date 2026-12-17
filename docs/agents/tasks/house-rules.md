# House rules when creating a game (#402)

- **Slug:** `house-rules` · **Branch:** `feat/house-rules` · **Owner:** Claude (Sonnet 5.5) · **Status:** draft

## Goal

A creator can attach house rules to a new game; anyone can read them before
joining. From issue #402: "people wanting to join this game can see the custom
rules", chosen from rules the admin defines plus the creator's own, "nice
looking and easy to use", mobile friendly, "highlight that this game has custom
rules", viewable before and when joining, and stored "for later analysis, so
that we can find the most used house rules".

Human decisions (2026-12-17, grilling):

- Rules are plain text with no engine effect.
- Locked at creation. Joining is implicit acceptance: no checkbox, no stored
  acceptance (the BGA model: a View button beside Join).
- Each rule is a title + description. Sources: the admin-managed catalog (in
  the DB, seeded with a few rules) and the creator's own free-text rules.
- Every rule used is counted, catalog or free text. Later the human will group
  similar free-text rules with a language model, so raw text is kept as typed.
- Remove the Type (WAW) column from the games table; the new Rules column
  replaces it, with an icon and a clickable chip that opens the rules.

## Scope

**In:**

- Engine: `houseRules` on `GameState` (default `[]`, migrated), snapshot copy
  of each rule (`title`, `description`, `catalogId | null`); exposed in the
  public game summary and `PlayerView`.
- Server: `POST /api/games` accepts `houseRules`, validates (count, lengths,
  catalog ids exist and are enabled); D1 tables for the catalog and for
  per-game rule usage with a counter; public list returns rules.
- Admin: the human edits the catalog in the admin panel (`AdminView`): list with use counts, add, edit title and description, enable/disable, reorder; API plus a full panel section, not a stub;
  usage list with counts (read-only, for export to the later LLM grouping).
- Web: House rules dialog in the create form (one dialog, two sections:
  catalog cards, own rules; full-screen sheet on mobile), Rules column + icon
  + chip, View button beside Join, rules in the Join dialog with the "By
  joining you accept these rules" text, and a house-rules panel in the game.
- Remove the Type column and its search/sort.

**Out:** automatic promotion of popular rules to the catalog, clustering
(a later LLM pass by the human), editing rules after creation, enforcing a
rule in the engine, invite-mail summary.

## Reference

Issue #402; private games (#348) in `server/src/routes/games.ts`; Join dialog
in `web/src/views/GameList.tsx`; migrations in `packages/worker/migrations/`.
No FFG rules involved: house rules are player-written text.

## Approach

- `engine/src/state.ts`, `migrate.ts`, `create-game.ts`: new
  `HouseRule { id, title, description, catalogId }` and `houseRules`.
- Migration `0009_house_rules.sql`: `house_rule_catalog` (id, title,
  description, enabled, position, created_at) and `house_rule_use`
  (game_id, position, catalog_id NULL, title, description, normalized_key,
  created_at) with an index on `normalized_key`; the count per rule is
  `COUNT(*) GROUP BY normalized_key` plus a `use_count` on the catalog row
  maintained at game creation. `cluster_id` column left NULL for the later
  LLM grouping.
- `JsonFileRepository` gets the same data for local dev.
- Server routes in `routes/games.ts` and `routes/admin.ts`; web in
  `LandingView.tsx`, `GameList.tsx`, a new `HouseRulesDialog.tsx` and
  `HouseRulesView.tsx`, `lib/api.ts`.

## Claimed paths

- `packages/engine/src/state.ts`, `migrate.ts`, `create-game.ts`, `engine/test/`
- `packages/server/src/routes/games.ts`, `routes/admin.ts`, `src/store/`, `server/test/`
- `packages/worker/migrations/`
- `packages/web/src/views/LandingView.tsx`, `GameList.tsx`, `GameView.tsx`, `AdminView.tsx`, new house-rules views, `lib/api.ts`
- Shared: `packages/engine/src/state.ts`, `packages/web/src/lib/api.ts`

## Acceptance criteria

- [ ] Creating a game with catalog and own rules stores them; games without rules behave as before
- [ ] Validation: max rules, title/description length, unknown or disabled catalog id rejected
- [ ] Table shows icon + chip for games with rules, no Type column; View opens the rules without joining; Join dialog shows them
- [ ] Rules cannot change after creation; catalog edits do not change existing games
- [ ] Usage is counted per rule (catalog and free text), with the raw text kept
- [ ] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass
- [ ] Hidden information: rules are public by design; a test shows private games still hide them from non-invited viewers only if the game is unlisted (it is not: private games are listed, so rules show)
- [ ] Browser check: create dialog, table, View, Join dialog at desktop and mobile width

## Catalog seed

Seeded by migration `0009`, in this order (title: description). The wording is
a cleaned-up version of the human's list; the human edits it in the admin
panel afterwards.

1. **No Tile 13:** Tile 13 is banned and is not used on the map.
2. **No Relics:** Map tiles with relics are not used.
3. **City next to city state:** A city may be built next to a city state. The city state is then disbanded in exchange for 3 culture.
4. **Advanced Variant:** Play with the full advanced variant rules from the Civilization FAQ v2.0: https://playciv.app/help/Civilization%20FAQ_v2.0.pdf
5. **Egypt Wonder:** Egypt's starting wonder cannot be made obsolete by Monarchy.
6. **Nerf Spain:** Spain only gets its free buildings in its capital.
7. **No Marie Curie:** The Great Person Marie Curie is removed from the game.
8. **Free building:** When a player learns a tech that grants a building without a star, that building is built for free.
9. **Nerf coin discard:** Taking or discarding a coin costs 2 loot.
10. **Nerf Arabs:** The Arabs start with 2 optional resources from the market instead of 4.
11. **Indian starting tech:** India starts with Mysticism instead of Agriculture, but they have Metropolis.

Rule 9 dropped the human's sentence about economic victory (it read oddly for a
"nerf"); the human can add it back in the admin panel.

## Open questions

None blocking.
