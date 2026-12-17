# Task board

Who is working on what. **Claim before you edit; release when you stop.** Edit
only your own block. If a live claim lists a path you need, pick other work or
ask the orchestrator to sequence the tasks. Delete your block, with the brief,
in the branch's last commit.

Status: `claimed` · `in progress` · `in review` · `blocked`.

## Live claims

### house-rules

- **Owner:** Claude (Sonnet 5.5)
- **Branch:** `feat/house-rules`
- **Brief:** `docs/agents/tasks/house-rules.md`
- **Status:** claimed
- **Claimed paths:** `packages/engine/src/{state,migrate,create-game}.ts`, `packages/server/src/routes/{games,admin}.ts`, `packages/server/src/store/`, `packages/worker/migrations/`, `packages/web/src/views/{LandingView,GameList,GameView,AdminView}.tsx`, `packages/web/src/lib/api.ts`, new house-rules views
- **Notes:** Owns shared resources `state.ts` (PlayerView shape) and `api.ts`.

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
| `packages/engine/src/state.ts` (`PlayerView` shape) | house-rules |
| `packages/web/src/lib/api.ts` | house-rules |

## Queue

Ready work, most useful first. Taking one moves it to "Live claims".

_Nothing queued._
