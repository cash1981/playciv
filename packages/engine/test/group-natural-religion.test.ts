/** Natural Religion's +1 is for an army that moves alone, never for a figure of a group (rulings 392 to 394). */

import { describe, expect, it } from 'vitest'

import { placePiece, redoLastBoardChange, travelFigure, undoLastBoardChange } from '../src/actions/board.js'
import { exploreGroup, travelGroup } from '../src/actions/travel-group.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, ownMovement } from '../src/board.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { asGrouped, groupMovementOptions, loneSpeedOf, travelSpeedOf } from '../src/movement.js'
import type { MovementPlayer } from '../src/movement.js'
import type { BoardPiece } from '../src/board.js'

import { coverMap } from './cover-map.js'
import { CASH1981, firstCivGame } from './fixture.js'

const player = (mvmt: string, policy = 'Natural Religion'): MovementPlayer => ({
  playerId: 'a',
  color: 'Red',
  civilization: { name: 'Greeks' },
  government: 'Despotism',
  stats: { mvmt },
  socialPolicies: [{ name: policy, hidden: false }],
  techsChosen: [{ name: 'Horseback Riding', hidden: false }],
  playerTurns: [],
}) as unknown as MovementPlayer

const figure = (assetId: string): BoardPiece => ({ id: assetId, assetId, category: 'figure', label: assetId }) as unknown as BoardPiece

describe('Natural Religion and groups', () => {
  it('gives an army that moves alone one more, and a figure of a group nothing', () => {
    const army = figure('figures/redarmy')
    for (const mvmt of ['2+1', '2']) {
      expect(travelSpeedOf(player(mvmt), army, 1)).toBe(4)
      expect(travelSpeedOf(player(mvmt), asGrouped(army, 1), 1)).toBe(3)
    }
    expect(travelSpeedOf(player('2+1'), asGrouped(figure('figures/redscout'), 1), 1)).toBe(3)
  })

  it('is no longer for a figure that has moved in a group this turn, and is again the next turn', () => {
    const moved = asGrouped(figure('figures/redarmy'), 1)
    expect(travelSpeedOf(player('2+1'), moved, 1)).toBe(3)
    expect(travelSpeedOf(player('2+1'), moved, 2)).toBe(4)
    expect(loneSpeedOf(player('2+1'), moved, 1)).toBe(4)
  })

  it('takes only its own point: a bonus typed without the policy stays with a group', () => {
    expect(travelSpeedOf(player('4+1', 'Rationalism'), asGrouped(figure('figures/redarmy'), 1), 1)).toBe(5)
  })

  it('stays remembered when an end put on the figure by another move is taken off', () => {
    expect(ownMovement({ turn: 1, used: 1, locked: true, endedByAnother: true, grouped: true })?.grouped).toBe(true)
  })
})

describe('a group move on the board', () => {
  /** Two red armies on one square in Movement, with Natural Religion revealed. */
  function armies(covered = true): { readonly state: GameState; readonly ids: readonly [string, string] } {
    const base = firstCivGame()
    const colours = ['Red', 'Blue', 'Green', 'Purple']
    let state: GameState = {
      ...base,
      players: base.players.map((each, index) => ({
        ...each,
        color: colours[index] ?? 'Yellow',
        ...(each.playerId !== CASH1981 ? {} : {
          stats: { ...each.stats, mvmt: '2+1' },
          socialPolicies: [{ name: 'Natural Religion', hidden: false }] as unknown as typeof each.socialPolicies,
        }),
      })),
    }
    state = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' }))
    if (covered) state = coverMap(state)
    const asset = findBoardAsset('figures/redarmy')!
    const place = (current: GameState): GameState => unwrap(placePiece(current, {
      playerId: CASH1981,
      assetId: asset.id,
      x: Math.round(SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
      y: Math.round(mapTop(current.board) + SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
    }))
    const first = place(state)
    const second = place(first)
    return { state: second, ids: [first.board.pieces.at(-1)!.id, second.board.pieces.at(-1)!.id] }
  }
  const down = (rows: number) => Array.from({ length: rows }, (_, index) => ({ column: 1, row: 2 + index }))

  it('walks two squares, not three, and neither army goes on alone afterwards', () => {
    const { state, ids } = armies()
    const owner = state.players.find((each) => each.playerId === CASH1981)!
    const together = groupMovementOptions(state.board, { ...owner, stackingLimit: 2 } as MovementPlayer, state.board.pieces.filter((piece) => ids.includes(piece.id)), 1)
    expect(together?.speed).toBe(2)
    const group = (rows: number) => travelGroup(state, { playerId: CASH1981, pieceIds: ids, column: 1, row: 1 + rows, route: down(rows) })
    expect(unwrapErr(group(3)).kind).toBe('FIGURE_MOVE_ILLEGAL')
    const moved = unwrap(group(2))
    const on = travelFigure(moved, { playerId: CASH1981, pieceId: ids[0], column: 1, row: 4, route: [{ column: 1, row: 4 }] })
    expect(unwrapErr(on).kind).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('is still remembered after the figure explores', () => {
    const { state, ids } = armies(false)
    const explored = unwrap(exploreGroup(
      { ...state, board: { ...state.board, pieces: state.board.pieces.map((piece) => asGrouped(piece, 1)) } },
      { playerId: CASH1981, pieceIds: ids, column: 1, row: 0 },
    ))
    expect(explored.board.pieces.filter((piece) => ids.includes(piece.id)).map((piece) => piece.movement?.grouped)).toEqual([true, true])
  })

  it('marks every figure that explores as a group, until the board Undo', () => {
    const { state, ids } = armies(false)
    const explored = unwrap(exploreGroup(state, { playerId: CASH1981, pieceIds: ids, column: 1, row: 0 }))
    const grouped = (game: GameState) => ids.map((id) => game.board.pieces.find((piece) => piece.id === id)?.movement?.grouped === true)
    expect(grouped(explored)).toEqual([true, true])
    // Neither may then walk on alone at three squares
    for (const id of ids) {
      expect(travelFigure(coverMap(explored), { playerId: CASH1981, pieceId: id, column: 1, row: 4, route: down(3) }).ok).toBe(false)
    }
    const undone = unwrap(undoLastBoardChange(explored, CASH1981))
    expect(grouped(undone)).toEqual([false, false])
    expect(grouped(unwrap(redoLastBoardChange(undone, CASH1981)))).toEqual([true, true])
  })

  it('lets one of them walk three squares alone', () => {
    const { state, ids } = armies()
    const alone = travelFigure(state, { playerId: CASH1981, pieceId: ids[0], column: 1, row: 4, route: down(3) })
    expect(alone.ok).toBe(true)
  })
})
