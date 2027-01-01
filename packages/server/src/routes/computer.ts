/** The computer opponent (issue #195): it moves when the page of the person it plays asks it to, one move for each request. */

import { COMPUTER_PLAYER_ID, cancelForComputer, computerCancelOf, computerStep, effortFor, hasComputerSeat } from '@civ/engine'
import type { GameState } from '@civ/engine'

import type { App } from '../app.js'
import { applyToGame, asRecord, authenticateWith, currentPlayer, hydrateGameUsernames } from '../context.js'
import type { AppContext } from '../context.js'
import { sendError } from '../errors.js'

export function registerComputerRoutes(app: App, context: AppContext): void {
  const auth = authenticateWith(context)

  /**
   * Makes the computer's next move and answers with the game as the caller sees it. When the computer has nothing to do, nothing
   * is changed or saved and `rev` stays the same. There is no timer behind the game: nobody has the page open, nobody plays.
   * `failures` is how often this very move has failed. The same position always takes the same work, so a move too heavy for the
   * server to finish would hold the game for ever: each time it failed, less thought goes into it.
   */
  app.post('/api/games/:gameId/computer', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const game = await context.repo.findGame(gameId)
    if (game === undefined) return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    const seat = game.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)
    if (!hasComputerSeat(game) || seat === undefined) return sendError(c, 409, 'NO_COMPUTER', 'Nobody plays the computer in this game')
    if (!game.players.some((player) => player.playerId === currentPlayer(c).id)) {
      return sendError(c, 403, 'NO_ACCESS', 'Only the person playing the computer can ask it to move')
    }
    const { failures } = asRecord(await c.req.json().catch(() => ({})))
    // A cancel card goes back to the saved game from before what it cancels, so that is loaded first
    const cancel = computerCancelOf(game, COMPUTER_PLAYER_ID)
    let baseline: GameState | undefined
    if (cancel !== null) {
      try {
        const saved = (await context.repo.findGameRevision(gameId, cancel.revision))?.state
        baseline = saved === undefined ? undefined : await hydrateGameUsernames(context.repo, saved)
      } catch {
        // Without it the cancellation is refused and given up
      }
    }
    const computer = { id: seat.playerId, username: seat.username }
    if (cancel !== null) {
      // Tried first, to know how to save it. One the game refuses only notes that, with no revision and so no public line:
      // "the computer cancelled" would be untrue, and would tell what it holds
      const refused = !cancelForComputer(game, COMPUTER_PLAYER_ID, cancel, baseline).cancelled
      return applyToGame(
        context,
        c,
        gameId,
        (state) => {
          const now = computerCancelOf(state, COMPUTER_PLAYER_ID)
          // The game changed in between: nothing is done, and the page asks again
          if (now?.command.logId !== cancel.command.logId) return { ok: true, value: state }
          const made = cancelForComputer(state, COMPUTER_PLAYER_ID, now, baseline)
          return { ok: true, value: made.cancelled === refused ? state : made.state }
        },
        undefined,
        refused
          ? { record: false, skipSaveWhenUnchanged: true }
          : { actor: computer, description: 'The computer cancelled', skipSaveWhenUnchanged: true, snapshotRewind: true },
      )
    }
    return applyToGame(
      context,
      c,
      gameId,
      (state) => {
        const effort = effortFor(state.computerLevel, typeof failures === 'number' ? failures : 0)
        const step = computerStep(state, COMPUTER_PLAYER_ID, new Date().toISOString(), undefined, effort)
        if (step.ok) return { ok: true, value: step.value.state }
        // Why it was refused may name what the computer holds: that is for the server's log, and the person sees that nothing happened
        console.error('The computer could not move', gameId, step.error)
        return { ok: true, value: state }
      },
      undefined,
      { actor: computer, description: 'The computer played', skipSaveWhenUnchanged: true },
    )
  })
}
