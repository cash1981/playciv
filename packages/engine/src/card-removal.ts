/**
 * Taking pieces off the board for a card and putting them back: the figures a Defection kills and the buildings
 * Sabotage, Catastrophe and Disaster destroy. Each piece leaves as a board entry of its own, and the record keeps the
 * piece, its place in the stack and the entry, so an undo vote, or a cancel card that rewinds the game, gives it back.
 */

import { restoreSupplyBlock } from './assisted-core.js'
import { cityCenterCells, mapCellOf } from './blockade.js'
import { findPiece, squareOf } from './board.js'
import type { BoardPiece } from './board.js'
import { putPieceBackKeepingSheet, removePieceKeepingSheet } from './actions/board.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { GameState } from './state.js'

/** A piece a card took off the board, as kept on the record of the card. */
export interface RemovedPiece {
  readonly piece: BoardPiece
  readonly index: number
  readonly historyId: string
  /** The piece that lay just above it in the stack, `null` when it was on top: the undo puts it back below that piece, wherever the stack has moved to. */
  readonly above?: string | null
  /** A building's square-mates when it was taken off: the other buildings, wonders, cities and city-states on the same square, which the undo must not take for a newcomer. */
  readonly sharedWith?: readonly string[]
}

/** The buildings, wonders, city-states and cities on the square of `piece`, other than the piece itself. */
function squareMatesOf(state: GameState, piece: BoardPiece): readonly BoardPiece[] {
  const where = mapCellOf(state.board, piece)
  if (where === null) return []
  return state.board.pieces.filter((other) => {
    if (other.id === piece.id) return false
    if (other.category === 'city') return (cityCenterCells(state.board, other) ?? []).some((cell) => cell.column === where.column && cell.row === where.row)
    if (other.category !== 'building' && other.category !== 'wonder' && other.category !== 'citystate') return false
    const cell = mapCellOf(state.board, other)
    return cell !== null && cell.column === where.column && cell.row === where.row
  })
}

/** Takes the pieces off the board one by one. `Err` is a sentence for the player; nothing is changed then. */
export function takeOffBoard(
  state: GameState,
  playerId: string,
  pieceIds: readonly string[],
  at: string | undefined,
  noun = 'pieces',
): Result<{ readonly state: GameState; readonly removed: readonly RemovedPiece[] }, string> {
  let working = state
  const removed: RemovedPiece[] = []
  for (const pieceId of pieceIds) {
    const piece = findPiece(working.board, pieceId)
    if (piece === undefined) return err(`One of those ${noun} is no longer on the board.`)
    const sharedWith = piece.category === 'building' ? squareMatesOf(working, piece).map((other) => other.id) : []
    const taken = removePieceKeepingSheet(working, { playerId, pieceId, ...(at === undefined ? {} : { at }) })
    if (taken === undefined) return err(`One of those ${noun} could not be taken off the board.`)
    working = taken.state
    // What lay just above it is what stands at its old place now
    removed.push({ piece, index: taken.index, historyId: taken.historyId, above: working.board.pieces[taken.index]?.id ?? null, ...(sharedWith.length === 0 ? {} : { sharedWith }) })
  }
  return ok({ state: working, removed })
}

/**
 * Why the pieces cannot all be put back now, or `undefined` when they can: another player's build or placement has used the
 * place they freed in the supply, or a building, wonder, city or city-state that was not on a building's square when it was taken
 * off now stands there (a square-mate that was there all along does not block, see `sharedWith`). A stack of figures may share a
 * square, so only buildings are checked for that. Nothing is changed.
 */
export function putBackBlock(state: GameState, removed: readonly RemovedPiece[] | undefined): string | undefined {
  // A piece that is on the board again is not put back, so it needs no room
  const entries = (removed ?? []).filter((entry) => !state.board.pieces.some((other) => other.id === entry.piece.id))
  const pieces = entries.map((entry) => entry.piece)
  for (const { piece, sharedWith } of entries) {
    if (piece.category !== 'building') continue
    const newcomer = squareMatesOf(state, piece).some((other) => !(sharedWith ?? []).includes(other.id))
    if (newcomer) return `A building, wonder, city or city-state now stands on ${squareOf(state.board, piece) ?? 'its square'}, so ${piece.label} cannot be put back.`
  }
  return restoreSupplyBlock(state, pieces)
}

/**
 * Puts the pieces back, newest first, each just below the piece that lay above it. Other pieces may have been put in or taken
 * out of the stack since, so the old index is only the fallback (a record from before `above` was kept, or the piece above has
 * left the board).
 */
export function putBackOnBoard(
  state: GameState,
  removed: readonly RemovedPiece[] | undefined,
  by: { readonly playerId: string; readonly at?: string },
): GameState {
  return [...(removed ?? [])].reverse().reduce((working, entry) => {
    const above = entry.above === undefined || entry.above === null ? -1 : working.board.pieces.findIndex((piece) => piece.id === entry.above)
    const index = entry.above === null ? working.board.pieces.length : above >= 0 ? above : entry.index
    return putPieceBackKeepingSheet(working, { playerId: by.playerId, piece: entry.piece, index, ...(by.at === undefined ? {} : { at: by.at }) })
  }, state)
}
