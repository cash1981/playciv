/**
 * A figure is never hidden by a building, wonder or Great Person that lands on it: the piece goes under the figure in
 * the stack, whether it is placed or moved there.
 */

import { describe, expect, it } from 'vitest'

import {
  movePiece,
  placePiece,
  putPieceBackKeepingSheet,
  redoLastBoardChange,
  removePieceKeepingSheet,
  undoLastBoardChange,
} from '../src/actions/board.js'
import { findBoardAsset, mapTop, SQUARE_SIZE } from '../src/board.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'

import { coverMap } from './cover-map.js'
import { CASH1981 as RED, firstCivGame } from './fixture.js'

function start(): GameState {
  const base = firstCivGame()
  return coverMap({ ...base, players: base.players.map((p) => p.playerId === RED ? { ...p, color: 'Red' } : p) })
}

const at = (state: GameState, assetId: string, column: number, row: number): { readonly x: number; readonly y: number } => {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return {
    x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }
}

const place = (state: GameState, assetId: string, column: number, row: number): GameState =>
  unwrap(placePiece(state, { playerId: RED, assetId, ...at(state, assetId, column, row) }))

const order = (state: GameState, ...assetIds: readonly string[]): readonly string[] =>
  state.board.pieces.map((piece) => piece.assetId).filter((id) => assetIds.includes(id))

const ARMY = 'figures/redarmy'
const SCOUT = 'figures/redscout'

describe.each(['buildings/granary', 'great people/artist', 'wonders/angkorwat'])('%s on a square with a figure', (assetId) => {
  it('is placed under every figure there, and undo and redo keep that order', () => {
    const figures = place(place(start(), ARMY, 1, 1), SCOUT, 1, 1)
    const placed = place(figures, assetId, 1, 1)
    expect(order(placed, assetId, ARMY, SCOUT)).toEqual([assetId, ARMY, SCOUT])

    const undone = unwrap(undoLastBoardChange(placed, RED))
    expect(undone.board.pieces).toEqual(figures.board.pieces)
    expect(unwrap(redoLastBoardChange(undone, RED)).board.pieces).toEqual(placed.board.pieces)
  })

  it('goes under the figure when moved there, and undo gives back the old order', () => {
    const before = place(place(start(), assetId, 3, 3), ARMY, 1, 1)
    const id = before.board.pieces.find((piece) => piece.assetId === assetId)?.id ?? ''
    const moved = unwrap(movePiece(before, { playerId: RED, pieceId: id, ...at(before, assetId, 1, 1) }))
    expect(order(moved, assetId, ARMY)).toEqual([assetId, ARMY])

    const undone = unwrap(undoLastBoardChange(moved, RED))
    expect(undone.board.pieces).toEqual(before.board.pieces)
    expect(unwrap(redoLastBoardChange(undone, RED)).board.pieces).toEqual(moved.board.pieces)
  })
})

describe('other placements', () => {
  it('puts a removed building back under a figure that has come onto its square since', () => {
    const built = place(start(), 'buildings/granary', 1, 1)
    const id = built.board.pieces.find((piece) => piece.assetId === 'buildings/granary')?.id ?? ''
    const taken = removePieceKeepingSheet(built, { playerId: RED, pieceId: id })
    if (taken === undefined) throw new Error('not removed')
    const piece = built.board.pieces.find((candidate) => candidate.id === id)!
    // Asked for the top of the stack, as a card's undo asks for a piece that had nothing above it
    const moved = place(taken.state, ARMY, 1, 1)
    const restored = putPieceBackKeepingSheet(moved, { playerId: RED, piece, index: moved.board.pieces.length })
    expect(order(restored, 'buildings/granary', ARMY)).toEqual(['buildings/granary', ARMY])
  })

  it('leaves a building on top where it covers no figure', () => {
    const placed = place(place(start(), ARMY, 1, 1), 'buildings/granary', 3, 3)
    expect(order(placed, 'buildings/granary', ARMY)).toEqual([ARMY, 'buildings/granary'])
  })
})
