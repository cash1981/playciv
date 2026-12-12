/**
 * Barbarian Encampment (issue #352): a village token on one empty, non-water square outside the outskirts of every
 * city, chosen by the player at Start of Turn. The rules are the card text, ruling 245 (no water) and the human's
 * decision of 2026-12-11 that a mountain square is allowed. The engine lists the squares and checks the choice again.
 */

import { describe, expect, it } from 'vitest'

import { movePiece, placePiece, removePiece, undoLastBoardChange } from '../src/actions/board.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { findBoardAsset, piecesAtStep, slotOrigin } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { mapCellOf } from '../src/blockade.js'
import { collectMapToken } from '../src/actions/collect-token.js'
import { mapTokensOf } from '../src/zheng-he.js'
import { applyCancellation } from '../src/cancellation.js'
import { squareCentre } from '../src/build-options.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { toPlayerView } from '../src/state.js'
import { tileTerrainGrid } from '../src/terrain.js'
import type { Terrain } from '../src/terrain.js'

import { player, tradeTurn, withCardInHand } from './assisted-fixture.js'
import { CASH1981 as A, KARANDRAS1 as B, CHUL as D, firstCivGame } from './fixture.js'

const CARD = 'Barbarian Encampment'
const VILLAGE = 'resources/village'

/** tiles/Aztec in the printed orientation (rotation 0), the terrain of each square, by row then column. */
const GRID: readonly (readonly Terrain[])[] = tileTerrainGrid('tiles/Aztec') ?? []

type Spot = { readonly row: number; readonly column: number }
const at = (row: number, column: number): Spot => ({ row, column })
const terrainOf = (spot: Spot): Terrain | undefined => GRID[spot.row]?.[spot.column]

// The tile reads: forest forest forest water / forest water grassland water / mountain grassland mountain forest /
// mountain desert forest desert. These spots are picked from it.
const MOUNTAIN = at(3, 0)
const DESERT = at(3, 1)
const GRASS = at(1, 2)
const WATER = at(1, 1)
const CORNER = at(3, 3)

const originCell = (state: GameState): { column: number; row: number } => {
  const slot = state.board.slots[0]
  if (slot === undefined) throw new Error('no slot')
  return { column: slot.x, row: slot.y }
}
const cellOf = (state: GameState, spot: Spot) => ({ column: originCell(state).column + spot.column, row: originCell(state).row + spot.row })

/** A game with tiles/Aztec laid in the first slot. */
function scene(base: GameState = firstCivGame()): GameState {
  const slot = base.board.slots[0]
  if (slot === undefined) throw new Error('no slot')
  const [x, y] = slotOrigin(base.board, slot)
  return unwrap(placePiece(base, { playerId: A, assetId: 'tiles/Aztec', x, y }))
}

/** Puts an asset on a square of the tile, centred on it. */
function put(state: GameState, assetId: string, spot: Spot): { state: GameState; piece: BoardPiece } {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`no asset ${assetId}`)
  const centre = squareCentre(state.board, cellOf(state, spot))
  const placed = unwrap(placePiece(state, { playerId: A, assetId, x: centre.x - asset.width / 2, y: centre.y - asset.height / 2 }))
  const piece = placed.board.pieces.at(-1)
  if (piece === undefined || piece.assetId !== assetId) throw new Error('not placed')
  return { state: placed, piece }
}

const play = (state: GameState, itemId: string, square?: { column: number; row: number }, requestId = 'req-1') =>
  performAssistedAction(state, {
    playerId: A,
    action: 'playCard',
    requestId,
    at: '2026-12-11T10:00:00.000Z',
    payload: { itemId, targets: [], ...(square === undefined ? {} : { disasterSquare: square }) },
  })

const reason = (result: ReturnType<typeof play>): string => {
  const error = unwrapErr(result)
  return 'reason' in error ? String(error.reason) : JSON.stringify(error)
}

const withCard = (state: GameState) => withCardInHand(state, CARD)
const cardOf = (state: GameState, itemId: string) => playableCardsOf(state, player(state)).find((card) => card.itemId === itemId)
const squaresOf = (state: GameState, itemId: string) => cardOf(state, itemId)?.squares ?? []
const isLegal = (state: GameState, itemId: string, spot: Spot): boolean => {
  const cell = cellOf(state, spot)
  return squaresOf(state, itemId).some((square) => square.column === cell.column && square.row === cell.row)
}
const villages = (state: GameState): readonly BoardPiece[] => state.board.pieces.filter((piece) => piece.assetId === VILLAGE)
const undoByVote = (state: GameState, requestId = 'req-1'): GameState => {
  const logId = state.assistedActions.find((record) => record.id === requestId)?.logId ?? ''
  let current = unwrap(initiateUndo(state, { logId, playerId: A }))
  for (const voter of state.players.filter((candidate) => candidate.playerId !== A)) {
    current = unwrap(vote(current, { logId, playerId: voter.playerId, vote: true }))
  }
  return current
}
/** The refusal sentences an undo by vote runs into, or an empty list when it goes through. */
const undoRefusals = (state: GameState, requestId = 'req-1'): readonly string[] => {
  const logId = state.assistedActions.find((record) => record.id === requestId)?.logId ?? ''
  const asked = initiateUndo(state, { logId, playerId: A })
  if (!asked.ok) return [JSON.stringify(asked.error)]
  const refusals: string[] = []
  let current = asked.value
  for (const voter of state.players.filter((candidate) => candidate.playerId !== A)) {
    const voted = vote(current, { logId, playerId: voter.playerId, vote: true })
    if (voted.ok) current = voted.value
    else refusals.push(JSON.stringify(voted.error))
  }
  return refusals
}

describe('the squares Barbarian Encampment lists', () => {
  it('lists every land square of the laid tile, mountain and desert too, and no water square', () => {
    const { state, itemId } = withCard(scene())
    const waters = GRID.flat().filter((terrain) => terrain === 'water').length
    expect(squaresOf(state, itemId)).toHaveLength(16 - waters)
    expect(isLegal(state, itemId, MOUNTAIN)).toBe(true)
    expect(isLegal(state, itemId, DESERT)).toBe(true)
    expect(isLegal(state, itemId, GRASS)).toBe(true)
    expect(terrainOf(WATER)).toBe('water')
    expect(isLegal(state, itemId, WATER)).toBe(false)
    expect(squaresOf(state, itemId)[0]?.label).toMatch(/^[A-Z]\d+$/)
  })

  it('offers no square and is not playable without a laid tile, with a reason', () => {
    const { state, itemId } = withCard(firstCivGame())
    expect(cardOf(state, itemId)).toMatchObject({ status: 'unavailable', squares: [] })
    expect(cardOf(state, itemId)?.reason).toContain('No square on the map')
    expect(reason(play(state, itemId, { column: 0, row: 0 }))).toContain('No square on the map')
  })

  it.each([
    ['an army', 'figures/redarmy'],
    ['a building', 'buildings/library'],
    ['a wonder', 'wonders/pyramids'],
    ['a city marker', 'cities/redcity2'],
    ['a City-state marker', 'city-states/cs1'],
    ['a Great Person marker', 'great people/builder'],
    ['a hut token', 'resources/hut'],
    ['a village token', VILLAGE],
    ['a relic token', 'relics/ark_of_the_covenant'],
  ])('leaves out a square with %s', (_name, assetId) => {
    // The grassland square at row 1, column 2 has no neighbour that matters: no city is placed except in the city case
    const placed = put(scene(), assetId, GRASS)
    const { state, itemId } = withCard(placed.state)
    expect(isLegal(state, itemId, GRASS)).toBe(false)
    expect(reason(play(state, itemId, cellOf(state, GRASS)))).toMatch(/not empty|outskirts/)
    expect(villages(state).length).toBe(assetId === VILLAGE ? 1 : 0)
  })

  it('does not let a disaster token or a resource token block a square', () => {
    for (const assetId of ['disasters/drought', 'resources/wheat']) {
      const { state, itemId } = withCard(put(scene(), assetId, GRASS).state)
      expect(isLegal(state, itemId, GRASS)).toBe(true)
      expect(villages(unwrap(play(state, itemId, cellOf(state, GRASS))))).toHaveLength(1)
    }
  })

  it('allows the square of a relic token that a player has taken', () => {
    const placed = put(scene(), 'relics/ark_of_the_covenant', GRASS)
    const taken = unwrap(removePiece(placed.state, { playerId: A, pieceId: placed.piece.id }))
    const { state, itemId } = withCard(taken)
    expect(isLegal(state, itemId, GRASS)).toBe(true)
  })

  it('leaves out a city centre and its outskirts, and only those, for the own city and for another player', () => {
    const base = withCard(scene())
    expect(isLegal(base.state, base.itemId, at(2, 3))).toBe(true)
    expect(isLegal(base.state, base.itemId, at(3, 2))).toBe(true)
    expect(isLegal(base.state, base.itemId, at(2, 2))).toBe(true)
    // A red city (the own colour) in the corner: its eight neighbours and itself
    const red = withCard(put(scene(), 'cities/redcity2', CORNER).state)
    for (const spot of [CORNER, at(2, 3), at(3, 2), at(2, 2)]) expect(isLegal(red.state, red.itemId, spot)).toBe(false)
    expect(isLegal(red.state, red.itemId, DESERT)).toBe(true)
    expect(isLegal(red.state, red.itemId, MOUNTAIN)).toBe(true)
    expect(reason(play(red.state, red.itemId, cellOf(red.state, at(2, 2))))).toContain('outskirts of a red city')
    // A blue city of another player at the top left: (0, 1) and (1, 0) are its outskirts
    const blue = withCard(put(scene(), 'cities/bluecity2', at(0, 0)).state)
    for (const spot of [at(0, 0), at(0, 1), at(1, 0)]) expect(isLegal(blue.state, blue.itemId, spot)).toBe(false)
    expect(isLegal(blue.state, blue.itemId, at(0, 2))).toBe(true)
    expect(isLegal(blue.state, blue.itemId, at(2, 0))).toBe(true)
    expect(reason(play(blue.state, blue.itemId, cellOf(blue.state, at(1, 0))))).toContain('outskirts of a blue city')
    // Both cities at once leave out both footprints
    const both = withCard(put(put(scene(), 'cities/redcity2', CORNER).state, 'cities/bluecity2', at(0, 0)).state)
    expect(isLegal(both.state, both.itemId, at(2, 2))).toBe(false)
    expect(isLegal(both.state, both.itemId, at(1, 0))).toBe(false)
    expect(isLegal(both.state, both.itemId, MOUNTAIN)).toBe(true)
  })

  it('counts both squares of a metropolis and the outskirts of each', () => {
    const base = withCard(scene())
    expect(isLegal(base.state, base.itemId, at(2, 0))).toBe(true)
    const placed = put(scene(), 'cities/redmetropolis2', at(3, 2))
    const { state, itemId } = withCard(placed.state)
    expect(placed.piece.category).toBe('city')
    // The artwork spans (3, 1) and (3, 2): every square of rows 2 and 3 is a centre or an outskirts square, column 0 too
    for (const column of [0, 1, 2, 3]) {
      for (const row of [2, 3]) expect(isLegal(state, itemId, at(row, column))).toBe(false)
    }
    // Rows 0 and 1 stay as they were: only the land squares
    expect(squaresOf(state, itemId)).toHaveLength(5)
    expect(isLegal(state, itemId, at(0, 0))).toBe(true)
  })

  it('leaves out the square of a village token an earlier Encampment placed', () => {
    const first = withCard(scene())
    const placed = unwrap(play(first.state, first.itemId, cellOf(first.state, GRASS)))
    const second = withCardInHand(placed, CARD)
    expect(isLegal(second.state, second.itemId, GRASS)).toBe(false)
    expect(isLegal(second.state, second.itemId, DESERT)).toBe(true)
  })
})

describe('playing Barbarian Encampment', () => {
  it('puts a village token on top of the stack on the chosen square, logs it and discards the card', () => {
    const wheat = put(scene(), 'resources/wheat', GRASS)
    const { state, itemId } = withCard(wheat.state)
    const cell = cellOf(state, GRASS)
    const played = unwrap(play(state, itemId, cell))
    expect(villages(played)).toHaveLength(1)
    const token = villages(played)[0]
    if (token === undefined) throw new Error('no token')
    expect(mapCellOf(played.board, token)).toEqual(cell)
    expect(played.board.pieces.at(-1)?.id).toBe(token.id)
    expect(token.tileId).toBeUndefined()
    expect(played.log.at(-1)?.publicLog).toMatch(
      /^cash1981 played Barbarian Encampment item number #\d+ \(start of turn\), placing a village token on [A-Z]\d+$/,
    )
    expect(played.discardedItems.some((item) => item.id === itemId)).toBe(true)
    expect(player(played).items.some((item) => item.id === itemId)).toBe(false)
  })

  it.each([
    ['a mountain', MOUNTAIN],
    ['a desert', DESERT],
  ])('allows %s square', (_name, spot) => {
    const { state, itemId } = withCard(scene())
    const played = unwrap(play(state, itemId, cellOf(state, spot)))
    expect(villages(played)).toHaveLength(1)
  })

  it('refuses no square, a water square, an occupied square, an outskirts square, and squares off the map or without a tile', () => {
    const { state, itemId } = withCard(put(put(scene(), 'figures/redarmy', GRASS).state, 'cities/redcity2', CORNER).state)
    expect(reason(play(state, itemId))).toContain('Choose the square for the village token')
    expect(reason(play(state, itemId, cellOf(state, WATER)))).toContain('water square')
    expect(reason(play(state, itemId, cellOf(state, GRASS)))).toContain('not empty')
    expect(reason(play(state, itemId, cellOf(state, at(2, 2))))).toContain('outskirts')
    expect(reason(play(state, itemId, { column: 999, row: 999 }))).toContain('not a square of the map')
    const other = state.board.slots[1]
    if (other === undefined) throw new Error('no second slot')
    expect(reason(play(state, itemId, { column: other.x, row: other.y }))).toContain('no known terrain')
    // Nothing was played: the card is in the hand and no token lies on the map
    expect(villages(state)).toHaveLength(0)
    expect(player(state).items.some((item) => item.id === itemId)).toBe(true)
  })

  it('refuses a play outside Start of Turn, and leaves the card in the hand', () => {
    const { state, itemId } = withCard(scene(tradeTurn()))
    const error = unwrapErr(play(state, itemId, cellOf(state, GRASS)))
    expect(error).toMatchObject({ kind: 'ASSISTED_ACTION_REJECTED', status: 'wrong-phase' })
    expect(player(state).items.some((item) => item.id === itemId)).toBe(true)
    expect(villages(state)).toHaveLength(0)
  })

  it('is refused for a player who does not hold the card', () => {
    const { state, itemId } = withCard(scene())
    const result = performAssistedAction(state, {
      playerId: B,
      action: 'playCard',
      requestId: 'req-b',
      payload: { itemId, targets: [], disasterSquare: cellOf(state, GRASS) },
    })
    expect(result.ok).toBe(false)
    expect(villages(state)).toHaveLength(0)
  })
})

describe('taking Barbarian Encampment back', () => {
  it('is undone by the vote: exactly the village token it placed is taken off and the card returns', () => {
    const { state, itemId } = withCard(put(scene(), 'resources/wheat', GRASS).state)
    const played = unwrap(play(state, itemId, cellOf(state, GRASS)))
    const undone = undoByVote(played)
    expect(undone.board.pieces).toEqual(state.board.pieces)
    expect(player(undone).items.some((item) => item.id === itemId)).toBe(true)
    expect(undone.discardedItems.some((item) => item.id === itemId)).toBe(false)
    expect(undone.log.at(-1)?.publicLog).toContain('the village token was taken off')
  })

  it('leaves a village token that was there before alone when the card is undone', () => {
    // A village on another square belongs to the map, not to the card
    const before = put(scene(), VILLAGE, DESERT)
    const { state, itemId } = withCard(before.state)
    const played = unwrap(play(state, itemId, cellOf(state, GRASS)))
    expect(villages(played)).toHaveLength(2)
    const undone = undoByVote(played)
    expect(villages(undone).map((piece) => piece.id)).toEqual([before.piece.id])
  })

  it('is rewound by a cancel card', () => {
    const joust = withCardInHand(scene(), 'Jousting Tourney', D)
    const card = withCard(joust.state)
    const baseline = card.state
    const played = unwrap(play(baseline, card.itemId, cellOf(baseline, GRASS), 'target'))
    expect(villages(played)).toHaveLength(1)
    const logId = played.assistedActions.find((record) => record.id === 'target')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: D, requestId: 'cancel', command: { logId, itemId: joust.itemId } }, baseline))
    expect(villages(cancelled)).toHaveLength(0)
    expect(cancelled.board.pieces).toEqual(baseline.board.pieces)
  })

  it('cannot be taken back alone by the board Undo, and the history replays', () => {
    const { state, itemId } = withCard(scene())
    const played = unwrap(play(state, itemId, cellOf(state, GRASS)))
    expect(unwrapErr(undoLastBoardChange(played, A)).kind).toBe('BOARD_UNDO_ASSISTED')
    expect(villages(played)).toHaveLength(1)
    expect(piecesAtStep(played.board.history, played.board.history.length)).toEqual(played.board.pieces)
    expect(undoByVote(played).board.pieces).toEqual(state.board.pieces)
  })

  it('refuses the undo when the village token is gone from the board (collected), and says so', () => {
    const { state, itemId } = withCard(scene())
    const played = unwrap(play(state, itemId, cellOf(state, GRASS)))
    const token = villages(played)[0]
    if (token === undefined) throw new Error('no token')
    const gone = unwrap(removePiece(played, { playerId: A, pieceId: token.id }))
    const refusals = undoRefusals(gone)
    expect(refusals.length).toBeGreaterThan(0)
    expect(refusals.join(' ')).toContain('is no longer on the board, so Barbarian Encampment cannot be undone')
    expect(refusals.join(' ')).toContain('The village token on')
  })

  it('refuses the undo of a village token a figure collected, and tells the player to undo the collection', () => {
    const { state, itemId } = withCard(scene())
    const played = unwrap(play(state, itemId, cellOf(state, GRASS)))
    const token = mapTokensOf(played.board).find((entry) => entry.piece.assetId === 'resources/village' && entry.piece.id === villages(played)[0]?.id)
    if (token === undefined) throw new Error('no token')
    const collected = collectMapToken(played, A, token, { chineseCulture: false })
    if (collected === undefined) throw new Error('the token could not be collected')
    const refusals = undoRefusals(collected)
    expect(refusals.join(' ')).toContain('was collected, so Barbarian Encampment cannot be undone')
    expect(refusals.join(' ')).toContain('Undo the collection')
  })

  it('refuses the undo when the village token has been moved to another square', () => {
    const { state, itemId } = withCard(scene())
    const played = unwrap(play(state, itemId, cellOf(state, GRASS)))
    const token = villages(played)[0]
    if (token === undefined) throw new Error('no token')
    const target = squareCentre(played.board, cellOf(played, DESERT))
    const moved = unwrap(
      movePiece(played, { playerId: A, pieceId: token.id, x: target.x - token.width / 2, y: target.y - token.height / 2, snap: false }),
    )
    expect(villages(moved)[0] === undefined ? null : mapCellOf(moved.board, villages(moved)[0] as BoardPiece)).toEqual(cellOf(played, DESERT))
    expect(undoRefusals(moved).join(' ')).toContain('The village token has left')
  })
})

describe('what the other players see', () => {
  it('lists the squares only in the own playable list, and the token only as a board piece', () => {
    const { state, itemId } = withCard(scene())
    const own = toPlayerView(state, A).you?.playableCards.find((card) => card.itemId === itemId)
    expect(own?.squares?.length).toBeGreaterThan(0)
    expect(JSON.stringify(toPlayerView(state, B))).not.toContain(CARD)
    const played = unwrap(play(state, itemId, cellOf(state, GRASS)))
    const theirs = JSON.stringify(toPlayerView(played, B))
    expect(theirs).not.toContain('"squares"')
    expect(theirs).not.toContain('"encampment"')
    expect(theirs).not.toContain('"effect"')
    // The public line names the player, the card and the square: nothing else from the hand
    const line = played.log.at(-1)?.publicLog ?? ''
    expect(line).toMatch(/^cash1981 played Barbarian Encampment item number #\d+ \(start of turn\), placing a village token on [A-Z]\d+$/)
    expect(played.log.at(-1)?.privateLog).toBe(line)
  })
})
