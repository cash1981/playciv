import { describe, expect, it } from 'vitest'

import { markPhasesDone } from '../src/actions/turn.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { unwrap } from '../src/result.js'
import { turnStatus } from '../src/turn.js'
import { CASH1981 } from './fixture.js'
import { sotTurn, withAmerica } from './sot-fixture.js'

describe('the computer ending Research', () => {
  const atResearch = () => {
    const state = withAmerica(sotTurn({}))
    return unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: turnStatus(state).currentTurn, upToPhase: 'MOVEMENT' }))
  }
  const end = (state: ReturnType<typeof atResearch>) =>
    unwrap(applyComputerMove(state, CASH1981, { kind: 'endPhase', phase: 'RESEARCH', turnNumber: turnStatus(state).currentTurn }))
  const chose = (state: ReturnType<typeof atResearch>) => state.log.filter((entry) => entry.publicLog.includes('chose no research'))

  it('says that it chose no research, as the log does for a person', () => {
    expect(chose(end(atResearch()))).toHaveLength(1)
  })

  it('says nothing of the sort when it learned a tech', () => {
    const state = atResearch()
    const tech = state.techs.find((option) => option.level === 1)!
    const rich = { ...state, players: state.players.map((player) => ({ ...player, stats: { ...player.stats, trade: 27 } })) }
    const learned = unwrap(applyComputerMove(rich, CASH1981, { kind: 'research', techName: tech.name }))
    expect(chose(end(learned))).toHaveLength(0)
  })
})
