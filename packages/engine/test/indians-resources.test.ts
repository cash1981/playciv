/**
 * The Indians may spend any resource as incense, iron, silk or wheat (civilization card). Spy and Uranium are not covered.
 */

import { describe, expect, it } from 'vitest'

import { spendAnyResources, findResourcePayment, resourceAvailability, resourcePaymentOptions, returnResource, spendEachResource, spendResource } from '../src/assisted-resources.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'

import { withCivilization } from './culture-advance-fixture.js'
import { withCardInHand, withPieceInArea } from './assisted-fixture.js'
import { CASH1981, firstCivGame } from './fixture.js'

const withToken = (civ: string, asset: string): GameState =>
  withPieceInArea(withCivilization(firstCivGame(), civ), asset).state

describe('the Indians and resources', () => {
  it('spend a token of another resource as iron, and say so in the line', () => {
    const state = withToken('Indians', 'resources/silk')
    expect(findResourcePayment(state, CASH1981, 'Iron')).toMatchObject({ kind: 'piece', resource: 'Silk', asResource: 'Iron' })
    const spent = unwrap(spendResource(state, CASH1981, 'Iron', undefined, true))
    expect(spent.said).toBe('spent 1 Silk as Iron')
    expect(spent.state.board.pieces.some((piece) => piece.assetId === 'resources/silk')).toBe(false)
    // The undo puts the same token back
    const player = spent.state.players.find((candidate) => candidate.playerId === CASH1981)
    if (player === undefined) throw new Error('no player')
    const back = unwrap(returnResource(spent.state, player, spent.spent, null))
    expect(back.board.pieces.some((piece) => piece.assetId === 'resources/silk')).toBe(true)
  })

  it('offer the token as a choice for the four resources, labelled', () => {
    const state = withToken('Indians', 'resources/wheat')
    const options = resourcePaymentOptions(state, CASH1981, ['Iron'])
    expect(options.map((option) => option.label)).toEqual(['Wheat (player area) (as Iron)'])
  })

  it('prefer the real resource, and never cover Spy or Uranium', () => {
    const both = withPieceInArea(withToken('Indians', 'resources/silk'), 'resources/iron').state
    const payment = findResourcePayment(both, CASH1981, 'Iron')
    expect(payment).toMatchObject({ kind: 'piece', resource: 'Iron' })
    expect(payment).not.toHaveProperty('asResource')
    const silk = withToken('Indians', 'resources/silk')
    expect(findResourcePayment(silk, CASH1981, 'Spy')).toBeUndefined()
    expect(findResourcePayment(silk, CASH1981, 'Uranium')).toBeUndefined()
    expect(unwrapErr(spendResource(silk, CASH1981, 'Spy'))).toBe('NO_RESOURCE')
  })

  it('spend a token of another kind before a culture card that could pay, and warn about the token only', () => {
    const withCard = withCardInHand(withToken('Indians', 'resources/silk'), 'A Generous Gift').state
    // The card can pay iron by itself, but it would be lost: the Silk token goes first
    expect(findResourcePayment(withCard, CASH1981, 'Iron')).toMatchObject({ kind: 'piece', resource: 'Silk', asResource: 'Iron' })
    const spent = unwrap(spendResource(withCard, CASH1981, 'Iron'))
    expect(spent.spent.kind).toBe('piece')
    expect(resourceAvailability(withCard, CASH1981, 'Iron')).toMatchObject({ status: 'ready', warning: 'You have no Iron token: your Silk token would be spent as Iron.' })
    // Without any token the card is played, as before
    const cardOnly = withCardInHand(withCivilization(firstCivGame(), 'Indians'), 'A Generous Gift').state
    expect(findResourcePayment(cardOnly, CASH1981, 'Iron')).toMatchObject({ kind: 'card' })
  })

  it('pay one of each of two named kinds without a wildcard taking the token another kind needs', () => {
    // Silk and Iron wanted, with a Silk and a Wheat token: Iron takes the Wheat, never the Silk that Silk needs
    const state = withPieceInArea(withToken('Indians', 'resources/silk'), 'resources/wheat').state
    const paid = unwrap(spendEachResource(state, CASH1981, ['Iron', 'Silk']))
    expect(paid.spent.map((payment) => [payment.resource, payment.kind === 'card' ? undefined : payment.asResource])).toEqual([
      ['Wheat', 'Iron'],
      ['Silk', undefined],
    ])
  })

  it('keep the named preference of an Any cost: the Silk token pays the Silk slot', () => {
    const state = withPieceInArea(withToken('Indians', 'resources/silk'), 'resources/wheat').state
    const paid = unwrap(spendAnyResources(state, CASH1981, ['Iron', 'Silk']))
    expect(paid.spent.map((payment) => payment.resource).sort()).toEqual(['Silk', 'Wheat'])
    expect(paid.spent.every((payment) => payment.kind === 'card' || payment.asResource === undefined)).toBe(true)
    expect(paid.said).not.toContain(' as ')
  })

  it('list each token once for an Any cost, without wildcard copies', () => {
    const state = withPieceInArea(withToken('Indians', 'resources/silk'), 'resources/wheat').state
    const labels = resourcePaymentOptions(state, CASH1981, [null]).map((option) => option.label)
    expect(labels.sort()).toEqual(['Silk (player area)', 'Wheat (player area)'])
  })

  it('play a culture card as Incense, which no card names, once no token can stand in', () => {
    const state = withCardInHand(withCivilization(firstCivGame(), 'Indians'), 'A Generous Gift').state
    expect(findResourcePayment(state, CASH1981, 'Incense')).toMatchObject({ kind: 'card', resource: 'Incense' })
    expect(resourcePaymentOptions(state, CASH1981, ['Incense']).map((option) => option.label)).toEqual(['A Generous Gift (as Incense)'])
    expect(resourceAvailability(state, CASH1981, 'Incense').status).toBe('ready')
    const spent = unwrap(spendResource(state, CASH1981, 'Incense'))
    expect(spent.said).toContain('played A Generous Gift')
    expect(spent.said).toContain('as Incense')
    const player = spent.state.players.find((candidate) => candidate.playerId === CASH1981)!
    expect(player.items.some((item) => item.id === (spent.spent.kind === 'card' ? spent.spent.itemId : ''))).toBe(false)
  })

  it('offer the card beside a token for Incense, and the token goes first', () => {
    const state = withCardInHand(withToken('Indians', 'resources/silk'), 'A Generous Gift').state
    expect(resourcePaymentOptions(state, CASH1981, ['Incense']).map((option) => option.label)).toEqual([
      'Silk (player area) (as Incense)',
      'A Generous Gift (as Incense)',
    ])
    expect(findResourcePayment(state, CASH1981, 'Incense')).toMatchObject({ kind: 'piece' })
  })

  it('spend one card once when it pays Incense among one of each', () => {
    const tokens = withPieceInArea(withPieceInArea(withToken('Indians', 'resources/iron'), 'resources/silk').state, 'resources/wheat').state
    const state = withCardInHand(tokens, 'A Generous Gift').state
    const paid = unwrap(spendEachResource(state, CASH1981, ['Incense', 'Iron', 'Silk', 'Wheat']))
    expect(paid.spent.filter((payment) => payment.kind === 'card')).toMatchObject([{ resource: 'Incense' }])
    // With a token short, the one card cannot cover two kinds
    const short = withCardInHand(withPieceInArea(withToken('Indians', 'resources/iron'), 'resources/silk').state, 'A Generous Gift').state
    expect(unwrapErr(spendEachResource(short, CASH1981, ['Incense', 'Iron', 'Silk', 'Wheat'])).missing).toHaveLength(1)
  })

  it('give a card spent as Incense back on undo, and let the same card be chosen again', () => {
    const state = withCardInHand(withCivilization(firstCivGame(), 'Indians'), 'A Generous Gift').state
    const spent = unwrap(spendResource(state, CASH1981, 'Incense'))
    const player = spent.state.players.find((candidate) => candidate.playerId === CASH1981)!
    const back = unwrap(returnResource(spent.state, player, spent.spent, null))
    const id = spent.spent.kind === 'card' ? spent.spent.itemId : ''
    expect(unwrap(spendResource(back, CASH1981, 'Incense', undefined, false, { resource: 'Incense', kind: 'card', id })).spent).toMatchObject({ itemId: id })
  })

  it('never play A Gift from Afar as Incense without someone to receive its coin', () => {
    const { state, itemId } = withCardInHand(withCivilization(firstCivGame(), 'Indians'), 'A Gift from Afar')
    expect(findResourcePayment(state, CASH1981, 'Incense')).toBeUndefined()
    const choice = { resource: 'Incense', kind: 'card' as const, id: itemId }
    expect(unwrapErr(spendResource(state, CASH1981, 'Incense', undefined, false, choice))).toBe('NO_RESOURCE')
    const giftTo = resourcePaymentOptions(state, CASH1981, ['Incense'])[0]!.giftRecipients![0]!.playerId
    expect(unwrap(spendResource(state, CASH1981, 'Incense', undefined, false, { ...choice, giftTo })).spent).toMatchObject({ gift: { toId: giftTo } })
  })

  it('give no other civilization a card as Incense, and no card as Uranium', () => {
    const romans = withCardInHand(withCivilization(firstCivGame(), 'Romans'), 'A Generous Gift').state
    expect(findResourcePayment(romans, CASH1981, 'Incense')).toBeUndefined()
    const indians = withCardInHand(withCivilization(firstCivGame(), 'Indians'), 'A Generous Gift').state
    expect(findResourcePayment(indians, CASH1981, 'Uranium')).toBeUndefined()
  })

  it('give nothing to another civilization', () => {
    expect(findResourcePayment(withToken('Romans', 'resources/silk'), CASH1981, 'Iron')).toBeUndefined()
  })
})
