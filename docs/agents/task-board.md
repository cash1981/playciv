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

### live-games

- **Owner:** Claude (Sonnet 5.5)
- **Branch:** `feat/live-games`
- **Brief:** `docs/agents/tasks/live-games.md`
- **Status:** in progress
- **Claimed paths:** see the brief
- **Notes:** shared integration branch for #473; base other live-game work on it. `oracle-battlehand` above is merged
  (its branch is deleted), so its paths are not blocking.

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
