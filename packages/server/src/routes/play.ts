/**
 * Port of `resource/DrawResource.java` and `resource/PlayerResource.java`:
 * drawing, battle, techs, social policy, revealing, trading, turns and undo.
 */

import type {
  AssistedPayload,
  BuildItem,
  BuildBoost,
  BuildPayload,
  DevoteToTheArtsPayload,
  GameState,
  GrowDirection,
  Government,
  HarvestPayload,
  LootEffect,
  PlayerStatKey,
  SetupFigure,
  SheetName,
  StartBuildingProgramPayload,
  UpgradeBuildingsPayload,
} from '@civ/engine'
import {
  ALL_WONDERS,
  BUILDABLE_BUILDING_IDS,
  PRODUCTION_BOOSTS,
  parseResourcePayments,
  passKillCancel,
  BUILDING_UPGRADES,
  MAX_DEVOTE_CULTURE,
  RESOURCE_KINDS,
  UNIT_TYPES,
  SETUP_DIRECTIONS,
  SETUP_FIGURES,
  STARTING_BONUSES,
  chooseStartingBonus,
  placeReservedWonder,
  WONDER_ASSET_IDS,
  chooseSocialPolicy,
  countSetupTrade,
  finishSetupStep,
  chooseTech,
  discardBarbarians,
  undoDiscardBarbarians,
  discardItem,
  discardRandomGreatPerson,
  drawResolvingVillage,
  drawBarbarians,
  drawUnitsForBattle,
  drawWonder,
  endBattle,
  findSheetName,
  initiateUndo,
  isAssistedActionKind,
  LOOT_CULTURE_LEVELS,
  LOOT_RESOURCE_KINDS,
  LOOTABLE_COIN_SOURCES,
  dismissLoot,
  takeLoot,
  undoLootTaking,
  markNoResearch,
  markPhasesDone,
  placeGreatPersonInPyramid,
  placeSetupFigure,
  passSetup,
  placeSetupWonder,
  postOrder,
  communismRewindRevision,
  defectionRewindRevision,
  DEFECTION_CARDS,
  performAssistedAction,
  playerPutsItemBackInDeck,
  activeUndos,
  remainingTechsForPlayer,
  removeTech,
  removeSocialPolicy,
  revealAndDiscardBattlehand,
  revealItem,
  revealSocialPolicy,
  revealTech,
  revealedTechsForAllPlayers,
  saveNote,
  setCapital,
  setCoinSource,
  purchaseCoin,
  setPlayerStat,
  setPlayerGovernment,
  setPyramidPlacementSlot,
  setTechSlot,
  tradeToPlayer,
  turnStatus,
  undoSetupStep,
  unmarkPhaseDone,
  vote,
} from '@civ/engine'
import type { TurnPhase } from '@civ/engine'
import { TURN_PHASES } from '@civ/engine'
import type { Context } from 'hono'

import type { App } from '../app.js'
import { newId } from '../auth.js'
import type { AppContext, Variables } from '../context.js'
import {
  announceChat,
  applyToGame,
  asRecord,
  authenticateOptionallyWith,
  authenticateWith,
  currentPlayer,
  optionalBoolean,
  optionalNumber,
  optionalString,
  readGame,
  requireString,
} from '../context.js'
import { sendError } from '../errors.js'
import { parseActionArgs, takesArgs } from './assisted-args.js'

/** What a client may use as a `requestId`: 1 to 64 characters of a small safe set. */
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,64}$/

const BUILD_FIELDS = ['cityPieceId', 'item', 'target', 'rush', 'free', 'playCards', 'boosts'] as const

/** The most We Love cards and the most tech boosts one build may carry (there are four boosts; a hand holds few We Love cards). */
const MAX_BUILD_CARDS = 6

/** The highest map column or row a request may name; the largest board has 16 squares a side, so this is generous. */
const MAX_BUILD_COORDINATE = 63

/** What every `/actions` body carries besides the payload of the action. */
const ACTION_ENVELOPE_FIELDS: readonly string[] = ['action', 'requestId', 'rev', 'confirmedRepeat', 'args']

/** The fields of the body that are neither the envelope nor `allowed`, for an action whose payload is checked strictly. */
const extraFields = (body: Record<string, unknown>, allowed: readonly string[]): readonly string[] =>
  Object.keys(body).filter((key) => !ACTION_ENVELOPE_FIELDS.includes(key) && !allowed.includes(key))

/**
 * The `build` payload from a request body, or a sentence saying what is wrong
 * with it. Only the shape is checked here (ids, a known building or unit type,
 * whole numbers, a boolean, no extra fields in the body or the item); whether the city, the
 * item and the square are legal is the engine's decision, made from the fresh
 * state. A building, a wonder or a figure needs a target, a unit and City Walls must not have one.
 */
function parseBuildPayload(body: Record<string, unknown>): BuildPayload | string {
  const extra = extraFields(body, BUILD_FIELDS)
  if (extra.length > 0) return `build takes only ${BUILD_FIELDS.join(', ')}, not ${extra.join(', ')}`
  const cityPieceId = requireString(body, 'cityPieceId')
  if (cityPieceId === undefined || !REQUEST_ID.test(cityPieceId)) {
    return 'cityPieceId is required: 1 to 64 characters, letters, digits and . _ : -'
  }
  const item = asRecord(body['item'])
  const keys = Object.keys(item)
  const hasOnly = (...allowed: readonly string[]): boolean =>
    keys.length === allowed.length && allowed.every((key) => keys.includes(key))
  let parsed: BuildItem | undefined
  if (item['kind'] === 'building' && hasOnly('kind', 'assetId')) {
    const assetId = item['assetId']
    if (typeof assetId === 'string' && BUILDABLE_BUILDING_IDS.includes(assetId)) {
      parsed = { kind: 'building', assetId }
    }
  } else if (item['kind'] === 'wonder' && hasOnly('kind', 'assetId')) {
    const assetId = item['assetId']
    if (typeof assetId === 'string' && WONDER_ASSET_IDS.includes(assetId)) {
      parsed = { kind: 'wonder', assetId }
    }
  } else if ((item['kind'] === 'army' || item['kind'] === 'scout') && hasOnly('kind')) {
    parsed = { kind: item['kind'] }
  } else if (item['kind'] === 'unit' && hasOnly('kind', 'unitType')) {
    const unitType = UNIT_TYPES.find((candidate) => candidate === item['unitType'])
    if (unitType !== undefined) parsed = { kind: 'unit', unitType }
  } else if (item['kind'] === 'walls' && hasOnly('kind')) {
    parsed = { kind: 'walls' }
  }
  if (parsed === undefined) {
    return (
      `item must be { kind: "building", assetId } with the asset id of a building that can be built, ` +
      `{ kind: "wonder", assetId } with the asset id of a wonder, ` +
      `{ kind: "army" }, { kind: "scout" }, { kind: "walls" } or { kind: "unit", unitType } with unitType one of ${UNIT_TYPES.join(', ')}; no other fields`
    )
  }
  const rush = body['rush']
  if (rush !== undefined && typeof rush !== 'boolean') return 'rush must be a boolean'
  const free = body['free']
  if (free !== undefined && typeof free !== 'boolean') return 'free must be a boolean'
  // The We Love cards of the hand (item ids) and the tech boosts (by name) that make up the production, played with the build
  const playCards = body['playCards']
  if (playCards !== undefined && (!Array.isArray(playCards) || playCards.length > MAX_BUILD_CARDS || !playCards.every((id) => typeof id === 'string' && REQUEST_ID.test(id)))) {
    return `playCards must be a list of at most ${MAX_BUILD_CARDS} card ids`
  }
  // Each boost is { tech, payments? }: payments is the optional choice of which Wheat pays, the shape the boost's own button takes
  const boosts = body['boosts']
  const boostNames: readonly string[] = PRODUCTION_BOOSTS.map((boost) => boost.techName)
  const badBoosts = `boosts must be a list of { tech, payments? } with tech one of ${boostNames.join(', ')}`
  let parsedBoosts: readonly BuildBoost[] | undefined
  if (boosts !== undefined) {
    if (!Array.isArray(boosts) || boosts.length > boostNames.length) return badBoosts
    const list: BuildBoost[] = []
    for (const entry of boosts) {
      const record = typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? asRecord(entry) : undefined
      if (record === undefined || Object.keys(record).some((key) => key !== 'tech' && key !== 'payments')) return badBoosts
      const tech = record['tech']
      if (typeof tech !== 'string' || !boostNames.includes(tech)) return badBoosts
      if (record['payments'] === undefined) {
        list.push({ tech })
        continue
      }
      const checked = parseResourcePayments(record['payments'], ['Wheat'])
      if (!checked.ok) return `boosts: ${checked.error}`
      list.push({ tech, payments: checked.value })
    }
    parsedBoosts = list
  }
  const optionalRush = {
    ...(rush === undefined ? {} : { rush }),
    ...(free === undefined ? {} : { free }),
    ...(playCards === undefined || playCards.length === 0 ? {} : { playCards: playCards as readonly string[] }),
    ...(parsedBoosts === undefined || parsedBoosts.length === 0 ? {} : { boosts: parsedBoosts }),
  }

  if (parsed.kind === 'unit') {
    // A unit is a card in the hand: there is no square to name
    if (body['target'] !== undefined) return 'a unit has no target: it is a card, not placed on a square'
    return { cityPieceId, item: parsed, ...optionalRush }
  }
  if (parsed.kind === 'walls') {
    // City Walls turn the city marker over: there is no square to name either
    if (body['target'] !== undefined) return 'City Walls have no target: they turn the city marker over'
    return { cityPieceId, item: parsed, ...optionalRush }
  }
  const target = asRecord(body['target'])
  const column = target['column']
  const row = target['row']
  const whole = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_BUILD_COORDINATE
  if (!whole(column) || !whole(row)) {
    return `target must be { column, row }, whole numbers from 0 to ${MAX_BUILD_COORDINATE}`
  }
  return { cityPieceId, item: parsed, target: { column, row }, ...optionalRush }
}

/**
 * The `startBuildingProgram` payload, or a sentence saying what is wrong with it:
 * exactly `cityPieceId`, nothing else. Whether the city is the player's and free of a
 * marker is the engine's decision.
 */
function parseStartBuildingProgramPayload(body: Record<string, unknown>): StartBuildingProgramPayload | string {
  const extra = extraFields(body, ['cityPieceId'])
  if (extra.length > 0) return `startBuildingProgram takes only cityPieceId, not ${extra.join(', ')}`
  const cityPieceId = requireString(body, 'cityPieceId')
  if (cityPieceId === undefined || !REQUEST_ID.test(cityPieceId)) {
    return 'cityPieceId is required: 1 to 64 characters, letters, digits and . _ : -'
  }
  return { cityPieceId }
}

const SETUP_FIELDS = ['step', 'bonus', 'tech', 'undo', 'figure', 'column', 'row', 'direction', 'requestId', 'rev'] as const
const SETUP_STEPS = ['bonus', 'reserve', 'capital', 'figure', 'trade', 'wonder', 'finish', 'pass'] as const

/** One setup request, checked for its shape only: whether the square, the figure and the step are legal is the engine's decision. */
type SetupRequest =
  | { readonly step: 'bonus'; readonly bonus: (typeof STARTING_BONUSES)[number]; readonly tech?: string }
  | { readonly step: 'reserve'; readonly column: number; readonly row: number }
  | { readonly step: 'capital'; readonly column: number; readonly row: number; readonly direction?: GrowDirection }
  | { readonly step: 'figure'; readonly figure: SetupFigure; readonly column: number; readonly row: number }
  | { readonly step: 'trade' }
  | { readonly step: 'wonder'; readonly column: number; readonly row: number }
  | { readonly step: 'finish' }
  | { readonly step: 'pass' }
  | { readonly undo: true; readonly step: 'capital' | 'trade' | 'wonder' }
  | { readonly undo: true; readonly step: 'figure'; readonly figure: SetupFigure }

/**
 * The `/setup` body, or a sentence saying what is wrong with it. Exactly the fields of the step and nothing else:
 * `capital` takes `column` and `row` (and for the Indians `direction`), `figure` a `figure` (`army`, `scout` or `white`)
 * and `column` and `row`, `trade` nothing, `wonder` `column` and `row`; `undo: true` takes the step back and, for
 * `figure`, names which. `finish` (the Finish setup button) and `pass` (End turn on the Setup tab) take nothing. `requestId`
 * and `rev` are the envelope, as the neighbouring routes take them.
 */
function parseSetupBody(body: Record<string, unknown>): SetupRequest | string {
  const stray = Object.keys(body).filter((key) => !(SETUP_FIELDS as readonly string[]).includes(key))
  if (stray.length > 0) return `setup takes only ${SETUP_FIELDS.join(', ')}, not ${stray.join(', ')}`
  const step = SETUP_STEPS.find((candidate) => candidate === body['step'])
  if (step === undefined) return `step must be one of ${SETUP_STEPS.join(', ')}`
  const undo = body['undo']
  if (undo !== undefined && typeof undo !== 'boolean') return 'undo must be a boolean'
  const whole = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_BUILD_COORDINATE
  const figure = SETUP_FIGURES.find((candidate) => candidate === body['figure'])
  if (body['figure'] !== undefined && figure === undefined) return `figure must be one of ${SETUP_FIGURES.join(', ')}`
  const direction = SETUP_DIRECTIONS.find((candidate) => candidate === body['direction'])
  if (body['direction'] !== undefined && direction === undefined) return `direction must be one of ${SETUP_DIRECTIONS.join(', ')}`
  const square = ['column', 'row'].filter((field) => body[field] !== undefined)

  if (step === 'bonus') {
    const bonus = STARTING_BONUSES.find((kind) => kind === body['bonus'])
    const tech = body['tech']
    if (!bonus || undo !== undefined || square.length || direction || figure) return 'Choose one starting bonus.'
    if (bonus === 'technology') return typeof tech === 'string' && tech ? { step, bonus, tech } : 'Choose a technology.'
    return tech === undefined ? { step, bonus } : 'Only the technology bonus takes a technology.'
  }
  if (body['bonus'] !== undefined || body['tech'] !== undefined) return 'These fields belong to the bonus step.'
  if (undo === true) {
    if (step === 'reserve') return 'Reserve placement cannot be undone.'
    if (square.length > 0 || direction !== undefined) return 'undo takes no square or direction'
    if (step === 'figure') {
      if (figure === undefined) return `undoing a figure needs figure: one of ${SETUP_FIGURES.join(', ')}`
      return { undo: true, step, figure }
    }
    if (step === 'finish' || step === 'pass') return `${step} cannot be undone`
    if (figure !== undefined) return 'figure only belongs to the figure step'
    return { undo: true, step }
  }

  if (step === 'trade' || step === 'finish' || step === 'pass') {
    if (square.length > 0 || figure !== undefined || direction !== undefined) return `${step} takes no square, figure or direction`
    return step === 'trade' ? { step: 'trade' } : step === 'finish' ? { step: 'finish' } : { step: 'pass' }
  }
  const { column, row } = body
  if (!whole(column) || !whole(row)) return `column and row are required: whole numbers from 0 to ${MAX_BUILD_COORDINATE}`
  if (step === 'figure') {
    if (figure === undefined) return `figure is required: one of ${SETUP_FIGURES.join(', ')}`
    if (direction !== undefined) return 'direction only belongs to the capital'
    return { step, figure, column, row }
  }
  if (figure !== undefined) return 'figure only belongs to the figure step'
  if (step === 'wonder' || step === 'reserve') {
    if (direction !== undefined) return 'direction only belongs to the capital'
    return step === 'reserve' ? { step: 'reserve', column, row } : { step: 'wonder', column, row }
  }
  return { step, column, row, ...(direction === undefined ? {} : { direction }) }
}

const DEVOTE_FIELDS = ['cityPieceId', 'scoutPieceIds', 'culture', 'darwin'] as const
const HARVEST_FIELDS = ['cityPieceId', 'resource', 'scoutPieceId'] as const

/** More scouts than a player owns (two a colour, one white) cannot be named, so a longer list is a mistake. */
const MAX_SCOUTS = 6

/**
 * The `devoteToTheArts` payload, or a sentence saying what is wrong with it: the city, the
 * scouts whose squares are sent to it, the culture typed by hand and whether Charles Darwin turns it into trade, the last three optional.
 * Whether the city and scouts are the player's, and what the estimate is, is the engine's decision.
 */
function parseDevotePayload(body: Record<string, unknown>): DevoteToTheArtsPayload | string {
  const extra = extraFields(body, DEVOTE_FIELDS)
  if (extra.length > 0) return `devoteToTheArts takes only ${DEVOTE_FIELDS.join(', ')}, not ${extra.join(', ')}`
  const cityPieceId = requireString(body, 'cityPieceId')
  if (cityPieceId === undefined || !REQUEST_ID.test(cityPieceId)) {
    return 'cityPieceId is required: 1 to 64 characters, letters, digits and . _ : -'
  }
  const scoutPieceIds = body['scoutPieceIds']
  if (
    scoutPieceIds !== undefined &&
    (!Array.isArray(scoutPieceIds) ||
      scoutPieceIds.length > MAX_SCOUTS ||
      !scoutPieceIds.every((id) => typeof id === 'string' && REQUEST_ID.test(id)))
  ) {
    return `scoutPieceIds must be a list of at most ${MAX_SCOUTS} scout ids`
  }
  const culture = body['culture']
  if (
    culture !== undefined &&
    (typeof culture !== 'number' || !Number.isInteger(culture) || culture < 0 || culture > MAX_DEVOTE_CULTURE)
  ) {
    return `culture must be a whole number from 0 to ${MAX_DEVOTE_CULTURE}`
  }
  const darwin = body['darwin']
  if (darwin !== undefined && typeof darwin !== 'boolean') return 'darwin must be true or false'
  return {
    cityPieceId,
    ...(scoutPieceIds === undefined ? {} : { scoutPieceIds: scoutPieceIds as string[] }),
    ...(culture === undefined ? {} : { culture: culture as number }),
    ...(darwin === undefined ? {} : { darwin }),
  }
}

/**
 * The `harvest` payload, or a sentence saying what is wrong with it: the city, one of the four
 * resources and, for a resource under a scout, the scout. Which resource the city can take is
 * the engine's decision.
 */
function parseHarvestPayload(body: Record<string, unknown>): HarvestPayload | string {
  const extra = extraFields(body, HARVEST_FIELDS)
  if (extra.length > 0) return `harvest takes only ${HARVEST_FIELDS.join(', ')}, not ${extra.join(', ')}`
  const cityPieceId = requireString(body, 'cityPieceId')
  if (cityPieceId === undefined || !REQUEST_ID.test(cityPieceId)) {
    return 'cityPieceId is required: 1 to 64 characters, letters, digits and . _ : -'
  }
  const resource = body['resource']
  if (typeof resource !== 'string' || !(RESOURCE_KINDS as readonly string[]).includes(resource)) {
    return `resource must be one of ${RESOURCE_KINDS.join(', ')}`
  }
  const scoutPieceId = body['scoutPieceId']
  if (scoutPieceId !== undefined && (typeof scoutPieceId !== 'string' || !REQUEST_ID.test(scoutPieceId))) {
    return 'scoutPieceId must be the id of a scout: 1 to 64 characters, letters, digits and . _ : -'
  }
  return { cityPieceId, resource, ...(scoutPieceId === undefined ? {} : { scoutPieceId }) }
}

/** The basic building asset ids that have an upgraded form: what `family` may name. */
const UPGRADE_FAMILIES: readonly string[] = Object.keys(BUILDING_UPGRADES)

/**
 * The `upgradeBuildings` payload, or a sentence saying what is wrong with it: only an
 * optional `family`, the asset id of a basic building. Without it every family that can
 * be upgraded is.
 */
function parseUpgradeBuildingsPayload(body: Record<string, unknown>): UpgradeBuildingsPayload | string {
  const extra = extraFields(body, ['family'])
  if (extra.length > 0) return `upgradeBuildings takes only an optional family, not ${extra.join(', ')}`
  const family = body['family']
  if (family === undefined) return {}
  if (typeof family !== 'string' || !UPGRADE_FAMILIES.includes(family)) {
    return `family must be the asset id of a basic building: ${UPGRADE_FAMILIES.join(', ')}`
  }
  return { family }
}

/** Looks up the sheet name and answers 400 when there is no such sheet. */
function parseSheetName(
  c: Context<{ Variables: Variables }>,
  raw: string | undefined,
): SheetName | Response {
  if (raw === undefined) {
    return sendError(c, 400, 'BAD_REQUEST', 'sheetName is required')
  }
  const sheetName = findSheetName(raw)
  if (sheetName === undefined) {
    return sendError(c, 400, 'BAD_REQUEST', `Unknown sheet name ${raw}`)
  }
  return sheetName
}

/** A loot effect from a request body, or `undefined` when it is not exactly one the engine knows. */
function parseLootEffect(raw: unknown): LootEffect | undefined {
  const effect = asRecord(raw)
  switch (effect['kind']) {
    case 'trade':
    case 'culture': {
      const amount = effect['amount']
      return typeof amount === 'number' && Number.isInteger(amount) ? { kind: effect['kind'], amount } : undefined
    }
    case 'resource': {
      const item = LOOT_RESOURCE_KINDS.find((kind) => kind === effect['item'])
      return item === undefined ? undefined : { kind: 'resource', item }
    }
    case 'resourcePiece': {
      const pieceId = effect['pieceId']
      return typeof pieceId === 'string' && pieceId !== '' ? { kind: 'resourcePiece', pieceId } : undefined
    }
    case 'coinDiscard':
    case 'coinSteal': {
      const source = LOOTABLE_COIN_SOURCES.find((key) => key === effect['source'])
      return source === undefined ? undefined : { kind: effect['kind'], source }
    }
    case 'tech':
      return { kind: 'tech' }
    case 'cultureCard': {
      const level = LOOT_CULTURE_LEVELS.find((candidate) => candidate === effect['level'])
      return level === undefined ? undefined : { kind: 'cultureCard', level }
    }
    default:
      return undefined
  }
}

function parsePhase(
  c: Context<{ Variables: Variables }>,
  raw: string | undefined,
): TurnPhase | Response {
  const phase = TURN_PHASES.find((candidate) => candidate === raw?.toUpperCase())
  if (phase === undefined) {
    return sendError(c, 400, 'BAD_REQUEST', `phase must be one of ${TURN_PHASES.join(', ')}`)
  }
  return phase
}

import { registerCancellationRoutes } from './cancellation.js'

/** The revision to load before `action` can go back past a walk; undefined when it takes nothing back. */
function rewindRevisionOf(game: GameState, playerId: string, action: 'communism' | 'playCard', payload: AssistedPayload): number | undefined {
  if (action === 'communism') return 'square' in payload && typeof payload.square === 'object' && payload.square !== null
    ? communismRewindRevision(game, playerId, payload.square as { column: number; row: number })
    : undefined
  if (!('itemId' in payload) || !('defection' in payload) || payload.defection === undefined) return undefined
  // No other card takes anything back, whatever it is sent with
  const card = game.players.find((player) => player.playerId === playerId)?.items.find((item) => item.id === payload.itemId)
  if (card === undefined || !('name' in card) || !DEFECTION_CARDS.has(card.name)) return undefined
  return defectionRewindRevision(game, playerId, payload.defection)
}

export function registerPlayRoutes(app: App, context: AppContext): void {
  registerCancellationRoutes(app, context)
  const auth = authenticateWith(context)
  // Read-only routes a spectator's panels also poll (issue #81): an absent
  // viewer just sees the same "not a player" projection a signed-in
  // non-member already gets.
  const optionalAuth = authenticateOptionallyWith(context)

  /**
   * The `system` timeline rows for a done / not done change: the engine's own
   * public log line, so the two never disagree. No line means nothing changed.
   *
   * A done that finishes the turn also starts the next one, and the engine
   * writes a line for that too, after any reveal and trade reset lines. It becomes a row of its own, tagged with the
   * new turn and the Start of turn phase, so the timeline has a divider and the
   * paging boundary (the first row tagged with the current turn) is exact.
   */
  const appendSystemRow = async (
    gameId: string,
    username: string,
    turnNumber: number,
    phase: TurnPhase,
    before: GameState,
    after: GameState,
  ): Promise<void> => {
    // `markPhasesDone` writes the done line first.
    const line = after.log[before.log.length]
    if (line === undefined) return
    await context.repo.appendChat({
      id: newId(),
      gameId,
      username,
      message: line.publicLog,
      createdAt: new Date().toISOString(),
      kind: 'system',
      turnNumber,
      phase,
    })

    const started = Object.keys(after.turnStarters)
      .map(Number)
      .find((turn) => before.turnStarters[turn] === undefined)
    // Found by its text, not by position: what was revealed and reset at the turn change is written before it
    const startLine = after.log
      .slice(before.log.length + 1)
      .find((entry) => entry.username === 'System' && entry.publicLog.startsWith(`Turn ${started}: `))
    if (started === undefined || startLine === undefined) return
    await context.repo.appendChat({
      id: newId(),
      gameId,
      username,
      message: startLine.publicLog,
      createdAt: new Date().toISOString(),
      kind: 'system',
      turnNumber: started,
      phase: 'SOT',
    })
  }

  const appendSystemRows = async (...row: Parameters<typeof appendSystemRow>): Promise<void> => {
    const [gameId, , , , , after] = row
    try {
      await appendSystemRow(...row)
    } finally {
      if (after.live === true) await announceChat(context, gameId)
    }
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  /**
   * Java: `DrawResource.drawItem` — POST draw/{pbfId}/{sheetName}.
   *
   * Wonders are the exception: instead of going into the drawing player's hand
   * they are placed on the shared board (see `drawWonder`). The draw is still
   * turn-gated like any other; only the destination differs.
   */
  app.post('/api/games/:gameId/draw/:sheetName', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const sheetName = parseSheetName(c, c.req.param('sheetName'))
    if (sheetName instanceof Response) return sheetName

    // Chat orders (issue #215): the client asks before drawing out of turn and
    // sends this on the second try. Ignored by the engine when the setting is off.
    const body = asRecord(await c.req.json().catch(() => ({})))
    const confirmedOutOfTurn = body['confirmedOutOfTurn'] === true
    // The same for a culture card drawn while the culture hand is over its size
    const confirmedOverLimit = body['confirmedOverLimit'] === true
    // A hut or village: the token on the board the draw is from
    const fromPieceId = typeof body['fromPieceId'] === 'string' ? body['fromPieceId'] : undefined

    return applyToGame(context, c, gameId, (state) => {
      const playerId = currentPlayer(c).id
      return ALL_WONDERS.has(sheetName)
        ? drawWonder(state, { playerId, sheetName, confirmedOutOfTurn })
        : drawResolvingVillage(state, {
            playerId,
            sheetName,
            confirmedOutOfTurn,
            confirmedOverLimit,
            at: new Date().toISOString(),
            ...(fromPieceId === undefined ? {} : { fromPieceId }),
          })
    })
  })

  // The winner of a battle takes the loot it gave (`loot.ts`), one effect at a time
  app.post('/api/games/:gameId/loot/:claimId/take', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const claimId = c.req.param('claimId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const effect = parseLootEffect(body['effect'])
    if (effect === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'effect must be a loot effect: trade or culture with an amount, resource with hut or village, resourcePiece with a pieceId, coinDiscard or coinSteal with a source, tech, cultureCard with a level')
    }
    return applyToGame(context, c, gameId, (state) => takeLoot(state, { playerId: currentPlayer(c).id, claimId, effect }))
  })

  app.post('/api/games/:gameId/loot/:claimId/undo', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const claimId = c.req.param('claimId')
    return applyToGame(context, c, gameId, (state) => undoLootTaking(state, { playerId: currentPlayer(c).id, claimId }))
  })

  app.post('/api/games/:gameId/loot/:claimId/dismiss', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const claimId = c.req.param('claimId')
    return applyToGame(context, c, gameId, (state) => dismissLoot(state, { playerId: currentPlayer(c).id, claimId }))
  })

  // -------------------------------------------------------------------------
  // Battle
  // -------------------------------------------------------------------------

  /** Java: `DrawResource.drawUnits` — PUT draw/{pbfId}/battle?numOfUnits=N. */
  app.post('/api/games/:gameId/battle/draw', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const numberOfDraws = optionalNumber(asRecord(await c.req.json().catch(() => ({}))), 'numberOfUnits') ?? 0

    return applyToGame(context, c, gameId, (state) =>
      drawUnitsForBattle(state, { playerId: currentPlayer(c).id, numberOfDraws }),
    )
  })

  app.post('/api/games/:gameId/battle/reveal', auth, async (c) => {
    const gameId = c.req.param('gameId')
    return applyToGame(context, c, gameId, (state) =>
      revealAndDiscardBattlehand(state, currentPlayer(c).id),
    )
  })

  app.post('/api/games/:gameId/battle/end', auth, async (c) => {
    const gameId = c.req.param('gameId')
    return applyToGame(context, c, gameId, (state) => endBattle(state, currentPlayer(c).id))
  })

  app.post('/api/games/:gameId/battle/barbarians', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const clientRev = typeof body['rev'] === 'number' ? body['rev'] : undefined
    if (clientRev === undefined || !Number.isInteger(clientRev) || clientRev < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'rev must be a non-negative integer')
    }
    const playerId = currentPlayer(c).id
    return applyToGame(context, c, gameId, (state) => {
      if (!state.players.some((player) => player.playerId === playerId)) {
        return { ok: false, error: { kind: 'NO_ACCESS', playerId } }
      }
      if (state.battle !== null) {
        return { ok: false, error: { kind: 'BATTLE_ALREADY_ACTIVE' } }
      }
      return drawBarbarians(state, playerId)
    }, clientRev)
  })

  app.post('/api/games/:gameId/battle/barbarians/discard', auth, async (c) => {
    const gameId = c.req.param('gameId')
    return applyToGame(context, c, gameId, (state) =>
      discardBarbarians(state, currentPlayer(c).id),
    )
  })

  app.post('/api/games/:gameId/battle/barbarians/discard/undo', auth, async (c) => {
    const gameId = c.req.param('gameId')
    return applyToGame(context, c, gameId, (state) =>
      undoDiscardBarbarians(state, currentPlayer(c).id),
    )
  })

  // -------------------------------------------------------------------------
  // Techs and social policy
  // -------------------------------------------------------------------------

  app.get('/api/games/:gameId/techs/available', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    return readGame(context, c, gameId, (state, viewerId) =>
      remainingTechsForPlayer(state, viewerId),
    )
  })

  /** Java: `PlayerResource.getChosenTechFromPlayer` — `/tech/all`. */
  app.get('/api/games/:gameId/techs/revealed', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    return readGame(context, c, gameId, (state) => revealedTechsForAllPlayers(state))
  })

  app.post('/api/games/:gameId/techs/choose', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const techName = requireString(asRecord(await c.req.json().catch(() => ({}))), 'name')
    if (techName === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'name is required')
    }
    return applyToGame(context, c, gameId, (state) =>
      chooseTech(state, { playerId: currentPlayer(c).id, techName }),
    )
  })

  app.post('/api/games/:gameId/techs/remove', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const techName = requireString(asRecord(await c.req.json().catch(() => ({}))), 'name')
    if (techName === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'name is required')
    }
    return applyToGame(context, c, gameId, (state) =>
      removeTech(state, { playerId: currentPlayer(c).id, techName }),
    )
  })

  app.post('/api/games/:gameId/techs/reveal', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const techName = requireString(asRecord(await c.req.json().catch(() => ({}))), 'name')
    if (techName === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'name is required')
    }
    return applyToGame(context, c, gameId, (state) =>
      revealTech(state, { playerId: currentPlayer(c).id, techName }),
    )
  })

  /** New in this port — see the pyramid-reposition task brief. No old-system equivalent. */
  app.post('/api/games/:gameId/techs/slot', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const techName = requireString(body, 'name')
    const slot = body['slot']
    if (techName === undefined || typeof slot !== 'number' || !Number.isInteger(slot) || slot < 1 || slot > 5) {
      return sendError(c, 400, 'BAD_REQUEST', 'name and an integer slot 1-5 are required')
    }
    return applyToGame(context, c, gameId, (state) =>
      setTechSlot(state, { playerId: currentPlayer(c).id, techName, slot: slot as 1 | 2 | 3 | 4 | 5 }),
    )
  })

  /** New in this port — see the pyramid-reposition task brief. No old-system equivalent. */
  app.post('/api/games/:gameId/greatperson/place', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const itemId = requireString(body, 'itemId')
    const slot = body['slot']
    if (itemId === undefined || typeof slot !== 'number' || !Number.isInteger(slot) || slot < 1 || slot > 5) {
      return sendError(c, 400, 'BAD_REQUEST', 'itemId and an integer slot 1-5 are required')
    }
    return applyToGame(context, c, gameId, (state) =>
      placeGreatPersonInPyramid(state, { playerId: currentPlayer(c).id, itemId, slot: slot as 1 | 2 | 3 | 4 | 5 }),
    )
  })

  /** New in this port — see the pyramid-reposition task brief. No old-system equivalent. */
  app.post('/api/games/:gameId/greatperson/slot', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const name = requireString(body, 'name')
    const slot = body['slot']
    if (name === undefined || typeof slot !== 'number' || !Number.isInteger(slot) || slot < 1 || slot > 5) {
      return sendError(c, 400, 'BAD_REQUEST', 'name and an integer slot 1-5 are required')
    }
    return applyToGame(context, c, gameId, (state) =>
      setPyramidPlacementSlot(state, { playerId: currentPlayer(c).id, name, slot: slot as 1 | 2 | 3 | 4 | 5 }),
    )
  })

  app.post('/api/games/:gameId/socialpolicy/choose', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const name = requireString(asRecord(await c.req.json().catch(() => ({}))), 'name')
    if (name === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'name is required')
    }
    return applyToGame(context, c, gameId, (state) =>
      chooseSocialPolicy(state, { playerId: currentPlayer(c).id, name }),
    )
  })

  app.post('/api/games/:gameId/socialpolicy/remove', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const name = requireString(asRecord(await c.req.json().catch(() => ({}))), 'name')
    if (name === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'name is required')
    }
    return applyToGame(context, c, gameId, (state) =>
      removeSocialPolicy(state, { playerId: currentPlayer(c).id, name }),
    )
  })

  app.get('/api/games/:gameId/socialpolicies', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    return readGame(context, c, gameId, (state) => state.socialPolicies)
  })

  app.post('/api/games/:gameId/socialpolicies/reveal', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const name = requireString(asRecord(await c.req.json().catch(() => ({}))), 'name')
    if (name === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'name is required')
    }
    return applyToGame(context, c, gameId, (state) =>
      revealSocialPolicy(state, { playerId: currentPlayer(c).id, name }),
    )
  })

  // -------------------------------------------------------------------------
  // Items in hand
  // -------------------------------------------------------------------------

  /** Java: `PlayerResource.revealItem` with `ItemDTO`. */
  app.post('/api/games/:gameId/items/reveal', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const sheetName = parseSheetName(c, optionalString(body, 'sheetName'))
    if (sheetName instanceof Response) return sheetName

    const itemNumber = optionalNumber(body, 'itemNumber')
    const name = optionalString(body, 'name')

    return applyToGame(context, c, gameId, (state) =>
      revealItem(state, {
        playerId: currentPlayer(c).id,
        sheetName,
        ...(itemNumber !== undefined ? { itemNumber } : {}),
        ...(name !== undefined ? { name } : {}),
      }),
    )
  })

  app.post('/api/games/:gameId/items/discard', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const sheetName = parseSheetName(c, optionalString(body, 'sheetName'))
    if (sheetName instanceof Response) return sheetName

    const itemNumber = optionalNumber(body, 'itemNumber')
    const name = optionalString(body, 'name')

    return applyToGame(context, c, gameId, (state) =>
      discardItem(state, {
        playerId: currentPlayer(c).id,
        sheetName,
        ...(itemNumber !== undefined ? { itemNumber } : {}),
        ...(name !== undefined ? { name } : {}),
      }),
    )
  })

  /** Java: `PlayerResource.itemBackToDeck`. */
  app.post('/api/games/:gameId/items/backtodeck', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const sheetName = parseSheetName(c, optionalString(body, 'sheetName'))
    if (sheetName instanceof Response) return sheetName

    const name = requireString(body, 'name')
    if (name === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'name is required')
    }

    return applyToGame(context, c, gameId, (state) =>
      playerPutsItemBackInDeck(state, {
        playerId: currentPlayer(c).id,
        sheetName,
        name,
      }),
    )
  })

  /**
   * Discards one random Great Person of the given `type` from the acting
   * player's own hand. New mechanic, no old-system counterpart; the type is a
   * body field because the values contain spaces ("Artist or Thinker").
   */
  app.post('/api/games/:gameId/greatperson/discard', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const type = requireString(body, 'type')
    if (type === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'type is required')
    }

    return applyToGame(context, c, gameId, (state) =>
      discardRandomGreatPerson(state, { playerId: currentPlayer(c).id, type }),
    )
  })

  app.post('/api/games/:gameId/items/trade', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const sheetName = parseSheetName(c, optionalString(body, 'sheetName'))
    if (sheetName instanceof Response) return sheetName

    const targetPlayerId = requireString(body, 'targetPlayerId')
    if (targetPlayerId === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'targetPlayerId is required')
    }
    const itemNumber = optionalNumber(body, 'itemNumber')
    const name = optionalString(body, 'name')

    return applyToGame(context, c, gameId, (state) =>
      tradeToPlayer(state, {
        playerId: currentPlayer(c).id,
        targetPlayerId,
        sheetName,
        ...(itemNumber !== undefined ? { itemNumber } : {}),
        ...(name !== undefined ? { name } : {}),
      }),
    )
  })

  // -------------------------------------------------------------------------
  // Turns (issue #215): orders and done marks. The timeline row is written after
  // the game state, in the `after` hook: the repository has no call that stores
  // both at once, so a failure there is logged, not surfaced.
  // -------------------------------------------------------------------------

  /** A whole turn number of at least 1, or `undefined` when absent; a `Response` when malformed. */
  const parseTurnNumber = (
    c: Context<{ Variables: Variables }>,
    body: Record<string, unknown>,
  ): number | undefined | Response => {
    if (body['turnNumber'] === undefined) return undefined
    const turnNumber = optionalNumber(body, 'turnNumber')
    if (turnNumber === undefined || !Number.isInteger(turnNumber) || turnNumber < 1) {
      return sendError(c, 400, 'BAD_REQUEST', 'turnNumber must be a whole number of 1 or more')
    }
    return turnNumber
  }

  /**
   * Posts an order for a phase: engine state and the `order` timeline row in one
   * request. The turn defaults to the current one.
   */
  app.post('/api/games/:gameId/turns/order', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const phase = parsePhase(c, optionalString(body, 'phase'))
    if (phase instanceof Response) return phase
    const markdown = requireString(body, 'markdown')
    if (markdown === undefined) return sendError(c, 400, 'BAD_REQUEST', 'markdown is required')
    const requestedTurn = parseTurnNumber(c, body)
    if (requestedTurn instanceof Response) return requestedTurn

    const actor = currentPlayer(c)
    const at = new Date().toISOString()
    let turnNumber = 1
    return applyToGame(
      context,
      c,
      gameId,
      (state) => {
        turnNumber = requestedTurn ?? turnStatus(state).currentTurn
        return postOrder(state, { playerId: actor.id, turnNumber, phase, markdown, at })
      },
      undefined,
      {
        description: `${actor.username} posted an order`,
        after: async ({ after }) => {
          try {
            await context.repo.appendChat({
              id: newId(),
              gameId,
              username: actor.username,
              message: markdown,
              createdAt: at,
              kind: 'order',
              turnNumber,
              phase,
            })
            if (after.live === true) await announceChat(context, gameId)
          } finally {
            // Same mail as a chat message, held the same way (#217). The order is
            // public, so its text may be in the body.
            await context.notifications.chatPosted(after, actor.id, actor.username, markdown)
          }
        },
      },
    )
  })

  /**
   * Marks a phase, and every phase before it, done. A `system` row is written
   * only when something changed.
   */
  app.post('/api/games/:gameId/turns/done', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const phase = parsePhase(c, optionalString(body, 'phase'))
    if (phase instanceof Response) return phase
    const requestedTurn = parseTurnNumber(c, body)
    if (requestedTurn instanceof Response) return requestedTurn

    // "No research" ends Research and says why in the log (#414)
    const noResearch = body['noResearch'] === true
    if (noResearch && phase !== 'RESEARCH') {
      return sendError(c, 400, 'BAD_REQUEST', 'noResearch only applies to the Research phase')
    }

    const actor = currentPlayer(c)
    const at = new Date().toISOString()
    let turnNumber = 1
    return applyToGame(
      context,
      c,
      gameId,
      (state) => {
        turnNumber = requestedTurn ?? turnStatus(state).currentTurn
        return noResearch
          ? markNoResearch(state, { playerId: actor.id, turnNumber, at })
          : markPhasesDone(state, { playerId: actor.id, turnNumber, upToPhase: phase, at })
      },
      undefined,
      {
        after: async ({ before, after }) => {
          // The timeline row must not stop the mail to the new holder
          try {
            await appendSystemRows(gameId, actor.username, turnNumber, phase, before, after)
          } catch (error) {
            console.error('Writing the done row to the timeline failed', error)
          }
          await context.notifications.turnHolderChanged(before, after)
        },
      },
    )
  })

  /**
   * Takes one phase back to not done. Later phases keep their marker. An optional
   * `rev` makes a stale request answer 409 instead of applying: Reopen sends the
   * revision it saw, so it cannot pull a turn back that has moved on since.
   */
  app.post('/api/games/:gameId/turns/undone', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const phase = parsePhase(c, optionalString(body, 'phase'))
    if (phase instanceof Response) return phase
    const requestedTurn = parseTurnNumber(c, body)
    if (requestedTurn instanceof Response) return requestedTurn
    const clientRev = optionalNumber(body, 'rev')
    if (body['rev'] !== undefined && (clientRev === undefined || !Number.isInteger(clientRev) || clientRev < 0)) {
      return sendError(c, 400, 'BAD_REQUEST', 'rev must be a non-negative integer')
    }

    const actor = currentPlayer(c)
    let turnNumber = 1
    return applyToGame(
      context,
      c,
      gameId,
      (state) => {
        turnNumber = requestedTurn ?? turnStatus(state).currentTurn
        return unmarkPhaseDone(state, { playerId: actor.id, turnNumber, phase })
      },
      clientRev,
      {
        after: ({ before, after }) =>
          appendSystemRows(gameId, actor.username, turnNumber, phase, before, after),
      },
    )
  })

  app.post('/api/games/:gameId/note', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const note = optionalString(asRecord(await c.req.json().catch(() => ({}))), 'note') ?? ''
    return applyToGame(
      context,
      c,
      gameId,
      (state) => saveNote(state, currentPlayer(c).id, note),
      undefined,
      { record: false },
    )
  })

  /**
   * Update one of a player's shared status-board values. Any member of the game
   * may edit any player's values — this is shared bookkeeping, replacing the
   * old shared asset spreadsheet. The engine authorizes membership and
   * validates the stat and value.
   */
  app.post('/api/games/:gameId/players/:targetPlayerId/stat', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const targetPlayerId = c.req.param('targetPlayerId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const stat = requireString(body, 'stat')
    if (stat === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'stat is required')
    }
    // Movement (issue #102) is sent as a string ("3+1") so a printed bonus can
    // be recorded, though a bare number is still accepted. Combat hand size is
    // free text the same way. Every other stat
    // keeps `optionalNumber`, including the numeric strings older clients sent.
    const rawValue = body['value']
    const isText = stat === 'mvmt' || stat === 'combatHandSize'
    // Aircraft unlocked is a true/false checkbox.
    const isFlag = stat === 'aircraft'
    const value =
      isFlag
        ? optionalBoolean(body, 'value')
        : isText
          ? typeof rawValue === 'number' || typeof rawValue === 'string'
            ? rawValue
            : undefined
          : optionalNumber(body, 'value')
    if (value === undefined) {
      return sendError(
        c,
        400,
        'BAD_REQUEST',
        stat === 'mvmt'
          ? 'value must be a movement expression'
          : isFlag
            ? 'value must be true or false'
            : isText
              ? 'value must be text'
              : 'value must be a number',
      )
    }
    return applyToGame(context, c, gameId, (state) =>
      setPlayerStat(state, {
        editorPlayerId: currentPlayer(c).id,
        targetPlayerId,
        stat: stat as PlayerStatKey,
        value,
      }),
    )
  })

  /**
   * Update one coin counter on a player's shared status board. Same shared
   * bookkeeping rules as `/stat`; the engine validates the source and its limit.
   */
  app.post('/api/games/:gameId/players/:targetPlayerId/coin', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const targetPlayerId = c.req.param('targetPlayerId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const source = requireString(body, 'source')
    if (source === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'source is required')
    }
    const value = optionalNumber(body, 'value')
    if (value === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'value must be a number')
    }
    return applyToGame(context, c, gameId, (state) =>
      setCoinSource(state, {
        editorPlayerId: currentPlayer(c).id,
        targetPlayerId,
        source,
        value,
      }),
    )
  })

  /** Atomic Democracy / Printing Press City Management coin purchases (#253). */
  app.post('/api/games/:gameId/coin-purchase', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const source = requireString(body, 'source')
    if (source !== 'democracy' && source !== 'printingPress') {
      return sendError(c, 400, 'BAD_REQUEST', 'source must be democracy or printingPress')
    }
    return applyToGame(context, c, gameId, (state) =>
      purchaseCoin(state, { playerId: currentPlayer(c).id, source }),
    )
  })

  /**
   * One route for every assisted action (#260). `requestId` makes a retry or a
   * second tab harmless; `rev` is the revision the client saw, so a stale tab
   * gets the usual 409 before anything runs. The old `/coin-purchase` route
   * stays and shares the engine code.
   */
  app.post('/api/games/:gameId/actions', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const action = requireString(body, 'action')
    if (action === undefined || !isAssistedActionKind(action)) {
      return sendError(c, 400, 'BAD_REQUEST', 'action must be a known assisted action')
    }
    const requestId = requireString(body, 'requestId')
    if (requestId === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'requestId is required')
    }
    if (!REQUEST_ID.test(requestId)) {
      return sendError(
        c,
        400,
        'BAD_REQUEST',
        'requestId must be 1 to 64 characters: letters, digits and . _ : -',
      )
    }
    const clientRev = optionalNumber(body, 'rev')
    if (body['rev'] !== undefined && (clientRev === undefined || !Number.isInteger(clientRev) || clientRev < 0)) {
      return sendError(c, 400, 'BAD_REQUEST', 'rev must be a non-negative integer')
    }
    // `confirmedRepeat` is the player's yes to "use it again?" (a card) or "this city has already acted, act
    // again?" (a city action). It must be a real boolean:
    // a string such as "true" is refused, the same as for `confirmedOutOfTurn` elsewhere.
    if (body['confirmedRepeat'] !== undefined && typeof body['confirmedRepeat'] !== 'boolean') {
      return sendError(c, 400, 'BAD_REQUEST', 'confirmedRepeat must be a boolean')
    }
    const confirmedRepeat = body['confirmedRepeat'] === true
    // `chooseReward`, `build`, `startBuildingProgram`, `devoteToTheArts`, `harvest` and `upgradeBuildings` carry a payload in top-level fields, the newer actions in `args`; the others take none
    let payload: AssistedPayload | undefined
    if (action === 'chooseReward') {
      const rewardId = requireString(body, 'rewardId')
      const itemId = requireString(body, 'itemId')
      if (rewardId === undefined || itemId === undefined || !REQUEST_ID.test(rewardId) || !REQUEST_ID.test(itemId)) {
        return sendError(
          c,
          400,
          'BAD_REQUEST',
          'rewardId and itemId are required: 1 to 64 characters, letters, digits and . _ : -',
        )
      }
      payload = { rewardId, itemId }
    } else if (body['rewardId'] !== undefined || body['itemId'] !== undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'rewardId and itemId only belong to chooseReward')
    }
    if (action === 'build') {
      const parsed = parseBuildPayload(body)
      if (typeof parsed === 'string') return sendError(c, 400, 'BAD_REQUEST', parsed)
      payload = parsed
    } else if (action === 'startBuildingProgram') {
      const parsed = parseStartBuildingProgramPayload(body)
      if (typeof parsed === 'string') return sendError(c, 400, 'BAD_REQUEST', parsed)
      payload = parsed
    } else if (action === 'devoteToTheArts') {
      const parsed = parseDevotePayload(body)
      if (typeof parsed === 'string') return sendError(c, 400, 'BAD_REQUEST', parsed)
      payload = parsed
    } else if (action === 'harvest') {
      const parsed = parseHarvestPayload(body)
      if (typeof parsed === 'string') return sendError(c, 400, 'BAD_REQUEST', parsed)
      payload = parsed
    } else if (action === 'upgradeBuildings') {
      const parsed = parseUpgradeBuildingsPayload(body)
      if (typeof parsed === 'string') return sendError(c, 400, 'BAD_REQUEST', parsed)
      payload = parsed
    } else if (BUILD_FIELDS.some((field) => body[field] !== undefined)) {
      return sendError(
        c,
        400,
        'BAD_REQUEST',
        'cityPieceId, item, target, rush, free, playCards and boosts only belong to build, and cityPieceId also to startBuildingProgram, devoteToTheArts and harvest',
      )
    } else if (body['family'] !== undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'family only belongs to upgradeBuildings')
    } else if (['scoutPieceIds', 'scoutPieceId', 'culture', 'resource'].some((field) => body[field] !== undefined)) {
      return sendError(
        c,
        400,
        'BAD_REQUEST',
        'scoutPieceIds and culture only belong to devoteToTheArts, and resource and scoutPieceId to harvest',
      )
    }
    // The newer actions carry one `args` object, checked by their own parser
    if (takesArgs(action)) {
      const parsed = parseActionArgs(action, body['args'] === undefined ? {} : body['args'])
      if (typeof parsed === 'string') return sendError(c, 400, 'BAD_REQUEST', parsed)
      const stray = extraFields(body, [])
      if (stray.length > 0) return sendError(c, 400, 'BAD_REQUEST', `${action} takes only args, not ${stray.join(', ')}`)
      payload = parsed
    } else if (body['args'] !== undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'args does not belong to this action')
    }
    const actor = currentPlayer(c)
    // Communism or a Defection on a square a figure has walked on from goes back to the saved game before that walk
    let baseline: GameState | undefined
    if (payload !== undefined && (action === 'communism' || action === 'playCard')) {
      const game = await context.repo.findGame(gameId)
      // A retry of a request already recorded changes nothing, so it needs no saved game
      const before = game === undefined || game.assistedActions.some((record) => record.id === requestId)
        ? undefined
        : rewindRevisionOf(game, actor.id, action, payload)
      if (before !== undefined) {
        try {
          baseline = (await context.repo.findGameRevision(gameId, before))?.state
        } catch {
          return sendError(c, 409, 'CONFLICT', 'Saved history could not be restored. Nothing was changed.')
        }
      }
    }
    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        performAssistedAction(state, {
          playerId: actor.id,
          action,
          requestId,
          at: new Date().toISOString(),
          ...(payload === undefined ? {} : { payload }),
          ...(confirmedRepeat ? { confirmedRepeat } : {}),
        }, baseline),
      clientRev,
      // A requestId that is already recorded answers with the same state: no new revision
      { description: `${actor.username} used ${action}`, skipSaveWhenUnchanged: true, snapshotRewind: baseline !== undefined },
    )
  })

  /**
   * The setup before turn 1 (issue #374): the capital, a figure, the starting trade or Egypt's wonder, each by itself, and
   * each one's solo undo (`undo: true`). The great person is the `setupGreatPerson` action on `/actions`, and the policy is
   * the social policy route. `rev` makes a stale request answer 409; a repeat of the request that was just made changes nothing.
   */
  app.post('/api/games/:gameId/setup', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const requestId = optionalString(body, 'requestId')
    if (body['requestId'] !== undefined && (requestId === undefined || !REQUEST_ID.test(requestId))) {
      return sendError(c, 400, 'BAD_REQUEST', 'requestId must be 1 to 64 characters: letters, digits and . _ : -')
    }
    const clientRev = optionalNumber(body, 'rev')
    if (body['rev'] !== undefined && (clientRev === undefined || !Number.isInteger(clientRev) || clientRev < 0)) {
      return sendError(c, 400, 'BAD_REQUEST', 'rev must be a non-negative integer')
    }
    const parsed = parseSetupBody(body)
    if (typeof parsed === 'string') return sendError(c, 400, 'BAD_REQUEST', parsed)
    const actor = currentPlayer(c)
    const at = new Date().toISOString()
    const playerId = actor.id
    return applyToGame(
      context,
      c,
      gameId,
      (state) => {
        if ('undo' in parsed) {
          return undoSetupStep(state, { playerId, at, step: parsed.step, ...(parsed.step === 'figure' ? { figure: parsed.figure } : {}) })
        }
        switch (parsed.step) {
          case 'bonus':
            return chooseStartingBonus(state, { playerId, at, ...parsed })
          case 'reserve':
            return placeReservedWonder(state, { playerId, at, ...parsed })
          case 'capital':
            return setCapital(state, { playerId, at, column: parsed.column, row: parsed.row, ...(parsed.direction === undefined ? {} : { direction: parsed.direction }) })
          case 'figure':
            return placeSetupFigure(state, { playerId, at, figure: parsed.figure, column: parsed.column, row: parsed.row })
          case 'trade':
            return countSetupTrade(state, { playerId, at })
          case 'wonder':
            return placeSetupWonder(state, { playerId, at, column: parsed.column, row: parsed.row })
          case 'finish':
            return finishSetupStep(state, { playerId, at })
          case 'pass':
            return passSetup(state, { playerId, at })
        }
      },
      clientRev,
      {
        description: `${actor.username} did setup: ${'undo' in parsed ? 'undo ' : ''}${parsed.step}`,
        skipSaveWhenUnchanged: true,
        allowIdempotentRetry: true,
        // Passing the turn on or finishing setup can change who holds the turn: tell the new holder (best effort, like turns/done)
        ...(!('undo' in parsed) && (parsed.step === 'finish' || parsed.step === 'pass')
          ? {
              after: async ({ before, after }: { readonly before: GameState; readonly after: GameState }) => {
                try {
                  await context.notifications.turnHolderChanged(before, after, playerId)
                } catch (error) {
                  console.error('Mailing the new turn holder after setup failed', error)
                }
              },
            }
          : {}),
      },
    )
  })

  /** Shared government bookkeeping, parallel to the numeric status values. */
  app.post('/api/games/:gameId/players/:targetPlayerId/government', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const targetPlayerId = c.req.param('targetPlayerId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    const government = requireString(body, 'government')
    if (government === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'government is required')
    }
    return applyToGame(context, c, gameId, (state) =>
      setPlayerGovernment(state, {
        editorPlayerId: currentPlayer(c).id,
        targetPlayerId,
        government: government as Government,
      }),
    )
  })

  // -------------------------------------------------------------------------
  // Undo
  // -------------------------------------------------------------------------

  /** Java: `GameResource.undoItem` — PUT /{pbfId}/undo/{gameLogId}. */
  app.post('/api/games/:gameId/undo/:logId', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const logId = c.req.param('logId')
    return applyToGame(context, c, gameId, (state) =>
      initiateUndo(state, { logId, playerId: currentPlayer(c).id }),
    )
  })

  /** Java: `/{pbfId}/vote/{gameLogId}/yes` and `/no`. */
  app.post('/api/games/:gameId/undo/:logId/vote', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const logId = c.req.param('logId')
    const value = asRecord(await c.req.json().catch(() => ({})))['vote']

    return applyToGame(context, c, gameId, (state) =>
      vote(state, {
        logId,
        playerId: currentPlayer(c).id,
        vote: value === true,
        at: new Date().toISOString(),
      }),
    )
  })

  /** "No, I will not cancel" for a Great Person killed by a Defection (issue #470); the last no carries out the kill. */
  app.post('/api/games/:gameId/kills/:recordId/pass', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const recordId = c.req.param('recordId')
    const clientRev = optionalNumber(asRecord(await c.req.json().catch(() => ({}))), 'rev')

    return applyToGame(context, c, gameId, (state) =>
      passKillCancel(state, { recordId, playerId: currentPlayer(c).id, at: new Date().toISOString() }),
      clientRev,
    )
  })

  /**
   * Java: `PlayerResource.getAllUndoThatNeedsVoteFromPlayer`. A spectator has
   * nothing to vote on, so it answers an empty list rather than requiring an
   * account (issue #81).
   */
  app.get('/api/games/:gameId/undo/pending', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    const me = c.get('player')

    return readGame(context, c, gameId, (state) =>
      me === undefined
        ? []
        : state.log
            .filter((entry) => entry.undo !== null && !entry.undo.done)
            // Only the ones this player has not voted on yet
            .filter((entry) => !(me.id in (entry.undo?.votes ?? {})))
            .map((entry) => ({
              id: entry.id,
              username: entry.username,
              message: entry.publicLog,
              votesRequired: entry.undo?.numberOfVotesRequired ?? 0,
              votesCast: Object.keys(entry.undo?.votes ?? {}).length,
            })),
    )
  })

  app.get('/api/games/:gameId/undo/mine', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    const me = c.get('player')
    return readGame(context, c, gameId, (state) =>
      me === undefined
        ? []
        : activeUndos(state)
            .filter((entry) =>
              entry.playerId !== null ? entry.playerId === me.id : entry.username === me.username,
            )
            .map((entry) => ({
            id: entry.id,
            message: entry.publicLog,
          })),
    )
  })
}
