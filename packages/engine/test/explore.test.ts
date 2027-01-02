/**
 * Map-tile discovery (issue #302): fog cannot be walked onto, a figure next to
 * it may spend 1 movement to explore, and the drawn tile lands in that slot.
 */

import { describe, expect, it } from 'vitest'

import { placePiece, redoLastBoardChange, travelFigure, undoLastBoardChange } from '../src/actions/board.js'
import { exploreSquare } from '../src/actions/explore.js'
import { exploreGroup } from '../src/actions/travel-group.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { tileTokenSquares } from '../src/tile-icons.js'
import { isExploredCell, isUnexploredCell } from '../src/explore.js'
import { figureMovementOptions, groupMovementOptions, movementOf } from '../src/movement.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'

import { TILE_CHOICE_RULE, beginExploration, breaksTileOffer, chooseTile, undoBoardChange } from '../src/actions/tile-choice.js'
import { draw } from '../src/actions/draw.js'
import { createPlayerTurn } from '../src/turn.js'
import { toPlayerView } from '../src/state.js'
import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      color: colours[index] ?? 'Yellow',
      stats: { ...player.stats, mvmt: '3', stacking: 2 },
    })),
  }
}

const playerOf = (state: GameState): Playerhand => {
  const player = state.players.find((candidate) => candidate.playerId === CASH1981)
  if (player === undefined) throw new Error('missing fixture player')
  return player
}

function place(state: GameState, assetId: string, column: number, row: number): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(
    placePiece(state, {
      playerId: CASH1981,
      assetId,
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
      y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
    }),
  )
}

/** One explored tile in the top-left slot (squares A1 to D4); everything else is fog. */
const withStartTile = (state: GameState): GameState =>
  unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/tile05', x: 0, y: mapTop(state.board) }))

const armyOf = (state: GameState): BoardPiece => {
  const piece = state.board.pieces.find((candidate) => candidate.category === 'figure')
  if (piece === undefined) throw new Error('no figure on the board')
  return piece
}

const tilesOn = (state: GameState): number => state.board.pieces.filter((piece) => piece.category === 'tile').length

const optionsOf = (state: GameState, turn = 1) => {
  const options = figureMovementOptions(state.board, { ...playerOf(state), stackingLimit: 2 }, armyOf(state), turn)
  if (options === null) throw new Error('expected movement options')
  return options
}

describe('fog', () => {
  it('is a slot with no tile under it', () => {
    const state = withStartTile(game())
    expect(isExploredCell(state.board, { column: 3, row: 3 })).toBe(true)
    expect(isUnexploredCell(state.board, { column: 4, row: 3 })).toBe(true)
  })

  it('is not walked onto, but a figure next to it may explore it', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 3, 1)
    const options = optionsOf(state)

    expect(options.destinations.some((cell) => cell.column === 4)).toBe(false)
    expect(options.explore).toEqual([expect.objectContaining({ column: 4, row: 1, label: 'E2', distance: 1 })])
  })

  it('offers nothing to explore from the middle of a tile', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 1, 1)
    expect(optionsOf(state).explore).toHaveLength(0)
  })
})

describe('exploreSquare', () => {
  it('spends 1 movement, lays the drawn tile in that slot and leaves the figure free to move', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 3, 1)
    const figure = armyOf(state)
    const explored = unwrap(
      exploreSquare(state, { playerId: CASH1981, pieceId: figure.id, column: 4, row: 1 }),
    )

    expect(tilesOn(explored)).toBe(2)
    expect(isExploredCell(explored.board, { column: 4, row: 1 })).toBe(true)
    expect(movementOf(armyOf(explored), 1)).toMatchObject({ used: 1, locked: false })
    const [x, y] = [4 * SQUARE_SIZE, mapTop(explored.board)]
    expect(explored.board.pieces.some((piece) => piece.category === 'tile' && piece.x === x && piece.y === y)).toBe(true)

    const after = optionsOf(explored)
    expect(after.remaining).toBe(2)
    // The new tile is walkable now.
    expect(after.destinations).toContainEqual(expect.objectContaining({ column: 4, row: 1, distance: 1 }))
  })

  // The art has its arrow on the bottom edge: it goes on the edge the figure explored from
  it.each([
    ['west', { column: 7, row: 5 }, { column: 8, row: 5 }, 90],
    ['north', { column: 5, row: 3 }, { column: 5, row: 4 }, 180],
    ['east', { column: 4, row: 5 }, { column: 3, row: 5 }, 270],
    ['south', { column: 5, row: 4 }, { column: 5, row: 3 }, 0],
  ] as const)('turns the tile so its arrow faces the figure exploring from the %s', (_side, at, target, rotation) => {
    // The tile in slot (4, 0) for the north case, (4, 4) otherwise
    const slotRow = at.row <= 3 ? 0 : 4
    const start = unwrap(
      placePiece(game(), {
        playerId: CASH1981,
        assetId: 'tiles/tile05',
        x: 4 * SQUARE_SIZE,
        y: mapTop(game().board) + slotRow * SQUARE_SIZE,
      }),
    )
    const state = place(start, 'figures/redarmy', at.column, at.row)
    const explored = unwrap(exploreSquare(state, { playerId: CASH1981, pieceId: armyOf(state).id, ...target }))

    const laid = explored.board.pieces.filter((piece) => piece.category === 'tile' && piece.assetId !== 'tiles/tile05')
    expect(laid.map((piece) => piece.rotation)).toEqual([rotation])
  })

  it('keeps the whole speed: after exploring, travel cannot go past what is left', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 3, 3)
    const explored = unwrap(
      exploreSquare(state, { playerId: CASH1981, pieceId: armyOf(state).id, column: 4, row: 3 }),
    )
    // Speed 3, 1 spent: nothing farther than 2 squares is offered, and the route refuses it
    expect(Math.max(...optionsOf(explored).destinations.map((cell) => cell.distance))).toBe(2)
    expect(
      unwrapErr(travelFigure(explored, { playerId: CASH1981, pieceId: armyOf(explored).id, column: 6, row: 3 })).kind,
    ).toBe('FIGURE_MOVE_ILLEGAL')
    const travelled = unwrap(
      travelFigure(explored, { playerId: CASH1981, pieceId: armyOf(explored).id, column: 5, row: 3 }),
    )
    expect(movementOf(armyOf(travelled), 1)).toMatchObject({ used: 3, locked: true })
  })

  it('may explore after the figure has travelled to the edge', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 1, 1)
    const travelled = unwrap(travelFigure(state, { playerId: CASH1981, pieceId: armyOf(state).id, column: 3, row: 1 }))
    // Speed 3: 2 spent, still free to move or explore
    expect(movementOf(armyOf(travelled), 1)).toMatchObject({ used: 2, locked: false })

    const explored = unwrap(
      exploreSquare(travelled, { playerId: CASH1981, pieceId: armyOf(travelled).id, column: 4, row: 1 }),
    )
    expect(movementOf(armyOf(explored), 1)).toMatchObject({ used: 3, locked: false })
  })

  it('moves, explores and moves again within the speed, then is locked', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 2, 3)
    const id = armyOf(state).id
    const moved = unwrap(travelFigure(state, { playerId: CASH1981, pieceId: id, column: 3, row: 3 }))
    const explored = unwrap(exploreSquare(moved, { playerId: CASH1981, pieceId: id, column: 4, row: 3 }))
    expect(movementOf(armyOf(explored), 1)).toMatchObject({ used: 2, locked: false })

    const again = unwrap(travelFigure(explored, { playerId: CASH1981, pieceId: id, column: 4, row: 3 }))
    expect(movementOf(armyOf(again), 1)).toMatchObject({ used: 3, locked: true })
  })

  it('cannot explore once the movement has ended on a hut', () => {
    let state = place(withStartTile(game()), 'figures/redarmy', 2, 3)
    state = place(state, 'resources/hut', 3, 3)
    const id = armyOf(state).id
    const ended = unwrap(travelFigure(state, { playerId: CASH1981, pieceId: id, column: 3, row: 3 }))
    expect(movementOf(armyOf(ended), 1)).toMatchObject({ used: 1, locked: true })
    expect(
      unwrapErr(exploreSquare(ended, { playerId: CASH1981, pieceId: id, column: 4, row: 3 })).kind,
    ).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('needs movement left', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 0, 3)
    const travelled = unwrap(travelFigure(state, { playerId: CASH1981, pieceId: armyOf(state).id, column: 3, row: 3 }))
    // 3 squares of a speed of 3: nothing left for the tile.
    const refused = unwrapErr(
      exploreSquare(travelled, { playerId: CASH1981, pieceId: armyOf(travelled).id, column: 4, row: 3 }),
    )
    expect(refused.kind).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('refuses a square that is not next to the figure, or already explored', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 2, 1)
    const id = armyOf(state).id
    expect(unwrapErr(exploreSquare(state, { playerId: CASH1981, pieceId: id, column: 4, row: 1 })).kind).toBe(
      'FIGURE_MOVE_ILLEGAL',
    )
    expect(unwrapErr(exploreSquare(state, { playerId: CASH1981, pieceId: id, column: 1, row: 1 })).kind).toBe(
      'FIGURE_MOVE_ILLEGAL',
    )
  })

  it('refuses a figure a card has locked this turn', () => {
    let state = place(withStartTile(game()), 'figures/redarmy', 3, 1)
    state = {
      ...state,
      board: {
        ...state.board,
        pieces: state.board.pieces.map((piece) =>
          piece.category === 'figure'
            ? { ...piece, movement: { turn: 1, used: 0, locked: true, reason: 'galileo' as const } }
            : piece,
        ),
      },
    }
    const refused = unwrapErr(
      exploreSquare(state, { playerId: CASH1981, pieceId: armyOf(state).id, column: 4, row: 1 }),
    )
    expect(refused.kind).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('is taken back by board Undos: the tokens first, then the tile, then the movement', () => {
    const state = place(withStartTile(game()), 'figures/redarmy', 3, 1)
    let explored = unwrap(
      exploreSquare(state, { playerId: CASH1981, pieceId: armyOf(state).id, column: 4, row: 1 }),
    )
    // The hut and village icons of the laid tile became tokens after it (issue #364)
    const laid = explored.board.pieces.find((piece) => piece.category === 'tile' && piece.id !== state.board.pieces.find((other) => other.category === 'tile')?.id)
    const tokens = explored.board.pieces.filter((piece) => piece.tileId === laid?.id)
    expect(tokens).toHaveLength(tileTokenSquares(laid?.assetId ?? '').length)
    for (const _ of tokens) explored = unwrap(undoLastBoardChange(explored, CASH1981))
    expect(explored.board.pieces.some((piece) => piece.tileId !== undefined)).toBe(false)
    const noTile = unwrap(undoLastBoardChange(explored, CASH1981))
    expect(tilesOn(noTile)).toBe(1)
    expect(movementOf(armyOf(noTile), 1)).toMatchObject({ used: 1 })

    const refunded = unwrap(undoLastBoardChange(noTile, CASH1981))
    expect(movementOf(armyOf(refunded), 1)).toBeNull()
  })

  it("refuses another player's figure", () => {
    const state = place(withStartTile(game()), 'figures/bluearmy', 3, 1)
    const refused = unwrapErr(
      exploreSquare(state, { playerId: CASH1981, pieceId: armyOf(state).id, column: 4, row: 1 }),
    )
    expect(refused.kind).toBe('FIGURE_MOVE_ILLEGAL')
  })
})

describe('Navigation and fog', () => {
  /** The army on D3, with `speed` movement; D3 (forest) -> D2 (forest) -> D1 (water), and E1 east of D1 is fog. */
  const crossing = (speed: string, how: 'Navigation' | 'Sailing' | 'England', column = 3, row = 2): GameState => {
    const base = place(withStartTile(game()), 'figures/redarmy', column, row)
    return {
      ...base,
      players: base.players.map((player) =>
        player.playerId === CASH1981
          ? {
              ...player,
              stats: { ...player.stats, mvmt: speed },
              ...(how === 'England'
                ? { civilization: { name: 'England' } as Playerhand['civilization'] }
                : { techsChosen: [{ name: how, hidden: false }] as unknown as Playerhand['techsChosen'] }),
            }
          : player,
      ),
    }
  }
  const offersD1 = (state: GameState): boolean => optionsOf(state).destinations.some((cell) => cell.column === 3 && cell.row === 0)

  it('lets a figure that only crosses water stop in water that touches fog, with movement to explore and then leave', () => {
    for (const how of ['Navigation', 'England'] as const) {
      expect(offersD1(crossing('4', how))).toBe(true)
      // Water that touches no fog (A3) is still never an ending square
      expect(optionsOf(crossing('4', how)).destinations.some((cell) => cell.column === 0 && cell.row === 2)).toBe(false)
    }
    // Without either, water is not entered at all
    expect(offersD1(place(withStartTile(game()), 'figures/redarmy', 3, 2))).toBe(false)
  })

  it('does not offer that water when exploring from it would leave nothing to get back to land with', () => {
    // D1 is 2 away: speed 3 leaves 1, enough to explore but not to leave again (human, 2026-12-26)
    expect(offersD1(crossing('3', 'Navigation'))).toBe(false)
    expect(offersD1(crossing('3', 'England'))).toBe(false)
    expect(offersD1(crossing('2', 'Navigation'))).toBe(false)
  })

  it('does not let a figure already in such water explore with its last movement but one to spare', () => {
    const stuck = crossing('1', 'Navigation', 3, 0)
    expect(optionsOf(stuck).explore).toEqual([])
    const refused = unwrapErr(exploreSquare(stuck, { playerId: CASH1981, pieceId: armyOf(stuck).id, column: 4, row: 0 }))
    expect(refused).toMatchObject({ kind: 'FIGURE_MOVE_ILLEGAL', reason: expect.stringContaining('get back to land') })
    expect(optionsOf(crossing('2', 'Navigation', 3, 0)).explore).toContainEqual(expect.objectContaining({ column: 4, row: 0 }))
  })

  it('counts the whole walk back to land, not just one square of it', () => {
    // Tile 14: B1 is land, C1 and D1 water with fog east of D1, and no land nearer D1 than 2 squares
    const deep = (speed: string, column: number): GameState => {
      const state = crossing(speed, 'Navigation', column, 0)
      return { ...state, board: { ...state.board, pieces: state.board.pieces.map((piece) => (piece.category === 'tile' ? { ...piece, assetId: 'tiles/tile14' } : piece)) } }
    }
    expect(optionsOf(deep('2', 3)).explore).toEqual([])
    expect(optionsOf(deep('3', 3)).explore).toContainEqual(expect.objectContaining({ column: 4, row: 0 }))
    // From B1 the way out to D1 is 2 and so is the way back: with 4 movement the exploring cannot be paid for as well
    expect(offersD1(deep('4', 1))).toBe(false)
    expect(offersD1(deep('5', 1))).toBe(true)
  })

  it('refuses a group in water it may not end on unless every figure can still get back to land', () => {
    const one = crossing('3', 'Navigation', 3, 0)
    const two = place(one, 'figures/redscout', 3, 0)
    const figures = (state: GameState): BoardPiece[] => state.board.pieces.filter((piece) => piece.category === 'figure')
    const tired: GameState = { ...two, board: { ...two.board, pieces: two.board.pieces.map((piece) =>
      (piece.assetId.endsWith('scout') ? { ...piece, movement: { turn: 1, used: 3, locked: false } } : piece)) } }
    const explore = (state: GameState) => exploreGroup(state, { playerId: CASH1981, pieceIds: figures(state).map((piece) => piece.id), column: 4, row: 0 })
    const offered = (state: GameState) => groupMovementOptions(state.board, findPlayer(state, CASH1981)!, figures(state), 1)?.explore ?? []

    expect(explore(two).ok).toBe(true)
    expect(offered(two)).toContainEqual(expect.objectContaining({ column: 4, row: 0 }))
    expect(unwrapErr(explore(tired)).kind).toBe('FIGURE_MOVE_ILLEGAL')
    expect(offered(tired)).toEqual([])
  })

  it('lets one movement do on land, and in water where the figure may end its move', () => {
    expect(optionsOf(crossing('1', 'Sailing', 3, 0)).explore).toContainEqual(expect.objectContaining({ column: 4, row: 0 }))
    expect(optionsOf(crossing('1', 'Navigation', 3, 1)).explore).toContainEqual(expect.objectContaining({ column: 4, row: 1 }))
  })
})

describe('exploring as a group', () => {
  /** An army and a scout on D2, the scout first on the board and in the group, with `used` movement already spent. */
  const pair = (used: { army?: number; scout?: number } = {}) => {
    const placed = place(place(withStartTile(game()), 'figures/redscout', 3, 1), 'figures/redarmy', 3, 1)
    const state: GameState = {
      ...placed,
      board: { ...placed.board, pieces: placed.board.pieces.map((piece) => {
        const spent = piece.assetId.endsWith('army') ? used.army : piece.assetId.endsWith('scout') ? used.scout : undefined
        return spent === undefined ? piece : { ...piece, movement: { turn: 1, used: spent, locked: false } }
      }) },
    }
    const idOf = (kind: string): string => state.board.pieces.find((piece) => piece.assetId.endsWith(kind))!.id
    return { state, army: idOf('army'), scout: idOf('scout') }
  }
  const usedBy = (state: GameState, id: string): number =>
    movementOf(state.board.pieces.find((piece) => piece.id === id) as BoardPiece, 1)?.used ?? 0

  it('draws one tile, charges 1 movement to the army alone and is taken back by one Undo', () => {
    const { state, army, scout } = pair()
    const explored = unwrap(exploreGroup(state, { playerId: CASH1981, pieceIds: [scout, army], column: 4, row: 1 }))

    expect(tilesOn(explored)).toBe(tilesOn(state) + 1)
    expect(usedBy(explored, army)).toBe(1)
    expect(usedBy(explored, scout)).toBe(0)
    // The group's line comes first, before the tile's own line, and the last entry counts both
    const lines = explored.log.map((line) => line.publicLog)
    const said = 'cash1981 explored E2 with Red scout and Red army on D2 (1 movement, from Red army)'
    expect(lines).toContain(said)
    expect(lines.indexOf(said)).toBeLessThan(lines.findIndex((line) => line.includes('drew')))
    expect(explored.board.history.at(-1)?.logLength).toBe(explored.log.length)

    const undone = unwrap(undoLastBoardChange(explored, CASH1981))
    expect(tilesOn(undone)).toBe(tilesOn(state))
    expect(usedBy(undone, army)).toBe(0)
    // One Redo brings the whole group exploration back, or none of it
    const redone = unwrap(redoLastBoardChange(undone, CASH1981))
    expect(tilesOn(redone)).toBe(tilesOn(state) + 1)
    expect(usedBy(redone, army)).toBe(1)
    expect(usedBy(redone, scout)).toBe(0)
    expect(redone.board.redo).toHaveLength(0)
  })

  it('lets the other figure pay when the army has no movement left', () => {
    const { state, army, scout } = pair({ army: 9 })
    const explored = unwrap(exploreGroup(state, { playerId: CASH1981, pieceIds: [army, scout], column: 4, row: 1 }))
    expect(usedBy(explored, scout)).toBe(1)
    expect(usedBy(explored, army)).toBe(9)
    const pieces = state.board.pieces.filter((piece) => piece.category === 'figure')
    expect(groupMovementOptions(state.board, findPlayer(state, CASH1981)!, pieces, 1)?.explore)
      .toContainEqual(expect.objectContaining({ column: 4, row: 1 }))
  })

  it('refuses when no figure of the group can explore, changing nothing', () => {
    const { state, army, scout } = pair()
    // One figure alone is not a group; fog that is not next to the square is refused
    expect(unwrapErr(exploreGroup(state, { playerId: CASH1981, pieceIds: [army], column: 4, row: 1 })).kind).toBe('FIGURE_MOVE_ILLEGAL')
    expect(unwrapErr(exploreGroup(state, { playerId: CASH1981, pieceIds: [army, scout], column: 6, row: 6 })).kind).toBe('FIGURE_MOVE_ILLEGAL')
    const spent = pair({ army: 9, scout: 9 })
    expect(unwrapErr(exploreGroup(spent.state, { playerId: CASH1981, pieceIds: [spent.army, spent.scout], column: 4, row: 1 })).kind).toBe('FIGURE_MOVE_ILLEGAL')
  })
})

describe('tile choice', () => {
  function setup() {
    const base = place(place(withStartTile(game()), 'figures/redarmy', 3, 1), 'figures/redscout', 3, 1)
    const state: GameState = {
      ...base, live: true, houseRules: [{ id: 'choose', catalogId: null, ...TILE_CHOICE_RULE }],
      players: base.players.map(player => {
        const t = createPlayerTurn(player.username, 1)
        return { ...player, playerTurns: [{ ...t, done: { ...t.done, SOT: true, TRADE: true, CM: true } }] }
      }),
    }
    const pieceIds = state.board.pieces.filter(p => p.category === 'figure').map(p => p.id)
    return { state, input: { playerId: CASH1981, pieceIds, column: 4, row: 1 } }
  }

  it('shows the pair only to its owner after a legal attempt and never moves or draws on preview', () => {
    const { state, input } = setup()
    expect(beginExploration(state, { ...input, column: 6 }).ok).toBe(false)
    expect(beginExploration(state, { ...input, playerId: KARANDRAS1 }).ok).toBe(false)
    const offered = unwrap(beginExploration(state, input))
    expect(offered.board).toBe(state.board)
    expect(offered.items).toBe(state.items)
    expect(offered.log).toBe(state.log)
    expect(toPlayerView(offered, CASH1981).board.tileOffer).toMatchObject({ square: 'E2', rotation: 90 })
    for (const other of [KARANDRAS1, 'spectator']) {
      expect(toPlayerView(offered, other)).toEqual(toPlayerView(state, other))
      expect(chooseTile(offered, other, state.rev, 0).ok).toBe(false)
    }
    expect(beginExploration(offered, input).ok).toBe(false)
    expect(chooseTile(offered, CASH1981, state.rev, 2).ok).toBe(false)
    expect(draw(offered, { playerId: CASH1981, sheetName: 'TILES' }).ok).toBe(false)
  })

  it.each([0, 1])('places option %i once, preserves other decks, charges the army alone and reopens the same pair on Undo', choice => {
    const { state, input } = setup()
    const offered = unwrap(beginExploration(state, input))
    const tiles = state.items.filter(item => item.sheetName === 'TILES')
    const picked = unwrap(chooseTile(offered, CASH1981, state.rev, choice))
    const placed = picked.board.history.find(h => h.drawnCard === tiles[choice]?.id)
    expect(placed?.change.kind).toBe('place')
    expect(picked.pendingTileOffer).toBeUndefined()
    const rest = tiles.filter((_, i) => i !== choice)
    const after = picked.items.filter(item => item.sheetName === 'TILES')
    expect(after).toHaveLength(rest.length)
    expect(after).toEqual(expect.arrayContaining(rest))
    expect(after).not.toEqual(rest)
    expect(picked.items.filter(i => i.sheetName !== 'TILES')).toEqual(state.items.filter(i => i.sheetName !== 'TILES'))
    expect(input.pieceIds.map(id => picked.board.pieces.find(p => p.id === id)?.movement?.used)).toEqual([1, 0])
    // The one that paid nothing explored with the group all the same
    expect(input.pieceIds.map(id => picked.board.pieces.find(p => p.id === id)?.movement?.grouped)).toEqual([true, true])
    expect(chooseTile(picked, CASH1981, state.rev, choice).ok).toBe(false)
    const undone = unwrap(undoBoardChange({ ...picked, rev: picked.rev + 1 }, CASH1981))
    expect(undone.pendingTileOffer?.ids).toEqual(offered.pendingTileOffer?.ids)
    expect(undone.pendingTileOffer?.preview.offerId).not.toBe(offered.pendingTileOffer?.preview.offerId)
    expect(undone.board.pieces).toEqual(state.board.pieces)
    expect(undone.board.redo).toEqual([])
    expect(toPlayerView(undone, CASH1981).board.tileOffer?.assets).toEqual(offered.pendingTileOffer?.preview.assets)
    for (const viewer of [CASH1981, KARANDRAS1]) expect(JSON.stringify(toPlayerView(undone, viewer))).not.toContain('chosenTileOffers')
    expect(JSON.stringify(toPlayerView(picked, KARANDRAS1))).not.toContain('chosenTileOffers')

    // The other tile can be taken this time, and taken back again
    const other = unwrap(chooseTile(undone, CASH1981, picked.rev + 1, 1 - choice))
    expect(other.board.history.some(entry => entry.drawnCard === tiles[1 - choice]?.id)).toBe(true)
    expect(unwrap(undoBoardChange(other, CASH1981)).pendingTileOffer?.ids).toEqual(offered.pendingTileOffer?.ids)

    // Once Movement is over the choice could no longer be made, so the exploration stays
    const moved = { ...picked, players: picked.players.map(player => ({ ...player, playerTurns: player.playerTurns.map(t => ({ ...t, done: { ...t.done, MOVEMENT: true } })) })) }
    expect(undoBoardChange(moved, CASH1981).ok).toBe(false)
  })

  it('is spoiled by a change to its turn, cards, figures or target square, and by nothing else', () => {
    const { state, input } = setup()
    const offered = unwrap(beginExploration(state, input))
    const elsewhere = place(offered, 'figures/bluearmy', 1, 6)
    expect(breaksTileOffer(offered, elsewhere)).toBe(false)
    expect(chooseTile(elsewhere, CASH1981, state.rev, 0).ok).toBe(true)
    const cards = { ...offered, items: offered.items.filter(item => item.id !== offered.pendingTileOffer?.ids[0]) }
    expect(breaksTileOffer(offered, cards)).toBe(true)
    const moved = { ...offered, board: { ...offered.board, pieces: offered.board.pieces.map(p => p.id === input.pieceIds[0] ? { ...p, x: p.x + 10 } : p) } }
    expect(breaksTileOffer(offered, moved)).toBe(true)
    expect(breaksTileOffer(offered, place(offered, 'tiles/tile13', 4, 0))).toBe(true)
    const turn = { ...offered, players: offered.players.map(player => ({ ...player, playerTurns: player.playerTurns.map(t => ({ ...t, done: { ...t.done, MOVEMENT: true } })) })) }
    expect(breaksTileOffer(offered, turn)).toBe(true)
  })

  it('falls back to an ordinary exploration with one tile and leaves standard games unchanged', () => {
    const { state, input } = setup()
    const regular = { ...state, houseRules: [] }
    expect(beginExploration(regular, input)).toEqual(exploreGroup(regular, input))
    const one = state.items.find(item => item.sheetName === 'TILES')
    const last = unwrap(beginExploration({ ...state, items: state.items.filter(i => i.sheetName !== 'TILES' || i === one) }, input))
    expect(last.pendingTileOffer).toBeUndefined()
    expect(tilesOn(last)).toBe(tilesOn(state) + 1)
  })
})

describe('exploring and moving on in one go (human, 2026-12-26)', () => {
  it('ends the move of a figure that explored once another figure explores', () => {
    const state = place(place(withStartTile(game()), 'figures/redarmy', 3, 1), 'figures/redscout', 3, 3)
    const idOf = (kind: string, from: GameState): string => from.board.pieces.find((piece) => piece.assetId === `figures/red${kind}`)!.id
    const first = unwrap(exploreSquare(state, { playerId: CASH1981, pieceId: idOf('army', state), column: 4, row: 1 }))
    const second = unwrap(exploreSquare(first, { playerId: CASH1981, pieceId: idOf('scout', first), column: 3, row: 4 }))
    const armyIn = (from: GameState) => movementOf(from.board.pieces.find((piece) => piece.id === idOf('army', from))!, 1)
    expect(armyIn(first)).toMatchObject({ used: 1, locked: false })
    expect(armyIn(second)).toMatchObject({ used: 1, locked: true })
  })
})
