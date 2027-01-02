/**
 * The blockade rule (issue #241), derived from the board rather than stored.
 *
 * Base rulebook p. 27: "A square in a city's outskirts that contains one or
 * more enemy figures (either scouts or armies) does not generate production,
 * trade, culture, coins, or resources for the city's owner. A square may be
 * blockaded even if it contains a building or a great person." The official
 * FAQ adds that a Great Person card cannot use its ability while every token
 * of its type is blockaded. Wonders follow the same rule (p. 27: the ability
 * on the card cannot be used and the marker's culture cannot be collected
 * while an enemy figure is in its square). FAQ 2.0 p. 4: the coin tokens on
 * the Panama Canal stay on the card but are not counted while it is blockaded.
 *
 * Nothing here is saved in the game state, so undo, redo, time travel and old
 * games follow the board by themselves. Only a piece on a map square can be
 * blockaded, so the shared Wonders area never is.
 */

import type { Board, BoardPiece } from './board.js'
import { applyChange, mapTop, isMapCell, whiteFigureCivilization } from './board.js'
import type { GameState, Playerhand } from './state.js'

/** Public ownership information needed to derive blockades from either the state or a player view. */
export interface BlockadeScene {
  readonly board: Board
  readonly players: readonly Pick<Playerhand, 'playerId' | 'color' | 'civilization'>[]
}

/** The five player colours a city or figure piece can come in, matching `PLAYER_COLORS`. */
const PIECE_COLORS = ['blue', 'green', 'purple', 'red', 'yellow'] as const

/**
 * A city or figure piece's colour, lower case, read off its asset id: for
 * example "cities/redcity2" or "figures/redarmy" belong to Red. `undefined`
 * for the white figures and for pieces that have no colour in the artwork
 * (buildings, great persons, city-states).
 */
export function pieceColorOf(piece: BoardPiece): string | undefined {
  const base = piece.assetId.split('/').at(-1)?.toLowerCase() ?? ''
  return PIECE_COLORS.find((colour) => base.startsWith(colour))
}

/** The Great Person token on the board, and the card `type` it stands for. */
export const GREAT_PERSON_CARD_TYPES: readonly (readonly [assetId: string, cardType: string])[] = [
  ['great people/artist', 'Artist or Thinker'],
  ['great people/builder', 'Builder or Inventor'],
  ['great people/general', 'General'],
  ['great people/humanitarian', 'Humanitarian'],
  ['great people/merchant', 'Merchant or Explorer'],
  ['great people/scientist', 'Scientist'],
]

/** The tokens that give their owner 1 coin while they stand in a city's outskirts. */
const COIN_TOKEN_IDS: ReadonlySet<string> = new Set([
  'great people/builder',
  'great people/merchant',
  'great people/humanitarian',
])

/** The colour of the player with this civilization, lower case; `undefined` when there is none or it has no colour yet. */
function civilizationColor(
  state: Pick<BlockadeScene, 'players'>,
  civilization: string,
): string | undefined {
  return state.players
    .find((player) => player.civilization?.name === civilization)
    ?.color?.toLowerCase()
}

/** The colour of the player a white figure names as its owner (`whiteFigureIsOf`), lower case. */
const namedColor = (state: Pick<BlockadeScene, 'players'>, playerId: string): string | undefined =>
  state.players.find((player) => player.playerId === playerId)?.color?.toLowerCase()

/** A map square as column and row numbers, zero based from the map's top left corner. */
export interface Cell {
  readonly column: number
  readonly row: number
}

interface CityFootprint {
  readonly color: string
  readonly centers: readonly Cell[]
  readonly cells: readonly Cell[]
}

/**
 * The map square a piece sits in, as numbers, or `null` off the map. Same
 * arithmetic as `squareOf` (which is what decides whether the piece is on a
 * playable slot); it only gives the numbers instead of the label, so the eight
 * neighbours of a city can be found.
 */
export function mapCellOf(board: Board, piece: BoardPiece): Cell | null {
  const column = Math.floor((piece.x + piece.width / 2) / board.squareSize)
  const row = Math.floor((piece.y + piece.height / 2 - mapTop(board)) / board.squareSize)
  return isMapCell(board, column, row) ? { column, row } : null
}

const keyOf = (cell: Cell): string => `${cell.column},${cell.row}`

/**
 * The map squares a city marker covers: one for a city, two along the long axis for a
 * metropolis. The square containing the pixel centre comes first.
 */
export function cityCenterCells(board: Board, piece: BoardPiece): readonly Cell[] | undefined {
  const anchor = mapCellOf(board, piece)
  if (anchor === null) return undefined
  if (!piece.assetId.includes('metropolis')) return [anchor]
  const isVertical = piece.rotation === 90 || piece.rotation === 270
  const centerOnLongAxis = isVertical
    ? piece.y + piece.height / 2 - mapTop(board)
    : piece.x + piece.width / 2
  const anchorOnLongAxis = isVertical ? anchor.row : anchor.column
  const nearestBoundary = Math.round(centerOnLongAxis / board.squareSize)
  const isNearBoundary =
    Math.abs(centerOnLongAxis - nearestBoundary * board.squareSize) <= board.squareSize / 8
  // Rotation and sprite rounding can leave the center just before a grid
  // boundary. Snap only near a boundary; a metropolis centered in a square
  // keeps the original anchor-minus-one footprint.
  const otherAxis = isNearBoundary && nearestBoundary > anchorOnLongAxis
    ? nearestBoundary
    : anchorOnLongAxis - 1
  const otherCenter = isVertical
    ? { column: anchor.column, row: otherAxis }
    : { column: otherAxis, row: anchor.row }
  return [anchor, otherCenter]
}

/** The metropolis marker spans two city squares along its long axis. */
function cityFootprint(board: Board, piece: BoardPiece, color: string): CityFootprint | undefined {
  const centers = cityCenterCells(board, piece)
  if (centers === undefined) return undefined
  const cells = new Map<string, Cell>()
  for (const center of centers) {
    for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
      for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
        const cell = {
          column: center.column + columnOffset,
          row: center.row + rowOffset,
        }
        cells.set(keyOf(cell), cell)
      }
    }
  }
  return { color, centers, cells: [...cells.values()] }
}

/** Marks a white figure in the per-square colour sets, followed by its civ. */
const WHITE_PREFIX = 'white:'
/** A white figure that names its owner (`whiteFigureIsOf`), kept under their player id. */
const NAMED_PREFIX = 'named:'

/** What the board alone says: the cities on the map, and the colours of the figures in each square. */
interface BoardLayout {
  readonly cities: readonly (CityFootprint & {
    readonly piece: BoardPiece
    readonly outskirts: readonly Cell[]
    readonly cellKeys: ReadonlySet<string>
    readonly centerKeys: ReadonlySet<string>
  })[]
  readonly figureColors: ReadonlyMap<string, ReadonlySet<string | undefined>>
}

function readLayout(board: Board): BoardLayout {
  const cities: BoardLayout['cities'][number][] = []
  const figureColors = new Map<string, Set<string | undefined>>()
  for (const piece of board.pieces) {
    if (piece.category !== 'city' && piece.category !== 'figure') continue
    const cell = mapCellOf(board, piece)
    if (cell === null) continue
    const color = pieceColorOf(piece)
    if (piece.category === 'city') {
      const footprint = color === undefined ? undefined : cityFootprint(board, piece, color)
      if (footprint !== undefined) {
        const centerKeys = new Set(footprint.centers.map(keyOf))
        const outskirts = footprint.cells.filter((square) => !centerKeys.has(keyOf(square)))
        cities.push({ ...footprint, piece, outskirts, cellKeys: new Set(footprint.cells.map(keyOf)), centerKeys })
      }
      continue
    }
    const seen = figureColors.get(keyOf(cell)) ?? new Set<string | undefined>()
    // A white figure is kept under its owning civ, resolved to a colour on use
    const whiteOwner = whiteFigureCivilization(piece.assetId)
    seen.add(whiteOwner === undefined ? color : piece.ownerId == null ? `${WHITE_PREFIX}${whiteOwner}` : `${NAMED_PREFIX}${piece.ownerId}`)
    figureColors.set(keyOf(cell), seen)
  }
  return { cities, figureColors }
}

/**
 * The layout of a board that has been read already. A board is never changed, only replaced, and one view or one decision of the
 * computer asks about the same board hundreds of times.
 */
const LAYOUTS = new WeakMap<Board, BoardLayout>()

function layoutOf(board: Board): BoardLayout {
  const known = LAYOUTS.get(board)
  if (known !== undefined) return known
  const layout = readLayout(board)
  LAYOUTS.set(board, layout)
  return layout
}

/**
 * The questions below, answered from the board's layout and the players.
 */
class BlockadeIndex {
  private readonly layout: BoardLayout

  constructor(private readonly state: BlockadeScene) {
    this.layout = layoutOf(state.board)
  }

  /** The colours of cities whose center or outskirts include this square. */
  cityColorsAround(cell: Cell): ReadonlySet<string> {
    const colors = new Set<string>()
    const key = keyOf(cell)
    for (const city of this.layout.cities) {
      if (city.cellKeys.has(key)) colors.add(city.color)
    }
    return colors
  }

  isCityCenter(cell: Cell): boolean {
    const key = keyOf(cell)
    return this.layout.cities.some((city) => city.centerKeys.has(key))
  }

  /**
   * The colour that owns a building or great person. The owner of the city it
   * belongs to; when the outskirts hold no city, or cities of two colours, the
   * colour of whoever placed it. `undefined` when even that is unknown.
   */
  ownerColor(piece: BoardPiece): string | undefined {
    // A wonder's owner is assigned explicitly (`setWonderOwner`), not read off
    // a city. An owner without a colour yet leaves it with no owner at all.
    if (piece.category === 'wonder' && piece.ownerId !== undefined && piece.ownerId !== null) {
      return this.state.players
        .find((player) => player.playerId === piece.ownerId)
        ?.color?.toLowerCase()
    }
    const cell = mapCellOf(this.state.board, piece)
    if (cell !== null) {
      const around = this.cityColorsAround(cell)
      if (around.size === 1) return [...around][0]
    }
    if (piece.placedBy === null) return undefined
    return this.state.players
      .find((player) => player.playerId === piece.placedBy)
      ?.color?.toLowerCase()
  }

  /** A building's city owner without the placedBy fallback. */
  cityOwnerColor(piece: BoardPiece): string | undefined {
    const cell = mapCellOf(this.state.board, piece)
    if (cell === null) return undefined
    if (this.isCityCenter(cell)) return undefined
    const around = this.cityColorsAround(cell)
    return around.size === 1 ? [...around][0] : undefined
  }

  isBlockaded(piece: BoardPiece): boolean {
    const owner = this.ownerColor(piece)
    return owner !== undefined && this.hasEnemyFigure(piece, owner)
  }

  /** Whether a figure that is no friend of `color` stands in the piece's map square. */
  hasEnemyFigure(piece: BoardPiece, color: string): boolean {
    const cell = mapCellOf(this.state.board, piece)
    if (cell === null) return false
    return this.hasEnemyFigureAt(cell, color)
  }

  /** The same question for a square, whether or not a piece stands in it. */
  hasEnemyFigureAt(cell: Cell, color: string): boolean {
    for (const figure of this.layout.figureColors.get(keyOf(cell)) ?? []) {
      if (figure?.startsWith(NAMED_PREFIX)) {
        const owner = namedColor(this.state, figure.slice(NAMED_PREFIX.length))
        if (owner !== undefined && owner !== color) return true
        continue
      }
      if (figure?.startsWith(WHITE_PREFIX)) {
        // A white figure is its civ's extra army or scout (Russia, Spain).
        // Without such a player it is nobody's, so an enemy to all. A player
        // who has no colour yet makes it unattributable: an enemy of no one.
        const civilization = figure.slice(WHITE_PREFIX.length)
        if (!this.state.players.some((player) => player.civilization?.name === civilization)) {
          return true
        }
        const owner = civilizationColor(this.state, civilization)
        if (owner !== undefined && owner !== color) return true
        continue
      }
      if (figure !== color) return true
    }
    return false
  }

}

/**
 * The colour that owns a `building` or `greatperson` piece: the unique colour
 * of the cities (capital, city or metropolis, walled or not; city-states do not
 * count) in its square or outskirts. A metropolis has two center squares along
 * the marker's rotated long axis and ten surrounding squares.
 * With no city, or cities of more than one colour, it is the colour of the
 * player who placed it. `undefined` when that is unknown too: the piece then
 * belongs to nobody, is never blockaded and gives no coin.
 */
export function pieceOwnerColor(
  state: Pick<GameState, 'board' | 'players'>,
  piece: BoardPiece,
): string | undefined {
  return new BlockadeIndex(state).ownerColor(piece)
}

/**
 * {@link pieceOwnerColor} for a caller that asks about many pieces: the index of the board is built once, and only when the first
 * piece is asked about.
 */
export function pieceOwnerColorLookup(
  state: Pick<GameState, 'board' | 'players'>,
): (piece: BoardPiece) => string | undefined {
  let index: BlockadeIndex | undefined
  return (piece) => {
    index ??= new BlockadeIndex(state)
    return index.ownerColor(piece)
  }
}

/**
 * A building's owner only when its map square is in exactly one colour's city
 * footprint. Unlike {@link pieceOwnerColor}, this never guesses from who placed
 * the piece; derived Bank coins use it so a transferred or misplaced Bank is
 * not silently credited to its old placer.
 */
export function pieceCityOwnerColor(
  state: Pick<GameState, 'board' | 'players'>,
  piece: BoardPiece,
): string | undefined {
  return new BlockadeIndex(state).cityOwnerColor(piece)
}

/**
 * Whether a piece is on a map square (never a player area or the culture
 * track) that holds an army or scout of another colour than its owner's.
 * The white army and scout count as the Russian and Spanish player's colour.
 */
export function isBlockaded(state: Pick<GameState, 'board' | 'players'>, piece: BoardPiece): boolean {
  return new BlockadeIndex(state).isBlockaded(piece)
}

/**
 * Whether a figure of another colour than `colour` stands in the piece's map
 * square, whoever owns the piece. The combat bonus uses this with the colour of
 * the player a piece is attributed to (`placedBy`), where `isBlockaded` asks the
 * same question for the colour of the city the piece belongs to.
 */
export function isBlockadedFor(
  state: Pick<GameState, 'board' | 'players'>,
  piece: BoardPiece,
  colour: string,
): boolean {
  return blockadeCheckFor(state)(piece, colour)
}

/** `isBlockadedFor` for many pieces: the board is indexed once, not per call. */
export function blockadeCheckFor(
  state: Pick<GameState, 'board' | 'players'>,
): (piece: BoardPiece, colour: string) => boolean {
  const index = new BlockadeIndex(state)
  return (piece, colour) => index.hasEnemyFigure(piece, colour)
}

/**
 * Whether a figure that is no friend of `colour` stands in a map square, for squares that need not belong to any
 * city (a scout's square, say). The board is indexed once, not per call.
 */
export function enemyFigureAtCheckFor(
  state: Pick<GameState, 'board' | 'players'>,
  colour: string,
): (cell: Cell) => boolean {
  const index = new BlockadeIndex(state)
  return (cell) => index.hasEnemyFigureAt(cell, colour)
}

/**
 * One of a player's city pieces with the squares it covers: the centre square
 * (two for a metropolis, whichever way it lies) and the outskirts, which never
 * include a centre. Production reads it; the footprint arithmetic is the same
 * as the blockade's, so the two cannot disagree about which squares a city owns.
 */
export interface CityFootprintView {
  readonly piece: BoardPiece
  readonly centers: readonly Cell[]
  readonly outskirts: readonly Cell[]
  /** Whether a figure that is no friend of the city's colour stands in `cell` (white army and Russia included). */
  readonly hasEnemyFigureAt: (cell: Cell) => boolean
}

/**
 * The cities of one colour on the map, in board order. `color` is lower case,
 * as `pieceColorOf` gives it. A city piece that is off the map is left out.
 */
export function cityFootprintsOf(
  state: Pick<GameState, 'board' | 'players'>,
  color: string,
): readonly CityFootprintView[] {
  const index = new BlockadeIndex(state)
  return layoutOf(state.board).cities
    .filter((city) => city.color === color)
    .map(({ piece, centers, outskirts }) => ({
      piece,
      centers,
      outskirts,
      hasEnemyFigureAt: (cell) => index.hasEnemyFigureAt(cell, color),
    }))
}

/**
 * The colour that holds a piece such as a city-state: the colour of the army or
 * scout that stood in its map square first, for as long as that colour still has
 * a figure there. If its figures are killed or leave, the colour that has stood
 * there longest without a break takes over, and an empty square has no holder.
 * The white army and scout are the Russian and Spanish player's colour.
 *
 * Whoever came first cannot be read off the board, and the stacking order does
 * not tell it (moving or bringing a piece to the front reorders it), so the
 * board history is replayed. It is complete and follows undo and redo, so
 * nothing is stored. `undefined` when the piece is not on the map or no figure
 * of a known colour stands on it. Colours that stand there without any history
 * (a save from before it) are ranked by stacking order.
 */
export function cityStateHolderColour(
  state: Pick<GameState, 'board' | 'players'>,
  target: BoardPiece,
): string | undefined {
  const square = mapCellOf(state.board, state.board.pieces.find((piece) => piece.id === target.id) ?? target)
  if (square === null || !layoutOf(state.board).figureColors.has(keyOf(square))) return undefined

  const colourOf = (piece: BoardPiece): string | undefined => {
    const whiteOwner = whiteFigureCivilization(piece.assetId)
    if (whiteOwner === undefined) return pieceColorOf(piece)
    return piece.ownerId == null ? civilizationColor(state, whiteOwner) : namedColor(state, piece.ownerId)
  }

  /** The colours with an army or scout in the target's square, in stacking order. */
  const coloursOn = (pieces: readonly BoardPiece[]): string[] => {
    const at = pieces.find((piece) => piece.id === target.id)
    const cell = at === undefined ? null : mapCellOf(state.board, at)
    if (cell === null) return []
    const found: string[] = []
    for (const piece of pieces) {
      if (piece.category !== 'figure') continue
      const colour = colourOf(piece)
      const figureCell = colour === undefined ? null : mapCellOf(state.board, piece)
      if (colour !== undefined && figureCell !== null && keyOf(figureCell) === keyOf(cell)) {
        if (!found.includes(colour)) found.push(colour)
      }
    }
    return found
  }

  // Only when two colours stand there does it matter who came first, so the history is seldom read.
  const now = coloursOn(state.board.pieces)
  if (now.length < 2) return now[0]

  let pieces: readonly BoardPiece[] = []
  /** Colour -> the step from which it has stood on the square without a break. */
  let since = new Map<string, number>()
  let holder: string | undefined
  let targetKey: string | undefined
  state.board.history.forEach((entry, step) => {
    pieces = applyChange(pieces, entry.change)
    const at = pieces.find((piece) => piece.id === target.id)
    const cell = at === undefined ? null : mapCellOf(state.board, at)
    const key = cell === null ? undefined : keyOf(cell)
    // A piece that is moved starts over: whoever stands on its new square first holds it.
    if (key !== targetKey) {
      holder = undefined
      since = new Map()
    }
    targetKey = key
    const present = coloursOn(pieces)
    since = new Map(present.map((colour) => [colour, since.get(colour) ?? step]))
    if (holder === undefined || !since.has(holder)) {
      holder = present.reduce<string | undefined>(
        (oldest, colour) =>
          oldest === undefined || (since.get(colour) ?? 0) < (since.get(oldest) ?? 0) ? colour : oldest,
        undefined,
      )
    }
  })

  // The board itself decides what stands there now; the replay only says who was first.
  return holder !== undefined && now.includes(holder) ? holder : now[0]
}

/**
 * Whether a wonder the player owns (`ownerId`) stands on a map square with a
 * figure of another colour than the player's in it. Used for the wonders whose
 * effect the engine derives: the Statue of Zeus and the Panama Canal.
 */
export function isOwnWonderBlockaded(
  state: Pick<GameState, 'board' | 'players'>,
  player: Playerhand,
  assetId: string,
): boolean {
  if (player.color === null) return false
  const colour = player.color.toLowerCase()
  const index = new BlockadeIndex(state)
  return state.board.pieces.some(
    (piece) => piece.assetId === assetId && piece.ownerId === player.playerId && index.hasEnemyFigure(piece, colour),
  )
}

/** The ids of every blockaded building, wonder and Great Person token on the board. */
export function blockadedPieceIds(state: Pick<GameState, 'board' | 'players'>): readonly string[] {
  const index = new BlockadeIndex(state)
  return state.board.pieces
    .filter(
      (piece) =>
        (piece.category === 'building' || piece.category === 'greatperson' || piece.category === 'wonder') &&
        index.isBlockaded(piece),
    )
    .map((piece) => piece.id)
}

/**
 * The Great Person card types a player cannot use because of the blockade: the
 * ones with at least one token of the player's colour on the map, all of them
 * blockaded (FAQ 2.0: one free token keeps the card usable). A type with no
 * token on the map is not listed. The players may not track their tokens, so
 * "no token" must not look like "disabled".
 *
 * Derived from the public board and the player's colour only, never from the
 * cards in the hand.
 */
export function blockadedGreatPersonTypes(
  state: BlockadeScene,
  player: Pick<Playerhand, 'color'>,
): readonly string[] {
  const counts = greatPersonTokenCounts(state, player)
  return GREAT_PERSON_CARD_TYPES.flatMap(([, cardType]) => {
    const { tokens, blockaded } = counts[cardType] ?? { tokens: 0, blockaded: 0 }
    return tokens > 0 && blockaded === tokens ? [cardType] : []
  })
}

/** How many of a player's Great Person tokens of one card type stand on the map, and how many of those are blockaded. */
export interface GreatPersonTokenCount {
  readonly tokens: number
  readonly blockaded: number
}

/**
 * The player's tokens on the map per card type, and how many of them have an enemy figure on them. A token in a player area
 * or off the map is not counted. Derived from the public board and the player's colour only.
 */
export function greatPersonTokenCounts(
  state: BlockadeScene,
  player: Pick<Playerhand, 'color'>,
): Readonly<Record<string, GreatPersonTokenCount>> {
  if (player.color === null) return {}
  const colour = player.color.toLowerCase()
  const index = new BlockadeIndex(state)
  const counts: Record<string, GreatPersonTokenCount> = {}
  for (const [assetId, cardType] of GREAT_PERSON_CARD_TYPES) {
    const tokens = state.board.pieces.filter(
      (piece) =>
        piece.assetId === assetId &&
        mapCellOf(state.board, piece) !== null &&
        index.ownerColor(piece) === colour,
    )
    counts[cardType] = { tokens: tokens.length, blockaded: tokens.filter((piece) => index.isBlockaded(piece)).length }
  }
  return counts
}

/** How many of the `cards` of a type in a hand (hidden ones too) are out of play, given the player's tokens of it on the map. */
export function cardsOutOfPlay(cards: number, tokens: number, blockaded: number): number {
  if (tokens === 0 || cards === 0) return 0
  if (blockaded === tokens) return cards
  return Math.min(cards, Math.max(0, blockaded - Math.max(0, tokens - cards)))
}

/** The part of a card the blockade tests read: its type and the mark `reconcileGreatPersonBlockades` gave it. */
interface BlockadeCard {
  readonly type: string | null
  readonly blockaded?: boolean
}

/**
 * Whether this Great Person card is out of play because of a blockade: every token of its type is blockaded (FAQ 2.0, p. 5:
 * one free token keeps the ability usable), or the card was picked by `reconcileGreatPersonBlockades` because the player holds
 * more cards of the type than free tokens (issue #418). Pass the types when the caller has them already.
 */
export function isGreatPersonBlockaded(
  state: BlockadeScene,
  player: Pick<Playerhand, 'color'>,
  card: BlockadeCard,
  blockadedTypes: readonly string[] = card.type === null || card.blockaded === true ? [] : blockadedGreatPersonTypes(state, player),
): boolean {
  return greatPersonCardBlockaded(card, blockadedTypes)
}

/** Why a card cannot be used, for the refusals: the whole type is blockaded, or this card was picked by the blockade. */
export function greatPersonBlockadeReason(card: BlockadeCard, name: string): string {
  const type = card.type ?? 'Great Person'
  return card.blockaded === true
    ? `An enemy figure blockades one of your ${type} Great Person tokens and ${name} is the card that is out of play, so it cannot be used.`
    : `Your ${type} Great Person tokens are blockaded, so ${name} cannot be used.`
}

/** The same test from what a view carries: the card's own mark and the types the blockade covers entirely. */
export function greatPersonCardBlockaded(
  card: BlockadeCard,
  blockadedTypes: readonly string[],
): boolean {
  return card.blockaded === true || (card.type !== null && blockadedTypes.includes(card.type))
}

/**
 * The coins a player gets from Great Persons: 1 for each Builder, Merchant or
 * Humanitarian token on the map in the outskirts of one of their cities, as
 * long as it is not blockaded. A token in a player area, off the map, removed
 * or blockaded gives nothing.
 */
export function greatPersonCoinsOf(
  state: Pick<GameState, 'board' | 'players'>,
  player: Playerhand,
): number {
  if (player.color === null) return 0
  const colour = player.color.toLowerCase()
  const index = new BlockadeIndex(state)

  let coins = 0
  for (const piece of state.board.pieces) {
    if (!COIN_TOKEN_IDS.has(piece.assetId)) continue
    const cell = mapCellOf(state.board, piece)
    if (cell === null) continue
    if (index.isCityCenter(cell)) continue
    if (!index.cityColorsAround(cell).has(colour)) continue
    if (index.ownerColor(piece) !== colour || index.isBlockaded(piece)) continue
    coins += 1
  }
  return coins
}
