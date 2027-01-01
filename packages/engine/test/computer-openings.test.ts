/** The openings a player insisted on for the Greeks and the Egyptians (issue #195, `decisions.md`, "Computer opponent"). */
import { describe, expect, it } from 'vitest'

import type { ComputerMove } from '../src/computer/moves.js'
import { selfPlay } from '../src/computer/self-play.js'
import { keptToOpening, openingMove, withoutLaterRationalism } from '../src/computer/strategy.js'
import { DEFAULT_WEIGHTS, weightsFor } from '../src/computer/weights.js'
import { findPlayer } from '../src/state.js'
import { tradeAroundCitiesOf } from '../src/trade-collection.js'

/** The first turn of a game with `civilization` in the first seat: what that computer did, and the trade its capital gave. */
function firstTurn(civilization: string, seed: string) {
  const moves: ComputerMove[] = []
  let capitalTrade = 0
  const { state, stuck } = selfPlay({
    seed,
    weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS],
    maxTurns: 1,
    civilizations: [civilization, null],
    onMove: (before, playerId, move) => {
      if (playerId !== 'computer-a') return
      moves.push(move)
      if (move.kind === 'setupTrade') capitalTrade = tradeAroundCitiesOf(before, findPlayer(before, playerId)!)
    },
  })
  const player = findPlayer(state, 'computer-a')!
  return { moves, capitalTrade, player, stuck }
}

describe('the Greek opening', () => {
  it('places the capital for its trade, takes Rationalism and buys Horseback Riding at once', () => {
    const { moves, capitalTrade, player, stuck } = firstTurn('Greeks', 'opening')
    expect(stuck).toBeNull()
    expect(capitalTrade).toBeGreaterThanOrEqual(4)
    expect(moves).toContainEqual({ kind: 'choosePolicy', name: 'Rationalism' })
    expect(moves).toContainEqual({ kind: 'action', action: 'rationalismI' })
    const bought = moves.findIndex((move) => move.kind === 'action' && move.action === 'rationalismI')
    expect(moves.slice(bought + 1).find((move) => move.kind === 'research')).toEqual({ kind: 'research', techName: 'Horseback Riding' })
    expect(player.techsChosen.find((tech) => tech.name === 'Horseback Riding')?.hidden).toBe(false)
  }, 60_000)

  it('buys nothing more with Rationalism', () => {
    const { opening } = weightsFor(DEFAULT_WEIGHTS, 'Greeks')
    const moves: readonly ComputerMove[] = [{ kind: 'action', action: 'rationalismI' }, { kind: 'action', action: 'rationalismII' }, { kind: 'research', techName: 'Pottery' }]
    expect(withoutLaterRationalism(moves, opening)).toEqual([{ kind: 'research', techName: 'Pottery' }])
    expect(withoutLaterRationalism(moves, undefined)).toBe(moves)
  })
})

describe('a civilization without an opening', () => {
  it('is left to weigh its choices', () => {
    for (const civilization of ['Romans', 'Egyptians']) expect(weightsFor(DEFAULT_WEIGHTS, civilization).opening).toBeUndefined()
    expect(weightsFor({ ...DEFAULT_WEIGHTS, civilizations: {} }, 'Greeks').opening).toBeUndefined()
    const moves: readonly ComputerMove[] = [{ kind: 'choosePolicy', name: 'Rationalism' }, { kind: 'choosePolicy', name: 'Pacifism' }]
    const state = selfPlay({ seed: 'opening', weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS], maxTurns: 1 }).state
    expect(keptToOpening(state, 'computer-a', moves, undefined)).toBe(moves)
    expect(openingMove(state, 'computer-a', undefined)).toBeNull()
  }, 60_000)
})
