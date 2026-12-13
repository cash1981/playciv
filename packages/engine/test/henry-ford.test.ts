/**
 * Henry Ford's +1 travel speed lives in the typed Movement while his card is faceup (human): it is written when the card is
 * revealed and taken off when the card goes, and `travelSpeedOf` adds nothing for him.
 */

import { describe, expect, it } from 'vitest'

import { discardItem, revealItem } from '../src/actions/player.js'
import { holdsHenryFord, reconcileHenryFordMovement } from '../src/henry-ford.js'
import type { BoardPiece } from '../src/board.js'
import { travelSpeedOf } from '../src/movement.js'
import { unwrap } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'
import { findPlayer, withPlayer } from '../src/state.js'
import { CASH1981, firstCivGame } from './fixture.js'

type Held = Playerhand['items'][number]

const ford = (hidden: boolean): Held =>
  ({
    id: 'gp-ford',
    kind: 'greatperson',
    sheetName: 'GREAT_PERSON',
    name: 'Henry Ford',
    type: 'Builder or Inventor',
    description: null,
    itemNumber: 7,
    used: false,
    hidden,
    ownerId: CASH1981,
  }) as unknown as Held

const cash = (state: GameState): Playerhand => findPlayer(state, CASH1981) as Playerhand

/** The game with the card in cash1981's hand and Movement `mvmt`. */
function holding(hidden: boolean, mvmt: string): GameState {
  const state = firstCivGame()
  const player = cash(state)
  return withPlayer(state, { ...player, items: [...player.items, ford(hidden)], stats: { ...player.stats, mvmt } })
}

describe('Henry Ford in Movement', () => {
  it('writes his point into the base when the card is revealed', () => {
    const before = holding(true, '3+1')
    const after = unwrap(revealItem(before, { playerId: CASH1981, sheetName: 'GREAT_PERSON', name: 'Henry Ford' }))
    const reconciled = reconcileHenryFordMovement(before, after)
    expect(holdsHenryFord(cash(reconciled))).toBe(true)
    expect(cash(reconciled).stats.mvmt).toBe('4+1')
    expect(cash(reconciled).stats.henryFordInMovement).toBe('written')
    expect(reconciled.log.at(-1)?.publicLog).toContain('+1 travel speed from Henry Ford')
  })

  it('takes it off again when the card is discarded or killed, and not for a card that was never faceup', () => {
    const written = holding(false, '4+1')
    const before = withPlayer(written, { ...cash(written), stats: { ...cash(written).stats, henryFordInMovement: 'written' as const } })
    const after = unwrap(discardItem(before, { playerId: CASH1981, sheetName: 'GREAT_PERSON', name: 'Henry Ford' }))
    const gone = cash(reconcileHenryFordMovement(before, after))
    expect(gone.stats.mvmt).toBe('3+1')
    expect(gone.stats.henryFordInMovement).toBeUndefined()

    const hiddenBefore = holding(true, '3')
    const hiddenAfter = unwrap(discardItem(hiddenBefore, { playerId: CASH1981, sheetName: 'GREAT_PERSON', name: 'Henry Ford' }))
    expect(cash(reconcileHenryFordMovement(hiddenBefore, hiddenAfter)).stats.mvmt).toBe('3')
  })

  it('takes nothing off for a save from before the point was written (no flag): Movement `2` stays `2`', () => {
    const before = holding(false, '2')
    const after = unwrap(discardItem(before, { playerId: CASH1981, sheetName: 'GREAT_PERSON', name: 'Henry Ford' }))
    expect(cash(reconcileHenryFordMovement(before, after)).stats.mvmt).toBe('2')
  })

  it('leaves Movement alone when nothing about the card changed, so a hand-typed value stands', () => {
    const state = holding(false, '4+1')
    expect(reconcileHenryFordMovement(state, state)).toBe(state)
    const typed = withPlayer(state, { ...cash(state), stats: { ...cash(state).stats, mvmt: '5+1' } })
    expect(cash(reconcileHenryFordMovement(state, typed)).stats.mvmt).toBe('5+1')
  })

  it('does not count him twice: a typed 3+1 with Natural Religion gives a Spanish army 5, not 6', () => {
    const player = {
      ...cash(holding(false, '4+1')),
      civilization: { name: 'Spanish' },
      socialPolicies: [{ name: 'Natural Religion', hidden: false }],
    } as unknown as Playerhand
    const army = { category: 'figure', assetId: 'figures/redarmy' } as BoardPiece
    expect(travelSpeedOf(player, army, 1)).toBe(5)
  })
})
