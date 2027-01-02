/** The line that ends the Trade phase says what the turn's collection brought in (human, 2027-01-02). */

import { describe, expect, it } from 'vitest'

import { setPlayerStat } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'
import type { TurnPhase } from '../src/turn.js'

import { CASH1981, firstCivGame } from './fixture.js'

const done = (state: GameState, upToPhase: TurnPhase): GameState => unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase }))
const collected = (state: GameState): number | undefined =>
  state.players.find((player) => player.playerId === CASH1981)!.playerTurns.find((turn) => turn.turnNumber === 1)?.tradeCollected

describe('the trade phase line', () => {
  it('names the trade collected when Start of Turn ended', () => {
    const state = done(done(firstCivGame(), 'SOT'), 'TRADE')
    expect(collected(state)).toBeDefined()
    expect(state.log.at(-1)?.publicLog).toBe(`Turn 1 - cash1981 marked trade phase done (${collected(state)} trade)`)
  })

  it('names it when Start of Turn and Trade end together, and says nothing about trade for other phases', () => {
    const together = done(firstCivGame(), 'TRADE')
    expect(together.log.at(-1)?.publicLog).toBe(`Turn 1 - cash1981 marked all phases up to trade done (${collected(together)} trade)`)
    expect(done(together, 'CM').log.at(-1)?.publicLog).toBe('Turn 1 - cash1981 marked city management phase done')
  })

  it('says nothing about trade once the number was set by hand', () => {
    const set = unwrap(setPlayerStat(firstCivGame(), { editorPlayerId: CASH1981, targetPlayerId: CASH1981, stat: 'trade', value: 5 }))
    expect(done(done(set, 'SOT'), 'TRADE').log.at(-1)?.publicLog).toBe('Turn 1 - cash1981 marked trade phase done')
  })
})
