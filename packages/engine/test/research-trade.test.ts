/** Choosing a tech in Research needs the trade for its level, and there is one research per phase (#461). */

import { describe, expect, it } from 'vitest'

import { chooseTech, removeTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { describeError } from '../src/errors.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, TechGrant } from '../src/state.js'
import { findPlayer } from '../src/state.js'
import { PORCELAIN_TOWER_ASSET_ID } from '../src/wonder-effects.js'

import { withOwnedWonder } from './assisted-fixture.js'
import { withCivilization, withStats } from './culture-advance-fixture.js'
import { CASH1981, firstCivGame } from './fixture.js'

const me = (state: GameState) => {
  const found = findPlayer(state, CASH1981)
  if (found === undefined) throw new Error('no cash1981')
  return found
}

const research = (trade: number): GameState =>
  withStats(unwrap(markPhasesDone(firstCivGame(), { playerId: CASH1981, turnNumber: 1, upToPhase: 'MOVEMENT' })), { trade })

const choose = (state: GameState, techName: string) => chooseTech(state, { playerId: CASH1981, techName })
const refusal = (state: GameState, techName: string): string => describeError(unwrapErr(choose(state, techName)))

const withGrants = (state: GameState, grants: readonly Partial<TechGrant>[]): GameState => ({
  ...state,
  players: state.players.map((player) =>
    player.playerId === CASH1981
      ? {
          ...player,
          techGrants: grants.map((grant) => ({ id: 'g', source: 'Loot', level: null, turnNumber: 1, phase: 'ANY' as const, ...grant })),
        }
      : player,
  ),
})

const withGrant = (state: GameState, grant: Partial<TechGrant>): GameState => withGrants(state, [grant])

describe('Research needs trade (#461)', () => {
  it.each([
    ['Pottery', 6],
    ['Civil Service', 11],
    ['Banking', 16],
  ])('refuses %s with one trade short of %i, and allows it with enough', (techName, cost) => {
    expect(refusal(research(cost - 1), techName)).toBe(`${techName} needs ${cost} trade to research. You have ${cost - 1}.`)
    const done = unwrap(choose(research(cost), techName))
    expect(me(done).researchTurns).toEqual({ [techName]: 1 })
    // Checked, not spent: the trade goes down to coins when the next turn starts
    expect(me(done).stats.trade).toBe(cost)
  })

  it('takes off the Japanese and Porcelain Tower discounts', () => {
    expect(choose(withCivilization(research(13), 'Japanese'), 'Banking').ok).toBe(true)
    expect(choose(withCivilization(research(12), 'Japanese'), 'Banking').ok).toBe(false)
    expect(choose(withOwnedWonder(research(11), PORCELAIN_TOWER_ASSET_ID), 'Banking').ok).toBe(true)
    expect(choose(withOwnedWonder(research(10), PORCELAIN_TOWER_ASSET_ID), 'Banking').ok).toBe(false)
  })

  it('allows one research per phase, and another after the first is removed', () => {
    const first = unwrap(choose(research(27), 'Pottery'))
    expect(refusal(first, 'Code of Laws')).toBe('You have already researched Pottery this turn. Remove it first to research another tech.')
    const removed = unwrap(removeTech(first, { playerId: CASH1981, techName: 'Pottery' }))
    expect(choose(removed, 'Code of Laws').ok).toBe(true)
  })

  it('checks no trade for research marked ahead of the table, whose trade is not known yet', () => {
    let state = research(0)
    state = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'RESEARCH' }))
    state = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 2, upToPhase: 'MOVEMENT' }))
    const done = unwrap(choose(state, 'Banking'))
    expect(me(done).researchTurns).toEqual({ Banking: 2 })
    expect(choose(done, 'Pottery').ok).toBe(false)
  })

  it('does not check trade outside Research', () => {
    expect(choose(withStats(firstCivGame(), { trade: 0 }), 'Banking').ok).toBe(true)
  })

  it('needs no trade for a free tech and does not count it as the research', () => {
    const state = withGrant(research(6), { allowedTechNames: ['Banking'] })
    const free = unwrap(choose(state, 'Banking'))
    expect(me(free).researchTurns).toEqual({})
    expect(choose(free, 'Pottery').ok).toBe(true)
  })

  it('lets one free tech cover one tech only', () => {
    const state = withGrant(research(0), { allowedTechNames: ['Banking', 'Civil Service'] })
    const free = unwrap(choose(state, 'Banking'))
    expect(choose(free, 'Civil Service').ok).toBe(false)
  })

  it('leaves the broader free tech for the tech only it covers', () => {
    const state = withGrants(research(0), [
      { id: 'g', allowedTechNames: ['Banking', 'Pottery'] },
      { id: 'n', allowedTechNames: ['Banking'] },
    ])
    const free = unwrap(choose(state, 'Banking'))
    const both = unwrap(choose(free, 'Pottery'))
    expect(me(both).researchTurns).toEqual({})
    // The reveal spends the same grants the choice counted on
    const shown = ['Banking', 'Pottery'].reduce((next, techName) => unwrap(revealTech(next, { playerId: CASH1981, techName })), both)
    expect(me(shown).techGrants.map((grant) => [grant.id, grant.usedFor])).toEqual([['g', 'Pottery'], ['n', 'Banking']])
  })

  it('still needs trade for a tech the free tech does not cover, or one that cannot be used now', () => {
    expect(choose(withGrant(research(0), { allowedTechNames: ['Banking'] }), 'Pottery').ok).toBe(false)
    expect(choose(withGrant(research(0), { phase: 'CM' }), 'Pottery').ok).toBe(false)
    expect(choose(withGrant(research(0), { turnNumber: 0 }), 'Pottery').ok).toBe(false)
    expect(choose(withGrant(research(0), { usedFor: 'Writing' }), 'Pottery').ok).toBe(false)
  })

  const overlapping = (): GameState =>
    withGrants(research(0), [
      { id: 'g', allowedTechNames: ['Pottery', 'Banking'] },
      { id: 'n', allowedTechNames: ['Banking', 'Civil Service', 'Writing'] },
    ])

  it.each([
    ['Pottery', 'Banking'],
    ['Banking', 'Pottery'],
  ])('matches overlapping free techs whatever is chosen or revealed first (%s, then %s)', (first, second) => {
    const both = unwrap(choose(unwrap(choose(overlapping(), first)), second))
    expect(me(both).researchTurns).toEqual({})
    for (const order of [
      [first, second],
      [second, first],
    ]) {
      const shown = order.reduce((next, techName) => unwrap(revealTech(next, { playerId: CASH1981, techName })), both)
      expect(me(shown).techGrants.map((grant) => [grant.id, grant.usedFor])).toEqual([['g', 'Pottery'], ['n', 'Banking']])
      expect(choose(shown, 'Civil Service').ok).toBe(false)
    }
  })

  it('gives no third free tech while another waits to be revealed', () => {
    const both = unwrap(choose(unwrap(choose(overlapping(), 'Pottery')), 'Banking'))
    const shown = unwrap(revealTech(both, { playerId: CASH1981, techName: 'Banking' }))
    expect(choose(shown, 'Civil Service').ok).toBe(false)
  })

  it('does not spend a free tech another is waiting for on a tech researched with trade', () => {
    const free = unwrap(choose(withGrants(research(6), [{ id: 'g', allowedTechNames: ['Banking', 'Pottery'] }]), 'Banking'))
    const both = unwrap(choose(free, 'Pottery'))
    expect(me(both).researchTurns).toEqual({ Pottery: 1 })
    const shown = unwrap(revealTech(both, { playerId: CASH1981, techName: 'Pottery' }))
    expect(me(shown).techGrants[0]?.usedFor).toBeUndefined()
  })

  it('spends the free tech of one level before one of any level', () => {
    const state = withGrants(research(0), [{ id: 'any' }, { id: 'one', level: 1 }])
    const shown = unwrap(revealTech(unwrap(choose(state, 'Pottery')), { playerId: CASH1981, techName: 'Pottery' }))
    expect(me(shown).techGrants.map((grant) => [grant.id, grant.usedFor])).toEqual([['any', undefined], ['one', 'Pottery']])
  })
})
