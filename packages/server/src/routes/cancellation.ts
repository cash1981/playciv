import { answerLaterUndo, applyCancellation, cancellationBaselineRevision, laterUndoBaselineRevision } from '@civ/engine'
import type { CancellationCommand, GameState } from '@civ/engine'
import type { Hono } from 'hono'
import { applyToGame, asRecord, authenticateWith, currentPlayer, hydrateGameUsernames, optionalNumber, requireString } from '../context.js'
import type { AppContext, Variables } from '../context.js'
import { sendError } from '../errors.js'

const ID = /^[A-Za-z0-9_-]{1,128}$/
const PAYMENT_ID = /^[A-Za-z0-9._:-]{1,64}$/

/** `{ logId, itemId }` for a card, or `{ logId, tech, payment }` for a tech paid with a Spy; the reason when it is neither. */
function parseCommand(body: Record<string, unknown>): CancellationCommand | string {
  const logId = requireString(body, 'logId')
  if (logId === undefined) return 'logId is required'
  const tech = body['tech']
  if (tech === undefined) {
    const itemId = requireString(body, 'itemId')
    return itemId === undefined || body['payment'] !== undefined ? 'logId and itemId are required' : { logId, itemId }
  }
  const payment = body['payment']
  if (typeof tech !== 'string' || tech.length === 0 || tech.length > 30 || body['itemId'] !== undefined) return 'tech must be a short text, and not be sent with itemId'
  if (typeof payment !== 'object' || payment === null || Array.isArray(payment)) return 'payment must name the Spy: resource, kind and id'
  // `giftTo`: the player who receives the coin token when A Gift from Afar is the Spy (a card only)
  const { resource, kind, id, giftTo, second, ...extra } = payment as Record<string, unknown>
  if (
    Object.keys(extra).length > 0 || resource !== 'Spy' ||
    (kind !== 'hut' && kind !== 'village' && kind !== 'piece' && kind !== 'card' && kind !== 'kremlin') ||
    typeof id !== 'string' || !PAYMENT_ID.test(id) ||
    (giftTo !== undefined && (kind !== 'card' || typeof giftTo !== 'string' || !PAYMENT_ID.test(giftTo))) ||
    // The Kremlin pays the Spy with two resources: `second` is the other one, and only that kind has it
    (kind === 'kremlin' ? typeof second !== 'string' || !PAYMENT_ID.test(second) || second === id : second !== undefined)
  ) return 'payment needs resource Spy, a kind (hut, village, piece, card or kremlin), a valid id, for a card an optional giftTo player id and for kremlin a second id'
  return { logId, tech, payment: { resource, kind, id, ...(typeof giftTo === 'string' ? { giftTo } : {}), ...(typeof second === 'string' ? { second } : {}) } }
}

/**
 * Cancels an action, or undoes the latest cancellation, with one of the caller's cards. It takes effect at
 * once. Body: `{ logId, itemId, rev, requestId }`; `logId` is the action's log line, or the latest
 * cancellation's. Writing, Civil Service and Mass Media send `tech` and `payment` (the Spy) in place of `itemId`.
 */
export function registerCancellationRoutes(app: Hono<{ Variables: Variables }>, context: AppContext): void {
  const auth = authenticateWith(context)
  app.post('/api/games/:gameId/cancellations', auth, async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const requestId = requireString(body, 'requestId')
    const rev = optionalNumber(body, 'rev')
    if (requestId === undefined || !ID.test(requestId) || rev === undefined || !Number.isInteger(rev) || rev < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'requestId and a non-negative integer rev are required')
    }
    const command = parseCommand(body)
    if (typeof command === 'string') return sendError(c, 400, 'BAD_REQUEST', command)
    const { logId } = command
    const gameId = c.req.param('gameId')
    const game = await context.repo.findGame(gameId)
    if (game === undefined) return sendError(c, 404, 'GAME_NOT_FOUND', 'Game not found')
    const playerId = currentPlayer(c).id

    if (game.cancellations?.requests.some((r) => r.id === requestId)) {
      return applyToGame(context, c, gameId, (state) => applyCancellation(state, { playerId, requestId, command }), rev,
        { skipSaveWhenUnchanged: true, allowIdempotentRetry: true, snapshotRewind: true })
    }
    let record = game.assistedActions.find((r) => r.logId === logId)
    // Legacy actions can be adopted only when the exact preceding revision exists.
    // A missing rev (e.g. old unrecorded edits) is not replaced by an older log prefix.
    if (record !== undefined && record.beforeRevision === undefined) {
      const original = (await context.repo.listGameRevisionSummaries(gameId)).find((r) => r.logIds.includes(logId))
      if (original !== undefined) record = { ...record, beforeRevision: original.revision - 1 }
    }
    const adopted: GameState = record === undefined ? game : {
      ...game, assistedActions: game.assistedActions.map((r) => r.id === record?.id ? record : r),
    }
    // No heuristic based on the primary log: an action may have written several lines.
    const baselineRevision = cancellationBaselineRevision(adopted, logId)
    let baseline: GameState | undefined
    if (baselineRevision !== undefined) {
      try {
        const saved = (await context.repo.findGameRevision(gameId, baselineRevision))?.state
        // A state saved before a rename would bring the old names back
        baseline = saved === undefined ? undefined : await hydrateGameUsernames(context.repo, saved)
      } catch {
        return sendError(c, 409, 'CONFLICT', 'Saved history could not be restored. Nothing was changed.')
      }
    }
    return applyToGame(context, c, gameId,
      (state) => applyCancellation(record === undefined ? state : {
        ...state, assistedActions: state.assistedActions.map((r) => r.id === record?.id ? record : r),
      }, { playerId, requestId, command }, baseline), rev,
      { description: 'Cancellation', skipSaveWhenUnchanged: true, allowIdempotentRetry: true, snapshotRewind: true })
  })

  /**
   * The owner of a cancelled action answers whether what was played after it is undone too. Body: `{ undo, rev, requestId }`.
   * "Undo" rewinds to before the action, so the exact saved game is loaded; "keep" only closes the question.
   */
  app.post('/api/games/:gameId/cancellations/answer', auth, async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const requestId = requireString(body, 'requestId')
    const rev = optionalNumber(body, 'rev')
    const undo = body['undo']
    if (requestId === undefined || !ID.test(requestId) || rev === undefined || !Number.isInteger(rev) || rev < 0 || typeof undo !== 'boolean') {
      return sendError(c, 400, 'BAD_REQUEST', 'requestId, a boolean undo and a non-negative integer rev are required')
    }
    const gameId = c.req.param('gameId')
    const game = await context.repo.findGame(gameId)
    if (game === undefined) return sendError(c, 404, 'GAME_NOT_FOUND', 'Game not found')
    const playerId = currentPlayer(c).id
    let baseline: GameState | undefined
    const baselineRevision = undo ? laterUndoBaselineRevision(game) : undefined
    if (baselineRevision !== undefined) {
      try {
        const saved = (await context.repo.findGameRevision(gameId, baselineRevision))?.state
        // A state saved before a rename would bring the old names back
        baseline = saved === undefined ? undefined : await hydrateGameUsernames(context.repo, saved)
      } catch {
        return sendError(c, 409, 'CONFLICT', 'Saved history could not be restored. Nothing was changed.')
      }
    }
    return applyToGame(context, c, gameId, (state) => answerLaterUndo(state, { playerId, requestId, undo }, baseline), rev,
      { description: undo ? 'Cancellation: undo what was played after it' : 'Cancellation: keep what was played after it',
        skipSaveWhenUnchanged: true, allowIdempotentRetry: true, snapshotRewind: undo })
  })
}
