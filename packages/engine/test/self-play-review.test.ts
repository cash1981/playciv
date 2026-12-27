import { describe, expect, it } from 'vitest'

import { placePiece, travelFigure } from '../src/actions/board.js'
import { draw } from '../src/actions/draw.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { areaBandTop, mapTop } from '../src/board.js'
import { itemName } from '../src/item.js'
import { unwrap } from '../src/result.js'
import { finishReview, publicReviewEvent, reviewSelfPlay } from '../src/self-play-review.js'
import type { GameState } from '../src/state.js'
import { turnOrderOf, turnStatus } from '../src/turn.js'
import { settleVictory } from '../src/victory.js'
import { CASH1981, firstCivGame } from './fixture.js'
import { chooseAnyway } from './research-fixture.js'
import { put, sotTurn, withAmerica } from './sot-fixture.js'

describe('local self-play review', () => {
  it('exposes only new public lines, not a hidden draw, private notes, deck or private log', () => {
    const before = firstCivGame('private seed')
    const drawn = unwrap(draw(before, { playerId: CASH1981, sheetName: 'GREAT_PERSON' }))
    const entry = drawn.log.at(-1)
    if (!entry?.item) throw new Error('Expected a drawn Great Person')
    const after = {
      ...drawn,
      players: drawn.players.map((player) => ({ ...player, gamenote: 'private note' })),
      log: [...drawn.log, { ...entry, publicLog: '', privateLog: 'private line' }],
    }
    const event = publicReviewEvent(before, after, CASH1981, 1)
    expect(event?.lines).toEqual([entry.publicLog])
    expect(event?.map).toBeUndefined()
    const json = JSON.stringify(event)
    for (const secret of [itemName(entry.item), entry.item.id, 'private note', 'private line', 'private seed']) {
      expect(json).not.toContain(secret)
    }
    expect(publicReviewEvent(drawn, after, CASH1981, 2)).toBeNull()
  })

  it('snapshots only ordered on-map artwork, including unlogged changes and removal', () => {
    const before = firstCivGame()
    const top = mapTop(before.board)
    const figure = unwrap(placePiece(before, { playerId: CASH1981, assetId: 'figures/redarmy', x: 100, y: top + 100 }))
    const placed = unwrap(placePiece(figure, { playerId: CASH1981, assetId: 'tiles/tile05', x: 0, y: top, rotation: 90 }))
    const [tile, army] = placed.board.pieces
    if (!tile || !army) throw new Error('Expected a tile and an army')
    const offMap = { ...army, id: 'secret area piece', y: areaBandTop(placed.board) }
    const after: GameState = {
      ...placed,
      players: placed.players.map((player) => ({ ...player, gamenote: 'secret note' })),
      pendingTileOffer: {
        playerId: CASH1981, pieceIds: ['secret explorer'], column: 0, row: 0, ids: ['secret one', 'secret two'],
        preview: { offerId: 1, square: 'A1', rotation: 0, assets: ['tiles/secret1', 'tiles/secret2'] },
      },
      board: { ...placed.board, pieces: [...placed.board.pieces, offMap] },
    }
    const tileView = { assetId: 'tiles/tile05', x: 0, y: 0, width: tile.width, height: tile.height, rotation: 90 }
    const armyView = { assetId: 'figures/redarmy', x: 100, y: 100, width: army.width, height: army.height, rotation: 0 }
    const event = publicReviewEvent(before, after, CASH1981, 3)
    expect(event?.lines).toEqual([])
    expect(event?.map).toEqual([tileView, armyView])
    for (const secret of [tile.id, army.id, 'secret', 'history', 'pendingTileOffer', 'gamenote']) {
      expect(JSON.stringify(event)).not.toContain(secret)
    }

    const movedArmy = { ...army, x: 200 }
    const moved = { ...after, board: { ...after.board, pieces: [tile, movedArmy, offMap] } }
    expect(publicReviewEvent(after, moved, CASH1981, 4)?.map).toEqual([tileView, { ...armyView, x: 200 }])
    expect(publicReviewEvent(after, moved, CASH1981, 4)?.route).toBeUndefined()
    const reordered = { ...moved, board: { ...moved.board, pieces: [movedArmy, tile, offMap] } }
    expect(publicReviewEvent(moved, reordered, CASH1981, 5)?.map).toEqual([{ ...armyView, x: 200 }, tileView])
    const removed = { ...reordered, board: { ...reordered.board, pieces: [tile] } }
    expect(publicReviewEvent(reordered, removed, CASH1981, 6)?.map).toEqual([tileView])
    expect(publicReviewEvent(removed, before, CASH1981, 7)?.map).toEqual([])
  })

  it('shows the starting square and recorded path for a figure, but not its internal ID', () => {
    const before = put(withAmerica(sotTurn()), CASH1981, 'figures/redarmy', 1, 1)
    const army = before.board.pieces.find((piece) => piece.assetId === 'figures/redarmy')
    if (!army) throw new Error('Missing army')
    const route = [{ column: 2, row: 1 }, { column: 2, row: 2 }]
    const after = unwrap(travelFigure(before, { playerId: CASH1981, pieceId: army.id, column: 2, row: 2, route }))
    const event = publicReviewEvent(before, after, CASH1981, 5)
    expect(event?.route).toEqual([{ column: 1, row: 1 }, ...route])
    expect(JSON.stringify(event)).not.toContain(army.id)
  })

  it('ignores off-map-only and private changes when there are no public lines', () => {
    const before = firstCivGame()
    const after = unwrap(placePiece(before, {
      playerId: CASH1981, assetId: 'resources/wheat', x: 10, y: areaBandTop(before.board) + 30,
    }))
    expect(publicReviewEvent(before, after, CASH1981, 1)).toBeNull()
  })

  it('reports a Space Flight win on the turn whose Research revealed it', () => {
    let state: GameState = { ...sotTurn(), vsComputer: true }
    const order = turnOrderOf(state)
    for (const { playerId } of order) {
      state = unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    }
    state = chooseAnyway(state, CASH1981, 'Space Flight')
    for (const { playerId } of order.slice(0, -1)) {
      state = unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase: 'RESEARCH' }))
    }
    const last = order.at(-1)
    if (last === undefined) throw new Error('Missing last player')
    const after = settleVictory(state, unwrap(markPhasesDone(state, { playerId: last.playerId, turnNumber: 1, upToPhase: 'RESEARCH' })))
    expect(turnStatus(after).currentTurn).toBe(2)
    const event = publicReviewEvent(state, after, last.playerId, 42)
    if (event === null) throw new Error('Missing victory event')
    expect(unwrap(finishReview([event], after, 1)).outcome).toBe('cash1981 won on turn 1.')
  })

  it('replays the same deal with action numbers and the last turn included before a cutoff', () => {
    const review = unwrap(reviewSelfPlay('short review', 1))
    expect(unwrap(reviewSelfPlay('short review', 1))).toEqual(review)
    expect(JSON.stringify(review)).not.toContain('short review')
    expect(review.events[0]).toMatchObject({ action: 1, turn: 1, actor: 'Ada', phase: 'setup' })
    expect(review.events.at(-1)).toMatchObject({ turn: 1, phase: 'research' })
    expect(review.outcome).toMatch(/turn limit/i)
  })
})
