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

### computer-next-layers

- **Owner:** Claude (Sonnet 5.6)
- **Branch:** `computer-issue-195`, on top of PR 507
- **Brief:** `docs/agents/tasks/computer-next-layers.md`
- **Status:** in progress
- **Claimed paths:** `packages/engine/src/state.ts` (one private field), `packages/engine/src/index.ts`, `packages/engine/src/computer/`, `packages/engine/src/city-production.ts`, `packages/engine/src/city-gather.ts`, `packages/engine/data/computer-weights.json`, `packages/engine/scripts/`, `packages/engine/src/migrate.ts`, `packages/web/`, `packages/server/src/`
- **Notes:** release with the branch's last commit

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
| `packages/engine/src/state.ts` (`PlayerView` shape) | free |
| `packages/web/src/lib/api.ts` | free |

## Queue

Ready work, most useful first. Taking one moves it to "Live claims".

_Nothing queued._
