# Docs submenu with Great persons, Culture cards, and Wonders (#428)

- **Slug:** `docs-reference-submenu` · **Branch:** `feat/docs-reference-submenu` · **Owner:** seva · **Status:** in progress

## Goal

Add a `Docs` submenu alongside `Rules` in the site hamburger menu containing `Great persons`, `Culture cards`, and `Wonders`, and provide text-only reference dialogs for `Culture cards` and `Wonders` matching `GreatPersonsDialog` so every player can inspect the full deck catalogues (with deck copy counts for culture events, and cost, discount, and era marker culture for wonders).

## Scope

**In:**
- Pure static reference helpers/constants in `@civ/engine` (`cultureEventReference`, `CULTURE_EVENT_REFERENCE`, `WONDER_REFERENCE`) read from `gamedata-faf-waw.json`.
- `CultureCardsDialog` (3 tabs: `Culture I`, `Culture II`, `Culture III`, showing each unique card, its copy count in the full deck, and its printed description) and `WondersDialog` (3 tabs: `Ancient`, `Medieval`, `Modern`, showing each wonder's cost, tech discount from `WONDER_DATA`, and printed description, plus era marker culture).
- `Docs` submenu in `Navigation.tsx` containing `Great persons`, `Culture cards`, and `Wonders` alongside `Rules`.
- Engine and web unit tests, plus a short entry in `docs/agents/decisions.md`.

**Out:**
- Card artwork thumbnails in the Docs dialogs (user chose text-only matching `GreatPersonsDialog`).
- Modifying `Rules` submenu links or merging `Rules` into `Docs` (user chose a separate `Docs` submenu alongside `Rules`).

## Reference

- GitHub issue: `cash1981/playciv#428`
- Existing pattern: `packages/web/src/views/GreatPersonsDialog.tsx`, `ReferenceDialog.tsx`, `ReferenceCard.tsx`, `Navigation.tsx`
- Data sources: `packages/engine/data/gamedata-faf-waw.json`, `packages/engine/src/gamedata.ts`, `packages/engine/src/create-game.ts`, `packages/engine/src/wonder-data.ts` (including Angkor Wat discount correction)

## Approach

- Extend `packages/engine/src/gamedata.ts` with `CultureEventStage`, `CultureEventReference`, and `cultureEventReference(data)` grouping unique cards per stage while preserving sheet order and counting copies.
- Export `CULTURE_EVENT_REFERENCE` and `WONDER_REFERENCE` from `packages/engine/src/create-game.ts`.
- Add `CultureCardsDialog.tsx` and `WondersDialog.tsx` using `ReferenceDialog`, `Tabs`, and `ReferenceCard` with `image={null}`.
- Update `Navigation.tsx` to add the `'docs'` submenu (`Great persons`, `Culture cards`, `Wonders`) and a `ReferenceDialogKind` state for the open dialog.

## Claimed paths

- `packages/engine/src/gamedata.ts`
- `packages/engine/src/create-game.ts`
- `packages/engine/test/culture-event-reference.test.ts`
- `packages/web/src/views/CultureCardsDialog.tsx`
- `packages/web/src/views/CultureCardsDialog.test.tsx`
- `packages/web/src/views/WondersDialog.tsx`
- `packages/web/src/views/WondersDialog.test.tsx`
- `packages/web/src/views/Navigation.tsx`
- `packages/web/src/views/Navigation.test.tsx`
- `docs/agents/decisions.md`

## Acceptance criteria

- [ ] `Docs` submenu appears alongside `Rules` in the hamburger menu with `Great persons`, `Culture cards`, and `Wonders`, openable signed in or signed out, keeping only one submenu open at a time.
- [ ] `Culture cards` dialog has `Culture I`, `Culture II`, and `Culture III` tabs, showing every unique card in sheet order with its copy count in the deck and printed description.
- [ ] `Wonders` dialog has `Ancient`, `Medieval`, and `Modern` tabs, showing every wonder with cost, corrected discount (`WONDER_DATA`, so Angkor Wat shows 15 with Theology), era marker culture, and printed description.
- [ ] `pnpm -r typecheck`, `pnpm -r test`, and `pnpm -r build` pass.
- [ ] Hidden information: all three Docs dialogs read only static `gamedata-faf-waw.json` / `WONDER_DATA` catalogues and take no game state or player props, so no player's hand or unrevealed cards can leak.
- [ ] Browser check: report whether live browser preview was performed or not.
