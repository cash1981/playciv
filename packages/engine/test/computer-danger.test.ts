/** The computer counts what the opponent's next move could take from a figure it moves (issue #195). */
import { describe, expect, it } from 'vitest'

import { draw } from '../src/actions/draw.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { chooseComputerMove } from '../src/computer/choose.js'
import { movesBeforeReply, replyRisk } from '../src/computer/evaluate.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'
import { turnStatus } from '../src/turn.js'

import { CASH1981, KARANDRAS1 } from './fixture.js'
import { put, sotTurn, withAmerica } from './sot-fixture.js'

const weights = { ...DEFAULT_WEIGHTS, civilizations: {} }

describe('a scout near an enemy army', () => {
  // A hut pulls the scout towards it, and the army stands where it can reach every square around the hut
  let state = withAmerica(sotTurn({ policies: ['Pacifism'] }))
  state = put(state, CASH1981, 'figures/redscout', 0, 0)
  state = put(state, CASH1981, 'resources/hut', 2, 1)
  state = put(state, KARANDRAS1, 'figures/bluearmy', 3, 3)
  for (const { playerId } of state.players) state = unwrap(markPhasesDone(state, { playerId, turnNumber: turnStatus(state).currentTurn, upToPhase: 'CM' }))

  const riskAfter = (effort: 'easy' | 'full' | 'deep'): number => {
    const move = chooseComputerMove(state, CASH1981, weights, effort)
    return replyRisk(unwrap(applyComputerMove(state, CASH1981, move!)), CASH1981, weights)
  }

  it('tempts a computer that does not look for replies', () => {
    expect(riskAfter('easy')).toBeGreaterThan(replyRisk(state, CASH1981, weights))
  })

  it.each(['full', 'deep'] as const)('is not moved into its reach (%s)', (effort) => {
    expect(riskAfter(effort)).toBeLessThanOrEqual(replyRisk(state, CASH1981, weights))
  })
})

describe('who moves when', () => {
  // Two seats, so that "before the reply" is between these two only. Seat 1 starts this turn and the other the next one
  const table = () => {
    let state = withAmerica(sotTurn({ policies: ['Pacifism'] }))
    // Their armies need more units than one army brings, or a second adds nothing
    for (let unit = 0; unit < 6; unit++) state = unwrap(draw(state, { playerId: KARANDRAS1, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    return { ...state, players: state.players.filter((player) => player.playerId === CASH1981 || player.playerId === KARANDRAS1) }
  }
  const done = (state: GameState, playerId: string) =>
    unwrap(markPhasesDone(state, { playerId, turnNumber: turnStatus(state).currentTurn, upToPhase: 'MOVEMENT' }))

  it('gives the next start player two moves in a row while they have still to move', () => {
    expect(movesBeforeReply(table(), CASH1981, findPlayer(table(), KARANDRAS1)!)).toBe(2)
  })

  it('gives them one once they have moved, and the other none who then starts', () => {
    expect(movesBeforeReply(done(table(), KARANDRAS1), CASH1981, findPlayer(table(), KARANDRAS1)!)).toBe(1)
    expect(movesBeforeReply(done(table(), CASH1981), KARANDRAS1, findPlayer(table(), CASH1981)!)).toBe(0)
  })

  it('fears for a city that is two moves away, and more for two armies that can gather on the way', () => {
    // The city is four squares from each army: more than one move, within two
    const city = put(table(), CASH1981, 'cities/redcapital2', 0, 0)
    const one = put(city, KARANDRAS1, 'figures/bluearmy', 2, 2)
    const two = put(one, KARANDRAS1, 'figures/bluearmy', 3, 1)
    expect(replyRisk(city, CASH1981, weights)).toBe(0)
    expect(replyRisk(one, CASH1981, weights)).toBeGreaterThan(0)
    expect(replyRisk(two, CASH1981, weights)).toBeGreaterThan(replyRisk(one, CASH1981, weights))
    expect(replyRisk(done(one, KARANDRAS1), CASH1981, weights)).toBe(0)
  })
})
