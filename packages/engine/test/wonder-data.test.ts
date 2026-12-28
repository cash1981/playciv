/**
 * The wonder cost table derived from `src/data/wonders.ts`: every wonder has a
 * row, nine per era, tech discounts match the cards (with Angkor Wat at 15 with
 * Theology), and every row has board art to move.
 */

import { describe, expect, it } from 'vitest'

import { BOARD_ASSETS, wonderAssetId } from '../src/board.js'
import { WONDERS } from '../src/data/wonders.js'
import {
  WONDERS_PER_ERA,
  WONDER_ASSET_IDS,
  WONDER_CULTURE,
  WONDER_DATA,
  WONDER_ERAS,
  wonderCostFor,
  wonderCultureOf,
  wonderDataOf,
} from '../src/wonder-data.js'

describe('the wonder cost table', () => {
  it('has a row for every wonder in WONDERS, and nothing else', () => {
    expect(WONDERS).toHaveLength(27)
    expect([...WONDER_ASSET_IDS].sort()).toEqual(WONDERS.map((entry) => wonderAssetId(entry.name)).sort())
  })

  it('matches the cost, era and discount defined in WONDERS', () => {
    for (const entry of WONDERS) {
      const assetId = wonderAssetId(entry.name)
      const data = wonderDataOf(assetId)
      expect(data, entry.name).toBeDefined()
      expect(data?.era, entry.name).toBe(entry.type)
      expect(data?.cost, entry.name).toBe(entry.cost)
      expect(data?.discount, entry.name).toEqual(entry.discount)
    }
    expect(wonderDataOf('wonders/angkorwat')?.discount).toEqual({ tech: 'Theology', cost: 15 })
  })

  it('has the discount of every wonder a tech card on the tech sheet names, with its price', () => {
    // The tech reference sheet (public/help/Civ_Tech_FF-WW.-2.jpg): the wonder a tech unlocks and what it then costs.
    // The Great Lighthouse, Leonardo's Workshop, Notre-Dame, the Internet and the Pentagon are on no tech card
    // there; their discounts are stored directly in `src/data/wonders.ts`.
    // Not Philosophy → Angkor Wat: that is from later rules, and Theology discounts it here (human)
    const techCards: Readonly<Record<string, readonly [string, number]>> = {
      'Animal Husbandry': ['wonders/hanginggardens', 10],
      'Code of Laws': ['wonders/oracle', 10],
      Currency: ['wonders/chichenitza', 10],
      Masonry: ['wonders/greatwall', 10],
      Metalworking: ['wonders/colossus', 10],
      Pottery: ['wonders/pyramids', 10],
      Chivalry: ['wonders/tajmahal', 15],
      Construction: ['wonders/porcelaintower', 15],
      Engineering: ['wonders/panamacanal', 20],
      Irrigation: ['wonders/machupichu', 15],
      Monarchy: ['wonders/himejisamuraicastle', 15],
      'Printing Press': ['wonders/louvre', 15],
      Banking: ['wonders/bigben', 20],
      Communism: ['wonders/kremlin', 20],
      'Metal Casting': ['wonders/statueofliberty', 20],
      'Mass Media': ['wonders/cristoredentor', 15],
    }
    for (const [tech, [assetId, cost]] of Object.entries(techCards)) {
      expect(wonderDataOf(assetId)?.discount, tech).toEqual({ tech, cost })
    }
    const angkor = wonderDataOf('wonders/angkorwat')
    expect(angkor === undefined ? undefined : wonderCostFor(angkor, new Set(['Theology']))).toBe(15)
    expect(angkor === undefined ? undefined : wonderCostFor(angkor, new Set(['Philosophy']))).toBe(20)
  })

  it('has nine wonders per era', () => {
    for (const name of WONDER_ERAS) {
      expect(Object.values(WONDER_DATA).filter((data) => data.era === name)).toHaveLength(9)
    }
    expect(WONDERS_PER_ERA).toBe(4)
  })

  it('has board art for every wonder, so it can be moved onto the map', () => {
    const ids = new Set(BOARD_ASSETS.map((asset) => asset.id))
    for (const assetId of WONDER_ASSET_IDS) expect(ids.has(assetId), assetId).toBe(true)
  })

  it('a discount is always cheaper, and the tech makes the player pay it', () => {
    for (const [assetId, data] of Object.entries(WONDER_DATA)) {
      if (data.discount === undefined) continue
      expect(data.discount.cost, assetId).toBeLessThan(data.cost)
      expect(wonderCostFor(data, new Set())).toBe(data.cost)
      expect(wonderCostFor(data, new Set([data.discount.tech]))).toBe(data.discount.cost)
    }
  })

  it('knows no wonder under another name, nor one inherited from Object', () => {
    expect(wonderDataOf('wonders/nothing')).toBeUndefined()
    expect(wonderDataOf('toString')).toBeUndefined()
  })

  it('knows the culture on each marker, as read from the 27 images: 1 ancient, 2 medieval, 3 modern', () => {
    const read: Readonly<Record<string, number>> = {
      'wonders/chichenitza': 1,
      'wonders/colossus': 1,
      'wonders/greatlighthouse': 1,
      'wonders/greatwall': 1,
      'wonders/hanginggardens': 1,
      'wonders/oracle': 1,
      'wonders/pyramids': 1,
      'wonders/statueofzeus': 1,
      'wonders/stonehenge': 1,
      'wonders/angkorwat': 2,
      'wonders/brandenburggate': 2,
      'wonders/himejisamuraicastle': 2,
      "wonders/leonardo'sworkshop": 2,
      'wonders/louvre': 2,
      'wonders/machupichu': 2,
      'wonders/notredame': 2,
      'wonders/porcelaintower': 2,
      'wonders/tajmahal': 2,
      'wonders/bigben': 3,
      'wonders/cristoredentor': 3,
      'wonders/internet': 3,
      'wonders/kremlin': 3,
      'wonders/panamacanal': 3,
      'wonders/pentagon': 3,
      'wonders/statueofliberty': 3,
      'wonders/sydneyoperahouse': 3,
      'wonders/unitednations': 3,
    }
    expect(Object.keys(read).sort()).toEqual([...WONDER_ASSET_IDS].sort())
    for (const [assetId, culture] of Object.entries(read)) expect(wonderCultureOf(assetId), assetId).toBe(culture)
    expect(WONDER_CULTURE).toEqual({ Ancient: 1, Medieval: 2, Modern: 3 })
    expect(wonderCultureOf('wonders/nothing')).toBeUndefined()
  })
})
