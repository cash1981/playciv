/** The computer uses what its government gives it (issue #195). */
import { describe, expect, it } from 'vitest'

import { computerStep } from '../src/computer/choose.js'
import type { ComputerMove } from '../src/computer/moves.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'

import { CASH1981 } from './fixture.js'
import { put, sotTurn, withAmerica } from './sot-fixture.js'

/** Its moves until it ends Start of Turn. */
function startOfTurn(from: GameState): readonly ComputerMove[] {
  const moves: ComputerMove[] = []
  let state = from
  while (moves.length < 10) {
    const { state: next, move } = unwrap(computerStep(state, CASH1981, undefined, { ...DEFAULT_WEIGHTS, civilizations: {} }))
    if (move === null) break
    moves.push(move)
    if (move.kind === 'endPhase') break
    state = next
  }
  return moves
}

describe('the Feudalism government', () => {
  it('harvests a resource at the start of the turn', () => {
    const state = put(withAmerica(sotTurn({ government: 'Feudalism' })), CASH1981, 'cities/redcapital2', 1, 1)
    expect(startOfTurn(state)).toContainEqual(expect.objectContaining({ kind: 'action', action: 'feudalismHarvest' }))
  })
})
