/** Ending a battle against the barbarians puts their units on the discard pile; undoing the end takes them back. */
import { describe, expect, it } from 'vitest'

import { endBattleAction, initiateBattle, undoEndBattle } from '../src/actions/arena.js'
import { discardBarbarians, drawBarbarians } from '../src/actions/draw.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'
import { CASH1981, firstCivGame } from './fixture.js'

const barbariansOf = (state: GameState, playerId: string) => findPlayer(state, playerId)!.barbarians
const onPile = (state: GameState, ids: readonly string[]) => ids.filter((id) => state.discardedItems.some((item) => item.id === id)).length

/** cash1981 attacks a village; the controller draws the three units as the battle opens. */
function fighting(): { readonly state: GameState; readonly controller: string; readonly ids: readonly string[] } {
  const state = unwrap(initiateBattle(firstCivGame(), { initiatorId: CASH1981, opponentId: 'barbarians' }))
  const controller = state.battle!.defender.playerId
  return { state, controller, ids: barbariansOf(state, controller).map((unit) => unit.id) }
}

describe('the barbarians after a battle', () => {
  it('go to the discard pile, named in the log', () => {
    const { state, controller, ids } = fighting()
    const ended = unwrap(endBattleAction(state, { playerId: CASH1981 }))
    expect(ids).toHaveLength(3)
    expect(barbariansOf(ended, controller)).toEqual([])
    expect(onPile(ended, ids)).toBe(3)
    expect(ended.log.some((entry) => entry.publicLog.includes('as barbarians'))).toBe(true)
    // Nothing is left to discard by hand, and no separate "Undo discard" is offered for it
    expect(unwrap(discardBarbarians(ended, controller))).toBe(ended)
    expect(ended.barbarianDiscards).toBeUndefined()
  })

  it('come back when the end of the battle is undone', () => {
    const { state, controller, ids } = fighting()
    const back = unwrap(undoEndBattle(unwrap(endBattleAction(state, { playerId: CASH1981 })), { playerId: CASH1981 }))
    expect(barbariansOf(back, controller).map((unit) => unit.id)).toEqual(ids)
    expect(onPile(back, ids)).toBe(0)
  })

  it('replace ones drawn since, so nobody holds more than the battle had', () => {
    const { state, controller, ids } = fighting()
    const drawn = unwrap(drawBarbarians(unwrap(endBattleAction(state, { playerId: CASH1981 })), controller))
    const newer = barbariansOf(drawn, controller).map((unit) => unit.id)
    const back = unwrap(undoEndBattle(drawn, { playerId: CASH1981 }))
    expect(barbariansOf(back, controller).map((unit) => unit.id)).toEqual(ids)
    expect(onPile(back, newer)).toBe(newer.length)
  })

  it('are skipped when they have left the pile, and are discarded again by a second End battle', () => {
    const { state, controller, ids } = fighting()
    const ended = unwrap(endBattleAction(state, { playerId: CASH1981 }))
    // One unit has been dealt out again
    const reshuffled: GameState = { ...ended, discardedItems: ended.discardedItems.filter((item) => item.id !== ids[0]) }
    const back = unwrap(undoEndBattle(reshuffled, { playerId: CASH1981 }))
    expect(barbariansOf(back, controller).map((unit) => unit.id)).toEqual(ids.slice(1))
    const again = unwrap(endBattleAction(back, { playerId: CASH1981 }))
    expect(barbariansOf(again, controller)).toEqual([])
    expect(onPile(again, ids)).toBe(2)
  })
})
