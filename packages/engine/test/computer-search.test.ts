/** The prototype of tree search over hidden information (issue #195). */
import { beforeAll, describe, expect, it } from 'vitest'

import { selfPlay } from '../src/computer/self-play.js'
import { withOtherSecrets } from './computer-secrets-fixture.js'

import { phaseToPlay } from '../src/computer/candidates.js'
import { computerStep } from '../src/computer/choose.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { searchMove } from '../src/computer/search.js'
import type { ComputerMove } from '../src/computer/moves.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { GameState } from '../src/state.js'

const budget = { iterations: 40, depth: 4 }
const weights = { ...DEFAULT_WEIGHTS, civilizations: {} }
let moments: { readonly state: GameState; readonly playerId: string }[] = []

beforeAll(() => {
  const seen = new Set<string>()
  selfPlay({
    seed: 'computer-search',
    weights: [weights, weights],
    maxTurns: 2,
    step: (state, _seat, playerId) => {
      const phase = phaseToPlay(state, playerId)
      if (phase !== null && !seen.has(phase)) {
        seen.add(phase)
        moments.push({ state, playerId })
      }
      return computerStep(state, playerId, undefined, weights)
    },
  })
}, 120_000)

describe('tree search', () => {
  it('finds a move the game accepts in every phase', () => {
    expect(moments.length).toBeGreaterThan(3)
    for (const { state, playerId } of moments) {
      const move = searchMove(state, playerId, weights, budget)
      if (move !== undefined) expect(applyComputerMove(state, playerId, move).ok).toBe(true)
    }
  }, 120_000)

  it('gives the same move from the same game, and from one that differs only in what is hidden', () => {
    for (const { state, playerId } of moments) {
      const move = searchMove(state, playerId, weights, budget)
      expect(searchMove(state, playerId, weights, budget)).toEqual(move)
      expect(searchMove(withOtherSecrets(state, playerId), playerId, weights, budget)).toEqual(move)
    }
  }, 240_000)
})

describe('a game played by tree search', () => {
  it('gets through its turns, and does not repeat a free move for ever', () => {
    const made: ComputerMove[] = []
    const { stuck, turns } = selfPlay({
      seed: 'timing',
      weights: [weights, weights],
      maxTurns: 2,
      step: (state, _seat, playerId) => {
        const move = searchMove(state, playerId, weights, { iterations: 15, depth: 3 })
        const applied = move === undefined ? undefined : applyComputerMove(state, playerId, move)
        return move !== undefined && applied?.ok === true ? { ok: true, value: { state: applied.value, move } } : computerStep(state, playerId, undefined, weights)
      },
      onMove: (_state, _playerId, move) => {
        made.push(move)
        if (made.length > 200) throw new Error('it repeats itself')
      },
    })
    expect(stuck).toBeNull()
    expect(turns).toBeGreaterThan(2)
  }, 240_000)
})
