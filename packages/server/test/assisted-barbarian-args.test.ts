import { describe, expect, it } from 'vitest'

import { parseActionArgs } from '../src/routes/assisted-args.js'

describe('claimBarbarian arguments', () => {
  it('accepts an offer with a figure, a unit type or none', () => {
    for (const choice of ['army', 'scout', 'infantry', 'artillery', 'mounted', 'aircraft', 'none']) {
      expect(parseActionArgs('claimBarbarian', { offerId: 'offer-1', choice })).toEqual({ offerId: 'offer-1', choice })
    }
  })

  it('refuses an unknown choice, a missing offer and extra keys', () => {
    expect(typeof parseActionArgs('claimBarbarian', { offerId: 'offer-1', choice: 'tank' })).toBe('string')
    expect(typeof parseActionArgs('claimBarbarian', { choice: 'army' })).toBe('string')
    expect(typeof parseActionArgs('claimBarbarian', { offerId: 'offer-1', choice: 'army', extra: 1 })).toBe('string')
  })
})

describe('Machu Picchu arguments', () => {
  it('takes the market resource and nothing else', () => {
    expect(parseActionArgs('sot:machuPicchu', { marketResource: 'silk' })).toEqual({ marketResource: 'silk' })
    expect(typeof parseActionArgs('sot:machuPicchu', {})).toBe('string')
    expect(typeof parseActionArgs('sot:machuPicchu', { marketResource: 'silk', extra: 1 })).toBe('string')
    expect(typeof parseActionArgs('sot:bigBen', { marketResource: 'silk' })).toBe('string')
  })
})
