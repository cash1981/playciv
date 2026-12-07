/**
 * Defection, Mass Defection and Wholesale Defection played against a move in the log (issue #362): the player picks the
 * move of another player this turn and the square of its route the figure is on when the card strikes. A Defection
 * square lies within 4 squares of the player's own figures or cities, a Mass Defection square within 6, a Wholesale
 * Defection square anywhere; no diagonals.
 */

import { describe, expect, it } from 'vitest'

import { markPhasesDone } from '../src/actions/turn.js'
import { applyCancellation } from '../src/cancellation.js'
import { exploreSquare } from '../src/actions/explore.js'
import { placePiece, removePiece, setWonderOwner, redoLastBoardChange, travelFigure, undoLastBoardChange } from '../src/actions/board.js'
import { travelGroup } from '../src/actions/travel-group.js'
import { performAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'
import { toPlayerView } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981 as RED, ITCHI, KARANDRAS1 as BLUE, firstCivGame } from './fixture.js'

const cell = (column: number, row: number) => ({ column, row })

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return {
    ...base,
    players: base.players.map((candidate, index) => ({
      ...candidate,
      color: colours[index] ?? 'Yellow',
      stats: { ...candidate.stats, mvmt: '8' },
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

const lastPiece = (state: GameState) => {
  const piece = state.board.pieces.at(-1)
  if (piece === undefined) throw new Error('nothing on the board')
  return piece
}

/** Red's army walks B2 → C2 → D2 → E2 → F2 (columns 1 to 5, row 1); Blue's army stands on A2, a square west of the start. */
function scene(): { readonly state: GameState; readonly armyId: string } {
  let state = place(game(), 'figures/redarmy', 1, 1)
  const armyId = lastPiece(state).id
  state = place(state, 'figures/bluearmy', 0, 1, BLUE)
  state = unwrap(travelFigure(state, { playerId: RED, pieceId: armyId, column: 5, row: 1, route: [cell(2, 1), cell(3, 1), cell(4, 1), cell(5, 1)] }))
  // Blue is in Movement: the cards are played there
  return { state: unwrap(markPhasesDone(state, { playerId: BLUE, turnNumber: 1, upToPhase: 'CM' })), armyId }
}

const blue = (state: GameState): Playerhand => {
  const found = state.players.find((candidate) => candidate.playerId === BLUE)
  if (found === undefined) throw new Error('no Blue')
  return found
}

const armyIdOf = (state: GameState): string => {
  const army = state.board.pieces.find((piece) => piece.assetId === 'figures/redarmy')
  if (army === undefined) throw new Error('no Red army')
  return army.id
}

const choicesOf = (state: GameState, itemId: string) =>
  playableCardsOf(state, blue(state)).find((card) => card.itemId === itemId)?.defection ?? null

const play = (
  state: GameState,
  itemId: string,
  defection?: { logId: string; column: number; row: number; pieceIds?: readonly string[] | undefined },
  targets: readonly string[] = [RED],
) =>
  performAssistedAction(state, {
    playerId: BLUE,
    action: 'playCard',
    requestId: 'req-1',
    at: '2026-12-07T10:00:00.000Z',
    payload: {
      itemId,
      targets,
      ...(defection === undefined
        ? {}
        : { defection: { logId: defection.logId, column: defection.column, row: defection.row, ...(defection.pieceIds === undefined ? {} : { pieceIds: defection.pieceIds }) } }),
    },
  })

const reason = (result: ReturnType<typeof play>): string => {
  const error = unwrapErr(result)
  return 'reason' in error ? String(error.reason) : JSON.stringify(error)
}

describe('the moves Defection lists', () => {
  it('lists the move of another player with every square of the route, the start included', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const choice = choicesOf(held, itemId)
    expect(choice?.range).toBe(4)
    expect(choice?.moves).toHaveLength(1)
    const move = choice?.moves[0]
    expect(move?.squares.map((square) => square.label)).toEqual(['B2', 'C2', 'D2', 'E2', 'F2'])
    expect(move?.ownerId).toBe(RED)
    expect(move?.figures).toEqual(['Red army'])
    // The id is that of the public line the move wrote
    expect(held.log.find((entry) => entry.id === move?.logId)?.publicLog).toBe('cash1981 moved Red army B2 → C2 → D2 → E2 → F2 (4 squares)')
  })

  it('reaches four squares from the nearest own figure for Defection, six for Mass Defection and all for Wholesale', () => {
    const { state } = scene()
    for (const [name, reached] of [
      // Blue stands on A2: B2 is 1 away, F2 is 5
      ['Defection', [true, true, true, true, false]],
      ['Mass Defection', [true, true, true, true, true]],
      ['Wholesale Defection', [true, true, true, true, true]],
    ] as const) {
      const { itemId, state: held } = withCardInHand(state, name, BLUE)
      const squares = choicesOf(held, itemId)?.moves[0]?.squares ?? []
      expect(squares.map((square) => square.inRange)).toEqual(reached)
    }
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    expect(choicesOf(held, itemId)?.moves[0]?.squares.map((square) => square.distance)).toEqual([1, 2, 3, 4, 5])
  })

  it('counts squares without diagonals', () => {
    let { state } = scene()
    // A second Blue army on E5 is 1 column and 3 rows from F2: 4 squares, not 3 as the crow flies
    state = place(state, 'figures/bluearmy', 4, 4, BLUE)
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const squares = choicesOf(held, itemId)?.moves[0]?.squares ?? []
    expect(squares.find((square) => square.label === 'F2')?.distance).toBe(4)
    expect(squares.find((square) => square.label === 'F2')?.inRange).toBe(true)
  })

  it('lists no square in range when the player has no figure or city on the map, except for Wholesale Defection', () => {
    let state = place(game(), 'figures/redarmy', 1, 1)
    const armyId = lastPiece(state).id
    state = unwrap(travelFigure(state, { playerId: RED, pieceId: armyId, column: 2, row: 1, route: [cell(2, 1)] }))
    const near = withCardInHand(state, 'Defection', BLUE)
    expect(choicesOf(near.state, near.itemId)?.moves[0]?.squares.map((square) => square.inRange)).toEqual([false, false])
    const wholesale = withCardInHand(state, 'Wholesale Defection', BLUE)
    expect(choicesOf(wholesale.state, wholesale.itemId)?.moves[0]?.squares.map((square) => square.inRange)).toEqual([true, true])
  })

  it("does not list the player's own moves, a move taken back, or a move from an earlier turn", () => {
    const { state } = scene()
    const own = place(state, 'figures/bluearmy', 0, 3, BLUE)
    const ownMoved = unwrap(travelFigure(own, { playerId: BLUE, pieceId: lastPiece(own).id, column: 1, row: 3, route: [cell(1, 3)] }))
    const held = withCardInHand(ownMoved, 'Defection', BLUE)
    expect(choicesOf(held.state, held.itemId)?.moves).toHaveLength(1)

    const undone = unwrap(undoLastBoardChange(state, RED))
    const gone = withCardInHand(undone, 'Defection', BLUE)
    expect(choicesOf(gone.state, gone.itemId)?.moves).toHaveLength(0)

    const redone = unwrap(redoLastBoardChange(undone, RED))
    const back = withCardInHand(redone, 'Defection', BLUE)
    expect(choicesOf(back.state, back.itemId)?.moves).toHaveLength(1)
    // After the Redo the move is the line that says so
    const logId = choicesOf(back.state, back.itemId)?.moves[0]?.logId
    expect(back.state.log.find((entry) => entry.id === logId)?.publicLog).toBe('cash1981 moved Red army to F2 again, after the Undo')

    // A later turn does not list the move
    const later = { ...state, chatOrdersStartTurn: 2 }
    const next = withCardInHand(later, 'Defection', BLUE)
    expect(choicesOf(next.state, next.itemId)?.moves ?? []).toHaveLength(0)
  })

  it('lists a group move as one line and every figure of it', () => {
    let state = place(game(), 'figures/redarmy', 1, 1)
    state = place(state, 'figures/redscout', 1, 1)
    state = place(state, 'figures/bluearmy', 0, 1, BLUE)
    const ids = state.board.pieces.filter((piece) => piece.category === 'figure' && piece.assetId.startsWith('figures/red')).map((piece) => piece.id)
    state = unwrap(travelGroup(state, { playerId: RED, pieceIds: ids, column: 3, row: 1, route: [cell(2, 1), cell(3, 1)] }))
    const held = withCardInHand(state, 'Defection', BLUE)
    const moves = choicesOf(held.state, held.itemId)?.moves ?? []
    expect(moves).toHaveLength(1)
    expect(moves[0]?.figures).toHaveLength(2)
    expect(moves[0]?.squares.map((square) => square.label)).toEqual(['B2', 'C2', 'D2'])
  })

  it('lists nothing for a card that is not a Defection', () => {
    const { state } = scene()
    const held = withCardInHand(state, 'Disoriented', BLUE)
    expect(choicesOf(held.state, held.itemId)).toBeNull()
  })
})

describe('which moves are listed', () => {
  it('does not give the line of a move the board Undo took back to a later exploration of the same figure', () => {
    // One explored tile (A1 to D4) and fog beyond it: the army walks to D2, steps to D3, takes that back and explores E2
    const bare = (assetId: string, column: number, row: number, playerId: string, from: GameState): GameState => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`missing asset ${assetId}`)
      return unwrap(placePiece(from, {
        playerId, assetId,
        x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
        y: Math.round(mapTop(from.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
      }))
    }
    let state = unwrap(placePiece(game(), { playerId: RED, assetId: 'tiles/tile05', x: 0, y: mapTop(game().board) }))
    state = bare('figures/redarmy', 1, 1, RED, state)
    const armyId = lastPiece(state).id
    state = bare('figures/bluearmy', 0, 1, BLUE, state)
    state = unwrap(travelFigure(state, { playerId: RED, pieceId: armyId, column: 3, row: 1, route: [cell(2, 1), cell(3, 1)] }))
    state = unwrap(travelFigure(state, { playerId: RED, pieceId: armyId, column: 3, row: 2, route: [cell(3, 2)] }))
    state = unwrap(undoLastBoardChange(state, RED))
    state = unwrap(exploreSquare(state, { playerId: RED, pieceId: armyId, column: 4, row: 1 }))
    const held = withCardInHand(state, 'Wholesale Defection', BLUE)
    const moves = choicesOf(held.state, held.itemId)?.moves ?? []
    // Only the first move is a move; the undone one and the exploration are not
    expect(moves).toHaveLength(1)
    expect(moves[0]?.squares.map((square) => square.label)).toEqual(['B2', 'C2', 'D2'])
  })

  it('maps two moves of one figure in a turn to a line each', () => {
    let state = place(game(), 'figures/redarmy', 1, 1)
    const armyId = lastPiece(state).id
    state = unwrap(travelFigure(state, { playerId: RED, pieceId: armyId, column: 2, row: 1, route: [cell(2, 1)] }))
    state = unwrap(travelFigure(state, { playerId: RED, pieceId: armyId, column: 3, row: 1, route: [cell(3, 1)] }))
    const held = withCardInHand(state, 'Wholesale Defection', BLUE)
    const moves = choicesOf(held.state, held.itemId)?.moves ?? []
    expect(moves.map((move) => move.squares.map((square) => square.label))).toEqual([['B2', 'C2'], ['C2', 'D2']])
    expect(new Set(moves.map((move) => move.logId)).size).toBe(2)
  })

  it('offers only the two ends of a move recorded without a route', () => {
    let state = place(game(), 'figures/redarmy', 1, 1)
    state = unwrap(travelFigure(state, { playerId: RED, pieceId: lastPiece(state).id, column: 3, row: 1 }))
    const held = withCardInHand(state, 'Wholesale Defection', BLUE)
    expect(choicesOf(held.state, held.itemId)?.moves[0]?.squares.map((square) => square.label)).toEqual(['B2', 'D2'])
  })

  it('measures the range from an own city too', () => {
    let state = place(game(), 'figures/redarmy', 1, 1)
    state = unwrap(travelFigure(state, { playerId: RED, pieceId: lastPiece(state).id, column: 5, row: 1, route: [cell(2, 1), cell(3, 1), cell(4, 1), cell(5, 1)] }))
    state = place(state, 'cities/bluecapital2', 9, 1, BLUE)
    const held = withCardInHand(state, 'Defection', BLUE)
    // The city is on J2 (column 9): F2 is 4 squares away, E2 is 5
    expect(choicesOf(held.state, held.itemId)?.moves[0]?.squares.map((square) => square.inRange)).toEqual([false, false, false, false, true])
  })
})

describe('the United Nations', () => {
  const withUnitedNations = (state: GameState, ownerId: string): GameState => {
    const placed = unwrap(placePiece(state, { playerId: ownerId, assetId: 'wonders/unitednations', x: 40, y: 700 }))
    const piece = placed.board.pieces.at(-1)
    if (piece === undefined) throw new Error('the wonder was not placed')
    return unwrap(setWonderOwner(placed, { playerId: ownerId, pieceId: piece.id, ownerId }))
  }

  it('needs the consent of the owner of the figure that moved, and says so in the line', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(withUnitedNations(state, RED), 'Defection', BLUE)
    expect(playableCardsOf(held, blue(held)).find((card) => card.itemId === itemId)?.unitedNations).toEqual([RED])
    const logId = choicesOf(held, itemId)?.moves[0]?.logId ?? ''
    const choice = { logId, column: 2, row: 1 }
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

describe('playing a Defection against a move', () => {
  it('records the move and the square, names the owner and says it in the public line', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const logId = choicesOf(held, itemId)?.moves[0]?.logId ?? ''
    const played = unwrap(play(held, itemId, { logId, column: 3, row: 1 }))
    const record = played.assistedActions.at(-1)
    expect(record?.effect).toMatchObject({
      kind: 'playCard',
      name: 'Defection',
      targets: [RED],
      defection: { logId, ownerId: RED, square: { column: 3, row: 1, label: 'D2' } },
    })
    const line = played.log.at(-1)?.publicLog ?? ''
    expect(line).toContain("striking cash1981's Red army on D2 (its move B2 → C2 → D2 → E2 → F2)")
    expect(line).toContain('targeting cash1981')
    // The figure is off the board; nothing else on it changed
    expect(played.board.pieces.map((piece) => piece.id)).toEqual(held.board.pieces.filter((piece) => piece.id !== armyIdOf(held)).map((piece) => piece.id))
    expect(line).toContain('taking it off the board')
  })

  it('refuses a square out of the card\'s range and says how far it is', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const logId = choicesOf(held, itemId)?.moves[0]?.logId ?? ''
    expect(reason(play(held, itemId, { logId, column: 5, row: 1 }))).toContain('F2 is 5 squares from your nearest figure or city, and Defection reaches 4 squares')
  })

  it('accepts the same square for Mass Defection and Wholesale Defection', () => {
    const { state } = scene()
    for (const name of ['Mass Defection', 'Wholesale Defection']) {
      const { itemId, state: held } = withCardInHand(state, name, BLUE)
      const logId = choicesOf(held, itemId)?.moves[0]?.logId ?? ''
      expect(play(held, itemId, { logId, column: 5, row: 1 }).ok).toBe(true)
    }
  })

  it('refuses a square that is not on the route, an unknown line and a wrong or missing target', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(state, 'Wholesale Defection', BLUE)
    const logId = choicesOf(held, itemId)?.moves[0]?.logId ?? ''
    expect(reason(play(held, itemId, { logId, column: 7, row: 7 }))).toContain('not on the route')
    expect(reason(play(held, itemId, { logId: 'nope', column: 2, row: 1 }))).toContain('not in the log any more')
    expect(reason(play(held, itemId, { logId, column: 2, row: 1 }, []))).toContain('Name cash1981')
    expect(reason(play(held, itemId, { logId, column: 2, row: 1 }, [ITCHI]))).toContain('Name cash1981')
  })

  it('refuses a move of the player\'s own', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(state, 'Wholesale Defection', BLUE)
    const own = place(held, 'figures/bluearmy', 0, 3, BLUE)
    const moved = unwrap(travelFigure(own, { playerId: BLUE, pieceId: lastPiece(own).id, column: 1, row: 3, route: [cell(1, 3)] }))
    const ownLine = moved.log.at(-1)?.id ?? ''
    expect(reason(play(moved, itemId, { logId: ownLine, column: 1, row: 3 }))).toContain('not a move of another player')
  })

  it('still logs the card without a chosen move, as before', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const played = unwrap(play(held, itemId, undefined, [RED]))
    expect(played.assistedActions.at(-1)?.effect).not.toHaveProperty('defection')
    expect(played.log.at(-1)?.publicLog).not.toContain('striking')
  })

  it('is taken back by an undo vote, which returns the card', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const logId = choicesOf(held, itemId)?.moves[0]?.logId ?? ''
    const played = unwrap(play(held, itemId, { logId, column: 2, row: 1 }))
    expect(blue(played).items.some((item) => item.id === itemId)).toBe(false)
    const asked = unwrap(initiateUndo(played, { logId: played.assistedActions.at(-1)?.logId ?? '', playerId: BLUE }))
    let reversed = asked
    for (const voter of played.players.filter((candidate) => candidate.playerId !== BLUE)) {
      reversed = unwrap(vote(reversed, { logId: played.assistedActions.at(-1)?.logId ?? '', playerId: voter.playerId, vote: true }))
    }
    expect(blue(reversed).items.some((item) => item.id === itemId)).toBe(true)
  })
})

describe('what the others see', () => {
  it('shows the list in the own view of the player holding the card only', () => {
    const { state } = scene()
    const { itemId, state: held } = withCardInHand(state, 'Defection', BLUE)
    const own = toPlayerView(held, BLUE)
    const card = own.you?.playableCards?.find((entry) => entry.itemId === itemId)
    expect(card?.defection?.moves).toHaveLength(1)
    const other = JSON.stringify(toPlayerView(held, RED))
    expect(other).not.toContain(itemId)
    expect(other).not.toContain('"defection"')
  })
})

describe('the figures it kills', () => {
  const twoRedFigures = (): GameState => {
    const roomy = game()
    let state = place({ ...roomy, players: roomy.players.map((candidate) => ({ ...candidate, stats: { ...candidate.stats, stacking: 4 } })) }, 'figures/redarmy', 1, 1)
    state = place(state, 'figures/redscout', 1, 1)
    state = place(state, 'figures/redarmy', 1, 1)
    state = place(state, 'figures/bluearmy', 0, 1, BLUE)
    const ids = state.board.pieces.filter((piece) => piece.category === 'figure' && piece.assetId.startsWith('figures/red')).map((piece) => piece.id)
    state = unwrap(travelGroup(state, { playerId: RED, pieceIds: ids, column: 3, row: 1, route: [cell(2, 1), cell(3, 1)] }))
    return unwrap(markPhasesDone(state, { playerId: BLUE, turnNumber: 1, upToPhase: 'CM' }))
  }
  const reds = (state: GameState): readonly string[] => state.board.pieces.filter((piece) => piece.category === 'figure' && piece.assetId.startsWith('figures/red')).map((piece) => piece.id)

  it('asks which figure of a group Defection kills, and kills exactly that one', () => {
    const { itemId, state: held } = withCardInHand(twoRedFigures(), 'Defection', BLUE)
    const move = choicesOf(held, itemId)?.moves[0]
    expect(move?.pieceIds).toHaveLength(3)
    expect(choicesOf(held, itemId)?.kills).toBe(1)
    const where = { logId: move?.logId ?? '', column: 2, row: 1 }
    expect(reason(play(held, itemId, where))).toContain('choose the one')
    expect(reason(play(held, itemId, { ...where, pieceIds: move?.pieceIds.slice(0, 2) }))).toContain('kills one figure')
    expect(reason(play(held, itemId, { ...where, pieceIds: ['not-there'] }))).toContain('kills one figure')
    expect(reason(play(held, itemId, { ...where, pieceIds: [] }))).toContain('kills one figure')
    const played = unwrap(play(held, itemId, { ...where, pieceIds: [move?.pieceIds[1] ?? ''] }))
    expect(reds(played)).toEqual(reds(held).filter((id) => id !== move?.pieceIds[1]))
    expect(played.assistedActions.at(-1)?.effect).toMatchObject({ defection: { pieceIds: [move?.pieceIds[1]] } })
  })

  it('lets Mass Defection and Wholesale Defection kill up to two of three', () => {
    for (const name of ['Mass Defection', 'Wholesale Defection']) {
      const { itemId, state: held } = withCardInHand(twoRedFigures(), name, BLUE)
      const move = choicesOf(held, itemId)?.moves[0]
      expect(choicesOf(held, itemId)?.kills).toBe(2)
      const where = { logId: move?.logId ?? '', column: 2, row: 1 }
      expect(reason(play(held, itemId, where))).toContain('up to 2')
      expect(reason(play(held, itemId, { ...where, pieceIds: move?.pieceIds }))).toContain('up to 2 figures')
      expect(reason(play(held, itemId, { ...where, pieceIds: [move?.pieceIds[0] ?? '', move?.pieceIds[0] ?? ''] }))).toContain('up to 2 figures')
      const played = unwrap(play(held, itemId, { ...where, pieceIds: move?.pieceIds.slice(0, 2) }))
      expect(reds(played)).toHaveLength(1)
      expect(played.log.at(-1)?.publicLog).toContain('taking them off the board')
    }
  })

  it('kills a lone army without a choice', () => {
    const lone = withCardInHand(scene().state, 'Defection', BLUE)
    const logId = choicesOf(lone.state, lone.itemId)?.moves[0]?.logId ?? ''
    expect(reds(unwrap(play(lone.state, lone.itemId, { logId, column: 2, row: 1 })))).toHaveLength(0)
  })

  it('lists no move whose figure has left the board', () => {
    const { itemId, state: held } = withCardInHand(scene().state, 'Defection', BLUE)
    const logId = choicesOf(held, itemId)?.moves[0]?.logId ?? ''
    const gone = unwrap(removePiece(held, { playerId: RED, pieceId: armyIdOf(held) }))
    // Its move is not listed any more, so there is nothing to strike
    expect(reason(play(gone, itemId, { logId, column: 2, row: 1 }))).toContain('not in the log any more')
  })

  it('puts the figures back, in the same place in the stack, when an undo vote takes the card back', () => {
    const { itemId, state: held } = withCardInHand(twoRedFigures(), 'Mass Defection', BLUE)
    const move = choicesOf(held, itemId)?.moves[0]
    const played = unwrap(play(held, itemId, { logId: move?.logId ?? '', column: 2, row: 1, pieceIds: move?.pieceIds.slice(0, 2) }))
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    let current = unwrap(initiateUndo(played, { logId, playerId: BLUE }))
    for (const voter of played.players.filter((candidate) => candidate.playerId !== BLUE)) {
      current = unwrap(vote(current, { logId, playerId: voter.playerId, vote: true }))
    }
    expect(current.board.pieces.map((piece) => piece.id)).toEqual(held.board.pieces.map((piece) => piece.id))
    expect(blue(current).items.some((item) => item.id === itemId)).toBe(true)
  })

  it('cannot be taken back by the board Undo alone, which would bring the figures back without the card', () => {
    const { itemId, state: held } = withCardInHand(scene().state, 'Defection', BLUE)
    const logId = choicesOf(held, itemId)?.moves[0]?.logId ?? ''
    const played = unwrap(play(held, itemId, { logId, column: 2, row: 1 }))
    expect(unwrapErr(undoLastBoardChange(played, BLUE)).kind).toBe('BOARD_UNDO_ASSISTED')
  })

  it('is rewound by a cancel card, which brings the figures back, and again taken off by a counter of that cancel', () => {
    const { itemId, state: base } = withCardInHand(scene().state, 'Defection', BLUE)
    const joust = withCardInHand(base, 'Jousting Tourney', ITCHI)
    const tv = withCardInHand(joust.state, 'Primetime TV', RED)
    const baseline = tv.state
    const logId = choicesOf(baseline, itemId)?.moves[0]?.logId ?? ''
    const played = unwrap(play(baseline, itemId, { logId, column: 2, row: 1 }))
    expect(reds(played)).toHaveLength(0)
    const strikeLog = played.assistedActions.find((record) => record.id === 'req-1')?.logId ?? ''

    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId: strikeLog, itemId: joust.itemId } }, baseline))
    expect(reds(cancelled)).toEqual(reds(baseline))

    const countered = unwrap(applyCancellation(cancelled, { playerId: RED, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: tv.itemId } }, played))
    expect(reds(countered)).toHaveLength(0)
  })
})
