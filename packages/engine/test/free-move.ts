import { movePieceUnchecked } from '../src/actions/board.js'
import type { MovePieceInput } from '../src/actions/board.js'
import type { EngineError } from '../src/errors.js'
import { err, ok } from '../src/result.js'
import type { Result } from '../src/result.js'
import type { GameState } from '../src/state.js'

/**
 * Puts a piece somewhere as `movePiece` once did, for tests that need a figure on another square without travelling
 * (`movePiece` now refuses a figure that changes map square: figures move with Movement).
 */
export function moveByHand(state: GameState, input: MovePieceInput): Result<GameState, EngineError> {
  const moved = movePieceUnchecked(state, input)
  return moved === undefined ? err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId }) : ok(moved)
}
