# Task board

Who is working on what. **Claim before you edit; release when you stop.** Edit
only your own block. If a live claim lists a path you need, pick other work or
ask the orchestrator to sequence the tasks. Delete your block, with the brief,
in the branch's last commit.

Status: `claimed` · `in progress` · `in review` · `blocked`.

## Live claims

### oracle-battlehand

- **Owner:** Claude (Sonnet 5.5)
- **Branch:** `feat/wonder-effects`
- **Brief:** `docs/agents/tasks/oracle-battlehand.md`
- **Status:** in review
- **Claimed paths:** `packages/engine/src/wonder-effects.ts`, `packages/engine/src/actions/arena.ts`, `packages/web/src/views/GameView.tsx`
- **Notes:** release with the branch's last commit

### ui-strings

- **Owner:** user + Antigravity
- **Branch:** `feat/ui-strings`
- **Brief:** `docs/agents/tasks/ui-strings.md`
- **Status:** in progress
- **Claimed paths:** `packages/web/src/i18n/`, `packages/web/src/main.tsx`, `packages/web/src/App.tsx`, `packages/web/src/views/ChoiceDialog.tsx`, `packages/web/src/views/ChoiceDialog.test.tsx`, `packages/web/src/views/ToastRegion.tsx`, `packages/web/src/views/UpdateBanner.tsx`, `packages/web/src/views/GlobalSpinner.tsx`, `packages/web/src/views/Footer.tsx`, `packages/web/src/views/AboutView.tsx`, `packages/web/src/views/ReferenceDialog.tsx`, `packages/web/src/views/Pager.tsx`, `packages/web/src/views/LazyPages.tsx`, `packages/web/src/views/EndGameDialog.tsx`, `packages/web/src/views/JoinGameDialog.tsx`, `packages/web/src/views/HighscoreView.tsx`, `packages/web/src/views/HomeView.tsx`, `packages/web/src/views/NewsView.tsx`, `packages/web/src/views/GameList.tsx`, `packages/web/src/views/LobbyView.tsx`, `packages/web/src/views/LobbyChat.tsx`, `packages/web/src/views/AdminEmail.tsx`, `packages/web/src/views/AdminView.tsx`, `packages/web/src/views/HouseRulesAdmin.tsx`, `packages/web/src/views/HouseRulesDialog.tsx`, `packages/web/src/views/HouseRulesDialog.test.tsx`, `packages/web/src/views/HouseRulesView.tsx`, `packages/web/src/views/ChatOrdersPanel.tsx`, `packages/web/src/views/LogPanel.tsx`, `packages/web/src/views/RevealedPanel.tsx`, `packages/web/src/views/EndTurn.tsx`, `packages/web/src/views/SetupPanel.tsx`, `packages/web/src/views/SocialPolicyPanel.tsx`, `packages/web/src/views/TechPanel.tsx`, `packages/web/src/views/CityGather.tsx`, `packages/web/src/views/BuildPicker.tsx`, `packages/web/src/views/SotPanel.tsx`, `packages/web/src/views/PlayableCards.tsx`, `packages/web/src/views/BoardView.tsx`, `packages/web/src/views/PhaseSummary.tsx`, `packages/web/src/views/CoinsPanel.tsx`, `packages/web/src/views/OpponentHandPanel.tsx`, `packages/web/src/views/WondersDialog.tsx`, `packages/web/src/views/CultureCardsDialog.tsx`, `packages/web/src/views/GreatPersonsDialog.tsx`, `packages/web/src/views/PlayerStatusSidebar.tsx`, `packages/web/src/views/TradeOffers.tsx`, `packages/web/src/views/Navigation.tsx`, `packages/web/src/views/ProfileView.tsx`, `packages/web/src/views/DisplaySettings.tsx`, `packages/web/src/views/LandingView.tsx`, `packages/web/src/views/TileChoiceDialog.tsx`, `packages/web/src/views/AssistedActions.tsx`, `packages/web/src/views/BarbarianPrompt.tsx`
- **Notes:** Issue #467 foundation PR (zero-dependency typed `t()`/`tPlural()` helper + English catalog + pilot views + `General.*`, shared game nouns/panels, newly unblocked views, and repeated strings; skips `GameView.tsx`).

## Format

```markdown
### <slug>

- **Owner:** <agent or person> (<model>)
- **Branch:** `feat/<slug>`
- **Brief:** `docs/agents/tasks/<slug>.md`
- **Status:** claimed
- **Claimed paths:** `packages/engine/src/...`, `packages/web/src/views/...`
- **Notes:** anything another agent needs to stay out of the way
```

## Shared resources

Rewritten wholesale, so only one task may own each at a time. Claim by name.

| Resource | Owned by |
| --- | --- |
| `packages/engine/data/board-assets.json` and `packages/web/public/board/` | free |
| `packages/web/public/items/` | free |
| `packages/engine/data/gamedata-faf-waw.json` | free |
| `packages/engine/src/state.ts` (`PlayerView` shape) | free |
| `packages/web/src/lib/api.ts` | free |

## Queue

Ready work, most useful first. Taking one moves it to "Live claims".

_Nothing queued._
