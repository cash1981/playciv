/**
 * Defection, Mass Defection and Wholesale Defection (issue #362): the player picks a square on the map that holds
 * figures of another player. A Defection figure stands within 4 squares of the player's own figures or cities, a Mass
 * Defection square within 6, a Wholesale Defection square anywhere; no diagonals, and nothing on the way matters.
 * Defection kills one figure; Mass and Wholesale Defection a Great Person or up to two figures in the square.
 */

import { describe, expect, it } from 'vitest'

import { markPhasesDone } from '../src/actions/turn.js'
import { draw } from '../src/actions/draw.js'
import { answerLaterUndo, applyCancellation } from '../src/cancellation.js'
import { placePiece, removePiece, setWonderOwner, travelFigure, undoLastBoardChange } from '../src/actions/board.js'
import { performAssistedAction } from '../src/assisted.js'
import { initiateBattle } from '../src/actions/arena.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, piecesAtStep, remainingBoardAssetCount } from '../src/board.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'
import { toPlayerView } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981 as RED, ITCHI, KARANDRAS1 as BLUE, firstCivGame } from './fixture.js'

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return {
    ...base,
    players: base.players.map((candidate, index) => ({
      ...candidate,
      color: colours[index] ?? 'Yellow',
      stats: { ...candidate.stats, mvmt: '8', stacking: 4 },
    })),
  }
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

/** Blue is in Movement, where the cards are played. */
const inMovement = (state: GameState): GameState => unwrap(markPhasesDone(state, { playerId: BLUE, turnNumber: 1, upToPhase: 'CM' }))

/** Red's army stands on D2 (column 3, row 1) and Blue's army on A2: three squares apart. */
function scene(): GameState {
  return inMovement(place(place(game(), 'figures/redarmy', 3, 1), 'figures/bluearmy', 0, 1, BLUE))
}

const blue = (state: GameState): Playerhand => {
  const found = state.players.find((candidate) => candidate.playerId === BLUE)
  if (found === undefined) throw new Error('no Blue')
  return found
}

const idsOf = (state: GameState, assetPrefix: string): readonly string[] =>
  state.board.pieces.filter((piece) => piece.assetId.startsWith(assetPrefix)).map((piece) => piece.id)

const choicesOf = (state: GameState, itemId: string) =>
  playableCardsOf(state, blue(state)).find((card) => card.itemId === itemId)?.defection ?? null

const squaresOf = (state: GameState, name: string) => {
  const held = withCardInHand(state, name, BLUE)
  return choicesOf(held.state, held.itemId)?.squares ?? []
}

const play = (
  state: GameState,
  itemId: string,
  defection?: { column: number; row: number; pieceIds: readonly string[] },
  targets: readonly string[] = [RED],
) =>
  performAssistedAction(state, {
    playerId: BLUE,
    action: 'playCard',
    requestId: 'req-1',
    at: '2026-12-07T10:00:00.000Z',
    payload: { itemId, targets, ...(defection === undefined ? {} : { defection }) },
  })

const reason = (result: ReturnType<typeof play>): string => {
  const error = unwrapErr(result)
  return 'reason' in error ? String(error.reason) : JSON.stringify(error)
}

describe('the squares Defection lists', () => {
  it('lists the squares with figures of other players, with the figures, their owner and the distance', () => {
    const held = withCardInHand(scene(), 'Defection', BLUE)
    const choice = choicesOf(held.state, held.itemId)
    expect(choice).toMatchObject({ range: 4, kills: 1, greatPerson: false })
    expect(choice?.squares).toHaveLength(1)
    expect(choice?.squares[0]).toMatchObject({ column: 3, row: 1, label: 'D2', distance: 3 })
    expect(choice?.squares[0]?.figures).toEqual([
      expect.objectContaining({ label: 'Red army', kind: 'figure', ownerId: RED, ownerName: 'cash1981' }),
    ])
  })

  it('does not need a move: a figure that stands still is listed, and the own figures and cities never are', () => {
    let state = place(scene(), 'figures/bluescout', 1, 3, BLUE)
    state = place(state, 'cities/bluecapital2', 6, 6, BLUE)
    expect(squaresOf(state, 'Defection').map((square) => square.label)).toEqual(['D2'])
  })

  it('reaches four squares from the nearest own figure for Defection, six for Mass Defection and all for Wholesale', () => {
    // Blue stands on A2: a Red army on G2 is 6 away, on F2 5, on E2 4
    for (const [column, expected] of [
      [4, { Defection: true, 'Mass Defection': true, 'Wholesale Defection': true }],
      [5, { Defection: false, 'Mass Defection': true, 'Wholesale Defection': true }],
      [6, { Defection: false, 'Mass Defection': true, 'Wholesale Defection': true }],
      [7, { Defection: false, 'Mass Defection': false, 'Wholesale Defection': true }],
    ] as const) {
      const state = inMovement(place(place(game(), 'figures/redarmy', column, 1), 'figures/bluearmy', 0, 1, BLUE))
      for (const [name, listed] of Object.entries(expected)) {
        expect([name, squaresOf(state, name).length === 1]).toEqual([name, listed])
      }
    }
  })

  it('counts squares without diagonals', () => {
    // Blue on E5 is 1 column and 3 rows from Red on F2: 4 squares, not 3 as the crow flies; one more row is out
    const near = inMovement(place(place(game(), 'figures/redarmy', 5, 1), 'figures/bluearmy', 4, 4, BLUE))
    expect(squaresOf(near, 'Defection')[0]?.distance).toBe(4)
    const far = inMovement(place(place(game(), 'figures/redarmy', 5, 1), 'figures/bluearmy', 4, 5, BLUE))
    expect(squaresOf(far, 'Defection')).toEqual([])
  })

  it('measures the range from an own city too', () => {
    const state = inMovement(place(place(game(), 'figures/redarmy', 5, 1), 'cities/bluecapital2', 9, 1, BLUE))
    // The city is on J2: F2 is 4 squares away
    expect(squaresOf(state, 'Defection')[0]?.distance).toBe(4)
  })

  it('lists nothing when the player has no figure or city on the map, except for Wholesale Defection', () => {
    const state = inMovement(place(game(), 'figures/redarmy', 1, 1))
    expect(squaresOf(state, 'Defection')).toEqual([])
    expect(squaresOf(state, 'Mass Defection')).toEqual([])
    expect(squaresOf(state, 'Wholesale Defection')).toHaveLength(1)
  })

  it('lists a stack as one square with every figure of it', () => {
    let state = place(game(), 'figures/redarmy', 2, 1)
    state = place(state, 'figures/redscout', 2, 1)
    state = place(state, 'figures/redarmy', 2, 1)
    state = inMovement(place(state, 'figures/bluearmy', 0, 1, BLUE))
    const squares = squaresOf(state, 'Defection')
    expect(squares).toHaveLength(1)
    expect(squares[0]?.figures.map((figure) => figure.label)).toEqual(['Red army', 'Red scout', 'Red army'])
  })

  it('lists a Great Person for Mass Defection and Wholesale Defection, not for Defection', () => {
    const state = inMovement(place(place(game(), 'great people/builder', 3, 1), 'figures/bluearmy', 0, 1, BLUE))
    expect(squaresOf(state, 'Defection')).toEqual([])
    for (const name of ['Mass Defection', 'Wholesale Defection']) {
      const squares = squaresOf(state, name)
      expect(squares[0]?.figures).toEqual([expect.objectContaining({ kind: 'greatperson', ownerId: RED })])
    }
    // Mixed with a figure, Defection lists only the figure
    const mixed = place(state, 'figures/redscout', 3, 1)
    expect(squaresOf(mixed, 'Defection')[0]?.figures.map((figure) => figure.kind)).toEqual(['figure'])
    expect(squaresOf(mixed, 'Mass Defection')[0]?.figures.map((figure) => figure.kind)).toEqual(['greatperson', 'figure'])
  })

  it('never lists the own Great Person', () => {
    const state = inMovement(place(place(place(game(), 'great people/builder', 1, 1, BLUE), 'figures/redarmy', 3, 1), 'figures/bluearmy', 0, 1, BLUE))
    for (const name of ['Mass Defection', 'Wholesale Defection']) {
      expect(squaresOf(state, name).map((square) => square.label)).toEqual(['D2'])
    }
  })

  it('lists nothing for a card that is not a Defection', () => {
    const held = withCardInHand(scene(), 'Disoriented', BLUE)
    expect(choicesOf(held.state, held.itemId)).toBeNull()
  })
})

describe('the United Nations', () => {
  const withUnitedNations = (state: GameState, ownerId: string): GameState => {
    const placed = unwrap(placePiece(state, { playerId: ownerId, assetId: 'wonders/unitednations', x: 40, y: 700 }))
    const piece = placed.board.pieces.at(-1)
    if (piece === undefined) throw new Error('the wonder was not placed')
    return unwrap(setWonderOwner(placed, { playerId: ownerId, pieceId: piece.id, ownerId }))
  }

  it('needs the consent of the owner of the figure, and says so in the line', () => {
    const { itemId, state: held } = withCardInHand(withUnitedNations(scene(), RED), 'Defection', BLUE)
    expect(playableCardsOf(held, blue(held)).find((card) => card.itemId === itemId)?.unitedNations).toEqual([RED])
    const choice = { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }
    expect(JSON.stringify(unwrapErr(play(held, itemId, choice)))).toContain('United Nations')
    const agreed = unwrap(
      performAssistedAction(held, {
        playerId: BLUE, action: 'playCard', requestId: 'req-1', at: '2026-12-07T10:00:00.000Z',
        payload: { itemId, targets: [RED], consents: [RED], defection: choice },
      }),
    )
    expect(agreed.log.at(-1)?.publicLog).toContain('(United Nations)')
  })
})

describe('playing a Defection on a square', () => {
  it('kills the figure, records the square, names the owner and says it in the public line', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Defection', BLUE)
    const played = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
    expect(played.assistedActions.at(-1)?.effect).toMatchObject({
      kind: 'playCard',
      name: 'Defection',
      targets: [RED],
      defection: { ownerId: RED, square: { column: 3, row: 1, label: 'D2' }, pieceIds: idsOf(held, 'figures/redarmy') },
    })
    const line = played.log.at(-1)?.publicLog ?? ''
    expect(line).toContain("striking cash1981's Red army on D2 and taking it off the board")
    expect(line).toContain('targeting cash1981')
    // Only the figure left the board
    expect(played.board.pieces.map((piece) => piece.id)).toEqual(held.board.pieces.filter((piece) => !idsOf(held, 'figures/redarmy').includes(piece.id)).map((piece) => piece.id))
  })

  it('refuses a figure out of the card\'s range and says how far it is', () => {
    // A second red army within reach keeps the card playable, so the far one is what gets refused
    const state = inMovement(place(place(place(game(), 'figures/redarmy', 5, 1), 'figures/redarmy', 2, 1), 'figures/bluearmy', 0, 1, BLUE))
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const far = held.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy').slice(0, 1).map((piece) => piece.id)
    expect(reason(play(held, itemId, { column: 5, row: 1, pieceIds: far }))).toContain(
      'F2 is 5 squares from your nearest figure or city, and Defection reaches 4 squares',
    )
    const wholesale = withCardInHand(state, 'Wholesale Defection', BLUE)
    expect(play(wholesale.state, wholesale.itemId, { column: 5, row: 1, pieceIds: far }).ok).toBe(true)
  })

  it('refuses an empty square, a figure that is not on it, the wrong or no target, and the own figures', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Wholesale Defection', BLUE)
    const red = idsOf(held, 'figures/redarmy')
    expect(reason(play(held, itemId, { column: 7, row: 7, pieceIds: red }))).toContain('holds no figure')
    expect(reason(play(held, itemId, { column: 3, row: 1, pieceIds: ['not-there'] }))).toContain('Choose the figures on D2')
    expect(reason(play(held, itemId, { column: 3, row: 1, pieceIds: [] }))).toContain('Choose the figures on D2')
    expect(reason(play(held, itemId, { column: 3, row: 1, pieceIds: red }, []))).toContain('Name cash1981')
    expect(reason(play(held, itemId, { column: 3, row: 1, pieceIds: red }, [ITCHI]))).toContain('Name cash1981')
    // Blue's own army is on A2: nothing of another player stands there
    expect(reason(play(held, itemId, { column: 0, row: 1, pieceIds: idsOf(held, 'figures/bluearmy') }))).toContain('holds no figure')
  })

  it('is refused without a chosen square: the card is not only logged, it stays in the hand', () => {
    for (const name of ['Defection', 'Mass Defection', 'Wholesale Defection']) {
      const { itemId, state: held } = withCardInHand(scene(), name, BLUE)
      const refused = unwrapErr(play(held, itemId, undefined, [RED]))
      expect(refused.kind, name).toBe('ASSISTED_ACTION_REJECTED')
      expect(JSON.stringify(refused), name).toContain('Choose the figure on the map')
      expect(idsOf(held, 'figures/redarmy')).toHaveLength(1)
    }
  })

  it('is taken back by an undo vote, which returns the card and the figure', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Defection', BLUE)
    const played = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
    expect(blue(played).items.some((item) => item.id === itemId)).toBe(false)
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    let reversed = unwrap(initiateUndo(played, { logId, playerId: BLUE }))
    for (const voter of played.players.filter((candidate) => candidate.playerId !== BLUE)) {
      reversed = unwrap(vote(reversed, { logId, playerId: voter.playerId, vote: true }))
    }
    expect(blue(reversed).items.some((item) => item.id === itemId)).toBe(true)
    expect(reversed.board.pieces.map((piece) => piece.id)).toEqual(held.board.pieces.map((piece) => piece.id))
  })
})

describe('what the others see', () => {
  it('shows the squares in the own view of the player holding the card only', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Defection', BLUE)
    const card = toPlayerView(held, BLUE).you?.playableCards?.find((entry) => entry.itemId === itemId)
    expect(card?.defection?.squares).toHaveLength(1)
    const other = JSON.stringify(toPlayerView(held, RED))
    expect(other).not.toContain(itemId)
    expect(other).not.toContain('"defection"')
  })
})

describe('a Defection card with no figure to strike', () => {
  const listed = (state: GameState, name: string) => {
    const held = withCardInHand(state, name, BLUE)
    return playableCardsOf(held.state, held.state.players.find((candidate) => candidate.playerId === BLUE)!).find((candidate) => candidate.itemId === held.itemId)
  }

  it('is not playable when no figure of another player is within reach, and says how far it reaches', () => {
    const far = inMovement(place(place(game(), 'figures/redarmy', 9, 1), 'figures/bluearmy', 0, 1, BLUE))
    expect(listed(far, 'Defection')).toMatchObject({ status: 'unavailable' })
    expect(listed(far, 'Defection')?.reason).toContain('within 4 squares')
    expect(listed(far, 'Wholesale Defection')).toMatchObject({ status: 'ready' })
  })

  it('is not playable with no figure of another player on the map at all', () => {
    const none = inMovement(place(game(), 'figures/bluearmy', 0, 1, BLUE))
    expect(listed(none, 'Wholesale Defection')).toMatchObject({ status: 'unavailable' })
  })

  it('is playable once a figure comes into reach', () => {
    expect(listed(scene(), 'Defection')).toMatchObject({ status: 'ready' })
  })
})

describe('the figures it kills', () => {
  const stack = (): GameState => {
    let state = place(game(), 'figures/redarmy', 2, 1)
    state = place(state, 'figures/redscout', 2, 1)
    state = place(state, 'figures/redarmy', 2, 1)
    return inMovement(place(state, 'figures/bluearmy', 0, 1, BLUE))
  }
  const reds = (state: GameState): readonly string[] => idsOf(state, 'figures/red')

  it('lets Defection kill exactly one figure of a stack, the one the player chose', () => {
    const { itemId, state: held } = withCardInHand(stack(), 'Defection', BLUE)
    const ids = reds(held)
    const at = { column: 2, row: 1 }
    expect(reason(play(held, itemId, { ...at, pieceIds: ids.slice(0, 2) }))).toContain('kills one figure')
    expect(reason(play(held, itemId, { ...at, pieceIds: ids }))).toContain('kills one figure')
    expect(reason(play(held, itemId, { ...at, pieceIds: [ids[0] ?? '', ids[0] ?? ''] }))).toContain('Choose the figures')
    const played = unwrap(play(held, itemId, { ...at, pieceIds: [ids[1] ?? ''] }))
    expect(reds(played)).toEqual(ids.filter((id) => id !== ids[1]))
    expect(played.assistedActions.at(-1)?.effect).toMatchObject({ defection: { pieceIds: [ids[1]] } })
  })

  it('lets Mass Defection and Wholesale Defection kill up to two of three figures', () => {
    for (const name of ['Mass Defection', 'Wholesale Defection']) {
      const { itemId, state: held } = withCardInHand(stack(), name, BLUE)
      const ids = reds(held)
      const at = { column: 2, row: 1 }
      expect(choicesOf(held, itemId)?.kills).toBe(2)
      expect(reason(play(held, itemId, { ...at, pieceIds: ids }))).toContain('up to 2 figures')
      const two = unwrap(play(held, itemId, { ...at, pieceIds: ids.slice(0, 2) }))
      expect(reds(two)).toHaveLength(1)
      expect(two.log.at(-1)?.publicLog).toContain('taking them off the board')
      const one = unwrap(play(held, itemId, { ...at, pieceIds: ids.slice(2) }))
      expect(reds(one)).toHaveLength(2)
    }
  })

  it('kills a Great Person alone, never together with a figure, and never with Defection', () => {
    const state = inMovement(place(place(place(game(), 'great people/builder', 3, 1), 'figures/redscout', 3, 1), 'figures/bluearmy', 0, 1, BLUE))
    const person = idsOf(state, 'great people/')
    const scout = idsOf(state, 'figures/redscout')
    const at = { column: 3, row: 1 }
    const mass = withCardInHand(state, 'Mass Defection', BLUE)
    expect(reason(play(mass.state, mass.itemId, { ...at, pieceIds: [...person, ...scout] }))).toContain('a Great Person or up to 2 figures')
    const killed = unwrap(play(mass.state, mass.itemId, { ...at, pieceIds: person }))
    expect(idsOf(killed, 'great people/')).toHaveLength(0)
    expect(reds(killed)).toEqual(scout)
    expect(killed.log.at(-1)?.publicLog).toContain("striking cash1981's")
    const plain = withCardInHand(state, 'Defection', BLUE)
    expect(reason(play(plain.state, plain.itemId, { ...at, pieceIds: person }))).toContain('Choose the figures on D2')
  })

  it('refuses figures of two players in one card, which names one', () => {
    let state = place(game(), 'figures/redarmy', 2, 1)
    state = place(state, 'figures/greenarmy', 2, 1, ITCHI)
    state = inMovement(place(state, 'figures/bluearmy', 0, 1, BLUE))
    const { itemId, state: held } = withCardInHand(state, 'Mass Defection', BLUE)
    const both = [...idsOf(held, 'figures/redarmy'), ...idsOf(held, 'figures/greenarmy')]
    expect(reason(play(held, itemId, { column: 2, row: 1, pieceIds: both }))).toContain('one player')
  })

  it('lists no square whose figure has left the board', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Defection', BLUE)
    const army = idsOf(held, 'figures/redarmy')
    const gone = unwrap(removePiece(held, { playerId: RED, pieceId: army[0] ?? '' }))
    // With no figure left in reach the card is not playable at all
    expect(reason(play(gone, itemId, { column: 3, row: 1, pieceIds: army }))).toContain('nothing to strike')
  })

  it('puts the figures back, in the same place in the stack, when an undo vote takes the card back', () => {
    const { itemId, state: held } = withCardInHand(stack(), 'Mass Defection', BLUE)
    const played = unwrap(play(held, itemId, { column: 2, row: 1, pieceIds: reds(held).slice(0, 2) }))
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    let current = unwrap(initiateUndo(played, { logId, playerId: BLUE }))
    for (const voter of played.players.filter((candidate) => candidate.playerId !== BLUE)) {
      current = unwrap(vote(current, { logId, playerId: voter.playerId, vote: true }))
    }
    expect(current.board.pieces.map((piece) => piece.id)).toEqual(held.board.pieces.map((piece) => piece.id))
    expect(blue(current).items.some((item) => item.id === itemId)).toBe(true)
  })

  it('puts a figure back just below the piece that lay above it, also when the stack has shifted since', () => {
    // Blue's army is the lowest piece, then Red's army (struck), then Red's scout above it
    let state = place(game(), 'figures/bluearmy', 0, 1, BLUE)
    state = place(state, 'figures/redarmy', 2, 1)
    state = inMovement(place(state, 'figures/redscout', 2, 1))
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const [army] = idsOf(held, 'figures/redarmy')
    const [scout] = idsOf(held, 'figures/redscout')
    const played = unwrap(play(held, itemId, { column: 2, row: 1, pieceIds: [army ?? ''] }))
    // The piece under them leaves, so every index below the scout moves down by one
    const shifted = unwrap(removePiece(played, { playerId: BLUE, pieceId: idsOf(played, 'figures/bluearmy')[0] ?? '' }))
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    let current = unwrap(initiateUndo(shifted, { logId, playerId: BLUE }))
    for (const voter of shifted.players.filter((candidate) => candidate.playerId !== BLUE)) {
      current = unwrap(vote(current, { logId, playerId: voter.playerId, vote: true }))
    }
    const order = current.board.pieces.map((piece) => piece.id).filter((id) => id === army || id === scout)
    expect(order).toEqual([army, scout])
  })

  it('puts a struck figure that was on top back on top', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Defection', BLUE)
    const army = idsOf(held, 'figures/redarmy')[0] ?? ''
    const played = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: [army] }))
    // A piece placed after the strike lies above where the army was
    const later = place(played, 'figures/redscout', 5, 5)
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    let current = unwrap(initiateUndo(later, { logId, playerId: BLUE }))
    for (const voter of later.players.filter((candidate) => candidate.playerId !== BLUE)) {
      current = unwrap(vote(current, { logId, playerId: voter.playerId, vote: true }))
    }
    expect(current.board.pieces.map((piece) => piece.id)).toContain(army)
  })

  it('is not taken back when the place the army freed in the supply has been used', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Defection', BLUE)
    const army = findBoardAsset('figures/redarmy')
    if (army === undefined) throw new Error('no army')
    let state = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
    const logId = state.assistedActions.at(-1)?.logId ?? ''
    for (let column = 0; (remainingBoardAssetCount(army, state.board.pieces, state.players.length) ?? 0) > 0; column += 1) {
      state = place(state, 'figures/redarmy', column, 9)
    }
    let current = unwrap(initiateUndo(state, { logId, playerId: BLUE }))
    let refused: unknown = null
    for (const voter of state.players.filter((candidate) => candidate.playerId !== BLUE)) {
      const next = vote(current, { logId, playerId: voter.playerId, vote: true })
      if (!next.ok) refused = next.error
      else current = next.value
    }
    expect(JSON.stringify(refused)).toContain('would use more of the supply than is left')
  })

  it('cannot be taken back by the board Undo alone, which would bring the figures back without the card', () => {
    const { itemId, state: held } = withCardInHand(scene(), 'Defection', BLUE)
    const played = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
    expect(unwrapErr(undoLastBoardChange(played, BLUE)).kind).toBe('BOARD_UNDO_ASSISTED')
  })

  it('is rewound by a cancel card, which brings the figures back, and again taken off by a counter of that cancel', () => {
    const { itemId, state: base } = withCardInHand(scene(), 'Defection', BLUE)
    const joust = withCardInHand(base, 'Jousting Tourney', ITCHI)
    const tv = withCardInHand(joust.state, 'Primetime TV', RED)
    const baseline = tv.state
    const played = unwrap(play(baseline, itemId, { column: 3, row: 1, pieceIds: idsOf(baseline, 'figures/redarmy') }))
    expect(reds(played)).toHaveLength(0)
    const strikeLog = played.assistedActions.find((record) => record.id === 'req-1')?.logId ?? ''

    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId: strikeLog, itemId: joust.itemId } }, baseline))
    expect(reds(cancelled)).toEqual(reds(baseline))

    const countered = unwrap(applyCancellation(cancelled, { playerId: RED, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: tv.itemId } }, played))
    expect(reds(countered)).toHaveLength(0)
  })

  it('is taken back alone when play went on after it: later play stays, and the owner is asked about it', () => {
    const { itemId, state: base } = withCardInHand(scene(), 'Defection', BLUE)
    const joust = withCardInHand(base, 'Jousting Tourney', ITCHI)
    const baseline = joust.state
    const played = unwrap(play(baseline, itemId, { column: 3, row: 1, pieceIds: idsOf(baseline, 'figures/redarmy') }))
    expect(reds(played)).toHaveLength(0)
    const strikeLog = played.assistedActions.find((record) => record.id === 'req-1')?.logId ?? ''
    // The striker plays on: a draw after the card, in the log
    const later = unwrap(draw(played, { playerId: BLUE, sheetName: 'HUTS', confirmedOutOfTurn: true }))
    const hand = (state: GameState): number => state.players.find((p) => p.playerId === BLUE)?.items.length ?? 0

    const cancelled = unwrap(applyCancellation(later, { playerId: ITCHI, requestId: 'cancel', command: { logId: strikeLog, itemId: joust.itemId } }, baseline))
    // The struck figures are back, what the striker drew afterwards is still in their hand
    expect(reds(cancelled)).toEqual(reds(baseline))
    expect(hand(cancelled)).toBe(hand(later))
    expect(cancelled.assistedActions.find((record) => record.id === 'req-1')?.status).toBe('cancelled')
    expect(cancelled.cancellations?.pending).toMatchObject({ ownerId: BLUE })

    // Undo everything after it: the draw goes too, the struck figures stay back
    const undone = unwrap(answerLaterUndo(cancelled, { playerId: BLUE, requestId: 'answer', undo: true }, baseline))
    expect(reds(undone)).toEqual(reds(baseline))
    expect(hand(undone)).toBe(hand(baseline) - 1)
  })

  it('undoes the moves on the map too when the owner undoes everything after it, and the board history stays', () => {
    const { itemId, state: base } = withCardInHand(scene(), 'Defection', BLUE)
    const joust = withCardInHand(base, 'Jousting Tourney', ITCHI)
    const tv = withCardInHand(joust.state, 'Primetime TV', RED)
    const baseline = tv.state
    const played = unwrap(play(baseline, itemId, { column: 3, row: 1, pieceIds: idsOf(baseline, 'figures/redarmy') }))
    const strikeLog = played.assistedActions.find((record) => record.id === 'req-1')?.logId ?? ''
    const army = played.board.pieces.find((piece) => piece.assetId === 'figures/bluearmy')
    if (army === undefined) throw new Error('no army')
    const moved = unwrap(travelFigure(played, { playerId: BLUE, pieceId: army.id, column: 1, row: 1 }))
    const armyAt = (state: GameState) => state.board.pieces.find((piece) => piece.id === army.id)
    expect(armyAt(moved)).not.toMatchObject({ x: armyAt(baseline)?.x })

    const cancelled = unwrap(applyCancellation(moved, { playerId: ITCHI, requestId: 'cancel', command: { logId: strikeLog, itemId: joust.itemId } }, baseline))
    // Kept: the army stays where it moved
    expect(armyAt(cancelled)).toEqual(armyAt(moved))
    const undone = unwrap(answerLaterUndo(cancelled, { playerId: BLUE, requestId: 'answer', undo: true }, baseline))
    // Undone: the army is back, the struck figures stay back
    expect(armyAt(undone)).toEqual(armyAt(baseline))
    expect(reds(undone)).toEqual(reds(baseline))
    // The history of what happened is still there, with the undoing added, and replaying it gives the board
    const history = undone.board.history
    expect(history.slice(0, moved.board.history.length)).toEqual(moved.board.history)
    expect(history.at(-1)).toMatchObject({ playerId: 'System', change: { kind: 'undoOf' } })
    expect(history.at(-1)?.description).toContain('moved Blue army')
    expect(piecesAtStep(history, history.length)).toEqual(undone.board.pieces)
    // Stepping back one entry shows the board as it was before the undoing
    expect(piecesAtStep(history, history.length - 1)).toEqual(piecesAtStep(cancelled.board.history, cancelled.board.history.length))
    // The board Undo cannot walk back into it
    expect(unwrapErr(undoLastBoardChange(undone, BLUE)).kind).toBeDefined()
    // A counter brings the move back, still with the whole history
    const countered = unwrap(applyCancellation(undone, { playerId: RED, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: tv.itemId } }, moved))
    expect(armyAt(countered)).toEqual(armyAt(moved))
    expect(piecesAtStep(countered.board.history, countered.board.history.length)).toEqual(countered.board.pieces)
    expect(countered.board.history.length).toBeGreaterThan(undone.board.history.length)
  })
})

describe('the phase a Defection card can be played in', () => {
  const NAMES = ['Defection', 'Mass Defection', 'Wholesale Defection']
  const finish = (state: GameState, playerId: string, upToPhase: 'TRADE' | 'CM' | 'MOVEMENT' | 'RESEARCH') =>
    unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase }))
  /** The board of `scene`, with every player in City Management: nobody is in Movement. */
  const nobodyMoving = (): GameState => {
    const state = place(place(game(), 'figures/redarmy', 3, 1), 'figures/bluearmy', 0, 1, BLUE)
    return state.players.reduce((current, player) => finish(current, player.playerId, 'TRADE'), state)
  }
  const listed = (state: GameState, itemId: string) => playableCardsOf(state, blue(state)).find((card) => card.itemId === itemId)

  it('is played while another player is in Movement and the owner is not', () => {
    for (const name of NAMES) {
      const { itemId, state: held } = withCardInHand(finish(nobodyMoving(), RED, 'CM'), name, BLUE)
      expect(listed(held, itemId), name).toMatchObject({ status: 'ready', anyPlayersMovement: true })
      expect(listed(held, itemId)?.reason, name).toContain('cash1981 is in it')
      const played = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
      expect(played.log.at(-1)?.publicLog, name).toContain('(movement)')
      expect(idsOf(played, 'figures/redarmy'), name).toHaveLength(0)
    }
  })

  it('is played by an owner who has finished the whole turn, while another player is in Movement', () => {
    const state = finish(finish(nobodyMoving(), BLUE, 'RESEARCH'), RED, 'CM')
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    expect(listed(held, itemId)).toMatchObject({ status: 'ready' })
    const played = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
    expect(played.log.at(-1)?.publicLog).toContain('(movement)')
  })

  it('is still played after another player has ended their movement, or their whole turn', () => {
    for (const upTo of ['MOVEMENT', 'RESEARCH'] as const) {
      const { itemId, state: held } = withCardInHand(finish(nobodyMoving(), RED, upTo), 'Defection', BLUE)
      expect(listed(held, itemId), upTo).toMatchObject({ status: 'ready', anyPlayersMovement: true })
      expect(listed(held, itemId)?.reason, upTo).toContain('has moved')
      const played = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
      expect(idsOf(played, 'figures/redarmy'), upTo).toHaveLength(0)
    }
  })

  it('is refused while nobody is in Movement and no other player has moved', () => {
    for (const state of [nobodyMoving(), finish(nobodyMoving(), BLUE, 'MOVEMENT')]) {
      for (const name of NAMES) {
        const { itemId, state: held } = withCardInHand(state, name, BLUE)
        expect(listed(held, itemId), name).toMatchObject({ status: 'wrong-phase' })
        expect(listed(held, itemId)?.anyPlayersMovement, name).toBeUndefined()
        const refused = reason(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
        expect(refused, name).toContain('no other player has moved')
      }
    }
  })

  it('can strike a figure in a battle that has already started, since a third player may only respond later', () => {
    const fighting = unwrap(initiateBattle(scene(), { initiatorId: RED, opponentId: ITCHI }))
    const { itemId, state: held } = withCardInHand(fighting, 'Defection', BLUE)
    expect(listed(held, itemId)).toMatchObject({ status: 'ready' })
    const played = unwrap(play(held, itemId, { column: 3, row: 1, pieceIds: idsOf(held, 'figures/redarmy') }))
    expect(idsOf(played, 'figures/redarmy')).toHaveLength(0)
    expect(played.battle).toEqual(held.battle)
  })

  it('leaves other Movement cards to the owner\'s own Movement', () => {
    const { itemId, state: held } = withCardInHand(finish(nobodyMoving(), RED, 'CM'), 'Sabotage', BLUE)
    expect(listed(held, itemId)).toMatchObject({ status: 'wrong-phase' })
    expect(listed(held, itemId)?.anyPlayersMovement).toBeUndefined()
  })
})
