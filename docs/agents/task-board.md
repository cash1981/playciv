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

### computer-opponent

- **Owner:** Claude (Opus 5.6)
- **Branch:** `feat/computer-opponent` (on top of `feat/economic-victory`)
- **Brief:** `docs/agents/tasks/computer-opponent.md`
- **Status:** in progress
- **Claimed paths:** `packages/engine/src/computer/`, `packages/engine/scripts/`, `packages/engine/data/computer-weights.json`, small edits in `actions/{arena,game}.ts`, `blockade.ts`, `terrain.ts`, `wonder-effects.ts`, `create-game.ts` and `state.ts`; `packages/server/src/routes/{computer,games}.ts`, `app.ts`, `context.ts`; `packages/web/src/lib/{api,computerOpponent}.ts`, `views/{LandingView,GameView,GameList,FaqView}.tsx`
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
| `packages/engine/data/gamedata-faf-waw.json` | free |
| `packages/engine/src/state.ts` (`PlayerView` shape) | free |
| `packages/web/src/lib/api.ts` | free |

## Queue

Ready work, most useful first. Taking one moves it to "Live claims".

_Nothing queued._
