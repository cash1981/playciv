/**
 * The culture event and wonder menu references, verified against the live deck
 * produced by `createGame`.
 */

import { describe, expect, it } from 'vitest'

import { wonderAssetId } from '../src/board.js'
import { CULTURE_EVENT_REFERENCE, WONDER_REFERENCE, createGame } from '../src/create-game.js'
import { wonderDataOf } from '../src/wonder-data.js'

describe('CULTURE_EVENT_REFERENCE', () => {
  it('lists 38 unique cards across stages I–III whose counts sum to the 69-card deck', () => {
    const uniqueByStage = [1, 2, 3].map(
      (stage) => CULTURE_EVENT_REFERENCE.filter((card) => card.stage === stage).length,
    )
    expect(uniqueByStage).toEqual([13, 14, 11])
    expect(CULTURE_EVENT_REFERENCE).toHaveLength(38)

    const totalsByStage = [1, 2, 3].map((stage) =>
      CULTURE_EVENT_REFERENCE
        .filter((card) => card.stage === stage)
        .reduce((sum, card) => sum + card.count, 0),
    )
    expect(totalsByStage).toEqual([27, 25, 17])

    const state = createGame({ name: 'ref-check', numOfPlayers: 2, seed: 'ref-seed' })
    expect(state.items.filter((item) => item.kind === 'cultureI')).toHaveLength(totalsByStage[0] ?? 0)
    expect(state.items.filter((item) => item.kind === 'cultureII')).toHaveLength(totalsByStage[1] ?? 0)
    expect(state.items.filter((item) => item.kind === 'cultureIII')).toHaveLength(totalsByStage[2] ?? 0)
  })

  it('records representative card counts and non-empty descriptions', () => {
    const gift = CULTURE_EVENT_REFERENCE.find((card) => card.stage === 1 && card.name === 'A Gift from Afar')
    const disoriented = CULTURE_EVENT_REFERENCE.find((card) => card.stage === 1 && card.name === 'Disoriented')
    const jousting = CULTURE_EVENT_REFERENCE.find((card) => card.stage === 2 && card.name === 'Jousting Tourney')
    const primetime = CULTURE_EVENT_REFERENCE.find((card) => card.stage === 3 && card.name === 'Primetime TV')

    expect(gift?.count).toBe(3)
    expect(gift?.description).toContain('coin token')
    expect(disoriented?.count).toBe(1)
    expect(jousting?.count).toBe(2)
    expect(primetime?.count).toBe(2)

    for (const card of CULTURE_EVENT_REFERENCE) {
      expect(card.description.length, `${card.stage}:${card.name}`).toBeGreaterThan(0)
    }
  })

  it('keeps print order rather than shuffling', () => {
    const stage1Names = CULTURE_EVENT_REFERENCE.filter((card) => card.stage === 1).map((card) => card.name)
    expect(stage1Names[0]).toBe('A Gift from Afar')
    expect(stage1Names[1]).toBe('Barbarian Encampment')
    expect(stage1Names[stage1Names.length - 1]).toBe('We Love the Despot Day!')
  })

  it('has unique (stage, name) entries with positive copy counts', () => {
    const seen = new Set<string>()
    for (const card of CULTURE_EVENT_REFERENCE) {
      const key = `${card.stage}:${card.name}`
      expect(seen.has(key), key).toBe(false)
      seen.add(key)
      expect(card.name).toBe(card.name.trim())
      expect(card.name.length, key).toBeGreaterThan(0)
      expect(card.description).toBe(card.description.trim())
      expect(card.count, key).toBeGreaterThanOrEqual(1)
    }
  })
})

describe('WONDER_REFERENCE', () => {
  it('lists all 27 wonders in print order, nine per era, matching WONDER_DATA', () => {
    expect(WONDER_REFERENCE).toHaveLength(27)
    expect(WONDER_REFERENCE.filter((w) => w.type === 'Ancient')).toHaveLength(9)
    expect(WONDER_REFERENCE.filter((w) => w.type === 'Medieval')).toHaveLength(9)
    expect(WONDER_REFERENCE.filter((w) => w.type === 'Modern')).toHaveLength(9)
    expect(WONDER_REFERENCE[0]?.name).toBe('Chichen Itza')
    expect(WONDER_REFERENCE[9]?.name).toBe('Angkor Wat')
    expect(WONDER_REFERENCE[18]?.name).toBe('Big Ben')

    for (const wonder of WONDER_REFERENCE) {
      expect(wonder.description?.length ?? 0, wonder.name).toBeGreaterThan(0)
      const data = wonderDataOf(wonderAssetId(wonder.name))
      expect(data, wonder.name).toBeDefined()
      expect(data?.era, wonder.name).toBe(wonder.type)
    }
  })
})
