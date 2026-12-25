/** A Defection played after the fact: the figure is struck on a square it walked through, and what was done since is undone. */
import { describe, expect, it } from 'vitest'

import { placePiece, removePiece, travelFigure, undoLastBoardChange } from '../src/actions/board.js'
import { draw } from '../src/actions/draw.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { travelGroup } from '../src/actions/travel-group.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { performAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import { applyCancellation } from '../src/cancellation.js'
import { defectionRewindRevision } from '../src/pull-back.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981 as RED, ITCHI, KARANDRAS1 as BLUE, firstCivGame } from './fixture.js'

interface Square { readonly column: number; readonly row: number }
const at = (column: number, row: number): Square => ({ column, row })

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return coverMap({
    ...base,
    players: base.players.map((candidate, index) => ({
      ...candidate, color: colours[index] ?? 'Yellow', stats: { ...candidate.stats, mvmt: '8', stacking: 4 },
    })),
  })
}

function put(state: GameState, playerId: string, assetId: string, square: Square): { readonly state: GameState; readonly id: string } {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  const next = unwrap(placePiece(state, {
    playerId, assetId,
    x: Math.round(square.column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + square.row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }))
  const piece = next.board.pieces.at(-1)
  if (piece === undefined) throw new Error('nothing placed')
  return { state: next, id: piece.id }
}

const squareOf = (state: GameState, pieceId: string): Square | undefined => {
  const piece = state.board.pieces.find((p) => p.id === pieceId)
  return piece && at(Math.floor((piece.x + piece.width / 2) / SQUARE_SIZE), Math.floor((piece.y + piece.height / 2 - mapTop(state.board)) / SQUARE_SIZE))
}

const player = (state: GameState, id: string): Playerhand => {
  const found = state.players.find((candidate) => candidate.playerId === id)
  if (found === undefined) throw new Error('no such player')
  return found
}

/** The server stamps a new `rev` after every action; a walk records the one it was made from. */
const saved = (state: GameState): GameState => ({ ...state, rev: state.rev + 1 })

const walk = (state: GameState, pieceId: string, ...route: Square[]): GameState => {
  const end = route.at(-1) as Square
  return saved(unwrap(travelFigure(state, { playerId: RED, pieceId, column: end.column, row: end.row, route })))
}

/** Blue, in Movement with an army on A2 and a Defection card; Red has an army on D2. */
function scene() {
  const blueArmy = put(game(), BLUE, 'figures/bluearmy', at(0, 1))
  const red = put(blueArmy.state, RED, 'figures/redarmy', at(3, 1))
  const ready = unwrap(markPhasesDone(red.state, { playerId: BLUE, turnNumber: 1, upToPhase: 'CM' }))
  const held = withCardInHand(ready, 'Defection', BLUE)
  return { baseline: saved(held.state), itemId: held.itemId, redId: red.id, blueId: blueArmy.id }
}

/** Red's army walks out of the card's range, then Itchi draws a culture card. */
function walkedAway() {
  const start = scene()
  const away = walk(start.baseline, start.redId, at(4, 1), at(5, 1), at(6, 1))
  const later = saved(unwrap(draw(away, { playerId: ITCHI, sheetName: 'CULTURE_1', confirmedOutOfTurn: true })))
  return { ...start, later }
}

const squares = (state: GameState, itemId: string) =>
  playableCardsOf(state, player(state, BLUE)).find((card) => card.itemId === itemId)?.defection?.squares ?? []

const play = (state: GameState, itemId: string, square: Square, pieceIds: readonly string[], baseline?: GameState) =>
  performAssistedAction(state, {
    playerId: BLUE, action: 'playCard', requestId: 'req-1', at: '2026-12-24T10:00:00.000Z',
    payload: { itemId, targets: [RED], defection: { ...square, pieceIds } },
  }, baseline)

describe('a Defection on a square a figure has walked through', () => {
  it('lists the squares it walked through in reach, marked as taking something back', () => {
    const { later, itemId, redId } = walkedAway()
    const listed = squares(later, itemId)
    // D2 and E2 are 3 and 4 squares from Blue's army; F2 and beyond are out of reach
    expect(listed.map((square) => square.label)).toEqual(['D2', 'E2'])
    expect(listed[0]?.figures).toMatchObject([{ id: redId, passed: true, undoes: true }])
  })

  it('strikes the figure there and undoes what was done since', () => {
    const { baseline, later, itemId, redId } = walkedAway()
    expect(defectionRewindRevision(later, BLUE, { ...at(4, 1), pieceIds: [redId] })).toBe(baseline.rev)

    const done = unwrap(play(later, itemId, at(4, 1), [redId], baseline))

    expect(done.board.pieces.some((p) => p.id === redId)).toBe(false)
    expect(player(done, ITCHI).items).toHaveLength(player(baseline, ITCHI).items.length)
    expect(player(done, BLUE).items.some((item) => item.id === itemId)).toBe(false)
    expect(done.assistedActions.at(-1)?.effect).toMatchObject({
      kind: 'playCard', name: 'Defection', defection: { pulledBack: [redId], square: { label: 'E2' } },
    })
    expect(done.log.at(-1)?.publicLog).toContain('everything done since that walk is undone')
    expect(undoLastBoardChange(done, RED).ok).toBe(false)
    expect(done.rev).toBe(later.rev)
  })

  it('is refused without the saved game, and for a card drawn after the walk', () => {
    const { baseline, later, itemId, redId } = walkedAway()
    expect(unwrapErr(play(later, itemId, at(4, 1), [redId]))).toMatchObject({ reason: expect.stringContaining('not saved') })
    const without = { ...baseline, players: baseline.players.map((p) => p.playerId === BLUE ? { ...p, items: p.items.filter((item) => item.id !== itemId) } : p) }
    expect(unwrapErr(play(later, itemId, at(4, 1), [redId], without))).toMatchObject({ reason: expect.stringContaining('did not hold Defection') })
  })

  it('leaves a figure that walked with the struck one where it started, with its movement', () => {
    const start = scene()
    const second = put(start.baseline, RED, 'figures/redarmy', at(3, 1))
    const baseline = saved(second.state)
    const after = saved(unwrap(travelGroup(baseline, { playerId: RED, pieceIds: [start.redId, second.id], column: 6, row: 1, route: [at(4, 1), at(5, 1), at(6, 1)] })))
    // A plain move is not marked as having done something on arrival
    expect(after.board.history.every((entry) => entry.eventful === undefined)).toBe(true)

    const done = unwrap(play(after, start.itemId, at(4, 1), [start.redId], baseline))

    expect(done.board.pieces.some((p) => p.id === start.redId)).toBe(false)
    expect(squareOf(done, second.id)).toEqual(at(3, 1))
    expect(done.board.pieces.find((p) => p.id === second.id)?.movement).toBeUndefined()
  })

  it('takes back a hut the figure took where it stopped', () => {
    const start = scene()
    const hut = put(start.baseline, BLUE, 'resources/hut', at(4, 1))
    const baseline = saved(hut.state)
    const taken = saved(unwrap(travelFigureCollecting(baseline, { playerId: RED, pieceId: start.redId, column: 4, row: 1, route: [at(4, 1)], collectToken: true })))
    expect(player(taken, RED).items.length).toBe(player(baseline, RED).items.length + 1)
    expect(squares(taken, start.itemId).find((square) => square.label === 'E2')?.figures[0]).toMatchObject({ undoes: true })

    const done = unwrap(play(taken, start.itemId, at(4, 1), [start.redId], baseline))

    expect(player(done, RED).items).toHaveLength(player(baseline, RED).items.length)
    expect(done.board.pieces.filter((p) => p.assetId === 'resources/hut')).toHaveLength(1)
    expect(done.board.pieces.some((p) => p.id === start.redId)).toBe(false)
  })

  it('takes back the walk whose arrival started a battle', () => {
    const start = scene()
    const target = put(start.baseline, BLUE, 'figures/bluearmy', at(4, 1))
    const baseline = saved(target.state)
    const fought = saved(unwrap(travelFigureCollecting(baseline, { playerId: RED, pieceId: start.redId, column: 4, row: 1, route: [at(4, 1)] })))
    expect(fought.battle).not.toBeNull()
    // Also when a later battle has replaced the record of this one
    const later: GameState = { ...fought, startedBattles: [] }
    expect(defectionRewindRevision(later, BLUE, { ...at(4, 1), pieceIds: [start.redId] })).toBe(baseline.rev)

    const done = unwrap(play(later, start.itemId, at(4, 1), [start.redId], baseline))
    expect(done.battle).toBeNull()
    expect(done.board.pieces.some((p) => p.id === start.redId)).toBe(false)
    expect(done.board.pieces.some((p) => p.id === target.id)).toBe(true)
  })

  it('takes back a hut a group took where it stopped', () => {
    const start = scene()
    const second = put(start.baseline, RED, 'figures/redarmy', at(3, 1))
    const hut = put(second.state, BLUE, 'resources/hut', at(4, 1))
    const baseline = saved(hut.state)
    const taken = saved(unwrap(travelGroup(baseline, { playerId: RED, pieceIds: [start.redId, second.id], column: 4, row: 1, route: [at(4, 1)], collectToken: true })))
    expect(player(taken, RED).items.length).toBe(player(baseline, RED).items.length + 1)

    const done = unwrap(play(taken, start.itemId, at(4, 1), [second.id], baseline))
    expect(player(done, RED).items).toHaveLength(player(baseline, RED).items.length)
  })

  it('does not list a square the figure came back to when it is out of reach now', () => {
    const start = scene()
    const away = walk(start.baseline, start.redId, at(4, 1))
    const back = walk(away, start.redId, at(3, 1))
    // Blue's army goes far off afterwards, so nothing of Red's is in range any more
    const gone = saved(unwrap(removePiece(back, { playerId: BLUE, pieceId: start.blueId })))
    const far = put(gone, BLUE, 'figures/bluearmy', at(12, 1))

    expect(squares(saved(far.state), start.itemId).map((square) => square.label)).not.toContain('D2')
  })

  it('measures from a figure of yours that the walk has since killed', () => {
    const start = scene()
    // Only Blue's army on I2 is in reach of that square; Red's army walks onto it and then removes it
    const far = put(start.baseline, BLUE, 'figures/bluearmy', at(8, 1))
    const baseline = saved(far.state)
    const fought = saved(unwrap(travelFigureCollecting(baseline, { playerId: RED, pieceId: start.redId, column: 8, row: 1, route: [at(4, 1), at(5, 1), at(6, 1), at(7, 1), at(8, 1)] })))
    const killed = saved(unwrap(removePiece(fought, { playerId: RED, pieceId: far.id })))

    expect(squares(killed, start.itemId).find((square) => square.label === 'I2')?.figures).toMatchObject([{ id: start.redId, undoes: true }])
  })

  it('strikes a standing figure as the board stands when you were not in reach when it walked', () => {
    const start = scene()
    const hut = put(start.baseline, BLUE, 'resources/hut', at(8, 1))
    const baseline = saved(hut.state)
    const taken = saved(unwrap(travelFigureCollecting(baseline, { playerId: RED, pieceId: start.redId, column: 8, row: 1, route: [at(4, 1), at(5, 1), at(6, 1), at(7, 1), at(8, 1)], collectToken: true })))
    // Blue's army comes into reach only afterwards
    const near = put(taken, BLUE, 'figures/bluearmy', at(8, 2))
    const later = saved(near.state)
    expect(squares(later, start.itemId).find((square) => square.label === 'I2')?.figures[0]).not.toHaveProperty('undoes')

    const done = unwrap(play(later, start.itemId, at(8, 1), [start.redId], baseline))
    expect(done.board.pieces.some((p) => p.id === start.redId)).toBe(false)
    expect(player(done, RED).items).toHaveLength(player(later, RED).items.length)
    expect(done.assistedActions.at(-1)?.effect).not.toHaveProperty('defection.pulledBack')
  })

  it('strikes a standing figure as the board stands when the card was drawn after it walked', () => {
    const start = scene()
    const hut = put(start.baseline, BLUE, 'resources/hut', at(4, 1))
    const baseline = saved(hut.state)
    const taken = saved(unwrap(travelFigureCollecting(baseline, { playerId: RED, pieceId: start.redId, column: 4, row: 1, route: [at(4, 1)], collectToken: true })))
    const without = { ...baseline, players: baseline.players.map((p) => p.playerId === BLUE ? { ...p, items: p.items.filter((item) => item.id !== start.itemId) } : p) }

    const done = unwrap(play(taken, start.itemId, at(4, 1), [start.redId], without))
    expect(done.board.pieces.some((p) => p.id === start.redId)).toBe(false)
    expect(player(done, RED).items).toHaveLength(player(taken, RED).items.length)
  })

  it('takes nothing back once the board Undo has put the hut back', () => {
    const start = scene()
    const hut = put(start.baseline, BLUE, 'resources/hut', at(4, 1))
    const baseline = saved(hut.state)
    const taken = saved(unwrap(travelFigureCollecting(baseline, { playerId: RED, pieceId: start.redId, column: 4, row: 1, route: [at(4, 1)], collectToken: true })))
    const undone = saved(unwrap(undoLastBoardChange(taken, RED)))
    expect(squareOf(undone, start.redId)).toEqual(at(4, 1))
    expect(defectionRewindRevision(undone, BLUE, { ...at(4, 1), pieceIds: [start.redId] })).toBeUndefined()
  })

  it('strikes a figure that only walked there as the board stands', () => {
    const start = scene()
    const moved = saved(unwrap(travelFigureCollecting(start.baseline, { playerId: RED, pieceId: start.redId, column: 4, row: 1, route: [at(4, 1)], collectToken: true })))
    const later = saved(unwrap(draw(moved, { playerId: ITCHI, sheetName: 'CULTURE_1', confirmedOutOfTurn: true })))
    expect(defectionRewindRevision(later, BLUE, { ...at(4, 1), pieceIds: [start.redId] })).toBeUndefined()

    const done = unwrap(play(later, start.itemId, at(4, 1), [start.redId]))

    expect(player(done, ITCHI).items).toHaveLength(player(later, ITCHI).items.length)
    expect(done.assistedActions.at(-1)?.effect).not.toHaveProperty('defection.pulledBack')
  })

  it('gives the figure back on the struck square after an undo vote', () => {
    const { baseline, later, itemId, redId } = walkedAway()
    const done = unwrap(play(later, itemId, at(4, 1), [redId], baseline))
    const logId = done.assistedActions.at(-1)?.logId ?? ''
    let reversed = unwrap(initiateUndo(done, { logId, playerId: BLUE }))
    for (const voter of done.players.filter((candidate) => candidate.playerId !== BLUE)) {
      reversed = unwrap(vote(reversed, { logId, playerId: voter.playerId, vote: true }))
    }
    expect(squareOf(reversed, redId)).toEqual(at(4, 1))
    expect(player(reversed, BLUE).items.some((item) => item.id === itemId)).toBe(true)
  })

  it('is rewound in full by a cancel card also after others have played on', () => {
    const start = walkedAway()
    const cancel = withCardInHand(start.baseline, 'Primetime TV', RED)
    const baseline = saved(cancel.state)
    const away = walk(baseline, start.redId, at(4, 1), at(5, 1), at(6, 1))
    const done = saved(unwrap(play(away, start.itemId, at(4, 1), [start.redId], baseline)))
    const playedOn = saved(unwrap(draw(done, { playerId: ITCHI, sheetName: 'CULTURE_1', confirmedOutOfTurn: true })))
    const logId = done.assistedActions.at(-1)?.logId ?? ''

    const cancelled = unwrap(applyCancellation(playedOn, { playerId: RED, requestId: 'tv', command: { logId, itemId: cancel.itemId } }, away))

    expect(squareOf(cancelled, start.redId)).toEqual(at(6, 1))
    expect(cancelled.cancellations?.pending).toBeUndefined()
  })
})
