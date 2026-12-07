import { describe, expect, it } from 'vitest'

import { placePiece, redoLastBoardChange, undoLastBoardChange } from '../src/actions/board.js'
import { exploreSquare } from '../src/actions/explore.js'
import { exploreGroup } from '../src/actions/travel-group.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'

import { CASH1981, firstCivGame } from './fixture.js'

function explored(): GameState {
  const base = firstCivGame()
  const start = unwrap(placePiece(base, { playerId: CASH1981, assetId: 'tiles/tile05', x: 0, y: mapTop(base.board) }))
  const asset = findBoardAsset('figures/redarmy')
  if (asset === undefined) throw new Error('asset')
  const state = unwrap(
    placePiece(
      { ...start, players: start.players.map((p) => ({ ...p, color: 'Red', stats: { ...p.stats, mvmt: '3', stacking: 2 } })) },
      {
        playerId: CASH1981,
        assetId: 'figures/redarmy',
        x: Math.round(3 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
        y: Math.round(mapTop(start.board) + 1 * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
      },
    ),
  )
  const figure = state.board.pieces.find((p) => p.category === 'figure')
  if (figure === undefined) throw new Error('figure')
  return unwrap(exploreSquare(state, { playerId: CASH1981, pieceId: figure.id, column: 4, row: 1 }))
}

describe('board undo of a drawn exploration tile', () => {
  it('puts only that tile card back in the tile deck, reshuffled, and takes the tile off the map', () => {
    const state = explored()
    const card = state.discardedItems.find((item) => item.kind === 'tile')
    expect(card).toBeDefined()
    const tilesBefore = state.items.filter((item) => item.kind === 'tile').length
    const discardBefore = state.discardedItems.length
    const otherDeck = state.items.filter((item) => item.kind !== 'tile').map((item) => item.id)

    let current = state
    // Tokens on the laid tile come off first, then the tile itself
    for (let guard = 0; guard < 10 && current.discardedItems.some((item) => item.id === card?.id); guard += 1) {
      current = unwrap(undoLastBoardChange(current, CASH1981))
    }

    expect(current.discardedItems.some((item) => item.id === card?.id)).toBe(false)
    expect(current.discardedItems).toHaveLength(discardBefore - 1)
    expect(current.items.filter((item) => item.kind === 'tile')).toHaveLength(tilesBefore + 1)
    expect(current.items.some((item) => item.id === card?.id)).toBe(true)
    // Nothing but the tile cards moved
    expect(current.items.filter((item) => item.kind !== 'tile').map((item) => item.id)).toEqual(otherDeck)
    expect(current.board.pieces.filter((piece) => piece.category === 'tile')).toHaveLength(1)
    // The draw's own line can no longer be voted back, so the card cannot be added twice
    const line = current.log.find((entry) => entry.item?.id === card?.id && entry.logType === 'ITEM')
    expect(line?.superseded).toBe(true)
    expect(current.log.at(-1)?.publicLog).toContain('took the map tile back')
  })

  it('draws the same card again on Redo', () => {
    const state = explored()
    const card = state.discardedItems.find((item) => item.kind === 'tile')
    let current = state
    for (let guard = 0; guard < 10 && current.discardedItems.some((item) => item.id === card?.id); guard += 1) {
      current = unwrap(undoLastBoardChange(current, CASH1981))
    }
    for (let guard = 0; guard < 10 && !current.discardedItems.some((item) => item.id === card?.id); guard += 1) {
      current = unwrap(redoLastBoardChange(current, CASH1981))
    }
    expect(current.discardedItems.filter((item) => item.id === card?.id)).toHaveLength(1)
    expect(current.items.some((item) => item.id === card?.id)).toBe(false)
    expect(current.items.filter((item) => item.kind === 'tile')).toHaveLength(state.items.filter((item) => item.kind === 'tile').length)
    expect(current.log.find((entry) => entry.item?.id === card?.id && entry.logType === 'ITEM')?.superseded).toBeUndefined()
  })

  it('leaves the decks alone when a tile laid by hand is undone and redone', () => {
    const base = firstCivGame()
    const placed = unwrap(placePiece(base, { playerId: CASH1981, assetId: 'tiles/tile01', x: 0, y: mapTop(base.board) }))
    const undone = unwrap(undoLastBoardChange(placed, CASH1981))
    const redone = unwrap(redoLastBoardChange(undone, CASH1981))
    expect(redone.items).toEqual(base.items)
    expect(redone.discardedItems).toEqual(base.discardedItems)
  })

  it('brings back only the latest draw line of a card that was drawn, taken back, drawn again and taken back', () => {
    const first = explored()
    const card = first.discardedItems.find((item) => item.kind === 'tile')
    const takeBack = (state: GameState): GameState => {
      let current = state
      for (let guard = 0; guard < 10 && current.discardedItems.some((item) => item.id === card?.id); guard += 1) {
        current = unwrap(undoLastBoardChange(current, CASH1981))
      }
      return current
    }
    const lines = (state: GameState) => state.log.filter((entry) => entry.item?.id === card?.id && entry.logType === 'ITEM')
    // Draw the same card a second time: put it on top of the deck and explore again
    const undone = takeBack(first)
    const top = undone.items.findIndex((item) => item.id === card?.id)
    const reordered = { ...undone, items: [undone.items[top] as never, ...undone.items.filter((_, index) => index !== top)] }
    const figure = reordered.board.pieces.find((piece) => piece.category === 'figure')
    const second = unwrap(exploreSquare(reordered, { playerId: CASH1981, pieceId: figure?.id as string, column: 4, row: 1 }))
    expect(lines(second)).toHaveLength(2)
    const again = takeBack(second)
    expect(lines(again).every((entry) => entry.superseded === true)).toBe(true)

    let redone = again
    for (let guard = 0; guard < 10 && !redone.discardedItems.some((item) => item.id === card?.id); guard += 1) {
      redone = unwrap(redoLastBoardChange(redone, CASH1981))
    }
    const active = lines(redone).filter((entry) => entry.superseded !== true)
    expect(active).toHaveLength(1)
    expect(active[0]).toBe(lines(redone).at(-1))
  })

  it('does not take a card back for a tile laid by hand, even when the same tile was explored before', () => {
    const state = explored()
    const card = state.discardedItems.find((item) => item.kind === 'tile')
    const laid = state.board.pieces.find((piece) => piece.category === 'tile' && piece.id !== state.board.pieces.find((p) => p.category === 'tile')?.id)
    expect(laid).toBeDefined()
    // Remove the explored tile by hand and lay the same tile again by hand
    const manual = unwrap(placePiece(state, { playerId: CASH1981, assetId: laid?.assetId as string, x: 8 * SQUARE_SIZE, y: mapTop(state.board) }))
    const undone = unwrap(undoLastBoardChange(manual, CASH1981))
    expect(undone.discardedItems.some((item) => item.id === card?.id)).toBe(true)
    expect(undone.items.some((item) => item.id === card?.id)).toBe(false)
  })

  it('returns the card on one Undo of a group exploration, and draws it again on one Redo', () => {
    const base = explored()
    const start = unwrap(placePiece(firstCivGame(), { playerId: CASH1981, assetId: 'tiles/tile05', x: 0, y: mapTop(base.board) }))
    const prepared = { ...start, players: start.players.map((p) => ({ ...p, color: 'Red', stats: { ...p.stats, mvmt: '3', stacking: 2 } })) }
    const put = (state: GameState, assetId: string): GameState => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error('asset')
      return unwrap(
        placePiece(state, {
          playerId: CASH1981,
          assetId,
          x: Math.round(3 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
          y: Math.round(mapTop(state.board) + SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
        }),
      )
    }
    const state = put(put(prepared, 'figures/redarmy'), 'figures/redscout')
    const ids = state.board.pieces.filter((piece) => piece.category === 'figure').map((piece) => piece.id)
    const group = unwrap(exploreGroup(state, { playerId: CASH1981, pieceIds: ids, column: 4, row: 1 }))
    const card = group.discardedItems.find((item) => item.kind === 'tile')
    expect(card).toBeDefined()

    const undone = unwrap(undoLastBoardChange(group, CASH1981))
    expect(undone.items.some((item) => item.id === card?.id)).toBe(true)
    expect(undone.discardedItems.some((item) => item.id === card?.id)).toBe(false)

    const redone = unwrap(redoLastBoardChange(undone, CASH1981))
    expect(redone.items.some((item) => item.id === card?.id)).toBe(false)
    expect(redone.discardedItems.filter((item) => item.id === card?.id)).toHaveLength(1)
  })
})
