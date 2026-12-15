# Task board

Who is working on what. **Claim before you edit; release when you stop.** Edit
only your own block. If a live claim lists a path you need, pick other work or
ask the orchestrator to sequence the tasks. Delete your block, with the brief,
in the branch's last commit.

Status: `claimed` · `in progress` · `in review` · `blocked`.

## Live claims

### loot-claims

- **Owner:** orchestrator (Claude)
- **Branch:** `feat/loot-claims`
- **Brief:** `docs/agents/tasks/loot-claims.md`
- **Status:** in progress
- **Claimed paths:** `packages/engine/src/{loot,loot-board,movement,state,sot,build-options,index,errors,migrate}.ts`, `packages/engine/src/actions/{draw,arena,board,player,token-collection,travel-group}.ts`, `packages/server/src/routes/{play,games}.ts`, `packages/server/src/errors.ts`, `docs/agents/state.md`, `packages/web/src/views/{GameView,BoardView,AssistedActions,FaqView}.tsx`, `packages/web/src/lib/api.ts`
- **Notes:** also holds the `state.ts` (`PlayerView` shape) and `api.ts` shared resources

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
| `packages/engine/src/state.ts` (`PlayerView` shape) | loot-claims |
| `packages/web/src/lib/api.ts` | loot-claims |

## Queue

Ready work, most useful first. Taking one moves it to "Live claims".

_Nothing queued._
