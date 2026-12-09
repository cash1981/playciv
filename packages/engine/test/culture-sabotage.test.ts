/**
 * Sabotage, Catastrophe and Disaster: the player picks buildings of other players on the map. Sabotage reaches 4 squares
 * from the player's own figures and cities, Catastrophe 6, Disaster any distance (and two buildings); no diagonals, and
 * nothing on the way matters. A building is destroyed at once and returns to the market.
 */

import { describe, expect, it } from 'vitest'

import { placePiece, undoLastBoardChange } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { performAssistedAction } from '../src/assisted.js'
import { applyCancellation } from '../src/cancellation.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, remainingBoardAssetCount } from '../src/board.js'
import { initiateUndo, vote as voteOn } from '../src/actions/undo.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981 as RED, ITCHI, KARANDRAS1 as BLUE, firstCivGame } from './fixture.js'

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return { ...base, players: base.players.map((candidate, index) => ({ ...candidate, color: colours[index] ?? 'Yellow' })) }
}

function place(state: GameState, assetId: string, column: number, row: number, playerId = RED): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(
    placePiece(coverMap(state), {
      playerId,
      assetId,
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
      y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
    }),
  )
}

/** Red's city on C2 with a Library on D2 (3 squares from Blue's army on A2) and a Market on D3 (4 squares). */
function scene(): GameState {
  let state = place(game(), 'cities/redcity2', 2, 1)
  state = place(state, 'buildings/library', 3, 1)
  state = place(state, 'buildings/market', 3, 2)
  return place(state, 'figures/bluearmy', 0, 1, BLUE)
}

const blue = (state: GameState): Playerhand => {
  const found = state.players.find((candidate) => candidate.playerId === BLUE)
  if (found === undefined) throw new Error('no Blue')
  return found
}

const idsOf = (state: GameState, assetId: string): readonly string[] =>
  state.board.pieces.filter((piece) => piece.assetId === assetId).map((piece) => piece.id)

const choicesOf = (state: GameState, itemId: string) => playableCardsOf(state, blue(state)).find((card) => card.itemId === itemId)?.sabotage ?? null

const squaresOf = (state: GameState, name: string) => {
  const held = withCardInHand(state, name, BLUE)
  return choicesOf(held.state, held.itemId)?.squares ?? []
}

const play = (state: GameState, itemId: string, pieceIds?: readonly string[], targets: readonly string[] = [RED]) =>
  performAssistedAction(state, {
    playerId: BLUE,
    action: 'playCard',
    requestId: 'req-1',
    at: '2026-12-07T10:00:00.000Z',
    payload: { itemId, targets, ...(pieceIds === undefined ? {} : { sabotage: { pieceIds } }) },
  })

const reason = (result: ReturnType<typeof play>): string => {
  const error = unwrapErr(result)
  return 'reason' in error ? String(error.reason) : JSON.stringify(error)
}

describe('the buildings Sabotage lists', () => {
  it('lists the squares with buildings of other players, with the building, its owner and the distance', () => {
    const held = withCardInHand(scene(), 'Sabotage', BLUE)
    const choice = choicesOf(held.state, held.itemId)
    expect(choice).toMatchObject({ range: 4, destroys: 1 })
    expect(choice?.squares.map((square) => [square.label, square.distance])).toEqual([['D2', 3], ['D3', 4]])
    expect(choice?.squares[0]?.buildings).toEqual([expect.objectContaining({ label: 'Library', ownerId: RED, ownerName: 'cash1981' })])
  })

  it('reaches four squares for Sabotage, six for Catastrophe and all for Disaster', () => {
    // Blue stands on A2: a Market on F2 (beside a Red city) is 5 squares away, on G2 6 and on H2 7
    for (const [column, expected] of [
      [5, { Sabotage: false, Catastrophe: true, Disaster: true }],
      [6, { Sabotage: false, Catastrophe: true, Disaster: true }],
      [7, { Sabotage: false, Catastrophe: false, Disaster: true }],
    ] as const) {
      const state = place(place(place(game(), 'cities/redcity2', column + 1, 1), 'buildings/market', column, 1), 'figures/bluearmy', 0, 1, BLUE)
      for (const [name, listed] of Object.entries(expected)) {
        expect([name, squaresOf(state, name).some((square) => square.column === column)]).toEqual([name, listed])
      }
    }
  })

  it('measures the range from an own city too, and counts no diagonals', () => {
    const fromCity = place(place(place(game(), 'cities/redcity2', 8, 1), 'buildings/market', 9, 1), 'cities/bluecity2', 5, 1, BLUE)
    // The Blue city is on F2 and the Market on J2: 4 squares
    expect(squaresOf(fromCity, 'Sabotage').find((square) => square.column === 9)?.distance).toBe(4)
    // Blue on E5 is 1 column and 3 rows from D2: 4 squares, not 3 as the crow flies
    const state = place(place(place(game(), 'cities/redcity2', 2, 1), 'buildings/library', 3, 1), 'figures/bluearmy', 4, 4, BLUE)
    expect(squaresOf(state, 'Sabotage')[0]?.distance).toBe(4)
  })

  it('lists nothing without an own figure or city, except for Disaster', () => {
    const state = place(place(game(), 'cities/redcity2', 2, 1), 'buildings/library', 3, 1)
    expect(squaresOf(state, 'Sabotage')).toEqual([])
    expect(squaresOf(state, 'Catastrophe')).toEqual([])
    expect(squaresOf(state, 'Disaster')).toHaveLength(1)
  })

  it('takes the owner of a building outside every city from the player who placed it, and lists one with no owner nowhere', () => {
    const lone = place(place(game(), 'buildings/library', 3, 1), 'figures/bluearmy', 0, 1, BLUE)
    expect(squaresOf(lone, 'Sabotage')[0]?.buildings).toEqual([expect.objectContaining({ label: 'Library', ownerId: RED })])
    const nobody = { ...lone, board: { ...lone.board, pieces: lone.board.pieces.map((piece) => (piece.category === 'building' ? { ...piece, placedBy: null } : piece)) } }
    expect(squaresOf(nobody, 'Sabotage')).toEqual([])
  })

  it('never lists an own building, a wonder, or a card that does not destroy buildings', () => {
    let state = place(game(), 'cities/bluecity2', 2, 1, BLUE)
    state = place(state, 'buildings/library', 3, 1, BLUE)
    state = place(state, 'wonders/pyramids', 5, 5)
    expect(squaresOf(state, 'Disaster')).toEqual([])
    const defection = withCardInHand(scene(), 'Defection', BLUE)
    expect(choicesOf(defection.state, defection.itemId)).toBeNull()
  })
})

describe('playing Sabotage on a building', () => {
  it('destroys the building, returns it to the market, names the owner and says it in the public line', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Sabotage', BLUE)
    const library = idsOf(held, 'buildings/library')
    const asset = findBoardAsset('buildings/library')
    if (asset === undefined) throw new Error('no library')
    const before = remainingBoardAssetCount(asset, held.board.pieces, held.players.length)
    const played = unwrap(play(held, itemId, library))
    expect(played.assistedActions.at(-1)?.effect).toMatchObject({ kind: 'playCard', name: 'Sabotage', targets: [RED], sabotage: { ownerIds: [RED], pieceIds: library } })
    const line = played.log.at(-1)?.publicLog ?? ''
    expect(line).toContain("destroying cash1981's Library on D2 and returning it to the market")
    expect(line).toContain('targeting cash1981')
    expect(idsOf(played, 'buildings/library')).toEqual([])
    expect(idsOf(played, 'buildings/market')).toHaveLength(1)
    expect(remainingBoardAssetCount(asset, played.board.pieces, played.players.length)).toBe((before ?? 0) + 1)
  })

  it('refuses a building out of reach, one of the own, none, two for Sabotage, or the wrong target', () => {
    const state = place(scene(), 'buildings/market', 6, 1)
    const { itemId, state: held } = withCardInHand(state, 'Sabotage', BLUE)
    const [near, far] = [idsOf(held, 'buildings/library')[0] ?? '', idsOf(held, 'buildings/market').find((id) => id !== idsOf(scene(), 'buildings/market')[0]) ?? '']
    expect(reason(play(held, itemId, [far]))).toContain('is 6 squares from your nearest figure or city, and Sabotage reaches 4 squares')
    expect(reason(play(held, itemId, ['not-there']))).toContain('Choose the buildings of other players')
    expect(reason(play(held, itemId, []))).toContain('Choose the buildings of other players')
    expect(reason(play(held, itemId, [near, near]))).toContain('Choose the buildings of other players')
    expect(reason(play(held, itemId, [near, idsOf(held, 'buildings/market')[0] ?? '']))).toContain('Sabotage destroys one building')
    expect(reason(play(held, itemId, [near], []))).toContain('Name cash1981')
    expect(reason(play(held, itemId, [near], [ITCHI]))).toContain('Name cash1981')
    const own = withCardInHand(place(place(scene(), 'cities/bluecity2', 8, 1, BLUE), 'buildings/library', 9, 1, BLUE), 'Sabotage', BLUE)
    expect(reason(play(own.state, own.itemId, [idsOf(own.state, 'buildings/library').find((id) => !idsOf(scene(), 'buildings/library').includes(id)) ?? '']))).toContain('Choose the buildings of other players')
  })

  it('reaches six squares with Catastrophe', () => {
    const state = place(scene(), 'buildings/market', 6, 1)
    const { itemId, state: held } = withCardInHand(state, 'Catastrophe', BLUE)
    const far = idsOf(held, 'buildings/market').find((id) => !idsOf(scene(), 'buildings/market').includes(id)) ?? ''
    const played = unwrap(play(held, itemId, [far]))
    expect(idsOf(played, 'buildings/market')).toHaveLength(1)
    expect(played.log.at(-1)?.publicLog).toContain("destroying cash1981's Market on G2")
  })

  it('is refused without a chosen building: the card is not only logged, it stays in the hand', () => {
    for (const name of ['Sabotage', 'Catastrophe', 'Disaster']) {
      const { itemId, state: held } = withCardInHand(scene(), name, BLUE)
      const refused = unwrapErr(play(held, itemId, undefined, [RED]))
      expect(refused.kind, name).toBe('ASSISTED_ACTION_REJECTED')
      expect(JSON.stringify(refused), name).toContain('Choose the building on the map')
      expect(idsOf(held, 'buildings/library')).toHaveLength(1)
    }
  })
})

describe('Disaster', () => {
  const twoCities = (): GameState => {
    let state = place(scene(), 'cities/greencity2', 8, 6, ITCHI)
    state = place(state, 'buildings/granary', 9, 6, ITCHI)
    return state
  }

  it('destroys up to two buildings, of different players and at any distance, naming both owners', () => {
    const { itemId, state: held } = withCardInHand(twoCities(), 'Disaster', BLUE)
    const pieceIds = [idsOf(held, 'buildings/library')[0] ?? '', idsOf(held, 'buildings/granary')[0] ?? '']
    expect(reason(play(held, itemId, pieceIds, [RED]))).toContain('Name ')
    const played = unwrap(play(held, itemId, pieceIds, [RED, ITCHI]))
    expect(idsOf(played, 'buildings/library')).toEqual([])
    expect(idsOf(played, 'buildings/granary')).toEqual([])
    expect(played.log.at(-1)?.publicLog).toContain("destroying cash1981's Library on D2 and Itchi's Granary on J7 and returning them to the market")
  })

  it('refuses three buildings', () => {
    const { itemId, state: held } = withCardInHand(twoCities(), 'Disaster', BLUE)
    const pieceIds = ['buildings/library', 'buildings/market', 'buildings/granary'].map((asset) => idsOf(held, asset)[0] ?? '')
    expect(reason(play(held, itemId, pieceIds, [RED, ITCHI]))).toContain('Disaster destroys up to 2 buildings')
  })
})

describe('when the cards can be played', () => {
  it('is Start of Turn only: ready there, and not ready once the player has moved on to Trade', () => {
    for (const name of ['Sabotage', 'Catastrophe', 'Disaster']) {
      const held = withCardInHand(scene(), name, BLUE)
      const listed = (state: GameState) => playableCardsOf(state, blue(state)).find((candidate) => candidate.itemId === held.itemId)
      expect(listed(held.state)).toMatchObject({ timings: ['SOT'], status: 'ready' })
      const inTrade = unwrap(markPhasesDone(held.state, { playerId: BLUE, turnNumber: 1, upToPhase: 'SOT' }))
      expect(listed(inTrade)).toMatchObject({ status: 'wrong-phase' })
      expect(unwrapErr(play(inTrade, held.itemId, idsOf(inTrade, 'buildings/library'))).kind).toBe('ASSISTED_ACTION_REJECTED')
    }
  })
})

describe('a card with no building to play it on', () => {
  const listed = (state: GameState, name: string) => {
    const held = withCardInHand(state, name, BLUE)
    return { held, card: playableCardsOf(held.state, blue(held.state)).find((candidate) => candidate.itemId === held.itemId) }
  }

  it('is not playable, and says how far it reaches, when no building of another player is in reach', () => {
    // Blue's army on A2 is 9 squares from the Library on J2: out of reach of Sabotage (4) and Catastrophe (6), Disaster has no limit
    const far = place(place(place(game(), 'cities/redcity2', 8, 1), 'buildings/library', 9, 1), 'figures/bluearmy', 0, 1, BLUE)
    const sabotage = listed(far, 'Sabotage')
    expect(sabotage.card).toMatchObject({ status: 'unavailable' })
    expect(sabotage.card?.reason).toContain('within 4 squares')
    expect(unwrapErr(play(sabotage.held.state, sabotage.held.itemId, undefined, [RED])).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(listed(far, 'Catastrophe').card).toMatchObject({ status: 'unavailable' })
    expect(listed(far, 'Disaster').card).toMatchObject({ status: 'ready' })
  })

  it('is not playable with no figure or city on the map, and Disaster with no building of another player at all', () => {
    const none = place(game(), 'cities/redcity2', 2, 1)
    expect(listed(none, 'Sabotage').card).toMatchObject({ status: 'unavailable' })
    const disaster = listed(place(game(), 'figures/bluearmy', 0, 1, BLUE), 'Disaster').card
    expect(disaster).toMatchObject({ status: 'unavailable' })
    expect(disaster?.reason).toContain('No building of another player is on the map')
  })

  it('is playable as soon as a building comes into reach', () => {
    expect(listed(scene(), 'Sabotage').card).toMatchObject({ status: 'ready' })
  })
})

describe('taking the destruction back', () => {
  it('is taken back by an undo vote, which returns the card and the building in the same place', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Sabotage', BLUE)
    const played = unwrap(play(held, itemId, idsOf(held, 'buildings/library')))
    expect(blue(played).items.some((item) => item.id === itemId)).toBe(false)
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    let reversed = unwrap(initiateUndo(played, { logId, playerId: BLUE }))
    for (const voter of played.players.filter((candidate) => candidate.playerId !== BLUE)) {
      reversed = unwrap(voteOn(reversed, { logId, playerId: voter.playerId, vote: true }))
    }
    expect(blue(reversed).items.some((item) => item.id === itemId)).toBe(true)
    expect(reversed.board.pieces.map((piece) => piece.id)).toEqual(held.board.pieces.map((piece) => piece.id))
  })

  const vote = (state: GameState, logId: string): ReturnType<typeof unwrapErr> | GameState => {
    let reversed = unwrap(initiateUndo(state, { logId, playerId: BLUE }))
    for (const voter of state.players.filter((candidate) => candidate.playerId !== BLUE)) {
      const next = voteOn(reversed, { logId, playerId: voter.playerId, vote: true })
      if (!next.ok) return next.error
      reversed = next.value
    }
    return reversed
  }

  it('is not taken back when another building now stands on the square', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Sabotage', BLUE)
    const played = unwrap(play(held, itemId, idsOf(held, 'buildings/library')))
    const rebuilt = place(played, 'buildings/library', 3, 1)
    const refused = vote(rebuilt, played.assistedActions.at(-1)?.logId ?? '')
    expect(JSON.stringify(refused)).toContain('now stands on D2, so Library cannot be put back')
  })

  it('is taken back when another building shared the square all along, and refused when a newcomer stands there', () => {
    // A Market was already on D2 beside the Library: the square holds two buildings
    const shared = place(scene(), 'buildings/granary', 3, 1)
    const { itemId, state: held } = withCardInHand(shared, 'Sabotage', BLUE)
    const library = idsOf(held, 'buildings/library')
    const played = unwrap(play(held, itemId, library))
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    const restored = vote(played, logId)
    expect('board' in (restored as object)).toBe(true)
    expect(idsOf(restored as GameState, 'buildings/library')).toEqual(library)
    // A building that came to the square after the card is a newcomer
    const crowded = place(played, 'buildings/market', 3, 1)
    expect(JSON.stringify(vote(crowded, logId))).toContain('now stands on D2, so Library cannot be put back')
  })

  it('is not taken back when the place it freed in the supply has been used', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Sabotage', BLUE)
    const library = findBoardAsset('buildings/library')
    if (library === undefined) throw new Error('no library')
    let state = unwrap(play(held, itemId, idsOf(held, 'buildings/library')))
    const logId = state.assistedActions.at(-1)?.logId ?? ''
    // Another player builds Libraries elsewhere until none is left in the market
    for (let column = 0; (remainingBoardAssetCount(library, state.board.pieces, state.players.length) ?? 0) > 0; column += 1) {
      state = place(state, 'buildings/library', column, 9)
    }
    expect(JSON.stringify(vote(state, logId))).toContain('would use more of the supply than is left')
  })

  it('cannot be taken back by the board Undo alone, which would bring the building back without the card', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Sabotage', BLUE)
    const played = unwrap(play(held, itemId, idsOf(held, 'buildings/library')))
    expect(unwrapErr(undoLastBoardChange(played, BLUE)).kind).toBe('BOARD_UNDO_ASSISTED')
  })

  it('is rewound by a cancel card, which brings the building back, and again destroyed by a counter of that cancel', () => {
    const { itemId, state: base } = withCardInHand(scene(), 'Sabotage', BLUE)
    const joust = withCardInHand(base, 'Jousting Tourney', ITCHI)
    const tv = withCardInHand(joust.state, 'Primetime TV', RED)
    const baseline = tv.state
    const played = unwrap(play(baseline, itemId, idsOf(baseline, 'buildings/library')))
    expect(idsOf(played, 'buildings/library')).toHaveLength(0)
    const log = played.assistedActions.find((record) => record.id === 'req-1')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId: log, itemId: joust.itemId } }, baseline))
    expect(idsOf(cancelled, 'buildings/library')).toHaveLength(1)
    const countered = unwrap(applyCancellation(cancelled, { playerId: RED, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: tv.itemId } }, played))
    expect(idsOf(countered, 'buildings/library')).toHaveLength(0)
  })
})
