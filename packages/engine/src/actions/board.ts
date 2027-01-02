/**
 * Board actions.
 *
 * All of this is new — Java had no board model, only a link to a Google slide.
 * The reducers follow the same shape as the rest of the engine.
 *
 * Every player may move every piece, as at a physical table. The server checks
 * that the asset name exists in the manifest, so a client cannot put an
 * arbitrary image reference on the board.
 *
 * Every change is recorded in `board.history`, which makes two things possible:
 * undoing your own last change (with a matching redo), and stepping through the
 * whole game to see what the others did while you were away. The reducers do not
 * write the game log themselves — a turn is made of many small adjustments and the
 * log would drown. The board routes say the meaningful hand-made changes in it
 * through `announceManualBoardChange`.
 */

import { sacrificeGrantId } from '../russian-sacrifice.js'
import { spanishCreditsOf, spanishGrantAt, withoutSpanishGrant } from '../spanish-credit.js'
import type {
  Board,
  BoardArea,
  BoardChange,
  BoardHistoryEntry,
  BoardPiece,
  PieceMovement,
  Rotation,
} from '../board.js'
import {
  indexUnderFigures,
  applyChange,
  areaAt,
  boardUndoBlocked,
  boardAssetLimit,
  boardAreas,
  AREA_LABEL_HEIGHT,
  clampToBoard,
  columnLabel,
  faceOf,
  findBoardAsset,
  findPiece,
  locationOf,
  mapTop,
  nearestSlotOrigin,
  nextFreeSlot,
  nextRotation,
  remainingBoardAssetCount,
  revertChange,
  playerAreas,
  START_PLAYER_ID,
  whiteFigureCivilization,
  supplyPieces,
} from '../board.js'
import { cityFootprintsOf, mapCellOf, pieceColorOf } from '../blockade.js'
import { replaySheet, replaySheetApplied, sheetChangesOf, withSheetChanges } from '../coin-marker.js'
import type { SheetChange } from '../coin-marker.js'
import type { Cell } from '../blockade.js'
import { CARAVAN_ASSET_ID, FORTIFICATION_ASSET_ID, cityCentredAt, disbandOfferAt, enemyCityCentredAt, figureKindOf } from '../disband.js'
import type { DisbandOffer } from '../disband.js'
import type { EngineError } from '../errors.js'
import { MAX_PRODUCTION_OVERRIDE } from '../limits.js'
import { appendLog } from '../log.js'
import { deckWith } from '../item-number.js'
import { nextId, shuffle } from '../random.js'
import { claimsRelic } from '../relic-claims.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import type { Item } from '../item.js'
import type { EndedBattle, GameState, Playerhand, StartedBattle } from '../state.js'
import type { Battle } from '../battle.js'
import { initiateBattle } from './arena.js'
import { redoScoutKill, scoutKillUndoBlock, undoScoutKill, undoneScoutKillEndingAt } from '../loot-board.js'
import { findPlayer, hasUserAccess, withPlayer } from '../state.js'
import { communismLocksOf } from '../communism.js'
import { brandenburgForbiddenFor } from '../brandenburg.js'
import { repositionableFiguresOf } from '../build-reposition.js'
import { stackingLimitOf } from '../great-person-effects.js'
import {
  lockedReason,
  asGrouped,
  checkRoute,
  destinationTo,
  figureBelongsTo,
  figureMovementOptions,
  figureSpotIn,
  movementOf,
} from '../movement.js'
import type { MovementDestination } from '../movement.js'
import { openPhaseOf } from '../sot.js'
import { chooseTech, removeTech } from './player.js'
import { startMarkerOf, startPlayerOf, turnStatus } from '../turn.js'
import { mapTokensOf } from '../zheng-he.js'
import { carriedTileTokens, collectedTokenIds, returnCollectedCard, seedTileTokens, tileOnMap, turnedTileTokens } from './tile-tokens.js'

type ActionResult = Result<GameState, EngineError>

function withBoard(state: GameState, board: Board): GameState {
  return { ...state, board }
}

function requireAccess(state: GameState, playerId: string): EngineError | undefined {
  return hasUserAccess(state, playerId) ? undefined : { kind: 'NO_ACCESS', playerId }
}

/**
 * The areas for this game: one per player plus the shared Wonders area, derived
 * from the current player list. A new piece placed in any of them tidies into
 * its grid, so wonders collect in the Wonders area the same way huts collect in
 * a player's area. A piece moved there keeps its spot (issue #100).
 */
export function areasFor(state: GameState): readonly BoardArea[] {
  return boardAreas(state.board, state.players)
}

/**
 * The actor of a board change the engine makes on its own, such as taking back
 * what a civilization reveal placed. No player is this, so nobody's board Undo
 * can revert it (`undoLastBoardChange` only reverts the caller's own entries).
 */
export const BOARD_SYSTEM_ACTOR = 'System'

interface Recorded {
  readonly state: GameState
  readonly pieces: readonly BoardPiece[]
  readonly change: BoardChange
  readonly description: string
  /** False when the caller keeps the Sheet counter itself (the culture cards that take a coin with its marker). */
  readonly syncSheet?: boolean
}

/**
 * Writes one change into the board and appends it to the history.
 *
 * The caller works out the new pieces and the change that produced them; this
 * keeps the bookkeeping in one place.
 */
function record(
  input: { readonly playerId: string; readonly at?: string },
  recorded: Recorded,
): GameState {
  const { state } = recorded
  const player = findPlayer(state, input.playerId)
  const actor = input.playerId === BOARD_SYSTEM_ACTOR ? 'System' : player?.username
  const [id, rng] = nextId(state.rng)
  // A coin marker put into a player's area, or taken out of it, changes that player's Sheet counter
  const sheet = withSheetChanges(state, recorded.syncSheet === false ? [] : sheetChangesOf(state, recorded.change))

  return {
    ...sheet.state,
    rng,
    board: {
      ...state.board,
      pieces: recorded.pieces,
      history: [
        ...state.board.history,
        {
          id,
          at: input.at ?? null,
          playerId: input.playerId,
          username: actor ?? 'unknown',
          description: `${actor ?? 'Someone'} ${recorded.description}`,
          change: recorded.change,
          ...(sheet.applied.length === 0 ? {} : { sheet: sheet.applied }),
          logLength: state.log.length,
        },
      ],
      // A fresh change invalidates whatever undo the redo stack was offering
      // to bring back — the same way a text editor's redo dies once you type.
      redo: [],
    },
  }
}

/** The square's name as the board shows it: column letter, then the row counted from 1. */
export const squareName = (cell: Cell): string => `${columnLabel(cell.column)}${cell.row + 1}`

/**
 * What a travelling figure did, after the actor's name: "moved Army D3 → E3 → E4 (2 squares)" when the way is
 * known, "moved Army from D3 to E4 (2 squares)" when only the end points are (no route is ever invented).
 */
export function travelSentence(
  label: string,
  from: string,
  destination: MovementDestination,
  route: readonly Cell[] | undefined,
): string {
  const squares = `${destination.distance} ${destination.distance === 1 ? 'square' : 'squares'}`
  const path =
    route === undefined || route.length === 0
      ? `from ${from} to ${destination.label}`
      : [from, ...route.map(squareName)].join(' → ')
  return (
    `moved ${label} ${path} (${squares})` +
    (destination.contact === true ? ', onto another player\'s figures' : '')
  )
}

/**
 * Marks every board entry made since the history had `fromLength` entries as one group, so a single Undo or Redo
 * takes the whole group move back or brings it again. The group's id is that of its first entry.
 */
export function tagBoardGroup(state: GameState, fromLength: number): GameState {
  const first = state.board.history[fromLength]
  if (first === undefined) return state
  return {
    ...state,
    board: {
      ...state.board,
      history: state.board.history.map((entry, index) => (index >= fromLength ? { ...entry, group: first.id } : entry)),
    },
  }
}

/**
 * Adds a public log line for the board change just recorded, made in the name of `actorId`. The line is counted
 * into that history entry's `logLength`, so stepping back through the history keeps it with the move.
 */
export function announceBoardChange(
  state: GameState,
  actorId: string,
  text: string,
  at: string | undefined,
  options: {
    /** Names the actor with the civilization too ("Ola - Aztecs"), as the lines for hand-made changes do (#406). */
    readonly withCivilization?: boolean
    /** A simple change: an Undo inside the phase deletes this line instead of adding a "took back" line, and a Redo writes it again (#406). */
    readonly simple?: boolean
  } = {},
): GameState {
  const actor = findPlayer(state, actorId)
  const last = state.board.history.at(-1)
  if (actor === undefined || last === undefined) return state
  const line = `${options.withCivilization === true ? actorLabel(actor) : actor.username} ${text}`
  const logged = appendLog(state, {
    username: actor.username,
    playerId: actor.playerId,
    publicLog: line,
    createdAt: at ?? null,
  })
  const written = logged.log.at(-1)
  return {
    ...logged,
    board: {
      ...logged.board,
      history: [
        ...logged.board.history.slice(0, -1),
        {
          ...last,
          logLength: logged.log.length,
          ...(options.simple === true && written !== undefined ? { announced: [{ id: written.id, line }] } : {}),
        },
      ],
    },
  }
}

/** The player as the log names them for hand-made changes: "Ola - Aztecs", or just the name before a civilization is chosen. */
function actorLabel(actor: Playerhand): string {
  const civilization = actor.civilization?.name
  return civilization === undefined ? actor.username : `${actor.username} - ${civilization}`
}

/** The words of a history entry without the player's name in front: "moved Red army from E4 to H8". */
function sentenceOf(entry: BoardHistoryEntry): string {
  return entry.description.startsWith(`${entry.username} `) ? entry.description.slice(entry.username.length + 1) : entry.description
}

/**
 * Says in the public log what a player did by hand on the board (issue #406): a piece put down, moved between places,
 * turned, taken off, or a wonder's owner or a city's production changed. `before` is the state the change was made on,
 * `after` the result. Does nothing when no history entry was added, and for small adjustments that leave a piece where
 * it was (a nudge or re-drop on the same square, in the same area or on the same culture space). The lines are counted
 * into the new history entries, so stepping back through the history keeps them with the change.
 */
export function announceManualBoardChange(
  before: GameState,
  after: GameState,
  actorId: string,
  at: string | undefined,
  /** The whole public line, when it should not read "<name> <what the history says>". */
  publicLog?: string,
): GameState {
  const entry = after.board.history[before.board.history.length]
  const actor = findPlayer(after, actorId)
  if (entry === undefined || actor === undefined || after.board.history.length <= before.board.history.length) return after
  const change = entry.change
  if (change.kind === 'move') {
    const piece = findPiece(before.board, change.pieceId)
    if (piece === undefined) return after
    const areas = areasFor(before)
    const place = (point: { readonly x: number; readonly y: number }): string => locationOf(before.board, areas, { ...piece, ...point })
    if (place(change.from) === place(change.to)) return after
    // A figure put on another square by hand says so: it did not travel
    const onMap = (point: { readonly x: number; readonly y: number }): boolean => mapCellOf(before.board, { ...piece, ...point }) !== null
    if (publicLog === undefined && piece.category === 'figure' && onMap(change.from) && onMap(change.to)) {
      publicLog = `${actorLabel(actor)} placed ${piece.label} on ${place(change.to)} by hand (from ${place(change.from)}), without using movement`
    }
  } else if (change.kind !== 'place' && change.kind !== 'remove' && change.kind !== 'rotate' && change.kind !== 'owner' && change.kind !== 'productionOverride') {
    return after
  }
  // The first entry is what the player did. A piece the change took away or moved besides (a Great Person put on a
  // building or wonder removes it) is said in a line of its own, so no destruction goes unlogged; the hut and village
  // tokens a tile brings are not. Each line belongs to its entry, so each Undo step deletes exactly its own.
  const first = before.board.history.length
  // The line the reducer itself wrote when the start player marker changed hands belongs to the first entry, so an Undo takes them too
  const system = after.log
    .slice(before.log.length)
    .filter((written) => written.username === 'System' && written.publicLog.endsWith(' is now the start player'))
    .map((written) => ({ id: written.id, line: written.publicLog, system: true as const }))
  const lines = new Map<number, string>([[first, publicLog ?? `${actorLabel(actor)} ${sentenceOf(entry)}`]])
  after.board.history.forEach((candidate, index) => {
    if (index > first && (candidate.change.kind === 'remove' || candidate.change.kind === 'move')) {
      lines.set(index, `${actorLabel(actor)} ${sentenceOf(candidate)}`)
    }
  })
  let logged = after
  const written = new Map<number, { readonly id: string; readonly line: string }>()
  for (const [index, line] of lines) {
    logged = appendLog(logged, { username: actor.username, playerId: actor.playerId, publicLog: line, createdAt: at ?? null })
    const id = logged.log.at(-1)?.id
    if (id !== undefined) written.set(index, { id, line })
  }
  return {
    ...logged,
    board: {
      ...logged.board,
      history: logged.board.history.map((candidate, index) => {
        if (index < first) return candidate
        const mine = written.get(index)
        const all = mine === undefined ? undefined : index === first ? [...system, mine] : [mine]
        return { ...candidate, logLength: logged.log.length, ...(all === undefined ? {} : { announced: all }) }
      }),
    },
  }
}

// ---------------------------------------------------------------------------
// Placing
// ---------------------------------------------------------------------------

export interface PlacePieceInput {
  readonly playerId: string
  readonly assetId: string
  readonly x: number
  readonly y: number
  readonly rotation?: Rotation
  /**
   * Assigns the piece's owner at the moment it is placed — Egypt's own
   * starting wonder, per issue #172 (`drawWonderToBoard`'s own-area
   * destination). Every other caller places a piece unowned, exactly as
   * before; ownership is then set later, explicitly, through
   * {@link setWonderOwner}.
   */
  readonly ownerId?: string
  /** ISO timestamp for the history. The engine itself stays pure. */
  readonly at?: string
}

/** Puts a new piece on the board, on top of the stack. */
export function placePiece(state: GameState, input: PlacePieceInput): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)

  const asset = findBoardAsset(input.assetId)
  if (asset === undefined) {
    return err({ kind: 'BOARD_ASSET_NOT_FOUND', assetId: input.assetId })
  }
  // Checked before the limit so the wrong civ is told why, not "none left"
  const owningCivilization = whiteFigureCivilization(asset.id)
  if (
    owningCivilization !== undefined &&
    findPlayer(state, input.playerId)?.civilization?.name !== owningCivilization
  ) {
    return err({
      kind: 'BOARD_ASSET_CIV_ONLY',
      assetId: input.assetId,
      civilization: owningCivilization,
    })
  }
  const remaining = remainingBoardAssetCount(asset, supplyPieces(state.board.pieces, input.playerId), state.numOfPlayers)
  if (remaining !== undefined && remaining === 0) {
    return err({
      kind: 'BOARD_ASSET_LIMIT_REACHED',
      assetId: input.assetId,
      limit: boardAssetLimit(asset, state.numOfPlayers) ?? 0,
    })
  }

  const placed = placeUnchecked(state, input)
  if (placed === undefined) {
    return err({ kind: 'BOARD_ASSET_NOT_FOUND', assetId: input.assetId })
  }
  // A second start player marker dropped in another area takes over
  // The id comes from the history entry, not from the position: map tiles go underneath
  const change = placed.board.history.at(-1)?.change
  if (change?.kind !== 'place') return ok(placed)
  return ok(replaceUnderGreatPerson(announceStartPlayer(state, placed, change.piece.id), change.piece.id, input, null))
}

/**
 * The same as `placePiece`, but without the access check and without a Result.
 *
 * Used by the engine itself when one action puts a piece down as a consequence
 * of something else — a drawn exploration tile, or the starting tile of a
 * civilization being revealed. Access has already been checked by the caller.
 *
 * Returns `undefined` when the asset does not exist.
 */
export function placeUnchecked(
  state: GameState,
  input: PlacePieceInput & {
    /**
     * Who the piece is attributed to (`BoardPiece.placedBy`). Left out, it is
     * `playerId`, as for every other caller. A flip that replaces a piece
     * passes the old piece's value, so combat bonus and building count stay
     * with the original placer; `null` keeps a piece with no placer unattributed.
     */
    readonly placedBy?: string | null
    /** The map tile a hut or village was put on (issue #364): `BoardPiece.tileId`. */
    readonly tileId?: string
    /** Puts the piece at this place of the stack instead of on top, so it lies under the pieces from there on (a disaster token under a figure). */
    readonly index?: number
  },
): GameState | undefined {
  const asset = findBoardAsset(input.assetId)
  if (asset === undefined) return undefined

  const [id, rng] = nextId(state.rng)
  const withId: GameState = { ...state, rng }

  // Dropping a piece in a player area tidies it into the next free slot
  const areas = areasFor(state)
  const area = areaAt(areas, input.x + asset.width / 2, input.y + asset.height / 2)
  const mapOrigin =
    asset.category === 'tile' || asset.category === 'civtile'
      ? nearestSlotOrigin(state.board, input.x, input.y)
      : undefined
  const wanted =
    mapOrigin !== undefined
      ? { x: mapOrigin[0], y: mapOrigin[1] }
      : area === undefined
        ? { x: input.x, y: input.y }
      : (() => {
          const [slotX, slotY] = nextFreeSlot(state.board, area, state.board.pieces, {
            x: input.x,
            y: input.y,
          })
          return { x: slotX, y: slotY }
        })()

  const [x, y] = clampToBoard(state.board, wanted.x, wanted.y, asset.width, asset.height)

  const piece: BoardPiece = {
    id,
    assetId: asset.id,
    path: asset.path,
    label: asset.label,
    category: asset.category,
    x,
    y,
    width: asset.width,
    height: asset.height,
    rotation: input.rotation ?? 0,
    placedBy: input.placedBy === undefined ? input.playerId : input.placedBy,
    ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
    ...(input.tileId !== undefined ? { tileId: input.tileId } : {}),
  }

  // Map tiles go under everything else, or they would cover the pieces on them
  const onTop = asset.category !== 'tile' && asset.category !== 'civtile'
  const slot = input.index ?? indexUnderFigures(state.board.pieces, piece)
  const pieces =
    slot !== undefined
      ? [...state.board.pieces.slice(0, slot), piece, ...state.board.pieces.slice(slot)]
      : onTop
        ? [...state.board.pieces, piece]
        : [piece, ...state.board.pieces]

  return record(input, {
    state: withId,
    pieces,
    change: { kind: 'place', piece, onTop, ...(slot === undefined ? {} : { index: slot }) },
    description: `placed ${piece.label} at ${locationOf(state.board, areas, piece)}`,
  })
}

// ---------------------------------------------------------------------------
// Moving
// ---------------------------------------------------------------------------

export interface MovePieceInput {
  readonly playerId: string
  readonly pieceId: string
  readonly x: number
  readonly y: number
  /**
   * Set to `false` to move the piece to exactly `x`/`y`, bypassing the map-tile
   * "snap to nearest slot" snap below. Left out (or set to anything else) keeps
   * today's map-tile snapping, so every existing caller is unaffected.
   *
   * Used by the keyboard arrow-key nudge (issue #193): a nudge should move the
   * piece by exactly the requested step, not be re-snapped to the nearest map
   * tile the way a mouse drop is.
   */
  readonly snap?: boolean
  readonly at?: string
}

/**
 * Why `figure` may not be put on `cell` by hand, or `undefined` when it may. By hand means without spending movement
 * (human 2026-12-23): only the player's own figure, and not while their Movement phase is the open one (the figure
 * travels then). It does not get round the rules on where a figure may be: never the centre of a city, never out of a
 * square Communism has locked, never into outskirts the Brandenburg Gate guards, and not while the figure still has to
 * be put next to a new city. Nothing else happens on the square: no hut, village or battle.
 */
function handPlacementRefusal(state: GameState, playerId: string, figure: BoardPiece, cell: Cell): string | undefined {
  const player = findPlayer(state, playerId)
  if (player === undefined || !figureBelongsTo(player, figure)) return `${figure.label} is not one of your figures.`
  if (openPhaseOf(state, playerId) === 'MOVEMENT') {
    return 'In your Movement phase a figure travels: tap a destination, then Move.'
  }
  const colour = player.color?.toLowerCase() ?? ''
  if (cityCentredAt(state.board, colour, cell) !== undefined || enemyCityCentredAt(state.board, colour, cell) !== undefined) {
    return `${figure.label} cannot stand on the centre of a city.`
  }
  const from = mapCellOf(state.board, figure)
  const same = (a: Cell, b: Cell | null): boolean => b !== null && a.column === b.column && a.row === b.row
  if (communismLocksOf(state).some((locked) => same(locked, from))) {
    return `${figure.label} is locked by Communism this turn and may not leave its square.`
  }
  if (brandenburgForbiddenFor(state, playerId).some((guarded) => same(guarded, cell))) {
    return `${figure.label} cannot end there: the Brandenburg Gate guards those outskirts.`
  }
  const waiting = repositionableFiguresOf(state, player).some(
    (entry) => entry.pieceId === figure.id && entry.required === true && entry.squares.length > 0,
  )
  return waiting ? `${figure.label} stands on your new city: put it on one of the blue squares first.` : undefined
}

/**
 * Moves a piece. Ordinary pieces come to the top, while map tiles remain in
 * the bottom tile stratum so they cannot cover pieces placed on them.
 */
export function movePiece(state: GameState, input: MovePieceInput): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)

  const before = state.board.pieces.find((piece) => piece.id === input.pieceId)
  const moved = movePieceUnchecked(state, input)
  if (moved === undefined) {
    return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  }
  // A figure that changes map square without travelling: its owner's correction by hand, outside their Movement phase.
  // Arranging inside its own square, and moving to or from a player area, stay free.
  if (before?.category === 'figure') {
    const fromCell = mapCellOf(state.board, before)
    const after = moved.board.pieces.find((piece) => piece.id === input.pieceId)
    const toCell = after === undefined ? null : mapCellOf(moved.board, after)
    if (fromCell !== null && toCell !== null && (fromCell.column !== toCell.column || fromCell.row !== toCell.row)) {
      const reason = handPlacementRefusal(state, input.playerId, before, toCell)
      if (reason !== undefined) return err({ kind: 'FIGURE_MOVE_ILLEGAL', reason })
    }
  }
  // Only a marker that arrives on a square replaces what is there: a nudge or a re-drop on its own square leaves it alone
  const from = before === undefined ? null : mapCellOf(state.board, before)
  const placed = replaceUnderGreatPerson(announceStartPlayer(state, moved, input.pieceId), input.pieceId, input, from)
  // A tile that has just come onto a map slot from somewhere else (a player area) gets its hut and village
  // tokens, once. Setting a tile that already lies on the map into another slot changes nothing (issue #364).
  return ok(
    before?.category === 'tile' && !tileOnMap(state.board, before)
      ? seedTileTokens(placed, input.pieceId, input.playerId, ...(input.at === undefined ? [] : [input.at]))
      : placed,
  )
}

/**
 * The same as `movePiece`, but without the access check and without a Result.
 * Used by the engine itself when a rule moves a piece, such as the start player
 * marker at the start of a turn; the caller has checked access.
 *
 * Returns `undefined` when the piece does not exist.
 */
export function movePieceUnchecked(
  state: GameState,
  input: MovePieceInput,
): GameState | undefined {
  const fromIndex = state.board.pieces.findIndex((piece) => piece.id === input.pieceId)
  const piece = state.board.pieces[fromIndex]
  if (piece === undefined) return undefined

  const areas = areasFor(state)
  const others = state.board.pieces.filter((other) => other.id !== piece.id)
  const wanted = (() => {
    // Culture-track markers are placed freely, not snapped to a space: they fall
    // through to the raw-drop case below, so the player decides the exact spot
    // (see decisions.md, 2026-09-17). The step is still read off the position
    // for the log by `cultureStepOf`.

    // The keyboard nudge (issue #193) opts out of snapping: it wants the piece
    // to move by exactly the requested amount, not be re-snapped to the nearest
    // map tile the way a mouse drop is.
    if (input.snap === false) return { x: input.x, y: input.y }

    // Dropped on the map: a 4 x 4 tile snaps to the nearest playable slot, the
    // same as placement does. The hole and the outside of a stepped board have
    // no slot, so a tile dropped there keeps its raw coordinates. Ordinary
    // pieces keep their raw drop coordinates too, in a player area as on the map,
    // so the player can arrange the area freely (issue #100).
    if (piece.category === 'tile' || piece.category === 'civtile') {
      const mapOrigin = nearestSlotOrigin(state.board, input.x, input.y)
      if (mapOrigin !== undefined) {
        return { x: mapOrigin[0], y: mapOrigin[1] }
      }
    }
    return { x: input.x, y: input.y }
  })()

  const [x, y] = clampToBoard(state.board, wanted.x, wanted.y, piece.width, piece.height)
  const moved: BoardPiece = { ...piece, x, y }
  // Map tiles must remain beneath cities, buildings and other pieces even
  // after they are moved. Ordinary pieces come to the top when picked up,
  // but a building, wonder or Great Person never on top of a figure.
  const toIndex = indexUnderFigures(others, moved)
  const pieces = piece.category === 'tile' || piece.category === 'civtile'
    ? [moved, ...others]
    : toIndex === undefined
      ? [...others, moved]
      : [...others.slice(0, toIndex), moved, ...others.slice(toIndex)]

  const from = locationOf(state.board, areas, piece)
  const to = locationOf(state.board, areas, moved)
  // The hut and village tokens on a map tile go with it (issue #364)
  const carried = carriedTileTokens(state.board, piece, x, y, collectedTokenIds(state))
  const shifted = new Map(carried.map((token) => [token.pieceId, token.to]))
  const withTokens = pieces.map((other) => {
    const to = shifted.get(other.id)
    return to === undefined ? other : { ...other, x: to.x, y: to.y }
  })

  return record(input, {
    state,
    pieces: withTokens,
    change: {
      kind: 'move',
      pieceId: piece.id,
      from: { x: piece.x, y: piece.y },
      to: { x, y },
      fromIndex,
      ...(toIndex === undefined ? {} : { toIndex }),
      ...(carried.length === 0 ? {} : { tokens: carried }),
    },
    description:
      from === to
        ? `nudged ${piece.label} in ${to}`
        : `moved ${piece.label} from ${from} to ${to}`,
  })
}

// ---------------------------------------------------------------------------
// With travel speed (issue #302)
// ---------------------------------------------------------------------------

export interface TravelFigureInput {
  readonly playerId: string
  readonly pieceId: string
  /** The figures moving together when this is one step of a stack's move; alone when absent. The caller's, never a request's. */
  readonly together?: readonly string[]
  /** For a walk made again: it was part of a group's move. */
  readonly grouped?: boolean
  /** False when the caller writes the public log line itself (a group move names all its figures in one). */
  readonly announce?: boolean

  /** The destination map square, zero based from the map's top-left corner. */
  readonly column: number
  readonly row: number
  /**
   * The squares to enter, in order, excluding the start and ending on the destination. The whole route is
   * checked and its length charged, so a longer detour costs more than the shortest way. When absent the
   * shortest distance is charged and no route is recorded: the way taken is unknown, so none is invented.
   */
  readonly route?: readonly Cell[]
  /**
   * Disband the figure on arrival (Fame and Fortune p. 7): only onto a centre square
   * of the player's own city, for an army or a scout. The web asks first.
   */
  readonly disband?: boolean
  /** The move ends the figure's movement for the turn whatever the square, as taking a relic does. */
  readonly endsMove?: boolean
  readonly at?: string
  /** A walk made again by a rewind (Communism): no game was saved before it, so it cannot be rewound to. */
  readonly replayed?: boolean
  /** For a walk made again: which of the player's other part-way figures it ends the move of. */
  readonly stills?: (pieceId: string) => boolean
}

export interface MoveFigureWithMovementInput {
  /** Movement bookkeeping of figures that stay where they are, written in the same history entry. */
  readonly companions?: readonly { readonly pieceId: string; readonly from: PieceMovement | null; readonly to: PieceMovement }[]
  readonly playerId: string
  readonly pieceId: string
  readonly x: number
  readonly y: number
  /** The raw travel bookkeeping before the move, for an exact undo. */
  readonly movementFrom: PieceMovement | null
  /** The bookkeeping after it; `null` clears the field, as an undo does. */
  readonly movementTo: PieceMovement | null
  /** The squares entered, for an enforced route (issue #362). */
  readonly route?: readonly Cell[]
  /**
   * Set when this spends movement by travel or exploring: which of the player's other figures lose the rest of a move
   * they are part way through. Those moving together with this one do not.
   */
  readonly stills?: (pieceId: string) => boolean
  /** What the history line says, after the actor's name and a space. */
  readonly description: string
  readonly at?: string
  /** The game this walk was made from (`BoardChange`); only ordinary travel passes it. */
  readonly rev?: number
}

/** The player's figures `stills` names that have spent movement this turn and are not locked yet, each with the lock. */
function partWay(
  state: GameState,
  playerId: string,
  moverId: string,
  stills: (pieceId: string) => boolean,
): readonly { readonly pieceId: string; readonly from: PieceMovement | null; readonly to: PieceMovement }[] {
  const player = findPlayer(state, playerId)
  if (player === undefined) return []
  const turnNumber = turnStatus(state).currentTurn
  return state.board.pieces.flatMap((piece) => {
    if (piece.id === moverId || !figureBelongsTo(player, piece) || !stills(piece.id)) return []
    const spent = movementOf(piece, turnNumber)
    if (spent === null || spent.locked || spent.used === 0) return []
    return [{ pieceId: piece.id, from: piece.movement ?? null, to: { ...spent, locked: true, endedByAnother: true as const } }]
  })
}

/**
 * Moves a figure and writes its travel bookkeeping in the same board history
 * entry. Used by the enforced travel route, and by an assisted card (Galileo)
 * that moves figures by its own rule. No rule is checked here; the caller has.
 */
export function moveFigureWithMovementUnchecked(
  state: GameState,
  input: MoveFigureWithMovementInput,
): GameState | undefined {
  const fromIndex = state.board.pieces.findIndex((candidate) => candidate.id === input.pieceId)
  const piece = state.board.pieces[fromIndex]
  if (piece === undefined) return undefined

  const x = Math.round(input.x)
  const y = Math.round(input.y)
  const moved: BoardPiece =
    input.movementTo === null
      ? (() => {
          const { movement: _cleared, ...rest } = piece
          return { ...rest, x, y }
        })()
      : { ...piece, x, y, movement: input.movementTo }
  const stilled = [
    ...(input.stills === undefined ? [] : partWay(state, input.playerId, piece.id, input.stills)),
    ...(input.companions ?? []),
  ]
  const others = state.board.pieces
    .filter((candidate) => candidate.id !== piece.id)
    .map((candidate) => {
      const closed = stilled.find((entry) => entry.pieceId === candidate.id)
      return closed === undefined ? candidate : { ...candidate, movement: closed.to }
    })
  const pieces = [...others, moved]

  return record(input, {
    state,
    pieces,
    change: {
      kind: 'move',
      pieceId: piece.id,
      from: { x: piece.x, y: piece.y },
      to: { x, y },
      fromIndex,
      movement: { from: input.movementFrom, to: input.movementTo },
      ...(stilled.length === 0 ? {} : { stilled }),
      ...(input.route === undefined ? {} : { route: input.route.map(({ column, row }) => ({ column, row })) }),
      ...(input.rev === undefined ? {} : { rev: input.rev }),
    },
    description: input.description,
  })
}

/**
 * A walk made again as far as `route` goes, for a Defection that strikes the figure part of the way: the figure is put on
 * the last square whether or not it could end its move there (`pull-back.ts`).
 */
export function placeWalkedFigure(
  state: GameState,
  input: {
    readonly playerId: string
    readonly pieceId: string
    readonly route: readonly Cell[]
    /** The walk was part of a group's move. */
    readonly grouped?: boolean
    readonly at?: string
    readonly stills?: (pieceId: string) => boolean
  },
): ActionResult {
  const piece = findPiece(state.board, input.pieceId)
  const square = input.route.at(-1)
  if (piece === undefined || square === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  const turnNumber = turnStatus(state).currentTurn
  const [x, y] = figureSpotIn(state.board, square, piece)
  const moved = moveFigureWithMovementUnchecked(state, {
    playerId: input.playerId,
    pieceId: piece.id,
    x,
    y,
    movementFrom: piece.movement ?? null,
    movementTo: {
      turn: turnNumber,
      used: (movementOf(piece, turnNumber)?.used ?? 0) + input.route.length,
      locked: false,
      reason: 'travel',
      ...(input.grouped === true || movementOf(piece, turnNumber)?.grouped === true ? { grouped: true as const } : {}),
    },
    route: input.route,
    ...(input.stills === undefined ? {} : { stills: input.stills }),
    description: `moved ${piece.label} to ${squareName(square)}`,
    ...(input.at === undefined ? {} : { at: input.at }),
  })
  return moved === undefined ? err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId }) : ok(moved)
}

/**
 * Moves one of the player's own figures on the map by the Movement rules: a
 * cardinal path within its travel speed, no illegal water, and only while the
 * figure has not moved this turn. The board history entry holds the position and
 * the spent allowance together, so one Undo gives both back.
 */
export function travelFigure(state: GameState, input: TravelFigureInput): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)
  const player = findPlayer(state, input.playerId)
  const piece = findPiece(state.board, input.pieceId)
  if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId: input.playerId })
  if (piece === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })

  const turnNumber = turnStatus(state).currentTurn
  if (!figureBelongsTo(player, piece)) {
    return err({
      kind: 'FIGURE_MOVE_ILLEGAL',
      reason: `${piece.label} is not one of your figures on the map.`,
    })
  }
  const saved = movementOf(piece, turnNumber)
  if (saved?.locked === true) {
    return err({ kind: 'FIGURE_MOVE_ILLEGAL', reason: lockedReason(piece.label, saved) })
  }
  const movementPlayer = {
    ...player,
    stackingLimit: stackingLimitOf(state, player),
  }
  // A step of a group's move: the figure walks at the group's speed, and stays a figure that moved in one this turn
  const walker = input.grouped === true || (input.together?.length ?? 0) > 1 ? asGrouped(piece, turnNumber) : piece
  const grouped = movementOf(walker, turnNumber)?.grouped === true
  const options = figureMovementOptions(
    state.board,
    movementPlayer,
    walker,
    turnNumber,
    communismLocksOf(state),
    brandenburgForbiddenFor(state, input.playerId),
  )
  if (options === null) {
    return err({
      kind: 'FIGURE_MOVE_ILLEGAL',
      reason: `${piece.label} is not on the map.`,
    })
  }
  const locks = communismLocksOf(state)
  const forbidden = brandenburgForbiddenFor(state, input.playerId)
  let destination: MovementDestination | undefined
  let route: readonly Cell[] | undefined
  if (input.route !== undefined) {
    // An explicit route is charged at its own length and must end where the request says.
    const checked = checkRoute(state.board, movementPlayer, walker, turnNumber, input.route, locks, forbidden)
    if (!checked.ok) return err({ kind: 'FIGURE_MOVE_ILLEGAL', reason: checked.reason })
    if (checked.destination.column !== input.column || checked.destination.row !== input.row) {
      return err({
        kind: 'FIGURE_MOVE_ILLEGAL',
        reason: `The route ends on ${checked.destination.label}, not on the square asked for.`,
      })
    }
    destination = checked.destination
    route = checked.route
  } else {
    destination = destinationTo(options, { column: input.column, row: input.row })
  }
  if (destination === undefined) {
    return err({
      kind: 'FIGURE_MOVE_ILLEGAL',
      reason: `That square is not a legal destination for ${piece.label} this turn.`,
    })
  }
  const cityOffer = disbandOfferAt(state.board, player.color, piece, destination)
  // Nobody stands on the centre of a city (human 2026-12-14): a figure that arrives on the centre of its own city is disbanded there
  if (cityOffer !== undefined && input.disband !== true && destination.contact !== true) {
    return err({
      kind: 'FIGURE_MOVE_ILLEGAL',
      reason: `${piece.label} cannot stand on the centre of ${cityOffer.cityLabel}: disband it there, for a ${cityOffer.marker} marker.`,
    })
  }
  const offer = input.disband === true ? cityOffer : undefined
  if (input.disband === true && (offer === undefined || destination.contact === true)) {
    return err({
      kind: 'FIGURE_MOVE_ILLEGAL',
      reason:
        offer === undefined
          ? `${piece.label} can only be disbanded on a centre square of one of your own cities.`
          : `Another player's figures stand on ${destination.label}: settle the battle before disbanding there.`,
    })
  }

  // The first free spot on the square, so a figure that arrives on another's square does not hide it
  const [x, y] = figureSpotIn(state.board, { column: input.column, row: input.row }, piece)
  const used = (saved?.used ?? 0) + destination.distance
  // Movement is a pool: the figure may move again while it has speed left. It is locked once the pool is
  // spent, or at once when the move ended on a hut, a village or another player's figures.
  const locked = destination.ends === true || input.endsMove === true || used >= options.speed
  const movement: PieceMovement = { turn: turnNumber, used, locked, reason: 'travel', ...(grouped ? { grouped } : {}) }
  const areas = areasFor(state)
  const moved = moveFigureWithMovementUnchecked(state, {
    playerId: input.playerId,
    pieceId: piece.id,
    x,
    y,
    movementFrom: piece.movement ?? null,
    movementTo: movement,
    ...(route === undefined ? {} : { route }),
    ...(input.replayed === true ? {} : { rev: state.rev }),
    stills: input.replayed === true ? (input.stills ?? (() => false)) : (id) => !(input.together ?? [piece.id]).includes(id),
    description: travelSentence(piece.label, locationOf(state.board, areas, piece), destination, route),
    ...(input.at === undefined ? {} : { at: input.at }),
  })
  if (moved === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  // Everyone sees where the figure went, square by square, in the public log as well as the board history
  const announced =
    input.announce === false
      ? moved
      : announceBoardChange(
          moved,
          input.playerId,
          travelSentence(piece.label, locationOf(state.board, areas, piece), destination, route),
          input.at,
          { simple: true },
        )
  if (offer === undefined) return ok(announced)
  const disbanded = disbandUnchecked(announced, input, piece.id, destination, offer)
  return disbanded === undefined
    ? err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
    : ok(disbanded)
}

/**
 * Takes a figure that has just arrived on a centre of its own city off the board and,
 * when the city has no fortification or caravan yet, puts the marker for the
 * figure's kind on that square (Fame and Fortune p. 7). One board history entry
 * after the move, so the first board Undo leaves the figure standing on the centre
 * and the second takes the move back. No rule is checked here; `travelFigure` has.
 */
function disbandUnchecked(
  state: GameState,
  input: { readonly playerId: string; readonly at?: string },
  figureId: string,
  cell: Cell,
  offer: DisbandOffer,
): GameState | undefined {
  const index = state.board.pieces.findIndex((candidate) => candidate.id === figureId)
  const figure = state.board.pieces[index]
  if (figure === undefined) return undefined
  const assetId = offer.marker === 'caravan' ? CARAVAN_ASSET_ID : FORTIFICATION_ASSET_ID
  const asset = offer.existing === undefined ? findBoardAsset(assetId) : undefined

  let next = state
  let marker: BoardPiece | null = null
  if (asset !== undefined) {
    const [id, rng] = nextId(state.rng)
    next = { ...state, rng }
    marker = {
      id,
      assetId: asset.id,
      path: asset.path,
      label: asset.label,
      category: asset.category,
      x: Math.round((cell.column + 0.5) * state.board.squareSize - asset.width / 2),
      y: Math.round(mapTop(state.board) + (cell.row + 0.5) * state.board.squareSize - asset.height / 2),
      width: asset.width,
      height: asset.height,
      rotation: 0,
      placedBy: input.playerId,
    }
  }
  const rest = next.board.pieces.filter((candidate) => candidate.id !== figureId)
  const what = offer.marker === 'caravan' ? 'sending a caravan to' : 'fortifying'
  return record(input, {
    state: next,
    pieces: marker === null ? rest : [...rest, marker],
    change: { kind: 'disband', figure, index, marker },
    description:
      `disbanded ${figure.label} in ${offer.cityLabel}, ` +
      (marker !== null
        ? `${what} the city`
        : `which already has a ${offer.existing?.assetId === CARAVAN_ASSET_ID ? 'caravan' : 'fortification'}, so nothing is gained`),
  })
}

/**
 * A Great Person placed on a building, a wonder or another Great Person replaces it (base rules
 * p. 18, as described on p. 17; the human chose this over covering it). The old piece is taken off
 * as the board history entry after the move, so the board Undo gives it back one step at a time: a
 * building or wonder is removed (a wonder is destroyed for good), another Great Person is held in
 * reserve, which is the player's own area (it has no effect off the map). Only on a square in the
 * outskirts of a city of the player who placed it, and never another player's wonder: a drag that
 * ends anywhere else is the plain move it was before. `from` is the map square a moved marker came
 * from, `null` for a marker that was just placed or came from off the map: a marker that stays on
 * its square (a nudge, a drop in the same place) replaces nothing, so a building left beside a
 * marker on purpose is not removed by straightening it.
 */
function replaceUnderGreatPerson(
  state: GameState,
  personId: string,
  input: { readonly playerId: string; readonly at?: string },
  from: { readonly column: number; readonly row: number } | null,
): GameState {
  const person = state.board.pieces.find((piece) => piece.id === personId)
  if (person === undefined) return state
  const player = findPlayer(state, input.playerId)
  const colour = player?.color?.toLowerCase()
  const cell = mapCellOf(state.board, person)
  if (player === undefined || colour === undefined || cell === null) return state
  if (from !== null && from.column === cell.column && from.row === cell.row) return state

  const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === input.playerId)
  let next = state
  for (const old of piecesReplacedByGreatPerson(state, { playerId: input.playerId, colour }, person)) {
    if (old.category === 'greatperson') {
      // Held in reserve: back in the player's own area, tidied into the next free slot
      if (area === undefined) continue
      const [slotX, slotY] = nextFreeSlot(next.board, area, next.board.pieces, {
        x: area.x + 20,
        y: area.y + AREA_LABEL_HEIGHT + 10,
      })
      const reserved = movePieceUnchecked(next, {
        playerId: input.playerId,
        pieceId: old.id,
        x: slotX,
        y: slotY,
        ...(input.at === undefined ? {} : { at: input.at }),
      })
      if (reserved !== undefined) next = reserved
      continue
    }
    const index = next.board.pieces.findIndex((piece) => piece.id === old.id)
    next = record(input, {
      state: next,
      pieces: next.board.pieces.filter((piece) => piece.id !== old.id),
      change: { kind: 'remove', piece: old, index },
      description: `removed ${old.label} from ${locationOf(next.board, areasFor(next), old)}, replaced by ${person.label}`,
    })
  }
  return next
}

/**
 * The pieces a Great Person standing where `person` is would replace (base rules p. 18): the
 * buildings, wonders and Great People on that map square, when it is in the outskirts of a city of
 * the mover's colour; never another player's wonder, and nothing when `person` is not a Great
 * Person or is off the map. Pure and read-only, so the web asks the same question before it sends a
 * drop that would destroy a wonder.
 */
export function piecesReplacedByGreatPerson(
  state: Pick<GameState, 'board' | 'players'>,
  mover: { readonly playerId: string; readonly colour: string },
  person: BoardPiece,
): readonly BoardPiece[] {
  if (person.category !== 'greatperson') return []
  const cell = mapCellOf(state.board, person)
  if (cell === null) return []
  const inOwnOutskirts = cityFootprintsOf(state, mover.colour).some((footprint) =>
    footprint.outskirts.some((candidate) => candidate.column === cell.column && candidate.row === cell.row),
  )
  if (!inOwnOutskirts) return []
  return state.board.pieces.filter((piece) => {
    if (piece.id === person.id) return false
    if (piece.category !== 'building' && piece.category !== 'wonder' && piece.category !== 'greatperson') return false
    if (piece.category === 'wonder' && piece.ownerId !== undefined && piece.ownerId !== null && piece.ownerId !== mover.playerId) return false
    const at = mapCellOf(state.board, piece)
    return at !== null && at.column === cell.column && at.row === cell.row
  })
}

/**
 * The start player is whoever's area holds the marker, so a manual move can
 * change it. Says so in the public log and remembers it as the last known start
 * player, for when the marker is later left outside every area. Nothing at all
 * when another piece moved.
 */
function announceStartPlayer(before: GameState, after: GameState, pieceId: string): GameState {
  if (after.board.pieces.find((piece) => piece.id === pieceId)?.assetId !== START_PLAYER_ID) {
    return after
  }
  const now = startPlayerOf(after)
  if (now === undefined || now.playerId === startPlayerOf(before)?.playerId) return after

  const logged = appendLog(
    { ...after, startPlayerId: now.playerId },
    { username: 'System', publicLog: `${now.username} is now the start player` },
  )
  // The move was recorded before this line existed: count the line in, so
  // stepping back through the history keeps it with the move.
  const last = logged.board.history.at(-1)
  if (last === undefined) return logged
  return {
    ...logged,
    board: {
      ...logged.board,
      history: [...logged.board.history.slice(0, -1), { ...last, logLength: logged.log.length }],
    },
  }
}

/**
 * Puts the start player marker in a player's area: moves the one on the board,
 * or places one when the board has none. A board history entry either way, so
 * it can be undone, made in the name of `actorId`. The caller has checked
 * access, so this uses the unchecked helpers.
 */
export function placeStartMarker(
  state: GameState,
  target: Playerhand,
  actorId: string,
  at: string | undefined,
): GameState {
  const area = playerAreas(state.board, state.players).find(
    (candidate) => candidate.playerId === target.playerId,
  )
  const asset = findBoardAsset(START_PLAYER_ID)
  if (area === undefined || asset === undefined) return state

  // Dropped by its centre, so it lands in this area whatever the area's width
  const centre = {
    x: area.x + (area.width - asset.width) / 2,
    y: area.y + (area.height - asset.height) / 2,
  }
  const stamp = at === undefined ? {} : { at }
  const marker = startMarkerOf(state)?.piece
  // A marker already on the board is moved through the unchecked move, which no
  // longer tidies a player area, so pick its free slot here as a new one would be.
  const [x, y] = marker === undefined
    ? [centre.x, centre.y]
    : nextFreeSlot(
        state.board,
        area,
        state.board.pieces.filter((candidate) => candidate.id !== marker.id),
        centre,
      )
  const placed =
    marker === undefined
      ? placeUnchecked(state, { playerId: actorId, assetId: START_PLAYER_ID, x, y, ...stamp })
      : movePieceUnchecked(state, { playerId: actorId, pieceId: marker.id, x, y, ...stamp })
  return placed ?? state
}

// ---------------------------------------------------------------------------
// Stacking and turning
// ---------------------------------------------------------------------------

export interface PieceInput {
  readonly playerId: string
  readonly pieceId: string
  readonly at?: string
}

function reorder(state: GameState, input: PieceInput, toTop: boolean): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)

  const fromIndex = state.board.pieces.findIndex((piece) => piece.id === input.pieceId)
  const piece = state.board.pieces[fromIndex]
  if (piece === undefined) {
    return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  }

  const rest = state.board.pieces.filter((other) => other.id !== piece.id)
  const tiles = rest.filter((other) => other.category === 'tile' || other.category === 'civtile')
  const ordinary = rest.filter((other) => other.category !== 'tile' && other.category !== 'civtile')
  const isTile = piece.category === 'tile' || piece.category === 'civtile'
  const pieces = isTile
    ? (toTop ? [...tiles, piece, ...ordinary] : [piece, ...tiles, ...ordinary])
    : (toTop ? [...tiles, ...ordinary, piece] : [...tiles, piece, ...ordinary])

  return ok(
    record(input, {
      state,
      pieces,
      change: { kind: 'reorder', pieceId: piece.id, fromIndex, toTop },
      description: `sent ${piece.label} to the ${toTop ? 'front' : 'back'}`,
    }),
  )
}

/** Moves an ordinary piece to the top of its stratum. */
export const bringToFront = (state: GameState, input: PieceInput): ActionResult =>
  reorder(state, input, true)

/** Moves an ordinary piece to the bottom of its stratum, below other pieces. */
export const sendToBack = (state: GameState, input: PieceInput): ActionResult =>
  reorder(state, input, false)

export interface RotatePieceInput extends PieceInput {
  /** Leave out to turn a quarter step clockwise. */
  readonly rotation?: Rotation
}

/**
 * Turns a piece. Map tiles carry an arrow showing which way the tile goes, and
 * a drawn tile may need any of the four directions.
 */
export function rotatePiece(state: GameState, input: RotatePieceInput): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)

  const turned = rotatePieceUnchecked(state, input)
  if (turned === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  return ok(turned)
}

/**
 * The same as `rotatePiece`, but without the access check and without a Result:
 * for a rule that turns a piece itself. Returns `undefined` when the piece does
 * not exist.
 */
export function rotatePieceUnchecked(
  state: GameState,
  input: RotatePieceInput,
): GameState | undefined {
  const piece = findPiece(state.board, input.pieceId)
  if (piece === undefined) return undefined

  const rotation = input.rotation ?? nextRotation(piece.rotation)
  // The hut and village tokens on a map tile stay on the same printed squares when it is turned (issue #364)
  const tokens = piece.category === 'tile' ? turnedTileTokens(state.board, piece, rotation, collectedTokenIds(state)) : []
  const turned = new Map(tokens.map((token) => [token.pieceId, token.to]))
  const pieces = state.board.pieces.map((other) => {
    if (other.id === piece.id) return { ...other, rotation }
    const to = turned.get(other.id)
    return to === undefined ? other : { ...other, x: to.x, y: to.y }
  })

  return record(input, {
    state,
    pieces,
    change: {
      kind: 'rotate',
      pieceId: piece.id,
      from: piece.rotation,
      to: rotation,
      ...(tokens.length === 0 ? {} : { tokens }),
    },
    description: `turned ${piece.label} to ${rotation} degrees`,
  })
}

/** Assigns or clears ownership of a wonder. Ownership changes are replayable and undoable. */
export function setWonderOwner(
  state: GameState,
  input: PieceInput & { readonly ownerId: string | null; readonly disable?: boolean },
): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)
  const piece = findPiece(state.board, input.pieceId)
  if (piece === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  if (piece.category !== 'wonder') return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  const owner = input.ownerId === null ? undefined : findPlayer(state, input.ownerId)
  if (input.ownerId !== null && owner === undefined) {
    return err({ kind: 'UNKNOWN_WONDER_OWNER', playerId: input.ownerId })
  }
  const from = piece.ownerId ?? null
  const wasDisabled = piece.disabled === true
  // Disabling clears the owner and marks the wonder; assigning an owner switches it back on.
  const nowDisabled = input.disable === true ? true : input.ownerId !== null ? false : wasDisabled
  const to = nowDisabled ? null : input.ownerId
  const pieces = state.board.pieces.map((other) =>
    other.id === piece.id ? { ...other, ownerId: to, ...(nowDisabled || wasDisabled ? { disabled: nowDisabled } : {}) } : other,
  )
  return ok(record(input, {
    state,
    pieces,
    change: {
      kind: 'owner',
      pieceId: piece.id,
      from,
      to,
      ...(wasDisabled === nowDisabled ? {} : { disabled: { from: wasDisabled, to: nowDisabled } }),
    },
    description: input.disable === true
      ? `disabled ${piece.label}`
      : input.ownerId === null
      ? `cleared the owner of ${piece.label}`
      : `assigned ${piece.label} to ${owner?.username ?? input.ownerId}`,
  }))
}

/** Edits the coin tokens physically stored on a Panama Canal wonder. */
export function setWonderCoinTokens(
  state: GameState,
  input: PieceInput & { readonly value: number },
): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)
  if (!Number.isInteger(input.value) || input.value < 0) {
    return err({ kind: 'INVALID_COIN_VALUE', value: input.value, max: null })
  }
  const piece = findPiece(state.board, input.pieceId)
  if (piece === undefined || piece.category !== 'wonder' || piece.assetId !== 'wonders/panamacanal') {
    return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  }
  const from = piece.coinTokens ?? 0
  if (from === input.value) return ok(state)
  const pieces = state.board.pieces.map((other) =>
    other.id === piece.id ? { ...other, coinTokens: input.value } : other,
  )
  return ok(record(input, {
    state,
    pieces,
    change: { kind: 'wonderCoins', pieceId: piece.id, from, to: input.value },
    description: `set the Panama Canal's coin tokens to ${input.value}`,
  }))
}

/**
 * Sets, or with `null` removes, the production a player typed in for a city. A
 * typed number wins over the estimate (`cityProductionsOf`, which under Communism
 * shares the best city's figure), because the map data does not hold every icon. Any player in the game may do it, like other board
 * edits, and it is undone and replayed like them. Setting the value a city
 * already has changes nothing and is not recorded.
 */
export function setCityProductionOverride(
  state: GameState,
  input: PieceInput & { readonly value: number | null },
): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)
  if (
    input.value !== null &&
    (!Number.isInteger(input.value) || input.value < 0 || input.value > MAX_PRODUCTION_OVERRIDE)
  ) {
    return err({ kind: 'INVALID_PRODUCTION_OVERRIDE', value: input.value })
  }
  const piece = findPiece(state.board, input.pieceId)
  if (piece === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  if (piece.category !== 'city') return err({ kind: 'PIECE_NOT_A_CITY', pieceId: input.pieceId })
  const from = piece.productionOverride ?? null
  if (from === input.value) return ok(state)
  const change: BoardChange = { kind: 'productionOverride', pieceId: piece.id, from, to: input.value }
  const to = input.value
  return ok(record(input, {
    state,
    pieces: applyChange(state.board.pieces, change),
    change,
    description: to === null
      ? `removed the typed production of ${piece.label} at ${locationOf(state.board, areasFor(state), piece)}`
      : `set the production of ${piece.label} at ${locationOf(state.board, areasFor(state), piece)} to ${to}`,
  }))
}

// ---------------------------------------------------------------------------
// Removing
// ---------------------------------------------------------------------------

export function removePiece(state: GameState, input: PieceInput): ActionResult {
  const denied = requireAccess(state, input.playerId)
  if (denied !== undefined) return err(denied)

  const index = state.board.pieces.findIndex((piece) => piece.id === input.pieceId)
  const piece = state.board.pieces[index]
  if (piece === undefined) {
    return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  }

  return ok(
    record(input, {
      state,
      pieces: state.board.pieces.filter((other) => other.id !== piece.id),
      change: { kind: 'remove', piece, index },
      description: `removed ${piece.label} from ${locationOf(state.board, areasFor(state), piece)}`,
    }),
  )
}

/**
 * Removes a piece for a card that keeps the Sheet counter itself (Counterfeiters, Depression, Bank Scandal take the coin
 * and its marker together): a normal history entry, but a coin marker leaving a player's area does not take a second coin
 * off the Sheet. `undefined` when the piece is gone.
 */
export function removePieceKeepingSheet(
  state: GameState,
  input: { readonly playerId: string; readonly pieceId: string; readonly at?: string },
): { readonly state: GameState; readonly index: number; readonly historyId: string } | undefined {
  const index = state.board.pieces.findIndex((piece) => piece.id === input.pieceId)
  const piece = state.board.pieces[index]
  if (piece === undefined) return undefined
  const removed = record(input, {
    state,
    pieces: state.board.pieces.filter((other) => other.id !== piece.id),
    change: { kind: 'remove', piece, index },
    description: `removed ${piece.label} from ${locationOf(state.board, areasFor(state), piece)}`,
    syncSheet: false,
  })
  const historyId = removed.board.history.at(-1)?.id
  return historyId === undefined ? undefined : { state: removed, index, historyId }
}

/**
 * Puts a piece that `removePieceKeepingSheet` took off back, the same piece at its old place in the stack and on its old
 * square, again without touching the Sheet. A figure that has come onto the square since stays in front.
 */
export function putPieceBackKeepingSheet(
  state: GameState,
  input: { readonly playerId: string; readonly piece: BoardPiece; readonly index: number; readonly at?: string },
): GameState {
  if (state.board.pieces.some((other) => other.id === input.piece.id)) return state
  const under = indexUnderFigures(state.board.pieces, input.piece) ?? state.board.pieces.length
  const slot = Math.min(Math.max(input.index, 0), under)
  return record(input, {
    state,
    pieces: [...state.board.pieces.slice(0, slot), input.piece, ...state.board.pieces.slice(slot)],
    change: { kind: 'place', piece: input.piece, onTop: true, index: slot },
    description: `put back ${input.piece.label} at ${locationOf(state.board, areasFor(state), input.piece)}`,
    syncSheet: false,
  })
}

/**
 * Removes a piece on the engine's own account, as an ordinary history entry
 * credited to {@link BOARD_SYSTEM_ACTOR}. `undefined` when the piece is gone.
 */
export function removePieceAsSystem(state: GameState, pieceId: string): GameState | undefined {
  const index = state.board.pieces.findIndex((piece) => piece.id === pieceId)
  const piece = state.board.pieces[index]
  if (piece === undefined) return undefined
  return record(
    { playerId: BOARD_SYSTEM_ACTOR },
    {
      state,
      pieces: state.board.pieces.filter((other) => other.id !== piece.id),
      change: { kind: 'remove', piece, index },
      description: `removed ${piece.label} from ${locationOf(state.board, areasFor(state), piece)}`,
    },
  )
}

/**
 * Turns a piece over to another asset, as one history entry: the city marker to its walled side.
 * The piece keeps its id, its owner data and its centre, so everything that refers to it (a typed
 * production, a build's record) still does. Without the access check and without a Result, like
 * {@link placeUnchecked}: the caller is an engine action that has checked access. `undefined`
 * when the piece or the asset is not there.
 */
export function flipPieceUnchecked(
  state: GameState,
  input: {
    readonly playerId: string
    readonly pieceId: string
    readonly assetId: string
    readonly at?: string
    /**
     * Where the new face's centre is, when it is not the old face's (a capital grown into a metropolis lies on two squares, so its
     * centre moves half a square). Left out, the centre is kept.
     */
    readonly centre?: { readonly x: number; readonly y: number }
    /** Turns the piece too (a metropolis that grows north or south lies on its side). Left out, the rotation is kept. */
    readonly rotation?: Rotation
  },
): GameState | undefined {
  const piece = state.board.pieces.find((candidate) => candidate.id === input.pieceId)
  const asset = findBoardAsset(input.assetId)
  if (piece === undefined || asset === undefined) return undefined
  const centre = input.centre ?? { x: piece.x + piece.width / 2, y: piece.y + piece.height / 2 }
  const to = {
    assetId: asset.id,
    path: asset.path,
    label: asset.label,
    // The two faces differ by a few pixels, so the centre is kept: the marker stays on its squares
    x: centre.x - asset.width / 2,
    y: centre.y - asset.height / 2,
    width: asset.width,
    height: asset.height,
    ...(input.rotation === undefined ? {} : { rotation: input.rotation }),
  }
  const from = input.rotation === undefined ? faceOf(piece) : { ...faceOf(piece), rotation: piece.rotation }
  const change: BoardChange = { kind: 'flip', pieceId: piece.id, from, to }
  return record(input, {
    state,
    pieces: applyChange(state.board.pieces, change),
    change,
    description: `turned ${piece.label} over to ${asset.label} at ${locationOf(state.board, areasFor(state), piece)}`,
  })
}

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

/**
 * Whether a board history entry is part of an assisted action that is still
 * applied: the removal of the resource piece it spent, the move of the culture
 * marker a culture advance made, the Great Person marker a culture advance put in the
 * player's area, or the building a build placed and the Building Program marker it
 * used up, the marker a Building Program start placed and each building an upgrade
 * removed and placed again, the city a scout founded (and the scout and city-state it
 * took off the map), a harvested token, a coin a wonder was given, and the free
 * advance another action holds. That change belongs to the action, so only the undo vote on the
 * action's log line may take it back; the board's own Undo would return it and keep
 * what the action gave (or take the marker and keep the card). Once the action is
 * undone the old history entry is an ordinary one again.
 *
 * Reads the records directly instead of importing `assisted.ts`, which imports
 * this file.
 */
function isAssistedBoardChange(state: GameState, entry: BoardHistoryEntry): boolean {
  // A coin marker that went with a looted coin: only the loot's own undo gives both back
  if (
    state.lootClaims?.some((claim) =>
      claim.taken.some((taking) => (taking.effect === 'coinDiscard' || taking.effect === 'coinSteal') && taking.marker?.historyId === entry.id),
    ) === true
  ) {
    return true
  }
  const { change } = entry
  // What a cancellation spent again after its rewind (a cancelled ability's resource, a tech's Spy) was taken off the map by it: not the board Undo's to give back
  if (state.cancellations?.events.some((event) => event.keptHistoryIds?.includes(entry.id) === true) === true) return true
  // The capital, figures and wonder setup placed, and their takebacks: only setup's own undo may take them back (issue #374)
  if (state.players.some((player) => player.setup?.historyIds.includes(entry.id) === true)) return true
  return state.assistedActions.some((record) => {
    if (record.status !== 'applied') return false
    // A relic whose ability this player claimed: the marker back on the map would leave them the ability as well
    if (
      change.kind === 'remove' &&
      change.piece.category === 'relic' &&
      record.playerId === entry.playerId &&
      claimsRelic(change.piece.assetId, record.kind)
    ) {
      return true
    }
    const effect = record.effect
    // A conquest claim took the village token into the player's area: the claim's own undo gives it back with the card
    if (effect.kind === 'conquestClaim' && effect.village?.historyId === entry.id) return true
    // A free figure from a Friendly Barbarian: the claim's own undo takes it off, with the offer reopened
    if (effect.kind === 'barbarianClaim' && effect.figure?.historyId === entry.id) return true
    // A build placed a building or a figure and used up the Building Program marker: neither can be taken back alone.
    // A unit placed nothing, so only a marker is on the board; City Walls only turned the city marker over.
    if (effect.kind === 'build') {
      return (
        ('historyId' in effect && effect.historyId === entry.id) ||
        // A wonder also became the player's: that entry belongs to the build too
        ('wonder' in effect && effect.wonder?.ownerHistoryId === entry.id) ||
        // and so did the wonder it drew into the market: its card is out of the deck
        ('drawn' in effect && effect.drawn?.historyId === entry.id) ||
        // a building or wonder it replaced was taken off the board, a Great Person it replaced was put in the player's area, and the city marker City Walls turned over
        ('replaced' in effect && effect.replaced?.historyId === entry.id) ||
        ('reserved' in effect && effect.reserved?.historyId === entry.id) ||
        ('walls' in effect && effect.walls.historyId === entry.id) ||
        // a figure put on another square of the city while City Management was open
        ('repositioned' in effect && effect.repositioned?.includes(entry.id) === true) ||
        effect.marker?.historyId === entry.id ||
        // and the caravan it used up
        effect.caravan?.historyId === entry.id ||
        // and the Romans' free advance for a wonder: the marker's move, and the Great Person marker it placed
        ('advance' in effect &&
          effect.advance !== undefined &&
          effect.advance !== null &&
          ((change.kind === 'move' && effect.advance.historyId === entry.id) ||
            (change.kind === 'place' && effect.advance.marker?.pieceId === change.piece.id)))
      )
    }
    // Khalid moved the start player marker: stepping that back alone would undo only half the card
    if (effect.kind === 'playCard' && effect.starter?.historyId === entry.id) return true
    // Galileo moved figures as part of playing the card: the board Undo must not take one move alone
    if (effect.kind === 'playCard' && effect.galileo?.moves.some((move) => move.historyId === entry.id) === true) {
      return true
    }
    // Steam Power teleported figures as part of its action: only the vote takes them back
    if (effect.kind === 'steamPower' && effect.moves.some((move) => move.historyId === entry.id)) return true
    // A movement culture card moved figures as part of the play: the board Undo leaves them to the vote
    if (effect.kind === 'playCard' && effect.cardMove?.moves.some((move) => move.historyId === entry.id) === true) {
      return true
    }
    // A coin marker taken with the coin by Counterfeiters, Depression or Bank Scandal: only the vote gives both back
    if (effect.kind === 'playCard' && effect.coinDiscard?.some((taken) => taken.piece?.historyId === entry.id) === true) return true
    // A disaster token was placed as part of playing the card: only the vote takes it off, with the card
    if (effect.kind === 'playCard' && effect.disaster?.historyId === entry.id) return true
    // Mysticism's coin marker and the Teacher hut's token: only the vote on the line gives them back
    if (effect.kind === 'mysticism' && effect.marker?.historyId === entry.id) return true
    if (effect.kind === 'sotGrant' && change.kind === 'remove' && effect.tokenPiece?.id === change.piece.id) return true
    // A village token was placed as part of playing Barbarian Encampment: only the vote takes it off, with the card
    if (effect.kind === 'playCard' && effect.encampment?.historyId === entry.id) return true
    // The figures a Defection killed leave the board with the card: only its vote undo, or a cancel, brings them back
    if (effect.kind === 'playCard' && effect.defection?.removed?.some((taken) => taken.historyId === entry.id) === true) return true
    // The buildings Sabotage, Catastrophe or Disaster destroyed leave the same way
    if (effect.kind === 'playCard' && effect.sabotage?.removed?.some((taken) => taken.historyId === entry.id) === true) return true
    // Cousteau's Harbors were built as part of playing the card: the board Undo must not take one alone
    if (effect.kind === 'playCard' && effect.harbors?.some((harbor) => harbor.historyId === entry.id) === true) {
      return true
    }
    // A. P. Giannini's free building is its own action: only the vote on its line takes it off
    // and the limited building or Great Person it replaced, as a build's is
    if (effect.kind === 'gianniniBuild') {
      return (
        effect.historyId === entry.id ||
        effect.replaced?.historyId === entry.id ||
        effect.reserved?.historyId === entry.id
      )
    }
    // The Great Wall's free walls and the Hanging Gardens' free figure are their own actions: only the vote on their line takes them back
    if (effect.kind === 'wonderWalls') return effect.walls.historyId === entry.id
    if (effect.kind === 'wonderFigure') return effect.historyId === entry.id
    // Monarchy's obsolete disabled a wonder: only the vote on its line enables it again
    if (effect.kind === 'monarchy' && effect.wonder?.historyId === entry.id) return true
    // Gunpowder disabled a wonder or removed a building: only the vote puts it back
    if (effect.kind === 'gunpowder' && (effect.wonder?.historyId === entry.id || effect.building?.historyId === entry.id)) return true
    // Combustion removed a building or turned a walled city marker back: only the vote on its line puts it back
    if (effect.kind === 'combustion' && (effect.building?.historyId === entry.id || effect.unwalled?.historyId === entry.id)) return true
    // A nuke removed the city and what stood around it: only the vote on its line puts them back
    if (effect.kind === 'atomicTheory' && effect.mode === 'nuke' && effect.removed.some((removal) => removal.historyId === entry.id)) return true
    // Growth, overbuilding and figure displacement belong to the same Agriculture vote.
    if (effect.kind === 'agriculture' && (
      effect.historyId === entry.id ||
      effect.overbuilt?.some((piece) => piece.historyId === entry.id) === true ||
      effect.figures?.some((move) => move.historyId === entry.id) === true
    )) return true
    // Philosophy put the Great Person marker in the player's area, as a culture advance does
    if (effect.kind === 'philosophy' && effect.marker?.historyId === entry.id) return true
    // Starting a Building Program placed one marker; an upgrade removed and placed one building per flip
    if (effect.kind === 'startBuildingProgram') return effect.historyId === entry.id
    // A harvest put one resource token in the player's area
    if (effect.kind === 'harvest') return effect.historyId === entry.id
    if (effect.kind === 'upgradeBuildings') {
      return effect.flipped.some((flip) => flip.removedHistoryId === entry.id || flip.placedHistoryId === entry.id)
    }
    // A city took the scout off the map, put the city (and the destroyed city-state) on it: all one action
    if (effect.kind === 'foundCity') {
      if ([effect.figureHistoryId, effect.historyId, effect.cityState?.historyId, ...(effect.disbanded ?? []).map((one) => one.historyId), ...(effect.huts ?? []).map((hut) => hut.historyId)].includes(entry.id)) return true
      // A figure that stood on the square was put in the new city's outskirts: that belongs to the city too
      if (effect.placed?.some((move) => move.historyIds.includes(entry.id)) === true) return true
    }
    // The token a Feudalism harvest put in the player's area, and the coin a wonder was given
    if (effect.kind === 'feudalismHarvest' || effect.kind === 'sotCoin') {
      if (effect.historyId === entry.id) return true
    }
    // The tokens Big Ben or Machu Picchu took from the market: only the vote on its line gives them back
    if (effect.kind === 'marketResources' && effect.tokens.some((token) => token.historyId === entry.id)) return true
    // A culture advance, or the free one another action holds (Romans, Arabs, Sydney Opera House)
    const advance = effect.kind === 'cultureAdvance' ? effect : 'advance' in effect ? effect.advance : null
    if (advance !== null && advance !== undefined) {
      if (change.kind === 'place' && advance.marker?.pieceId === change.piece.id) return true
      if (change.kind === 'move' && advance.historyId === entry.id) return true
    }
    // The Great Person marker the School of Confucius put in the player's area
    if ((effect.kind === 'relicGreatPerson' || effect.kind === 'philosophy' || effect.kind === 'setupGreatPerson') && change.kind === 'place' && effect.marker?.pieceId === change.piece.id) return true
    // Gunpowder pays several tokens, every other action one
    const spentTokens = 'spent' in effect && effect.spent !== null ? [effect.spent].flat() : []
    // The coin token A Gift from Afar gave, as a payment or played on its own: only the vote on the action takes it back, with the card
    if (change.kind === 'place' && spentTokens.some((token) => token.kind === 'card' && token.gift?.historyId === entry.id)) return true
    if (effect.kind === 'playCard' && effect.gift?.historyId === entry.id) return true
    return (
      change.kind === 'remove' &&
      spentTokens.some((token) =>
        (token.kind === 'piece' ? token.piece.id : token.kind === 'card' ? undefined : token.tokenPiece?.id) === change.piece.id,
      )
    )
  })
}

/**
 * Takes back the board's last change, but only the player's own.
 *
 * Everyone may move everything on this shared board, but Undo is scoped to
 * whoever made the change: it only fires when the caller's own action is
 * still the most recent one, so one player's Undo can never revert another
 * player's move (issue #174). Undoing repeatedly walks back through a
 * player's own consecutive changes; it stops as soon as it reaches an entry
 * made by someone else.
 *
 * The entry moves onto `redo` rather than being dropped, so a single Redo can
 * bring it straight back.
 */
function undoOneBoardChange(state: GameState, playerId: string): ActionResult {
  const last = state.board.history.at(-1)
  // The move of an army that killed scouts on arrival: the claim of their loot goes with it, and is refused while any of it was taken
  const killed = last === undefined ? undefined : state.startedLoot?.find((candidate) => candidate.historyId === last.id && candidate.undone !== true)
  if (killed !== undefined) {
    const block = scoutKillUndoBlock(state, killed)
    if (block !== undefined) return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId: block.logId, reason: block.reason })
  }
  const undone = undoBoardEntry(state, playerId)
  if (killed !== undefined && undone.ok) return ok(undoScoutKill(undone.value, killed, playerId))
  const started = last === undefined ? undefined : state.startedBattles?.find((candidate) => candidate.historyId === last.id)
  if (!undone.ok || last === undefined || started === undefined) return undone
  // Judged on the log before the Undo, which deletes the move's own lines and so shifts the later ones below `logLength`
  const assistedSince = state.log.slice(last.logLength).some((entry) => entry.assistedActionId !== undefined)
  const ended = endStartedBattle(undone.value, started, assistedSince)
  // A battle called off is remembered, so a Redo of the move starts it again; one that has begun stays on and is forgotten
  const calledOff = state.battle !== null && ended.battle === null
  const others = (state.startedBattles ?? []).filter((candidate) => candidate !== started)
  return ok({ ...ended, startedBattles: calledOff ? [...others, { ...started, calledOff: true as const }] : others })
}

/**
 * The one other player whose armies stand on the square an army is on, or `undefined`: scouts never count (they are taken without
 * a battle), figures that are nobody's are no opponent, and a square with armies of more than one other player is left to the
 * players. A battle follows when this names a player (`contactBattleOpponent`, and the Redo of a move whose battle was called off).
 */
export function armyContactOpponent(state: GameState, moverId: string, playerId: string): string | undefined {
  const mover = state.board.pieces.find((piece) => piece.id === moverId)
  const at = mover === undefined ? null : mapCellOf(state.board, mover)
  if (mover === undefined || at === null || figureKindOf(mover) !== 'army') return undefined
  const owners = new Set<string>()
  for (const piece of state.board.pieces) {
    if (piece.category !== 'figure' || piece.id === mover.id || figureKindOf(piece) === 'scout') continue
    const cell = mapCellOf(state.board, piece)
    if (cell === null || cell.column !== at.column || cell.row !== at.row) continue
    const owner = state.players.find((candidate) => figureBelongsTo(candidate, piece))
    if (owner !== undefined && owner.playerId !== playerId) owners.add(owner.playerId)
  }
  // Nobody stands inside a city: an army on the centre of another player's city is attacking the city, and its owner fights
  const attacker = state.players.find((candidate) => candidate.playerId === playerId)
  const city = attacker?.color == null ? undefined : enemyCityCentredAt(state.board, attacker.color, at)
  const cityOwner = city === undefined ? undefined : state.players.find((candidate) => candidate.color?.toLowerCase() === pieceColorOf(city))
  if (cityOwner !== undefined && cityOwner.playerId !== playerId) owners.add(cityOwner.playerId)
  return owners.size === 1 ? [...owners][0] : undefined
}

/**
 * Records the battle a move started (server only, `startedBattles`) and counts the log through the battle's line on the move's
 * board entry, so the board Undo of the move can end the battle again (`undoOneBoardChange`) and a Redo start it again.
 */
export function tagStartedBattle(state: GameState, endedBefore: EndedBattle | null, moverId: string): GameState {
  const last = state.board.history.at(-1)
  const battle = state.battle
  if (last === undefined || battle === null || battle.attacker.kind !== 'player') return state
  const opponentId = battle.defender.kind === 'player' ? battle.defender.playerId : 'barbarians'
  const entry = { ...last, logLength: state.log.length }
  return {
    ...state,
    board: { ...state.board, history: [...state.board.history.slice(0, -1), entry] },
    // Only one battle is on at a time, so the record of an earlier one can never be used again
    startedBattles: [{ historyId: last.id, battleId: battle.id, endedBefore, attackerId: battle.attacker.playerId, opponentId, moverId }],
  }
}

/** Whether anything has been played in the battle itself. */
export function battleHasBegun(battle: Battle): boolean {
  return (
    battle.arena.length > 0 ||
    battle.departedUnits.length > 0 ||
    (battle.cardBonuses ?? []).length > 0 ||
    (battle.sunTzu ?? []).length > 0 ||
    (battle.zhukov ?? []).length > 0 ||
    (battle.techWounds ?? []).length > 0 ||
    (battle.heals ?? []).length > 0
  )
}

/**
 * The Undo of a move that started a battle takes the battle back too, while it is the same battle and nothing has happened in
 * it: an empty arena, no unit gone from it, no battle card, wound, heal or pass, and no assisted action (a free-unit card, say)
 * logged since the move. The ended battle it replaced can then be undone again. A battle that has begun stays on.
 */
export function endStartedBattle(state: GameState, started: StartedBattle, assistedSince: boolean, said = 'took the move back'): GameState {
  const battle = state.battle
  if (battle === null || battle.id !== started.battleId) return state
  if (battleHasBegun(battle) || assistedSince) return state
  const attacker = battle.attacker.kind === 'player' ? findPlayer(state, battle.attacker.playerId) : undefined
  const ended: GameState = { ...state, battle: null, endedBattle: started.endedBefore }
  return attacker === undefined
    ? ended
    : appendLog(ended, {
        username: attacker.username,
        playerId: attacker.playerId,
        publicLog: `${attacker.username} ${said}; the battle it started is called off`,
      })
}

/**
 * Whether the entry is a piece the end of a battle took off the board (the loser's figures, a razed city and what stood around it),
 * or one the undo of that end put back: those move only with the end of the battle and its undo, never one by one, also once a
 * new battle has replaced the ended one and its record is gone (`BoardHistoryEntry.battleEnd`).
 */
function isBattleEndRemoval(entry: BoardHistoryEntry): boolean {
  return entry.battleEnd === true
}

function undoBoardEntry(state: GameState, playerId: string): ActionResult {
  const denied = requireAccess(state, playerId)
  if (denied !== undefined) return err(denied)

  const last = state.board.history.at(-1)
  if (last === undefined || boardUndoBlocked(state.board)) {
    return err({ kind: 'NOTHING_TO_UNDO_ON_BOARD' })
  }
  if (last.playerId !== playerId) return err({ kind: 'BOARD_UNDO_NOT_YOURS' })
  // What was done in a phase the player has since ended stays (#406)
  if (last.phaseEnded === true) return err({ kind: 'BOARD_UNDO_PHASE_ENDED' })
  if (isBattleEndRemoval(last)) return err({ kind: 'BOARD_UNDO_BATTLE_END' })
  if (isAssistedBoardChange(state, last)) return err({ kind: 'BOARD_UNDO_ASSISTED' })

  // A token a figure collected (issue #364): the card goes back with it. It is not offered for a redo,
  // because a redo would move the token without drawing again.
  const collection = state.tokenCollections?.find((candidate) => candidate.historyId === last.id)
  if (collection !== undefined) {
    const holder = state.players.find((candidate) => candidate.playerId === collection.playerId)
    if (holder !== undefined && holder.stats.culture < (collection.culture ?? 0)) return err({ kind: 'BOARD_UNDO_TOKEN_CULTURE_SPENT' })
    const returned = returnCollectedCard(state, collection)
    if (returned === undefined) return err({ kind: 'BOARD_UNDO_TOKEN_CARD_GONE' })
    return ok(
      replaySheet(
        withBoard(returned, {
          ...returned.board,
          pieces: revertChange(returned.board.pieces, last.change),
          history: returned.board.history.slice(0, -1),
          redo: [],
        }),
        last.sheet,
        -1,
      ),
    )
  }

  // A Russian sacrifice (the figure's removal): the figure comes back and the free tech goes, unless a tech was learned with it.
  // No redo either, which would remove the figure again without the tech.
  const sacrifice = undoSacrifice(state, last)
  if (sacrifice !== undefined) return sacrifice

  // A tile that gave the Spanish a free building: taken back with it while the building is unbuilt, refused once it stands.
  // No redo either, which would lay the tile again without the credit.
  const grant = spanishGrantAt(state, last.id)
  if (grant !== undefined) {
    if (spanishCreditsOf(state, grant.playerId) <= 0) return err({ kind: 'BOARD_UNDO_SPANISH_BUILDING_USED' })
    // The tile's card goes back into the tile deck too, as for any other drawn tile
    const withoutCredit = withoutSpanishGrant(state, last.id)
    const cardBack = last.change.kind === 'place' ? returnDrawnTile(withoutCredit, last) : undefined
    const taken = replaySheet(withBoard(cardBack ?? withoutCredit, {
      ...state.board,
      pieces: revertChange(state.board.pieces, last.change),
      history: state.board.history.slice(0, -1),
      redo: [],
    }), last.sheet, -1)
    const holder = findPlayer(taken, grant.playerId)
    if (holder === undefined) return ok(taken)
    // Only the owner sees the total, as the line that gave the credit
    return ok(
      appendLog(taken, {
        username: holder.username,
        playerId: holder.playerId,
        privateLog: `${holder.username} loses 1 (${spanishCreditsOf(taken, holder.playerId)}) free building as the Spanish with the tile that was taken back`,
      }),
    )
  }

  // A drawn exploration tile: its card goes back into the tile deck, which is shuffled; a Redo draws that card again
  const returned = last.change.kind === 'place' ? returnDrawnTile(state, last) : undefined
  // What the Undo really gave back goes on the Redo stack with the entry, so a Redo takes again exactly that
  const undone = replaySheetApplied(returned ?? state, last.sheet, -1)
  const result = withBoard(undone.state, {
    ...undone.state.board,
    pieces: revertChange(undone.state.board.pieces, last.change),
    history: undone.state.board.history.slice(0, -1),
    redo: [...undone.state.board.redo, withSheet(last, undone.applied)],
  })
  // A simple change leaves no trace: its lines are deleted. Anything else says in the log that it was taken back (#406)
  return ok(last.announced === undefined ? announceTravelUndone(state, result, last) : withoutLines(result, last.announced))
}

/**
 * The Undo of the removal that a Russian sacrifice made (`russian-sacrifice.ts`), or `undefined` for any other entry: the figure goes
 * back to the square it stood on and the free tech grant is taken away. Refused once a tech was learned with the grant.
 */
function undoSacrifice(state: GameState, last: BoardHistoryEntry): ActionResult | undefined {
  if (last.change.kind !== 'remove') return undefined
  const id = sacrificeGrantId(last.id)
  const holder = state.players.find((candidate) => candidate.techGrants.some((grant) => grant.id === id))
  const grant = holder?.techGrants.find((candidate) => candidate.id === id)
  if (holder === undefined || grant === undefined) return undefined
  // The tech learned with the grant goes too, so the player can do something else: while they are still in Movement of that turn
  // (the board Undo only reaches this entry when nobody has made a board change since). Later, the tech has to be removed by hand.
  let current = state
  if (grant.usedFor !== undefined) {
    const turn = turnStatus(state).currentTurn
    if (openPhaseOf(state, holder.playerId) !== 'MOVEMENT' || grant.turnNumber !== turn || holder.techRevealTurns[grant.usedFor] !== turn) {
      return err({ kind: 'BOARD_UNDO_SACRIFICE_TECH_LEARNED' })
    }
    // Only the choice and the reveal of that tech may have been done since: any other action stays, so the Undo is refused
    const done = state.log.slice(last.logLength).some((entry) => entry.assistedActionId !== undefined || (entry.logType !== null && !['TECH', 'REVEAL'].includes(entry.logType)))
    if (done) return err({ kind: 'BOARD_UNDO_SACRIFICE_TECH_LEARNED' })
    const removed = removeTech(state, { playerId: holder.playerId, techName: grant.usedFor })
    if (!removed.ok) return removed
    current = removed.value
    // A tech the player held hidden before goes back to hidden, not away
    if (grant.heldHidden?.includes(grant.usedFor) === true) {
      const hidden = chooseTech(current, { playerId: holder.playerId, techName: grant.usedFor })
      if (hidden.ok) current = hidden.value
    }
  }
  const holderNow = findPlayer(current, holder.playerId) ?? holder
  const back = replaySheet(
    withBoard(current, {
      ...state.board,
      pieces: revertChange(state.board.pieces, last.change),
      history: state.board.history.slice(0, -1),
      redo: [],
    }),
    last.sheet,
    -1,
  )
  const without = withPlayer(back, { ...holderNow, techGrants: holderNow.techGrants.filter((candidate) => candidate.id !== id) })
  return ok(
    appendLog(without, {
      username: holder.username,
      playerId: holder.playerId,
      publicLog: `${holder.username} took back the sacrifice of ${last.change.piece.label}: the free tech is gone and the figure is back`,
    }),
  )
}

/** The game log without the given lines. */
function withoutLines(state: GameState, lines: readonly { readonly id: string }[]): GameState {
  const ids = new Set(lines.map((line) => line.id))
  return { ...state, log: state.log.filter((entry) => !ids.has(entry.id)) }
}

/** Writes the lines of a change that is redone, in the name of its maker, and counts them into its history entry. */
function withLinesAgain(state: GameState, entry: BoardHistoryEntry): GameState {
  const actor = findPlayer(state, entry.playerId)
  const index = state.board.history.length - 1
  if (actor === undefined || entry.announced === undefined || index < 0) return state
  let logged = state
  const written: { readonly id: string; readonly line: string; readonly system?: true }[] = []
  for (const item of entry.announced) {
    // Written again as it was: under the maker's name, or System's for a line the engine wrote, at the time of the change
    logged = appendLog(
      logged,
      item.system === true
        ? { username: 'System', publicLog: item.line, createdAt: entry.at }
        : { username: actor.username, playerId: actor.playerId, publicLog: item.line, createdAt: entry.at },
    )
    const id = logged.log.at(-1)?.id
    if (id !== undefined) written.push({ id, line: item.line, ...(item.system === true ? { system: true as const } : {}) })
  }
  return {
    ...logged,
    board: {
      ...logged.board,
      history: logged.board.history.map((candidate, at) => (at === index ? { ...candidate, logLength: logged.log.length, announced: written } : candidate)),
    },
  }
}

/** The figure and the squares of a recorded travel move, or `undefined` for any other board change (a shift inside a square included). */
function travelOf(
  state: GameState,
  entry: BoardHistoryEntry,
): { readonly piece: BoardPiece; readonly from: string; readonly to: string } | undefined {
  const change = entry.change
  if (change.kind !== 'move' || change.movement?.to?.reason !== 'travel') return undefined
  const piece = findPiece(state.board, change.pieceId)
  if (piece === undefined) return undefined
  const areas = areasFor(state)
  const at = (point: { readonly x: number; readonly y: number }): string => locationOf(state.board, areas, { ...piece, ...point })
  const from = at(change.from)
  const to = at(change.to)
  return from === to ? undefined : { piece, from, to }
}

/** The public line that says an Undo took a travel move back, so the log does not keep claiming the figure stands on the square it left. */
function announceTravelUndone(before: GameState, after: GameState, entry: BoardHistoryEntry): GameState {
  const travel = travelOf(before, entry)
  const actor = findPlayer(after, entry.playerId)
  if (actor === undefined) return after
  if (travel === undefined) return after
  return appendLog(after, {
    username: actor.username,
    playerId: actor.playerId,
    publicLog: `${actor.username} took back the move of ${travel.piece.label}: it is on ${travel.from} again`,
  })
}

/** The entry with its Sheet change replaced by what was really applied (none left out). */
function withSheet(entry: BoardHistoryEntry, applied: readonly SheetChange[]): BoardHistoryEntry {
  const { sheet: _old, ...rest } = entry
  return applied.length === 0 ? rest : { ...rest, sheet: applied }
}

/**
 * Brings back the single most recently undone change.
 *
 * Left open to any player with access, not only whoever undid it — the same
 * "everyone may move everything" philosophy as the rest of the board. Any new
 * change clears this stack (see `record`), so a redo is only ever offered
 * right after an undo, before anyone has acted since.
 */
function redoOneBoardChange(state: GameState, playerId: string): ActionResult {
  const denied = requireAccess(state, playerId)
  if (denied !== undefined) return err(denied)

  const last = state.board.redo.at(-1)
  if (last === undefined) return err({ kind: 'NOTHING_TO_REDO_ON_BOARD' })

  const redone = replaySheetApplied(takeTileCardAgain(state, last), last.sheet, 1)
  const result = withBoard(redone.state, {
    ...redone.state.board,
    pieces: applyChange(redone.state.board.pieces, last.change),
    // Re-appended at the tail of history, so its logLength is refreshed to
    // now rather than kept from when it first happened — a non-board action
    // (a card draw, say) may have grown the log while it sat on the redo
    // stack, and a stale, smaller value here would break the invariant that
    // logLength never decreases along history, which replay relies on.
    history: [...redone.state.board.history, { ...withSheet(last, redone.applied), logLength: state.log.length }],
    redo: redone.state.board.redo.slice(0, -1),
  })
  // A simple change gets its lines back, as if it had just been made
  if (last.announced !== undefined) return ok(withLinesAgain(result, last))
  const travel = travelOf(state, last)
  return ok(
    travel === undefined
      ? result
      : announceBoardChange(result, last.playerId, `moved ${travel.piece.label} to ${travel.to} again, after the Undo`, undefined),
  )
}

/**
 * A Redo that lays a drawn tile again takes the card an Undo returned out of the tile deck and onto the discard pile, as the
 * draw did, and lets that draw's line be voted back again. Only an entry tagged with its card (`drawnCard`) does this, so a tile
 * laid by hand is redone without touching the decks. Only the latest superseded line of the card comes back; earlier draws stay superseded.
 */
function takeTileCardAgain(state: GameState, entry: BoardHistoryEntry): GameState {
  const card = state.items.find((item) => item.id === entry.drawnCard)
  if (card === undefined) return state
  const lineIndex = state.log.reduce((found, line, index) => (line.item?.id === card.id && line.logType === 'ITEM' && line.superseded === true ? index : found), -1)
  if (lineIndex < 0) return state
  const discarded: Item = { ...card, ownerId: entry.playerId, hidden: true }
  return {
    ...state,
    items: state.items.filter((item) => item.id !== card.id),
    discardedItems: [...state.discardedItems, discarded],
    log: state.log.map((line, index) => {
      if (index !== lineIndex) return line
      const { superseded: _superseded, ...rest } = line
      return rest
    }),
  }
}

/** Two shuffles of the tile cards only, among the places they hold in the deck, so every other card stays where it is. */
function shuffleTileDeckTwice(state: GameState): GameState {
  const slots: number[] = []
  const cards: Item[] = []
  state.items.forEach((item, index) => {
    if (item.sheetName === 'TILES') {
      slots.push(index)
      cards.push(item)
    }
  })
  const [once, afterFirst] = shuffle(cards, state.rng)
  const [twice, rng] = shuffle(once, afterFirst)
  const items = [...state.items]
  slots.forEach((slot, position) => {
    const card = twice[position]
    if (card !== undefined) items[slot] = card
  })
  return { ...state, items, rng }
}

/**
 * Taking back a map tile that a draw laid: its card leaves the discard pile and goes back into the tile deck,
 * and only the tile deck is shuffled. The draw's own line can no longer be voted back, as the card is not in the pile.
 * `undefined` for a tile that no draw laid (one laid by hand), which undoes as before.
 */
function returnDrawnTile(state: GameState, entry: BoardHistoryEntry): GameState | undefined {
  const card = state.discardedItems.find((item) => item.id === entry.drawnCard)
  if (card === undefined) return undefined
  const owner = findPlayer(state, card.ownerId ?? '')
  const returned: GameState = {
    ...state,
    discardedItems: state.discardedItems.filter((item) => item.id !== card.id),
    ...deckWith(state, [card]),
    log: state.log.map((entry) => (entry.item?.id === card.id && entry.logType === 'ITEM' ? { ...entry, undo: null, superseded: true } : entry)),
  }
  const shuffled = shuffleTileDeckTwice(returned)
  return owner === undefined
    ? shuffled
    : appendLog(shuffled, {
        username: owner.username,
        playerId: owner.playerId,
        publicLog: `${owner.username} took the map tile back; its card is in the tile deck again. The tile deck is reshuffled`,
      })
}

/**
 * Takes back the board's last change, and with it the rest of its group when it belongs to a group move (see
 * `tagBoardGroup`). All or nothing: a step that is refused refuses the whole Undo.
 */
export function undoLastBoardChange(
  state: GameState,
  playerId: string,
  options: {
    /**
     * Refuse with `BOARD_UNDO_LOGGED` when the Undo would write to the game log (a draw, a collected token, a group
     * move), so the caller can warn the player and ask again without it (#406).
     */
    readonly requireConfirmation?: boolean
  } = {},
): ActionResult {
  // Entries that only followed a card stay where they are, and the Undo works on what lies before them
  const { history } = state.board
  let end = history.length
  while (end > 0 && history[end - 1]?.followsCard === true) end -= 1
  if (end === history.length) return undoLatest(state, playerId, options)
  const tail = history.slice(end)
  const target = history[end - 1]
  // A token's own earlier move cannot be taken back once it has followed its card elsewhere
  if (target !== undefined && tail.some((entry) => pieceIdOf(entry.change) === pieceIdOf(target.change))) return err({ kind: 'BOARD_UNDO_ASSISTED' })
  const undone = undoLatest({ ...state, board: { ...state.board, history: history.slice(0, end) } }, playerId, options)
  return undone.ok ? ok({ ...undone.value, board: { ...undone.value.board, history: [...undone.value.board.history, ...tail] } }) : undone
}

const pieceIdOf = (change: BoardChange): string | undefined =>
  'piece' in change ? change.piece.id : 'pieceId' in change ? change.pieceId : undefined

/** Marks the entries added since `before`, and those named, as following a card (`BoardHistoryEntry.followsCard`). */
export function markFollowsCard(before: GameState, after: GameState, historyIds: readonly string[] = []): GameState {
  const added = before.board.history.length
  return {
    ...after,
    board: {
      ...after.board,
      history: after.board.history.map((entry, index) => (index >= added || historyIds.includes(entry.id) ? { ...entry, followsCard: true as const } : entry)),
    },
  }
}

/** The Undo itself, on a history whose newest entry is the one to take back. */
function undoLatest(
  state: GameState,
  playerId: string,
  options: {
    /**
     * Refuse with `BOARD_UNDO_LOGGED` when the Undo would write to the game log (a draw, a collected token, a group
     * move), so the caller can warn the player and ask again without it (#406).
     */
    readonly requireConfirmation?: boolean
  } = {},
): ActionResult {
  const done = undoWholeGroup(state, playerId)
  if (options.requireConfirmation === true && done.ok && writesToLog(state, done.value)) return err({ kind: 'BOARD_UNDO_LOGGED' })
  return done
}

/** Whether an Undo left a trace in the game log: a line added or an old one changed. Deleting lines is not one. */
function writesToLog(before: GameState, after: GameState): boolean {
  if (after.log.length > before.log.length) return true
  return after.log.length === before.log.length && after.log.some((entry, index) => entry !== before.log[index])
}

function undoWholeGroup(state: GameState, playerId: string): ActionResult {
  const group = state.board.history.at(-1)?.group
  const first = undoOneBoardChange(state, playerId)
  if (!first.ok || group === undefined) return first
  let current = first.value
  // A step that offers no Redo (a collected token, a Spanish building) empties the stack: it then does so for the
  // whole group, or a Redo would bring back only some of the figures.
  let noRedo = current.board.redo.length < state.board.redo.length + 1
  while (current.board.history.at(-1)?.group === group) {
    const before = current.board.redo.length
    const next = undoOneBoardChange(current, playerId)
    if (!next.ok) return next
    if (next.value.board.redo.length < before + 1) noRedo = true
    current = next.value
  }
  return ok(noRedo ? { ...current, board: { ...current.board, redo: [] } } : current)
}

/** Brings back the most recently undone change, and the rest of its group (see `undoLastBoardChange`). */
export function redoLastBoardChange(state: GameState, playerId: string): ActionResult {
  const redoneEntries = redoBoardChanges(state, playerId)
  if (!redoneEntries.ok) return redoneEntries
  // A move that killed scouts on arrival kills them again (the entries came back) and gives their loot again
  const lastEntry = redoneEntries.value.board.history.at(-1)
  const killedAgain = lastEntry === undefined ? undefined : undoneScoutKillEndingAt(redoneEntries.value, lastEntry.id)
  const redone: Extract<ActionResult, { readonly ok: true }> = ok(killedAgain === undefined ? redoneEntries.value : redoScoutKill(redoneEntries.value, killedAgain))
  // A move whose battle the Undo called off starts it again: the army stands on the figures it met
  const last = redone.value.board.history.at(-1)
  const called = last === undefined ? undefined : redone.value.startedBattles?.find((candidate) => candidate.historyId === last.id && candidate.calledOff === true)
  if (called === undefined) return redone
  if (called.opponentId === 'barbarians') return fightVillageAgain(redone.value, called)
  if (redone.value.battle !== null) return redone
  // Only while the army still meets the same player: the board may have changed since (the other army left, another came)
  if (armyContactOpponent(redone.value, called.moverId, called.attackerId) !== called.opponentId) return redone
  const started = initiateBattle(redone.value, { initiatorId: called.attackerId, opponentId: called.opponentId })
  // A battle that cannot start (a player who has left) leaves the Redo as it was: the players start it by hand
  return ok(started.ok ? tagStartedBattle(started.value, redone.value.endedBattle, called.moverId) : redone.value)
}

/**
 * The Redo of an army's move onto a village starts the fight for it again: the army may not stand there without one, so the
 * whole Redo is refused while another battle is on. Nothing to fight for when the village is gone, or another player's army
 * has arrived on it since.
 */
function fightVillageAgain(state: GameState, called: StartedBattle): ActionResult {
  const mover = state.board.pieces.find((piece) => piece.id === called.moverId)
  const at = mover === undefined ? null : mapCellOf(state.board, mover)
  const onVillage = at !== null && mapTokensOf(state.board).some(
    (token) => token.sheet === 'VILLAGES' && token.cell.column === at.column && token.cell.row === at.row,
  )
  if (!onVillage || armyContactOpponent(state, called.moverId, called.attackerId) !== undefined) return ok(state)
  if (state.battle !== null) {
    return err({ kind: 'FIGURE_MOVE_ILLEGAL', reason: 'An army that ends on a village must fight the barbarians for it. End the battle that is on first.' })
  }
  const started = initiateBattle(state, { initiatorId: called.attackerId, opponentId: 'barbarians' })
  return started.ok ? ok(tagStartedBattle(started.value, state.endedBattle, called.moverId)) : started
}

function redoBoardChanges(state: GameState, playerId: string): ActionResult {
  const group = state.board.redo.at(-1)?.group
  const first = redoOneBoardChange(state, playerId)
  if (!first.ok || group === undefined) return first
  let current = first.value
  while (current.board.redo.at(-1)?.group === group) {
    const next = redoOneBoardChange(current, playerId)
    if (!next.ok) return next
    current = next.value
  }
  return ok(current)
}

/** Helper for the server: the players an area layout is built from. */
export function areaPlayers(state: GameState): readonly Playerhand[] {
  return state.players
}
