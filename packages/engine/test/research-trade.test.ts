/** Choosing a tech in Research needs the trade for its level, and there is one research per phase (#461). */

import { describe, expect, it } from 'vitest'

import { chooseTech, removeTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { performAssistedAction } from '../src/assisted.js'
import { describeError } from '../src/errors.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, TechGrant } from '../src/state.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import { PORCELAIN_TOWER_ASSET_ID } from '../src/wonder-effects.js'

import { withCardInHand, withOwnedWonder } from './assisted-fixture.js'
import { withCivilization, withStats } from './culture-advance-fixture.js'
import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'
import { sotTurn } from './sot-fixture.js'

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

const AT = '2026-12-21T10:00:00.000Z'

const endSot = (state: GameState, playerId = CASH1981): GameState =>
  unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase: 'MOVEMENT' }))

const learn = (state: GameState, playerId: string, techName: string): GameState =>
  unwrap(revealTech(unwrap(chooseTech(state, { playerId, techName })), { playerId, techName }))

const refusalsOf = (state: GameState, playerId = CASH1981) => toPlayerView(state, playerId).you!.researchRefusals

describe('what the player is told they cannot research (#461)', () => {
  it('lists the same techs, with the same reason, as choosing refuses', () => {
    const state = research(11)
    expect(refusalsOf(state)['Banking']).toBe('Banking needs 16 trade to research. You have 11.')
    expect(refusalsOf(state)['Pottery']).toBeUndefined()
    for (const tech of state.techs.filter((candidate) => !me(state).techsChosen.some((chosen) => chosen.name === candidate.name))) {
      expect(refusalsOf(state)[tech.name] === undefined).toBe(choose(state, tech.name).ok)
    }
  })

  it('lists everything once this phase’s tech is chosen, and nothing outside Research', () => {
    const done = unwrap(choose(research(27), 'Pottery'))
    expect(refusalsOf(done)['Code of Laws']).toContain('You have already researched Pottery this turn.')
    expect(refusalsOf(firstCivGame())).toEqual({})
  })

  it('leaves a free tech off the list', () => {
    const state = withGrant(research(0), { allowedTechNames: ['Banking'], phase: 'ANY' })
    expect(refusalsOf(state)['Banking']).toBeUndefined()
    expect(refusalsOf(state)['Pottery']).toContain('needs 6 trade')
  })

  it('gives nobody else the list or the hidden tech it names', () => {
    const done = unwrap(choose(research(27), 'Pottery'))
    expect(JSON.stringify(toPlayerView(done, KARANDRAS1))).not.toContain('already researched Pottery')
    expect(toPlayerView(done, 'a spectator').you).toBeNull()
  })
})

describe('free techs leave the Research phase of the same turn open (#461)', () => {
  it.each(['Exchange of Ideas', 'Knowledge Shared', 'Think Tank'])('%s: both players learn at no trade, then research', (card) => {
    const known = learn(learn(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Code of Laws')
    const held = withCardInHand(withStats(known, { trade: 0 }), card, CASH1981)
    const played = unwrap(
      performAssistedAction(held.state, { playerId: CASH1981, action: 'playCard', requestId: 'x', at: AT, payload: { itemId: held.itemId, targets: [KARANDRAS1] } }),
    )
    const swapped = learn(learn(played, CASH1981, 'Code of Laws'), KARANDRAS1, 'Pottery')

    const mine = withStats(endSot(swapped), { trade: 6 })
    expect(me(mine).researchTurns).toEqual({})
    expect(me(unwrap(choose(mine, 'Navy'))).researchTurns).toEqual({ Navy: 1 })
  })

  it('Rationalism in Start of Turn, then a normal research in Research', () => {
    const used = unwrap(
      performAssistedAction(sotTurn({ policies: ['Rationalism'], trade: 12 }), { playerId: CASH1981, action: 'rationalismI', requestId: 'r', at: AT }),
    )
    const state = endSot(learn(used, CASH1981, 'Pottery'))
    // 6 of the 12 trade went to Rationalism; the 6 left pay for this turn's research
    expect(refusalsOf(state)['Navy']).toBeUndefined()
    const done = unwrap(choose(state, 'Navy'))
    expect(me(done).researchTurns).toEqual({ Navy: 1 })
    expect(refusalsOf(done)['Code of Laws']).toContain('You have already researched Navy')
  })
})
