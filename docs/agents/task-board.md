# Task board

Who is working on what. **Claim before you edit; release when you stop.** Edit
only your own block. If a live claim lists a path you need, pick other work or
ask the orchestrator to sequence the tasks. Delete your block, with the brief,
in the branch's last commit.

Status: `claimed` · `in progress` · `in review` · `blocked`.

## Live claims

### mail-failover-384

- **Owner:** orchestrator + coder (Claude Sonnet 5.5)
- **Branch:** `feat/mail-failover-384`
- **Brief:** `docs/agents/tasks/mail-failover-384.md`
- **Status:** in progress
- **Claimed paths:** `packages/server/src/` (mail.ts, mail-failover.ts, routes/admin.ts, store/types.ts, store/d1.ts, store/json-file.ts, index.ts, lib.ts), `packages/server/.env.example`, `packages/server/test/` (mail, admin and store tests), `packages/worker/src/index.ts`, `packages/worker/migrations/0008_mail_settings.sql`, `wrangler.jsonc`, `packages/web/src/views/AdminView.tsx`, `packages/web/src/views/AdminView.test.tsx`, `packages/web/src/lib/api.ts`, `docs/agents/decisions.md`, `docs/agents/limitations.md`
- **Notes:** issue #384.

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
