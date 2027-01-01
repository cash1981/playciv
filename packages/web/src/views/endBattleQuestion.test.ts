/** What End battle asks first: since 2026-12-25 it can win the game, and then it must say so. */

import type { BattleSideSummary } from '@civ/engine'
import { describe, expect, it } from 'vitest'

import { endBattleQuestion } from './GameView.js'

const attacker = (totalHealth: number, over: Partial<BattleSideSummary> = {}): BattleSideSummary => ({
  side: 'attacker', kind: 'player', playerId: 'ada', label: 'ada', unitCount: 1, totalHealth, totalAttack: 1, combatBonus: 0, cityDefence: null, ...over,
})
/** Bob defends "Capital C2" with no units left: only the city's 12 counts. */
const defender: BattleSideSummary = {
  side: 'defender', kind: 'player', playerId: 'bob', label: 'bob', unitCount: 0, totalHealth: 0, totalAttack: 0, combatBonus: 12,
  cityDefence: { cityPieceId: 'city', cityLabel: 'Capital C2', parts: [], total: 12, fortificationPieceId: null },
}
const city = (assetId: string) => [{ id: 'city', assetId }]
const ordinary = "End the battle? Both battlehands, killed units included, are revealed in the log, and the killed units' cards are discarded."

describe('the End battle question', () => {
  it.each(['cities/bluecapital2', 'cities/bluemetropolis2'])('says that taking %s ends the game for good', (assetId) => {
    const question = endBattleQuestion([attacker(13), defender], city(assetId))
    expect(question).toContain('End the battle and the game? As it stands, ada takes Capital C2 and wins by a military victory.')
    expect(question).toContain('The game ends for everybody, and this cannot be undone.')
    expect(question).toContain('Both battlehands')
  })

  it('asks as before when the capital holds, a draw included', () => {
    expect(endBattleQuestion([attacker(12), defender], city('cities/bluecapital2'))).toBe(ordinary)
  })

  it('asks as before for a city that is not the capital, and for a battle on no city', () => {
    expect(endBattleQuestion([attacker(13), defender], city('cities/bluecity2'))).toBe(ordinary)
    expect(endBattleQuestion([attacker(13), { ...defender, cityDefence: null, combatBonus: 0 }], city('cities/bluecapital2'))).toBe(ordinary)
  })

  it('does not call it a victory when the barbarians win at a capital (Roaming Horde)', () => {
    const horde = attacker(20, { kind: 'barbarians', label: 'Barbarians' })
    expect(endBattleQuestion([horde, defender], city('cities/bluecapital2'))).toBe(
      "End the battle? The battlehand, killed units included, is revealed in the log, and the killed units' cards and the barbarians are discarded.",
    )
  })
})
