/**
 * The board.
 *
 * Java had no counterpart — the board was a Google slide behind
 * `GameResource.addMapLink`, so these routes are new.
 *
 * Every change carries a timestamp supplied here rather than in the engine,
 * which stays pure.
 */

import {
  BOARD_ASSETS,
  PYRAMIDS_ASSET_ID,
  anarchyForLostPyramids,
  announceManualBoardChange,
  bringToFront,
  movePiece,
  placePiece,
  redoLastBoardChange,
  removePiece,
  repositionBuiltFigure,
  rotatePiece,
  setCityProductionOverride,
  setWonderOwner,
  takeBackOpenBuild,
  sendToBack,
  beginExploration,
  travelFigureCollecting,
  chooseTile,
  travelGroup,
  undoBoardChange,
} from '@civ/engine'

import type { App } from '../app.js'
import type { EngineError, GameState, Result } from '@civ/engine'
import type { AppContext } from '../context.js'
import {
  applyToGame,
  asRecord,
  authenticateOptionallyWith,
  authenticateWith,
  currentPlayer,
  optionalBoolean,
  optionalNumber,
  readGame,
  requireString,
} from '../context.js'
import { sendError } from '../errors.js'

const ROTATIONS = [0, 90, 180, 270]

export function registerBoardRoutes(app: App, context: AppContext): void {
  const auth = authenticateWith(context)
  const optionalAuth = authenticateOptionallyWith(context)

  const now = (): string => new Date().toISOString()

  /** Writes the public log line for a hand-made change that succeeded (#406); an error passes through. */
  const logged = (
    before: GameState,
    result: Result<GameState, EngineError>,
    actorId: string,
  ): Result<GameState, EngineError> =>
    result.ok ? { ok: true, value: announceManualBoardChange(before, result.value, actorId, now()) } : result

  /**
   * The catalogue of piece types. The client builds its palette from this so it
   * never has to know the file names on disk. Not game-specific and not
   * secret, so a spectator's board view (issue #81) can load it too.
   */
  app.get('/api/board/assets', optionalAuth, async (c) => c.json(BOARD_ASSETS))

  app.get('/api/games/:gameId/board', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    return readGame(context, c, gameId, (state) => state.board)
  })

  app.post('/api/games/:gameId/board/pieces', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))

    const assetId = requireString(body, 'assetId')
    const x = optionalNumber(body, 'x')
    const y = optionalNumber(body, 'y')

    if (assetId === undefined || x === undefined || y === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'assetId, x and y are required')
    }

    return applyToGame(context, c, gameId, (state) =>
      logged(state, placePiece(state, { playerId: currentPlayer(c).id, assetId, x, y, at: now() }), currentPlayer(c).id),
    )
  })

  app.post('/api/games/:gameId/board/pieces/:pieceId/move', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    const body = asRecord(await c.req.json().catch(() => ({})))

    const x = optionalNumber(body, 'x')
    const y = optionalNumber(body, 'y')
    if (x === undefined || y === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'x and y are required')
    }
    const snap = optionalBoolean(body, 'snap')

    return applyToGame(context, c, gameId, (state) =>
      logged(
        state,
        movePiece(state, {
          playerId: currentPlayer(c).id,
          pieceId,
          x,
          y,
          at: now(),
          ...(snap !== undefined ? { snap } : {}),
        }),
        currentPlayer(c).id,
      ),
    )
  })

  app.post('/api/games/:gameId/board/pieces/:pieceId/travel', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    const body = asRecord(await c.req.json().catch(() => ({})))

    const column = optionalNumber(body, 'column')
    const row = optionalNumber(body, 'row')
    if (column === undefined || row === undefined || !Number.isInteger(column) || !Number.isInteger(row)) {
      return sendError(c, 400, 'BAD_REQUEST', 'column and row are required whole numbers')
    }
    const disband = optionalBoolean(body, 'disband')
    const rawRoute = body['route']
    let route: { column: number; row: number }[] | undefined
    if (rawRoute !== undefined) {
      const squares = Array.isArray(rawRoute) ? rawRoute.map(asRecord) : undefined
      const parsed = squares?.map((square) => ({ column: optionalNumber(square, 'column'), row: optionalNumber(square, 'row') }))
      if (
        parsed === undefined ||
        !parsed.every(
          (square): square is { column: number; row: number } =>
            Number.isInteger(square.column) && Number.isInteger(square.row),
        )
      ) {
        return sendError(c, 400, 'BAD_REQUEST', 'route must be a list of squares with whole number column and row')
      }
      route = parsed
    }
    const collectToken = optionalBoolean(body, 'collectToken')
    const fightVillage = optionalBoolean(body, 'fightVillage')
    const sacrifice = optionalBoolean(body, 'sacrifice')

    return applyToGame(context, c, gameId, (state) =>
      travelFigureCollecting(state, {
        playerId: currentPlayer(c).id,
        pieceId,
        column,
        row,
        ...(route === undefined ? {} : { route }),
        ...(disband === true ? { disband } : {}),
        ...(collectToken === true ? { collectToken } : {}),
        ...(fightVillage === true ? { fightVillage } : {}),
        ...(sacrifice === true ? { sacrifice } : {}),
        at: now(),
      }),
    )
  })

  /**
   * Moves figures standing on one square along one route (all or nothing), each charged as a single travel would
   * be. Body: `{ pieceIds, column, row, route }`.
   */
  app.post('/api/games/:gameId/board/travel-group', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const column = optionalNumber(body, 'column')
    const row = optionalNumber(body, 'row')
    if (column === undefined || row === undefined || !Number.isInteger(column) || !Number.isInteger(row)) {
      return sendError(c, 400, 'BAD_REQUEST', 'column and row are required whole numbers')
    }
    const rawIds = body['pieceIds']
    if (!Array.isArray(rawIds) || rawIds.length < 2 || !rawIds.every((id): id is string => typeof id === 'string')) {
      return sendError(c, 400, 'BAD_REQUEST', 'pieceIds must list at least two figures')
    }
    const rawRoute = body['route']
    const squares = Array.isArray(rawRoute) ? rawRoute.map(asRecord) : undefined
    const route = squares?.map((square) => ({ column: optionalNumber(square, 'column'), row: optionalNumber(square, 'row') }))
    if (
      route === undefined ||
      !route.every(
        (square): square is { column: number; row: number } => Number.isInteger(square.column) && Number.isInteger(square.row),
      )
    ) {
      return sendError(c, 400, 'BAD_REQUEST', 'route must be a list of squares with whole number column and row')
    }
    const disband = optionalBoolean(body, 'disband')
    const collectToken = optionalBoolean(body, 'collectToken')
    const fightVillage = optionalBoolean(body, 'fightVillage')
    return applyToGame(context, c, gameId, (state) =>
      travelGroup(state, {
        playerId: currentPlayer(c).id,
        pieceIds: rawIds,
        column,
        row,
        route,
        ...(disband === true ? { disband } : {}),
        ...(collectToken === true ? { collectToken } : {}),
        ...(fightVillage === true ? { fightVillage } : {}),
        at: now(),
      }),
    )
  })

  /** The same figures uncover the fog next to their square together: one tile, 1 movement of one of them. Body: `{ pieceIds, column, row }`. */
  app.post('/api/games/:gameId/board/explore-group', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const column = optionalNumber(body, 'column')
    const row = optionalNumber(body, 'row')
    if (column === undefined || row === undefined || !Number.isInteger(column) || !Number.isInteger(row)) {
      return sendError(c, 400, 'BAD_REQUEST', 'column and row are required whole numbers')
    }
    const rawIds = body['pieceIds']
    if (!Array.isArray(rawIds) || rawIds.length < 2 || !rawIds.every((id): id is string => typeof id === 'string')) {
      return sendError(c, 400, 'BAD_REQUEST', 'pieceIds must list at least two figures')
    }
    return applyToGame(context, c, gameId, (state) =>
      beginExploration(state, { playerId: currentPlayer(c).id, pieceIds: rawIds, column, row, at: now() }),
    )
  })

  /**
   * Puts a figure that the owner's Build placed this City Management on another legal square of that
   * city, without undoing the build. Body: `{ column, row }`.
   */
  app.post('/api/games/:gameId/board/pieces/:pieceId/reposition', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    const body = asRecord(await c.req.json().catch(() => ({})))

    const column = optionalNumber(body, 'column')
    const row = optionalNumber(body, 'row')
    if (column === undefined || row === undefined || !Number.isInteger(column) || !Number.isInteger(row)) {
      return sendError(c, 400, 'BAD_REQUEST', 'column and row are required whole numbers')
    }

    return applyToGame(context, c, gameId, (state) =>
      repositionBuiltFigure(state, { playerId: currentPlayer(c).id, pieceId, column, row, at: now() }),
    )
  })

  app.post('/api/games/:gameId/board/tile-choice', auth, async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const choice = body['choice']
    const offerId = optionalNumber(body, 'offerId')
    if (offerId === undefined || !Number.isInteger(offerId)) return sendError(c, 400, 'BAD_REQUEST', 'Missing tile offer.')
    if (choice !== 0 && choice !== 1) return sendError(c, 400, 'BAD_REQUEST', 'Choose tile 0 or 1.')
    return applyToGame(context, c, c.req.param('gameId'), state =>
      chooseTile(state, currentPlayer(c).id, offerId, choice, now()))
  })

  app.post('/api/games/:gameId/board/pieces/:pieceId/explore', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    const body = asRecord(await c.req.json().catch(() => ({})))

    const column = optionalNumber(body, 'column')
    const row = optionalNumber(body, 'row')
    if (column === undefined || row === undefined || !Number.isInteger(column) || !Number.isInteger(row)) {
      return sendError(c, 400, 'BAD_REQUEST', 'column and row are required whole numbers')
    }

    return applyToGame(context, c, gameId, (state) =>
      beginExploration(state, {
        playerId: currentPlayer(c).id,
        pieceIds: [pieceId],
        column,
        row,
        at: now(),
      }),
    )
  })

  app.post('/api/games/:gameId/board/pieces/:pieceId/owner', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const ownerId = body['ownerId'] === null ? null : requireString(body, 'ownerId')
    if (ownerId === undefined) return sendError(c, 400, 'BAD_REQUEST', 'ownerId is required')
    const actor = currentPlayer(c)
    return applyToGame(context, c, gameId, (state) => {
      const changed = setWonderOwner(state, {
        playerId: actor.id,
        pieceId,
        ownerId,
        ...(body['disable'] === true ? { disable: true } : {}),
        at: now(),
      })
      if (!changed.ok) return changed

      const wonder = state.board.pieces.find((piece) => piece.id === pieceId)
      if (wonder?.category !== 'wonder') return changed

      // Disabling the Pyramids may put their owner in Anarchy (unofficial ruling 236). The board Undo cannot give the
      // government back, so it stops before the disable; assigning the owner again is the way back
      const lost = body['disable'] === true && wonder.assetId === PYRAMIDS_ASSET_ID && wonder.ownerId != null
        ? anarchyForLostPyramids(changed.value, wonder.ownerId)
        : { state: changed.value, note: '' }
      const locked = lost.loss === undefined ? lost.state
        : { ...lost.state, board: { ...lost.state.board, redo: [], undoFloor: lost.state.board.history.length } }
      const publicLog = body['disable'] === true
        ? `${wonder.label} wonder is disabled${lost.note}`
        : ownerId === null
          ? undefined
          : `Wonder ${wonder.label} is assigned to ${state.players.find((player) => player.playerId === ownerId)?.username ?? ownerId}`
      return {
        ok: true,
        value: announceManualBoardChange(state, locked, actor.id, now(), ...(publicLog === undefined ? [] : [publicLog])),
      }
    })
  })

  /**
   * The production the players typed in for a city. Body: `{ production, rev? }`,
   * where `production` is a whole number or `null` to go back to the estimate.
   */
  app.post('/api/games/:gameId/board/pieces/:pieceId/production', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const production = body['production']
    if (production !== null && (typeof production !== 'number' || !Number.isFinite(production))) {
      return sendError(c, 400, 'BAD_REQUEST', 'production must be a number or null')
    }
    const clientRev = optionalNumber(body, 'rev')
    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        logged(
          state,
          setCityProductionOverride(state, { playerId: currentPlayer(c).id, pieceId, value: production, at: now() }),
          currentPlayer(c).id,
        ),
      clientRev,
      { skipSaveWhenUnchanged: true },
    )
  })

  app.post('/api/games/:gameId/board/pieces/:pieceId/front', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    return applyToGame(context, c, gameId, (state) =>
      bringToFront(state, { playerId: currentPlayer(c).id, pieceId, at: now() }),
    )
  })

  app.post('/api/games/:gameId/board/pieces/:pieceId/back', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    return applyToGame(context, c, gameId, (state) =>
      sendToBack(state, { playerId: currentPlayer(c).id, pieceId, at: now() }),
    )
  })

  /** Without `rotation` in the body the piece turns a quarter step clockwise. */
  app.post('/api/games/:gameId/board/pieces/:pieceId/rotate', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    const requested = optionalNumber(asRecord(await c.req.json().catch(() => ({}))), 'rotation')

    if (requested !== undefined && !ROTATIONS.includes(requested)) {
      return sendError(c, 400, 'BAD_REQUEST', 'rotation must be 0, 90, 180 or 270')
    }

    return applyToGame(context, c, gameId, (state) =>
      logged(
        state,
        rotatePiece(state, {
          playerId: currentPlayer(c).id,
          pieceId,
          at: now(),
          ...(requested !== undefined ? { rotation: requested as 0 | 90 | 180 | 270 } : {}),
        }),
        currentPlayer(c).id,
      ),
    )
  })

  app.post('/api/games/:gameId/board/pieces/:pieceId/remove', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const pieceId = c.req.param('pieceId')
    // A piece the player's own build put on the board, removed before they press End turn
    // for City Management, takes the whole build back (trade, marker, a System line). Any
    // other removal, and every one after End turn, is a plain removal.
    return applyToGame(context, c, gameId, (state) => {
      const playerId = currentPlayer(c).id
      const at = now()
      return takeBackOpenBuild(state, { playerId, pieceId, at }) ?? logged(state, removePiece(state, { playerId, pieceId, at }), playerId)
    })
  })

  /**
   * Takes back the current player's own last board change, inside the phase it was made in. A simple change leaves no
   * trace in the log. One that would write to it (a draw, a collected token, a group move) is refused with
   * `BOARD_UNDO_LOGGED` until the body says `{ confirm: true }` (#406).
   */
  app.post('/api/games/:gameId/board/undo', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const confirmed = asRecord(await c.req.json().catch(() => ({})))['confirm'] === true
    return applyToGame(context, c, gameId, (state) =>
      undoBoardChange(state, currentPlayer(c).id, { requireConfirmation: !confirmed }),
    )
  })

  /** Brings back the single most recently undone board change. */
  app.post('/api/games/:gameId/board/redo', auth, async (c) => {
    const gameId = c.req.param('gameId')
    return applyToGame(context, c, gameId, (state) =>
      redoLastBoardChange(state, currentPlayer(c).id),
    )
  })

  /**
   * The list of changes, newest last. The client uses it both to show what the
   * others did and to step through the game.
   */
  app.get('/api/games/:gameId/board/history', auth, async (c) => {
    const gameId = c.req.param('gameId')
    return readGame(context, c, gameId, (state) => state.board.history)
  })
}
