/**
 * "Within N squares (no diagonals) of one of your figures or cities": the reach of Defection (4), Mass Defection (6),
 * Sabotage (4) and Catastrophe (6). Distance is the number of squares counted along rows and columns, as if the
 * figure could walk there: water, huts, buildings and other figures do not matter. A card without a limit
 * (Wholesale Defection) passes `null` and reaches every square.
 */

import { mapCellOf, pieceColorOf } from './blockade.js'
import type { Cell } from './blockade.js'
import { blockingCells } from './empty-square.js'
import { figureBelongsTo } from './movement.js'
import type { GameState, Playerhand } from './state.js'

/** The squares a card measures from: the player's own figures and the squares of their cities. */
export function reachOrigins(state: GameState, player: Playerhand): readonly Cell[] {
  const colour = player.color?.toLowerCase()
  return state.board.pieces.flatMap((piece): readonly Cell[] => {
    if (piece.category === 'figure') {
      if (!figureBelongsTo(player, piece)) return []
      const at = mapCellOf(state.board, piece)
      return at === null ? [] : [at]
    }
    if (piece.category === 'city' && colour !== undefined && pieceColorOf(piece) === colour) return blockingCells(state.board, piece)
    return []
  })
}

/** Squares from the nearest origin, without diagonals; `undefined` when the player has no figure or city on the map. */
export function distanceFromOrigins(origins: readonly Cell[], cell: Cell): number | undefined {
  if (origins.length === 0) return undefined
  return Math.min(...origins.map((origin) => Math.abs(origin.column - cell.column) + Math.abs(origin.row - cell.row)))
}

/** Whether a square at `distance` is in reach of a card with this limit (`null`: no limit). */
export const inReach = (distance: number | undefined, range: number | null): boolean =>
  range === null || (distance !== undefined && distance <= range)
