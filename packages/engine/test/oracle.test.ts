/**
 * The Oracle ("Battle: Your opponent must play with his or her hand faceup for you to see"): the owner's view names the
 * units the opponent has drawn for the battle and not placed yet. Nobody else's view does, and nothing outside a battle.
 */

import { describe, expect, it } from 'vitest'

import { initiateBarbarianAttack, initiateBattle, placeUnitInArena } from '../src/actions/arena.js'
import { draw, drawUnitsForBattle } from '../src/actions/draw.js'
import { unwrap } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { GameState } from '../src/state.js'
import { ORACLE_ASSET_ID } from '../src/wonder-effects.js'

import { withOwnedWonder } from './assisted-fixture.js'
import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'

/** Both players hold two units drawn for the battle, but no battle has begun. */
function withBattlehands(): GameState {
  let state = firstCivGame()
  for (const playerId of [CASH1981, KARANDRAS1]) {
    state = unwrap(draw(state, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    state = unwrap(draw(state, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    state = unwrap(drawUnitsForBattle(state, { playerId, numberOfDraws: 2 }))
  }
  return state
}

const battleOf = (state: GameState): GameState => unwrap(initiateBattle(state, { initiatorId: CASH1981, opponentId: KARANDRAS1 }))
const unitIds = (state: GameState, playerId: string): readonly string[] => findPlayer(state, playerId)!.battlehand.map((u) => u.id)
const sightOn = (state: GameState, viewerId: string, targetId: string) =>
  toPlayerView(state, viewerId).opponents.find((o) => o.playerId === targetId)?.oracleBattlehand

describe('The Oracle', () => {
  it('names the opponent\'s unplaced units to its owner, whichever side the owner fights on', () => {
    const attackerOwns = withOwnedWonder(battleOf(withBattlehands()), ORACLE_ASSET_ID, CASH1981)
    expect(sightOn(attackerOwns, CASH1981, KARANDRAS1)?.map((u) => u.id)).toEqual(unitIds(attackerOwns, KARANDRAS1))
    const defenderOwns = withOwnedWonder(battleOf(withBattlehands()), ORACLE_ASSET_ID, KARANDRAS1)
    expect(sightOn(defenderOwns, KARANDRAS1, CASH1981)?.map((u) => u.id)).toEqual(unitIds(defenderOwns, CASH1981))
  })

  it('drops a unit from the sight once it is placed in the arena', () => {
    const state = withOwnedWonder(battleOf(withBattlehands()), ORACLE_ASSET_ID, CASH1981)
    const [first, second] = findPlayer(state, KARANDRAS1)!.battlehand
    const placed = unwrap(
      placeUnitInArena(state, {
        playerId: KARANDRAS1,
        unitId: first!.id,
        side: 'defender',
        position: 0,
        attack: first!.attack,
        health: first!.health,
      }),
    )
    expect(sightOn(placed, CASH1981, KARANDRAS1)?.map((u) => u.id)).toEqual([second!.id])
  })

  it('shows nothing to the opponent, to a player without the wonder, or outside a battle', () => {
    const state = withOwnedWonder(battleOf(withBattlehands()), ORACLE_ASSET_ID, CASH1981)
    expect(sightOn(state, KARANDRAS1, CASH1981)).toBeUndefined()
    expect(sightOn(battleOf(withBattlehands()), CASH1981, KARANDRAS1)).toBeUndefined()
    expect(sightOn(withOwnedWonder(withBattlehands(), ORACLE_ASSET_ID, CASH1981), CASH1981, KARANDRAS1)).toBeUndefined()
  })

  it('names the barbarian units of their controller in a barbarian battle, and not that player\'s battlehand', () => {
    const fight = unwrap(initiateBattle(withBattlehands(), { initiatorId: CASH1981, opponentId: 'barbarians' }))
    const state = withOwnedWonder(fight, ORACLE_ASSET_ID, CASH1981)
    const controllerId = state.battle!.defender.playerId
    const barbarians = findPlayer(state, controllerId)!.barbarians
    expect(barbarians.length).toBeGreaterThan(0)
    expect(sightOn(state, CASH1981, controllerId)?.map((u) => u.id)).toEqual(barbarians.map((u) => u.id))
    expect(toPlayerView(state, CASH1981).opponents.find((o) => o.playerId === controllerId)?.oracleBarbarians).toBe(true)
    const placed = unwrap(
      placeUnitInArena(state, {
        playerId: controllerId,
        unitId: barbarians[0]!.id,
        side: 'defender',
        position: 0,
        attack: barbarians[0]!.attack,
        health: barbarians[0]!.health,
      }),
    )
    expect(sightOn(placed, CASH1981, controllerId)?.map((u) => u.id)).toEqual(barbarians.slice(1).map((u) => u.id))
    // Without the wonder, and for the controller who owns it, the barbarians stay hidden
    expect(sightOn(fight, CASH1981, controllerId)).toBeUndefined()
    const controllerOwns = withOwnedWonder(fight, ORACLE_ASSET_ID, controllerId)
    expect(toPlayerView(controllerOwns, controllerId).opponents.some((o) => o.oracleBattlehand !== undefined)).toBe(false)
  })

  it('names the attacking barbarians to the defending owner (Roaming Horde), and to no other view', () => {
    const attack = unwrap(
      initiateBarbarianAttack(withBattlehands(), {
        controllerId: KARANDRAS1,
        targetId: CASH1981,
        rank: 2,
        openingTurn: 'defender',
        publicLine: 'plays Roaming Horde',
      }),
    )
    const state = withOwnedWonder(attack, ORACLE_ASSET_ID, CASH1981)
    const ids = findPlayer(state, KARANDRAS1)!.barbarians.map((u) => u.id)
    expect(ids).toHaveLength(3)
    expect(sightOn(state, CASH1981, KARANDRAS1)?.map((u) => u.id)).toEqual(ids)
    const others = [toPlayerView(state, 'nobody'), toPlayerView(state, KARANDRAS1).opponents, toPlayerView(attack, CASH1981)]
    for (const view of others) {
      const json = JSON.stringify(view)
      expect(json).not.toContain('oracleBattlehand')
      expect(ids.filter((id) => json.includes(`"${id}"`))).toEqual([])
    }
  })

  it('keeps the opponent\'s hand out of every view without the sight', () => {
    const ids = unitIds(battleOf(withBattlehands()), KARANDRAS1)
    const oracle = withOwnedWonder(battleOf(withBattlehands()), ORACLE_ASSET_ID, CASH1981)
    const without = battleOf(withBattlehands())
    const views: readonly string[] = [
      JSON.stringify(toPlayerView(without, CASH1981)),
      JSON.stringify(toPlayerView(oracle, 'nobody')),
      JSON.stringify(toPlayerView(oracle, KARANDRAS1).opponents),
    ]
    for (const json of views) {
      expect(json).not.toContain('oracleBattlehand')
      expect(ids.filter((id) => json.includes(id))).toEqual([])
    }
    // The owner's own hand is not part of what the Oracle shows
    expect(JSON.stringify(toPlayerView(oracle, CASH1981).opponents)).not.toContain(unitIds(oracle, CASH1981)[0]!)
  })
})
