/**
 * What a city can gather from the map for its action: culture for Devote to the Arts
 * and a resource for Harvest (base rules pp. 17 and 18, and "Scout Gathering" on p. 26).
 *
 * Read from the board only, never stored, so every view agrees and a move of a piece
 * is seen at once. The icons come from `tile-icons.json` (read by eye from the tile
 * images), from the building table, and from the culture on wonder and Great Person
 * markers (`wonder-data.ts`, `great-person-data.ts`). The player's social policy
 * Urban Development adds culture to a city with two different buildings or wonders in its
 * outskirts. A scout gathers for the city it was sent to in the Start of Turn, else for the
 * capital (`scoutDestinationsOf`); without a capital on the map it is offered to every city.
 *
 * Pure: the phase and the supply of tokens are decided by the caller, not here.
 */

import { cityStateHolderColour, mapCellOf } from './blockade.js'
import type { Cell, CityFootprintView } from './blockade.js'
import { isMapCell } from './board.js'
import { capitalOf, gathersForCity, ownCityCentreKeys, scoutDestinationsOf } from './sot.js'
import type { BoardPiece } from './board.js'
import { squareLabel } from './build-options.js'
import { buildingDataOf, buildingNameOf } from './building-data.js'
import { CITY_STATE_ICONS } from './city-state.js'
import { greatPersonCultureOf } from './great-person-data.js'
import type { GameState, Playerhand } from './state.js'
import { RESOURCE_KINDS, resourceName, squareIconsOfCell } from './tile-icons.js'
import type { ResourceKind } from './tile-icons.js'
import { wonderCultureOf } from './wonder-data.js'

/** The social policy that adds culture to a Devote to the Arts. Its card is `Urban Development` on the sheet. */
const URBAN_DEVELOPMENT = 'Urban Development'
/** What Urban Development adds to a city that has the buildings it asks for. */
const URBAN_DEVELOPMENT_CULTURE = 2
export const URBAN_DEVELOPMENT_PRODUCTION = 3
/** How many different buildings or wonders in the outskirts Urban Development asks for. */
export const URBAN_DEVELOPMENT_TILES = 2
/** The civilization whose cities produce 1 extra culture for each square with a resource in the outskirts when devoted. */
const INDIANS = 'Indians'

const sameCell = (a: Cell, b: Cell): boolean => a.column === b.column && a.row === b.row

/** One line of the sum a Devote to the Arts adds up. */
export interface CultureShare {
  /** For example "The city itself", "Temple at B3" or "Culture icon at C4". */
  readonly label: string
  readonly amount: number
}

/** A scout of the player's on a map square that gives culture, a resource or both. */
export interface ScoutSquare {
  readonly pieceId: string
  /** For example "E5". */
  readonly square: string
  /** What gives the culture: a building's or wonder's name, a Great Person's type, or "Culture icon". */
  readonly source: string
  readonly culture: number
  readonly resource: ResourceKind | null
}

export interface DevoteGathering {
  /** The city and its outskirts, with no scout sent: the sum of `parts`. */
  readonly culture: number
  readonly parts: readonly CultureShare[]
  /** What is not counted, in plain sentences. */
  readonly notes: readonly string[]
  /** The scouts whose square has culture, as the player may send any of them to this city. */
  readonly scouts: readonly ScoutSquare[]
}

export interface HarvestChoiceView {
  readonly resource: ResourceKind
  /** For example "Wheat at C4 and D5" or "Wheat under a scout at E5". */
  readonly label: string
  /** The scout whose square it is; `null` for a resource in the outskirts. */
  readonly scoutPieceId: string | null
  /** The squares whose icon this choice would harvest: one of them is used up. */
  readonly squares: readonly string[]
  /** Whether it can be taken: the market has a token, and in the city's options an icon is left this turn. */
  readonly available: boolean
  /** Why not, when it is not available. */
  readonly unavailableReason: string | null
}

export interface HarvestGathering {
  readonly choices: readonly HarvestChoiceView[]
  readonly notes: readonly string[]
}

export interface CityGathering {
  readonly devote: DevoteGathering
  readonly harvest: HarvestGathering
}

interface SquareReading {
  readonly cell: Cell
  readonly label: string
  /** What stands on it and replaces its culture icons. */
  readonly covered: 'building' | 'wonder' | 'great person' | 'city-state' | null
  /** What gives `culture`: the name of the building or wonder, the type of Great Person, or "Culture icon". */
  readonly source: string
  /** Culture the square gives to a city that is not blockaded in it. */
  readonly culture: number
  /** The building or wonder tile on it, which Urban Development counts; `null` when there is none. */
  readonly tile: { readonly assetId: string; readonly name: string } | null
  /** A single resource icon can offer several kinds, but still counts as one square. */
  readonly resources: readonly ResourceKind[]
  /** The resource that is printed on the square but covered, so it cannot be harvested. */
  readonly coveredResource: ResourceKind | null
  /** Whether the icons of the tile have been read. A square that something stands on is known either way. */
  readonly known: boolean
}

/** The culture on a building, wonder or Great Person marker; 0 for an asset the tables do not know. */
function cultureOfPiece(piece: BoardPiece): number {
  if (piece.category === 'building') return buildingDataOf(piece.assetId)?.culture ?? 0
  if (piece.category === 'wonder') return wonderCultureOf(piece.assetId) ?? 0
  return greatPersonCultureOf(piece.assetId) ?? 0
}

/** "Temple", "The Louvre" or "Artist": the name a line of the sum gives its source. */
const nameOfPiece = (piece: BoardPiece): string =>
  piece.category === 'building' ? (buildingNameOf(piece.assetId) ?? piece.label) : piece.label

/**
 * What a map square gives: the culture of the building, wonder or Great Person that stands
 * on it (which replaces the icons printed there), else a natural wonder's icon, plus any
 * resource.
 */
function readSquare(state: GameState, cell: Cell, marker: BoardPiece | undefined): SquareReading {
  const { board } = state
  const label = squareLabel(cell)
  if (marker !== undefined) {
    const icons = CITY_STATE_ICONS[marker.assetId]
    return {
      cell, label, covered: 'city-state', source: marker.label, culture: icons?.culture ?? 0, tile: null,
      resources: icons?.resourceChoice ? RESOURCE_KINDS : [], coveredResource: null, known: true,
    }
  }
  const here = board.pieces.filter((piece) => {
    if (
      piece.category !== 'building' &&
      piece.category !== 'wonder' &&
      piece.category !== 'greatperson' &&
      piece.category !== 'disaster'
    ) {
      return false
    }
    const at = mapCellOf(board, piece)
    return at !== null && sameCell(at, cell)
  })
  const icons = squareIconsOfCell(board, cell)
  const printed = icons?.resource ?? null
  // Anything on the square covers its resource, for the city and for a scout alike
  const resources = here.length === 0 && printed !== null ? [printed] : []
  const coveredResource = here.length > 0 ? printed : null

  const standing = here.filter((piece) => piece.category !== 'disaster')
  if (standing.length > 0) {
    // One piece to a square; should old data hold two, the one that gives most culture is read
    const best = standing.reduce((top, candidate) => (cultureOfPiece(candidate) > cultureOfPiece(top) ? candidate : top))
    const tilePiece = best.category === 'greatperson' ? undefined : best
    return {
      cell,
      label,
      covered: best.category === 'building' ? 'building' : best.category === 'wonder' ? 'wonder' : 'great person',
      source: nameOfPiece(best),
      culture: cultureOfPiece(best),
      tile: tilePiece === undefined ? null : { assetId: tilePiece.assetId, name: nameOfPiece(tilePiece) },
      resources,
      coveredResource,
      known: true,
    }
  }
  // A disaster token alone covers the square's art, and with it the culture icon (the human's ruling)
  const culture = here.length > 0 ? 0 : (icons?.culture ?? 0)
  return { cell, label, covered: null, source: 'Culture icon', culture, tile: null, resources, coveredResource, known: icons !== null }
}

/** "Temple", "The Louvre", "Artist (Great Person)" or "Culture icon": what a line of the sum names as the source. */
const sourceLabel = (reading: SquareReading): string =>
  reading.covered === 'great person' ? `${reading.source} (Great Person)` : reading.source

const listSquares = (squares: readonly string[]): string =>
  squares.length <= 1 ? squares.join('') : `${squares.slice(0, -1).join(', ')} and ${squares.at(-1) ?? ''}`

/** Whether Urban Development is in effect for a player: revealed, and not switched off by Anarchy (human). */
export const hasUrbanDevelopment = (player: Playerhand): boolean =>
  player.government !== 'Anarchy' && player.socialPolicies.some((policy) => policy.name === URBAN_DEVELOPMENT && !policy.hidden)

/**
 * The different buildings and wonders Urban Development counts for a city, by asset id: those in its outskirts, on a
 * square it uses. A blockaded square and one a scout sends to another city are not used.
 */
export function urbanTilesOf(state: GameState, player: Playerhand, footprint: CityFootprintView): ReadonlyMap<string, string> {
  const elsewhere = scoutDestinationsOf(state, player).filter((assignment) => assignment.cityPieceId !== footprint.piece.id)
  const tiles = new Map<string, string>()
  for (const cell of footprint.outskirts) {
    if (!isMapCell(state.board, cell.column, cell.row) || footprint.hasEnemyFigureAt(cell)) continue
    if (elsewhere.some((assignment) => sameCell(assignment, cell))) continue
    const { tile } = readSquare(state, cell, undefined)
    if (tile !== null) tiles.set(tile.assetId, tile.name)
  }
  return tiles
}

/**
 * What one of the player's cities can gather. Outskirts squares that an enemy figure
 * stands in give nothing (base rules p. 27); a scout gathers from its own square even if
 * it is blockaded, so a scout's square is read with no blockade. A scout inside this
 * city's own outskirts adds nothing, as the square is already counted.
 *
 * Urban Development (a social policy the player has revealed; a chosen one that is still hidden does not count, nor does any policy under Anarchy) adds 2 culture
 * when two different buildings or wonders stand in the outskirts: two of the same building
 * count once, a Great Person is not a building, and a blockaded square is not used by the
 * city, so it does not count.
 */
export function cityGatheringOf(state: GameState, player: Playerhand, footprint: CityFootprintView): CityGathering {
  const { board } = state
  const isMetropolis = footprint.piece.assetId.includes('metropolis')
  const capital = capitalOf(state, player)
  const isCapital = capital?.id === footprint.piece.id
  const colour = player.color?.toLowerCase()
  // A city-state replaces the terrain. Even a scout standing on it must not read the tile underneath.
  const cityStates = new Map<string, BoardPiece>()
  const held: Cell[] = []
  for (const piece of board.pieces) {
    if (piece.category !== 'citystate') continue
    const cell = mapCellOf(board, piece)
    if (cell === null) continue
    cityStates.set(squareLabel(cell), piece)
    // Held markers are extra outskirts of the capital (W&W p. 9), including ones held by scouts.
    if (isCapital && colour !== undefined && cityStateHolderColour(state, piece) === colour) held.push(cell)
  }
  const outskirts = footprint.outskirts.filter((cell) => isMapCell(board, cell.column, cell.row) && !cityStates.has(squareLabel(cell)))
  outskirts.push(...held)
  const own = [...footprint.centers, ...outskirts]

  const parts: CultureShare[] = [{ label: isMetropolis ? 'The metropolis itself' : 'The city itself', amount: isMetropolis ? 2 : 1 }]
  const notes: string[] = []
  const blockadedWithIcons: string[] = []
  const resourceSquares: string[] = []
  const unknown: string[] = []
  const coveredResources: string[] = []
  const found = new Map<ResourceKind, string[]>()
  const foundSquares = new Map<ResourceKind, string[]>()
  const sentTo = new Map(scoutDestinationsOf(state, player).map((assignment) => [assignment.scoutPieceId, assignment]))
  const sentAway: string[] = []
  const sentAwayBy = new Set<string>()

  for (const cell of outskirts) {
    const reading = readSquare(state, cell, cityStates.get(squareLabel(cell)))
    // A scout on the square sends it to another city: it leaves this one (base rules p. 26)
    const leaves = [...sentTo.values()].some((assignment) => sameCell(assignment, cell) && assignment.cityPieceId !== footprint.piece.id)
    if (leaves) {
      sentAway.push(reading.label)
      const sender = board.pieces.find((piece) => [...sentTo.values()].some((assignment) => sameCell(assignment, cell) && assignment.scoutPieceId === piece.id))
      sentAwayBy.add(sender?.assetId.endsWith('army') === true ? 'an army' : 'a scout')
      continue
    }
    const blockaded = footprint.hasEnemyFigureAt(cell)
    if (blockaded) {
      if (reading.culture > 0 || reading.resources.length > 0) blockadedWithIcons.push(reading.label)
      continue
    }
    if (!reading.known) unknown.push(reading.label)
    if (reading.culture > 0) parts.push({ label: `${sourceLabel(reading)} at ${reading.label}`, amount: reading.culture })
    if (reading.coveredResource !== null) coveredResources.push(`${resourceName(reading.coveredResource)} at ${reading.label}`)
    if (reading.resources.length > 0) resourceSquares.push(reading.label)
    for (const resource of reading.resources) {
      const square = reading.covered === 'city-state' ? `${reading.label} (${reading.source})` : reading.label
      found.set(resource, [...(found.get(resource) ?? []), square])
      foundSquares.set(resource, [...(foundSquares.get(resource) ?? []), reading.label])
    }
  }

  const blockadeNote =
    blockadedWithIcons.length === 0
      ? null
      : `${listSquares(blockadedWithIcons)} ${blockadedWithIcons.length === 1 ? 'is blockaded and gives' : 'are blockaded and give'} nothing.`
  if (blockadeNote !== null) notes.push(blockadeNote)
  const sentAwayNote =
    sentAway.length === 0
      ? null
      : `${listSquares(sentAway)} ${sentAway.length === 1 ? 'is' : 'are'} sent to another city by ${[...sentAwayBy].sort().join(' and ')} and give${sentAway.length === 1 ? 's' : ''} nothing here.`
  if (sentAwayNote !== null) notes.push(sentAwayNote)
  if (unknown.length > 0) {
    notes.push(`The icons of ${listSquares(unknown)} are not in the map data and count as none.`)
  }
  if (player.civilization?.name === INDIANS && resourceSquares.length > 0) {
    parts.push({ label: `Indians: resources at ${listSquares(resourceSquares)}`, amount: resourceSquares.length })
  }
  if (hasUrbanDevelopment(player)) {
    const urbanTiles = urbanTilesOf(state, player, footprint)
    if (urbanTiles.size >= URBAN_DEVELOPMENT_TILES) {
      parts.push({ label: `${URBAN_DEVELOPMENT} (${listSquares([...urbanTiles.values()])})`, amount: URBAN_DEVELOPMENT_CULTURE })
    } else {
      notes.push(
        `${URBAN_DEVELOPMENT} needs ${URBAN_DEVELOPMENT_TILES} different buildings or wonders in the outskirts, and this city has ${urbanTiles.size === 0 ? 'none' : 'one'}.`,
      )
    }
  }
  notes.push('Culture from other civilization, government, tech and card effects is not counted.')

  const scouts: ScoutSquare[] = []
  const scoutChoices: HarvestChoiceView[] = []
  // A scout gathers for the city it was sent to in the Start of Turn, and for the capital when it was
  // not sent (base rules p. 26). Without a capital on the map it is offered to every city. With
  // one, a scout `scoutDestinationsOf` gives no city (a second scout on a square, or one on a
  // city centre) sends nothing. A scout on a centre of the player's own city never gathers (human, #319).
  const hasCapital = capital !== undefined
  const centres = ownCityCentreKeys(state, player)
  let sentHere = false
  let defaultHere = false
  let unsent = false
  let armySent = false
  for (const piece of board.pieces) {
    if (!gathersForCity(player, piece)) continue
    const destination = sentTo.get(piece.id)
    if (destination !== undefined && destination.cityPieceId !== footprint.piece.id) continue
    // An English army gathers only where it was sent: it never goes to the capital or to every city on its own
    const army = piece.assetId.endsWith('army')
    if (destination === undefined && (hasCapital || army)) continue
    if (army) armySent = true
    const cell = mapCellOf(board, piece)
    if (cell === null || own.some((mine) => sameCell(mine, cell)) || centres.has(`${cell.column}:${cell.row}`)) continue
    if (destination === undefined) unsent = true
    else if (destination.chosen) sentHere = true
    else defaultHere = true
    const marker = cityStates.get(squareLabel(cell))
    if (marker !== undefined && (colour === undefined || cityStateHolderColour(state, marker) !== colour)) continue
    const reading = readSquare(state, cell, marker)
    if (reading.culture > 0) scouts.push({
        pieceId: piece.id,
        square: reading.label,
        source: sourceLabel(reading),
        culture: reading.culture,
        resource: reading.resources[0] ?? null,
      })
    for (const resource of reading.resources) {
      scoutChoices.push({
        resource,
        label: `${resourceName(resource)} under ${army ? 'an army' : 'a scout'} at ${reading.label}${marker ? ` (${marker.label})` : ''}`,
        scoutPieceId: piece.id,
        squares: [reading.label],
        available: true,
        unavailableReason: null,
      })
    }
  }
  const scoutNotes: string[] = []
  if (sentHere || defaultHere || unsent) scoutNotes.push('A scout gathers from the turn after it was placed.')
  if (sentHere) scoutNotes.push('A scout you sent to this city in the Start of Turn gathers here and for no other city.')
  if (defaultHere) {
    scoutNotes.push('A scout you did not send anywhere gathers for your capital and for no other city. Send it to another city in the Start of Turn to change that.')
  }
  if (unsent) {
    scoutNotes.push('Your capital is not marked on the map, so a scout you did not send is offered to every city. Send it to a city in the Start of Turn so the game tracks it.')
  }
  if (armySent) scoutNotes.push('An English army gathers like a scout, but only for the city you sent it to.')
  if (scouts.length > 0) notes.push(...scoutNotes)

  const choices: HarvestChoiceView[] = [
    ...RESOURCE_KINDS.flatMap((resource): HarvestChoiceView[] => {
      const squares = found.get(resource)
      if (squares === undefined) return []
      return [
        {
          resource,
          label: `${resourceName(resource)} at ${listSquares(squares)}`,
          scoutPieceId: null,
          squares: foundSquares.get(resource) ?? [],
          available: true,
          unavailableReason: null,
        },
      ]
    }),
    ...scoutChoices,
  ]

  const harvestNotes: string[] = []
  if (scoutChoices.length > 0) harvestNotes.push(...scoutNotes)
  if (blockadeNote !== null) harvestNotes.push(blockadeNote)
  if (sentAwayNote !== null) harvestNotes.push(sentAwayNote)
  if (unknown.length > 0) harvestNotes.push(`The icons of ${listSquares(unknown)} are not in the map data, so a resource there is not listed.`)
  if (coveredResources.length > 0) {
    harvestNotes.push(`${listSquares(coveredResources)} ${coveredResources.length === 1 ? 'is' : 'are'} covered by a building, wonder, Great Person or disaster token and cannot be harvested.`)
  }
  harvestNotes.push('A resource icon is harvested once a turn, also not by two cities. Only an extra action (Ada Lovelace, Supply Drop) or Angkor Wat takes one again.')

  return {
    devote: {
      culture: parts.reduce((total, part) => total + part.amount, 0),
      parts,
      notes,
      scouts,
    },
    harvest: { choices, notes: harvestNotes },
  }
}
