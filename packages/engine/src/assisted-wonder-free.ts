/**
 * The wonders whose Start of Turn ability builds something for free:
 *
 * - Taj Mahal: "Build a building you've unlocked in one of your cities for free." Placed like A. P. Giannini's free
 *   building (`assisted-free-building.ts`), with the same choices and the same effect kind.
 * - The Great Wall: "Build city walls in one of your cities for free." The city marker is turned to its walled side.
 *   City Walls need Masonry, as they do when they are built or given to the Egyptians (decisions.md, Wonder effects).
 * - The Hanging Gardens: "Build a figure in the square containing the Hanging Gardens for free." An army or a scout is
 *   put on the wonder's square (ruling 219); the player may decline by not pressing (ruling 220).
 *
 * Each is once per turn, in the player's open Start of Turn, and an undo of the line takes the building, the walls or
 * the figure back and frees the turn's use.
 */

import { flipPieceUnchecked, placeUnchecked, removePiece } from './actions/board.js'
import { blocked, lastLogId, playerOf, rejected, techBlock, useTurnAction } from './assisted-core.js'
import type { AssistedActionDefinition, AssistedAvailability, BlockedAvailability, Reversed } from './assisted-core.js'
import { countLinesIn } from './assisted-culture.js'
import { placeFreeBuilding, reverseFreeBuilding, withArticle } from './assisted-free-building.js'
import { replacingText } from './assisted-replace.js'
import { startOfTurnGate } from './assisted-sot.js'
import { blockadedPieceIds, cityFootprintsOf, mapCellOf } from './blockade.js'
import type { Cell } from './blockade.js'
import { findBoardAsset, remainingBoardAssetCount } from './board.js'
import { buildSquareRefusal, figureAssetIdOf, freeBuildingChoicesOf, squareLabel, walledAssetIdOf } from './build-options.js'
import { ownCityPieces } from './city-founding.js'
import { cityProductionsOf } from './city-production.js'
import { activeWonderOwnerIds } from './coins.js'
import type { EngineError } from './errors.js'
import { appendLog } from './log.js'
import { figureSpotIn } from './movement.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { AssistedActionRecord, FreeBuildingChoice, GameState, Playerhand } from './state.js'
import type { PlayerTurn } from './turn.js'

const WONDERS = 'Wonders'

/** An explicitly owned wonder that no enemy figure blockades. Obsolescence is not tracked. */
export const wonderBlock =
  (assetId: string, label: string) =>
  (state: GameState, player: Playerhand): BlockedAvailability | undefined => {
    const owns = state.board.pieces.some(
      (piece) => piece.category === 'wonder' && piece.assetId === assetId && piece.ownerId === player.playerId,
    )
    if (!owns) return blocked('not-owned', `You do not own ${label}.`)
    return activeWonderOwnerIds(state.board.pieces, assetId, blockadedPieceIds(state)).has(player.playerId)
      ? undefined
      : blocked('unavailable', `${label} is blockaded by an enemy figure, so you cannot use it.`)
  }

interface WonderSpec {
  readonly assetId: string
  readonly label: string
  /** The usage key of the log-only note this replaces, so a use recorded under it still counts. */
  readonly usageKey: string
}

const TAJ_MAHAL: WonderSpec = { assetId: 'wonders/tajmahal', label: 'Taj Mahal', usageKey: 'wonder:tajmahal' }
const GREAT_WALL: WonderSpec = { assetId: 'wonders/greatwall', label: 'The Great Wall', usageKey: 'wonder:greatwall' }
const HANGING_GARDENS: WonderSpec = { assetId: 'wonders/hanginggardens', label: 'The Hanging Gardens', usageKey: 'wonder:hanginggardens' }

type Gate = { readonly turn: PlayerTurn } | { readonly blocked: BlockedAvailability }

/** The wonder is in play, the Start of Turn is open and the wonder is not used yet this turn. */
function gateOf(state: GameState, player: Playerhand, spec: WonderSpec): Gate {
  const missing = wonderBlock(spec.assetId, spec.label)(state, player)
  if (missing !== undefined) return { blocked: missing }
  return startOfTurnGate(state, player, { usageKey: spec.usageKey, label: spec.label, strict: true })
}

/** Writes the use and the public line, counting the board changes into it. */
function finish(
  state: GameState,
  player: Playerhand,
  turn: PlayerTurn,
  spec: WonderSpec,
  text: string,
  historyIds: readonly string[],
  at: string | undefined,
  requestId: string,
): { readonly state: GameState; readonly logId: string } {
  const holder = playerOf(state, player.playerId) ?? player
  const used = useTurnAction(state, holder, turn, spec.usageKey, holder.stats)
  const logged = appendLog(used, {
    username: player.username,
    playerId: player.playerId,
    publicLog: text,
    privateLog: '',
    createdAt: at ?? null,
    assistedActionId: requestId,
  })
  return { state: countLinesIn(logged, historyIds), logId: lastLogId(logged) }
}

const noPlayer = () => blocked('unavailable', 'You are not a player in this game.')

// ---------------------------------------------------------------------------
// Taj Mahal
// ---------------------------------------------------------------------------

function tajMahalAvailability(state: GameState, player: Playerhand): AssistedAvailability {
  const open = gateOf(state, player, TAJ_MAHAL)
  if ('blocked' in open) return open.blocked
  if (freeBuildingChoicesOf(state, player).length === 0) {
    return blocked('unavailable', 'No building you have unlocked has an empty square in the outskirts of your cities.')
  }
  return { status: 'ready', reason: 'Build one building you have unlocked in one of your cities for free (Taj Mahal).' }
}

const tajMahalBuild: AssistedActionDefinition = {
  kind: 'tajMahalBuild',
  techName: null,
  label: 'Free building (Taj Mahal)',
  button: false,
  usageKey: TAJ_MAHAL.usageKey,
  phase: 'SOT',
  group: WONDERS,
  strictOnce: true,

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    return player === undefined ? noPlayer() : tajMahalAvailability(state, player)
  },

  apply(state, player, context) {
    let open: PlayerTurn | undefined
    const placed = placeFreeBuilding(
      state,
      player,
      context,
      'tajMahalBuild',
      freeBuildingChoicesOf,
      () => {
        const gate = gateOf(state, player, TAJ_MAHAL)
        if ('blocked' in gate) return gate.blocked
        open = gate.turn
        return undefined
      },
      'it must be a building you have unlocked, on an empty legal square in the outskirts of one of your cities, with some left in the supply.',
    )
    if (!placed.ok) return placed
    if (open === undefined) return err(rejected('tajMahalBuild', blocked('unavailable', 'Taj Mahal is not open.')))
    const done = finish(
      placed.value.state,
      player,
      open,
      TAJ_MAHAL,
      `${player.username} built ${withArticle(placed.value.name)} on ${placed.value.where} for free with Taj Mahal${replacingText(placed.value.replaces)}`,
      placed.value.historyIds,
      context.at,
      context.requestId,
    )
    return ok({ state: done.state, effect: placed.value.effect, logId: done.logId })
  },

  reverse(state, player, record, at) {
    return reverseFreeBuilding(state, player, record, at ?? null, {
      source: 'Taj Mahal',
      again: 'the free building can be taken again',
    })
  },
}

/** The choices behind the Taj Mahal panel, `null` unless the viewer owns an active Taj Mahal. */
export function tajMahalViewOf(state: GameState, player: Playerhand) {
  if (wonderBlock(TAJ_MAHAL.assetId, TAJ_MAHAL.label)(state, player) !== undefined) return null
  const availability = tajMahalAvailability(state, player)
  return {
    status: availability.status,
    reason: availability.reason,
    choices: availability.status === 'ready' ? freeBuildingChoicesOf(state, player) : ([] as readonly FreeBuildingChoice[]),
  }
}

// ---------------------------------------------------------------------------
// The Great Wall
// ---------------------------------------------------------------------------

/** The own cities that have no walls yet, with the label the player knows them by. Empty without Masonry. */
function wallableCities(state: GameState, player: Playerhand): readonly { readonly pieceId: string; readonly label: string }[] {
  if (techBlock(player, 'Masonry') !== undefined) return []
  const labels = new Map(cityProductionsOf(state, player).map((city) => [city.pieceId, city.label]))
  return ownCityPieces(state, player)
    .filter((piece) => walledAssetIdOf(piece.assetId) !== undefined)
    .map((piece) => ({ pieceId: piece.id, label: labels.get(piece.id) ?? piece.id }))
}

function greatWallAvailability(state: GameState, player: Playerhand): AssistedAvailability {
  const open = gateOf(state, player, GREAT_WALL)
  if ('blocked' in open) return open.blocked
  if (techBlock(player, 'Masonry') !== undefined) {
    return blocked('unavailable', 'City Walls need Masonry, and it must be revealed.')
  }
  if (wallableCities(state, player).length === 0) {
    return blocked('unavailable', 'Every city of yours on the map has City Walls already.')
  }
  return { status: 'ready', reason: 'Build City Walls in one of your cities for free (The Great Wall).' }
}

const greatWallWalls: AssistedActionDefinition = {
  kind: 'greatWallWalls',
  techName: null,
  label: 'Free City Walls (The Great Wall)',
  button: false,
  usageKey: GREAT_WALL.usageKey,
  phase: 'SOT',
  group: WONDERS,
  strictOnce: true,

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    return player === undefined ? noPlayer() : greatWallAvailability(state, player)
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('greatWallWalls', blocked('unavailable', reason))
    const payload = context.payload
    const cityPieceId: unknown = payload !== undefined && 'cityPieceId' in payload ? payload.cityPieceId : undefined
    if (typeof cityPieceId !== 'string') return err(failed('Choose the city that gets the walls.'))
    const open = gateOf(state, player, GREAT_WALL)
    if ('blocked' in open) return err(rejected('greatWallWalls', open.blocked))
    if (techBlock(player, 'Masonry') !== undefined) return err(failed('City Walls need Masonry, and it must be revealed.'))
    const city = wallableCities(state, player).find((candidate) => candidate.pieceId === cityPieceId)
    const piece = state.board.pieces.find((candidate) => candidate.id === cityPieceId && candidate.category === 'city')
    if (city === undefined || piece === undefined) {
      return err(failed('Choose one of your cities on the map that has no City Walls yet.'))
    }
    const walled = walledAssetIdOf(piece.assetId)
    if (walled === undefined || findBoardAsset(walled) === undefined) {
      return err(failed('The walled city marker is not in the game data.'))
    }
    const flipped = flipPieceUnchecked(state, {
      playerId: player.playerId,
      pieceId: piece.id,
      assetId: walled,
      ...(context.at === undefined ? {} : { at: context.at }),
    })
    const entry = flipped?.board.history.at(-1)
    if (flipped === undefined || entry === undefined || entry.change.kind !== 'flip') {
      return err(failed('The city marker could not be turned over to its walled side.'))
    }
    const done = finish(
      flipped,
      player,
      open.turn,
      GREAT_WALL,
      `${player.username} built City Walls in ${city.label} for free with The Great Wall`,
      [entry.id],
      context.at,
      context.requestId,
    )
    return ok({
      state: done.state,
      effect: {
        kind: 'wonderWalls',
        cityPieceId: piece.id,
        cityLabel: city.label,
        walls: { pieceId: piece.id, from: entry.change.from, to: entry.change.to, historyId: entry.id },
      },
      logId: done.logId,
    })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'wonderWalls') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const refused = (reason: string) => err({ kind: 'ASSISTED_UNDO_BLOCKED' as const, logId: record.logId, reason })
    const city = state.board.pieces.find((piece) => piece.id === effect.walls.pieceId)
    if (city === undefined) return refused('The city is no longer on the board, so the City Walls cannot be undone.')
    if (city.assetId !== effect.walls.to.assetId) {
      return refused('The city marker is not on its walled side any more, so the City Walls cannot be undone.')
    }
    const flipped = flipPieceUnchecked(state, {
      playerId: record.playerId,
      pieceId: city.id,
      assetId: effect.walls.from.assetId,
      ...(at === null ? {} : { at }),
    })
    if (flipped === undefined) return refused('The city marker could not be turned back.')
    return ok({
      state: flipped,
      text: `${player.username}'s free City Walls in ${effect.cityLabel} were undone: the city marker was turned back to its unwalled side`,
    })
  },
}

/** The cities that can take the walls, `null` unless the viewer owns an active Great Wall. */
export function greatWallViewOf(state: GameState, player: Playerhand) {
  if (wonderBlock(GREAT_WALL.assetId, GREAT_WALL.label)(state, player) !== undefined) return null
  const availability = greatWallAvailability(state, player)
  return {
    status: availability.status,
    reason: availability.reason,
    cities: availability.status === 'ready' ? wallableCities(state, player) : [],
  }
}

// ---------------------------------------------------------------------------
// The Hanging Gardens
// ---------------------------------------------------------------------------

const FIGURES = ['army', 'scout'] as const
type FigureKind = (typeof FIGURES)[number]

interface GardensSquare {
  readonly cell: Cell
  readonly cityPieceId: string
  readonly hasEnemyFigure: boolean
}

/** The square of the player's Hanging Gardens and the city whose outskirts it is in, or a sentence saying why there is none. */
function gardensSquareOf(state: GameState, player: Playerhand): GardensSquare | string {
  const wonder = state.board.pieces.find(
    (piece) => piece.category === 'wonder' && piece.assetId === HANGING_GARDENS.assetId && piece.ownerId === player.playerId,
  )
  const cell = wonder === undefined ? null : mapCellOf(state.board, wonder)
  if (cell === null) return 'The Hanging Gardens are not on a square of the map.'
  const colour = player.color?.toLowerCase()
  const city =
    colour === undefined
      ? undefined
      : cityFootprintsOf(state, colour).find((footprint) =>
          footprint.outskirts.some((outskirt) => outskirt.column === cell.column && outskirt.row === cell.row),
        )
  if (city === undefined) return 'The Hanging Gardens are not in the outskirts of one of your cities.'
  return { cell, cityPieceId: city.piece.id, hasEnemyFigure: city.hasEnemyFigureAt(cell) }
}

/** Why the figure cannot be put on the square now, or `undefined` when it can. */
function figureRefusal(state: GameState, player: Playerhand, square: GardensSquare, kind: FigureKind): string | undefined {
  const colour = player.color?.toLowerCase()
  const asset = colour === undefined ? undefined : findBoardAsset(figureAssetIdOf(colour, kind))
  if (asset === undefined) return 'This figure is not in the game data.'
  const remaining = remainingBoardAssetCount(asset, state.board.pieces, state.numOfPlayers)
  if (remaining !== undefined && remaining <= 0) {
    return `None left in the supply: all your ${kind === 'army' ? 'armies' : 'scouts'} are on the board.`
  }
  return buildSquareRefusal(state, player, square.cityPieceId, { kind }, square.cell)
}

function hangingGardensAvailability(state: GameState, player: Playerhand): AssistedAvailability {
  const open = gateOf(state, player, HANGING_GARDENS)
  if ('blocked' in open) return open.blocked
  const square = gardensSquareOf(state, player)
  if (typeof square === 'string') return blocked('unavailable', square)
  const reasons = FIGURES.map((kind) => figureRefusal(state, player, square, kind))
  if (reasons.every((reason) => reason !== undefined)) {
    return blocked('unavailable', `No figure can be put on ${squareLabel(square.cell)}: ${reasons.join(' ')}`)
  }
  return {
    status: 'ready',
    reason: `Put an army or a scout on ${squareLabel(square.cell)}, the square of the Hanging Gardens, for free.`,
  }
}

const hangingGardensFigure: AssistedActionDefinition = {
  kind: 'hangingGardensFigure',
  techName: null,
  label: 'Free figure (The Hanging Gardens)',
  button: false,
  usageKey: HANGING_GARDENS.usageKey,
  phase: 'SOT',
  group: WONDERS,
  strictOnce: true,

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    return player === undefined ? noPlayer() : hangingGardensAvailability(state, player)
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('hangingGardensFigure', blocked('unavailable', reason))
    const payload = context.payload
    const figure: unknown = payload !== undefined && 'figure' in payload ? payload.figure : undefined
    if (figure !== 'army' && figure !== 'scout') return err(failed('Choose an army or a scout.'))
    const open = gateOf(state, player, HANGING_GARDENS)
    if ('blocked' in open) return err(rejected('hangingGardensFigure', open.blocked))
    const square = gardensSquareOf(state, player)
    if (typeof square === 'string') return err(failed(square))
    const refusal = figureRefusal(state, player, square, figure)
    if (refusal !== undefined) return err(failed(refusal))
    const colour = player.color?.toLowerCase() ?? ''
    const asset = findBoardAsset(figureAssetIdOf(colour, figure))
    if (asset === undefined) return err(failed('This figure is not in the game data.'))
    const where = squareLabel(square.cell)
    // A figure takes the first free spot on its square, so it does not hide one that already stands there
    const [x, y] = figureSpotIn(state.board, square.cell, { id: '', width: asset.width, height: asset.height })
    const placed = placeUnchecked(state, {
      playerId: player.playerId,
      assetId: asset.id,
      x,
      y,
      ...(context.at === undefined ? {} : { at: context.at }),
    })
    const entry = placed?.board.history.at(-1)
    if (placed === undefined || entry === undefined || entry.change.kind !== 'place') {
      return err(failed(`The ${figure} could not be placed on ${where}.`))
    }
    const landed = mapCellOf(placed.board, entry.change.piece)
    if (landed === null || landed.column !== square.cell.column || landed.row !== square.cell.row) {
      return err(failed(`The ${figure} could not be placed on ${where}.`))
    }
    const note = figure === 'army' && square.hasEnemyFigure ? '. An enemy figure stands there: start any battle yourself' : ''
    const done = finish(
      placed,
      player,
      open.turn,
      HANGING_GARDENS,
      `${player.username} built ${figure === 'army' ? 'an army' : 'a scout'} on ${where} for free with The Hanging Gardens${note}`,
      [entry.id],
      context.at,
      context.requestId,
    )
    return ok({
      state: done.state,
      effect: {
        kind: 'wonderFigure',
        figure,
        square: { column: square.cell.column, row: square.cell.row, label: where },
        pieceId: entry.change.piece.id,
        historyId: entry.id,
      },
      logId: done.logId,
    })
  },

  reverse(state, player, record, at): Result<Reversed, EngineError> {
    return reverseFigure(state, player, record, at ?? null)
  },
}

function reverseFigure(state: GameState, player: Playerhand, record: AssistedActionRecord, at: string | null): Result<Reversed, EngineError> {
  const effect = record.effect
  if (effect.kind !== 'wonderFigure') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
  const refused = (reason: string) => err({ kind: 'ASSISTED_UNDO_BLOCKED' as const, logId: record.logId, reason })
  const piece = state.board.pieces.find((candidate) => candidate.id === effect.pieceId)
  if (piece === undefined) return refused(`The ${effect.figure} is no longer on the board, so this cannot be undone.`)
  const cell = mapCellOf(state.board, piece)
  if (cell === null || cell.column !== effect.square.column || cell.row !== effect.square.row) {
    return refused(`The ${effect.figure} has left ${effect.square.label}. Move it back first.`)
  }
  const removed = removePiece(state, { playerId: player.playerId, pieceId: piece.id, ...(at === null ? {} : { at }) })
  if (!removed.ok) return refused(`The ${effect.figure} could not be taken off the board.`)
  return ok({
    state: removed.value,
    text: `${player.username}'s free ${effect.figure} on ${effect.square.label} was undone: it was taken off the board`,
  })
}

/** Which figures can go on the Hanging Gardens' square, `null` unless the viewer owns an active Hanging Gardens. */
export function hangingGardensViewOf(state: GameState, player: Playerhand) {
  if (wonderBlock(HANGING_GARDENS.assetId, HANGING_GARDENS.label)(state, player) !== undefined) return null
  const availability = hangingGardensAvailability(state, player)
  const square = gardensSquareOf(state, player)
  return {
    status: availability.status,
    reason: availability.reason,
    square: typeof square === 'string' ? null : squareLabel(square.cell),
    figures: FIGURES.map((kind) => {
      const reason = typeof square === 'string' ? square : figureRefusal(state, player, square, kind)
      return { kind, available: availability.status === 'ready' && reason === undefined, reason: reason ?? null }
    }),
  }
}

export const WONDER_FREE_ACTIONS: readonly AssistedActionDefinition[] = [tajMahalBuild, greatWallWalls, hangingGardensFigure]
