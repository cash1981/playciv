/**
 * The resource, trade and culture icons printed on the map squares.
 *
 * Like the terrain, they live only in the tile images, so `data/tile-icons.json`
 * records them by hand: the four resources (wheat, silk, incense, iron), the trade
 * icons and the culture icon of a natural wonder (base rules p. 7). Production is not
 * here: it comes from the terrain and the building table. Coin icons are read tile by
 * tile: the sixteen civilization tiles have been read (Aztec, Germany, Japan and Spain
 * hold one each) and the exploration tiles have not. A tile without a `coin` entry may
 * still hold one, which the Terrain counter in the Coins panel takes by hand.
 *
 * The squares are in the printed orientation and the lookup undoes the rotation, the
 * same as `terrain.ts`. A tile with no entry has not been read, so its squares are
 * unknown, which is not the same as having no icons.
 */

import tileIcons from '../data/tile-icons.json' with { type: 'json' }

import { mapTop } from './board.js'
import type { Board } from './board.js'
import { tileSquareAt } from './terrain.js'

export const RESOURCE_KINDS = ['wheat', 'silk', 'incense', 'iron'] as const

export type ResourceKind = (typeof RESOURCE_KINDS)[number]

interface IconEntry {
  readonly row: number
  readonly column: number
  readonly resource?: ResourceKind
  readonly culture?: number
  readonly trade?: number
  /** A printed coin icon (1 coin). */
  readonly coin?: number
  /** A hut or village icon (issue #364). */
  readonly token?: 'hut' | 'village'
}

interface RelicEntry {
  readonly row: number
  readonly column: number
  /** The board asset id of the relic marker printed on this square. */
  readonly relic: string
}

const ICON_DATA = tileIcons as unknown as {
  readonly tiles: Readonly<Record<string, readonly IconEntry[]>>
  readonly relics: Readonly<Record<string, RelicEntry>>
}

const TILE_ICONS = ICON_DATA.tiles
const TILE_RELICS = ICON_DATA.relics

/** What one square holds. */
export interface SquareIcons {
  /** The resource icon, when the square has one. A square holds at most one. */
  readonly resource: ResourceKind | undefined
  /** Culture icons: 1 on a natural wonder, 0 elsewhere. */
  readonly culture: number
  /** Trade icons printed on the square: 1 or 0 in the data read so far. */
  readonly trade: number
  /** Printed coin icons: 1 or 0. Only the tiles whose coins have been read are in the data. */
  readonly coin: number
}

/** The title-case name of a resource: "Wheat", as the log and the buttons say it. */
export const resourceName = (resource: ResourceKind): string => resource.charAt(0).toUpperCase() + resource.slice(1)

/**
 * The icons of the map square under board point (x, y). `null` when the point is not
 * on the map, there is no tile under it, or the tile's icons have not been read.
 */
export function squareIconsAt(board: Board, x: number, y: number): SquareIcons | null {
  const square = tileSquareAt(board, x, y)
  if (square === null) return null
  const entries = TILE_ICONS[square.assetId]
  if (entries === undefined) return null
  const here = entries.filter((entry) => entry.row === square.row && entry.column === square.column)
  return {
    resource: here.find((entry) => entry.resource !== undefined)?.resource,
    culture: here.reduce((total, entry) => total + (entry.culture ?? 0), 0),
    trade: here.reduce((total, entry) => total + (entry.trade ?? 0), 0),
    coin: here.reduce((total, entry) => total + (entry.coin ?? 0), 0),
  }
}

/** The icons of a map square given as column and row, as `squareIconsAt`. */
export const squareIconsOfCell = (board: Board, cell: { readonly column: number; readonly row: number }): SquareIcons | null =>
  squareIconsAt(
    board,
    (cell.column + 0.5) * board.squareSize,
    mapTop(board) + (cell.row + 0.5) * board.squareSize,
  )

/** A hut, village or relic printed on a tile square, in the printed orientation. */
export interface TileTokenSquare {
  readonly row: number
  readonly column: number
  /** The board asset id of the marker laid on the square: `resources/hut`, `resources/village` or a `relics/` one. */
  readonly assetId: string
}

const TOKEN_ASSETS = { hut: 'resources/hut', village: 'resources/village' } as const

/** The hut, village and relic squares of a tile asset, top row first. Empty when the tile has none or has not been read. */
export function tileTokenSquares(assetId: string): readonly TileTokenSquare[] {
  const printed = (TILE_ICONS[assetId] ?? []).flatMap((entry) =>
    entry.token === undefined ? [] : [{ row: entry.row, column: entry.column, assetId: TOKEN_ASSETS[entry.token] }],
  )
  const relic = TILE_RELICS[assetId]
  return relic === undefined ? printed : [...printed, { row: relic.row, column: relic.column, assetId: relic.relic }]
}

/** Whether a relic is printed on the tile (the "No Relics" house rule leaves those out of the deck). */
export const tileHasRelic = (assetId: string): boolean => TILE_RELICS[assetId] !== undefined
