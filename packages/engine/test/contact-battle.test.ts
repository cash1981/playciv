/**
 * An army that ends its move on another player's figures is in a battle with them, started at once (human, 2026-12-09:
 * "when I attack another figure the system sets up the battle against the player who is attacked"). Loot stays manual.
 */

import { describe, expect, it } from 'vitest'

import { initiateBattle } from '../src/actions/arena.js'
import { placePiece } from '../src/actions/board.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { travelGroup } from '../src/actions/travel-group.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'

import { coverMap } from './cover-map.js'
import { CASH1981, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return {
    ...base,
    players: base.players.map((player, index) => ({ ...player, color: colours[index] ?? 'Yellow', stats: { ...player.stats, mvmt: '4', stacking: 3 } })),
  }
}

function place(state: GameState, assetId: string, column: number, row: number, playerId = CASH1981): GameState {
  state = coverMap(state)
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(
    placePiece(state, {
      playerId,
      assetId,
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
      y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
    }),
  )
}

const piece = (state: GameState, assetId: string): BoardPiece => {
  const found = state.board.pieces.find((candidate) => candidate.assetId === assetId)
  if (found === undefined) throw new Error(`no ${assetId}`)
  return found
}

const march = (state: GameState, assetId: string) =>
  unwrap(travelFigureCollecting(state, { playerId: CASH1981, pieceId: piece(state, assetId).id, column: 2, row: 1 }))

/** Red army on B2, a Blue army on C2. */
const scene = (): GameState => place(place(game(), 'figures/redarmy', 1, 1), 'figures/bluearmy', 2, 1, KARANDRAS1)

describe('an army that moves onto another player’s figures', () => {
  it('starts a battle against the owner of the figures, the mover attacking', () => {
    const moved = march(scene(), 'figures/redarmy')
    expect(moved.battle).toMatchObject({ attacker: { kind: 'player', playerId: CASH1981 }, defender: { kind: 'player', playerId: KARANDRAS1 } })
    expect(moved.log.some((entry) => entry.publicLog.includes('has initiated a battle against Karandras1'))).toBe(true)
  })

  it('does not let a scout move onto the figures at all, so no battle starts for one', () => {
    const state = place(place(game(), 'figures/redscout', 1, 1), 'figures/bluearmy', 2, 1, KARANDRAS1)
    const result = travelFigureCollecting(state, { playerId: CASH1981, pieceId: piece(state, 'figures/redscout').id, column: 2, row: 1 })
    expect(result.ok).toBe(false)
  })

  it('does not start one while a battle is on, and the move is still made', () => {
    const busy = unwrap(initiateBattle(scene(), { initiatorId: KARANDRAS1, opponentId: ITCHI }))
    const moved = march(busy, 'figures/redarmy')
    expect(moved.battle?.attacker.playerId).toBe(KARANDRAS1)
    expect(piece(moved, 'figures/redarmy').x).not.toBe(piece(busy, 'figures/redarmy').x)
  })

  it('does not start one onto an empty square or onto its own figures', () => {
    const empty = place(game(), 'figures/redarmy', 1, 1)
    expect(march(empty, 'figures/redarmy').battle).toBeNull()
    const own = place(place(game(), 'figures/redarmy', 1, 1), 'figures/redscout', 2, 1)
    expect(march(own, 'figures/redarmy').battle).toBeNull()
  })

  it('leaves the battle to the players when figures of two other players share the square', () => {
    const crowded = place(scene(), 'figures/greenscout', 2, 1, ITCHI)
    expect(march(crowded, 'figures/redarmy').battle).toBeNull()
  })

  it('starts one battle for a group of two armies, when the lead army is on the square', () => {
    const twoArmies = place(scene(), 'figures/redarmy', 1, 1)
    const [first, second] = twoArmies.board.pieces.filter((candidate) => candidate.assetId === 'figures/redarmy')
    const moved = unwrap(
      travelGroup(twoArmies, {
        playerId: CASH1981,
        pieceIds: [(first as BoardPiece).id, (second as BoardPiece).id],
        column: 2,
        row: 1,
        route: [{ column: 2, row: 1 }],
      }),
    )
    expect(moved.battle).toMatchObject({ attacker: { playerId: CASH1981 }, defender: { playerId: KARANDRAS1 } })
    expect(moved.log.filter((entry) => entry.publicLog.includes('has initiated a battle'))).toHaveLength(1)
    // The group's one board entry still counts every line made since
    expect(moved.board.history.at(-1)?.logLength).toBe(moved.log.length)
  })
})
