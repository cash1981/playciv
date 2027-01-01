/**
 * The movement ability of the culture cards (issue #302): Migrants, Colonists,
 * Immigrants, and the group cards Disoriented, Lost and Out of Position.
 */

import { describe, expect, it } from 'vitest'

import { bringToFront, placePiece, setWonderOwner, travelFigure, undoLastBoardChange } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { CARD_MOVE_RULES } from '../src/card-movement.js'
import { cardMoveDestinations, cardWaterRulesOf, checkCardRoute, planCardRoute } from '../src/movement.js'
import { mapCellOf } from '../src/blockade.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'

import { player, withCardInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981, CHUL, firstCivGame, ITCHI, KARANDRAS1 } from './fixture.js'

const AT = '2026-10-28T12:00:00.000Z'

/** The fixture has four Red seats; card movement needs a real owner per seat. */
function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return {
    ...base,
    players: base.players.map((candidate, index) => ({
      ...candidate,
      color: colours[index] ?? 'Yellow',
    })),
  }
}

const cmTurn = (): GameState =>
  unwrap(markPhasesDone(game(), { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))

const movementTurn = (): GameState =>
  unwrap(markPhasesDone(game(), { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' }))

/** Places a piece with its centre in the map square at `column`, `row`. */
function place(
  state: GameState,
  assetId: string,
  column: number,
  row: number,
  playerId = CASH1981,
): GameState {
  state = coverMap(state)
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  const placed = unwrap(
    placePiece(state, {
      playerId,
      assetId,
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
      y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
    }),
  )
  // A real tile goes above the tile backs that cover the rest of the map
  const tile = asset.category === 'tile' ? placed.board.pieces.find((piece) => piece.assetId === assetId) : undefined
  return tile === undefined ? placed : unwrap(bringToFront(placed, { playerId, pieceId: tile.id }))
}

const figuresIn = (state: GameState, column: number, row: number) =>
  state.board.pieces.filter((piece) => {
    if (piece.category !== 'figure') return false
    const cell = mapCellOf(state.board, piece)
    return cell?.column === column && cell.row === row
  })

const withTech = (state: GameState, name: string): GameState => {
  const owner = state.players.find((candidate) => candidate.playerId === CASH1981)
  if (owner === undefined) throw new Error('missing player')
  return {
    ...state,
    players: state.players.map((candidate) =>
      candidate.playerId === CASH1981
        ? {
            ...candidate,
            techsChosen: [
              ...candidate.techsChosen,
              { name, hidden: false } as GameState['players'][number]['techsChosen'][number],
            ],
          }
        : candidate,
    ),
  }
}

const play = (
  state: GameState,
  itemId: string,
  name: string,
  from: { readonly column: number; readonly row: number },
  to: { readonly column: number; readonly row: number },
  options: {
    readonly targets?: readonly string[]
    readonly figureId?: string
    readonly route?: readonly { readonly column: number; readonly row: number }[]
  } = {},
) =>
  performAssistedAction(state, {
    playerId: CASH1981,
    action: 'playCard',
    requestId: `req-${name}`,
    at: AT,
    payload: {
      itemId,
      targets: options.targets ?? [],
      from,
      to,
      ...(options.figureId === undefined ? {} : { figureId: options.figureId }),
      ...(options.route === undefined ? {} : { route: options.route }),
    },
  })

const voted = (state: GameState, logId: string): GameState =>
  [KARANDRAS1, ITCHI, CHUL].reduce(
    (next, playerId) => unwrap(vote(next, { logId, playerId, vote: true, at: AT })),
    state,
  )

describe('the card list', () => {
  it('has the printed allowances', () => {
    expect(CARD_MOVE_RULES.get('Migrants')).toEqual({ kind: 'one', allowance: 2 })
    expect(CARD_MOVE_RULES.get('Colonists')).toEqual({ kind: 'one', allowance: 4 })
    expect(CARD_MOVE_RULES.get('Immigrants')).toEqual({ kind: 'one', allowance: 6 })
    expect(CARD_MOVE_RULES.get('Disoriented')).toEqual({ kind: 'group', allowance: 2 })
    expect(CARD_MOVE_RULES.get('Lost')).toEqual({ kind: 'group', allowance: 3 })
    expect(CARD_MOVE_RULES.get('Out of Position')).toEqual({ kind: 'group', allowance: 4 })
  })

  it('offers the one-figure movement only in Movement and the group move in City Management', () => {
    const migrants = withCardInHand(movementTurn(), 'Migrants').state
    expect(playableCardsOf(migrants, player(migrants)).find((card) => card.name === 'Migrants')?.mapMove).toEqual({
      kind: 'one',
      allowance: 2,
    })
    const migrantsInCm = withCardInHand(cmTurn(), 'Migrants').state
    expect(playableCardsOf(migrantsInCm, player(migrantsInCm)).find((card) => card.name === 'Migrants')?.mapMove).toBeNull()

    const lost = withCardInHand(cmTurn(), 'Lost').state
    expect(playableCardsOf(lost, player(lost)).find((card) => card.name === 'Lost')?.mapMove).toEqual({
      kind: 'group',
      allowance: 3,
    })
  })
})

describe('one-figure cards', () => {
  it('moves one chosen figure, without locking its normal movement', () => {
    const { state, itemId } = withCardInHand(movementTurn(), 'Migrants')
    const withFigures = place(place(state, 'figures/redarmy', 4, 4), 'figures/redscout', 4, 4)
    const army = figuresIn(withFigures, 4, 4).find((piece) => piece.assetId === 'figures/redarmy')
    if (army === undefined) throw new Error('missing army')

    const played = unwrap(play(withFigures, itemId, 'Migrants', { column: 4, row: 4 }, { column: 4, row: 6 }, { figureId: army.id }))

    expect(figuresIn(played, 4, 6)).toHaveLength(1)
    expect(figuresIn(played, 4, 6)[0]?.id).toBe(army.id)
    expect(figuresIn(played, 4, 4)).toHaveLength(1)
    expect(figuresIn(played, 4, 6)[0]?.movement).toBeUndefined()
  })

  it('moves a figure after its normal travel, since the card is a separate move', () => {
    const { state, itemId } = withCardInHand(movementTurn(), 'Migrants')
    let withFigure = place(state, 'figures/redarmy', 2, 2)
    const army = figuresIn(withFigure, 2, 2)[0]
    if (army === undefined) throw new Error('missing army')
    withFigure = unwrap(
      travelFigure(withFigure, { playerId: CASH1981, pieceId: army.id, column: 2, row: 3 }),
    )
    const travelled = figuresIn(withFigure, 2, 3)[0]
    if (travelled === undefined) throw new Error('missing travelled army')
    expect(travelled.movement).toMatchObject({ used: 1, locked: false, reason: 'travel' })

    const played = unwrap(
      play(withFigure, itemId, 'Migrants', { column: 2, row: 3 }, { column: 4, row: 3 }, { figureId: army.id }),
    )
    expect(figuresIn(played, 4, 3)).toHaveLength(1)
    expect(figuresIn(played, 4, 3)[0]?.movement).toMatchObject({ used: 1, locked: false, reason: 'travel' })
  })

  it('refuses a non-empty destination and a figure locked by Galileo', () => {
    const { state, itemId } = withCardInHand(movementTurn(), 'Migrants')
    const withFigure = place(state, 'figures/redarmy', 2, 2)
    const army = figuresIn(withFigure, 2, 2)[0]
    if (army === undefined) throw new Error('missing army')
    const blocked = place(withFigure, 'resources/hut', 2, 3)
    expect(
      unwrapErr(play(blocked, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 3 }, { figureId: army.id })).kind,
    ).toBe('ASSISTED_ACTION_REJECTED')

    const galileoLocked: GameState = {
      ...withFigure,
      board: {
        ...withFigure.board,
        pieces: withFigure.board.pieces.map((piece) =>
          piece.id === army.id
            ? { ...piece, movement: { turn: 1, used: 0, locked: true, reason: 'galileo' } }
            : piece,
        ),
      },
    }
    expect(
      unwrapErr(play(galileoLocked, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 4 }, { figureId: army.id })).kind,
    ).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('uses ordinary water rules: a figure on water may move on water with Sailing', () => {
    const base = withTech(movementTurn(), 'Sailing')
    const { state, itemId } = withCardInHand(base, 'Migrants')
    let withFigure = place(state, 'tiles/tile05', 0, 0)
    withFigure = place(withFigure, 'figures/redarmy', 0, 0)
    const army = figuresIn(withFigure, 0, 0)[0]
    if (army === undefined) throw new Error('missing army')
    const played = unwrap(
      play(withFigure, itemId, 'Migrants', { column: 0, row: 0 }, { column: 1, row: 0 }, { figureId: army.id }),
    )
    expect(figuresIn(played, 1, 0)).toHaveLength(1)
  })

  it('refuses a destination beyond the card allowance', () => {
    const { state, itemId } = withCardInHand(movementTurn(), 'Migrants')
    const withFigure = place(state, 'figures/redarmy', 2, 2)
    const army = figuresIn(withFigure, 2, 2)[0]
    if (army === undefined) throw new Error('missing army')
    expect(
      unwrapErr(play(withFigure, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 5 }, { figureId: army.id })).kind,
    ).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('undoes the card move and returns the card', () => {
    const { state, itemId } = withCardInHand(movementTurn(), 'Migrants')
    const withFigure = place(state, 'figures/redarmy', 2, 2)
    const army = figuresIn(withFigure, 2, 2)[0]
    if (army === undefined) throw new Error('missing army')
    const played = unwrap(play(withFigure, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 4 }, { figureId: army.id }))
    expect(unwrapErr(undoLastBoardChange(played, CASH1981)).kind).toBe('BOARD_UNDO_ASSISTED')

    const record = played.assistedActions.at(-1)
    if (record === undefined) throw new Error('missing record')
    const undone = voted(unwrap(initiateUndo(played, { logId: record.logId, playerId: CASH1981 })), record.logId)
    expect(figuresIn(undone, 2, 2)).toHaveLength(1)
    expect(figuresIn(undone, 2, 4)).toHaveLength(0)
    expect(player(undone).items.some((item) => 'name' in item && item.name === 'Migrants')).toBe(true)
  })
})

  it('refuses the undo when the figure’s movement changed after the card', () => {
    const { state, itemId } = withCardInHand(movementTurn(), 'Migrants')
    const withFigure = place(state, 'figures/redarmy', 2, 2)
    const army = figuresIn(withFigure, 2, 2)[0]
    if (army === undefined) throw new Error('missing army')
    const played = unwrap(play(withFigure, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 4 }, { figureId: army.id }))
    const changed: GameState = {
      ...played,
      board: {
        ...played.board,
        pieces: played.board.pieces.map((piece) =>
          piece.id === army.id
            ? { ...piece, movement: { turn: 1, used: 0, locked: true, reason: 'galileo' } }
            : piece,
        ),
      },
    }
    const record = changed.assistedActions.at(-1)
    if (record === undefined) throw new Error('missing record')
    const asked = unwrap(initiateUndo(changed, { logId: record.logId, playerId: CASH1981 }))
    let result = null as ReturnType<typeof vote> | null
    let next = asked
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) {
      result = vote(next, { logId: record.logId, playerId, vote: true, at: AT })
      if (!result.ok) break
      next = result.value
    }
    expect(result?.ok).toBe(false)
    expect(result?.ok === false ? result.error.kind : null).toBe('ASSISTED_UNDO_BLOCKED')
  })

describe('a card move undone after another figure moved', () => {
  it('is allowed, and the figure stays stopped', () => {
    const { state, itemId } = withCardInHand(movementTurn(), 'Migrants')
    const start = place(place(state, 'figures/redarmy', 2, 2), 'figures/redscout', 3, 2)
    const army = figuresIn(start, 2, 2)[0]
    const scout = figuresIn(start, 3, 2)[0]
    if (army === undefined || scout === undefined) throw new Error('missing figure')
    const walked = unwrap(travelFigure(start, { playerId: CASH1981, pieceId: army.id, column: 2, row: 3 }))
    const played = unwrap(play(walked, itemId, 'Migrants', { column: 2, row: 3 }, { column: 4, row: 3 }, { figureId: army.id }))
    const other = unwrap(travelFigure(played, { playerId: CASH1981, pieceId: scout.id, column: 3, row: 3 }))
    expect(figuresIn(other, 4, 3)[0]?.movement).toMatchObject({ used: 1, locked: true, endedByAnother: true })

    const record = other.assistedActions.at(-1)
    if (record === undefined) throw new Error('missing record')
    const undone = voted(unwrap(initiateUndo(other, { logId: record.logId, playerId: CASH1981 })), record.logId)
    expect(figuresIn(undone, 2, 3)[0]?.movement).toMatchObject({ used: 1, locked: true, endedByAnother: true })
  })
})

describe('group cards', () => {
  it('moves every chosen player’s figure together and keeps their normal movement', () => {
    const { state, itemId } = withCardInHand(cmTurn(), 'Lost')
    const withFigures = place(place(state, 'figures/bluearmy', 4, 4, KARANDRAS1), 'figures/bluearmy', 4, 4, KARANDRAS1)
    expect(figuresIn(withFigures, 4, 4)).toHaveLength(2)
    const played = unwrap(
      play(withFigures, itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 7 }),
    )
    expect(figuresIn(played, 4, 7)).toHaveLength(2)
    expect(figuresIn(played, 4, 4)).toHaveLength(0)
    for (const figure of figuresIn(played, 4, 7)) expect(figure.movement).toBeUndefined()
  })

  it('asks for the agreement of a United Nations owner whose figures it moves, and says so in the log', () => {
    const { state, itemId } = withCardInHand(cmTurn(), 'Lost')
    const base = place(place(state, 'figures/bluearmy', 4, 4, KARANDRAS1), 'figures/bluearmy', 4, 4, KARANDRAS1)
    const un = unwrap(placePiece(base, { playerId: KARANDRAS1, assetId: 'wonders/unitednations', x: 40, y: 700 }))
    const piece = un.board.pieces.at(-1)
    if (piece === undefined || piece.assetId !== 'wonders/unitednations') throw new Error('the wonder was not placed')
    const owned = unwrap(setWonderOwner(un, { playerId: KARANDRAS1, pieceId: piece.id, ownerId: KARANDRAS1 }))
    const from = { column: 4, row: 4 }
    const to = { column: 4, row: 7 }
    expect(JSON.stringify(unwrapErr(play(owned, itemId, 'Lost', from, to)))).toContain('United Nations')
    expect(figuresIn(owned, 4, 4)).toHaveLength(2)
    const agreed = unwrap(performAssistedAction(owned, {
      playerId: CASH1981, action: 'playCard', requestId: 'req-un', at: AT,
      payload: { itemId, targets: [], from, to, consents: [KARANDRAS1] },
    }))
    expect(figuresIn(agreed, 4, 7)).toHaveLength(2)
    expect(agreed.log.at(-1)?.publicLog).toContain('with the agreement of Karandras1 (United Nations)')
  })

  it('refuses a source with figures of two other players, and ignores the acting player’s own figure', () => {
    const { state, itemId } = withCardInHand(cmTurn(), 'Lost')
    const joint = place(place(state, 'figures/bluearmy', 4, 4, KARANDRAS1), 'figures/greenarmy', 4, 4, ITCHI)
    expect(unwrapErr(play(joint, itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 7 })).kind).toBe(
      'ASSISTED_ACTION_REJECTED',
    )

    const mixed = place(place(state, 'figures/redarmy', 4, 4, CASH1981), 'figures/bluearmy', 4, 4, KARANDRAS1)
    const played = unwrap(play(mixed, itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 7 }))
    expect(figuresIn(played, 4, 4)).toHaveLength(1)
    expect(figuresIn(played, 4, 4)[0]?.assetId).toBe('figures/redarmy')
    expect(figuresIn(played, 4, 7)).toHaveLength(1)
    expect(figuresIn(played, 4, 7)[0]?.assetId).toBe('figures/bluearmy')
  })

  it('refuses a non-empty destination and a group with a Galileo-locked figure', () => {
    const { state, itemId } = withCardInHand(cmTurn(), 'Lost')
    const withFigure = place(state, 'figures/bluearmy', 4, 4, KARANDRAS1)
    const blue = figuresIn(withFigure, 4, 4)[0]
    if (blue === undefined) throw new Error('missing blue army')
    const blocked = place(withFigure, 'buildings/temple', 4, 5)
    expect(
      unwrapErr(play(blocked, itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 5 })).kind,
    ).toBe('ASSISTED_ACTION_REJECTED')

    const galileoLocked: GameState = {
      ...withFigure,
      board: {
        ...withFigure.board,
        pieces: withFigure.board.pieces.map((piece) =>
          piece.id === blue.id
            ? { ...piece, movement: { turn: 1, used: 0, locked: true, reason: 'galileo' } }
            : piece,
        ),
      },
    }
    expect(
      unwrapErr(play(galileoLocked, itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 7 })).kind,
    ).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('does not cross or end on water', () => {
    const { state, itemId } = withCardInHand(cmTurn(), 'Lost')
    // Tile 05 has land at A4 and water at A3.
    const withFigures = place(place(state, 'tiles/tile05', 0, 0), 'figures/bluearmy', 0, 3, KARANDRAS1)
    const refused = unwrapErr(
      play(withFigures, itemId, 'Lost', { column: 0, row: 3 }, { column: 0, row: 2 }),
    )
    expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')
  })
})

describe('a group card crossing its owner’s own figures', () => {
  // Lost moves up to 3 squares; (4, 7) is three straight south of (4, 4), so the only way is through (4, 5) and (4, 6)
  const scene = (stacking: number, groupSize: number) => {
    const { state, itemId } = withCardInHand(cmTurn(), 'Lost')
    const limited: GameState = {
      ...state,
      players: state.players.map((candidate) =>
        candidate.playerId === KARANDRAS1 ? { ...candidate, stats: { ...candidate.stats, stacking } } : candidate,
      ),
    }
    let withFigures = place(limited, 'figures/bluescout', 4, 5, KARANDRAS1)
    for (let count = 0; count < groupSize; count += 1) withFigures = place(withFigures, 'figures/bluearmy', 4, 4, KARANDRAS1)
    return { withFigures, itemId }
  }

  it('does not let the group pass a square where it would stand with another figure past the stacking limit', () => {
    // Two figures and the scout on (4, 5) make three on a square with a limit of 2
    const { withFigures, itemId } = scene(2, 2)
    expect(figuresIn(withFigures, 4, 4)).toHaveLength(2)
    const refused = unwrapErr(play(withFigures, itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 7 }))
    expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('lets the group pass while the figures on the square and the group fit the limit', () => {
    const roomy = scene(3, 2)
    expect(figuresIn(unwrap(play(roomy.withFigures, roomy.itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 7 })), 4, 7)).toHaveLength(2)
    // A group of one passes the same square with a limit of 2
    const single = scene(2, 1)
    expect(figuresIn(unwrap(play(single.withFigures, single.itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 7 })), 4, 7)).toHaveLength(1)
  })
})

describe('crossing squares on the way (rules 50 and 52)', () => {
  const migrantsTurn = () => withCardInHand(movementTurn(), 'Migrants')

  it('lets Migrants cross a friendly figure while there is stacking room', () => {
    const { state, itemId } = migrantsTurn()
    let withFigures = place(state, 'figures/redarmy', 2, 2)
    withFigures = place(withFigures, 'figures/redscout', 2, 3)
    const army = figuresIn(withFigures, 2, 2)[0]
    if (army === undefined) throw new Error('missing army')
    // Two squares south, past the scout on (2, 3), to the empty (2, 4)
    const played = unwrap(play(withFigures, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 4 }, { figureId: army.id }))
    expect(figuresIn(played, 2, 4)).toHaveLength(1)
  })

  it('does not let Migrants cross another player\'s figure without Flight, but does with Flight', () => {
    const { state, itemId } = migrantsTurn()
    let withFigures = place(state, 'figures/redarmy', 2, 2)
    withFigures = place(withFigures, 'figures/bluearmy', 2, 3, KARANDRAS1)
    const army = figuresIn(withFigures, 2, 2)[0]
    if (army === undefined) throw new Error('missing army')
    // (2, 4) is two squares away and every shorter way round is longer than the card's 2
    const refused = unwrapErr(
      play(withFigures, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 4 }, { figureId: army.id }),
    )
    expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')

    const flying = withTech(withFigures, 'Flight')
    const played = unwrap(play(flying, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 4 }, { figureId: army.id }))
    expect(figuresIn(played, 2, 4)).toHaveLength(1)
  })

  it('does not let Migrants cross a friendly square already at the stacking limit', () => {
    const { state, itemId } = migrantsTurn()
    const limited: GameState = {
      ...state,
      players: state.players.map((candidate) =>
        candidate.playerId === CASH1981 ? { ...candidate, stats: { ...candidate.stats, stacking: 1 } } : candidate,
      ),
    }
    let withFigures = place(limited, 'figures/redarmy', 2, 2)
    withFigures = place(withFigures, 'figures/redscout', 2, 3)
    const army = figuresIn(withFigures, 2, 2)[0]
    if (army === undefined) throw new Error('missing army')
    expect(
      unwrapErr(play(withFigures, itemId, 'Migrants', { column: 2, row: 2 }, { column: 2, row: 4 }, { figureId: army.id })).kind,
    ).toBe('ASSISTED_ACTION_REJECTED')
  })
})

describe('the route of a card move (issue #362)', () => {
  const migrants = () => withCardInHand(movementTurn(), 'Migrants')
  const colonists = () => withCardInHand(movementTurn(), 'Colonists')
  const sq = (column: number, row: number) => ({ column, row })

  /** The route recorded on each figure's move in the board history, newest first. */
  const recordedRoutes = (state: GameState, pieceIds: readonly string[]) =>
    state.board.history
      .filter((entry) => entry.change.kind === 'move' && pieceIds.includes(entry.change.pieceId))
      .map((entry) => (entry.change.kind === 'move' ? entry.change.route : undefined))

  const armyAt = (state: GameState, column: number, row: number) => {
    const army = figuresIn(state, column, row).find((piece) => piece.assetId.endsWith('army'))
    if (army === undefined) throw new Error('missing army')
    return army
  }

  const withStacking = (state: GameState, playerId: string, stacking: number): GameState => ({
    ...state,
    players: state.players.map((candidate) =>
      candidate.playerId === playerId ? { ...candidate, stats: { ...candidate.stats, stacking } } : candidate,
    ),
  })

  const withCommunismLock = (state: GameState, column: number, row: number): GameState => ({
    ...state,
    assistedActions: [
      ...state.assistedActions,
      {
        id: 'lock-1',
        kind: 'communism',
        playerId: CASH1981,
        turnNumber: 1,
        phase: 'CM',
        usageKey: null,
        at: AT,
        logId: 'lock-log',
        status: 'applied',
        effect: { kind: 'communism', square: { column, row } },
      } as unknown as GameState['assistedActions'][number],
    ],
  })

  describe('an explicit route', () => {
    it('is accepted, recorded in the board history and shown in the history line and the public log', () => {
      const { state, itemId } = migrants()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      const played = unwrap(play(withArmy, itemId, 'Migrants', sq(2, 2), sq(3, 3), { figureId: army.id, route: [sq(3, 2), sq(3, 3)] }))

      expect(figuresIn(played, 3, 3).map((piece) => piece.id)).toEqual([army.id])
      expect(recordedRoutes(played, [army.id])).toEqual([[sq(3, 2), sq(3, 3)]])
      const entry = played.board.history.at(-1)
      expect(entry?.description).toContain('moved Red army C3 → D3 → D4 (2 squares) with Migrants')
      expect(played.log.at(-1)?.publicLog).toContain('moved Red army C3 → D3 → D4 (2 squares)')
    })

    it('honours the path chosen: a longer legal detour is walked square by square and charged nothing extra to the figure', () => {
      const { state, itemId } = colonists()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      // (2, 4) is two squares south, but the player goes round by the east: 4 squares, the card's allowance
      const detour = [sq(3, 2), sq(3, 3), sq(3, 4), sq(2, 4)]
      const played = unwrap(play(withArmy, itemId, 'Colonists', sq(2, 2), sq(2, 4), { figureId: army.id, route: detour }))
      expect(figuresIn(played, 2, 4).map((piece) => piece.id)).toEqual([army.id])
      expect(recordedRoutes(played, [army.id])).toEqual([detour])
      expect(played.log.at(-1)?.publicLog).toContain('C3 → D3 → D4 → D5 → C5 (4 squares)')
      expect(figuresIn(played, 2, 4)[0]?.movement).toBeUndefined()
    })

    it('is refused when it is longer than the allowance, even when the destination is near', () => {
      const { state, itemId } = migrants()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      const refused = unwrapErr(
        play(withArmy, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id, route: [sq(3, 2), sq(3, 3), sq(3, 4), sq(2, 4)] }),
      )
      expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')
      expect(JSON.stringify(refused)).toContain('at most 2')
      expect(figuresIn(withArmy, 2, 2)).toHaveLength(1)
      expect(figuresIn(withArmy, 2, 4)).toHaveLength(0)
    })

    it('is refused when it does not end on the destination', () => {
      const { state, itemId } = migrants()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      const refused = unwrapErr(
        play(withArmy, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id, route: [sq(2, 3)] }),
      )
      expect(JSON.stringify(refused)).toContain('The route ends on C4, not on C5')
    })

    it('is refused for a step that is not cardinal, a square taken twice, an empty route and a square off the map', () => {
      const { state, itemId } = colonists()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      const attempt = (to: { column: number; row: number }, route: readonly { column: number; row: number }[]) =>
        JSON.stringify(unwrapErr(play(withArmy, itemId, 'Colonists', sq(2, 2), to, { figureId: army.id, route })))
      expect(attempt(sq(3, 3), [sq(3, 3)])).toContain('is not next to C3')
      expect(attempt(sq(2, 4), [sq(2, 3), sq(3, 3), sq(2, 3), sq(2, 4)])).toContain('passes C4 twice')
      expect(attempt(sq(2, 2), [sq(2, 3), sq(2, 2)])).toContain('passes C3 twice')
      expect(attempt(sq(2, 3), [])).toContain('at least one square')
      expect(attempt(sq(2, 3), [sq(2.5, 3)])).toContain('is not next to')
      expect(figuresIn(withArmy, 2, 2)).toHaveLength(1)
    })

    it('is refused through another player’s figures without Flight, and accepted through them with Flight', () => {
      const { state, itemId } = migrants()
      const withFigures = place(place(state, 'figures/redarmy', 2, 2), 'figures/bluearmy', 2, 3, KARANDRAS1)
      const army = armyAt(withFigures, 2, 2)
      const through = [sq(2, 3), sq(2, 4)]
      const refused = unwrapErr(play(withFigures, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id, route: through }))
      expect(JSON.stringify(refused)).toContain('another player')
      const flying = withTech(withFigures, 'Flight')
      const played = unwrap(play(flying, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id, route: through }))
      expect(recordedRoutes(played, [army.id])).toEqual([through])
      expect(figuresIn(played, 2, 4).map((piece) => piece.id)).toEqual([army.id])
    })

    it('is refused through a friendly square already at the stacking limit', () => {
      const { state, itemId } = migrants()
      const limited = withStacking(state, CASH1981, 1)
      const withFigures = place(place(limited, 'figures/redarmy', 2, 2), 'figures/redscout', 2, 3)
      const army = armyAt(withFigures, 2, 2)
      const refused = unwrapErr(
        play(withFigures, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id, route: [sq(2, 3), sq(2, 4)] }),
      )
      expect(JSON.stringify(refused)).toContain('stacking limit')
    })

    it('is refused across a hut or village, which ends the move, unless Flight crosses it; Flight may not end on it', () => {
      const { state, itemId } = migrants()
      const withFigures = place(place(state, 'figures/redarmy', 2, 2), 'resources/hut', 2, 3)
      const army = armyAt(withFigures, 2, 2)
      const through = [sq(2, 3), sq(2, 4)]
      const refused = unwrapErr(play(withFigures, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id, route: through }))
      expect(JSON.stringify(refused)).toContain('a hut or village')

      const flying = withTech(withFigures, 'Flight')
      const played = unwrap(play(flying, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id, route: through }))
      expect(figuresIn(played, 2, 4)).toHaveLength(1)
      expect(unwrapErr(play(flying, itemId, 'Migrants', sq(2, 2), sq(2, 3), { figureId: army.id, route: [sq(2, 3)] })).kind).toBe(
        'ASSISTED_ACTION_REJECTED',
      )
    })

    it('may enter a Communism-locked square but not carry on from it', () => {
      const { state, itemId } = migrants()
      const withFigure = withCommunismLock(place(state, 'figures/redarmy', 2, 2), 2, 3)
      const army = armyAt(withFigure, 2, 2)
      const refused = unwrapErr(play(withFigure, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id, route: [sq(2, 3), sq(2, 4)] }))
      expect(JSON.stringify(refused)).toContain('locked by Communism')
      // Going round the locked square is fine
      const played = unwrap(play(withFigure, itemId, 'Migrants', sq(2, 2), sq(3, 3), { figureId: army.id, route: [sq(3, 2), sq(3, 3)] }))
      expect(figuresIn(played, 3, 3)).toHaveLength(1)
    })

    it('is refused when it leaves the map', () => {
      const { state, itemId } = colonists()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      const refused = unwrapErr(play(withArmy, itemId, 'Colonists', sq(2, 2), sq(2, -1), { figureId: army.id, route: [sq(2, 1), sq(2, 0), sq(2, -1)] }))
      expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')
      expect(JSON.stringify(refused)).toContain('is not on the map')
    })

    it('undoes the card with its recorded route and returns the card', () => {
      const { state, itemId } = migrants()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      const played = unwrap(play(withArmy, itemId, 'Migrants', sq(2, 2), sq(3, 3), { figureId: army.id, route: [sq(3, 2), sq(3, 3)] }))
      const record = played.assistedActions.at(-1)
      if (record === undefined) throw new Error('missing record')
      const undone = voted(unwrap(initiateUndo(played, { logId: record.logId, playerId: CASH1981 })), record.logId)
      expect(figuresIn(undone, 2, 2).map((piece) => piece.id)).toEqual([army.id])
      expect(figuresIn(undone, 3, 3)).toHaveLength(0)
      expect(player(undone).items.some((item) => 'name' in item && item.name === 'Migrants')).toBe(true)
    })
  })

  describe('without a route', () => {
    it('records the shortest route for a one-figure card', () => {
      const { state, itemId } = migrants()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      const played = unwrap(play(withArmy, itemId, 'Migrants', sq(2, 2), sq(2, 4), { figureId: army.id }))
      expect(recordedRoutes(played, [army.id])).toEqual([[sq(2, 3), sq(2, 4)]])
      expect(played.log.at(-1)?.publicLog).toContain('moved Red army C3 → C4 → C5 (2 squares)')
    })

    it('goes round what blocks the straight way and still records a route', () => {
      const { state, itemId } = colonists()
      const withFigures = place(place(state, 'figures/redarmy', 2, 2), 'figures/bluearmy', 2, 3, KARANDRAS1)
      const army = armyAt(withFigures, 2, 2)
      const played = unwrap(play(withFigures, itemId, 'Colonists', sq(2, 2), sq(2, 4), { figureId: army.id }))
      const [route] = recordedRoutes(played, [army.id])
      expect(route).toHaveLength(4)
      expect(route?.at(-1)).toEqual(sq(2, 4))
      expect(route?.some((cell) => cell.column === 2 && cell.row === 3)).toBe(false)
    })

    it('keeps the old refusal when there is no way', () => {
      const { state, itemId } = migrants()
      const withArmy = place(state, 'figures/redarmy', 2, 2)
      const army = armyAt(withArmy, 2, 2)
      const refused = unwrapErr(play(withArmy, itemId, 'Migrants', sq(2, 2), sq(2, 5), { figureId: army.id }))
      expect(JSON.stringify(refused)).toContain('C6 is not an empty square within 2 of C3')
    })
  })

  describe('a group card', () => {
    const lost = () => withCardInHand(cmTurn(), 'Lost')
    const blues = (state: GameState, column: number, row: number, count: number): GameState => {
      let next = state
      for (let n = 0; n < count; n += 1) next = place(next, 'figures/bluearmy', column, row, KARANDRAS1)
      return next
    }

    it('walks every figure along the same chosen route and records it for each', () => {
      const { state, itemId } = lost()
      const withFigures = blues(state, 4, 4, 2)
      const ids = figuresIn(withFigures, 4, 4).map((piece) => piece.id)
      const route = [sq(5, 4), sq(5, 5), sq(5, 6)]
      const played = unwrap(play(withFigures, itemId, 'Lost', sq(4, 4), sq(5, 6), { route }))
      expect(figuresIn(played, 5, 6).map((piece) => piece.id).sort()).toEqual([...ids].sort())
      expect(recordedRoutes(played, ids)).toEqual([route, route])
      expect(played.log.at(-1)?.publicLog).toContain('moved 2 figures of Karandras1 E5 → F5 → F6 → F7 (3 squares)')
      const entries = played.board.history.filter((entry) => entry.change.kind === 'move' && ids.includes(entry.change.pieceId))
      for (const entry of entries) expect(entry.description).toContain('E5 → F5 → F6 → F7 (3 squares) with Lost')
    })

    it('records the shortest route when none is given', () => {
      const { state, itemId } = lost()
      const withFigures = blues(state, 4, 4, 2)
      const ids = figuresIn(withFigures, 4, 4).map((piece) => piece.id)
      const played = unwrap(play(withFigures, itemId, 'Lost', sq(4, 4), sq(4, 7)))
      expect(recordedRoutes(played, ids)).toEqual([[sq(4, 5), sq(4, 6), sq(4, 7)], [sq(4, 5), sq(4, 6), sq(4, 7)]])
    })

    it('is refused through a square of its owner’s own figures where the group would pass the stacking limit', () => {
      const { state, itemId } = lost()
      const limited = withStacking(state, KARANDRAS1, 2)
      const withFigures = blues(place(limited, 'figures/bluescout', 4, 5, KARANDRAS1), 4, 4, 2)
      const refused = unwrapErr(
        play(withFigures, itemId, 'Lost', sq(4, 4), sq(3, 6), { route: [sq(4, 5), sq(3, 5), sq(3, 6)] }),
      )
      expect(JSON.stringify(refused)).toContain('stacking limit')
      // The way round the full square is fine
      const played = unwrap(play(withFigures, itemId, 'Lost', sq(4, 4), sq(3, 6), { route: [sq(3, 4), sq(3, 5), sq(3, 6)] }))
      expect(figuresIn(played, 3, 6)).toHaveLength(2)
    })

    it('is refused across water', () => {
      const { state, itemId } = lost()
      // Tile 05 has land at A4 and water at A3
      const withFigures = place(place(state, 'tiles/tile05', 0, 0), 'figures/bluearmy', 0, 3, KARANDRAS1)
      const refused = unwrapErr(play(withFigures, itemId, 'Lost', sq(0, 3), sq(0, 1), { route: [sq(0, 2), sq(0, 1)] }))
      expect(JSON.stringify(refused)).toContain('water')
    })

    it('is refused through another player’s figures without Flight', () => {
      const { state, itemId } = lost()
      const withFigures = place(blues(state, 4, 4, 1), 'figures/greenarmy', 4, 5, ITCHI)
      const refused = unwrapErr(play(withFigures, itemId, 'Lost', sq(4, 4), sq(4, 6), { route: [sq(4, 5), sq(4, 6)] }))
      expect(JSON.stringify(refused)).toContain('without Flight')
    })

    it('undoes the card and returns it', () => {
      const { state, itemId } = lost()
      const withFigures = blues(state, 4, 4, 2)
      const ids = figuresIn(withFigures, 4, 4).map((piece) => piece.id)
      const played = unwrap(play(withFigures, itemId, 'Lost', sq(4, 4), sq(5, 6), { route: [sq(5, 4), sq(5, 5), sq(5, 6)] }))
      const record = played.assistedActions.at(-1)
      if (record === undefined) throw new Error('missing record')
      const undone = voted(unwrap(initiateUndo(played, { logId: record.logId, playerId: CASH1981 })), record.logId)
      expect(figuresIn(undone, 4, 4).map((piece) => piece.id).sort()).toEqual([...ids].sort())
      expect(figuresIn(undone, 5, 6)).toHaveLength(0)
      expect(player(undone).items.some((item) => 'name' in item && item.name === 'Lost')).toBe(true)
    })
  })

  describe('planCardRoute and checkCardRoute', () => {
    const scene = () => {
      const { state } = migrants()
      const base = place(place(state, 'figures/redarmy', 2, 2), 'figures/bluearmy', 3, 3, KARANDRAS1)
      return { board: base.board, owner: player(base), water: cardWaterRulesOf(player(base)) }
    }

    it('plans the shortest route through the waypoints in order', () => {
      const { board, owner, water } = scene()
      const crossing = { owner, stackingLimit: 3 }
      const direct = planCardRoute(board, sq(2, 2), 4, water, false, [], [], crossing, [], sq(2, 4))
      expect(direct).toMatchObject({ ok: true, route: [sq(2, 3), sq(2, 4)] })

      const via = planCardRoute(board, sq(2, 2), 4, water, false, [], [], crossing, [sq(1, 3)], sq(2, 4))
      expect(via.ok && via.route).toEqual([sq(1, 2), sq(1, 3), sq(2, 3), sq(2, 4)])
      expect(via.ok && via.destination).toMatchObject({ column: 2, row: 4, distance: 4 })
    })

    it('searches the whole route, so a waypoint that a shortest first leg would spoil is still reached', () => {
      const { state } = migrants()
      // The figure starts on B2, wants D2 through C3, and D3 is blocked by another player's army: B2-C2-C3 cannot go on to D2
      // without C2 again, while B2-B3-C3-C2-D2 is legal and takes the whole allowance of 4
      const base = place(place(state, 'figures/redarmy', 1, 1), 'figures/bluearmy', 3, 2, KARANDRAS1)
      const board = base.board
      const crossing = { owner: player(base), stackingLimit: 3 }
      const planned = planCardRoute(board, sq(1, 1), 4, cardWaterRulesOf(player(base)), false, [], [], crossing, [sq(2, 2)], sq(3, 1))
      expect(planned.ok).toBe(true)
      if (!planned.ok) return
      expect(planned.route).toHaveLength(4)
      expect(planned.route).toContainEqual(sq(2, 2))
      expect(planned.route.at(-1)).toEqual(sq(3, 1))
      expect(planned.route).not.toContainEqual(sq(3, 2))
      // Not a route when the allowance is one short
      expect(planCardRoute(board, sq(1, 1), 3, cardWaterRulesOf(player(base)), false, [], [], crossing, [sq(2, 2)], sq(3, 1)).ok).toBe(false)
    })

    it('keeps the squares still to be reached free, and refuses a waypoint the allowance cannot cover', () => {
      const { board, owner, water } = scene()
      const crossing = { owner, stackingLimit: 3 }
      // The way to the waypoint (2, 3) may not use (2, 4), the final square, so the figure still gets there last
      const planned = planCardRoute(board, sq(2, 2), 4, water, false, [], [], crossing, [sq(2, 3), sq(1, 4)], sq(2, 4))
      expect(planned.ok && planned.route.map((cell) => `${cell.column},${cell.row}`)).toEqual(['2,3', '1,3', '1,4', '2,4'])
      const far = planCardRoute(board, sq(2, 2), 3, water, false, [], [], crossing, [sq(1, 3)], sq(2, 4))
      expect(far.ok).toBe(false)
      expect(far.ok === false && far.reason).toContain('through those waypoints')
    })

    it('gives a clear reason for a square a card may not use', () => {
      const { board, owner, water } = scene()
      const crossing = { owner, stackingLimit: 3 }
      const checked = checkCardRoute(board, sq(2, 2), 4, water, false, [], [], crossing, [sq(3, 2), sq(3, 3), sq(3, 4)])
      expect(checked).toEqual({ ok: false, reason: 'D4 holds another player\'s figures, which cannot be crossed without Flight.' })
      const ending = checkCardRoute(board, sq(2, 2), 4, water, true, [], [], crossing, [sq(3, 2), sq(3, 3)])
      expect(ending).toEqual({ ok: false, reason: 'D4 is not an empty square.' })
    })

    it('finds a route for exactly the squares cardMoveDestinations offers, as long as the shortest distance', () => {
      const { state } = migrants()
      const base = place(place(place(place(state, 'figures/redarmy', 2, 2), 'figures/bluearmy', 3, 3, KARANDRAS1), 'resources/hut', 2, 3), 'figures/redscout', 1, 2)
      const owner = player(base)
      const water = cardWaterRulesOf(owner)
      for (const flight of [false, true]) {
        const crossing = { owner, stackingLimit: 2 }
        const destinations = cardMoveDestinations(base.board, sq(2, 2), 4, water, flight, [], [], crossing)
        for (let column = 0; column <= 6; column += 1) {
          for (let row = 0; row <= 6; row += 1) {
            if (column === 2 && row === 2) continue
            const offered = destinations.find((cell) => cell.column === column && cell.row === row)
            const planned = planCardRoute(base.board, sq(2, 2), 4, water, flight, [], [], crossing, [], sq(column, row))
            expect(planned.ok).toBe(offered !== undefined)
            if (offered !== undefined && planned.ok) expect(planned.route).toHaveLength(offered.distance)
          }
        }
      }
    })
  })
})

describe('a group card in the board history', () => {
  it('writes every figure of the group into one board group, so the replay and the vote treat them together', () => {
    const { state, itemId } = withCardInHand(cmTurn(), 'Lost')
    let withFigures = state
    for (let count = 0; count < 2; count += 1) withFigures = place(withFigures, 'figures/bluearmy', 4, 4, KARANDRAS1)
    const before = withFigures.board.history.length
    const played = unwrap(play(withFigures, itemId, 'Lost', { column: 4, row: 4 }, { column: 4, row: 7 }))
    const entries = played.board.history.slice(before)
    expect(entries).toHaveLength(2)
    expect(new Set(entries.map((entry) => entry.group)).size).toBe(1)
    expect(entries[0]?.group).toBe(entries[0]?.id)
  })
})
