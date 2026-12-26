# Repo map

Use the relevant section to locate code for the current task. This is an
on-demand map, not additional required startup reading.

## Top level

| Path | In git | What it is |
| --- | --- | --- |
| `packages/` | yes | The application: four workspace packages, below. |
| `tools/` | yes | PowerShell generators that turn source material into data the app ships. Not part of the build; run by hand when the source material changes. |
| `docs/agents/` | yes | This folder. How we work, and where things stand. |
| `.claude/` | yes | Claude Code agent definitions, skills and the dev-server launch config. |
| `.codex/`, `.agents/skills/` | yes | Codex role adapters and feature/review skills. |
| `docs/history/` | yes | Instructions for retrieving retired documentation from Git. |
| `.opencode/` | yes | OpenCode agent definitions for the `coder` and `reviewer` roles under `agents/`. The reviewer is read-only, as in `.claude/agents/`; Skills load from `.claude/skills/`. |
| `Civilization/` | **no** | Rulebooks, board templates (ODP/PPTX), piece and card artwork, a Mongo dump. Large binaries. |

The gitignored `Civilization/` folder is reference material. It is on the human's
disk and will not be on a fresh clone, so nothing in the build may depend on
it — only the generators in `tools/`, which are run deliberately.

## packages/engine

Pure domain logic. No HTTP, no database, no UI, no clock, no randomness beyond
the seed held in state. This is where the game lives.

| Path | What it holds |
| --- | --- |
| `src/item.ts` | The `Item` discriminated union and everything about cards: names, images, reveal rules, equality. |
| `src/state.ts` | `GameState`, `Playerhand`, and the projections `toPlayerView` / `toPublicLog` that decide what a viewer may see. |
| `src/board.ts` | Board geometry: squares, the culture track, player areas, map-tile slots, the asset manifest, history replay. |
| `src/actions/` | Game, draw, player, turn, board, arena and undo reducers. |
| `src/computer/` | The computer opponent: what it may know (`imagine.ts`), its moves, battles, scoring and choice. |
| `src/log.ts` | Log entries and the public/private text pair. |
| `src/gamedata.ts` | Reads the converted spreadsheet into the deck. |
| `src/random.ts` | Seeded PRNG and a deterministic shuffle. |
| `src/result.ts` | `Result<T, E>`. Nothing in the engine throws. |
| `src/migrate.ts` | Brings old saved games forward when the state shape changes. |
| `data/` | Generated JSON: the deck (`gamedata-faf-waw.json`) and the board asset manifest (`board-assets.json`). Do not hand-edit. |
| `data/computer-weights.json`, `scripts/train-computer.mjs` | What the computer opponent thinks things are worth, and the script that improves it (`pnpm train:computer`). |
| `scripts/benchmark-computer.ts` | Plays two versions of the computer against each other and reports the results (`pnpm benchmark:computer`). |
| `test/` | Vitest. |

## packages/server

Hono over the engine, so one HTTP codebase runs on Node (local dev) and on
Cloudflare Workers (production). Holds no game rules: each route loads state,
calls one pure function, saves the result, and answers with a projection.
`src/lib.ts` re-exports `createApp`, `D1Repository` and `TokenSigner` for the
Worker package; `src/index.ts` is the Node entry via `@hono/node-server`, and
runs against the JSON file only.

| Path | What it holds |
| --- | --- |
| `src/routes/auth.ts` | Registration and login. scrypt passwords, HMAC bearer tokens. |
| `src/routes/games.ts` | Create, list, join, withdraw, end, log, chat. |
| `src/routes/play.ts` | Draws, battle, techs, social policy, reveals, trade, turns, undo. |
| `src/routes/computer.ts` | Makes the computer opponent's next move. |
| `src/routes/board.ts` | Place, move, rotate, stack, remove, undo, history. |
| `src/errors.ts` | `EngineError` to HTTP status. The only place that mapping exists. |
| `src/reputation.ts`, `routes/reputation.ts` | What live games record about players, and who may join. The rules are the engine's `reputation.ts`. |
| `src/live-changes.ts`, `live-node.ts` | A live game's "something changed" signal, and the local server's WebSockets. |
| `src/store/` | `Repository` interface, `D1Repository` (production) and `JsonFileRepository` (local dev). |
| `src/migrate/` | Legacy rating backfill from the old mongodump (`migrate:rating`). The one-off Mongo→D1 import was removed after it ran. |
| `test/` | Vitest through Hono's `app.request` (via the `inject` helper in `test/helpers.ts`), no network. `D1Repository` runs against a `node:sqlite` adapter. |

## packages/web

React 19 and Vite. Imports its types from `@civ/engine`, so it cannot drift out
of step with what the server sends.

| Path | What it holds |
| --- | --- |
| `src/views/BoardView.tsx` | The board: culture track, map, player areas, palette, drag, history and replay. |
| `src/views/GameView.tsx` | The game page and the hand. |
| `src/views/ItemCard.tsx` | One item drawn as its card. |
| `src/views/TechPanel.tsx` | Techs and social policy. |
| `src/views/ChatOrdersPanel.tsx` | The chat timeline: chat, log lines, orders written before #279, trade deals and the Private tab. `PrivateLogWorkspace.tsx` is the private tab's editor. |
| `src/views/LogPanel.tsx`, `LobbyView.tsx`, `LoginView.tsx` | The rest of the screens. |
| `src/lib/computerOpponent.ts` | Asks for the computer's moves while the game waits for it. |
| `src/lib/api.ts` | Every call to the server, typed. Nothing else does `fetch`. |
| `public/board/` | Piece artwork, generated by `tools/board-assets.ps1`. |
| `public/items/` | Card artwork, generated by `tools/item-assets.ps1` and `tools/tech-assets.ps1`. |

## packages/worker

The Cloudflare Worker for production. Serves the built SPA (`packages/web/dist`)
as static assets and runs the Hono API itself for `/api/*`, against the D1
binding (`DB`). `src/game-room.ts` is the Durable Object that holds a live game's sockets. It replaced the Render + MongoDB proxy in issue #72. Its runtime
secrets (`TOKEN_SECRET`, `RESEND_API_KEY`, …) are set in the Cloudflare
dashboard. `wrangler.jsonc` (repo root) has the assets and D1 bindings; the D1
schema is in `packages/worker/migrations/`.

## tools

| Script | What it does |
| --- | --- |
| `xlsx-to-json.ps1` | Converts `gamedata-faf-waw.xlsx` to a raw cell dump, reproducing Apache POI's quirks so the port can filter on them. |
| `board-assets.ps1` | Copies piece artwork into `packages/web/public/board/` and writes the manifest the server validates against. |
| `item-assets.ps1` | Copies card artwork into `packages/web/public/items/`. |
| `tech-assets.ps1` | Copies tech card art into the same `packages/web/public/items/` folder, including Space Flight. |

Run with `pnpm --filter @civ/engine board-assets` and similar. They need the
gitignored reference folders present.

## Commands

```bash
pnpm install --frozen-lockfile
pnpm --filter @civ/engine build    # workspace exports needed on a clean checkout
pnpm --filter @civ/server dev      # API on 8787
pnpm --filter @civ/web dev         # client on 5173, proxies /api
pnpm -r typecheck && pnpm -r test && pnpm -r build
```

Use Node >=24 and the pnpm version from root `package.json`. `.node-version`
still lists 22; the manifest requirement is needed for the current dependencies
and SQLite-backed repository tests. Use the installed tools and shell for the
actual environment; cloud startup instructions belong in environment settings.
