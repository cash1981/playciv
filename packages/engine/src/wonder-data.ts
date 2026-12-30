/**
 * What each wonder costs to produce and which era it belongs to, keyed by its board
 * asset id (`wonderAssetId`).
 *
 * Base rules p. 17: "The corresponding wonder card lists the production cost of the
 * wonder, along with a discounted cost that is available if the player knows the
 * specific tech listed on the wonder." The numbers and eras are derived from
 * `src/data/wonders.ts` (including Angkor Wat's corrected 15-hammer Theology
 * discount).
 *
 * The abilities are not here: building a wonder places it and names its owner, nothing
 * more (`build-options.ts`). Build checks the cost against the city's production and
 * rushes the rest with trade, as for a building.
 */

import { wonderAssetId } from './board.js'
import { WONDERS } from './data/wonders.js'
import type { WonderDiscount, WonderEra } from './data/wonders.js'

export type { WonderEra }

/** The eras in the order the wonder deck is drawn: all the ancient wonders of a game first, then the medieval, then the modern. */
export const WONDER_ERAS: readonly WonderEra[] = ['Ancient', 'Medieval', 'Modern']

/** A game has four wonders of each era (setup, and again whenever a wonder is built and the next one is drawn into the market). */
export const WONDERS_PER_ERA = 4

export interface WonderData {
  readonly era: WonderEra
  /** Production needed without the tech. */
  readonly cost: number
  /** The cheaper price for a player who knows `tech`; absent when the wonder has none. */
  readonly discount?: WonderDiscount
}

export const WONDER_DATA: Readonly<Record<string, WonderData>> = Object.fromEntries(
  WONDERS.map((entry): readonly [string, WonderData] => [
    wonderAssetId(entry.name),
    entry.discount === undefined
      ? { era: entry.type, cost: entry.cost }
      : { era: entry.type, cost: entry.cost, discount: entry.discount },
  ]),
)

/** How many wonder cards the deck holds of each era: the nine of each era. */
export const WONDERS_IN_ERA: Readonly<Record<WonderEra, number>> = {
  Ancient: Object.values(WONDER_DATA).filter((data) => data.era === 'Ancient').length,
  Medieval: Object.values(WONDER_DATA).filter((data) => data.era === 'Medieval').length,
  Modern: Object.values(WONDER_DATA).filter((data) => data.era === 'Modern').length,
}

/**
 * The culture icons printed on a wonder's marker, by era: one on an ancient wonder, two on
 * a medieval one and three on a modern one. Read by eye from the 27 marker images (the
 * icons are not in the data table); the era rule holds for every one of them, and
 * `wonder-data.test.ts` lists each wonder's count. The marker gives them to the city whose
 * outskirts it stands in when that city is devoted to the arts, also when the wonder is
 * obsolete (base rules p. 27).
 */
export const WONDER_CULTURE: Readonly<Record<WonderEra, number>> = { Ancient: 1, Medieval: 2, Modern: 3 }

/** The culture on a wonder's marker, or `undefined` when the id is not a wonder in the table. */
export function wonderCultureOf(assetId: string): number | undefined {
  const data = wonderDataOf(assetId)
  return data === undefined ? undefined : WONDER_CULTURE[data.era]
}

/** Every wonder asset id in the table: what a `build` request may name as a wonder. */
export const WONDER_ASSET_IDS: readonly string[] = Object.keys(WONDER_DATA)

/** The data for a wonder asset id, or `undefined` when the id is not a wonder in the table. */
export function wonderDataOf(assetId: string): WonderData | undefined {
  return Object.hasOwn(WONDER_DATA, assetId) ? WONDER_DATA[assetId] : undefined
}

/**
 * What the wonder costs this player: the discounted price when they know the tech
 * (`known` is the set of their revealed techs), else the printed cost.
 */
export function wonderCostFor(data: WonderData, known: ReadonlySet<string>): number {
  return data.discount !== undefined && known.has(data.discount.tech) ? data.discount.cost : data.cost
}
