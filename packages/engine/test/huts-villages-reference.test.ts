/**
 * The huts, villages and city-states menu reference, verified against the live
 * deck produced by `createGame` and the token artwork on disk.
 */

import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
  CITY_STATE_REFERENCE,
  HUT_REFERENCE,
  VILLAGE_REFERENCE,
  createGame,
} from '../src/create-game.js'
import { itemImage } from '../src/item.js'

const WEB_PUBLIC_ITEMS = fileURLToPath(
  new URL('../../web/public/items/', import.meta.url),
)

describe('HUT_REFERENCE and VILLAGE_REFERENCE', () => {
  it('per-token counts and totals match the live deck created by createGame', () => {
    const state = createGame({ name: 'hv-ref', numOfPlayers: 2, seed: 'hv-ref-seed' })
    const countByName = (kind: 'hut' | 'village'): Map<string, number> => {
      const counts = new Map<string, number>()
      for (const item of state.items) {
        if (item.kind !== kind) continue
        counts.set(item.name, (counts.get(item.name) ?? 0) + 1)
      }
      return counts
    }

    const hutCounts = countByName('hut')
    const hutTotal = HUT_REFERENCE.reduce((sum, entry) => sum + entry.count, 0)
    expect(HUT_REFERENCE).toHaveLength(10)
    expect(hutTotal).toBe(35)
    expect(hutCounts.size).toBe(HUT_REFERENCE.length)
    for (const entry of HUT_REFERENCE) {
      expect(hutCounts.get(entry.name), `hut:${entry.name}`).toBe(entry.count)
    }

    const villageCounts = countByName('village')
    const villageTotal = VILLAGE_REFERENCE.reduce((sum, entry) => sum + entry.count, 0)
    expect(VILLAGE_REFERENCE).toHaveLength(8)
    expect(villageTotal).toBe(20)
    expect(villageCounts.size).toBe(VILLAGE_REFERENCE.length)
    for (const entry of VILLAGE_REFERENCE) {
      expect(villageCounts.get(entry.name), `village:${entry.name}`).toBe(entry.count)
    }
  })

  it('keeps HutItem and VillageItem descriptions null in live games', () => {
    const state = createGame({ name: 'hv-null', numOfPlayers: 2, seed: 'hv-null-seed' })
    expect(state.items.filter((item) => item.kind === 'hut').every((item) => item.description === null)).toBe(true)
    expect(state.items.filter((item) => item.kind === 'village').every((item) => item.description === null)).toBe(true)
  })

  it('has unique non-empty names, descriptions, positive counts and print order', () => {
    for (const [label, list] of [
      ['HUT_REFERENCE', HUT_REFERENCE],
      ['VILLAGE_REFERENCE', VILLAGE_REFERENCE],
    ] as const) {
      const names = new Set<string>()
      for (const entry of list) {
        expect(entry.name, label).toBe(entry.name.trim())
        expect(entry.name.length, label).toBeGreaterThan(0)
        expect(names.has(entry.name), `${label}: ${entry.name}`).toBe(false)
        names.add(entry.name)

        expect(entry.description, `${label}: ${entry.name}`).toBe(entry.description.trim())
        expect(entry.description.length, `${label}: ${entry.name}`).toBeGreaterThan(0)
        expect(entry.count, `${label}: ${entry.name}`).toBeGreaterThanOrEqual(1)
      }
    }

    expect(HUT_REFERENCE[0]?.name).toBe('City-state')
    expect(HUT_REFERENCE[HUT_REFERENCE.length - 1]?.name).toBe('Wheat')
    expect(VILLAGE_REFERENCE[0]?.name).toBe('City-state')
    expect(VILLAGE_REFERENCE[VILLAGE_REFERENCE.length - 1]?.name).toBe('Wealth')
  })

  it('matches itemImage() and exists in packages/web/public/items', () => {
    const state = createGame({ name: 'hv-img', numOfPlayers: 2, seed: 'hv-img-seed' })
    for (const [kind, list] of [
      ['hut', HUT_REFERENCE],
      ['village', VILLAGE_REFERENCE],
    ] as const) {
      for (const entry of list) {
        const live = state.items.find((item) => item.kind === kind && item.name === entry.name)
        expect(live, `${kind}:${entry.name}`).toBeDefined()
        expect(entry.image, `${kind}:${entry.name}`).toBe(live ? itemImage(live) : null)
        expect(entry.image.endsWith('.png'), entry.name).toBe(true)
        expect(entry.image, entry.name).not.toContain(' ')
        expect(existsSync(`${WEB_PUBLIC_ITEMS}${entry.image}`), `missing ${entry.image}`).toBe(true)
      }
    }
  })
})

describe('CITY_STATE_REFERENCE', () => {
  it('lists all 5 city-states matching createGame, itemImage() and existing artwork', () => {
    const state = createGame({ name: 'cs-ref', numOfPlayers: 2, seed: 'cs-ref-seed' })
    const liveCityStates = state.items.filter((item) => item.kind === 'citystate')
    expect(CITY_STATE_REFERENCE).toHaveLength(5)
    expect(liveCityStates).toHaveLength(5)

    expect(CITY_STATE_REFERENCE[0]).toEqual({ name: '3 Trades.', image: 'cs1.png' })
    expect(CITY_STATE_REFERENCE[4]?.image).toBe('cs5.png')

    const images = new Set<string>()
    for (const entry of CITY_STATE_REFERENCE) {
      const live = liveCityStates.find((item) => item.name === entry.name)
      expect(live, entry.name).toBeDefined()
      expect(entry.image, entry.name).toBe(live ? itemImage(live) : null)
      expect(entry.name.trim().length).toBeGreaterThan(0)
      expect(images.has(entry.image)).toBe(false)
      images.add(entry.image)
      expect(existsSync(`${WEB_PUBLIC_ITEMS}${entry.image}`), `missing ${entry.image}`).toBe(true)
    }
  })
})
