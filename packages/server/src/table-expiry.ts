/**
 * Live tables nobody gets going (issue #473): one that has not started and where nothing has happened for an hour is deleted. Run by a
 * cron on Cloudflare and a timer on the Node server. A game that has started is never touched.
 */

import { gameHasStarted } from '@civ/engine'
import type { GameState } from '@civ/engine'

import { announce } from './context.js'
import { GAME_GONE_REV } from './live-changes.js'
import type { LiveChanges } from './live-changes.js'
import { recordReputation } from './reputation.js'
import type { Repository } from './store/types.js'

export const IDLE_TABLE_TTL_MS = 60 * 60 * 1000
/** How often Cloudflare runs this (`wrangler.jsonc`). */
export const EXPIRY_INTERVAL_MS = 10 * 60 * 1000
/** Each deletion is a few queries, and the free plan allows 50 subrequests a run. */
export const TABLES_PER_RUN = 5
/** How many quiet tables have their chat read in a run, so chatting ones cannot use up the budget. */
const CHAT_READS_PER_RUN = 20

export interface TableExpiryConfig {
  readonly repo: Repository
  readonly liveChanges?: LiveChanges
}

const quietSince = (at: string | null, now: Date): boolean =>
  at === null || now.getTime() - Date.parse(at) >= IDLE_TABLE_TTL_MS

/**
 * Judged on the game itself; its chat is read separately. A running ready check is left to finish: the table may be about
 * to start.
 */
function isIdle(game: GameState, now: Date): boolean {
  if (game.createdAt === null || gameHasStarted(game) || !quietSince(game.createdAt, now)) return false
  if (!game.log.every((entry) => quietSince(entry.createdAt, now))) return false
  const deadline = game.readyCheck?.deadline
  return deadline == null || Date.parse(deadline) <= now.getTime()
}

async function deleteIfQuiet(config: TableExpiryConfig, game: GameState, now: Date): Promise<boolean> {
  const chat = await config.repo.chatFor(game.id)
  if (!chat.every((line) => quietSince(line.createdAt, now))) return false
  // Only as it was read, so a table that started or was joined in the meantime stays
  if (!await config.repo.deleteGame(game.id, game.rev)) return false
  // Somebody who let a ready check run out has still missed it
  await recordReputation(config.repo, game, { ...game, readyCheck: null }, now.toISOString())
  // A room that hangs must not hold the run
  await announce(() => config.liveChanges?.changed(game.id, GAME_GONE_REV))
  return true
}

/** Deletes the oldest idle tables and returns how many went. No mail: a live game sends none at the table. */
export async function expireIdleTables(config: TableExpiryConfig, now: Date): Promise<number> {
  const quiet = (await config.repo.unstartedLiveGames())
    .filter((game) => isIdle(game, now))
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
  // With more than a run can read, each run takes the next lot, so chatting tables cannot hide the rest for ever
  const turn = Math.floor(now.getTime() / EXPIRY_INTERVAL_MS)
  const from = quiet.length > CHAT_READS_PER_RUN ? (turn * CHAT_READS_PER_RUN) % quiet.length : 0
  const idle = [...quiet.slice(from), ...quiet.slice(0, from)].slice(0, CHAT_READS_PER_RUN)

  let deleted = 0
  for (const game of idle) {
    if (deleted === TABLES_PER_RUN) break
    // One table that keeps failing must not hold back the ones after it
    try {
      if (await deleteIfQuiet(config, game, now)) deleted += 1
    } catch (error) {
      console.error('An idle table could not be deleted', game.id, error)
    }
  }
  return deleted
}
