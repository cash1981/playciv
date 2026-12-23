/**
 * Live games (issue #473): the ready check, the vote to end, the kick and leaving, who is online and what the front page
 * shows.
 */

import { answerEndGame, expireReadyCheck, leaveLiveGame, markReady, proposeEndGame, refusePlayer, startKick } from '@civ/engine'
import type { EngineError, GameState } from '@civ/engine'
import type { Context } from 'hono'

import type { App } from '../app.js'
import {
  applyToGame, asRecord, authenticateOptionallyWith, authenticateWith, completeOverdueKick, currentPlayer,
  optionalString, withCurrentUsernames,
} from '../context.js'
import type { AppContext, Variables } from '../context.js'
import { sendError } from '../errors.js'
import type { PresencePlace, StoredPlayer } from '../store/types.js'
import { toPublicSummary, winnerDescription } from './games.js'

/** The client sends a heartbeat every two minutes; two missed ones and the player no longer counts as online. */
export const PRESENCE_WINDOW_MS = 300_000

const resolveSeatUsername = (
  state: GameState,
  requested: string,
  account: StoredPlayer | undefined,
): string => {
  if (state.players.some((player) => player.username === requested)) return requested
  if (account === undefined) return requested
  return state.players.find((player) => player.playerId === account.id)?.username ?? requested
}

type Action = (state: GameState) => { ok: true; value: GameState } | { ok: false; error: EngineError }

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
    const targetAccount = await context.repo.findPlayerByUsername(username)
    const playerId = currentPlayer(c).id
    // The history everybody reads must not name the host: a seat freed by its holder stands in their own name
    return applyToGame(context, c, c.req.param('gameId'),
      (state) => refusePlayer(state, {
        playerId,
        username: resolveSeatUsername(state, username, targetAccount),
        at: new Date().toISOString(),
      }),
      undefined, { actor: { id: '', username: 'System' } })
  })

  const rewriteWinnerLogLine = (
    before: GameState,
    result: { ok: true; value: GameState } | { ok: false; error: EngineError },
    winnerAccount: StoredPlayer | undefined,
  ): { ok: true; value: GameState } | { ok: false; error: EngineError } => {
    if (!result.ok || !before.active || result.value.active || winnerAccount === undefined) return result
    const seatWinner = result.value.winner
    if (seatWinner === null || seatWinner === winnerAccount.username) return result
    if (!result.value.players.some((player) => player.playerId === winnerAccount.id && player.username === seatWinner)) {
      return result
    }
    const oldWinnerLine = `System: ${seatWinner} won the game! Congratulations!`
    const newWinnerLine = `System: ${winnerAccount.username} won the game! Congratulations!`
    return {
      ok: true,
      value: {
        ...result.value,
        log: result.value.log.map((entry, index) =>
          index >= before.log.length && entry.publicLog === oldWinnerLine
            ? { ...entry, publicLog: newWinnerLine }
            : entry,
        ),
      },
    }
  }

  const vote = (
    c: Context<{ Variables: Variables }>,
    gameId: string,
    action: Action,
    winnerAccount?: StoredPlayer,
  ): Promise<Response> =>
    applyToGame(
      context,
      c,
      gameId,
      (state) => rewriteWinnerLogLine(state, action(state), winnerAccount),
      undefined,
      {
        skipSaveWhenUnchanged: true,
        after: async ({ before, after }) => {
          if (before.active && !after.active) await context.notifications.gameEnded(after)
        },
        publicDescription: ({ before, after }) => {
          if (!before.active || after.active) return undefined
          const winnerLabel =
            winnerAccount !== undefined &&
            after.winner !== null &&
            after.players.some((player) => player.playerId === winnerAccount.id && player.username === after.winner)
              ? winnerAccount.username
              : (after.winner ?? undefined)
          return winnerDescription(before, after, winnerLabel)
        },
      },
    )

  app.post('/api/games/:gameId/end-vote', auth, async (c) => {
    const winner = optionalString(asRecord(await c.req.json().catch(() => ({}))), 'winner')
    const winnerAccount = winner !== undefined ? await context.repo.findPlayerByUsername(winner) : undefined
    const playerId = currentPlayer(c).id
    return vote(c, c.req.param('gameId'), (state) => {
      const resolvedWinner = winner !== undefined ? resolveSeatUsername(state, winner, winnerAccount) : undefined
      return proposeEndGame(state, { playerId, ...(resolvedWinner !== undefined ? { winner: resolvedWinner } : {}) })
    }, winnerAccount)
  })

  app.post('/api/games/:gameId/end-vote/answer', auth, async (c) => {
    const { agree, winner } = asRecord(await c.req.json().catch(() => ({})))
    if (typeof agree !== 'boolean') return sendError(c, 400, 'BAD_REQUEST', 'agree must be true or false')
    if (winner !== null && typeof winner !== 'string') {
      return sendError(c, 400, 'BAD_REQUEST', 'winner must be the one the proposal names, or null')
    }
    const winnerAccount = typeof winner === 'string' ? await context.repo.findPlayerByUsername(winner) : undefined
    const playerId = currentPlayer(c).id
    return vote(c, c.req.param('gameId'), (state) => answerEndGame(state, {
      playerId,
      agree,
      winner: winner === null ? null : resolveSeatUsername(state, winner, winnerAccount),
    }), winnerAccount)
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
    return applyToGame(context, c, c.req.param('gameId'),
      (state) => leaveLiveGame(state, { playerId, at: new Date().toISOString() }), undefined, {
        after: async ({ before, after }) => {
          if (before.active && !after.active) await context.notifications.gameEnded(after)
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
    const [liveGames, turnBasedGames, usernames] = await Promise.all([
      context.repo.activeLiveGames(),
      context.repo.countActiveTurnBasedGames(),
      context.repo.playerUsernames(),
    ])
    const viewerId = c.get('player')?.id
    return c.json({
      serverNow: now.toISOString(),
      online: presence?.online ?? null,
      inLiveLobby: presence?.inLiveLobby ?? null,
      turnBasedGames,
      liveGames: [...liveGames]
        .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
        .map((game) => toPublicSummary(withCurrentUsernames(game, usernames), viewerId)),
    })
  })
}
