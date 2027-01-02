/**
 * A figure that stood on the square of a city founded this turn is put in the city's outskirts (human, 2026-12-08):
 * offered the legal squares, required before Start of Turn is marked done, free of movement, logged, and kept by the city's
 * own undo rules. Scene as in `assisted-city.test.ts`: the America tile, a red scout on B2 that founds the city.
 */

import { describe, expect, it } from 'vitest'

import { movePiece, placePiece, undoLastBoardChange } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { mapCellOf } from '../src/blockade.js'
import { figureSquaresFor } from '../src/build-options.js'
import { repositionBuiltFigure, repositionableFiguresOf } from '../src/build-reposition.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { toPlayerView } from '../src/state.js'
import { slotOrigin } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import type { GameState } from '../src/state.js'

import { AT, me, put, sotTurn, withAmerica } from './sot-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1 } from './fixture.js'

const B2 = { column: 1, row: 1 }

/** Cash's scout and army both on B2. */
const scene = (): GameState =>
  put(put(withAmerica(sotTurn()), CASH1981, 'figures/redscout', B2.column, B2.row), CASH1981, 'figures/redarmy', B2.column, B2.row)

const pieceOf = (state: GameState, assetId: string): BoardPiece => {
  const found = state.board.pieces.find((piece) => piece.assetId === assetId)
  if (found === undefined) throw new Error(`no ${assetId}`)
  return found
}

const foundWithScout = (state: GameState): GameState =>
  unwrap(
    performAssistedAction(state, {
      playerId: CASH1981,
      action: 'foundCity',
      requestId: 'found-1',
      at: AT,
      payload: { figurePieceId: pieceOf(state, 'figures/redscout').id },
    }),
  )

const place = (state: GameState, to: { column: number; row: number }) =>
  repositionBuiltFigure(state, { playerId: CASH1981, pieceId: pieceOf(state, 'figures/redarmy').id, ...to, at: AT })

const markSot = (state: GameState) => markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'SOT', at: AT })

describe('a figure on the square of a new city', () => {
  it('is offered the outskirts of the new city, required, in the own view only', () => {
    const founded = foundWithScout(scene())
    const own = toPlayerView(founded, CASH1981).you?.repositionableFigures ?? []
    expect(own).toHaveLength(1)
    expect(own[0]?.pieceId).toBe(pieceOf(founded, 'figures/redarmy').id)
    expect(own[0]?.required).toBe(true)
    const labels = own[0]?.squares.map((square) => square.label) ?? []
    expect(labels.length).toBeGreaterThan(0)
    expect(labels).not.toContain('B2')
    expect(toPlayerView(founded, KARANDRAS1).you?.repositionableFigures).toEqual([])
  })

  it('offers nothing before the city is founded', () => {
    expect(repositionableFiguresOf(scene(), me(scene()))).toEqual([])
  })

  it('stops Start of Turn from being marked done until it is placed', () => {
    const founded = foundWithScout(scene())
    const refused = unwrapErr(markSot(founded))
    expect(refused.kind).toBe('FIGURES_NOT_PLACED')

    const target = toPlayerView(founded, CASH1981).you?.repositionableFigures[0]?.squares[0]
    if (target === undefined) throw new Error('no square')
    const placed = unwrap(place(founded, target))
    expect(unwrap(markSot(placed))).toBeDefined()
  })

  it('moves free of movement, logs it once, and leaves the city where it is', () => {
    const founded = foundWithScout(scene())
    const target = toPlayerView(founded, CASH1981).you?.repositionableFigures[0]?.squares[0]
    if (target === undefined) throw new Error('no square')
    const placed = unwrap(place(founded, target))
    const army = pieceOf(placed, 'figures/redarmy')
    expect(mapCellOf(placed.board, army)).toEqual({ column: target.column, row: target.row })
    expect(army.movement).toBeUndefined()
    expect(placed.log.at(-1)?.publicLog).toContain(`from B2 to ${target.label}`)
    expect(placed.log.at(-1)?.publicLog).toContain('city founded on its square')
    expect(placed.board.pieces.some((piece) => piece.category === 'city')).toBe(true)
    // No longer required, but it can still be put elsewhere while Start of Turn is open
    const after = toPlayerView(placed, CASH1981).you?.repositionableFigures ?? []
    expect(after).toHaveLength(1)
    expect(after[0]?.required).toBeUndefined()
    const second = after[0]?.squares.find((square) => square.label !== target.label)
    if (second === undefined) throw new Error('no second square')
    expect(unwrap(place(placed, second))).toBeDefined()
  })

  it('cannot be got round by placing the figure elsewhere by hand', () => {
    const founded = foundWithScout(scene())
    const army = pieceOf(founded, 'figures/redarmy')
    const refused = unwrapErr(
      movePiece(founded, { playerId: CASH1981, pieceId: army.id, x: army.x + 5 * founded.board.squareSize, y: army.y, snap: false }),
    )
    expect(refused.kind === 'FIGURE_MOVE_ILLEGAL' && refused.reason).toContain('put it on one of the blue squares first')
  })

  it('refuses a square the outskirts do not offer, and the city square itself', () => {
    const founded = foundWithScout(scene())
    expect(unwrapErr(place(founded, { column: 9, row: 9 })).kind).toBe('FIGURE_MOVE_ILLEGAL')
    expect(unwrapErr(place(founded, B2)).kind).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('cannot be taken back to the city square by the board Undo', () => {
    const founded = foundWithScout(scene())
    const target = toPlayerView(founded, CASH1981).you?.repositionableFigures[0]?.squares[0]
    if (target === undefined) throw new Error('no square')
    const placed = unwrap(place(founded, target))
    const undone = undoLastBoardChange(placed, CASH1981)
    expect(unwrapErr(undone).kind).toBe('BOARD_UNDO_ASSISTED')
  })

  it('is still offered after Start of Turn is passed, until the figure has moved, and costs no movement', () => {
    const founded = foundWithScout(scene())
    // Start of Turn is marked done by a player who only has the army to place left: the gate refuses, so place it later
    const gated = unwrapErr(markSot(founded))
    expect(gated.kind).toBe('FIGURES_NOT_PLACED')
    // A state where Start of Turn is already over (it was marked done before the city was founded, as a reopened phase can be)
    const passed: GameState = {
      ...founded,
      players: founded.players.map((candidate) =>
        candidate.playerId === CASH1981
          ? { ...candidate, playerTurns: candidate.playerTurns.map((turn) => ({ ...turn, done: { ...turn.done, SOT: true } })) }
          : candidate,
      ),
    }
    const offered = toPlayerView(passed, CASH1981).you?.repositionableFigures ?? []
    expect(offered).toHaveLength(1)
    const target = offered[0]?.squares[0]
    if (target === undefined) throw new Error('no square')
    const placed = unwrap(place(passed, target))
    const army = pieceOf(placed, 'figures/redarmy')
    expect(mapCellOf(placed.board, army)).toEqual({ column: target.column, row: target.row })
    expect(army.movement).toBeUndefined()
  })

  it('is still offered when the city piece was nudged within its square by hand', () => {
    const founded = foundWithScout(scene())
    const city = founded.board.pieces.find((piece) => piece.category === 'city')
    if (city === undefined) throw new Error('no city')
    const nudged: GameState = {
      ...founded,
      board: { ...founded.board, pieces: founded.board.pieces.map((piece) => (piece.id === city.id ? { ...piece, x: piece.x + 7, y: piece.y - 5 } : piece)) },
    }
    const offered = toPlayerView(nudged, CASH1981).you?.repositionableFigures ?? []
    expect(offered).toHaveLength(1)
    expect(offered[0]?.required).toBe(true)
    const target = offered[0]?.squares[0]
    if (target === undefined) throw new Error('no square')
    expect(unwrap(place(nudged, target))).toBeDefined()
  })

  it('is not offered when the city piece was dragged to another square', () => {
    const founded = foundWithScout(scene())
    const city = founded.board.pieces.find((piece) => piece.category === 'city')
    if (city === undefined) throw new Error('no city')
    const dragged: GameState = {
      ...founded,
      board: { ...founded.board, pieces: founded.board.pieces.map((piece) => (piece.id === city.id ? { ...piece, x: piece.x + 188 } : piece)) },
    }
    expect(toPlayerView(dragged, CASH1981).you?.repositionableFigures).toEqual([])
  })
})

describe('a placed figure after the turn moves on (review round 1)', () => {
  const placedScene = () => {
    const founded = foundWithScout(scene())
    const target = toPlayerView(founded, CASH1981).you?.repositionableFigures[0]?.squares[0]
    if (target === undefined) throw new Error('no square')
    return { placed: unwrap(place(founded, target)), target }
  }

  it('is not put back next to the city for free once it has moved and Start of Turn is reopened', () => {
    const { placed, target } = placedScene()
    const army = pieceOf(placed, 'figures/redarmy')
    const legal = toPlayerView(placed, CASH1981).you?.repositionableFigures[0]?.squares.find((square) => square.label !== target.label)
    if (legal === undefined) throw new Error('no other square')
    // Movement: the army travels away; then the player reopens Start of Turn
    const moved: GameState = {
      ...placed,
      board: {
        ...placed.board,
        pieces: placed.board.pieces.map((piece) =>
          piece.id === army.id ? { ...piece, movement: { turn: 1, used: 1, locked: false, reason: 'travel' as const } } : piece,
        ),
      },
    }
    expect(toPlayerView(moved, CASH1981).you?.repositionableFigures).toEqual([])
    // A square that was legal a moment ago is refused now
    expect(unwrapErr(place(moved, legal)).kind).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('is not offered again once it stands on another square than the one it was put on', () => {
    const { placed } = placedScene()
    const army = pieceOf(placed, 'figures/redarmy')
    const elsewhere: GameState = {
      ...placed,
      board: { ...placed.board, pieces: placed.board.pieces.map((piece) => (piece.id === army.id ? { ...piece, x: piece.x + 94, y: piece.y } : piece)) },
    }
    expect(toPlayerView(elsewhere, CASH1981).you?.repositionableFigures).toEqual([])
  })

  it('goes back to the city square when the city is undone by vote, so the undo restores the state before founding', () => {
    const { placed } = placedScene()
    const entry = placed.log.find((candidate) => candidate.assistedActionId === 'found-1')
    if (entry === undefined) throw new Error('no log line')
    let next = unwrap(initiateUndo(placed, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(next.board.pieces.some((piece) => piece.category === 'city')).toBe(false)
    const army = pieceOf(next, 'figures/redarmy')
    expect(mapCellOf(next.board, army)).toEqual(B2)
    expect(mapCellOf(next.board, pieceOf(next, 'figures/redscout'))).toEqual(B2)
  })

  it('leaves a figure that has moved since where it is when the city is undone by vote', () => {
    const { placed } = placedScene()
    const army = pieceOf(placed, 'figures/redarmy')
    const travelled: GameState = {
      ...placed,
      board: {
        ...placed.board,
        pieces: placed.board.pieces.map((piece) =>
          piece.id === army.id ? { ...piece, movement: { turn: 1, used: 1, locked: false, reason: 'travel' as const } } : piece,
        ),
      },
    }
    const entry = travelled.log.find((candidate) => candidate.assistedActionId === 'found-1')
    if (entry === undefined) throw new Error('no log line')
    let next = unwrap(initiateUndo(travelled, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(mapCellOf(next.board, pieceOf(next, 'figures/redarmy'))).not.toEqual(B2)
  })
})

describe('several figures on the square of a new city', () => {
  /** A scout and two red armies on B2. */
  const crowded = (): GameState => put(scene(), CASH1981, 'figures/redarmy', B2.column, B2.row)

  const armiesOf = (state: GameState): readonly BoardPiece[] => state.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy')

  it('offers every one of them, each with its own squares, and every one is required', () => {
    const founded = foundWithScout(crowded())
    const own = toPlayerView(founded, CASH1981).you?.repositionableFigures ?? []
    expect(armiesOf(founded)).toHaveLength(2)
    expect(own.map((entry) => entry.pieceId).sort()).toEqual(armiesOf(founded).map((army) => army.id).sort())
    expect(own.every((entry) => entry.required === true && entry.squares.length > 0)).toBe(true)
  })

  it('lets each be put on a different square, one at a time, and holds Start of Turn until the last is placed', () => {
    let state = foundWithScout(crowded())
    const [first, second] = armiesOf(state)
    if (first === undefined || second === undefined) throw new Error('need two armies')
    const squaresOf = (pieceId: string) => toPlayerView(state, CASH1981).you?.repositionableFigures.find((entry) => entry.pieceId === pieceId)?.squares ?? []

    const a = squaresOf(first.id)[0]
    const b = squaresOf(first.id).find((square) => square.label !== a?.label)
    if (a === undefined || b === undefined) throw new Error('need two squares')
    state = unwrap(repositionBuiltFigure(state, { playerId: CASH1981, pieceId: first.id, column: a.column, row: a.row, at: AT }))
    // One is placed, the other still waits: Start of Turn stays closed
    expect(unwrapErr(markSot(state)).kind).toBe('FIGURES_NOT_PLACED')
    const waiting = (toPlayerView(state, CASH1981).you?.repositionableFigures ?? []).filter((entry) => entry.required === true)
    expect(waiting.map((entry) => entry.pieceId)).toEqual([second.id])

    state = unwrap(repositionBuiltFigure(state, { playerId: CASH1981, pieceId: second.id, column: b.column, row: b.row, at: AT }))
    const cells = armiesOf(state).map((army) => mapCellOf(state.board, army))
    expect(cells).toContainEqual({ column: a.column, row: a.row })
    expect(cells).toContainEqual({ column: b.column, row: b.row })
    expect(unwrap(markSot(state))).toBeDefined()
  })

  it('lets both go to the same square when the stacking limit allows it', () => {
    let state = foundWithScout(crowded())
    const [first, second] = armiesOf(state)
    if (first === undefined || second === undefined) throw new Error('need two armies')
    const a = toPlayerView(state, CASH1981).you?.repositionableFigures.find((entry) => entry.pieceId === first.id)?.squares[0]
    if (a === undefined) throw new Error('no square')
    state = unwrap(repositionBuiltFigure(state, { playerId: CASH1981, pieceId: first.id, column: a.column, row: a.row, at: AT }))
    const offered = toPlayerView(state, CASH1981).you?.repositionableFigures.find((entry) => entry.pieceId === second.id)?.squares ?? []
    // Whether the square is still offered is the stacking limit's call (the same rule as Build); the engine accepts what it offers
    if (offered.some((square) => square.label === a.label)) {
      expect(unwrap(repositionBuiltFigure(state, { playerId: CASH1981, pieceId: second.id, column: a.column, row: a.row, at: AT }))).toBeDefined()
    }
  })
})

describe('review comments on the pull request', () => {
  it('with Navy, offers only the new city\'s own outskirts, not those of another city with a Shipyard', () => {
    let state = put(put(withAmerica(sotTurn({ techs: ['Navy'] })), CASH1981, 'figures/redscout', B2.column, B2.row), CASH1981, 'figures/redarmy', B2.column, B2.row)
    // A second tile beside the first, with a red city of its own on its second column and a Shipyard next to it
    const slot = state.board.slots[1]
    if (slot === undefined) throw new Error('no second slot')
    const [tileX, tileY] = slotOrigin(state.board, slot)
    state = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/america', x: tileX, y: tileY }))
    state = put(state, CASH1981, 'cities/redcity2', 5, 1)
    state = put(state, CASH1981, 'buildings/shipyard', 5, 2)
    // Precondition: the shared Build rules do offer the far city's outskirts to an army
    const founded = foundWithScout(state)
    const army = pieceOf(founded, 'figures/redarmy')
    const near = (square: { readonly column: number; readonly row: number }) => square.column <= 3
    const city = founded.board.pieces.find((piece) => piece.category === 'city' && mapCellOf(founded.board, piece)?.column === B2.column)
    if (city === undefined) throw new Error('no new city')
    const all = figureSquaresFor(founded, me(founded), city.id, 'army')
    expect(all.some((square) => !near(square))).toBe(true)
    // The placement offers none of them
    const offered = toPlayerView(founded, CASH1981).you?.repositionableFigures.find((entry) => entry.pieceId === army.id)?.squares ?? []
    expect(offered.length).toBeGreaterThan(0)
    expect(offered.every(near)).toBe(true)
    expect(unwrapErr(place(founded, { column: 5, row: 2 })).kind).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('undoing the city leaves a figure that moved in an earlier turn where it is', () => {
    const founded = foundWithScout(scene())
    const target = toPlayerView(founded, CASH1981).you?.repositionableFigures[0]?.squares[0]
    if (target === undefined) throw new Error('no square')
    const placed = unwrap(place(founded, target))
    const army = pieceOf(placed, 'figures/redarmy')
    // The army travelled away and back to its square in turn 1; the city is undone in turn 2, before it moves again
    const later: GameState = {
      ...placed,
      board: {
        ...placed.board,
        pieces: placed.board.pieces.map((piece) =>
          piece.id === army.id ? { ...piece, movement: { turn: 0, used: 2, locked: true, reason: 'travel' as const } } : piece,
        ),
      },
    }
    const entry = later.log.find((candidate) => candidate.assistedActionId === 'found-1')
    if (entry === undefined) throw new Error('no log line')
    let next = unwrap(initiateUndo(later, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(mapCellOf(next.board, pieceOf(next, 'figures/redarmy'))).toEqual({ column: target.column, row: target.row })
  })
})

describe('a figure put next to a new city onto a lone enemy scout', () => {
  it('kills it and stays, so it cannot go on to kill another', () => {
    const founded = foundWithScout(scene())
    const [a, b] = toPlayerView(founded, CASH1981).you?.repositionableFigures?.[0]?.squares ?? []
    const scouts = put(put(founded, KARANDRAS1, 'figures/bluescout', a!.column, a!.row), KARANDRAS1, 'figures/bluescout', b!.column, b!.row)
    const placed = unwrap(place(scouts, { column: a!.column, row: a!.row }))
    expect(placed.board.pieces.filter((piece) => piece.assetId === 'figures/bluescout')).toHaveLength(1)
    expect(place(placed, { column: b!.column, row: b!.row }).ok).toBe(false)
  })
})

describe('two armies on the square of a new city', () => {
  const twoArmies = (): { founded: GameState; first: string; second: string; squares: readonly { column: number; row: number }[] } => {
    const base = put(scene(), CASH1981, 'figures/redarmy', B2.column, B2.row)
    // The fixture leaves Chul's colour as it was, which may be another player's
    const founded = foundWithScout({ ...base, players: base.players.map((p) => (p.playerId === CHUL ? { ...p, color: 'Yellow' } : p)) })
    const [first, second] = founded.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy').map((piece) => piece.id)
    return { founded, first: first!, second: second!, squares: toPlayerView(founded, CASH1981).you?.repositionableFigures?.[0]?.squares ?? [] }
  }
  const move = (state: GameState, pieceId: string, to: { column: number; row: number }) =>
    repositionBuiltFigure(state, { playerId: CASH1981, pieceId, column: to.column, row: to.row, at: AT })

  it('keeps both where they fought', () => {
    const { founded, first, second, squares: [a, b, c] } = twoArmies()
    const scouts = put(put(founded, KARANDRAS1, 'figures/bluescout', a!.column, a!.row), KARANDRAS1, 'figures/bluescout', b!.column, b!.row)
    const placed = unwrap(move(unwrap(move(scouts, first, a!)), second, b!))
    expect(move(placed, first, c!).ok).toBe(false)
    expect(move(placed, second, c!).ok).toBe(false)
  })

  it('lets the second join the battle of the first, and the city vote then calls it off', () => {
    const { founded, first, second, squares: [a] } = twoArmies()
    const attacked = unwrap(move(put(founded, KARANDRAS1, 'figures/bluearmy', a!.column, a!.row), first, a!))
    const joined = unwrap(move(attacked, second, a!))
    expect(joined.battle?.id).toBe(attacked.battle?.id)
    expect(move(joined, second, B2).ok).toBe(false)
    const entry = joined.log.find((candidate) => candidate.assistedActionId === 'found-1')!
    let voted = unwrap(initiateUndo(joined, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) voted = unwrap(vote(voted, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(voted.battle).toBeNull()
  })
})
