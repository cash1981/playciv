/**
 * Live games (issue #473): the ready check, the vote to end, the kick and leaving, who is online and what the front page
 * shows.
 */

import { answerEndGame, continueWithComputer, expireReadyCheck, leaveLiveGame, markReady, proposeEndGame, refusePlayer, renameSeats, startKick, tickClock } from '@civ/engine'
import type { EngineError, GameState } from '@civ/engine'
import type { Context } from 'hono'

import type { App } from '../app.js'
import { newId } from '../auth.js'
import {
  applyToGame, asRecord, authenticateOptionallyWith, authenticateWith, completeOverdueKick, createGameRevision, currentPlayer,
  optionalString, stampLog,
} from '../context.js'
import type { AppContext, Variables } from '../context.js'
import { sendError } from '../errors.js'
import type { PresencePlace } from '../store/types.js'
import { toPublicSummary, unusedName, winnerDescription } from './games.js'

/** The client sends a heartbeat every two minutes; two missed ones and the player no longer counts as online. */
export const PRESENCE_WINDOW_MS = 300_000

type Action = (state: GameState) => { ok: true; value: GameState } | { ok: false; error: EngineError }

/**
 * Saves the game the others play on in, with the computer in the leaver's seat (issue #522). The result is already saved
 * and stands whatever happens here, so nothing thrown may fail the leave.
 */
async function continueAfterLeaving(context: AppContext, c: Context<{ Variables: Variables }>, finished: GameState): Promise<void> {
  if (finished.continuedAs === undefined) return
  try {
    const taken = new Set((await context.repo.allGames()).map((game) => game.name.toLowerCase()))
    const made = continueWithComputer(finished, {
      gameId: finished.continuedAs,
      name: unusedName(`${finished.name}, with the computer`, taken),
    })
    if (!made.ok) throw new Error(JSON.stringify(made.error))
    const now = new Date().toISOString()
    // Its clock starts here: ending the finished game stopped it
    const game = tickClock(stampLog({ ...made.value, createdAt: now }, now), now)
    const saved = await context.repo.saveGameWithRevision(
      game, createGameRevision(finished, game, currentPlayer(c), now, 'The computer took over'), null)
    if (!saved) throw new Error(`A game with id ${game.id} already exists`)
  } catch (error) {
    console.error('The computer could not take over', finished.id, error)
  }
}

export function registerLiveRoutes(app: App, context: AppContext): void {
  const auth = authenticateWith(context)
  const optionalAuth = authenticateOptionallyWith(context)

  app.post('/api/games/:gameId/ready', auth, async (c) => {
    const playerId = currentPlayer(c).id
    return applyToGame(context, c, c.req.param('gameId'),
      (state) => markReady(state, { playerId, at: new Date().toISOString() }),
      undefined, { skipSaveWhenUnchanged: true })
  })

  // Anyone signed in may ask: it only acts once the deadline has passed, and the lobby needs it when a whole table left
  app.post('/api/games/:gameId/ready/expire', auth, async (c) =>
    applyToGame(context, c, c.req.param('gameId'),
      (state) => expireReadyCheck(state, { at: new Date().toISOString() }),
      undefined, { skipSaveWhenUnchanged: true }))

  // The host takes a seat back before the game starts
  app.post('/api/games/:gameId/refuse', auth, async (c) => {
    const username = optionalString(asRecord(await c.req.json().catch(() => ({}))), 'username')
    if (username === undefined || username === '') return sendError(c, 400, 'BAD_REQUEST', 'username is required')
    const playerId = currentPlayer(c).id
    // The history everybody reads must not name the host: a seat freed by its holder stands in their own name
    return applyToGame(context, c, c.req.param('gameId'),
      (state) => refusePlayer(state, { playerId, username, at: new Date().toISOString() }),
      undefined, { actor: { id: '', username: 'System' } })
  })

  const vote = (c: Context<{ Variables: Variables }>, gameId: string, action: Action): Promise<Response> =>
    applyToGame(context, c, gameId, action, undefined, {
      skipSaveWhenUnchanged: true,
      after: async ({ before, after }) => {
        if (before.active && !after.active) await context.notifications.gameEnded(after)
      },
      publicDescription: ({ before, after }) =>
        before.active && !after.active ? winnerDescription(before, after, after.winner ?? undefined) : undefined,
    })

  app.post('/api/games/:gameId/end-vote', auth, async (c) => {
    const winner = optionalString(asRecord(await c.req.json().catch(() => ({}))), 'winner')
    const playerId = currentPlayer(c).id
    return vote(c, c.req.param('gameId'),
      (state) => proposeEndGame(state, { playerId, ...(winner !== undefined ? { winner } : {}) }))
  })

  app.post('/api/games/:gameId/end-vote/answer', auth, async (c) => {
    const { agree, winner } = asRecord(await c.req.json().catch(() => ({})))
    if (typeof agree !== 'boolean') return sendError(c, 400, 'BAD_REQUEST', 'agree must be true or false')
    if (winner !== null && typeof winner !== 'string') {
      return sendError(c, 400, 'BAD_REQUEST', 'winner must be the one the proposal names, or null')
    }
    const playerId = currentPlayer(c).id
    return vote(c, c.req.param('gameId'), (state) => answerEndGame(state, { playerId, agree, winner }))
  })

  app.post('/api/games/:gameId/kick', auth, async (c) => {
    const playerId = currentPlayer(c).id
    return applyToGame(context, c, c.req.param('gameId'),
      (state) => startKick(state, { playerId, at: new Date().toISOString() }))
  })

  // Anyone signed in may ask: it only acts once the countdown has run out, also when the late player is long gone
  app.post('/api/games/:gameId/kick/complete', auth, async (c) =>
    completeOverdueKick(context, c, c.req.param('gameId')))

  app.post('/api/games/:gameId/leave', auth, async (c) => {
    const playerId = currentPlayer(c).id
    // Made here, so that the finished game can say where the play goes on
    const continueAs = newId()
    return applyToGame(context, c, c.req.param('gameId'),
      (state) => leaveLiveGame(state, { playerId, at: new Date().toISOString(), continueAs }), undefined, {
        after: async ({ before, after }) => {
          if (!before.active || after.active) return
          await continueAfterLeaving(context, c, after)
          await context.notifications.gameEnded(after)
        },
      })
  })

  app.post('/api/presence', auth, async (c) => {
    const place: PresencePlace = asRecord(await c.req.json().catch(() => ({})))['place'] === 'live' ? 'live' : 'site'
    try {
      await context.repo.recordPresence(currentPlayer(c).id, place, new Date())
    } catch (error) {
      // Before migration 0010 is applied there is no table; the site works without the counts
      console.error('Presence could not be recorded', error)
    }
    return c.body(null, 204)
  })

  app.get('/api/public/status', optionalAuth, async (c) => {
    const now = new Date()
    let presence: { online: number; inLiveLobby: number } | null = null
    try {
      presence = await context.repo.countPresence(new Date(now.getTime() - PRESENCE_WINDOW_MS))
    } catch (error) {
      console.error('Presence could not be counted', error)
    }
    const [liveGames, turnBasedGames] = await Promise.all([
      context.repo.activeLiveGames(),
      context.repo.countActiveTurnBasedGames(),
    ])
    // Every open page asks every few seconds, so only the seated players of the live games are read, not every account
    const usernames = await context.repo.playerUsernames(
      liveGames.flatMap((game) => [...game.players, ...game.withdrawnPlayers].map((seat) => seat.playerId)),
    )
    const viewerId = c.get('player')?.id
    return c.json({
      serverNow: now.toISOString(),
      online: presence?.online ?? null,
      inLiveLobby: presence?.inLiveLobby ?? null,
      turnBasedGames,
      liveGames: [...liveGames]
        .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
        .map((game) => toPublicSummary(renameSeats(game, usernames), viewerId)),
    })
  })
}
