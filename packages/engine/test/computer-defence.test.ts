/** The computer answers a threat to its capital with what it builds, and sees a victory about to happen (issue #195). */

import { describe, expect, it } from 'vitest'

import { sotTurn, withAmerica } from './sot-fixture.js'
import { CASH1981 } from './fixture.js'

import { victoryInReach } from '../src/computer/evaluate.js'
import { CULTURE_VICTORY_STEP } from '../src/board.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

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
