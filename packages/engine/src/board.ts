/**
 * The board.
 *
 * Replaces the Google Presentation hack: the old system stored a link to a
 * slide in `PBF.mapLink` and let a moderator move pieces around by hand.
 *
 * The geometry comes from `Civilization/Moderator/4v4 Map Template.pptx`:
 * 16 x 16 squares labelled A-P and 1-16, assembled from 4 x 4 map tiles of
 * 375 x 375 pixels. That makes a square 375 / 4 ~ 94 pixels, which is exactly
 * the size of the city, building and city-state pieces in the same folder.
 *
 * Pieces sit at free pixel coordinates rather than snapping to squares. That is
 * how the PowerPoint template was used, and it is what makes it possible to
 * stack several pieces in one square or park one half outside the edge.
 *
 * The rectangle is not the only shape: the rulebooks draw a stepped pyramid
 * for three players and a bigger map with a hole for five, so a board carries
 * the list of playable 4 x 4 slots it is made of rather than only its width
 * and height. See `createBoardForPlayers`.
 *
 * Below the map is a band of player areas, one per player. A new piece dropped
 * there tidies into the next free slot, so a pile of collected huts reads as a
 * row rather than a heap. Moving an existing piece keeps the spot it is dropped
 * on, so a player can arrange the area freely.
 */

import boardAssets from '../data/board-assets.json' with { type: 'json' }

/** Edge length of one square, in the board's own coordinate system. */
export const SQUARE_SIZE = 94

/** A map tile covers 4 x 4 squares. */
export const TILE_SQUARES = 4

/** 4 x 4 map tiles, as in the four-player template. */
export const DEFAULT_COLUMNS = 16
export const DEFAULT_ROWS = 16

/** Height of the player-area band, in squares. */
export const DEFAULT_AREA_ROWS = 4

/** Blank space between the map and the player areas, in squares. */
export const AREA_GAP_SQUARES = 1

/** Blank space between the culture track and the map, in squares. */
export const CULTURE_GAP_SQUARES = 1

/** Room for the name written across the top of a player area, in pixels. */
export const AREA_LABEL_HEIGHT = 26

/**
 * Width of the shared Wonders area at the right of the player-area band, in
 * squares. The wonder art is about one square, so three squares give a 3-wide
 * grid — room for a couple of rows of wonders. The player areas share the
 * remaining width, so they shrink as this grows; three squares keeps a
 * four-player area three columns wide, as it was before this area existed.
 */
export const WONDERS_AREA_SQUARES = 3

/**
 * The `playerId` on the shared Wonders area. It is not a real player, so a
 * sentinel is used; the client and `locationOf` special-case it.
 */
export const WONDERS_AREA_ID = '__wonders__'

/**
 * Column label for a zero-based column: A through Z, then AA, AB and on.
 *
 * The template's boards are sixteen squares wide, but the five-player map is
 * twenty-eight, past the single letters.
 */
export function columnLabel(index: number): string {
  let remaining = index + 1
  let label = ''
  while (remaining > 0) {
    remaining -= 1
    label = String.fromCharCode(65 + (remaining % 26)) + label
    remaining = Math.floor(remaining / 26)
  }
  return label
}

export type BoardAssetCategory =
  | 'figure'
  | 'resource'
  | 'marker'
  | 'city'
  | 'building'
  /** Great Person pieces from the Moderator artwork. */
  | 'greatperson'
  /** The civilizations' starting tiles, one per civ. */
  | 'civtile'
  /** The numbered exploration tiles, plus the tile back. */
  | 'tile'
  /** Leader portraits, which mark a player's place on the culture track. */
  | 'leader'
  /** The 27 wonders, which sit in the shared Wonders area below the map. */
  | 'wonder'
  /** The five neutral city-states (cs1–cs5), placed on the map like cities. */
  | 'citystate'
  /** Relic markers (Fame and Fortune, Wisdom and Warfare); one of each exists in a game. */
  | 'relic'
  /** Disaster markers, which can be placed on the map like buildings. */
  | 'disaster'

/** Pieces can face four ways. Degrees, clockwise. */
export type Rotation = 0 | 90 | 180 | 270

export const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270]

export function nextRotation(rotation: Rotation, clockwise = true): Rotation {
  const index = ROTATIONS.indexOf(rotation)
  const step = clockwise ? 1 : ROTATIONS.length - 1
  return ROTATIONS[(index + step) % ROTATIONS.length] as Rotation
}

/** A kind of piece that can be put on the board, taken from the images on disk. */
export interface BoardAsset {
  /** Stable key, for example "figures/redarmy". */
  readonly id: string
  readonly category: BoardAssetCategory
  /** Path under the client's /board/, for example "figures/redarmy.png". */
  readonly path: string
  readonly label: string
  readonly width: number
  readonly height: number
}

/** The culture track backdrop: a path under /board/ and its natural size. */
export interface CultureTrackImage {
  readonly path: string
  readonly width: number
  readonly height: number
}

interface BoardAssetFile {
  readonly cultureTrack: CultureTrackImage
  readonly assets: readonly BoardAsset[]
}

/** The culture track image, drawn across the top of the board. */
export const CULTURE_TRACK: CultureTrackImage = (boardAssets as BoardAssetFile).cultureTrack

/**
 * Every known kind of piece, generated by `tools/board-assets.ps1` from the
 * images in `Civilization/Moderator`. The manifest lives in the engine rather
 * than the client because the server has to be able to reject a piece pointing
 * at an unknown file.
 */
export const BOARD_ASSETS: readonly BoardAsset[] = (boardAssets as BoardAssetFile).assets

const ASSETS_BY_ID = new Map(BOARD_ASSETS.map((asset) => [asset.id, asset]))

export function findBoardAsset(assetId: string): BoardAsset | undefined {
  return ASSETS_BY_ID.get(assetId)
}

export function boardAssetsByCategory(category: BoardAssetCategory): readonly BoardAsset[] {
  return BOARD_ASSETS.filter((asset) => asset.category === category)
}

/**
 * Upgrade families, and the two other pairs on the supply sheet (Workshop/Ironmine,
 * Shipyard/Military dock), share one physical pool; all other buildings have their own.
 */
const BUILDING_SUPPLY_GROUP: Readonly<Record<string, string>> = {
  'buildings/academy': 'barracks-family',
  'buildings/barracks': 'barracks-family',
  'buildings/aqueduct': 'granary-family',
  'buildings/granary': 'granary-family',
  'buildings/library': 'library-family',
  'buildings/university': 'library-family',
  'buildings/bank': 'market-family',
  'buildings/market': 'market-family',
  'buildings/cathedral': 'temple-family',
  'buildings/temple': 'temple-family',
  'buildings/ironmine': 'workshop-family',
  'buildings/workshop': 'workshop-family',
  'buildings/militarydock': 'shipyard-family',
  'buildings/shipyard': 'shipyard-family',
}

/** Physical building counts from the Moderator building reference sheet. */
const BUILDING_SUPPLY_LIMIT: Readonly<Record<string, number>> = {
  'barracks-family': 5,
  'market-family': 5,
  'temple-family': 5,
  'granary-family': 6,
  'library-family': 6,
  'workshop-family': 6,
  'shipyard-family': 5,
  'buildings/harbor': 10,
  'buildings/tradingpost': 6,
}

const buildingSupplyGroup = (asset: BoardAsset): string | undefined =>
  asset.category === 'building'
    ? (BUILDING_SUPPLY_GROUP[asset.id] ?? asset.id)
    : undefined

/**
 * Resource pieces a player collects during play, not a setup supply dealt to
 * the table. Issue #49 capped every resource at the player count, which is
 * right for wheat, iron, silk and incense but wrong for these two, so they have
 * no maximum (issue #116).
 */
const UNLIMITED_RESOURCE_IDS: ReadonlySet<string> = new Set([
  'resources/hut',
  'resources/village',
])

/** The finite supply for a board asset, or undefined for unlimited assets. */
export function boardAssetLimit(asset: BoardAsset, numOfPlayers: number): number | undefined {
  if (asset.category === 'building') {
    const group = buildingSupplyGroup(asset)
    return BUILDING_SUPPLY_LIMIT[group ?? asset.id] ?? 6
  }
  if (asset.category === 'resource') {
    if (UNLIMITED_RESOURCE_IDS.has(asset.id)) return undefined
    return Math.max(0, Math.min(5, numOfPlayers))
  }
  if (asset.category === 'greatperson') return 3
  // A relic marker is unique: one physical piece per relic (issue #227).
  if (asset.category === 'relic') return 1
  if (asset.category === 'figure') return figureLimit(asset)
  return undefined
}

/**
 * The start player marker (issue #215). The player whose area holds its centre
 * is the start player.
 */
export const START_PLAYER_ID = 'markers/startplayer'

/** Russia's extra army (issue #204). */
export const WHITE_ARMY_ID = 'figures/whitearmy'
/** Spain's extra scout. */
export const WHITE_SCOUT_ID = 'figures/whitescout'

/**
 * The white figures and the one civilization that may place each. Their
 * `civilization.name` is the plural card form, like the other civs.
 */
const WHITE_FIGURE_CIVILIZATION: Readonly<Record<string, string>> = {
  [WHITE_ARMY_ID]: 'Russians',
  [WHITE_SCOUT_ID]: 'Spanish',
}

/** The civilization that owns a white figure, or `undefined` for any other asset. */
export function whiteFigureCivilization(assetId: string): string | undefined {
  return WHITE_FIGURE_CIVILIZATION[assetId]
}

/**
 * Whether a white figure is this player's: it is their civilization's. Where two players have that civilization, which only a
 * mirrored benchmark match does (`scripts/mirror.ts`), each has a figure of their own, and `ownerId` names whose it is.
 */
export function whiteFigureIsOf(
  player: { readonly playerId: string; readonly civilization: { readonly name: string } | null },
  piece: Pick<BoardPiece, 'assetId' | 'ownerId'>,
): boolean {
  const civilization = whiteFigureCivilization(piece.assetId)
  return civilization !== undefined && player.civilization?.name === civilization && (piece.ownerId ?? player.playerId) === player.playerId
}

/** The pieces that count against this player's supply: all of them, but a white figure named as another player's. */
export function supplyPieces(pieces: readonly BoardPiece[], playerId: string): readonly BoardPiece[] {
  return pieces.filter((piece) => whiteFigureCivilization(piece.assetId) === undefined || (piece.ownerId ?? playerId) === playerId)
}

/** The white figure a civilization gets on top of its colour's supply, if any. */
export function whiteFigureFor(civilizationName: string): string | undefined {
  return Object.keys(WHITE_FIGURE_CIVILIZATION).find(
    (assetId) => WHITE_FIGURE_CIVILIZATION[assetId] === civilizationName,
  )
}

/**
 * Each colour has 6 armies and 2 scouts; Russia also gets one white army and
 * Spain one white scout. The asset id includes the colour, so counting per id
 * is counting per colour.
 */
function figureLimit(asset: BoardAsset): number | undefined {
  if (whiteFigureCivilization(asset.id) !== undefined) return 1
  if (asset.id.endsWith('army')) return 6
  if (asset.id.endsWith('scout')) return 2
  return undefined
}

/**
 * The pool a piece is counted in when supply is checked: the building families share one pool (a Library and a University
 * come from the same six), every other asset is its own pool.
 */
export const supplyPoolOf = (asset: BoardAsset): string => `${asset.category}:${buildingSupplyGroup(asset) ?? asset.id}`

/** Number of copies still available for a palette asset. */
export function remainingBoardAssetCount(
  asset: BoardAsset,
  pieces: readonly BoardPiece[],
  numOfPlayers: number,
): number | undefined {
  const limit = boardAssetLimit(asset, numOfPlayers)
  if (limit === undefined) return undefined

  const group = buildingSupplyGroup(asset)
  const used = pieces.filter((piece) => {
    if (piece.category !== asset.category) return false
    if (asset.category === 'building') {
      return (BUILDING_SUPPLY_GROUP[piece.assetId] ?? piece.assetId) === group
    }
    return piece.assetId === asset.id
  }).length
  return Math.max(0, limit - used)
}

/** How far one figure has moved this turn (issue #302). Saved on the piece. */
export interface PieceMovement {
  /** The turn this value belongs to. A value from an older turn is ignored, not cleared. */
  readonly turn: number
  /** Squares used this turn. */
  readonly used: number
  /** True once the figure may not move any more this turn: the pool is spent, a move ended on a hut, village or enemy, or a card locked it. */
  readonly locked: boolean
  /**
   * What locked it. Normal travel stays usable by the movement culture cards;
   * Galileo's and Steam Power's City Management lock does not (unofficial rule 287). Older saves
   * and moves that clear the field leave it absent.
   */
  readonly reason?: 'travel' | 'galileo' | 'steamPower' | 'barbarian'
  /** Locked because another of the player's figures moved, with this one part way through its move. */
  readonly endedByAnother?: true
  /** It has moved as part of a group this turn, so Natural Religion gives it nothing for the rest of it (rulings 392 and 393). */
  readonly grouped?: true
}

/** What the figure itself did: the record without an end another figure's move put on it. */
export function ownMovement(movement: PieceMovement | null): PieceMovement | null {
  if (movement?.endedByAnother !== true) return movement
  const { turn, used, reason, grouped } = movement
  return { turn, used, locked: false, ...(reason === undefined ? {} : { reason }), ...(grouped === undefined ? {} : { grouped }) }
}

/** A piece lying on the board. */
export interface BoardPiece {
  readonly id: string
  readonly assetId: string
  /** Copied from the manifest on placement so the client needs no lookup. */
  readonly path: string
  readonly label: string
  readonly category: BoardAssetCategory
  /** Left and top edge in board coordinates. */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /**
   * Rotation clockwise. Map tiles carry an arrow showing which way the tile
   * goes, so they have to turn. Every piece can turn, for consistency.
   */
  readonly rotation: Rotation
  /** Who put it there. Anyone may move it afterwards. */
  readonly placedBy: string | null
  /** Explicit owner of a wonder; legacy pieces and unowned wonders omit it. */
  readonly ownerId?: string | null
  /** A wonder switched off by hand (issue #306): drawn crossed out; its culture token stays active. Assigning an owner clears it. */
  readonly disabled?: boolean
  /** Coin tokens physically on the Panama Canal wonder; absent on other pieces. */
  readonly coinTokens?: number
  /**
   * A city's production as the players typed it, which wins over the estimate
   * (`cityProductionsOf`). Only ever set on a city piece; absent means no override.
   */
  readonly productionOverride?: number
  /**
   * How much of this turn's travel a figure has used (issue #302). Absent on
   * everything else. The turn number makes last turn's value stale without a reset.
   */
  readonly movement?: PieceMovement
  /**
   * The map tile a hut or village piece was put on when that tile was laid or moved onto the map
   * (issue #364). Only the seeded tokens carry it; it tells a tile that has been given its tokens
   * from one that has not (`tileTokensSeeded`).
   */
  readonly tileId?: string
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

/** What changes when a piece is turned over: which asset it shows and the box it fills. */
export interface PieceFace {
  readonly assetId: string
  readonly path: string
  readonly label: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** Set when the turn-over also turns the piece (a capital grown into a vertical metropolis); absent keeps the rotation. */
  readonly rotation?: Rotation
}

/** The face a piece shows now. */
export const faceOf = (piece: BoardPiece): PieceFace => ({
  assetId: piece.assetId,
  path: piece.path,
  label: piece.label,
  x: piece.x,
  y: piece.y,
  width: piece.width,
  height: piece.height,
})

/**
 * One change to the pieces on the board.
 *
 * Each variant carries exactly what is needed to apply it forwards and to take
 * it back, so the whole game can be stepped through and any change undone. A
 * generic before/after diff was tempting but would record the entire stack
 * every time a piece is brought to the front.
 */
export type BoardChange =
  /**
   * `onTop` is false for map tiles, which slide underneath everything else. `index` is set when the piece
   * was put at a place in the stack of its own, under a piece already there (a disaster token under a figure).
   */
  | { readonly kind: 'place'; readonly piece: BoardPiece; readonly onTop: boolean; readonly index?: number }
  | { readonly kind: 'remove'; readonly piece: BoardPiece; readonly index: number }
  | {
      readonly kind: 'move'
      readonly pieceId: string
      readonly from: { readonly x: number; readonly y: number }
      readonly to: { readonly x: number; readonly y: number }
      /** Where it sat in the stack before; moving also brings it to the top. */
      readonly fromIndex: number
      /** Set when it does not come to the top but lies under a figure (`indexUnderFigures`): its place in the stack after the move. */
      readonly toIndex?: number
      /** The figure's travel bookkeeping before and after (issue #302), for an enforced move. */
      readonly movement?: {
        readonly from: PieceMovement | null
        readonly to: PieceMovement | null
      }
      /**
       * The mover's other figures that had started a move and not finished it: a figure moves in one go, so this move ends
       * theirs. In the same entry, so that one Undo gives the movement back.
       */
      readonly stilled?: readonly {
        readonly pieceId: string
        readonly from: PieceMovement | null
        readonly to: PieceMovement
      }[]
      /**
       * The map squares an enforced move entered, in order and excluding the start (issue #362). Absent on a
       * move recorded with only its endpoints: such a route is never reconstructed, because several were possible.
       */
      readonly route?: readonly { readonly column: number; readonly row: number }[]
      /**
       * `rev` of the game before the walk, which the server has saved: Communism rewinds to it. Only on a walk of
       * ordinary travel; a walk replayed by such a rewind has none, as no game was saved before it.
       */
      readonly rev?: number
      /** Hut and village pieces that went with a map tile (issue #364), so an undo puts them back too. */
      readonly tokens?: readonly { readonly pieceId: string; readonly from: { readonly x: number; readonly y: number }; readonly to: { readonly x: number; readonly y: number } }[]
    }
  | {
      readonly kind: 'rotate'
      readonly pieceId: string
      readonly from: Rotation
      readonly to: Rotation
      /** Hut and village pieces that turned with a map tile (issue #364), so an undo puts them back too. */
      readonly tokens?: readonly { readonly pieceId: string; readonly from: { readonly x: number; readonly y: number }; readonly to: { readonly x: number; readonly y: number } }[]
    }
  | {
      readonly kind: 'owner'
      readonly pieceId: string
      readonly from: string | null
      readonly to: string | null
      /** Present when the change also flips the wonder's disabled flag. */
      readonly disabled?: { readonly from: boolean; readonly to: boolean }
    }
  | { readonly kind: 'wonderCoins'; readonly pieceId: string; readonly from: number; readonly to: number }
  /** `null` is "no override"; applying or reverting it removes the field rather than storing `null`. */
  | {
      readonly kind: 'productionOverride'
      readonly pieceId: string
      readonly from: number | null
      readonly to: number | null
    }
  /** A piece turned over to its other face (the city marker to its walled side): the same piece, with another asset and size. */
  | {
      readonly kind: 'flip'
      readonly pieceId: string
      readonly from: PieceFace
      readonly to: PieceFace
    }
  | {
      readonly kind: 'reorder'
      readonly pieceId: string
      readonly fromIndex: number
      readonly toTop: boolean
    }
  /**
   * A figure disbanded on a centre of its own city (Fame and Fortune p. 7): the figure
   * is removed from where it stood in the stack and, when the city had no
   * fortification or caravan yet, the marker is put on top. One entry, so one board
   * Undo gives the figure back and takes the marker away.
   */
  | {
      readonly kind: 'disband'
      readonly figure: BoardPiece
      readonly index: number
      readonly marker: BoardPiece | null
    }
  /**
   * A cancellation took these later changes back (oldest first, as the history holds them) as one step: applying it reverts
   * each, newest first, and reverting it applies them again. The history of what happened stays, and the board goes back.
   */
  | { readonly kind: 'undoOf'; readonly changes: readonly BoardChange[] }
  /**
   * The clear action was removed in issue #14, but games cleared before then
   * still carry this entry in their history, so replay and undo must keep
   * handling it. No code produces a new one.
   */
  | { readonly kind: 'clear'; readonly pieces: readonly BoardPiece[] }

export interface BoardHistoryEntry {
  readonly id: string
  /** ISO timestamp, supplied by the caller since the engine stays pure. */
  readonly at: string | null
  readonly playerId: string
  readonly username: string
  /** Ready to show in a list: "cash1981 moved Red army from E4 to H8". */
  readonly description: string
  readonly change: BoardChange
  /** The Sheet coins this change added or took (a coin marker in a player's area, `coin-marker.ts`), for the board Undo and Redo. */
  readonly sheet?: readonly { readonly playerId: string; readonly delta: number }[]
  /**
   * How many game-log entries existed once this change was made. Stepping back
   * through history uses it to trim the log to what was known at the time.
   */
  readonly logLength: number
  /**
   * Set on every entry a group move or group exploration made (the id of the group's first entry): one Undo takes
   * them all back, one Redo brings them all back.
   */
  readonly group?: string
  /**
   * Set on a move whose arrival did more than move the figure; a Defection after the fact takes such a walk back
   * (`pull-back.ts`). `true`: it started a battle. A string: the id of the entry the arrival added (a hut, village or relic
   * taken, scouts killed), which counts only while that entry is still on the board.
   */
  readonly eventful?: true | string
  /** On the entry that laid a drawn map tile: the id of the tile card, so an Undo returns that card (and only a drawn tile's). */
  readonly drawnCard?: string
  /**
   * The public log lines a simple change wrote (a hand-made board change, a plain move), each with its id and text (#406).
   * Undoing it inside the phase it was made in deletes exactly these lines, and a Redo writes them again. Absent on a
   * change that drew or got something from the system, whose Undo keeps its lines and says so in the log instead.
   */
  readonly announced?: readonly { readonly id: string; readonly line: string; readonly system?: true }[]
  /** Set on every entry a player made before ending a phase: their Undo cannot take it back any more (#406). */
  readonly phaseEnded?: true
  /**
   * Set on every entry the end of a battle made (the loser's figures and a razed city taken off) and on every entry the undo of that
   * end made (the same pieces put back): only the end of the battle and its undo move them, never the board Undo
   * (`BOARD_UNDO_BATTLE_END`), also once the battle's record is gone.
   */
  readonly battleEnd?: true
  /**
   * Set on the entries of a token or coin marker that followed its card (discard, give, loot and their undos). The board
   * Undo steps past them, so they block nobody's earlier moves.
   */
  readonly followsCard?: true
}

/** The entry a board Undo would take back: the newest one that did not just follow a card. */
export const boardUndoTarget = (history: readonly BoardHistoryEntry[]): BoardHistoryEntry | undefined =>
  [...history].reverse().find((entry) => entry.followsCard !== true)

/**
 * One playable 4 x 4 slot on the map, as its top-left corner in squares from
 * the map's own top-left corner.
 */
export interface BoardSlot {
  readonly x: number
  readonly y: number
}

/** A player's starting slot, and the way the tile's arrow points in it. */
export interface BoardStart extends BoardSlot {
  readonly rotation: Rotation
}

/**
 * The board. The order of `pieces` IS the stacking order: the last element is
 * drawn on top. That removes the need for a z-index, and "bring to front" is
 * just a move to the end of the list.
 */
export interface Board {
  readonly columns: number
  readonly rows: number
  readonly squareSize: number
  /** Height of the player-area band below the map, in squares. */
  readonly areaRows: number
  /**
   * The playable 4 x 4 slots, in reading order. A rectangle lists every block
   * of it; the stepped maps list only the slots the rulebook draws, so the
   * hole and the outside simply do not exist.
   */
  readonly slots: readonly BoardSlot[]
  /**
   * Distance between neighbouring slot origins, in squares. Four on the
   * rectangles, two on the stepped maps, whose tiles sit at half-tile offsets.
   */
  readonly slotStep: number
  /**
   * Each player's starting slot, in playernumber order. Wraps when there are
   * more players than entries, as five players used to share the corners.
   */
  readonly startSlots: readonly BoardStart[]
  readonly pieces: readonly BoardPiece[]
  readonly history: readonly BoardHistoryEntry[]
  /**
   * Entries taken off `history` by undo, most recently undone last. Redo pops
   * this and puts the entry back onto `history`. Any new change to the board —
   * by any player — clears it, the same way a text editor's redo dies once you
   * keep typing.
   */
  readonly redo: readonly BoardHistoryEntry[]
  /**
   * Board Undo cannot go back past this many history entries. Set when the
   * engine itself takes pieces off the board (the undo of a civilization
   * reveal), so nobody's Undo can bring back a piece whose card has gone back
   * to the deck. Absent means no limit.
   */
  readonly undoFloor?: number
}

/** Whether board Undo has reached the floor and has nothing left it may revert. */
export const boardUndoBlocked = (board: Board): boolean =>
  board.history.length <= (board.undoFloor ?? 0)

export function createBoard(
  columns = DEFAULT_COLUMNS,
  rows = DEFAULT_ROWS,
  areaRows = DEFAULT_AREA_ROWS,
): Board {
  return {
    columns,
    rows,
    squareSize: SQUARE_SIZE,
    areaRows,
    ...rectangleShape(columns, rows),
    pieces: [],
    history: [],
    redo: [],
  }
}

/** The slots and starts of a plain rectangle: every 4 x 4 block of it. */
function rectangleShape(
  columns: number,
  rows: number,
): Pick<Board, 'slots' | 'slotStep' | 'startSlots'> {
  const slots: BoardSlot[] = []
  for (let y = 0; y < rows; y += TILE_SQUARES) {
    for (let x = 0; x < columns; x += TILE_SQUARES) slots.push({ x, y })
  }

  // Player 1 takes the top-left and the rest walk clockwise. The two-player
  // board is only two block rows tall and its players sit in opposite corners,
  // so player 2 takes the south-east corner rather than the top-right.
  const startSlots: BoardStart[] =
    Math.floor(rows / TILE_SQUARES) === 2
      ? [
          { x: 0, y: 0, rotation: 90 },
          { x: columns - TILE_SQUARES, y: rows - TILE_SQUARES, rotation: 270 },
        ]
      : [
          { x: 0, y: 0, rotation: 180 },
          { x: columns - TILE_SQUARES, y: 0, rotation: 180 },
          { x: columns - TILE_SQUARES, y: rows - TILE_SQUARES, rotation: 0 },
          { x: 0, y: rows - TILE_SQUARES, rotation: 0 },
        ]

  return { slots, slotStep: TILE_SQUARES, startSlots }
}

/**
 * The three-player map from the base rulebook, printed page 9, "MAP SETUP BY
 * NUMBER OF PLAYERS": a pyramid of 4 + 3 + 2 + 1 tiles, each row stepped half
 * a tile across, centred on the sixteen-square board.
 */
const THREE_PLAYER_SLOTS: readonly BoardSlot[] = [
  { x: 6, y: 0 },
  { x: 4, y: 4 },
  { x: 8, y: 4 },
  { x: 2, y: 8 },
  { x: 6, y: 8 },
  { x: 10, y: 8 },
  { x: 0, y: 12 },
  { x: 4, y: 12 },
  { x: 8, y: 12 },
  { x: 12, y: 12 },
]

/** Clockwise from the top: top, bottom right, bottom left. */
const THREE_PLAYER_STARTS: readonly BoardStart[] = [
  { x: 6, y: 0, rotation: 180 },
  { x: 12, y: 12, rotation: 270 },
  { x: 0, y: 12, rotation: 90 },
]

/**
 * The five-player map from the Fame and Fortune rulebook, printed page 6:
 * twenty-two tiles around a hole one tile wide and one and a half tiles tall,
 * at x 12..16, y 8..14. The hole is closed at the bottom by the upper halves
 * of the two tiles below it, so it is an inside gap rather than a bay.
 */
const FIVE_PLAYER_SLOTS: readonly BoardSlot[] = [
  { x: 12, y: 0 },
  { x: 8, y: 2 },
  { x: 16, y: 2 },
  { x: 12, y: 4 },
  { x: 0, y: 6 },
  { x: 4, y: 6 },
  { x: 8, y: 6 },
  { x: 16, y: 6 },
  { x: 20, y: 6 },
  { x: 24, y: 6 },
  { x: 0, y: 10 },
  { x: 4, y: 10 },
  { x: 8, y: 10 },
  { x: 16, y: 10 },
  { x: 20, y: 10 },
  { x: 24, y: 10 },
  { x: 2, y: 14 },
  { x: 6, y: 14 },
  { x: 10, y: 14 },
  { x: 14, y: 14 },
  { x: 18, y: 14 },
  { x: 22, y: 14 },
]

/** Clockwise from the top: top, right, bottom right, bottom left, left. */
const FIVE_PLAYER_STARTS: readonly BoardStart[] = [
  { x: 12, y: 4, rotation: 180 },
  { x: 24, y: 6, rotation: 270 },
  { x: 18, y: 14, rotation: 0 },
  { x: 6, y: 14, rotation: 0 },
  { x: 0, y: 6, rotation: 90 },
]

/**
 * The board a game with this many players is played on: the long, short two-
 * player board, the stepped three-player pyramid, the holed five-player map,
 * or the full 16 x 16 for one and four players.
 */
export function createBoardForPlayers(numOfPlayers: number): Board {
  if (numOfPlayers === 2) return createBoard(16, 8)
  if (numOfPlayers === 3) return shapedBoard(16, 16, THREE_PLAYER_SLOTS, THREE_PLAYER_STARTS)
  if (numOfPlayers === 5) return shapedBoard(28, 18, FIVE_PLAYER_SLOTS, FIVE_PLAYER_STARTS)
  return createBoard()
}

/** A board whose slots are drawn by hand rather than filling a rectangle. */
function shapedBoard(
  columns: number,
  rows: number,
  slots: readonly BoardSlot[],
  startSlots: readonly BoardStart[],
): Board {
  return {
    ...createBoard(columns, rows),
    slots,
    slotStep: TILE_SQUARES / 2,
    startSlots,
  }
}

export const boardWidth = (board: Board): number => board.columns * board.squareSize
/** Height of the map itself, not counting the track or the player areas. */
export const mapHeight = (board: Board): number => board.rows * board.squareSize

/**
 * How much taller the culture track band is drawn than its own aspect ratio
 * would give. The artwork is very wide and short, so at full board width its
 * natural height is only about one square, which reads as a thin strip even at
 * 100% zoom (issue #22). The client paints the image with
 * `background-size: 100% 100%`, so stretching the band simply grows the image
 * with it; cell centres stay at `trackHeight / 2` and zoom is unaffected.
 *
 * The current artwork (2572 x 216) is less wide than the one it replaced
 * (3349 x 215), so its natural aspect height is larger and a smaller factor
 * gives the same band. 1.3 keeps the printed band at the 164 px it had before.
 */
export const CULTURE_TRACK_SCALE = 1.3

/**
 * Height of the culture track band. The track image is drawn across the full
 * width of the map, so its height follows from its own aspect, then stretched
 * taller by {@link CULTURE_TRACK_SCALE} so the band is comfortable to read.
 */
export const cultureTrackHeight = (board: Board): number =>
  Math.round(
    (boardWidth(board) * CULTURE_TRACK.height * CULTURE_TRACK_SCALE) / CULTURE_TRACK.width,
  )

/** Top edge of the map. The culture track sits above it. */
export const mapTop = (board: Board): number =>
  cultureTrackHeight(board) + CULTURE_GAP_SQUARES * board.squareSize

/** Top edge of the player-area band. */
export const areaBandTop = (board: Board): number =>
  mapTop(board) + mapHeight(board) + AREA_GAP_SQUARES * board.squareSize

/** Full height of the drag surface: track, map and player areas, with gaps. */
export const boardHeight = (board: Board): number =>
  areaBandTop(board) + board.areaRows * board.squareSize

// ---------------------------------------------------------------------------
// The culture track
// ---------------------------------------------------------------------------

/**
 * The spaces of the culture track, measured off the artwork by finding the dark
 * divider columns in `Moderator/map/culturetrack.png`.
 *
 * There are 20 spaces between Start and Culture Victory, in three groups of 7,
 * 7 and 6 separated by the carved pillars. The first space is listed on its own
 * because the Start pillar sits between it and the Start panel and would
 * otherwise pull its centre left; the rest of the first group follows it.
 * Within a section the spaces are even, so each is given as the pixel span of
 * its section in the source image and divided up.
 *
 * Neither Java nor the AngularJS app had a culture track. It is a marker only:
 * nothing here enforces what it costs to advance or what happens at a
 * threshold, because those rules are not in the ported source.
 */
const CULTURE_SECTIONS: readonly { readonly from: number; readonly to: number; readonly cells: number }[] = [
  { from: 150, to: 237, cells: 1 },
  { from: 237, to: 937, cells: 6 },
  { from: 937, to: 1752, cells: 7 },
  { from: 1752, to: 2450, cells: 6 },
]

/** Spaces on the track, numbered 1 to 20. */
export const CULTURE_TRACK_CELLS = CULTURE_SECTIONS.reduce(
  (total, section) => total + section.cells,
  0,
)

/** Centre of each space as a fraction of the track image's width. */
const CULTURE_CELL_FRACTIONS: readonly number[] = CULTURE_SECTIONS.flatMap((section) => {
  const width = (section.to - section.from) / section.cells
  return Array.from(
    { length: section.cells },
    (_, index) => (section.from + (index + 0.5) * width) / CULTURE_TRACK.width,
  )
})

/**
 * Centre of the START panel, as a fraction of the track image's width.
 * Measured off `culturetrack.png` directly (the panel has no even
 * subdivisions to derive it from, unlike the spaces): the parchment
 * panel spans x 0..88 of 2572, centre fraction ~0.0171.
 */
const CULTURE_START_FRACTION = 0.0171

/**
 * The Culture Victory panel at the far right, measured the same way as START:
 * the parchment end panel spans x 2445..2550 of 2572, centre fraction ~0.9710.
 */
const CULTURE_VICTORY_FRACTION = 0.971

/**
 * Every position on the track, both end panels included, as fractions of the
 * image width. Index 0 is START; indices 1..20 are the spaces, matching the
 * 1-based numbering players use; index 21 is the Culture Victory panel.
 */
const CULTURE_POSITION_FRACTIONS: readonly number[] = [
  CULTURE_START_FRACTION,
  ...CULTURE_CELL_FRACTIONS,
  CULTURE_VICTORY_FRACTION,
]

/** The last position on the track: the Culture Victory panel. */
export const CULTURE_VICTORY_STEP = CULTURE_POSITION_FRACTIONS.length - 1

/** Bottom edge of the culture track band. */
export const cultureBandBottom = (board: Board): number => cultureTrackHeight(board)

/** Whether a point falls in the culture track band. */
export const inCultureBand = (board: Board, y: number): boolean =>
  y >= 0 && y < cultureBandBottom(board)

/**
 * Centre of one position, in board coordinates. `step` is 0 for START, then
 * 1-based for the grey spaces, matching the numbering players use when they
 * say "I am on 12".
 */
export function cultureCellCenter(
  board: Board,
  step: number,
): { readonly x: number; readonly y: number } {
  const index = Math.min(
    Math.max(Math.round(step), 0),
    CULTURE_POSITION_FRACTIONS.length - 1,
  )
  const fraction = CULTURE_POSITION_FRACTIONS[index] ?? 0
  return {
    x: Math.round(fraction * boardWidth(board)),
    y: Math.round(cultureTrackHeight(board) / 2),
  }
}

/**
 * The position a piece sits on, by its centre, or null when off the track.
 * 0 is START, 1..20 are the spaces.
 */
export function cultureStepOf(board: Board, piece: BoardPiece): number | null {
  const centreY = piece.y + piece.height / 2
  if (!inCultureBand(board, centreY)) return null

  const centreX = (piece.x + piece.width / 2) / boardWidth(board)
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (const [index, fraction] of CULTURE_POSITION_FRACTIONS.entries()) {
    const distance = Math.abs(fraction - centreX)
    if (distance < bestDistance) {
      bestDistance = distance
      best = index
    }
  }
  return best
}

// ---------------------------------------------------------------------------
// Player areas
// ---------------------------------------------------------------------------

/** One player's own space below the map. */
export interface BoardArea {
  readonly playerId: string
  readonly username: string
  readonly color: string | null
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The bit of an area that holds pieces, below the name. */
export const areaSlotRegion = (
  area: BoardArea,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } => ({
  x: area.x,
  y: area.y + AREA_LABEL_HEIGHT,
  width: area.width,
  height: area.height - AREA_LABEL_HEIGHT,
})

/** Just enough of a player to lay out their area. */
export interface AreaPlayer {
  readonly playerId: string
  readonly username: string
  readonly color: string | null
  readonly playernumber: number
}

/** Gutter between areas in the band, in pixels. */
const AREA_GUTTER = 8

/** Width of the shared Wonders area, in board coordinates. */
export const wondersAreaWidth = (board: Board): number =>
  WONDERS_AREA_SQUARES * board.squareSize

/**
 * Lays the players out in a band below the map, in player-number order, one
 * equal-width area each. Derived rather than stored, so it cannot drift out of
 * step when someone joins or withdraws.
 *
 * The rightmost slice of the band is reserved for the shared Wonders area (see
 * {@link wondersArea}), so the player areas share the width that is left and
 * shrink as more players join.
 */
export function playerAreas(
  board: Board,
  players: readonly AreaPlayer[],
): readonly BoardArea[] {
  if (players.length === 0) return []

  const gutter = AREA_GUTTER
  const top = areaBandTop(board)
  const height = board.areaRows * board.squareSize
  // Reserve the Wonders area (plus one gutter) at the right.
  const total = boardWidth(board) - wondersAreaWidth(board) - gutter
  const width = (total - gutter * (players.length - 1)) / players.length

  return [...players]
    .sort((a, b) => a.playernumber - b.playernumber || a.username.localeCompare(b.username))
    .map((player, index) => ({
      playerId: player.playerId,
      username: player.username,
      color: player.color,
      x: Math.round(index * (width + gutter)),
      y: top,
      width: Math.round(width),
      height,
    }))
}

/**
 * The shared Wonders area, pinned to the right of the player-area band. Every
 * wonder drawn at the start of the game — and any wonder placed from the
 * palette — lands here rather than in a hand. It is not owned by a player, so it
 * carries the {@link WONDERS_AREA_ID} sentinel and no colour.
 */
export function wondersArea(board: Board): BoardArea {
  const width = wondersAreaWidth(board)
  return {
    playerId: WONDERS_AREA_ID,
    username: 'Wonders',
    color: null,
    x: boardWidth(board) - width,
    y: areaBandTop(board),
    width,
    height: board.areaRows * board.squareSize,
  }
}

/** Whether a piece's centre lies inside the shared Wonders area. */
export function isInWondersArea(board: Board, piece: BoardPiece): boolean {
  const area = wondersArea(board)
  const x = piece.x + piece.width / 2
  const y = piece.y + piece.height / 2
  return x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height
}

/**
 * Every area in the band: the player areas and the shared Wonders area. This is
 * what the client draws and what piece placement tidies into, so both the map
 * view and the drop logic agree on where the Wonders area is.
 */
export function boardAreas(
  board: Board,
  players: readonly AreaPlayer[],
): readonly BoardArea[] {
  if (players.length === 0) return []
  return [...playerAreas(board, players), wondersArea(board)]
}

/** The area a point falls inside, if any. */
export function areaAt(
  areas: readonly BoardArea[],
  x: number,
  y: number,
): BoardArea | undefined {
  return areas.find(
    (area) =>
      x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height,
  )
}

/**
 * The next free slot in a player area, read row by row.
 *
 * Pieces dropped in an area tidy themselves into a grid, so five collected huts
 * line up instead of piling on top of each other. Freely moved pieces occupy
 * every slot they overlap. Falls back to the drop point when the area is full.
 */
export function nextFreeSlot(
  board: Board,
  area: BoardArea,
  pieces: readonly BoardPiece[],
  fallback: { readonly x: number; readonly y: number },
): readonly [x: number, y: number] {
  const region = areaSlotRegion(area)
  const slot = board.squareSize
  const columns = Math.max(1, Math.floor(region.width / slot))
  const rows = Math.max(1, Math.floor(region.height / slot))

  const taken = new Set<string>()
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = region.x + column * slot
      const y = region.y + row * slot
      if (
        pieces.some(
          (piece) =>
            piece.x < x + slot &&
            piece.x + piece.width > x &&
            piece.y < y + slot &&
            piece.y + piece.height > y,
        )
      ) {
        taken.add(`${column},${row}`)
      }
    }
  }

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (!taken.has(`${column},${row}`)) {
        return [region.x + column * slot, region.y + row * slot]
      }
    }
  }
  return [fallback.x, fallback.y]
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/**
 * Keeps a piece inside the surface. Half of it may hang over the edge, so a
 * marker can sit in the margin without disappearing.
 */
export function clampToBoard(
  board: Board,
  x: number,
  y: number,
  width: number,
  height: number,
): readonly [x: number, y: number] {
  const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max)
  return [
    clamp(Math.round(x), boardWidth(board) - width / 2),
    clamp(Math.round(y), boardHeight(board) - height / 2),
  ]
}

/**
 * Whether map square (column, row) lies on a playable slot. False for the hole
 * and the outside of a stepped board, where no slot covers the square.
 */
export function isMapCell(board: Board, column: number, row: number): boolean {
  return board.slots.some(
    (slot) =>
      column >= slot.x &&
      column < slot.x + TILE_SQUARES &&
      row >= slot.y &&
      row < slot.y + TILE_SQUARES,
  )
}

/**
 * The square a piece sits in, by its centre. `null` when off the map — which
 * includes the hole and the outside of a stepped board, where no slot covers
 * the square.
 */
export function squareOf(board: Board, piece: BoardPiece): string | null {
  const column = Math.floor((piece.x + piece.width / 2) / board.squareSize)
  const row = Math.floor((piece.y + piece.height / 2 - mapTop(board)) / board.squareSize)
  if (!isMapCell(board, column, row)) return null
  return `${columnLabel(column)}${row + 1}`
}

/** Where a piece is, in words: a culture space, a map square or a player's area. */
export function locationOf(
  board: Board,
  areas: readonly BoardArea[],
  piece: BoardPiece,
): string {
  const step = cultureStepOf(board, piece)
  if (step !== null) {
    if (step === 0) return 'culture START'
    if (step === CULTURE_VICTORY_STEP) return 'culture victory'
    return `culture ${step}`
  }

  const square = squareOf(board, piece)
  if (square !== null) return square

  const area = areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)
  if (area !== undefined) {
    return area.playerId === WONDERS_AREA_ID ? 'the Wonders area' : `${area.username}'s area`
  }

  return 'off the board'
}

export function findPiece(board: Board, pieceId: string): BoardPiece | undefined {
  return board.pieces.find((piece) => piece.id === pieceId)
}

// ---------------------------------------------------------------------------
// Map tiles: slots and orientation
// ---------------------------------------------------------------------------

/** Top-left corner of a slot, in board pixels. */
export function slotOrigin(board: Board, slot: BoardSlot): readonly [x: number, y: number] {
  return [slot.x * board.squareSize, mapTop(board) + slot.y * board.squareSize]
}

/**
 * Returns the playable slot nearest to a point, or undefined when the point is
 * not on one — outside the map, or over the hole. Keeping this calculation here
 * makes both automatic and manual tile placement use the same origin as the
 * coordinate grid.
 */
export function nearestSlotOrigin(
  board: Board,
  x: number,
  y: number,
): readonly [x: number, y: number] | undefined {
  const top = mapTop(board)
  const step = board.slotStep
  // x and y are the piece's top-left corner. Rounding that corner absorbs
  // small pointer offsets without moving a piece dropped exactly on a grid
  // boundary into the next slot.
  const slotX = Math.round(x / board.squareSize / step) * step
  const slotY = Math.round((y - top) / board.squareSize / step) * step
  const slot = board.slots.find((candidate) => candidate.x === slotX && candidate.y === slotY)
  return slot === undefined ? undefined : slotOrigin(board, slot)
}

/**
 * Where a civilization's starting tile goes, and which way it faces.
 *
 * The board carries one starting slot per player in playernumber order — four
 * corners clockwise from the top left on the full board, opposite corners on
 * the two-player board, the top and the two lower corners on the three-player
 * pyramid, and five slots around the hole on the five-player map. A board with
 * fewer starting slots than seats wraps, as five players used to share the four
 * corners.
 *
 * Starting tiles carry an arrow showing which way the tile goes, and it should
 * point in towards the middle. Every image file has the arrow on the bottom
 * edge pointing up — checked against all sixteen civ tiles and the physical
 * America tile in Civilization/Civs/america.jpg — so it is the rotation that
 * turns it: 0 up, 90 right, 180 down, 270 left. `createBoardForPlayers` builds
 * the tables, including the two-player board's arrows, which run along the long
 * axis at each other.
 *
 * The tile can be turned freely afterwards, so this is a starting point rather
 * than a constraint.
 */
export function startingCorner(
  board: Board,
  playernumber: number,
): { readonly x: number; readonly y: number; readonly rotation: Rotation } {
  const start =
    board.startSlots[(Math.max(playernumber, 1) - 1) % board.startSlots.length] ??
    board.startSlots[0]
  if (start === undefined) return { x: 0, y: 0, rotation: 0 }
  const [x, y] = slotOrigin(board, start)
  return { x, y, rotation: start.rotation }
}

/**
 * First free 4 x 4 slot, in the board's own order. Used when an exploration
 * tile is drawn: the system does not know which area the player is exploring,
 * so the tile lands somewhere there is room and is dragged into place from
 * there. The hole and the outside of a stepped board are not slots, so a drawn
 * tile never lands on them.
 *
 * Falls back to the first slot when the map is full.
 */
export function firstFreeSlot(board: Board): readonly [x: number, y: number] {
  const taken = new Set<string>()
  for (const piece of board.pieces) {
    if (piece.category !== 'tile' && piece.category !== 'civtile') continue
    const origin = nearestSlotOrigin(board, piece.x, piece.y)
    if (origin !== undefined) taken.add(`${origin[0]},${origin[1]}`)
  }

  for (const slot of board.slots) {
    const origin = slotOrigin(board, slot)
    if (!taken.has(`${origin[0]},${origin[1]}`)) return origin
  }
  const [first] = board.slots
  return first === undefined ? [0, mapTop(board)] : slotOrigin(board, first)
}

/**
 * Civilization name in the spreadsheet to the file name of its starting tile.
 *
 * The names do not line up: the sheet says "Americans" while the image is
 * called "america.png". The mapping is therefore written out in full rather
 * than guessed.
 */
const CIV_TILE_BY_NAME: Readonly<Record<string, string>> = {
  Americans: 'tiles/america',
  Arabs: 'tiles/arabia',
  Aztecs: 'tiles/Aztec',
  Chinese: 'tiles/china',
  Egyptians: 'tiles/egypt',
  England: 'tiles/England',
  French: 'tiles/France',
  Germans: 'tiles/germany',
  Greeks: 'tiles/greece',
  Indians: 'tiles/india',
  Japanese: 'tiles/japan',
  Mongols: 'tiles/mongolia',
  Romans: 'tiles/rome',
  Russians: 'tiles/russia',
  Spanish: 'tiles/spain',
  Zulu: 'tiles/Zulu',
}

export function civTileAssetId(civName: string): string | undefined {
  return CIV_TILE_BY_NAME[civName]
}

/**
 * Civilization name to the leader whose portrait marks its place on the
 * culture track.
 *
 * Neither Java nor the AngularJS app had leaders; the artwork under
 * Moderator/leaders was only ever used on the physical board. The file names
 * are a mix of leader and nation ("Genghis", but "japanese"), and of casing, so
 * the mapping is written out rather than derived.
 */
const LEADER_BY_CIV: Readonly<Record<string, string>> = {
  Americans: 'lincoln',
  Arabs: 'saladin',
  Aztecs: 'Aztec',
  Chinese: 'mao',
  Egyptians: 'cleopatra',
  England: 'Elizabeth',
  French: 'Napoleon',
  Germans: 'bismarck',
  Greeks: 'alexander',
  Indians: 'gandhi',
  Japanese: 'japanese',
  Mongols: 'Genghis',
  Romans: 'caesar',
  Russians: 'catherine',
  Spanish: 'isabella',
  Zulu: 'Zulu',
}

/** The five player colours the leader artwork comes in. */
const LEADER_COLOURS = new Set(['blue', 'green', 'purple', 'red', 'yellow'])

/**
 * The leader marker for a civilization in a player's colour, or undefined when
 * either is unknown. White has no leader artwork — it is the barbarian colour
 * and no player takes it.
 */
export function leaderAssetId(civName: string, color: string): string | undefined {
  const leader = LEADER_BY_CIV[civName]
  const colour = color.toLowerCase()
  if (leader === undefined || !LEADER_COLOURS.has(colour)) return undefined
  return `leaders/${leader}_${colour}`
}

/**
 * The board asset for a wonder, by its spreadsheet name. The wonder art is
 * named lower case, without spaces, without a leading "The" and with hyphens
 * stripped — the same rule `itemImage()` uses for the card art, and what the
 * files copied by `tools/board-assets.ps1` are called. Returns the id whether
 * or not the asset exists; the caller checks with {@link findBoardAsset}.
 */
export function wonderAssetId(wonderName: string): string {
  const file = wonderName
    .replace(/^The /, '')
    .replace(/[ -]/g, '')
    .toLowerCase()
  return `wonders/${file}`
}

/**
 * The number on a Tile card to the file name of its image.
 *
 * The files are called tile01 through tile14, then tile15a through tile21a,
 * then tile22b through tile25b, and finally Tile26b and Tile27b. The suffixes
 * separate the expansions, so the lookup goes by the number in the name.
 */
const TILE_BY_NUMBER = new Map<number, string>(
  BOARD_ASSETS.filter((asset) => asset.category === 'tile')
    .map((asset) => {
      const digits = /(\d+)/.exec(asset.id)
      return digits === null ? null : ([Number(digits[1]), asset.id] as const)
    })
    .filter((entry): entry is readonly [number, string] => entry !== null),
)

export function tileAssetIdForNumber(tileNumber: number): string | undefined {
  return TILE_BY_NUMBER.get(tileNumber)
}

// ---------------------------------------------------------------------------
// Replaying history
// ---------------------------------------------------------------------------

const withoutPiece = (pieces: readonly BoardPiece[], pieceId: string): BoardPiece[] =>
  pieces.filter((piece) => piece.id !== pieceId)

const insertAt = (
  pieces: readonly BoardPiece[],
  index: number,
  piece: BoardPiece,
): BoardPiece[] => {
  const next = [...pieces]
  next.splice(Math.min(Math.max(index, 0), next.length), 0, piece)
  return next
}

/** The piece with its production override set, or without the field when `value` is null. */
const withProductionOverride = (piece: BoardPiece, value: number | null): BoardPiece => {
  if (value !== null) return { ...piece, productionOverride: value }
  const { productionOverride: _cleared, ...rest } = piece
  return rest
}

/** The piece with its travel bookkeeping set, or without the field when `value` is null. */
const withMovement = (piece: BoardPiece, value: PieceMovement | null): BoardPiece => {
  if (value !== null) return { ...piece, movement: value }
  const { movement: _cleared, ...rest } = piece
  return rest
}

const UNDER_FIGURES: ReadonlySet<BoardPiece['category']> = new Set(['building', 'wonder', 'greatperson'])

/**
 * Where a building, wonder or Great Person goes in the stack when it would cover a figure: under the lowest figure it
 * overlaps, so the figure stays in front. `undefined` for anything else, and when no figure is covered: on top.
 */
export function indexUnderFigures(
  pieces: readonly BoardPiece[],
  piece: Pick<BoardPiece, 'category' | 'x' | 'y' | 'width' | 'height'>,
): number | undefined {
  if (!UNDER_FIGURES.has(piece.category)) return undefined
  const index = pieces.findIndex((other) =>
    other.category === 'figure' &&
    other.x < piece.x + piece.width && piece.x < other.x + other.width &&
    other.y < piece.y + piece.height && piece.y < other.y + other.height)
  return index < 0 ? undefined : index
}

/** Applies one change, moving the board forwards in time. */
export function applyChange(
  pieces: readonly BoardPiece[],
  change: BoardChange,
): readonly BoardPiece[] {
  switch (change.kind) {
    case 'place':
      if (change.index !== undefined) return insertAt(pieces, change.index, change.piece)
      return change.onTop ? [...pieces, change.piece] : [change.piece, ...pieces]
    case 'remove':
      return withoutPiece(pieces, change.piece.id)
    case 'move': {
      const piece = pieces.find((candidate) => candidate.id === change.pieceId)
      if (piece === undefined) return pieces
      const rest = withoutPiece(pieces, piece.id).map((other) => {
        const stilled = change.stilled?.find((candidate) => candidate.pieceId === other.id)
        if (stilled !== undefined) return withMovement(other, stilled.to)
        const token = change.tokens?.find((candidate) => candidate.pieceId === other.id)
        return token === undefined ? other : { ...other, x: token.to.x, y: token.to.y }
      })
      const placed =
        change.movement === undefined
          ? { ...piece, x: change.to.x, y: change.to.y }
          : withMovement({ ...piece, x: change.to.x, y: change.to.y }, change.movement.to)
      if (change.toIndex !== undefined) return insertAt(rest, change.toIndex, placed)
      return piece.category === 'tile' || piece.category === 'civtile'
        ? [placed, ...rest]
        : [...rest, placed]
    }
    case 'rotate':
      return pieces.map((piece) => {
        if (piece.id === change.pieceId) return { ...piece, rotation: change.to }
        const token = change.tokens?.find((candidate) => candidate.pieceId === piece.id)
        return token === undefined ? piece : { ...piece, x: token.to.x, y: token.to.y }
      })
    case 'owner':
      return pieces.map((piece) => piece.id === change.pieceId ? { ...piece, ownerId: change.to, ...(change.disabled === undefined ? {} : { disabled: change.disabled.to }) } : piece)
    case 'wonderCoins':
      return pieces.map((piece) => piece.id === change.pieceId ? { ...piece, coinTokens: change.to } : piece)
    case 'productionOverride':
      return pieces.map((piece) => piece.id === change.pieceId ? withProductionOverride(piece, change.to) : piece)
    case 'flip':
      return pieces.map((piece) => piece.id === change.pieceId ? { ...piece, ...change.to } : piece)
    case 'reorder': {
      const piece = pieces.find((candidate) => candidate.id === change.pieceId)
      if (piece === undefined) return pieces
      const rest = withoutPiece(pieces, piece.id)
      const tiles = rest.filter((other) => other.category === 'tile' || other.category === 'civtile')
      const ordinary = rest.filter((other) => other.category !== 'tile' && other.category !== 'civtile')
      const isTile = piece.category === 'tile' || piece.category === 'civtile'
      return isTile
        ? (change.toTop ? [...tiles, piece, ...ordinary] : [piece, ...tiles, ...ordinary])
        : (change.toTop ? [...tiles, ...ordinary, piece] : [...tiles, piece, ...ordinary])
    }
    case 'disband': {
      const rest = withoutPiece(pieces, change.figure.id)
      return change.marker === null ? rest : [...rest, change.marker]
    }
    case 'undoOf':
      return change.changes.reduceRight<readonly BoardPiece[]>((current, earlier) => revertChange(current, earlier), pieces)
    // Kept for games cleared before the clear action was removed (issue #14).
    case 'clear':
      return []
  }
}

/** Applies the inverse of one change, moving the board backwards in time. */
export function revertChange(
  pieces: readonly BoardPiece[],
  change: BoardChange,
): readonly BoardPiece[] {
  switch (change.kind) {
    case 'place':
      return withoutPiece(pieces, change.piece.id)
    case 'remove':
      return insertAt(pieces, change.index, change.piece)
    case 'move': {
      const piece = pieces.find((candidate) => candidate.id === change.pieceId)
      if (piece === undefined) return pieces
      const restored = { ...piece, x: change.from.x, y: change.from.y }
      return insertAt(
        withoutPiece(pieces, piece.id).map((other) => {
          const stilled = change.stilled?.find((candidate) => candidate.pieceId === other.id)
          if (stilled !== undefined) return withMovement(other, stilled.from)
          const token = change.tokens?.find((candidate) => candidate.pieceId === other.id)
          return token === undefined ? other : { ...other, x: token.from.x, y: token.from.y }
        }),
        change.fromIndex,
        change.movement === undefined
          ? restored
          : withMovement(restored, change.movement.from),
      )
    }
    case 'rotate':
      return pieces.map((piece) => {
        if (piece.id === change.pieceId) return { ...piece, rotation: change.from }
        const token = change.tokens?.find((candidate) => candidate.pieceId === piece.id)
        return token === undefined ? piece : { ...piece, x: token.from.x, y: token.from.y }
      })
    case 'owner':
      return pieces.map((piece) => piece.id === change.pieceId ? { ...piece, ownerId: change.from, ...(change.disabled === undefined ? {} : { disabled: change.disabled.from }) } : piece)
    case 'wonderCoins':
      return pieces.map((piece) => piece.id === change.pieceId ? { ...piece, coinTokens: change.from } : piece)
    case 'productionOverride':
      return pieces.map((piece) => piece.id === change.pieceId ? withProductionOverride(piece, change.from) : piece)
    case 'flip':
      return pieces.map((piece) => piece.id === change.pieceId ? { ...piece, ...change.from } : piece)
    case 'reorder': {
      const piece = pieces.find((candidate) => candidate.id === change.pieceId)
      if (piece === undefined) return pieces
      return insertAt(withoutPiece(pieces, piece.id), change.fromIndex, piece)
    }
    case 'disband': {
      const rest = change.marker === null ? pieces : withoutPiece(pieces, change.marker.id)
      return insertAt(rest, change.index, change.figure)
    }
    case 'undoOf':
      return change.changes.reduce<readonly BoardPiece[]>((current, later) => applyChange(current, later), pieces)
    // Kept for games cleared before the clear action was removed (issue #14).
    case 'clear':
      return change.pieces
  }
}

/**
 * The pieces as they stood after `step` changes. Step 0 is the empty board
 * the game started from; `history.length` is the present.
 *
 * Replaying from scratch is cheap because the board is small, and it avoids
 * keeping a snapshot per change.
 */
export function piecesAtStep(
  history: readonly BoardHistoryEntry[],
  step: number,
): readonly BoardPiece[] {
  let pieces: readonly BoardPiece[] = []
  for (const entry of history.slice(0, Math.max(0, Math.min(step, history.length)))) {
    pieces = applyChange(pieces, entry.change)
  }
  return pieces
}
