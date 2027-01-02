/**
 * Putting a figure a Build placed on another square of the same city, while City Management is
 * still open (human, 2026-11-24): a player who regrets the square need not undo the whole build.
 *
 * The build stays as it was (trade paid, marker used up, one city action); only the figure moves,
 * under the placement rules the Build used (`figureSquaresFor`). The build's record follows the
 * figure, so the undo vote on the build's line still removes it from where it stands, and the
 * board history entry of the move belongs to the build (`effect.repositioned`), so the board Undo
 * cannot take the figure back to the old square while the build stays. A public log line says where it went.
 *
 * The same placement serves a figure of the player's that stood on the square of a city founded this turn (human, 2026-12-08):
 * the new city's centre is not a square to stand on, so such a figure is put on a legal square of the city's outskirts, under
 * the same rules, for the rest of the turn while the figure has not moved. It is required (Start of Turn cannot be marked done before it) and logged. The
 * city's record follows the figure, so the board Undo cannot take it back to the centre while the city stays.
 *
 * Buildings, wonders, units and City Walls are not figures and are not moved here.
 */

import { cityFootprintsOf, mapCellOf } from './blockade.js'
import { builtArmyRefusal, hasFoughtWherePut, settleBuiltArmy } from './built-army.js'
import type { BoardPiece } from './board.js'
import { moveFigureWithMovementUnchecked } from './actions/board.js'
import { figureSquaresFor, squareLabel } from './build-options.js'
import type { BuildSquare } from './build-options.js'
import { openCityManagementTurn } from './assisted-core.js'
import { isOwnFigure } from './city-founding.js'
import { countLinesIn } from './assisted-culture.js'
import { appendLog } from './log.js'
import type { EngineError } from './errors.js'
import { figureSpotIn, movementOf } from './movement.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import { findPlayer, hasUserAccess } from './state.js'
import type { BuiltArmyFight, AssistedActionRecord, GameState, Playerhand } from './state.js'
import { turnStatus } from './turn.js'

/** A figure of the viewer's that can be put on another square, with the squares it can go to (its own is not among them). */
export interface RepositionableFigure {
  readonly pieceId: string
  readonly squares: readonly BuildSquare[]
  /**
   * `true` for a figure that stands on the centre of a city founded this turn: it has to be put in the outskirts before Start of
   * Turn is marked done. Absent for a figure a Build placed, which the player may leave where it is.
   */
  readonly required?: boolean
  /** `true` for a figure on or beside a city founded this turn, `false`/absent for one a Build placed: only the wording differs. */
  readonly afterFounding?: boolean
}

export interface RepositionBuiltFigureInput {
  readonly playerId: string
  readonly pieceId: string
  /** The destination map square, zero based from the map's top left corner. */
  readonly column: number
  readonly row: number
  readonly at?: string
}

type PlacedBuildRecord = AssistedActionRecord & {
  readonly effect: Extract<AssistedActionRecord['effect'], { readonly kind: 'build'; readonly pieceId: string }>
}

const refused = (reason: string): EngineError => ({ kind: 'FIGURE_MOVE_ILLEGAL', reason })

/** The newest applied build of this turn that put the piece on the board, and whose figure it was. */
function figureBuildOf(state: GameState, playerId: string, pieceId: string): PlacedBuildRecord | undefined {
  const currentTurn = turnStatus(state).currentTurn
  return [...state.assistedActions].reverse().find((record): record is PlacedBuildRecord => {
    const effect = record.effect
    return (
      record.status === 'applied' &&
      record.playerId === playerId &&
      record.turnNumber === currentTurn &&
      effect.kind === 'build' &&
      'pieceId' in effect &&
      effect.pieceId === pieceId &&
      (effect.item.kind === 'army' || effect.item.kind === 'scout')
    )
  })
}

/**
 * Another applied action of the turn that names the piece (a scout sent to a city, a city founded): it would be left
 * behind. The choices the player submitted count too: Devote to the Arts and Harvest keep the scouts they gather from
 * there, not in their effect.
 */
function laterUseOf(state: GameState, record: AssistedActionRecord, pieceId: string): AssistedActionRecord | undefined {
  const index = state.assistedActions.findIndex((candidate) => candidate.id === record.id)
  return state.assistedActions.find(
    (candidate, at) => at !== index && candidate.status === 'applied' && JSON.stringify([candidate.effect, candidate.selectedInputs]).includes(pieceId),
  )
}

type FoundRecord = AssistedActionRecord & {
  readonly effect: Extract<AssistedActionRecord['effect'], { readonly kind: 'foundCity' }>
}

type Inspected =
  | {
      readonly ok: true
      readonly record: PlacedBuildRecord | FoundRecord
      readonly squares: readonly BuildSquare[]
      /** The square the figure stands on now, and what kind of figure it is. */
      readonly from: { readonly column: number; readonly row: number; readonly label: string }
      readonly figure: 'army' | 'scout'
      readonly required: boolean
      readonly afterFounding: boolean
    }
  | { readonly ok: false; readonly reason: string }

/**
 * The city founded this turn whose centre the figure stands on, or that the figure was already put in the outskirts of from there.
 * For the rest of the turn, not only while Start of Turn is open (a player who has passed it still has the figure on the centre),
 * and only for a figure of theirs other than the one the city was founded with.
 */
function foundingOf(state: GameState, player: Playerhand, piece: BoardPiece): FoundRecord | undefined {
  if (!isOwnFigure(state, player, piece) || (!piece.assetId.endsWith('army') && !piece.assetId.endsWith('scout'))) return undefined
  const currentTurn = turnStatus(state).currentTurn
  const cell = mapCellOf(state.board, piece)
  if (cell === null) return undefined
  return [...state.assistedActions].reverse().find((record): record is FoundRecord => {
    const effect = record.effect
    if (record.status !== 'applied' || record.playerId !== player.playerId || record.turnNumber !== currentTurn || effect.kind !== 'foundCity') {
      return false
    }
    if (effect.figure.id === piece.id) return false
    const city = state.board.pieces.find((candidate) => candidate.id === effect.cityPieceId)
    // The city still on the square it was founded on. Not on the exact spot: a piece nudged within its square by hand is still there
    const cityCell = city === undefined ? null : mapCellOf(state.board, city)
    if (cityCell === null || cityCell.column !== effect.square.column || cityCell.row !== effect.square.row) return false
    // On the centre, or still on the square it was last put on: a figure that has left it travelled by Movement and is not ours to move
    return (
      (cell.column === effect.square.column && cell.row === effect.square.row) ||
      effect.placed?.some((move) => move.pieceId === piece.id && move.column === cell.column && move.row === cell.row) === true
    )
  })
}

function inspect(state: GameState, player: Playerhand, pieceId: string): Inspected {
  const fail = (reason: string): Inspected => ({ ok: false, reason })
  const piece = state.board.pieces.find((candidate) => candidate.id === pieceId)
  if (piece === undefined) return fail('That figure is not on the board.')
  const cell = mapCellOf(state.board, piece)
  if (hasFoughtWherePut(state, pieceId, turnStatus(state).currentTurn)) {
    return fail(`${piece.label} has fought where it was put, so it stays there.`)
  }
  // Without the figure itself, so its own square is not full because of it
  const without: GameState = { ...state, board: { ...state.board, pieces: state.board.pieces.filter((candidate) => candidate.id !== pieceId) } }

  const founding = foundingOf(state, player, piece)
  if (founding !== undefined && cell !== null) {
    const effect = founding.effect
    // Start of Turn can be reopened after Movement: a figure that has moved this turn is not put back by this placement
    if (movementOf(piece, turnStatus(state).currentTurn) !== null) {
      return fail(`${piece.label} has moved this turn, so it cannot be put on another square this way.`)
    }
    const figure = piece.assetId.endsWith('scout') ? 'scout' : 'army'
    // Only the new city's own outskirts: with Navy `figureSquaresFor` also offers the outskirts of other cities with a Shipyard, which
    // is for an army built by a city action, not for an army already on the map
    const outskirts = cityFootprintsOf(state, player.color?.toLowerCase() ?? '').find((footprint) => footprint.piece.id === effect.cityPieceId)?.outskirts ?? []
    const squares = figureSquaresFor(without, player, effect.cityPieceId, figure).filter(
      (square) =>
        (square.column !== cell.column || square.row !== cell.row) &&
        outskirts.some((candidate) => candidate.column === square.column && candidate.row === square.row),
    )
    const onCentre = cell.column === effect.square.column && cell.row === effect.square.row
    return { ok: true, record: founding, squares, from: { column: cell.column, row: cell.row, label: squareLabel(cell) }, figure, required: onCentre, afterFounding: true }
  }

  const record = figureBuildOf(state, player.playerId, pieceId)
  if (record === undefined) {
    return fail(`${piece.label} was not built by you this turn, and no city was founded under it, so it cannot be put on another square this way.`)
  }
  if (openCityManagementTurn(state, player) === undefined) {
    return fail('City Management is over, so the figure stays where the build put it.')
  }
  const effect = record.effect
  const turn = turnStatus(state).currentTurn
  if (movementOf(piece, turn) !== null) return fail(`${piece.label} has moved this turn, so it cannot be put on another square this way.`)
  if (cell === null || cell.column !== effect.square.column || cell.row !== effect.square.row) {
    return fail(`${piece.label} has left ${effect.square.label}. Move it back first.`)
  }
  const later = laterUseOf(state, record, pieceId)
  if (later !== undefined) {
    return fail(`${piece.label} was used after it was built (${later.kind}). Undo that first.`)
  }
  const kind = effect.item.kind === 'scout' ? 'scout' : 'army'
  const squares = figureSquaresFor(without, player, effect.cityPieceId, kind).filter(
    (square) => square.column !== effect.square.column || square.row !== effect.square.row,
  )
  return { ok: true, record, squares, from: effect.square, figure: kind, required: false, afterFounding: false }
}

/** Own figures on the centre of a city founded this turn, and the ones already put in its outskirts, as piece ids. */
function foundingFigureIds(state: GameState, player: Playerhand): readonly string[] {
  const currentTurn = turnStatus(state).currentTurn
  const ids = new Set<string>()
  for (const record of state.assistedActions) {
    const effect = record.effect
    if (record.status !== 'applied' || record.playerId !== player.playerId || record.turnNumber !== currentTurn || effect.kind !== 'foundCity') continue
    for (const move of effect.placed ?? []) ids.add(move.pieceId)
    for (const piece of state.board.pieces) {
      const cell = piece.category === 'figure' ? mapCellOf(state.board, piece) : null
      if (cell !== null && cell.column === effect.square.column && cell.row === effect.square.row) ids.add(piece.id)
    }
  }
  return [...ids]
}

/**
 * The viewer's figures that can be put on another square now, each with the squares it can be put on: the ones a Build placed
 * in the open City Management, and the ones standing on the centre of a city founded in the open Start of Turn. Own view only.
 */
export function repositionableFiguresOf(state: GameState, player: Playerhand): readonly RepositionableFigure[] {
  const currentTurn = turnStatus(state).currentTurn
  const ids = new Set<string>(foundingFigureIds(state, player))
  if (openCityManagementTurn(state, player) !== undefined) {
    for (const record of state.assistedActions) {
      const effect = record.effect
      if (
        record.status === 'applied' &&
        record.playerId === player.playerId &&
        record.turnNumber === currentTurn &&
        effect.kind === 'build' &&
        'pieceId' in effect &&
        (effect.item.kind === 'army' || effect.item.kind === 'scout')
      ) {
        ids.add(effect.pieceId)
      }
    }
  }
  return [...ids].flatMap((pieceId) => {
    const found = inspect(state, player, pieceId)
    return found.ok
      ? [{ pieceId, squares: found.squares, ...(found.required ? { required: true } : {}), ...(found.afterFounding ? { afterFounding: true } : {}) }]
      : []
  })
}

/**
 * The sentence that keeps Start of Turn open: a figure of the player's stands on the centre of a city founded this turn and a
 * square of the outskirts could take it. `undefined` when there is none (a figure no square can take does not block).
 */
export function figuresToPlaceGateOf(state: GameState, player: Playerhand): string | undefined {
  const waiting = repositionableFiguresOf(state, player).filter((entry) => entry.required === true && entry.squares.length > 0)
  if (waiting.length === 0) return undefined
  const labels = waiting.map((entry) => state.board.pieces.find((piece) => piece.id === entry.pieceId)?.label ?? 'a figure')
  return `Put your figure on a square next to the new city before Start of Turn can be marked done: ${labels.join(', ')}. Select it on the board and tap a blue square.`
}

/**
 * Puts a figure the owner's open build placed on another legal square of that city. Free: nothing is paid
 * or refunded, and the figure keeps its full movement for the Movement phase. One board history entry.
 */
export function repositionBuiltFigure(state: GameState, input: RepositionBuiltFigureInput): Result<GameState, EngineError> {
  if (!hasUserAccess(state, input.playerId)) return err({ kind: 'NO_ACCESS', playerId: input.playerId })
  const player = findPlayer(state, input.playerId)
  if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId: input.playerId })
  const piece = state.board.pieces.find((candidate) => candidate.id === input.pieceId)
  if (piece === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })

  const found = inspect(state, player, input.pieceId)
  if (!found.ok) return err(refused(found.reason))
  const { record, squares, from, figure, required } = found

  if (!Number.isInteger(input.column) || !Number.isInteger(input.row)) return err(refused('Pick a square on the map.'))
  const target = squares.find((square) => square.column === input.column && square.row === input.row)
  if (target === undefined) {
    const label = input.column >= 0 && input.column < 1000 && input.row >= 0 && input.row < 1000 ? squareLabel(input) : 'That square'
    return err(
      refused(
        input.column === from.column && input.row === from.row
          ? `${piece.label} already stands on ${label}.`
          : `${label} is not a legal square for ${piece.label} here: it must be one of the squares ${required || record.effect.kind === 'foundCity' ? 'around the new city' : 'the build offered for this city'}.`,
      ),
    )
  }

  const fighting = figure === 'army' ? builtArmyRefusal(state, input.playerId, target) : undefined
  if (fighting !== undefined) return err(refused(fighting))

  const [spotX, spotY] = figureSpotIn(state.board, target, piece)
  const moved = moveFigureWithMovementUnchecked(state, {
    playerId: input.playerId,
    pieceId: piece.id,
    x: spotX,
    y: spotY,
    movementFrom: null,
    movementTo: null,
    description:
      record.effect.kind === 'foundCity'
        ? `put ${piece.label} on ${target.label} instead of ${from.label}, next to the new city (no movement used)` +
          (target.note === undefined ? '' : `. ${target.note}`)
        : `put ${piece.label} on ${target.label} instead of ${from.label}, still in City Management (no movement used)` +
          (target.note === undefined ? '' : `. ${target.note}`),
    ...(input.at === undefined ? {} : { at: input.at }),
  })
  const entry = moved?.board.history.at(-1)
  const placed = moved?.board.pieces.find((candidate) => candidate.id === piece.id)
  if (moved === undefined || entry === undefined || placed === undefined) {
    return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  }
  const landed = mapCellOf(moved.board, placed)
  if (landed === null || landed.column !== target.column || landed.row !== target.row) {
    return err(refused(`${piece.label} could not be put on ${target.label}.`))
  }
  // A public line, so the log says where the figure went and not only where the build put it
  const logged = countLinesIn(
    appendLog(moved, {
      username: player.username,
      playerId: player.playerId,
      publicLog:
        `${player.username} moved the ${figure} from ${from.label} to ${target.label}` +
        (record.effect.kind === 'foundCity' ? ', next to the city founded on its square' : '') +
        (target.note === undefined ? '' : `. ${target.note}`),
      privateLog: '',
      createdAt: input.at ?? null,
    }),
    [entry.id],
  )
  const recorded: GameState = {
    ...logged,
    assistedActions: logged.assistedActions.map((candidate) => {
      if (candidate.id !== record.id) return candidate
      const effect = candidate.effect
      if (effect.kind === 'foundCity') {
        // The city's record follows the figure: the board Undo cannot take it back to the centre
        const earlier = effect.placed?.find((move) => move.pieceId === piece.id)
        const rest = (effect.placed ?? []).filter((move) => move.pieceId !== piece.id)
        return { ...candidate, effect: { ...effect, placed: [...rest, { pieceId: piece.id, historyIds: [...(earlier?.historyIds ?? []), entry.id], column: target.column, row: target.row }] } }
      }
      if (effect.kind !== 'build' || !('square' in effect) || !('position' in effect)) return candidate
      return {
        ...candidate,
        effect: {
          ...effect,
          square: { column: target.column, row: target.row, label: target.label },
          position: { x: placed.x, y: placed.y },
          repositioned: [...(effect.repositioned ?? []), entry.id],
        },
      }
    }),
  }
  if (figure !== 'army') return ok(recorded)
  const settled = settleBuiltArmy(recorded, { playerId: input.playerId, pieceId: piece.id, historyId: entry.id, ...(input.at === undefined ? {} : { at: input.at }) })
  const { fought } = settled
  if (fought === undefined) return ok(settled.state)
  return ok({
    ...settled.state,
    assistedActions: settled.state.assistedActions.map((candidate) =>
      candidate.id === record.id && (candidate.effect.kind === 'build' || candidate.effect.kind === 'foundCity')
        // Added, not replaced: a city's record covers every figure that stood on its square
        ? { ...candidate, effect: { ...candidate.effect, fought: [...((candidate.effect as { readonly fought?: readonly BuiltArmyFight[] }).fought ?? []), fought] } as typeof candidate.effect }
        : candidate),
  })
}
