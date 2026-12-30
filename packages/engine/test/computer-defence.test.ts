/** The computer answers a threat to its capital with what it builds, and sees a victory about to happen (issue #195). */

import { describe, expect, it } from 'vitest'

import { put, sotTurn, withAmerica } from './sot-fixture.js'
import { CASH1981, KARANDRAS1 } from './fixture.js'

import { draw } from '../src/actions/draw.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { computerStep } from '../src/computer/choose.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { unwrap } from '../src/result.js'
import { turnStatus } from '../src/turn.js'
import { replyRisk, victoryInReach } from '../src/computer/evaluate.js'
import { CULTURE_VICTORY_STEP } from '../src/board.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

const weights = { ...DEFAULT_WEIGHTS, civilizations: {} }
const cash = (state: GameState) => findPlayer(state, CASH1981)!

describe('a victory about to happen', () => {
  const start = () => withAmerica(sotTurn({ civ: 'Japanese' }))

  it('is not seen at the start of a game', () => {
    expect(victoryInReach(start(), cash(start()))).toBe(false)
  })

  it('is seen two steps from the Culture Victory space', () => {
    const near = withAmerica(sotTurn({ civ: 'Japanese', step: CULTURE_VICTORY_STEP - 2 }))
    expect(victoryInReach(near, cash(near))).toBe(true)
  })
})

describe('a capital an enemy army can reach', () => {
  /** The City Management phase with an enemy army two squares from the capital, and production to build with. */
  const threatened = (): GameState => {
    let state = withAmerica(sotTurn({ civ: 'Japanese' }))
    state = put(state, CASH1981, 'cities/redcapital2', 1, 1)
    state = put(state, KARANDRAS1, 'figures/bluearmy', 2, 2)
    state = put(state, KARANDRAS1, 'figures/bluearmy', 2, 2)
    for (let unit = 0; unit < 6; unit++) state = unwrap(draw(state, { playerId: KARANDRAS1, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    for (const { playerId } of state.players) {
      state = unwrap(markPhasesDone(state, { playerId, turnNumber: turnStatus(state).currentTurn, upToPhase: 'TRADE' }))
    }
    return state
  }

  it('is at risk', () => {
    expect(replyRisk(threatened(), CASH1981, weights)).toBeGreaterThan(0)
  })

  it('is defended by something the computer builds or does', () => {
    let state = threatened()
    const before = replyRisk(state, CASH1981, weights)
    for (let moves = 0; moves < 6; moves++) {
      const step = unwrap(computerStep(state, CASH1981, undefined, weights))
      if (step.move === null || step.move.kind === 'endPhase') break
      state = step.state
    }
    expect(replyRisk(state, CASH1981, weights)).toBeLessThan(before)
  })
})
