# UI String Catalog Foundation & Pilot Migration

- **Slug:** `ui-strings` · **Branch:** `feat/ui-strings` · **Owner:** user + Antigravity · **Status:** in progress

## Goal

Centralize static web UI strings behind a lightweight, strict TypeScript `t()` / `tPlural()` helper and default English catalog (#467), unblocking multi-language UI (#468) without adding runtime dependencies. All rendered English copy is preserved verbatim except two deliberate normalizations: `'Working …'` (spaced ellipsis matching `'Loading …'` and `'Saving …'`, replacing `'Working…'`) and `'1 character left'` via `tPlural` (replacing `'1 characters left'` when 1 character remains).

## Scope

**In:**
- `packages/web/src/i18n/` foundation: `en.ts`, `translator.ts`, `context.tsx`, `index.ts`, and `i18n.test.tsx`.
- Root `<I18nProvider>` wiring in `packages/web/src/main.tsx`.
- Pilot migration of 6 views untouched by the pending `feat/user-profile` (#124) PR: `ChoiceDialog.tsx`, `ToastRegion.tsx`, `UpdateBanner.tsx`, `GlobalSpinner.tsx`, `Footer.tsx`, and `AboutView.tsx`.
- Shared `General.*` button and status migration across 27 conflict-free views (`ReferenceDialog.tsx`, `Pager.tsx`, `LazyPages.tsx`, `EndGameDialog.tsx`, `JoinGameDialog.tsx`, `HighscoreView.tsx`, `HomeView.tsx`, `NewsView.tsx`, `GameList.tsx`, `LobbyView.tsx`, `LobbyChat.tsx`, `AdminEmail.tsx`, `AdminView.tsx`, `HouseRulesAdmin.tsx`, `HouseRulesDialog.tsx`, `ChatOrdersPanel.tsx`, `LogPanel.tsx`, `RevealedPanel.tsx`, `EndTurn.tsx`, `SetupPanel.tsx`, `SocialPolicyPanel.tsx`, `TechPanel.tsx`, `CityGather.tsx`, `BuildPicker.tsx`, `SotPanel.tsx`, `PlayableCards.tsx`, and `BoardView.tsx`).
- Shared game nouns and panel titles (`General.Term.HouseRules`, `Game.Panel.*`, `Game.Term.*`) across 17 views (adding `HouseRulesView.tsx`, `PhaseSummary.tsx`, `CoinsPanel.tsx`, `OpponentHandPanel.tsx`, `WondersDialog.tsx`, `CultureCardsDialog.tsx`, `GreatPersonsDialog.tsx`, `PlayerStatusSidebar.tsx`, and `TradeOffers.tsx`). Module-level label tables store `labelKey: PlainMessageKey` and translate at render time.
- Newly unblocked existing-key sweep (`App.tsx`, `Navigation.tsx`, `ProfileView.tsx`, `DisplaySettings.tsx`, `LandingView.tsx`, `TileChoiceDialog.tsx`, `BuildPicker.tsx` `Dismiss`) and repeated-string / first production `useTPlural()` pass (`General.Status.Saving`, `General.Term.Notifications` replacing `Toast.Region.Label`, `General.Term.DisplaySettings`, `General.Field.CharactersLeft.{one,other}`, `Game.Action.BuildForFree`, `Game.Action.RemoveLastStop`, `Game.Error.ChoiceNoLongerPossible`, `Game.Term.Army`, `Game.Term.Scout`), adding `AssistedActions.tsx` and `BarbarianPrompt.tsx`.

**Out:**
- Engine-authored assisted reasons/summaries and `describeError()` (`packages/engine/src/assisted*.ts`, `packages/engine/src/errors.ts`).
- `packages/engine/data/gamedata-faf-waw.json` card descriptions (`card-timing.ts` parses English prefixes directly from `item.description`).
- Persisted game logs and server emails.
- `GameView.tsx` (still claimed by `oracle-battlehand`).
- Inline link-slot / rich-text interpolation for multi-link prose sentences (e.g., `AboutView` source-code paragraph, `Footer` license sentence); deferred to a follow-up before #468 translates prose-heavy views into languages with different word order.

## Reference

- Issues #467 (centralize/deduplicate UI strings) and #468 (multi-language UI).
- `docs/agents/conventions.md` (strict TS, no silent copy/behavior changes during refactors).

## Approach

- Flat dot-separated keys `<Section>.<Kind>.<Name>` (e.g., `General.Button.Cancel`, `About.Heading`) in `en.ts` typed `as const`.
- Share `General.*` keys only for semantically identical actions; never merge homonyms that translate differently in other languages.
- `{param}` interpolation with compile-time placeholder type checking via template literal types.
- Plural families use `.one` / `.other` suffixes in English; `tPlural()` uses `Intl.PluralRules` so translated locales (#468) may provide any `Intl.LDMLPluralRule` suffix (`zero`, `one`, `two`, `few`, `many`, `other`). When a partial locale falls back to the default catalog for a plural key, `tPlural()` selects the plural category using `defaultLocale`'s rules (not the active locale's).
- `I18nContext` defaults to the English `defaultTranslator`, so standalone component renders in existing unit tests need no provider wrapper.

## Claimed paths

- `packages/web/src/i18n/`
- `packages/web/src/main.tsx`
- `packages/web/src/App.tsx`
- `packages/web/src/views/ChoiceDialog.tsx`
- `packages/web/src/views/ChoiceDialog.test.tsx`
- `packages/web/src/views/ToastRegion.tsx`
- `packages/web/src/views/UpdateBanner.tsx`
- `packages/web/src/views/GlobalSpinner.tsx`
- `packages/web/src/views/Footer.tsx`
- `packages/web/src/views/AboutView.tsx`
- `packages/web/src/views/ReferenceDialog.tsx`
- `packages/web/src/views/Pager.tsx`
- `packages/web/src/views/LazyPages.tsx`
- `packages/web/src/views/EndGameDialog.tsx`
- `packages/web/src/views/JoinGameDialog.tsx`
- `packages/web/src/views/HighscoreView.tsx`
- `packages/web/src/views/HomeView.tsx`
- `packages/web/src/views/NewsView.tsx`
- `packages/web/src/views/GameList.tsx`
- `packages/web/src/views/LobbyView.tsx`
- `packages/web/src/views/LobbyChat.tsx`
- `packages/web/src/views/AdminEmail.tsx`
- `packages/web/src/views/AdminView.tsx`
- `packages/web/src/views/HouseRulesAdmin.tsx`
- `packages/web/src/views/HouseRulesDialog.tsx`
- `packages/web/src/views/HouseRulesDialog.test.tsx`
- `packages/web/src/views/HouseRulesView.tsx`
- `packages/web/src/views/ChatOrdersPanel.tsx`
- `packages/web/src/views/LogPanel.tsx`
- `packages/web/src/views/RevealedPanel.tsx`
- `packages/web/src/views/EndTurn.tsx`
- `packages/web/src/views/SetupPanel.tsx`
- `packages/web/src/views/SocialPolicyPanel.tsx`
- `packages/web/src/views/TechPanel.tsx`
- `packages/web/src/views/CityGather.tsx`
- `packages/web/src/views/BuildPicker.tsx`
- `packages/web/src/views/SotPanel.tsx`
- `packages/web/src/views/PlayableCards.tsx`
- `packages/web/src/views/BoardView.tsx`
- `packages/web/src/views/PhaseSummary.tsx`
- `packages/web/src/views/CoinsPanel.tsx`
- `packages/web/src/views/OpponentHandPanel.tsx`
- `packages/web/src/views/WondersDialog.tsx`
- `packages/web/src/views/CultureCardsDialog.tsx`
- `packages/web/src/views/GreatPersonsDialog.tsx`
- `packages/web/src/views/PlayerStatusSidebar.tsx`
- `packages/web/src/views/TradeOffers.tsx`
- `packages/web/src/views/Navigation.tsx`
- `packages/web/src/views/ProfileView.tsx`
- `packages/web/src/views/DisplaySettings.tsx`
- `packages/web/src/views/LandingView.tsx`
- `packages/web/src/views/TileChoiceDialog.tsx`
- `packages/web/src/views/AssistedActions.tsx`
- `packages/web/src/views/BarbarianPrompt.tsx`

## Acceptance criteria

- [ ] `packages/web/src/i18n/` implements typed `t()`, `tPlural()`, `formatMessage()`, `createTranslator()`, `I18nProvider`, `useI18n()`, `useT()`, and `useTPlural()` with zero runtime dependencies.
- [ ] All 6 pilot views render their catalog strings via `useT()` (exact copy preserved except `'Working …'` spaced-ellipsis normalization in `GlobalSpinner.tsx`).
- [ ] Unit tests in `packages/web/src/i18n/i18n.test.tsx` cover catalog lookup, interpolation, locale overrides/fallback, `Intl.PluralRules` (including `ru` fallback to `en` at `count = 21`), invalid locale fallback, and React provider updates.
- [ ] `pnpm -r typecheck && pnpm -r test && pnpm -r build` pass (deferred until requested).
- [ ] Hidden information: not applicable (web-only static UI string lookup; no projection or API changes).
- [ ] Browser check: deferred until verification/review.

## Open questions

None blocking. Delete this brief in the branch's last commit, after review approves (see `tasks/README.md`).
