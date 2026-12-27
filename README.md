# Civilization: The Board Game — version 2

A rewrite of Sid Meier's Civilization: The Board Game (Fantasy Flight Games), with the *Fame and Fortune* and *Wisdom and
Warfare* expansions.

Live at https://playciv.app.

## Running locally

Needs Node 24 or newer and the pnpm version pinned in `package.json`.

```bash
pnpm install --frozen-lockfile
pnpm --filter @civ/engine build
```

Start the API in one terminal:

```bash
pnpm --filter @civ/server dev
```

And the client in another:

```bash
pnpm --filter @civ/web dev
```

The client is on http://localhost:5173 and proxies `/api` to the server on port
8787. Register a user, create a game, and let the other players join — the game
starts by itself once the last seat is filled.

Set `TOKEN_SECRET` before starting the server if logins should survive a
restart. Without it a random secret is made on every start.

## Verifying

```bash
pnpm -r typecheck
pnpm -r test
pnpm -r build
```

## Training the computer opponent

```bash
pnpm train:computer 60
```

The computer plays against slightly changed versions of itself for 60 minutes (30 when left out). A candidate is saved to
`packages/engine/data/computer-weights.json` only if it wins a separate match of at least 200 seat-swapped games without any
game getting stuck. Commit the file to share the new weights. `pnpm train:computer --against other-weights.json` compares
the saved weights with another file without writing either profile. Ctrl-C stops training at any time; the next run resumes
from the last checkpoint. `--processes 4` leaves more of the machine for other work.

`pnpm train:computer 160 --civilizations all` instead trains what the computer does differently with each civilization,
160 minutes in all (or name some: `--civilizations Germans,Zulu`), in `packages/engine/data/computer-civilizations.json`.

### Review a computer game offline

```bash
pnpm --silent review:computer --seed review507-6 > replay.html
```

Open `replay.html` in a browser. The default overview shows a Normal vs Normal game in about 40 seconds.
The map shows the position after each event. Recorded routes appear in yellow, ending at the circled square.
Pause, step through events, drag the timeline, jump to a turn or use **Next map change**. Action numbers
include moves without public text or a visible map change, so numbers can skip.
The file needs no server and contains no seed. Keep the seed, revision and weights to regenerate the game.
The default limit is 30 turns; use `--max-turns 5` for a shorter run. A stalled game fails the command.

### Benchmarking decision strategies

```bash
pnpm --silent benchmark:computer --pairs 4 --seed-prefix baseline --a full --b little > /tmp/playciv-benchmark.json
pnpm --silent benchmark:computer --seed baseline-2 --seats ba --a full --b little
```

The benchmark uses the headless engine without training or writing weights. It plays each indexed seed (`baseline-0`,
`baseline-1`, …) with the strategies in both seat orders. Repeat `--seed` to supply specific seeds. The default is four pairs
with a 30-turn limit; set `--max-turns` to change it. Strategies use the decision efforts `deep` (Normal),
`easy` (Easy), or the fallback efforts `full`, `little` and `least`. Both use the bundled weights unless you pass `--a-weights` or `--b-weights` with a JSON profile.

The JSON records the Git revision and dirty flag, Node version, decision presets, exact weights, and per-game seed, seat
order, civilizations, turn, move count and outcome, including victory kinds. A turn-limit draw is not a stall. Decisions
that return an error or throw report a stall with the reason and zero-based seat. Stalls do not stop later games, but the
command exits nonzero after printing the report. To replay a single game, use its recorded `--seed` and `--seats` (`ab`
means strategy A was in seat 0), the original turn limit, and the same profiles at the recorded clean revision. Local
timings cover step calls that made a move, returned an error or threw, not no-op probes. Timing varies by machine and run.

## Packages

### `packages/engine`

Pure domain logic. No HTTP, no database, no UI. Every reducer is a pure
function:

```ts
(state: GameState, action: DrawInput) => Result<GameState, EngineError>
```

Nothing throws: errors are values, and the HTTP mapping belongs to the server
package.

Randomness lives in the state as a seed (`state.rng`), so a game can be
reproduced and replayed.

### `packages/server`

Hono on top of the engine, so the same HTTP code runs on Node (local
development, JSON-file storage) and on Cloudflare Workers (production, D1).

The server holds no game rules. Every route loads the state, calls one pure
function from the engine, saves the result and answers with
`toPlayerView(state, you)`. Routes must preserve this projection boundary;
privacy tests cover public and historical responses.

### `packages/web`

React and Vite. The client imports its types from `@civ/engine`, so it cannot
drift out of step with what the server actually sends.

## More

- [Repo map](docs/agents/repo-map.md) — where things live, file by file.
- [Current decisions](docs/agents/decisions.md) — rules and behavior choices.
- [AGENTS.md](AGENTS.md) — agent workflow.
- [Historical documentation](docs/history/README.md) is reference material, not an active backlog.
