/**
 * Barbarian Encampment (Start of Turn): "Choose an empty square not in the outskirts of a city. Place a village token
 * on that square." The legal squares are the card text and ruling 245 (no water square), plus the human's decision
 * (2026-12-11) that a mountain square is allowed, since no rule forbids it.
 *
 * A legal square is a map square with a known, non-water terrain that is empty (`empty-square.ts`: no figure, building,
 * Great Person, wonder, city-state, city, hut, village or relic token; a disaster or resource token does not block) and
 * is in the outskirts of no city, of any player (the city's own squares are never empty). The engine lists the squares
 * and checks the chosen one again on submit. The village token goes on top of the stack, centred on its square, with
 * no tile of its own.
 */

import { cityFootprintsOf, mapCellOf, pieceColorOf } from './blockade.js'
import type { Cell } from './blockade.js'
import { blockingCells, blocksEmptySquare } from './empty-square.js'
import { isMapCell, findBoardAsset } from './board.js'
import type { BoardPiece } from './board.js'
import { placeUnchecked } from './actions/board.js'
import { TOKEN_ASSET_IDS } from './actions/tile-tokens.js'
import { squareCentre, squareLabel } from './build-options.js'
import { terrainAt } from './terrain.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { GameState } from './state.js'

export const ENCAMPMENT_CARD = 'Barbarian Encampment'

/** A square the village token may go on, as the client lists it. */
export interface EncampmentSquare {
  readonly column: number
  readonly row: number
  readonly label: string
}

/** What was placed, kept on the record so an undo takes off exactly this token. */
export interface EncampmentEffect {
  readonly pieceId: string
  readonly historyId: string
  readonly square: EncampmentSquare
}

const keyOf = (cell: Cell): string => `${cell.column},${cell.row}`

/** The squares in the outskirts of a city of any colour, by square, with the colour of one such city. */
function outskirtsOf(state: GameState): ReadonlyMap<string, string> {
  const colours = new Set<string>()
  for (const piece of state.board.pieces) {
    if (piece.category !== 'city') continue
    const colour = pieceColorOf(piece)
    if (colour !== undefined) colours.add(colour)
  }
  const squares = new Map<string, string>()
  for (const colour of colours) {
    for (const city of cityFootprintsOf(state, colour)) {
      for (const cell of [...city.centers, ...city.outskirts]) if (!squares.has(keyOf(cell))) squares.set(keyOf(cell), colour)
    }
  }
  return squares
}

/** The first piece that keeps the square from being empty. */
function occupantOf(state: GameState, cell: Cell): BoardPiece | undefined {
  return state.board.pieces.find(
    (piece) => blocksEmptySquare(piece) && blockingCells(state.board, piece).some((at) => keyOf(at) === keyOf(cell)),
  )
}

/** Why the village token cannot go on this square, or `undefined` when it can. */
function problemOf(state: GameState, outskirts: ReadonlyMap<string, string>, cell: Cell): string | undefined {
  const where = squareLabel(cell)
  if (!Number.isInteger(cell.column) || !Number.isInteger(cell.row) || !isMapCell(state.board, cell.column, cell.row)) {
    return `${where} is not a square of the map.`
  }
  const centre = squareCentre(state.board, cell)
  const terrain = terrainAt(state.board, centre.x, centre.y)
  if (terrain === null) return `${where} has no known terrain (no tile, or a tile that is still facedown).`
  if (terrain === 'water') return `${where} is a water square, and ${ENCAMPMENT_CARD} cannot go on water.`
  const occupant = occupantOf(state, cell)
  if (occupant !== undefined) return `${where} is not empty: it holds ${occupant.label}, and ${ENCAMPMENT_CARD} needs an empty square.`
  const city = outskirts.get(keyOf(cell))
  if (city !== undefined) return `${where} is in the outskirts of a ${city} city, and ${ENCAMPMENT_CARD} needs a square outside every city's outskirts.`
  return undefined
}

/** The squares the village token may go on now, in reading order. */
export function encampmentSquaresOf(state: GameState): readonly EncampmentSquare[] {
  const outskirts = outskirtsOf(state)
  const squares: EncampmentSquare[] = []
  for (let row = 0; row < state.board.rows; row += 1) {
    for (let column = 0; column < state.board.columns; column += 1) {
      const cell = { column, row }
      if (isMapCell(state.board, column, row) && problemOf(state, outskirts, cell) === undefined) {
        squares.push({ column, row, label: squareLabel(cell) })
      }
    }
  }
  return squares
}

export interface AppliedEncampment {
  readonly state: GameState
  readonly effect: EncampmentEffect
  readonly said: string
}

/** Puts a village token on the chosen square, on top of the stack. `Err` is a sentence for the player. */
export function applyEncampment(
  state: GameState,
  playerId: string,
  chosen: Cell | undefined,
  at: string | undefined,
): Result<AppliedEncampment, string> {
  if (chosen === undefined) return err('Choose the square for the village token on the map.')
  const cell = { column: chosen.column, row: chosen.row }
  const problem = problemOf(state, outskirtsOf(state), cell)
  if (problem !== undefined) return err(problem)
  const assetId = TOKEN_ASSET_IDS.village
  const asset = findBoardAsset(assetId)
  if (asset === undefined) return err(`The village token has no artwork to put on the board.`)

  const centre = squareCentre(state.board, cell)
  const placed = placeUnchecked(state, {
    playerId,
    assetId,
    x: centre.x - asset.width / 2,
    y: centre.y - asset.height / 2,
    ...(at === undefined ? {} : { at }),
  })
  const entry = placed?.board.history.at(-1)
  const where = squareLabel(cell)
  if (placed === undefined || entry === undefined || entry.change.kind !== 'place') {
    return err(`The village token could not be placed on ${where}.`)
  }
  const landed = mapCellOf(placed.board, entry.change.piece)
  if (landed === null || landed.column !== cell.column || landed.row !== cell.row) {
    return err(`The village token could not be placed on ${where}.`)
  }
  return ok({
    state: placed,
    effect: { pieceId: entry.change.piece.id, historyId: entry.id, square: { ...cell, label: where } },
    said: `, placing a village token on ${where}`,
  })
}
