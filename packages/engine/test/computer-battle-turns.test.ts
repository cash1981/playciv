/**
 * The computer in a battle (issue #195): it does not wait for an opponent with nothing left to do, and it builds its free
 * units before it draws.
 */

import { describe, expect, it } from 'vitest'

import { initiateBattle, placeUnitInArena } from '../src/actions/arena.js'
import { draw, drawUnitsForBattle } from '../src/actions/draw.js'
import { chooseBattleMove, nothingLeftInBattle } from '../src/computer/battle.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'

function drawn(state: GameState, playerId: string, count: number): GameState {
  let next = state
  for (let i = 0; i < count; i++) next = unwrap(draw(next, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
  return unwrap(drawUnitsForBattle(next, { playerId, numberOfDraws: count }))
}

function place(state: GameState, playerId: string, side: 'attacker' | 'defender', position: number): GameState {
  const unit = findPlayer(state, playerId)?.battlehand.find((candidate) => !candidate.inBattle)
  if (unit === undefined) throw new Error('no unit left')
  return unwrap(placeUnitInArena(state, { playerId, unitId: unit.id, side, position, attack: 1, health: 3 }))
}

/** cash1981 attacks karandras1, who has placed their only unit; it is the attacker's turn, with `units` to play. */
function fight(units: number): GameState {
  let state = drawn(drawn(firstCivGame(), CASH1981, units), KARANDRAS1, 1)
  state = unwrap(initiateBattle(state, { initiatorId: CASH1981, opponentId: KARANDRAS1 }))
  state = place(state, KARANDRAS1, 'defender', 0)
  return { ...state, battle: state.battle === null ? null : { ...state.battle, turn: 'attacker' } }
}

const endTurn = (state: GameState): GameState => unwrap(applyComputerMove(state, CASH1981, { kind: 'endBattleTurn' }))

describe('the computer does not wait for an opponent with nothing left to do', () => {
  it('keeps the battle turn when their units are all played', () => {
    const state = place(fight(2), CASH1981, 'attacker', 1)
    expect(nothingLeftInBattle(state, KARANDRAS1)).toBe(true)
    expect(endTurn(state).battle?.turn).toBe('attacker')
  })

  it('passes the turn while they still hold a unit to play', () => {
    let state = drawn(drawn(firstCivGame(), CASH1981, 2), KARANDRAS1, 2)
    state = unwrap(initiateBattle(state, { initiatorId: CASH1981, opponentId: KARANDRAS1 }))
    state = place(place(state, KARANDRAS1, 'defender', 0), CASH1981, 'attacker', 1)
    state = { ...state, battle: state.battle === null ? null : { ...state.battle, turn: 'attacker' } }
    expect(endTurn(state).battle?.turn).toBe('defender')
  })

  it('passes the turn when they hold a battle card they can play', () => {
    const state = place(withCardInHand(fight(2), 'Leonidas', KARANDRAS1).state, CASH1981, 'attacker', 1)
    // Leonidas is for a defender with fewer units played than the attacker
    const more = place(state, CASH1981, 'attacker', 2)
    expect(nothingLeftInBattle(more, KARANDRAS1)).toBe(false)
    expect(endTurn(more).battle?.turn).toBe('defender')
  })
})

describe('the computer builds its free units before it draws', () => {
  it('plays Duty and Honor first, and then draws', () => {
    const held = withCardInHand(firstCivGame(), 'Duty and Honor', CASH1981)
    const state = unwrap(initiateBattle(drawn(held.state, KARANDRAS1, 1), { initiatorId: CASH1981, opponentId: KARANDRAS1 }))
    const move = chooseBattleMove([state], CASH1981)
    expect(move).toMatchObject({ kind: 'action', action: 'playCard', payload: { itemId: held.itemId } })
    if (move === null) return
    const built = unwrap(applyComputerMove(state, CASH1981, move))
    expect(findPlayer(built, CASH1981)?.items.some((item) => item.id === held.itemId)).toBe(false)
    expect(chooseBattleMove([built], CASH1981)?.kind).toBe('drawBattlehand')
  })
})
