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

describe('Start of Turn wonder arguments', () => {
  it('takes a city for the Great Wall, a figure for the Hanging Gardens and a building for Taj Mahal', () => {
    expect(parseActionArgs('greatWallWalls', { cityPieceId: 'c1' })).toEqual({ cityPieceId: 'c1' })
    expect(typeof parseActionArgs('greatWallWalls', { cityPieceId: 'c1', extra: 1 })).toBe('string')
    expect(parseActionArgs('hangingGardensFigure', { figure: 'scout' })).toEqual({ figure: 'scout' })
    expect(typeof parseActionArgs('hangingGardensFigure', { figure: 'navy' })).toBe('string')
    expect(parseActionArgs('tajMahalBuild', { cityPieceId: 'c1', assetId: 'buildings/library', column: 2, row: 2 })).toEqual({
      cityPieceId: 'c1',
      assetId: 'buildings/library',
      column: 2,
      row: 2,
    })
    expect(typeof parseActionArgs('tajMahalBuild', { cityPieceId: 'c1' })).toBe('string')
  })

  it('takes a city and a resource for Angkor Wat, and a tech name for Notre-Dame', () => {
    expect(parseActionArgs('angkorWatHarvest', { cityPieceId: 'c1', resource: 'iron' })).toEqual({
      cityPieceId: 'c1',
      resource: 'iron',
    })
    expect(typeof parseActionArgs('angkorWatHarvest', { cityPieceId: 'c1' })).toBe('string')
    expect(typeof parseActionArgs('angkorWatHarvest', { cityPieceId: 'c1', resource: 'iron', x: 1 })).toBe('string')
    expect(parseActionArgs('notreDameResearch', { techName: 'Writing' })).toEqual({ techName: 'Writing' })
    expect(typeof parseActionArgs('notreDameResearch', { techName: '' })).toBe('string')
    expect(typeof parseActionArgs('notreDameResearch', { techName: 'Writing', x: 1 })).toBe('string')
  })
})
