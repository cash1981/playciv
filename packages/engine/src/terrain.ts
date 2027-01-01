/**
 * Terrain of the map squares, and which buildings belong on which terrain.
 *
 * The terrain is not in any manifest: it lives only in the tile images, so
 * `data/tile-terrain.json` records it by hand, four rows of four names per tile
 * in the printed orientation. A tile on the board may be turned, so the lookup
 * undoes the rotation first.
 *
 * The rulebook table is advisory for manual placement: it only yields a warning
 * and refuses nothing (issue #255). For assisted Build it is binding:
 * `build-options.ts` leaves out every square with the wrong terrain.
 */

import tileTerrain from '../data/tile-terrain.json' with { type: 'json' }

import { TILE_SQUARES, findBoardAsset, isMapCell, mapTop } from './board.js'
import type { Board, BoardAssetCategory, BoardPiece } from './board.js'

export const TERRAINS = ['water', 'grassland', 'forest', 'mountain', 'desert'] as const

export type Terrain = (typeof TERRAINS)[number]

interface TileTerrainFile {
  readonly tiles: Readonly<Record<string, readonly (readonly Terrain[])[]>>
}

const TILE_TERRAIN: TileTerrainFile['tiles'] = (tileTerrain as TileTerrainFile).tiles

/** The 4 x 4 terrain grid of a tile asset in its printed orientation, if it has data. */
export function tileTerrainGrid(assetId: string): readonly (readonly Terrain[])[] | undefined {
  return TILE_TERRAIN[assetId]
}

const isTile = (piece: BoardPiece): boolean => piece.category === 'tile' || piece.category === 'civtile'

/**
 * The terrain of the printed square that ends up at (row, column) of the tile as
 * displayed, with `rotation` degrees clockwise. Turning the tile clockwise moves
 * its left column to the top, so the displayed square comes from:
 *   90:  (last - column, row)    180: (last - row, last - column)    270: (column, last - row)
 */
export function printedSquare(
  row: number,
  column: number,
  rotation: BoardPiece['rotation'],
): readonly [row: number, column: number] {
  const last = TILE_SQUARES - 1
  switch (rotation) {
    case 90:
      return [last - column, row]
    case 180:
      return [last - row, last - column]
    case 270:
      return [column, last - row]
    default:
      return [row, column]
  }
}

/**
 * Where the printed square (row, column) ends up on a tile displayed with `rotation`
 * degrees clockwise: the inverse of `printedSquare`.
 */
export function displayedSquare(
  row: number,
  column: number,
  rotation: BoardPiece['rotation'],
): readonly [row: number, column: number] {
  for (let displayedRow = 0; displayedRow < TILE_SQUARES; displayedRow++) {
    for (let displayedColumn = 0; displayedColumn < TILE_SQUARES; displayedColumn++) {
      const [printedRow, printedColumn] = printedSquare(displayedRow, displayedColumn, rotation)
      if (printedRow === row && printedColumn === column) return [displayedRow, displayedColumn]
    }
  }
  return [row, column]
}

/** A square of a tile asset, by the row and column it has in the printed orientation. */
export interface TileSquare {
  readonly assetId: string
  readonly row: number
  readonly column: number
}

/** The pieces that decide the terrain, in the stacking order. A board is never changed, only replaced, so they are sorted out once. */
interface Ground {
  readonly tiles: readonly BoardPiece[]
  readonly disasters: readonly BoardPiece[]
}

const GROUNDS = new WeakMap<Board, Ground>()

function groundOf(board: Board): Ground {
  const known = GROUNDS.get(board)
  if (known !== undefined) return known
  const ground = { tiles: board.pieces.filter(isTile), disasters: board.pieces.filter((piece) => piece.category === 'disaster') }
  GROUNDS.set(board, ground)
  return ground
}

/** The piece on top among those that match. The list is the stacking order, so it is the last one (no findLast in ES2022). */
function topmost(pieces: readonly BoardPiece[], matches: (piece: BoardPiece) => boolean): BoardPiece | undefined {
  for (let index = pieces.length - 1; index >= 0; index--) {
    const piece = pieces[index]
    if (piece !== undefined && matches(piece)) return piece
  }
  return undefined
}

/**
 * The printed square of the tile under board point (x, y), with the tile's rotation
 * undone. `null` when the point is not on the map or no tile lies under it. When
 * tiles overlap, the topmost one wins. The terrain and the icons of a square are both
 * looked up with this.
 */
export function tileSquareAt(board: Board, x: number, y: number): TileSquare | null {
  const column = Math.floor(x / board.squareSize)
  const row = Math.floor((y - mapTop(board)) / board.squareSize)
  if (!isMapCell(board, column, row)) return null

  const tile = topmost(
    groundOf(board).tiles,
    (piece) =>
      x >= piece.x &&
      x < piece.x + piece.width &&
      y >= piece.y &&
      y < piece.y + piece.height,
  )
  if (tile === undefined) return null

  const [printedRow, printedColumn] = printedSquare(
    Math.floor((y - tile.y) / board.squareSize),
    Math.floor((x - tile.x) / board.squareSize),
    tile.rotation,
  )
  return { assetId: tile.assetId, row: printedRow, column: printedColumn }
}

/**
 * The terrain a disaster token turns the square it lies on into. The token carries the
 * art of that terrain, so it is the terrain from then on, whatever the tile printed.
 */
export const DISASTER_TERRAIN: Readonly<Record<string, Terrain>> = {
  'disasters/drought': 'desert',
  'disasters/forest': 'forest',
  'disasters/grassland': 'grassland',
  'disasters/water': 'water',
}

/** The disaster token that covers the map square under board point (x, y), the topmost when there are several. */
export function disasterAt(board: Board, x: number, y: number): BoardPiece | undefined {
  const column = Math.floor(x / board.squareSize)
  const row = Math.floor((y - mapTop(board)) / board.squareSize)
  if (!isMapCell(board, column, row)) return undefined
  return topmost(
    groundOf(board).disasters,
    (piece) =>
      Math.floor((piece.x + piece.width / 2) / board.squareSize) === column &&
      Math.floor((piece.y + piece.height / 2 - mapTop(board)) / board.squareSize) === row,
  )
}

/**
 * The terrain of the map square under board point (x, y). A disaster token on the
 * square wins over the tile's own terrain. `null` when there is
 * no tile under it, the tile has no data (the tile back), or the point is not
 * on the map: like `squareOf`, a point in the hole or outside a stepped board,
 * where no slot covers it, has no terrain. When tiles overlap, the topmost one wins.
 */
export function terrainAt(board: Board, x: number, y: number): Terrain | null {
  const square = tileSquareAt(board, x, y)
  if (square === null) return null
  const printed = TILE_TERRAIN[square.assetId]?.[square.row]?.[square.column]
  // A token on a square whose tile has no data (a facedown tile) leaves it unknown, as a facedown tile is
  if (printed === undefined) return null
  const disaster = disasterAt(board, x, y)
  return (disaster === undefined ? undefined : DISASTER_TERRAIN[disaster.assetId]) ?? printed
}

const NOT_WATER: readonly Terrain[] = ['grassland', 'forest', 'mountain', 'desert']

/**
 * Where each building may stand, from the "Buildings, terrains allowed" table on
 * p. 16 of the base rulebook. The table has no row for the navy buildings; issue
 * #255 puts Shipyard and Military dock on water with the Harbor. "One per city"
 * is not checked.
 */
export const BUILDING_TERRAIN: Readonly<Record<string, readonly Terrain[]>> = {
  'buildings/harbor': ['water'],
  'buildings/shipyard': ['water'],
  'buildings/militarydock': ['water'],
  'buildings/tradingpost': ['desert'],
  'buildings/workshop': ['mountain'],
  'buildings/ironmine': ['mountain'],
  'buildings/library': ['grassland'],
  'buildings/university': ['grassland'],
  'buildings/granary': ['grassland'],
  'buildings/aqueduct': ['grassland'],
  'buildings/market': NOT_WATER,
  'buildings/bank': NOT_WATER,
  'buildings/temple': NOT_WATER,
  'buildings/cathedral': NOT_WATER,
  'buildings/barracks': NOT_WATER,
  'buildings/academy': NOT_WATER,
}

/**
 * Rules that cover a whole category, so no id list is needed: wonders (p. 17 of
 * the base rulebook) and Great People (p. 18) go on any terrain except water.
 * A building's own entry in `BUILDING_TERRAIN` takes precedence.
 */
export const CATEGORY_TERRAIN: Readonly<Partial<Record<BoardAssetCategory, readonly Terrain[]>>> = {
  wonder: NOT_WATER,
  greatperson: NOT_WATER,
}

export interface TerrainWarning {
  /** The terrain the piece would stand on. */
  readonly terrain: Terrain
  readonly allowed: readonly Terrain[]
  /** A plain sentence, ready to show to a player. */
  readonly message: string
}

export const describeAllowed = (allowed: readonly Terrain[]): string => {
  if (allowed.length === NOT_WATER.length && !allowed.includes('water')) return 'any terrain except water'
  return allowed.join(' or ')
}

const withArticle = (label: string): string => `${/^[aeiou]/i.test(label) ? 'An' : 'A'} ${label}`

/**
 * How the piece is named in the sentence. A wonder's label already reads as a
 * name ("The Pyramids", "Big Ben"), so it takes no article; a building or a Great
 * Person is one of several, so "A Library", "An Academy", "A General".
 */
const nameOf = (category: BoardAssetCategory | undefined, label: string): string =>
  category === 'wonder' ? label : withArticle(label)

/**
 * Whether a building, wonder or Great Person whose centre is at (centreX,
 * centreY) is on terrain its rule does not allow. `null` when it is fine, when
 * the terrain is unknown (a player area and the Wonders area are not map squares),
 * or when the asset has no rule (every other piece).
 */
export function terrainWarning(
  board: Board,
  assetId: string,
  centreX: number,
  centreY: number,
): TerrainWarning | null {
  const asset = findBoardAsset(assetId)
  const allowed = BUILDING_TERRAIN[assetId] ?? (asset === undefined ? undefined : CATEGORY_TERRAIN[asset.category])
  if (allowed === undefined) return null

  const terrain = terrainAt(board, centreX, centreY)
  if (terrain === null || allowed.includes(terrain)) return null

  const label = asset?.label ?? assetId.split('/').at(-1) ?? assetId
  return {
    terrain,
    allowed,
    message: `${nameOf(asset?.category, label)} is meant for ${describeAllowed(allowed)}, but this square is ${terrain}.`,
  }
}
