/**
 * The token in a player's area follows its hut or village card: discarded it leaves the board, given it moves to the
 * new owner (the Teacher hut, spending and loot are tested with those).
 */

import { describe, expect, it } from 'vitest'

import { undoLastBoardChange } from '../src/actions/board.js'
import { discardItem, tradeToPlayer } from '../src/actions/player.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { areaAt, playerAreas } from '../src/board.js'
import { itemName } from '../src/item.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { withHutInHand, withPieceInArea } from './assisted-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const scene = () => {
  const held = withHutInHand(firstCivGame(), 'Iron')
  const { state, piece } = withPieceInArea(held.state, 'resources/hut')
  const item = findPlayer(state, CASH1981)!.items.find((candidate) => candidate.id === held.hutId)!
  return { state, piece, ref: { sheetName: item.sheetName, name: itemName(item), itemNumber: item.itemNumber } }
}

const ownerOf = (state: GameState, id: string) => {
  const piece = state.board.pieces.find((candidate) => candidate.id === id)
  if (piece === undefined) return undefined
  return areaAt(playerAreas(state.board, state.players), piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId
}

describe('the hut token follows its card', () => {
  it('leaves the board when the hut is discarded, and the undo vote brings both back', () => {
    const { state, piece, ref } = scene()
    const discarded = unwrap(discardItem(state, { playerId: CASH1981, ...ref }))
    expect(ownerOf(discarded, piece.id)).toBeUndefined()
    // No player's board Undo puts the token back without the card: its own placement is out of reach
    expect(unwrapErr(undoLastBoardChange(discarded, CASH1981)).kind).toBe('BOARD_UNDO_ASSISTED')
    // The other players see nothing of the record kept for the undo
    expect(JSON.stringify(toPlayerView(discarded, KARANDRAS1))).not.toContain('tokenPiece')

    const logId = discarded.log.at(-1)!.id
    let next = unwrap(initiateUndo(discarded, { logId, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) next = unwrap(vote(next, { logId, playerId, vote: true, at: '2026-12-20T12:00:00.000Z' }))
    expect(ownerOf(next, piece.id)).toBe(CASH1981)
    expect(findPlayer(next, CASH1981)!.items.some((candidate) => itemName(candidate) === ref.name)).toBe(true)
  })

  it('leaves an earlier move of another piece open to the board Undo', () => {
    const { state, piece, ref } = scene()
    const moved = withPieceInArea(state, 'resources/wheat')
    const discarded = unwrap(discardItem(moved.state, { playerId: CASH1981, ...ref }))
    const undone = unwrap(undoLastBoardChange(discarded, CASH1981))
    expect(ownerOf(undone, moved.piece.id)).toBeUndefined()
    expect(ownerOf(undone, piece.id)).toBeUndefined()
  })

  it('removes another token of the kind when the given one is gone', () => {
    const { state, piece, ref } = scene()
    const other = withPieceInArea(state, 'resources/hut', KARANDRAS1)
    const given = unwrap(tradeToPlayer(other.state, { playerId: CASH1981, targetPlayerId: KARANDRAS1, ...ref }))
    const spent = { ...given, board: { ...given.board, pieces: given.board.pieces.filter((candidate) => candidate.id !== piece.id) } }
    const logId = spent.log.find((entry) => entry.logType === 'TRADE_BETWEEN_PLAYERS')!.id
    let next = unwrap(initiateUndo(spent, { logId, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) next = unwrap(vote(next, { logId, playerId, vote: true, at: '2026-12-20T12:00:00.000Z' }))
    expect(ownerOf(next, other.piece.id)).toBeUndefined()
  })

  it('moves to the area of the player the hut is given to', () => {
    const { state, piece, ref } = scene()
    const given = unwrap(tradeToPlayer(state, { playerId: CASH1981, targetPlayerId: KARANDRAS1, ...ref }))
    expect(ownerOf(given, piece.id)).toBe(KARANDRAS1)

    // Undoing the give sends the card to the deck, so the token goes too
    const logId = given.log.find((entry) => entry.logType === 'TRADE_BETWEEN_PLAYERS')!.id
    let next = unwrap(initiateUndo(given, { logId, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) next = unwrap(vote(next, { logId, playerId, vote: true, at: '2026-12-20T12:00:00.000Z' }))
    expect(ownerOf(next, piece.id)).toBeUndefined()
  })
})
