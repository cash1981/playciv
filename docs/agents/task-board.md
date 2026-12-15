# Task board

Who is working on what. **Claim before you edit; release when you stop.** Edit
only your own block. If a live claim lists a path you need, pick other work or
ask the orchestrator to sequence the tasks. Delete your block, with the brief,
in the branch's last commit.

Status: `claimed` · `in progress` · `in review` · `blocked`.

## Live claims

### docs-reference-submenu

- **Owner:** seva (Antigravity)
- **Branch:** `feat/docs-reference-submenu`
- **Brief:** `docs/agents/tasks/docs-reference-submenu.md`
- **Status:** in progress
- **Claimed paths:** `packages/engine/src/gamedata.ts`, `packages/engine/src/create-game.ts`, `packages/engine/test/culture-event-reference.test.ts`, `packages/web/src/views/CultureCardsDialog.tsx`, `packages/web/src/views/CultureCardsDialog.test.tsx`, `packages/web/src/views/WondersDialog.tsx`, `packages/web/src/views/WondersDialog.test.tsx`, `packages/web/src/views/Navigation.tsx`, `packages/web/src/views/Navigation.test.tsx`, `docs/agents/decisions.md`
- **Notes:** Issue #428 — Docs submenu with Great persons, Culture cards, and Wonders reference dialogs.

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
