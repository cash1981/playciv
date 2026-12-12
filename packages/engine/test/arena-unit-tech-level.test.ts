/**
 * A unit placed in the arena is already at the level the player's techs give: Chivalry makes mounted level 2, so a printed 2/2
 * is placed as 3/3 and the card is turned one step. A rotate press then goes on to the next tier (human, 2026-12-09).
 */

import { describe, expect, it } from 'vitest'

import { arenaUnitTier, initiateBattle, placeUnitInArena, rotateArenaUnit } from '../src/actions/arena.js'
import { draw, drawUnitsForBattle } from '../src/actions/draw.js'
import { unwrap } from '../src/result.js'
import { findPlayer, withPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'

type Kind = 'infantry' | 'artillery' | 'mounted' | 'aircraft'

function battle(kind: Kind, techs: readonly { name: string; hidden: boolean }[] = []): GameState {
  let state = firstCivGame()
  for (const playerId of [CASH1981, KARANDRAS1]) {
    state = unwrap(draw(state, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    state = unwrap(drawUnitsForBattle(state, { playerId, numberOfDraws: 1 }))
  }
  const player = findPlayer(state, CASH1981)!
  state = withPlayer(state, {
    ...player,
    battlehand: player.battlehand.map((u) => ({ ...u, kind }) as typeof u),
    techsChosen: [...player.techsChosen, ...techs.map((tech) => ({ ...tech, level: 1 }))] as typeof player.techsChosen,
  })
  return unwrap(initiateBattle(state, { initiatorId: CASH1981, opponentId: KARANDRAS1 }))
}

const placed = (state: GameState): GameState => {
  const unit = findPlayer(state, CASH1981)!.battlehand[0]!
  return unwrap(placeUnitInArena(state, { playerId: CASH1981, unitId: unit.id, side: 'attacker', position: 0, attack: unit.attack, health: unit.health }))
}
const mine = (state: GameState) => state.battle!.arena.find((u) => u.placedBy === CASH1981)!
const printed = (state: GameState) => findPlayer(state, CASH1981)!.battlehand[0]!

describe('a unit placed in the arena', () => {
  it('keeps the printed values without a unit tech', () => {
    const start = battle('mounted')
    const unit = mine(placed(start))
    expect(unit).toMatchObject({ attack: printed(start).attack, health: printed(start).health, rotation: 0 })
  })

  it('is placed one tier up with a revealed Chivalry, the card turned one step', () => {
    const start = battle('mounted', [{ name: 'Chivalry', hidden: false }])
    const unit = mine(placed(start))
    expect(unit).toMatchObject({ attack: printed(start).attack + 1, health: printed(start).health + 1, rotation: 270 })
    expect(arenaUnitTier(unit)).toEqual({ attack: unit.attack, health: unit.health })
  })

  it('does not count a hidden tech, nor a tech of another unit type', () => {
    expect(mine(placed(battle('mounted', [{ name: 'Chivalry', hidden: true }]))).rotation).toBe(0)
    expect(mine(placed(battle('infantry', [{ name: 'Chivalry', hidden: false }]))).rotation).toBe(0)
  })

  it('goes on to the next tier on a rotate press, and never gives aircraft a level', () => {
    const start = battle('mounted', [{ name: 'Chivalry', hidden: false }, { name: 'Railroad', hidden: false }])
    const unit = mine(placed(start))
    expect(unit).toMatchObject({ attack: printed(start).attack + 2, rotation: 180 })
    const turned = unwrap(rotateArenaUnit(placed(start), { playerId: CASH1981, arenaUnitId: unit.id }))
    expect(mine(turned)).toMatchObject({ attack: printed(start).attack + 3, rotation: 90 })
    const air = battle('aircraft', [{ name: 'Chivalry', hidden: false }])
    expect(mine(placed(air))).toMatchObject({ attack: printed(air).attack, rotation: 0 })
  })
})
