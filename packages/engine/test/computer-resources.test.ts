/** The computer uses and values the resource tokens it holds (issue #195). */
import { describe, expect, it } from 'vitest'

// The engine's entry first: `candidates` on its own walks into an import cycle
import '../src/index.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { phaseMoves } from '../src/computer/candidates.js'
import { evaluate, readMap } from '../src/computer/evaluate.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { Weights } from '../src/computer/weights.js'
import { unwrap } from '../src/result.js'
import { turnStatus } from '../src/turn.js'

import { withPieceInArea } from './assisted-fixture.js'
import { CASH1981 } from './fixture.js'
import { sotTurn, withAmerica } from './sot-fixture.js'

describe('the resource tokens in the computer\'s area', () => {
  const held = withPieceInArea(withPieceInArea(withAmerica(sotTurn()), 'resources/wheat').state, 'resources/incense').state

  it('pays for Pottery with them', () => {
    const state = {
      ...held,
      players: held.players.map((player) => {
        const pottery = held.techs.find((tech) => tech.name === 'Pottery')
        return player.playerId !== CASH1981 || pottery === undefined ? player : { ...player, techsChosen: [{ ...pottery, hidden: false }] }
      }),
    }
    const management = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: turnStatus(state).currentTurn, upToPhase: 'TRADE' }))
    expect(phaseMoves(management, CASH1981, 'CM')).toContainEqual(expect.objectContaining({ action: 'pottery', payload: { resources: ['Incense', 'Wheat'] } }))
  })

  it('scores a position with weights that have no number for a resource', () => {
    const { resource: _resource, ...older } = DEFAULT_WEIGHTS
    expect(Number.isFinite(evaluate(held, CASH1981, older as Weights, readMap(held.board)))).toBe(true)
  })
})
