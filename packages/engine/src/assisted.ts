/**
 * Assisted actions: things the game does for a player instead of asking them to
 * edit counters and move pieces by hand.
 *
 * New in this port, no old-system equivalent. Every action is one entry in
 * {@link ASSISTED_ACTIONS}: what decides whether it can be pressed
 * (`availability`), what pressing it does (`apply`) and how to take it back
 * (`reverse`). The server route, the projection and the undo vote all go
 * through the registry, so the rules are written once.
 *
 * What an action did is recorded in `GameState.assistedActions`, keyed on the
 * client's `requestId`. A repeated `requestId` changes nothing, and the once
 * per turn limit is the usage key on the player's `PlayerTurn.usedActions`.
 *
 * Import cycle, on purpose: `state.ts` builds the projection from this file, this
 * file removes board pieces through `actions/board.ts`, and that file uses
 * `state.ts` again. It is safe because this file imports only types from
 * `state.ts` (erased at build time) and uses nothing from `actions/board.ts` or
 * `state.ts` while the module loads, only inside functions that run later. A
 * top-level use of a `state.ts` value here, or a top-level call into
 * `actions/board.ts`, would run before the cycle has finished loading and throw
 * on an uninitialised binding. Keep it that way: no value imports from
 * `state.ts`, and nothing computed at load time from the board actions. The
 * same goes for `build-options.ts`, which this file calls and which calls
 * `openCityManagementTurn` back.
 */

import { iconLeftFor } from './harvest-squares.js'
import { builtArmyFoughtBlock, builtArmyRefusal, builtArmyUndoBlock, callOffBuiltBattle, settleBuiltArmy } from './built-army.js'
import { earnTechCoin, returnTechCoin } from './tech-coins.js'
import { flipPieceUnchecked, movePieceUnchecked, placeUnchecked, putPieceBackKeepingSheet, removePiece, setWonderOwner } from './actions/board.js'
import { availableKingId, holdsFaceupKing } from './twain.js'
import { drawWonderToBoard } from './actions/draw.js'
import { CARAVAN_ASSET_ID, cityMarkerMayReturn, cityMarkerOf } from './disband.js'
import {
  CITY_ACTION_LABELS,
  EGYPT_FREE_BUILD_KEY,
  egyptFreeBuildOpen,
  EGYPTIANS,
  ENGINEERING_KEY,
  PHASE_REASON,
  REPEAT_NOTE,
  cityActionOf,
  blocked,
  earlierCityActions,
  engineeringSecondBuild,
  engineeringSpentFor,
  freeTurnAction,
  lastLogId,
  extraActionCardFor,
  extraCityActionFor,
  openCityManagementTurn,
  placeBack,
  playerOf,
  rejected,
  resourceAbilityOf,
  techBlock,
  useTurnAction,
  usedReason,
  withPlayerHand,
} from './assisted-core.js'
import { DARWIN_NAME, darwinTradeOf, greatPersonActionIdOf, payKurosawa, takeBackKurosawa, useDarwin } from './assisted-arts.js'
import { playCard } from './assisted-cards.js'
import { putReplacedBack, removeReplaced, replacedText, replacingText, reservedUndoBlock } from './assisted-replace.js'
import { findResourceToken, parseResourcePayments, paymentFailureText, resourceAvailability, resourcePaymentOptions, returnedText, returnResource, spendActionResource, spendResource } from './assisted-resources.js'
import { CITY_ACTIONS, ROMANS } from './assisted-city.js'
import { ABILITY_ACTIONS } from './assisted-abilities.js'
import { SOT_ACTIONS } from './assisted-sot.js'
import { angkorSecondOf, angkorWatHarvest } from './assisted-angkor.js'
import { germanResource } from './assisted-germans.js'
import { pyramidsGovernment } from './pyramids-blockade.js'
import { notreDameResearch } from './assisted-notre-dame.js'
import { WONDER_FREE_ACTIONS } from './assisted-wonder-free.js'
import {
  advanceEffectOf,
  chooseReward,
  countLinesIn,
  cultureAdvance,
  cultureAdvanceSkip,
  drawCandidates,
  freeAdvanceStatus,
  performAdvance,
  reverseAdvanceEffect,
  shuffleSheetTwice,
} from './assisted-culture.js'
import type {
  AssistedActionDefinition,
  AssistedAvailability,
  ApplyContext,
  AssistedPayload,
  FriendlyWorkersPayload,
  DevoteToTheArtsPayload,
  HarvestPayload,
  StartBuildingProgramPayload,
  UpgradeBuildingsPayload,
} from './assisted-core.js'
import type { Cell } from './blockade.js'
import { blockadedPieceIds, cityFootprintsOf, mapCellOf } from './blockade.js'
import {
  areaAt,
  areaSlotRegion,
  findBoardAsset,
  isInWondersArea,
  nextFreeSlot,
  playerAreas,
  wondersArea,
} from './board.js'
import type { Board, BoardPiece, PieceFace } from './board.js'
import { sameBuildItem } from './build-item.js'
import type { PlacedBuildItem, UnitType } from './build-item.js'
import {
  buildItemName,
  buildOptionsOf,
  buildSquareRefusal,
  figureAssetIdOf,
  marketWondersOf,
  squareCentre,
  squareLabel,
  unitSheetOf,
  walledAssetIdOf,
} from './build-options.js'
import type { BuildPayload, BuildSquare } from './build-options.js'
import { judgeSelection } from './build-sources.js'
import type { HammerBoost, HammerCard } from './build-sources.js'
import {
  buildingProgramMarkerOf,
  cityActionsOf,
  describeUpgrades,
  ownCityFootprint,
  upgradeOptionsOf,
  upgradePlanOf,
} from './city-actions.js'
import { figureSpotIn } from './movement.js'
import { BUILDING_TECH_UNLOCKS, BUILDING_UPGRADES, buildingNameOf } from './building-data.js'
import { WONDERS_IN_ERA, WONDERS_PER_ERA, WONDER_ERAS } from './wonder-data.js'
import type { WonderEra } from './wonder-data.js'
import { BUILDING_PROGRAM_ASSET_ID } from './city-production.js'
import { activeWonderOwnerIds, coinSourcesOf, findCoinSource, totalCoins, withCoinSource } from './coins.js'
import { activeGreatPerson } from './great-person-effects.js'
import type { EngineError } from './errors.js'
import { MAX_DEVOTE_CULTURE } from './limits.js'
import { itemName } from './item.js'
import { deckWith } from './item-number.js'
import type { Item } from './item.js'
import { appendLog, appendPublicLog } from './log.js'
import type { Result } from './result.js'
import { err, ok } from './result.js'
import { SHEET_LABEL } from './sheet-name.js'
import { RESOURCE_KINDS } from './tile-icons.js'
import type { ResourceKind } from './tile-icons.js'
import type { SheetName } from './sheet-name.js'
import type {
  AssistedActionKind,
  AssistedActionRecord,
  AssistedEffect,
  AvailableAction,
  CultureAdvanceEffect,
  CultureCardKind,
  DrawnWonder,
  GameLogEntry,
  GameState,
  Playerhand,
  PlayerStats,
  PublicAssistedAction,
} from './state.js'
import { turnStatus } from './turn.js'
import type { PlayerTurn, TurnPhase } from './turn.js'

// The helpers moved to `assisted-resources.ts` and `assisted-core.ts`; they stay importable from here
export { findResourceToken, spendResource }
export type { SpendOutcome } from './assisted-resources.js'
export { PHASE_REASON, cityActionsTakenThisTurn } from './assisted-core.js'
export type { AssistedPayload } from './assisted-core.js'

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------


// -- Incense cards: Chivalry, Currency, Metal Casting -----------------------

/**
 * The cards that read "Incense, City Management: gain N culture". One row each,
 * and one definition built from it, so a fourth card of the kind is a table
 * entry and not a copy of the code. Each card has its own usage key, so Currency
 * and Chivalry can both be used in the same turn, each once, each spending its
 * own Incense.
 */
interface ResourceCultureCard {
  readonly kind: CultureCardKind
  readonly techName: string
  readonly resource: string
  readonly culture: number
}

const RESOURCE_CULTURE_CARDS: readonly ResourceCultureCard[] = [
  { kind: 'chivalry', techName: 'Chivalry', resource: 'Incense', culture: 5 },
  { kind: 'currency', techName: 'Currency', resource: 'Incense', culture: 3 },
  { kind: 'metalCasting', techName: 'Metal Casting', resource: 'Incense', culture: 7 },
]

function resourceCultureCard(card: ResourceCultureCard): AssistedActionDefinition {
  const usageKey = `card:${card.techName}`
  return {
    kind: card.kind,
    techName: card.techName,
    label: card.techName,
    button: true,
    usageKey,
    phase: 'CM',
    group: 'Resource abilities',
    cost: [card.resource],

    availability(state, playerId) {
      const player = playerOf(state, playerId)
      if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
      const tech = techBlock(player, card.techName)
      if (tech !== undefined) return tech
      const turn = openCityManagementTurn(state, player)
      if (turn === undefined) return blocked('wrong-phase', PHASE_REASON)
      if (turn.usedActions.includes(usageKey)) {
        return blocked('used', usedReason(card.techName))
      }
      return resourceAvailability(state, playerId, card.resource)
    },

    apply(state, player, context) {
      const turn = openCityManagementTurn(state, player)
      const spend = spendActionResource(state, player.playerId, card.resource, context)
      if (turn === undefined || !spend.ok) {
        return err(
          rejected(
            card.kind,
            blocked('needs-resource', paymentFailureText(state, player.playerId, context.payload?.payments, `You need an ${card.resource} token to use ${card.techName}.`, [card.resource])),
          ),
        )
      }
      const afterSpend = spend.value.state
      const paying = playerOf(afterSpend, player.playerId) ?? player
      const stats = { ...paying.stats, culture: paying.stats.culture + card.culture }
      const used = useTurnAction(afterSpend, paying, turn, usageKey, stats)
      const logged = appendLog(used, {
        username: player.username,
        playerId: player.playerId,
        publicLog:
          `${player.username} used ${card.techName}: ${spend.value.said} and gained ${card.culture} (${stats.culture}) culture` +
          (context.confirmedRepeat ? REPEAT_NOTE : ''),
        privateLog: '',
        createdAt: context.at ?? null,
        assistedActionId: context.requestId,
      })
      return ok({
        state: logged,
        effect: { kind: card.kind, culture: card.culture, spent: spend.value.spent },
        logId: lastLogId(logged),
      })
    },

    reverse(state, player, record, at) {
      const effect = record.effect
      if (effect.kind !== card.kind) return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
      const removed = Math.min(player.stats.culture, effect.culture)
      const stats = { ...player.stats, culture: player.stats.culture - removed }
      const returned = returnResource(
        withPlayerHand(state, { ...player, stats }),
        { ...player, stats },
        effect.spent,
        at,
        record.logId,
      )
      if (!returned.ok) return returned
      // The total is read once the resource is back: for the Arabs that also takes the culture they were given for the
      // spend off, and says so in its own line
      const total = playerOf(returned.value, player.playerId)?.stats.culture ?? stats.culture
      return ok({
        state: returned.value,
        text: `${player.username}'s ${card.techName} was undone: ${removed === effect.culture ? removed : `${removed} of ${effect.culture}`} (${total}) culture removed and ${returnedText(effect.spent)} returned`,
      })
    },
  }
}

// -- Democracy and Printing Press -------------------------------------------

type CoinPurchaseSource = 'democracy' | 'printingPress'
type CoinPurchaseRejection = Extract<
  EngineError,
  { kind: 'COIN_PURCHASE_REJECTED' }
>['reason']
/** What can stop a purchase once the tech is known to be revealed. */
type OpenPurchaseRejection = Exclude<CoinPurchaseRejection, 'TECH_NOT_REVEALED'>

interface CoinPurchaseTerms {
  readonly techName: string
  readonly resource: 'trade' | 'culture'
  readonly cost: number
  readonly paidWith: string
}

const COIN_PURCHASES: Readonly<Record<CoinPurchaseSource, CoinPurchaseTerms>> = {
  democracy: { techName: 'Democracy', resource: 'trade', cost: 6, paidWith: '6 trade' },
  printingPress: { techName: 'Printing Press', resource: 'culture', cost: 5, paidWith: '5 culture' },
}

const coinUsageKey = (source: CoinPurchaseSource): string => `coin-purchase:${source}`

interface CoinPurchasePlan {
  readonly turn: PlayerTurn
  readonly current: number
}

/**
 * Whether the purchase can go ahead, in the order `purchaseCoin` always checked
 * it. The reasons are its existing ones, so its route and its tests are
 * untouched; the registry maps the same reasons to availability statuses.
 */
function planCoinPurchase(
  state: GameState,
  player: Playerhand,
  source: CoinPurchaseSource,
  allowRepeat = false,
): Result<CoinPurchasePlan, CoinPurchaseRejection> {
  const terms = COIN_PURCHASES[source]
  if (!player.techsChosen.some((tech) => tech.name === terms.techName && !tech.hidden)) {
    return err('TECH_NOT_REVEALED')
  }
  return planOpenCoinPurchase(state, player, source, allowRepeat)
}

/**
 * The checks after the tech is known to be revealed. Split out so the
 * availability, which has already handled an unrevealed tech with its own
 * wording, matches on reasons that can actually occur.
 */
function planOpenCoinPurchase(
  state: GameState,
  player: Playerhand,
  source: CoinPurchaseSource,
  allowRepeat = false,
): Result<CoinPurchasePlan, OpenPurchaseRejection> {
  const terms = COIN_PURCHASES[source]
  const turn = openCityManagementTurn(state, player)
  if (turn === undefined) return err('PHASE_CLOSED')
  if (!allowRepeat && turn.usedActions.includes(coinUsageKey(source))) return err('ALREADY_USED')
  if (player.stats[terms.resource] < terms.cost) return err('INSUFFICIENT_RESOURCES')

  const current = coinSourcesOf(state, player)[source]
  const coinSource = findCoinSource(source)
  if (coinSource === undefined) return err('AT_CAPACITY')
  const internetOwners = activeWonderOwnerIds(
    state.board.pieces,
    'wonders/internet',
    blockadedPieceIds(state),
  )
  const max =
    coinSource.max === null ? null : coinSource.max + (internetOwners.has(player.playerId) ? 2 : 0)
  if (max !== null && current >= max) return err('AT_CAPACITY')
  return ok({ turn, current })
}

/**
 * Pays for one Democracy or Printing Press coin. The body `purchaseCoin` had,
 * moved here so the registry and the old route share it. A `requestId` links the
 * log line to an assisted action record; the old route passes none.
 */
export function applyCoinPurchase(
  state: GameState,
  player: Playerhand,
  source: CoinPurchaseSource,
  options: {
    readonly at?: string
    readonly requestId?: string
    /** The player confirmed using it again; only the assisted route passes it. */
    readonly confirmedRepeat?: boolean
  } = {},
): Result<{ readonly state: GameState; readonly logId: string }, EngineError> {
  const terms = COIN_PURCHASES[source]
  const plan = planCoinPurchase(state, player, source, options.confirmedRepeat === true)
  if (!plan.ok) return err({ kind: 'COIN_PURCHASE_REJECTED', source, reason: plan.error })

  const stats: PlayerStats = {
    ...player.stats,
    [terms.resource]: player.stats[terms.resource] - terms.cost,
    coinSources: withCoinSource(player.stats.coinSources, source, plan.value.current + 1),
  }
  const used = useTurnAction(state, player, plan.value.turn, coinUsageKey(source), stats)
  const logged = appendLog(used, {
    username: player.username,
    playerId: player.playerId,
    publicLog:
      `${player.username} spent ${terms.cost} (${stats[terms.resource]}) ${terms.resource} to add 1 coin (${totalCoins(coinSourcesOf(used, { ...player, stats }))}) to ${terms.techName}` +
      (options.confirmedRepeat === true ? REPEAT_NOTE : ''),
    privateLog: '',
    createdAt: options.at ?? null,
    ...(options.requestId === undefined ? {} : { assistedActionId: options.requestId }),
  })
  return ok({ state: logged, logId: lastLogId(logged) })
}

function coinPurchase(source: CoinPurchaseSource): AssistedActionDefinition {
  const terms = COIN_PURCHASES[source]
  const definition: AssistedActionDefinition = {
    kind: source,
    techName: terms.techName,
    label: terms.techName,
    button: true,
    usageKey: coinUsageKey(source),
    phase: 'CM',
    group: 'Coins',

    availability(state, playerId) {
      const player = playerOf(state, playerId)
      if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
      const tech = techBlock(player, terms.techName)
      if (tech !== undefined) return tech
      const plan = planOpenCoinPurchase(state, player, source)
      if (plan.ok) {
        return { status: 'ready', reason: `Spend ${terms.paidWith} to add 1 coin to ${terms.techName}.` }
      }
      switch (plan.error) {
        case 'PHASE_CLOSED':
          return blocked('wrong-phase', PHASE_REASON)
        case 'ALREADY_USED':
          return blocked('used', usedReason(terms.techName))
        case 'INSUFFICIENT_RESOURCES':
          return blocked('needs-resource', `You need ${terms.paidWith} for this purchase.`)
        case 'AT_CAPACITY':
          return blocked('unavailable', `${terms.techName} is already at its coin capacity.`)
      }
    },

    apply(state, player, context) {
      const applied = applyCoinPurchase(state, player, source, {
        requestId: context.requestId,
        confirmedRepeat: context.confirmedRepeat,
        ...(context.at === undefined ? {} : { at: context.at }),
      })
      if (!applied.ok) return applied
      return ok({
        state: applied.value.state,
        effect: { kind: 'coinPurchase', source, resource: terms.resource, cost: terms.cost },
        logId: applied.value.logId,
      })
    },

    reverse(state, player, record) {
      const effect = record.effect
      if (effect.kind !== 'coinPurchase') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
      const current = player.stats.coinSources[effect.source]
      const stats: PlayerStats = {
        ...player.stats,
        [effect.resource]: player.stats[effect.resource] + effect.cost,
        coinSources: withCoinSource(player.stats.coinSources, effect.source, Math.max(0, current - 1)),
      }
      return ok({
        state: withPlayerHand(state, { ...player, stats }),
        text: `${player.username}'s ${terms.techName} purchase was undone: ${effect.cost} (${stats[effect.resource]}) ${effect.resource} returned and 1 coin (${totalCoins(coinSourcesOf(state, { ...player, stats }))}) removed`,
      })
    },
  }
  return definition
}

// -- Build ---------------------------------------------------------------------

/** "a Library", "an Academy", "an army", "a mounted unit": by the first letter, with "a University" as the exception since it starts with a vowel but is said with a consonant. */
/** Whether a wonder other than `pieceId` sits in the Wonders area at (or on top of) the spot a wonder is to be put back to. */
function marketSpotTaken(board: Board, pieceId: string, spot: { readonly x: number; readonly y: number }): boolean {
  return board.pieces.some(
    (other) =>
      other.id !== pieceId &&
      other.category === 'wonder' &&
      isInWondersArea(board, other) &&
      Math.abs(other.x - spot.x) < other.width / 2 &&
      Math.abs(other.y - spot.y) < other.height / 2,
  )
}

const WONDER_SHEET: Readonly<Record<WonderEra, SheetName>> = {
  Ancient: 'ANCIENT_WONDERS',
  Medieval: 'MEDIEVAL_WONDERS',
  Modern: 'MODERN_WONDERS',
}

/**
 * The deck the next wonder for the market comes from. A game has four wonders of each
 * era: once four ancient wonders are out the medieval ones follow, and after four
 * medieval ones the modern. "Out" is a card that has left the deck (the nine of an era
 * less what is still in it), wherever it went: the market, an owner, the map, Egypt's own
 * area or a hand. Counted from the deck, so a wonder piece taken off the board does not
 * make room for another. An era with no card left in the deck is skipped. `undefined` when
 * twelve wonders are out or the deck has none of the eras that are still open.
 */
function nextWonderSheet(state: GameState): SheetName | undefined {
  return WONDER_ERAS.map((era) => WONDER_SHEET[era]).find((sheet, index) => {
    const left = state.items.filter((item) => item.sheetName === sheet).length
    return left > 0 && WONDERS_IN_ERA[WONDER_ERAS[index] as WonderEra] - left < WONDERS_PER_ERA
  })
}

/**
 * The wonder a build drew into the market, when it can no longer be taken back out of it:
 * it was built or owned by somebody, moved out of the Wonders area, or removed.
 */
function drawnWonderGone(state: GameState, drawn: DrawnWonder | undefined): DrawnWonder | undefined {
  if (drawn === undefined) return undefined
  const piece = state.board.pieces.find((candidate) => candidate.id === drawn.pieceId)
  return piece === undefined || !isInWondersArea(state.board, piece) || (piece.ownerId ?? null) !== null ? drawn : undefined
}

/** The card of a wonder that went back, put at the front of its deck again, where the next draw takes it from. */
function wonderBackInDeck(state: GameState, card: Item): GameState {
  const at = state.items.findIndex((item) => item.sheetName === card.sheetName)
  const items = at === -1 ? [...state.items, card] : [...state.items.slice(0, at), card, ...state.items.slice(at)]
  return { ...state, items }
}

/**
 * Puts back the markers a build used up: the Building Program marker, then the caravan,
 * unless the city has received another fortification or caravan since (one per city).
 */
function markersBack(
  state: GameState,
  player: Playerhand,
  effect: {
    readonly marker: { readonly piece: BoardPiece } | null
    readonly caravan?: { readonly piece: BoardPiece }
  },
  at: string | null,
): GameState {
  const withMarker = effect.marker === null ? state : placeBack(state, player, effect.marker.piece, at)
  return effect.caravan === undefined || !cityMarkerMayReturn(withMarker.board, effect.caravan.piece)
    ? withMarker
    : placeBack(withMarker, player, effect.caravan.piece, at)
}

/** Why the Egyptians' free build cannot be used for this kind of item now, or `undefined` when it can. */
function egyptFreeRefusal(state: GameState, player: Playerhand, itemKind: string): string | undefined {
  if (player.civilization?.name !== EGYPTIANS) return 'Only the Egyptians can build for free.'
  if (itemKind !== 'building' && itemKind !== 'walls') return 'The Egyptians build only a building or City Walls for free, not a wonder, a figure or a unit.'
  if (!egyptFreeBuildOpen(state, player)) return 'The Egyptians have already built for free this turn.'
  return undefined
}

const withArticle = (label: string): string => `${/^[aeiou]/i.test(label) && !/^uni/i.test(label) ? 'an' : 'a'} ${label}`

/** The `build` payload, or `undefined` when the payload is another action's or missing. */
const buildPayloadOf = (payload: AssistedPayload | undefined): BuildPayload | undefined =>
  payload !== undefined && 'cityPieceId' in payload && 'item' in payload ? payload : undefined

/** What the part of a build that differs between items did: a piece put on a square, or a card drawn into the hand. */
type Made =
  | {
      readonly kind: 'placed'
      readonly state: GameState
      readonly square: { readonly column: number; readonly row: number; readonly label: string }
      readonly piece: BoardPiece
      readonly historyId: string
      /** Only for a wonder, which was moved out of the market: see the `build` effect. */
      readonly wonder?: { readonly from: { readonly x: number; readonly y: number }; readonly ownerHistoryId: string }
    }
  | {
      readonly kind: 'card'
      readonly state: GameState
      readonly card: Item
      readonly sheetName: SheetName
    }
  | {
      /** City Walls: the city marker was turned over to its walled side. */
      readonly kind: 'walls'
      readonly state: GameState
      readonly pieceId: string
      readonly from: PieceFace
      readonly to: PieceFace
      readonly historyId: string
    }

/**
 * Puts a building or a figure centred on its square, through the board history.
 * A building's asset is its own; a figure's is of the player's colour. `Err` is a
 * sentence for the player and nothing is changed.
 */
function placeBuilt(
  state: GameState,
  player: Playerhand,
  item: PlacedBuildItem,
  square: BuildSquare,
  at: { readonly at?: string },
): Result<Made, string> {
  if (item.kind === 'wonder') return placeWonder(state, player, item.assetId, square, at)
  const assetId =
    item.kind === 'building'
      ? item.assetId
      : player.color === null
        ? undefined
        : figureAssetIdOf(player.color.toLowerCase(), item.kind)
  const name = buildItemName(item)
  const asset = assetId === undefined ? undefined : findBoardAsset(assetId)
  if (assetId === undefined || asset === undefined) return err(`The ${name} has no artwork to put on the board.`)

  const centre = squareCentre(state.board, square)
  // A figure takes the first free spot on its square, so it does not hide one that already stands there
  const [spotX, spotY] =
    asset.category === 'figure'
      ? figureSpotIn(state.board, square, { id: '', width: asset.width, height: asset.height })
      : [centre.x - asset.width / 2, centre.y - asset.height / 2]
  const placed = placeUnchecked(state, {
    playerId: player.playerId,
    assetId,
    x: spotX,
    y: spotY,
    ...at,
  })
  const entry = placed?.board.history.at(-1)
  if (placed === undefined || entry === undefined || entry.change.kind !== 'place') {
    return err(`The ${name} could not be placed.`)
  }
  const piece = entry.change.piece
  const landed = mapCellOf(placed.board, piece)
  if (landed === null || landed.column !== square.column || landed.row !== square.row) {
    return err(`The ${name} could not be placed on ${square.label}.`)
  }
  return ok({
    kind: 'placed',
    state: placed,
    square: { column: square.column, row: square.row, label: square.label },
    piece,
    historyId: entry.id,
  })
}

/**
 * Takes a wonder out of the market, centred on its square, and makes the player its
 * owner: two board history entries, the move and the owner. The wonder is a piece that
 * is already on the board, in the shared Wonders area, so nothing new is placed. `Err`
 * is a sentence for the player and nothing is changed.
 */
function placeWonder(
  state: GameState,
  player: Playerhand,
  assetId: string,
  square: BuildSquare,
  at: { readonly at?: string },
): Result<Made, string> {
  const name = buildItemName({ kind: 'wonder', assetId })
  const piece = marketWondersOf(state.board, state.board.pieces).find((candidate) => candidate.assetId === assetId)
  if (piece === undefined) return err(`${name} is not in the market.`)

  const centre = squareCentre(state.board, square)
  const moved = movePieceUnchecked(state, {
    playerId: player.playerId,
    pieceId: piece.id,
    x: centre.x - piece.width / 2,
    y: centre.y - piece.height / 2,
    snap: false,
    ...at,
  })
  const placed = moved?.board.pieces.find((candidate) => candidate.id === piece.id)
  const moveEntry = moved?.board.history.at(-1)
  if (moved === undefined || placed === undefined || moveEntry === undefined || moveEntry.change.kind !== 'move') {
    return err(`${name} could not be placed.`)
  }
  const landed = mapCellOf(moved.board, placed)
  if (landed === null || landed.column !== square.column || landed.row !== square.row) {
    return err(`${name} could not be placed on ${square.label}.`)
  }

  const owned = setWonderOwner(moved, { playerId: player.playerId, pieceId: piece.id, ownerId: player.playerId, ...at })
  const ownerEntry = owned.ok ? owned.value.board.history.at(-1) : undefined
  if (!owned.ok || ownerEntry === undefined) return err(`${name} could not be given to you.`)
  return ok({
    kind: 'placed',
    state: owned.value,
    square: { column: square.column, row: square.row, label: square.label },
    piece: placed,
    historyId: moveEntry.id,
    wonder: { from: { x: piece.x, y: piece.y }, ownerHistoryId: ownerEntry.id },
  })
}

/**
 * Turns a city marker over to its walled side (base rules p. 17), as one board history entry on the
 * same piece. `Err` is a sentence for the player and nothing is changed.
 */
function flipToWalls(
  state: GameState,
  player: Playerhand,
  cityPieceId: string,
  at: { readonly at?: string },
): Result<Made, string> {
  const city = state.board.pieces.find((piece) => piece.id === cityPieceId && piece.category === 'city')
  const walled = city === undefined ? undefined : walledAssetIdOf(city.assetId)
  if (city === undefined) return err('That city is no longer on the board.')
  if (walled === undefined) return err('That city already has City Walls.')
  const flipped = flipPieceUnchecked(state, { playerId: player.playerId, pieceId: city.id, assetId: walled, ...at })
  const entry = flipped?.board.history.at(-1)
  const after = flipped?.board.pieces.find((piece) => piece.id === city.id)
  if (flipped === undefined || entry === undefined || entry.change.kind !== 'flip' || after === undefined) {
    return err('The city marker could not be turned over to its walled side.')
  }
  return ok({ kind: 'walls', state: flipped, pieceId: city.id, from: entry.change.from, to: entry.change.to, historyId: entry.id })
}

/**
 * Draws one card of the unit's sheet into the player's hand, hidden, the way the
 * Draw button does (the discards are reshuffled when the deck has none). Like the
 * Great Person cards it writes no item log line: a line carrying the item would
 * make the old item undo a way to take the card back without the trade and the
 * marker. `Err` is a sentence for the player.
 */
function drawBuiltUnit(state: GameState, player: Playerhand, unitType: UnitType): Result<Made, string> {
  const sheetName = unitSheetOf(unitType)
  const drawn = drawCandidates(state, sheetName, 1)
  const first = drawn.ok ? drawn.value.items[0] : undefined
  if (!drawn.ok || first === undefined) return err(`No ${unitType} unit cards are left in the deck or the discard pile.`)
  const card: Item = { ...first, ownerId: player.playerId, hidden: true }
  const holder = playerOf(drawn.value.state, player.playerId) ?? player
  return ok({
    kind: 'card',
    state: withPlayerHand(drawn.value.state, { ...holder, items: [...holder.items, card] }),
    card,
    sheetName,
  })
}

/** The applied second build that shares this build's production through Engineering, if there is one. */
const engineeringSecondOf = (state: GameState, record: AssistedActionRecord): AssistedActionRecord | undefined =>
  state.assistedActions.find(
    (other) => other.status === 'applied' && other.effect.kind === 'build' && other.effect.engineering?.firstRecordId === record.id,
  )

const ENGINEERING_BUILD_NOTE = ' (splitting the production with Engineering)'

/**
 * Plays the We Love cards and uses the tech boosts a build asked for, before the build itself (#352). Each is the same
 * action as its own button (`playCard`, `animalHusbandry`, ...) with a request id of its own made from the build's, so each
 * has its own record and public line and can be canceled or undone on its own terms; the records share the revision before
 * the build, so a cancel rewinds the build with them. All or nothing: any refusal leaves the game as it was.
 */
function embedSources(
  state: GameState,
  player: Playerhand,
  payload: BuildPayload,
  context: ApplyContext,
): Result<{ readonly state: GameState; readonly player: Playerhand; readonly ids: readonly string[] }, EngineError> {
  const failed = (reason: string): EngineError => rejected('build', blocked('unavailable', reason))
  if (payload.free === true) return err(failed('A free build uses no cards and no tech boosts.'))
  const city = buildOptionsOf(state, player, context.confirmedAnotherCityAction !== true).find((candidate) => candidate.cityPieceId === payload.cityPieceId)
  if (city === undefined) return err(failed('That city is not yours, or it is no longer on the map.'))
  if (city.status !== 'ready') return err(rejected('build', blocked('wrong-phase', city.reason)))
  if (city.engineering !== undefined) {
    return err(failed('This is the second build of Engineering, which shares the production of the first: play the cards and boosts with the first build.'))
  }
  const choice = city.choices.find((candidate) => sameBuildItem(candidate.item, payload.item))
  // Not offered at all: the build itself says why
  if (choice === undefined) return ok({ state, player, ids: [] })

  const askedCards = payload.playCards ?? []
  const askedBoosts = payload.boosts ?? []
  if (new Set(askedCards).size !== askedCards.length || new Set(askedBoosts.map((asked) => asked.tech)).size !== askedBoosts.length) {
    return err(failed('Choose each card and each tech boost once.'))
  }
  // The ids of the records are made from the build's (`:c1`, `:b1`), kept inside the 64 characters a request id may have. One that
  // already names a record is not ours: it would be taken for a retry and an unrelated record embedded, so the build is refused
  const base = context.requestId.slice(0, 60)
  const derived = [...askedCards.map((_, index) => `${base}:c${index + 1}`), ...askedBoosts.map((_, index) => `${base}:b${index + 1}`)]
  if (derived.some((id) => id === context.requestId || state.assistedActions.some((record) => record.id === id))) {
    return err(failed('That request id is already used for another action. Send the build again with a new request id.'))
  }
  const cards: HammerCard[] = []
  for (const id of askedCards) {
    const card = city.hammerSources.cards.find((candidate) => candidate.itemId === id)
    if (card === undefined) return err(failed('Choose only We Love cards or Friendly Workers villages from your own hand, which you can play now.'))
    cards.push(card)
  }
  const boosts: HammerBoost[] = []
  for (const { tech } of askedBoosts) {
    const boost = city.hammerSources.boosts.find((candidate) => candidate.tech === tech)
    if (boost === undefined) return err(failed(`${tech} cannot give production now: it needs to be revealed, unused this turn and a Wheat to pay.`))
    boosts.push(boost)
  }
  // Which Wheat pays a boost is the player's choice, in the shape the boost's own button takes; one that does not parse is refused here, with nothing played
  for (const asked of askedBoosts) {
    if (asked.payments === undefined) continue
    const checked = parseResourcePayments(asked.payments, ['Wheat'])
    if (!checked.ok) return err(failed(`${asked.tech}: ${checked.error}`))
  }
  const usedWheat = askedBoosts.flatMap((asked) => asked.payments ?? []).map((choice) => choice.id)
  if (new Set(usedWheat).size !== usedWheat.length) return err(failed('The same token or card cannot pay two boosts.'))
  if (boosts.length > city.hammerSources.wheat) return err(failed(`You have the Wheat for ${city.hammerSources.wheat} tech ${city.hammerSources.wheat === 1 ? 'boost' : 'boosts'}, not ${boosts.length}.`))
  const verdict = judgeSelection(choice.cost, city.production, cards, boosts, player.stats.trade, player.civilization?.name)
  if (!verdict.ok) return err(failed(`${choice.label}: ${verdict.reason}`))

  const stamp = context.at === undefined ? {} : { at: context.at }
  const wanted = [
    ...cards.map((card, index) =>
      card.name === FRIENDLY_WORKERS
        ? { id: `${base}:c${index + 1}`, action: 'friendlyWorkers' as AssistedActionKind, payload: { itemId: card.itemId, cityPieceId: city.cityPieceId } satisfies FriendlyWorkersPayload as AssistedPayload }
        : { id: `${base}:c${index + 1}`, action: 'playCard' as AssistedActionKind, payload: { itemId: card.itemId, targets: [], hammerCityId: city.cityPieceId } as AssistedPayload },
    ),
    ...boosts.map((boost, index) => ({ id: `${base}:b${index + 1}`, action: boost.kind, payload: { cityPieceId: city.cityPieceId, ...(askedBoosts[index]?.payments === undefined ? {} : { payments: askedBoosts[index]?.payments }) } as AssistedPayload })),
  ]
  let current = state
  const ids: string[] = []
  for (const entry of wanted) {
    const done = performAssistedAction(current, { playerId: player.playerId, action: entry.action, requestId: entry.id, ...stamp, payload: entry.payload })
    if (!done.ok) return done
    current = done.value
    ids.push(entry.id)
  }
  return ok({ state: current, player: playerOf(current, player.playerId) ?? player, ids })
}

function applyBuild(
  state: GameState,
  player: Playerhand,
  context: ApplyContext,
  embedded: readonly string[],
): ReturnType<AssistedActionDefinition['apply']> {
  const failed = (reason: string): EngineError => rejected('build', blocked('unavailable', reason))
  const payload = buildPayloadOf(context.payload)
  if (payload === undefined) return err(failed('Say which city, what to build and which square.'))
  const { item } = payload
  // The server checks the shape; the engine is also called with whatever a caller sent
  if (!['building', 'wonder', 'army', 'scout', 'unit', 'walls'].includes(item.kind)) {
    return err(failed('That is not something that can be built.'))
  }

  // The Egyptians' free build is a whole action of its own and is never combined with Engineering (rulings 80 and 164)
  const free = payload.free === true
  if (free) {
    const refusal = egyptFreeRefusal(state, player, item.kind)
    if (refusal !== undefined) return err(failed(refusal))
  }
  // A confirmed repeat is another allowance that covers the build: it takes the city's full production, so Engineering does not split
  const city = buildOptionsOf(state, player, !free && context.confirmedAnotherCityAction !== true).find((candidate) => candidate.cityPieceId === payload.cityPieceId)
  if (city === undefined) return err(failed('That city is not yours, or it is no longer on the map.'))
  if (city.status !== 'ready') return err(rejected('build', blocked('wrong-phase', city.reason)))

  const label = buildItemName(item)
  const choice = city.choices.find((candidate) => sameBuildItem(candidate.item, item))
  if (choice === undefined) {
    const why = city.unavailable.find((candidate) => sameBuildItem(candidate.item, item))
    return err(
      failed(
        why === undefined
          ? item.kind === 'building'
            ? `${item.assetId} is not a building that can be built.`
            : item.kind === 'wonder'
              ? `${label} is not a wonder that can be built: it is not in the market.`
              : item.kind === 'walls'
                ? 'City Walls cannot be built.'
                : `A ${label} cannot be built.`
          : `${why.label} cannot be built in ${city.label} now. ${why.reason}`,
      ),
    )
  }

  // A square is chosen for a building or a figure and for nothing else
  let square: BuildSquare | undefined
  const itemKind = payload.item.kind
  if (itemKind === 'unit' || itemKind === 'walls') {
    if (payload.target !== undefined) {
      return err(
        failed(
          itemKind === 'unit'
            ? `${choice.label} is a card and has no square. Send no square.`
            : `${choice.label} turn the city marker over and have no square. Send no square.`,
        ),
      )
    }
  } else {
    const target = payload.target
    if (target === undefined) return err(failed('Pick one of the highlighted squares.'))
    square = choice.squares.find((candidate) => candidate.column === target.column && candidate.row === target.row)
    if (square === undefined) {
      const why = buildSquareRefusal(state, player, city.cityPieceId, payload.item, target)
      return err(failed(`${why ?? 'That square is not one of the legal squares.'} Pick one of the highlighted squares.`))
    }
  }
  if (free && choice.freeBuild !== true) return err(failed(`${choice.label} cannot be built for free.`))
  if (!free && choice.freeOnly === true) {
    return err(
      failed(`${choice.label} costs ${choice.cost} and ${city.label} has ${city.production}, and trade cannot cover the rest. The Egyptians can build it for free instead.`),
    )
  }
  // A free build pays nothing: no production is used and no trade is paid
  // The choice's own trade is that of its first way to pay, which may use cards or boosts the player did not send: what is owed is the plain way's
  const plain = choice.payOptions.find((option) => option.id === 'none')
  if (!free && plain === undefined) {
    return err(
      failed(
        `${choice.label} costs ${choice.cost} and ${city.label} has ${city.production}, and your trade cannot cover the rest. ` +
          `Play with the build: ${choice.payOptions.map((option) => option.id).join(', or ')}.`,
      ),
    )
  }
  const tradeToPay = free ? 0 : (plain?.tradeToPay ?? 0)
  if (tradeToPay > 0 && payload.rush !== true) {
    return err(
      failed(
        `${choice.label} costs ${choice.cost} and ${city.label} has ${city.production}. Confirm paying ${tradeToPay} trade to build it.`,
      ),
    )
  }
  // After everything that makes the build impossible, so that a refusal says what is wrong and the question only comes for a build that would go through
  // Engineering: the second build of a city is the same action split, so it asks nothing; the options already hold what the first left
  const split = city.engineering === undefined ? undefined : engineeringSecondBuild(state, player, city.cityPieceId)
  const again =
    split !== undefined
      ? { refusal: undefined, note: ENGINEERING_BUILD_NOTE }
      : earlierCityActions(state, player, city, context.confirmedAnotherCityAction, CITY_ACTION_LABELS.build ?? 'build')
  if (again.refusal !== undefined) {
    const spentEngineering = engineeringSpentFor(state, player, city.cityPieceId)
    return err(
      rejected(
        'build',
        spentEngineering ? { ...again.refusal, reason: `${again.refusal.reason} Engineering has already split the production this turn.` } : again.refusal,
      ),
    )
  }
  // The Romans advance one space for free with every wonder (civilization sheet), so a wonder is refused
  // while that advance is stopped (a card choice waiting, a hand over its size); the end of the track stops nothing
  const romanWonder = payload.item.kind === 'wonder' && player.civilization?.name === ROMANS
  if (romanWonder) {
    const status = freeAdvanceStatus(state, player)
    if (status.kind === 'blocked') {
      return err(failed(`The Romans advance one space for free with every wonder, and that is stopped now: ${status.reason}`))
    }
  }
  const sharing = {
    cost: free ? 0 : choice.cost,
    production: city.production,
    ...(split === undefined ? {} : { engineering: { firstRecordId: split.firstRecordId } }),
  }
  const at = context.at === undefined ? {} : { at: context.at }

  // The marker a city with the Building Program must use (Wisdom and Warfare p. 7), found before anything is placed
  const footprint = ownCityFootprint(state, player, city.cityPieceId)
  const marker = footprint === undefined ? undefined : buildingProgramMarkerOf(state, footprint)

  // The one step that differs: a piece on a square, or a card in the hand
  let made: Made
  let replaced: { readonly piece: BoardPiece; readonly historyId: string; readonly reserved: boolean } | undefined
  if (payload.item.kind === 'unit') {
    const drawn = drawBuiltUnit(state, player, payload.item.unitType)
    if (!drawn.ok) return err(failed(drawn.error))
    made = drawn.value
  } else if (payload.item.kind === 'walls') {
    const flipped = flipToWalls(state, player, city.cityPieceId, at)
    if (!flipped.ok) return err(failed(flipped.error))
    made = flipped.value
  } else {
    if (square === undefined) return err(failed('Pick one of the highlighted squares.'))
    const fighting = payload.item.kind === 'army' ? builtArmyRefusal(state, player.playerId, square) : undefined
    if (fighting !== undefined) return err(failed(fighting))
    // A building or wonder of the player's own on the square is taken off first, then the new piece goes on the empty square
    let base = state
    if (square.replaces !== undefined) {
      const cleared = removeReplaced(state, player, square, at)
      if (!cleared.ok) return err(failed(cleared.error))
      base = cleared.value.state
      replaced = { piece: cleared.value.piece, historyId: cleared.value.historyId, reserved: cleared.value.reserved }
    }
    const placed = placeBuilt(base, player, payload.item, square, at)
    if (!placed.ok) return err(failed(placed.error))
    made = placed.value
  }

  let board = made.state
  let removal: { readonly piece: BoardPiece; readonly historyId: string } | null = null
  if (marker !== undefined) {
    const removed = removePiece(made.state, { playerId: player.playerId, pieceId: marker.id, ...at })
    const removedEntry = removed.ok ? removed.value.board.history.at(-1) : undefined
    if (!removed.ok || removedEntry === undefined) {
      return err(failed('The Building Program marker could not be taken off the board.'))
    }
    board = removed.value
    removal = { piece: marker, historyId: removedEntry.id }
  }
  // A caravan adds its 2 to this build and is discarded (Fame and Fortune p. 7); the options counted it
  let caravan: { readonly piece: BoardPiece; readonly historyId: string } | undefined
  const caravanPiece =
    city.caravan && !free && footprint !== undefined ? cityMarkerOf(board.board, footprint.piece, CARAVAN_ASSET_ID) : undefined
  if (caravanPiece !== undefined) {
    const removed = removePiece(board, { playerId: player.playerId, pieceId: caravanPiece.id, ...at })
    const removedEntry = removed.ok ? removed.value.board.history.at(-1) : undefined
    if (!removed.ok || removedEntry === undefined) {
      return err(failed('The caravan could not be taken off the board.'))
    }
    board = removed.value
    caravan = { piece: caravanPiece, historyId: removedEntry.id }
  }

  const paying = playerOf(board, player.playerId) ?? player
  // Michelangelo's discount is one-shot and is used up by this wonder build.
  const wonderDiscount =
    payload.item.kind === 'wonder' ? paying.wonderDiscount : 0
  // Jim Henson, while faceup, takes a wound marker for every wonder built
  const hensonWound = payload.item.kind === 'wonder' && activeGreatPerson(board, paying, 'Jim Henson')
  const paidFor = withPlayerHand(board, {
    ...paying,
    wonderDiscount: paying.wonderDiscount - wonderDiscount,
    ...(hensonWound ? { hensonWounds: paying.hensonWounds + 1 } : {}),
    stats: { ...paying.stats, trade: paying.stats.trade - tradeToPay },
  })
  // Education: once per turn, a wonder adds a coin to the tech (max 4)
  const educated = payload.item.kind === 'wonder' ? earnTechCoin(paidFor, paying.playerId, 'Education') : { state: paidFor, granted: null }
  // Engineering's use of the turn is written by its second build
  const keyHolder = playerOf(educated.state, paying.playerId) ?? paying
  // Read from the state with Education's coin already in it, so the coin's own key on the turn is not written over
  const keyTurn = split === undefined ? undefined : openCityManagementTurn(educated.state, keyHolder)
  const engineered =
    keyTurn === undefined ? educated.state : useTurnAction(educated.state, keyHolder, keyTurn, ENGINEERING_KEY, keyHolder.stats)
  // The Egyptians' free build is once per turn: its key is written by the build that used it
  const egyptHolder = playerOf(engineered, paying.playerId) ?? paying
  const egyptTurn = free ? openCityManagementTurn(engineered, egyptHolder) : undefined
  const paid =
    egyptTurn === undefined ? engineered : useTurnAction(engineered, egyptHolder, egyptTurn, EGYPT_FREE_BUILD_KEY, egyptHolder.stats)
  const educationCoin = educated.granted ?? undefined
  const where =
    made.kind === 'placed'
      ? ` on square ${made.square.label}` +
        (replaced === undefined ? '' : replacingText(square?.replaces))
      : made.kind === 'walls'
        ? ', turning the city marker over to its walled side'
        : ''
  const logged = appendLog(paid, {
    username: player.username,
    playerId: player.playerId,
    publicLog:
      `${player.username} built ${payload.item.kind === 'wonder' ? label.replace(/^The /, 'the ') : payload.item.kind === 'walls' ? label : withArticle(label)} in ${city.label}${where}` +
      (free
        ? ', for free with the Egyptian ability'
        : tradeToPay > 0
          ? `, paying ${tradeToPay} (${paying.stats.trade - tradeToPay}) trade for the missing production`
          : '') +
      (removal === null ? '' : ', using up the Building Program marker') +
      (caravan === undefined ? '' : ', using up the caravan (+2 production)') +
      (hensonWound ? ', and Jim Henson took a wound marker' : '') +
      (educationCoin === undefined ? '' : `, and Education gained a coin (${(playerOf(paid, paying.playerId) ?? paying).stats.coinSources.education}/${educationCoin.capacity})`) +
      again.note,
    privateLog: '',
    createdAt: context.at ?? null,
    assistedActionId: context.requestId,
  })
  const logId = lastLogId(logged)
  // The card is named in a private line only, as the Great Person draw does; the public line has the type
  const withPrivate =
    made.kind === 'card'
      ? appendLog(logged, {
          username: player.username,
          playerId: player.playerId,
          privateLog: `${player.username} drew ${itemName(made.card)} (${SHEET_LABEL[made.sheetName]}) for ${withArticle(label)} built in ${city.label}`,
          createdAt: context.at ?? null,
        })
      : logged
  // The board changes were recorded before the line existed: count it in, as the culture advance does
  const counted = countLinesIn(withPrivate, [
    made.kind === 'placed' ? made.historyId : undefined,
    made.kind === 'placed' ? made.wonder?.ownerHistoryId : undefined,
    made.kind === 'walls' ? made.historyId : undefined,
    replaced?.historyId,
    removal?.historyId,
    caravan?.historyId,
  ])

  if (made.kind === 'card') {
    if (payload.item.kind !== 'unit') return err(failed('That is not a unit.'))
    return ok({
      state: counted,
      effect: {
        kind: 'build',
        cityPieceId: city.cityPieceId,
        item: payload.item,
        card: {
          itemId: made.card.id,
          sheetName: made.sheetName,
        },
        trade: tradeToPay,
        ...sharing,
        ...(embedded.length === 0 ? {} : { embedded }),
        marker: removal,
        ...(caravan === undefined ? {} : { caravan }),
      },
      logId,
    })
  }
  if (made.kind === 'walls') {
    if (payload.item.kind !== 'walls') return err(failed('That is not City Walls.'))
    return ok({
      state: counted,
      effect: {
        kind: 'build',
        cityPieceId: city.cityPieceId,
        item: payload.item,
        walls: { pieceId: made.pieceId, from: made.from, to: made.to, historyId: made.historyId },
        trade: tradeToPay,
        ...sharing,
        ...(embedded.length === 0 ? {} : { embedded }),
        ...(free ? { free: true as const } : {}),
        marker: removal,
        ...(caravan === undefined ? {} : { caravan }),
      },
      logId,
    })
  }
  if (payload.item.kind === 'unit' || payload.item.kind === 'walls') return err(failed('That is not put on a square.'))

  // A wonder leaves the market, so the next one is drawn into it (base rules p. 17), from the
  // era the deck is at; the draw's own line follows the build's, and its entry is counted in
  let refilled = counted
  let drawn: DrawnWonder | undefined
  if (payload.item.kind === 'wonder') {
    const sheet = nextWonderSheet(counted)
    const card = sheet === undefined ? undefined : counted.items.find((item) => item.sheetName === sheet)
    const refill = sheet === undefined || card === undefined ? undefined : drawWonderToBoard(counted, player.playerId, sheet, 'system')
    const entry = refill?.ok ? refill.value.board.history.at(-1) : undefined
    if (refill?.ok && card !== undefined && entry !== undefined && entry.change.kind === 'place') {
      refilled = countLinesIn(refill.value, [entry.id])
      drawn = { item: card, pieceId: entry.change.piece.id, historyId: entry.id }
    }
  }
  // The Romans' free advance for the wonder; its own line carries no action id, so only the build's line takes the undo vote
  let advance: CultureAdvanceEffect | undefined
  if (romanWonder) {
    const holder = playerOf(refilled, player.playerId) ?? player
    if (freeAdvanceStatus(refilled, holder).kind === 'ok') {
      const taken = performAdvance(refilled, holder, { requestId: context.requestId, at: context.at }, { free: true, tagLog: false })
      if (!taken.ok) return taken
      refilled = taken.value.state
      advance = taken.value.effect
    }
  }
  // An army put on another player's figures fights them, or kills their lone scouts, at once
  const settled = payload.item.kind === 'army'
    ? settleBuiltArmy(refilled, { playerId: player.playerId, pieceId: made.piece.id, historyId: made.historyId, ...at })
    : { state: refilled, fought: undefined }
  return ok({
    state: settled.state,
    effect: {
      kind: 'build',
      ...(settled.fought === undefined ? {} : { fought: [settled.fought] }),
      cityPieceId: city.cityPieceId,
      item: payload.item,
      square: made.square,
      pieceId: made.piece.id,
      position: { x: made.piece.x, y: made.piece.y },
      historyId: made.historyId,
      ...(made.wonder === undefined ? {} : { wonder: made.wonder }),
      ...(drawn === undefined ? {} : { drawn }),
      ...(replaced === undefined
        ? {}
        : replaced.reserved
          ? { reserved: { piece: replaced.piece, historyId: replaced.historyId } }
          : { replaced: { piece: replaced.piece, historyId: replaced.historyId } }),
      trade: tradeToPay,
      ...sharing,
      ...(embedded.length === 0 ? {} : { embedded }),
      ...(free ? { free: true as const } : {}),
      marker: removal,
      ...(caravan === undefined ? {} : { caravan }),
      ...(wonderDiscount === 0 ? {} : { wonderDiscount }),
      ...(hensonWound ? { hensonWound: true as const } : {}),
      ...(educationCoin === undefined ? {} : { educationCoin }),
      ...(advance === undefined ? {} : { advance }),
    },
    logId,
  })
}

/**
 * A city builds a building, an army or scout figure, or a military unit.
 * Everything is decided from the fresh state: the options are recomputed for the
 * city and the request must be one of them, so a square taken, a supply used up,
 * trade spent or a phase closed since the player looked is refused with the
 * reason. One step puts the piece on its square or the card in the hand, pays
 * the trade, uses up the Building Program marker and writes the public line; one
 * undo vote takes all of it back. A unit has no square and its public line names
 * the type only, never the card.
 */
const build: AssistedActionDefinition = {
  kind: 'build',
  techName: null,
  label: 'Build',
  button: false,
  usageKey: null,
  phase: 'CM',
  group: 'Cities',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    if (openCityManagementTurn(state, player) === undefined) return blocked('wrong-phase', PHASE_REASON)
    if (player.color === null || cityFootprintsOf(state, player.color.toLowerCase()).length === 0) {
      return blocked('unavailable', 'You have no city on the map to build with.')
    }
    return { status: 'ready', reason: 'Choose a city, what to build and where.' }
  },

  apply(state, player, context) {
    const payload = buildPayloadOf(context.payload)
    if (payload === undefined || ((payload.playCards?.length ?? 0) === 0 && (payload.boosts?.length ?? 0) === 0)) {
      return applyBuild(state, player, context, [])
    }
    // The cards and boosts the player chose are played first, each as an action of its own, and the build goes on from the game they left
    const embedded = embedSources(state, player, payload, context)
    if (!embedded.ok) return embedded
    return applyBuild(embedded.value.state, embedded.value.player, context, embedded.value.ids)
  },

  reverse(state, player, record, at, pieceMayHaveMoved = false) {
    const built = reverseBuildAndAdvance(state, player, record, at, pieceMayHaveMoved)
    const effect = record.effect
    if (!built.ok || effect.kind !== 'build' || effect.embedded === undefined || effect.embedded.length === 0) return built
    // The We Love cards and tech boosts played with the build come back after it, newest first; a refusal here leaves the game as it was
    let current = built.value.state
    for (const id of [...effect.embedded].reverse()) {
      const undone = reverseAssistedAction(current, id, at ?? undefined, false, true)
      if (!undone.ok) return undone
      current = undone.value
    }
    const count = effect.embedded.length
    return ok({ state: current, text: `${built.value.text}, and the ${count === 1 ? 'card, village or boost' : `${count} cards, villages and boosts`} played with it ${count === 1 ? 'was' : 'were'} taken back` })
  },
}

const reverseBuildAndAdvance: AssistedActionDefinition['reverse'] = (state, player, record, at, pieceMayHaveMoved = false) => {
  {
    const effect = record.effect
    // The Romans' free advance goes first: it can refuse (the marker has moved on), and a refusal leaves the game as it was
    if (effect.kind === 'build' && 'advance' in effect && effect.advance !== undefined && effect.advance !== null) {
      const reversed = reverseAdvanceEffect(state, player, record, effect.advance, at)
      if (!reversed.ok) return reversed
      const back = reverseBuild(reversed.value.state, playerOf(reversed.value.state, player.playerId) ?? player, record, at, pieceMayHaveMoved)
      if (!back.ok) return back
      return ok({ state: back.value.state, text: `${back.value.text}, and the free advance was taken back` })
    }
    return reverseBuild(state, player, record, at, pieceMayHaveMoved)
  }
}
const reverseBuild: AssistedActionDefinition['reverse'] = (state, player, record, at, pieceMayHaveMoved = false) => {
    const effect = record.effect
    if (effect.kind !== 'build') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const refused = (reason: string): EngineError => ({
      kind: 'ASSISTED_UNDO_BLOCKED',
      logId: record.logId,
      reason,
    })
    const label = buildItemName(effect.item)
    const refunded: Playerhand = {
      ...player,
      stats: { ...player.stats, trade: player.stats.trade + effect.trade },
    }
    const markerText =
      (effect.marker === null ? '' : ' and the Building Program marker was put back') +
      (effect.caravan === undefined
        ? ''
        : cityMarkerMayReturn(state.board, effect.caravan.piece)
          ? ' and the caravan was put back'
          : ' (the caravan stays off: the city has another marker now)')
    const tradeText = effect.trade > 0 ? `, ${effect.trade} (${refunded.stats.trade}) trade returned` : ''
    if (engineeringSecondOf(state, record) !== undefined) return err(refused('Engineering split this build\'s production with a second build in the same city. Undo the second build first.'))
    const freeUnit = militaryTraditionUndoBlock(state, record)
    if (freeUnit !== undefined) return err(refused(freeUnit))

    if ('card' in effect) {
      // Everything is checked before anything is changed, so a refusal leaves the game as it was.
      const found = player.items.find((candidate) => candidate.id === effect.card.itemId)
      if (found === undefined) {
        return err(refused(`The ${label} card is no longer in your hand, so the build cannot be undone.`))
      }
      // The card goes back in its deck and that deck alone is shuffled again, as an item undo does,
      // so nobody knows which card comes next. The other decks keep their order.
      const withoutCard: Playerhand = { ...refunded, items: refunded.items.filter((candidate) => candidate.id !== found.id) }
      const returned: GameState = {
        ...withPlayerHand(state, withoutCard),
        ...deckWith(state, [found]),
      }
      const restored = shuffleSheetTwice(returned, effect.card.sheetName)
      const withMarker =
        markersBack(restored, refunded, effect, at)
      return ok({
        state: withMarker,
        text:
          `${player.username}'s ${label} was undone: the card was put back in the deck` +
          tradeText +
          markerText,
      })
    }

    if ('walls' in effect) {
      // The city marker is turned back to its unwalled side, the same piece; a refusal leaves the game as it was
      const city = state.board.pieces.find((candidate) => candidate.id === effect.walls.pieceId)
      if (city === undefined) return err(refused('The city is no longer on the board, so the City Walls cannot be undone.'))
      if (city.assetId !== effect.walls.to.assetId) {
        return err(refused('The city marker is not on its walled side any more, so the City Walls cannot be undone.'))
      }
      const flipped = flipPieceUnchecked(withPlayerHand(state, refunded), {
        playerId: record.playerId,
        pieceId: city.id,
        assetId: effect.walls.from.assetId,
        ...(at === null ? {} : { at }),
      })
      if (flipped === undefined) return err(refused('The city marker could not be turned back.'))
      const withMarker = markersBack(flipped, refunded, effect, at)
      return ok({
        state: withMarker,
        text:
          `${player.username}'s City Walls were undone: the city marker was turned back to its unwalled side` +
          tradeText +
          markerText,
      })
    }

    // Everything is checked before anything is changed, so a refusal leaves the game as it was.
    const piece = state.board.pieces.find((candidate) => candidate.id === effect.pieceId)
    // A wonder's name already is a name ("The Colossus"): "The Library" and "The army", but not "The The Colossus"
    const subject = effect.item.kind === 'wonder' ? label : `The ${label}`
    if (piece === undefined) {
      return err(refused(`${subject} is no longer on the board, so the build cannot be undone.`))
    }
    const cell = mapCellOf(state.board, piece)
    if (!pieceMayHaveMoved && (cell === null || cell.column !== effect.square.column || cell.row !== effect.square.row)) {
      return err(refused(`${subject} has left ${effect.square.label}. Move it back first.`))
    }

    const reservedBlock = reservedUndoBlock(state, record.playerId, effect)
    if (reservedBlock !== undefined) return err(refused(reservedBlock))

    // A wonder goes back to the market where it stood, and nobody owns it any more. The wonder
    // the build drew into the market goes back in its deck first, if it is still there to take.
    if (effect.wonder !== undefined) {
      const stamp = at === null ? {} : { at }
      const drawn = effect.drawn
      const gone = drawnWonderGone(state, drawn)
      if (gone !== undefined) {
        return err(
          refused(`${itemName(gone.item)} was drawn into the market after this build and is no longer there, so the build cannot be undone.`),
        )
      }
      let base = withPlayerHand(state, refunded)
      if (drawn !== undefined) {
        const cleared = removePiece(base, { playerId: record.playerId, pieceId: drawn.pieceId, ...stamp })
        if (!cleared.ok) return err(refused(`${itemName(drawn.item)} could not be taken out of the market.`))
        base = wonderBackInDeck(cleared.value, drawn.item)
      }
      const unowned = setWonderOwner(base, {
        playerId: record.playerId,
        pieceId: effect.pieceId,
        ownerId: null,
        ...stamp,
      })
      // Where it stood, unless another wonder has been drawn into that spot since: then the next free one
      const spot = marketSpotTaken(base.board, effect.pieceId, effect.wonder.from)
        ? nextFreeSlot(
            base.board,
            wondersArea(base.board),
            base.board.pieces.filter((candidate) => candidate.id !== effect.pieceId),
            effect.wonder.from,
          )
        : [effect.wonder.from.x, effect.wonder.from.y] as const
      const returned = unowned.ok
        ? movePieceUnchecked(unowned.value, {
            playerId: record.playerId,
            pieceId: effect.pieceId,
            x: spot[0],
            y: spot[1],
            snap: false,
            ...stamp,
          })
        : undefined
      if (returned === undefined) return err(refused(`${subject} could not be put back in the market.`))
      // What the wonder replaced stands again, exactly as it was, and then the Building Program marker
      const withOld = putReplacedBack(returned, refunded, effect, at)
      const withMarker = markersBack(withOld, refunded, effect, at)
      const restoredPlayer = playerOf(withMarker, record.playerId) ?? refunded
      const handBack = withPlayerHand(withMarker, {
        ...restoredPlayer,
        wonderDiscount: restoredPlayer.wonderDiscount + (effect.wonderDiscount ?? 0),
        hensonWounds: Math.max(0, restoredPlayer.hensonWounds - (effect.hensonWound === true ? 1 : 0)),
      })
      // Education's coin for this wonder goes back with it, and the turn's use is free again
      const restored = effect.educationCoin === undefined ? handBack : returnTechCoin(handBack, effect.educationCoin)
      return ok({
        state: restored,
        text:
          `${player.username}'s ${label.replace(/^The /, '')} on ${effect.square.label} was undone: the wonder was put back in the market` +
          (drawn === undefined ? '' : ` and ${itemName(drawn.item)} went back in the deck`) +
          replacedText(effect) +
          tradeText +
          markerText,
      })
    }

    const removed = removePiece(withPlayerHand(state, refunded), {
      playerId: record.playerId,
      pieceId: effect.pieceId,
      ...(at === null ? {} : { at }),
    })
    if (!removed.ok) return err(refused(`The ${label} could not be taken off the board.`))
    const withOld = putReplacedBack(removed.value, refunded, effect, at)
    const raw = markersBack(withOld, refunded, effect, at)
    const restoredPlayer = playerOf(raw, record.playerId) ?? refunded
    const restored =
      effect.wonderDiscount === undefined
        ? raw
        : withPlayerHand(raw, {
            ...restoredPlayer,
            wonderDiscount: restoredPlayer.wonderDiscount + effect.wonderDiscount,
          })

    return ok({
      state: restored,
      text:
        `${player.username}'s ${label} on ${effect.square.label} was undone: the ${effect.item.kind === 'building' ? 'building' : 'figure'} was removed` +
        replacedText(effect) +
        tradeText +
        markerText,
    })
}

// -- Start a Building Program -----------------------------------------------------

/** The `startBuildingProgram` payload, or `undefined` when the payload is another action's or missing. */
const startPayloadOf = (payload: AssistedPayload | undefined): StartBuildingProgramPayload | undefined =>
  payload !== undefined &&
  'cityPieceId' in payload &&
  typeof payload.cityPieceId === 'string' &&
  !('item' in payload) &&
  !('resource' in payload) &&
  !('scoutPieceId' in payload) &&
  !('assetId' in payload)
    ? { cityPieceId: payload.cityPieceId }
    : undefined

/**
 * Puts the Building Program marker on a city's centre (Wisdom and Warfare p. 7), so
 * the next build there doubles the outskirts. Free, and a city holds one marker at a
 * time: a marker on either centre of a metropolis counts. The marker goes on the
 * anchor centre square through the board history. The build action uses the marker up
 * and restores it on its undo, so the two undo in either order as long as the marker
 * is back where it was: undoing the start while a build has used the marker up is
 * refused with the vote left open.
 */
const startBuildingProgram: AssistedActionDefinition = {
  kind: 'startBuildingProgram',
  techName: null,
  label: 'Start Building Program',
  button: false,
  usageKey: null,
  phase: 'CM',
  group: 'Cities',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    if (openCityManagementTurn(state, player) === undefined) return blocked('wrong-phase', PHASE_REASON)
    if (player.color === null || cityFootprintsOf(state, player.color.toLowerCase()).length === 0) {
      return blocked('unavailable', 'You have no city on the map to start a Building Program in.')
    }
    return { status: 'ready', reason: 'Choose a city.' }
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('startBuildingProgram', blocked('unavailable', reason))
    const payload = startPayloadOf(context.payload)
    if (payload === undefined) return err(failed('Say which city.'))

    const city = cityActionsOf(state, player).find((candidate) => candidate.cityPieceId === payload.cityPieceId)
    const footprint = ownCityFootprint(state, player, payload.cityPieceId)
    const anchor = footprint?.centers[0]
    if (city === undefined || anchor === undefined) return err(failed('That city is not yours, or it is no longer on the map.'))
    const option = city.startBuildingProgram
    if (option.status === 'wrong-phase') return err(rejected('startBuildingProgram', blocked('wrong-phase', option.reason)))
    if (option.status !== 'ready') return err(failed(`${city.label}: ${option.reason}`))
    const again = earlierCityActions(state, player, city, context.confirmedAnotherCityAction, CITY_ACTION_LABELS.startBuildingProgram ?? 'startBuildingProgram')
    if (again.refusal !== undefined) return err(rejected('startBuildingProgram', again.refusal))

    const asset = findBoardAsset(BUILDING_PROGRAM_ASSET_ID)
    if (asset === undefined) return err(failed('The Building Program marker has no artwork to put on the board.'))
    const centre = squareCentre(state.board, anchor)
    const at = context.at === undefined ? {} : { at: context.at }
    const placed = placeUnchecked(state, {
      playerId: player.playerId,
      assetId: BUILDING_PROGRAM_ASSET_ID,
      x: centre.x - asset.width / 2,
      y: centre.y - asset.height / 2,
      ...at,
    })
    const entry = placed?.board.history.at(-1)
    if (placed === undefined || entry === undefined || entry.change.kind !== 'place') {
      return err(failed('The Building Program marker could not be placed.'))
    }
    const piece = entry.change.piece
    const landed = mapCellOf(placed.board, piece)
    if (landed === null || landed.column !== anchor.column || landed.row !== anchor.row) {
      return err(failed(`The Building Program marker could not be placed on the centre of ${city.label}.`))
    }

    const logged = appendLog(placed, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} started a Building Program in ${city.label}${again.note}`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: countLinesIn(logged, [entry.id]),
      effect: {
        kind: 'startBuildingProgram',
        cityPieceId: city.cityPieceId,
        cityLabel: city.label,
        square: { column: anchor.column, row: anchor.row, label: squareLabel(anchor) },
        pieceId: piece.id,
        position: { x: piece.x, y: piece.y },
        historyId: entry.id,
      },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record, at, pieceMayHaveMoved = false) {
    const effect = record.effect
    if (effect.kind !== 'startBuildingProgram') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const refused = (reason: string): EngineError => ({
      kind: 'ASSISTED_UNDO_BLOCKED',
      logId: record.logId,
      reason,
    })
    // Everything is checked before anything is changed, so a refusal leaves the game as it was.
    const piece = state.board.pieces.find((candidate) => candidate.id === effect.pieceId)
    if (piece === undefined) {
      return err(
        refused(
          `The Building Program marker of ${effect.cityLabel} is no longer on the board (a build may have used it up), so this cannot be undone.`,
        ),
      )
    }
    const cell = mapCellOf(state.board, piece)
    if (!pieceMayHaveMoved && (cell === null || cell.column !== effect.square.column || cell.row !== effect.square.row)) {
      return err(refused(`The Building Program marker has left the centre of ${effect.cityLabel}. Move it back first.`))
    }
    const removed = removePiece(state, {
      playerId: record.playerId,
      pieceId: effect.pieceId,
      ...(at === null ? {} : { at }),
    })
    if (!removed.ok) return err(refused('The Building Program marker could not be taken off the board.'))
    return ok({
      state: removed.value,
      text: `${player.username}'s Building Program in ${effect.cityLabel} was undone: the marker was removed`,
    })
  },
}

// -- Devote to the Arts -------------------------------------------------------------

/** The `devoteToTheArts` payload, or `undefined` when the payload is another action's or missing. */
const devotePayloadOf = (payload: AssistedPayload | undefined): DevoteToTheArtsPayload | undefined =>
  payload !== undefined && 'cityPieceId' in payload && !('item' in payload) && !('resource' in payload) && !('scoutPieceId' in payload) && !('assetId' in payload)
    ? (payload as DevoteToTheArtsPayload)
    : undefined

/** "B3", "B3 and C4", "B3, C4 and D5". */
const listLabels = (labels: readonly string[]): string =>
  labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1) ?? ''}`

/**
 * A city's action: take one culture token (two for a metropolis) plus one for each culture
 * icon in its outskirts (base rules p. 17), here the sum `cityGatheringOf` reads off the
 * board and the building table, plus the squares of the scouts the player sends to the city.
 * The player may type another number when the estimate misses something it cannot see (a
 * wonder, a card), as with the production figure: the log then says so. A city takes one
 * action a turn: a second one is refused until the player confirms (`earlierCityActions`). The culture goes to the
 * stock (`stats.culture`) and an undo takes it off again unless it has been spent.
 */
const devoteToTheArts: AssistedActionDefinition = {
  kind: 'devoteToTheArts',
  techName: null,
  label: 'Devote to the Arts',
  button: false,
  usageKey: null,
  phase: 'CM',
  group: 'Cities',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    if (openCityManagementTurn(state, player) === undefined) return blocked('wrong-phase', PHASE_REASON)
    if (cityActionsOf(state, player).length === 0) {
      return blocked('unavailable', 'You have no city on the map to devote to the arts.')
    }
    return { status: 'ready', reason: 'Choose a city.' }
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('devoteToTheArts', blocked('unavailable', reason))
    const payload = devotePayloadOf(context.payload)
    if (payload === undefined) return err(failed('Say which city.'))

    const city = cityActionsOf(state, player).find((candidate) => candidate.cityPieceId === payload.cityPieceId)
    if (city === undefined) return err(failed('That city is not yours, or it is no longer on the map.'))
    const option = city.devoteToTheArts
    if (option.status === 'wrong-phase') return err(rejected('devoteToTheArts', blocked('wrong-phase', option.reason)))

    // The server checks the shape; the engine is also called with whatever a caller sent
    const scoutIds: unknown = payload.scoutPieceIds ?? []
    if (!Array.isArray(scoutIds) || scoutIds.some((id) => typeof id !== 'string') || new Set(scoutIds).size !== scoutIds.length) {
      return err(failed('scoutPieceIds must be a list of different scout ids.'))
    }
    const scouts = (scoutIds as readonly string[]).map((id) => option.scouts.find((scout) => scout.pieceId === id))
    const chosen = scouts.flatMap((scout) => (scout === undefined ? [] : [scout]))
    if (chosen.length !== scouts.length) {
      return err(failed(`A scout is not yours, stands inside ${city.label} or is on a square with no culture.`))
    }
    const typed: unknown = payload.culture
    if (typed !== undefined && (typeof typed !== 'number' || !Number.isInteger(typed) || typed < 0 || typed > MAX_DEVOTE_CULTURE)) {
      return err(failed(`culture must be a whole number from 0 to ${MAX_DEVOTE_CULTURE}.`))
    }
    if (payload.darwin !== undefined && typeof payload.darwin !== 'boolean') return err(failed('darwin must be true or false.'))
    if (payload.darwin === true) {
      if (option.darwin === null) return err(failed('Charles Darwin must be faceup in your hand, and not blockaded.'))
      if (option.darwin === 'used') return err(rejected('devoteToTheArts', blocked('used', 'Charles Darwin can turn culture into trade only once each turn.')))
    }
    const again = earlierCityActions(state, player, city, context.confirmedAnotherCityAction, CITY_ACTION_LABELS.devoteToTheArts ?? 'devoteToTheArts')
    if (again.refusal !== undefined) return err(rejected('devoteToTheArts', again.refusal))
    const estimate = option.culture + chosen.reduce((total, scout) => total + scout.culture, 0)
    const culture = typeof typed === 'number' ? typed : estimate

    // Charles Darwin changes all of the city's culture into trade, as far as the trade track has room
    const darwinTrade = payload.darwin === true ? darwinTradeOf(player, culture) : 0
    const stats = {
      ...player.stats,
      culture: player.stats.culture + (payload.darwin === true ? 0 : culture),
      trade: player.stats.trade + darwinTrade,
    }
    const scoutText = chosen.length === 0 ? '' : `, with the squares of the scouts at ${listLabels(chosen.map((scout) => scout.square))}`
    const handText = culture === estimate ? '' : ` (set by the player; the estimate was ${estimate})`
    const darwin = payload.darwin === true ? useDarwin(state, player, stats) : undefined
    const kurosawa = payKurosawa(darwin?.state ?? withPlayerHand(state, { ...player, stats }), player, 1)
    const darwinActivationId = payload.darwin === true ? greatPersonActionIdOf(state, player, DARWIN_NAME) : undefined
    const gained =
      darwin === undefined
        ? `gained ${culture} (${stats.culture}) culture`
        : `turned its ${culture} culture into ${darwinTrade} (${stats.trade}) trade with Charles Darwin${darwinTrade < culture ? ' (the trade track has no room for more)' : ''}`
    const logged = appendLog(kurosawa.state, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} devoted ${city.label} to the arts and ${gained}${scoutText}${handText}${again.note}${kurosawa.said}`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: logged,
      effect: {
        kind: 'devoteToTheArts',
        cityPieceId: city.cityPieceId,
        cityLabel: city.label,
        culture: payload.darwin === true ? 0 : culture,
        ...(darwinActivationId === undefined ? {} : { darwinActivationId }),
        ...(darwin === undefined ? {} : { trade: darwinTrade, usedAction: darwin.usedAction }),
        ...(kurosawa.paid.length === 0 ? {} : { kurosawa: kurosawa.paid }),
      },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record) {
    const effect = record.effect
    if (effect.kind !== 'devoteToTheArts') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    if (player.stats.culture < effect.culture) {
      return err({
        kind: 'ASSISTED_UNDO_BLOCKED',
        logId: record.logId,
        reason: `Only ${player.stats.culture} culture is left, so the ${effect.culture} culture from ${effect.cityLabel} cannot be taken back. It has been spent, or the counter was changed by hand.`,
      })
    }
    const trade = effect.trade ?? 0
    if (player.stats.trade < trade) {
      return err({
        kind: 'ASSISTED_UNDO_BLOCKED',
        logId: record.logId,
        reason: `Only ${player.stats.trade} trade is left, so the ${trade} trade from ${effect.cityLabel} cannot be taken back. It has been spent, or the counter was changed by hand.`,
      })
    }
    const stats = { ...player.stats, culture: player.stats.culture - effect.culture, trade: player.stats.trade - trade }
    let undone = withPlayerHand(state, { ...player, stats })
    if (effect.usedAction !== undefined) {
      undone = freeTurnAction(undone, playerOf(undone, player.playerId) ?? player, effect.usedAction.turnNumber, effect.usedAction.key)
    }
    const kurosawa = takeBackKurosawa(undone, effect.kurosawa ?? [])
    const removed = trade > 0 || effect.usedAction !== undefined ? `${trade} (${stats.trade}) trade removed` : `${effect.culture} (${stats.culture}) culture removed`
    return ok({
      state: kurosawa.state,
      text: `${player.username}'s devotion of ${effect.cityLabel} to the arts was undone: ${removed}${kurosawa.said}`,
    })
  },
}

// -- Harvest a resource -------------------------------------------------------------

/** The `harvest` payload, or `undefined` when the payload is another action's or missing. */
const harvestPayloadOf = (payload: AssistedPayload | undefined): HarvestPayload | undefined =>
  payload !== undefined && 'cityPieceId' in payload && 'resource' in payload && !('item' in payload) ? payload : undefined

/**
 * A city's action: take one resource token of a kind whose icon is in its outskirts, or on the
 * square of a scout the player sends to it, from the market to the player's area (base rules
 * p. 18). One token per action; the market holds as many of a kind as there are players, up to
 * five, and the pieces on the board are what is gone. The token is a board piece put in the
 * player's own area, which is where a resource is paid from. A city takes one action a turn (a
 * second is refused until the player confirms), and the game does not stop the same icon from
 * being harvested twice in a turn. An undo takes the token
 * away again, unless it has been spent.
 */
const harvest: AssistedActionDefinition = {
  kind: 'harvest',
  techName: null,
  label: 'Harvest a resource',
  button: false,
  usageKey: null,
  phase: 'CM',
  group: 'Cities',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    if (openCityManagementTurn(state, player) === undefined) return blocked('wrong-phase', PHASE_REASON)
    if (cityActionsOf(state, player).length === 0) {
      return blocked('unavailable', 'You have no city on the map to harvest with.')
    }
    return { status: 'ready', reason: 'Choose a city.' }
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('harvest', blocked('unavailable', reason))
    const payload = harvestPayloadOf(context.payload)
    if (payload === undefined) return err(failed('Say which city and which resource.'))
    const resource: unknown = payload.resource
    if (typeof resource !== 'string' || !RESOURCE_KINDS.includes(resource as ResourceKind)) {
      return err(failed(`resource must be one of ${RESOURCE_KINDS.join(', ')}.`))
    }
    const scoutPieceId: unknown = payload.scoutPieceId
    if (scoutPieceId !== undefined && typeof scoutPieceId !== 'string') return err(failed('scoutPieceId must be a scout id.'))

    const city = cityActionsOf(state, player).find((candidate) => candidate.cityPieceId === payload.cityPieceId)
    if (city === undefined) return err(failed('That city is not yours, or it is no longer on the map.'))
    const option = city.harvest
    if (option.status === 'wrong-phase') return err(rejected('harvest', blocked('wrong-phase', option.reason)))

    const choice = option.choices.find(
      (candidate) => candidate.resource === resource && candidate.scoutPieceId === (scoutPieceId ?? null),
    )
    if (choice === undefined) {
      return err(
        failed(
          scoutPieceId === undefined
            ? `${city.label} has no ${resource} icon in its outskirts.`
            : `That scout is not yours, stands inside ${city.label} or is not on a ${resource} square.`,
        ),
      )
    }
    if (!choice.available) return err(failed(choice.unavailableReason ?? `The market has no ${resource} token left.`))
    const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === player.playerId)
    if (area === undefined) return err(failed('You have no player area to put the token in.'))
    const again = earlierCityActions(state, player, city, context.confirmedAnotherCityAction, CITY_ACTION_LABELS.harvest ?? 'harvest')
    if (again.refusal !== undefined) return err(rejected('harvest', again.refusal))
    // The choice is only open with no icon left when an extra action of a card can be used for it
    const card = iconLeftFor(state, player, { resource, squares: choice.squares }) ? undefined : extraActionCardFor(state, player, city.cityPieceId)
    const region = areaSlotRegion(area)
    const placed = placeUnchecked(state, {
      playerId: player.playerId,
      assetId: `resources/${resource}`,
      x: region.x,
      y: region.y,
      ...(context.at === undefined ? {} : { at: context.at }),
    })
    const entry = placed?.board.history.at(-1)
    if (placed === undefined || entry === undefined || entry.change.kind !== 'place') {
      return err(failed(`The ${resource} token has no artwork to put on the board.`))
    }
    const piece = entry.change.piece

    const logged = appendLog(placed, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} harvested ${resource} with ${city.label} (${choice.label})${card === undefined ? again.note : ` again, with an extra city action from ${card.name}`}`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: countLinesIn(logged, [entry.id]),
      effect: {
        kind: 'harvest',
        cityPieceId: city.cityPieceId,
        cityLabel: city.label,
        resource,
        pieceId: piece.id,
        historyId: entry.id,
        squares: choice.squares,
        ...(card === undefined ? {} : { again: true }),
      },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'harvest') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const refused = (reason: string): EngineError => ({ kind: 'ASSISTED_UNDO_BLOCKED', logId: record.logId, reason })
    // Angkor Wat's second harvest is part of this city action (ruling 201): taken back alone, this would leave it standing
    if (angkorSecondOf(state, record) !== undefined) {
      return err(refused(`Angkor Wat gave ${effect.cityLabel} a second harvest in the same action. Undo the second harvest first.`))
    }
    const piece = state.board.pieces.find((candidate) => candidate.id === effect.pieceId)
    if (piece === undefined) {
      return err(refused(`The ${effect.resource} token from ${effect.cityLabel} is no longer on the board (it may have been spent), so this cannot be undone.`))
    }
    const inArea =
      areaAt(playerAreas(state.board, state.players), piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId ===
      player.playerId
    if (!inArea) {
      return err(refused(`The ${effect.resource} token has left your player area. Move it back first.`))
    }
    const removed = removePiece(state, { playerId: record.playerId, pieceId: effect.pieceId, ...(at === null ? {} : { at }) })
    if (!removed.ok) return err(refused(`The ${effect.resource} token could not be taken off the board.`))
    return ok({
      state: removed.value,
      text: `${player.username}'s harvest of ${effect.resource} with ${effect.cityLabel} was undone: the token was removed`,
    })
  },
}

// -- Upgrade buildings -------------------------------------------------------------

/**
 * Run the same free, vote-undoable flip as the manual button, once per family unlocked by this
 * reveal. Leave any basic buildings from earlier techs for the player to correct by hand.
 */
export function upgradeBuildingsOnReveal(state: GameState, playerId: string, techName: string): GameState {
  const unlocked = BUILDING_TECH_UNLOCKS[techName]
  const player = playerOf(state, playerId)
  if (unlocked === undefined || player === undefined) return state

  let next = state
  for (const option of upgradeOptionsOf(state, player)) {
    if (!unlocked.includes(option.upgradedAssetId)) continue
    // A client may already have used this id. Never mistake its action for a retry of our flip.
    const base = `upgrade-${lastLogId(next)}`
    let requestId = base
    let suffix = 0
    while (next.assistedActions.some((record) => record.id === requestId)) requestId = `${base}-${++suffix}`
    const result = performAssistedAction(next, {
      action: 'upgradeBuildings',
      playerId,
      requestId,
      payload: { family: option.basicAssetId },
    })
    // A board correction must not prevent research or the next turn from starting.
    next = result.ok
      ? result.value
      : appendPublicLog(next, player.username, playerId, `could not upgrade ${option.label} automatically. Check Your cities.`)
  }
  return next
}

/** The `upgradeBuildings` payload, or `undefined` when there is none or it is another action's. No payload means every family. */
const upgradePayloadOf = (payload: AssistedPayload | undefined): UpgradeBuildingsPayload | undefined =>
  payload !== undefined && 'family' in payload ? payload : undefined

/** Read the stack before removal. Keep the building's slot unless a figure on its square is already underneath it. */
function buildingFlipIndex(board: Board, buildingId: string, cell: Cell): number {
  return board.pieces.findIndex((piece) => {
    if (piece.id === buildingId) return true
    if (piece.category !== 'figure') return false
    const at = mapCellOf(board, piece)
    return at?.column === cell.column && at.row === cell.row
  })
}

/**
 * Flips the basic buildings of the player's cities to the upgraded form whose tech is
 * revealed (base rules p. 22): "they immediately flip over any of the corresponding
 * basic buildings that they've already produced in their cities". Each flipped
 * building keeps its square; the two forms share one supply, so the count never
 * changes, and nothing is paid, produced or marked as a city action. Allowed in any
 * phase of the player's turn, since the tech may be learned in Research. A flip is a
 * removal and a placement through the board history, per building, in board order.
 */
const upgradeBuildings: AssistedActionDefinition = {
  kind: 'upgradeBuildings',
  techName: null,
  label: 'Upgrade buildings',
  button: false,
  usageKey: null,
  phase: 'ANY',
  group: 'Cities',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    const plan = upgradePlanOf(state, player)
    if (!plan.ok) return blocked('unavailable', plan.error)
    return { status: 'ready', reason: 'Choose what to upgrade.' }
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('upgradeBuildings', blocked('unavailable', reason))
    const family = upgradePayloadOf(context.payload)?.family
    // The server checks the shape; the engine is also called with whatever a caller sent, and a bad family must not read as "all"
    if (family !== undefined && typeof family !== 'string') return err(failed('family must be the asset id of a basic building.'))
    const plan = upgradePlanOf(state, player, family)
    if (!plan.ok) return err(failed(plan.error))

    const at = context.at === undefined ? {} : { at: context.at }
    const flipped: Extract<AssistedEffect, { kind: 'upgradeBuildings' }>['flipped'][number][] = []
    let next = state
    for (const { piece, cell, upgradedAssetId } of plan.value) {
      const asset = findBoardAsset(upgradedAssetId)
      const name = buildItemName({ kind: 'building', assetId: upgradedAssetId })
      if (asset === undefined) return err(failed(`The ${name} has no artwork to put on the board.`))
      const removed = removePiece(next, { playerId: player.playerId, pieceId: piece.id, ...at })
      const removedEntry = removed.ok ? removed.value.board.history.at(-1) : undefined
      if (!removed.ok || removedEntry === undefined) {
        return err(failed(`The ${buildItemName({ kind: 'building', assetId: piece.assetId })} on ${squareLabel(cell)} could not be taken off the board.`))
      }
      // The two forms differ by a few pixels, so the centre is kept: the new piece stands on the same square
      const placed = placeUnchecked(removed.value, {
        playerId: player.playerId,
        assetId: upgradedAssetId,
        index: buildingFlipIndex(next.board, piece.id, cell),
        x: piece.x + piece.width / 2 - asset.width / 2,
        y: piece.y + piece.height / 2 - asset.height / 2,
        rotation: piece.rotation,
        // The flip keeps whoever the old piece was attributed to: combat bonus and building count follow `placedBy`
        placedBy: piece.placedBy,
        ...at,
      })
      const placedEntry = placed?.board.history.at(-1)
      if (placed === undefined || placedEntry === undefined || placedEntry.change.kind !== 'place') {
        return err(failed(`The ${name} could not be placed on ${squareLabel(cell)}.`))
      }
      const created = placedEntry.change.piece
      const landed = mapCellOf(placed.board, created)
      if (landed === null || landed.column !== cell.column || landed.row !== cell.row) {
        return err(failed(`The ${name} could not be placed on ${squareLabel(cell)}.`))
      }
      flipped.push({
        from: piece,
        square: { column: cell.column, row: cell.row, label: squareLabel(cell) },
        pieceId: created.id,
        position: { x: created.x, y: created.y },
        removedHistoryId: removedEntry.id,
        placedHistoryId: placedEntry.id,
      })
      next = placed
    }

    const logged = appendLog(next, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} upgraded ${describeUpgrades(
        flipped.map((flip) => ({ basicAssetId: flip.from.assetId, squareLabel: flip.square.label })),
      )}`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: countLinesIn(logged, flipped.flatMap((flip) => [flip.removedHistoryId, flip.placedHistoryId])),
      effect: { kind: 'upgradeBuildings', flipped },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'upgradeBuildings') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const refused = (reason: string): EngineError => ({
      kind: 'ASSISTED_UNDO_BLOCKED',
      logId: record.logId,
      reason,
    })
    // Every upgraded piece is checked before anything is changed, so a refusal leaves the game as it was.
    for (const flip of effect.flipped) {
      const name = buildingNameOf(BUILDING_UPGRADES[flip.from.assetId] ?? flip.from.assetId) ?? 'upgraded building'
      const piece = state.board.pieces.find((candidate) => candidate.id === flip.pieceId)
      if (piece === undefined) {
        return err(refused(`The ${name} on ${flip.square.label} is no longer on the board, so the upgrade cannot be undone.`))
      }
      const cell = mapCellOf(state.board, piece)
      if (cell === null || cell.column !== flip.square.column || cell.row !== flip.square.row) {
        return err(refused(`The ${name} has left ${flip.square.label}. Move it back first.`))
      }
    }

    // In the order they were flipped, so the basic pieces keep their relative order on the board
    let next = state
    for (const flip of effect.flipped) {
      const removed = removePiece(next, {
        playerId: record.playerId,
        pieceId: flip.pieceId,
        ...(at === null ? {} : { at }),
      })
      if (!removed.ok) return err(refused(`The upgraded building on ${flip.square.label} could not be taken off the board.`))
      next = putPieceBackKeepingSheet(removed.value, {
        playerId: player.playerId,
        piece: flip.from,
        index: buildingFlipIndex(next.board, flip.pieceId, flip.square),
        ...(at === null ? {} : { at }),
      })
    }
    return ok({
      state: next,
      text:
        `${player.username}'s upgrade of ${describeUpgrades(
          effect.flipped.map((flip) => ({ basicAssetId: flip.from.assetId, squareLabel: flip.square.label })),
        )} was undone: the basic buildings were put back`,
    })
  },
}

import { communism } from './assisted-communism.js'
import { steamPower } from './assisted-steam-power.js'
import { ballistics, mathematics } from './assisted-tech-wounds.js'
import { animalHusbandryHeal, biologyHeal } from './assisted-tech-heal.js'
import { gunpowder } from './assisted-gunpowder.js'
import { combustion } from './assisted-combustion.js'
import { TECH_ABILITY_ACTIONS } from './assisted-tech-abilities.js'
import { atomicTheory } from './assisted-atomic-theory.js'
import { bureaucracy } from './assisted-bureaucracy.js'
import { agriculture } from './assisted-agriculture.js'
import { RELIC_ACTIONS } from './assisted-relics.js'
import { AZTEC_ACTIONS } from './assisted-aztecs.js'
import { SPANISH_ACTIONS } from './assisted-spanish.js'
import { HOUSE_FREE_BUILDING_ACTIONS } from './assisted-house-free-building.js'
import { SETUP_ACTIONS } from './assisted-setup.js'
import { MILITARY_TRADITION_ACTIONS, militaryTraditionUndoBlock } from './assisted-military-tradition.js'
import { BARBARIAN_ACTIONS } from './assisted-barbarian.js'
import { CONQUEST_ACTIONS } from './assisted-conquest.js'
import { FRIENDLY_WORKERS, friendlyWorkers } from './assisted-friendly-workers.js'

/** Every assisted action, in the order the projection lists them. */
export const ASSISTED_ACTIONS: readonly AssistedActionDefinition[] = [
  ...RESOURCE_CULTURE_CARDS.map(resourceCultureCard),
  coinPurchase('democracy'),
  coinPurchase('printingPress'),
  communism,
  steamPower,
  mathematics,
  ballistics,
  animalHusbandryHeal,
  biologyHeal,
  gunpowder,
  combustion,
  ...TECH_ABILITY_ACTIONS,
  friendlyWorkers,
  atomicTheory,
  bureaucracy,
  agriculture,
  cultureAdvance,
  cultureAdvanceSkip,
  chooseReward,
  build,
  ...MILITARY_TRADITION_ACTIONS,
  startBuildingProgram,
  devoteToTheArts,
  harvest,
  upgradeBuildings,
  playCard,
  ...SOT_ACTIONS,
  ...WONDER_FREE_ACTIONS,
  angkorWatHarvest,
  germanResource,
  pyramidsGovernment,
  notreDameResearch,
  ...ABILITY_ACTIONS,
  ...RELIC_ACTIONS,
  ...AZTEC_ACTIONS,
  ...SPANISH_ACTIONS,
  ...HOUSE_FREE_BUILDING_ACTIONS,
  ...SETUP_ACTIONS,
  ...CITY_ACTIONS,
  ...CONQUEST_ACTIONS,
  ...BARBARIAN_ACTIONS,
]

/** The actions that are buttons, in the order of `availableActions`. `chooseReward` answers a choice and is not one. */
export const ASSISTED_ACTION_KINDS: readonly AssistedActionKind[] = ASSISTED_ACTIONS.filter(
  (definition) => definition.button,
).map((definition) => definition.kind)

/** Any registered action, buttons and `chooseReward` alike: what the route accepts. */
export function isAssistedActionKind(value: unknown): value is AssistedActionKind {
  return typeof value === 'string' && ASSISTED_ACTIONS.some((definition) => definition.kind === value)
}

const definitionOf = (kind: AssistedActionKind): AssistedActionDefinition | undefined =>
  ASSISTED_ACTIONS.find((definition) => definition.kind === kind)

/** Public action metadata only: no player state or private payment options. */
export const resourceCostOf = (action: string): readonly (string | null)[] | undefined =>
  ASSISTED_ACTIONS.find((definition) => definition.kind === action)?.cost

/** How a record is named in the public list and in an undo request. */
const labelOfRecord = (record: AssistedActionRecord): string => {
  const definition = definitionOf(record.kind)
  return definition?.labelOf?.(record) ?? definition?.label ?? record.kind
}


// ---------------------------------------------------------------------------
// Availability and the projection
// ---------------------------------------------------------------------------

/** Whether `kind` can be pressed by `playerId` right now, and why not when it cannot. */
export function assistedAvailability(
  state: GameState,
  playerId: string,
  kind: AssistedActionKind,
): AssistedAvailability {
  return (
    definitionOf(kind)?.availability(state, playerId) ??
    blocked('unavailable', 'Unknown action.')
  )
}

/**
 * The viewer's own button state, one entry per registered action. Meant for the
 * viewer's own `you` only: it depends on their hand and on which resource tokens
 * they hold.
 */
export function availableActionsFor(state: GameState, playerId: string): readonly AvailableAction[] {
  if (playerOf(state, playerId) === undefined) return []
  return ASSISTED_ACTIONS.filter((definition) => definition.button).map((definition) => ({
    action: definition.kind,
    label: definition.label,
    phase: definition.phase,
    group: definition.group,
    ...(definition.buttonText === undefined ? {} : { buttonText: definition.buttonText }),
    ...(definition.techName === null ? {} : { techName: definition.techName }),
    ...(definition.cost === undefined ? {} : {
      payment: {
        cost: definition.cost,
        options: resourcePaymentOptions(state, playerId, definition.cost)
          .filter((option) => definition.itemPaymentsOnly !== true || (option.choice.kind !== 'piece' && option.usesPiece !== true)),
      },
    }),
    repeatable: definition.strictOnce !== true,
    ...definition.availability(state, playerId),
  }))
}

/**
 * What everyone may read of the actions performed: who, when, the public line. No
 * effect. A choice of reward is left out: it is the answer to an advance that is
 * listed, and its line is not a target for an undo.
 */
export function publicAssistedActions(state: GameState): readonly PublicAssistedAction[] {
  return state.assistedActions.filter((record) => record.kind !== 'chooseReward').map((record) => ({
    id: record.id,
    kind: record.kind,
    label: labelOfRecord(record),
    playerId: record.playerId,
    username: playerOf(state, record.playerId)?.username ?? '',
    turnNumber: record.turnNumber,
    phase: record.phase,
    status: record.status,
    text: state.log.find((entry) => entry.id === record.logId)?.publicLog ?? '',
    logId: record.logId,
    ...(record.confirmedRepeat === true ? { confirmedRepeat: true } : {}),
  }))
}

// ---------------------------------------------------------------------------
// Performing
// ---------------------------------------------------------------------------

export interface PerformAssistedActionInput {
  readonly playerId: string
  readonly action: AssistedActionKind
  /** Chosen by the client and kept until the request settles; makes a retry harmless. */
  readonly requestId: string
  /** ISO timestamp for the log and the board history. The engine itself stays pure. */
  readonly at?: string
  /** What `chooseReward` needs (which reward and which card) or `build` needs (which city, item and square). Other actions take none. */
  readonly payload?: AssistedPayload
  /**
   * The player answered yes to "you have already used this, use it again?" for a card, or to "this city
   * has already acted this turn, act again?" for a build, a Building Program, a devote or a harvest. It
   * lifts exactly that one refusal, `used`; every other refusal stands.
   */
  readonly confirmedRepeat?: boolean
}

/**
 * Performs one assisted action, atomically: either every change is made or none
 * is. A `requestId` that is already recorded returns the state as it is, so a
 * retry, a refresh or a second tab cannot do it twice. A new `requestId` for an
 * action that is out of uses is refused with `status: 'used'`.
 */
export function performAssistedAction(
  state: GameState,
  input: PerformAssistedActionInput,
  /** The saved game Communism goes back to when it moves figures back (see `communismRewindRevision`). */
  baseline?: GameState,
): Result<GameState, EngineError> {
  const definition = definitionOf(input.action)
  if (definition === undefined) {
    return err(rejected(String(input.action), blocked('unavailable', 'Unknown action.')))
  }
  const player = playerOf(state, input.playerId)
  if (player === undefined) return err({ kind: 'NO_ACCESS', playerId: input.playerId })
  if (input.requestId.trim() === '') {
    return err(rejected(input.action, blocked('unavailable', 'A request id is required.')))
  }

  const existing = state.assistedActions.find((record) => record.id === input.requestId)
  if (existing !== undefined) {
    if (existing.playerId === input.playerId && existing.kind === input.action) return ok(state)
    return err(rejected(input.action, blocked('unavailable', 'This request id was already used.')))
  }

  if (input.payload?.payments !== undefined) {
    const checked = parseResourcePayments(input.payload.payments, definition.cost)
    if (!checked.ok) return err(rejected(input.action, blocked('unavailable', checked.error)))
  }

  const availability = definition.availability(state, input.playerId)
  // Some Great Persons and culture cards allow a second use and are not built, so
  // the player may override `used` and nothing else. The reducers re-check the
  // rest (resource, capacity, cost) when they apply.
  const repeat =
    availability.status === 'used' && input.confirmedRepeat === true && definition.strictOnce !== true
  if (availability.status !== 'ready' && !repeat) return err(rejected(input.action, availability))

  const applied = definition.apply(state, player, {
    requestId: input.requestId,
    at: input.at,
    payload: input.payload,
    confirmedRepeat: repeat,
    confirmedAnotherCityAction: input.confirmedRepeat === true,
    baseline,
  })
  if (!applied.ok) return applied

  const status = turnStatus(state)
  const effect = applied.value.effect
  const cityAction = cityActionOf({ kind: input.action, effect })
  // Harvesting a square again is what a card's extra action allows, so it uses the card even where another allowance would do
  const lovelaceCreditId =
    cityAction === undefined
      ? undefined
      : effect.kind === 'harvest' && effect.again === true
        ? extraActionCardFor(state, player, cityAction.cityPieceId)?.id
        : extraCityActionFor(state, player, cityAction.cityPieceId, cityAction.label)?.creditId
  const record: AssistedActionRecord = {
    kingAtAction: availableKingId(state, player),
    kingFaceupAtAction: holdsFaceupKing(state, player),
    beforeRevision: state.rev,
    selectedInputs: input.payload,
    id: input.requestId,
    kind: input.action,
    playerId: input.playerId,
    turnNumber: status.currentTurn,
    // A reward can be chosen after City Management has closed, and an upgrade is done in whatever phase the tech was learned in; every other action needs it open
    phase: definition.phase === 'ANY' ? openPhaseOf(status, input.playerId) : definition.phase,
    usageKey:
      effect.kind === 'build' && 'free' in effect && effect.free === true
        ? EGYPT_FREE_BUILD_KEY
        : effect.kind === 'build' && effect.engineering !== undefined
          ? ENGINEERING_KEY
          : definition.usageKey,
    at: input.at ?? null,
    logId: applied.value.logId,
    status: 'applied',
    effect,
    ...(lovelaceCreditId === undefined ? {} : { lovelaceCreditId }),
    ...(repeat ? { confirmedRepeat: true } : {}),
  }
  return ok({ ...applied.value.state, assistedActions: [...applied.value.state.assistedActions, record] })
}

/** The phase the player is working on, for the record of an action that does not need City Management. */
const openPhaseOf = (status: ReturnType<typeof turnStatus>, playerId: string): TurnPhase =>
  status.players.find((candidate) => candidate.playerId === playerId)?.phase ?? 'CM'

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

/** The record an assisted log line reports, if it has one. */
export function assistedRecordOf(
  state: GameState,
  entry: GameLogEntry,
): AssistedActionRecord | undefined {
  if (entry.assistedActionId === undefined) return undefined
  return state.assistedActions.find((record) => record.id === entry.assistedActionId)
}

/** How an undo request or vote names the action: public, the same as its own line. */
export function assistedSubject(state: GameState, record: AssistedActionRecord): string {
  const label = labelOfRecord(record)
  return `${label} used by ${playerOf(state, record.playerId)?.username ?? 'a player'}`
}

/**
 * Runs the reversal once the undo vote has passed: the stats, the exact token,
 * the usage key, the record marked `undone`, and a new public line saying what
 * was reversed. The original line stays. An action already undone is refused.
 */
export function reverseAssistedAction(
  state: GameState,
  recordId: string,
  at?: string,
  removedByHand = false,
  withItsBuild = false,
): Result<GameState, EngineError> {
  const record = state.assistedActions.find((candidate) => candidate.id === recordId)
  const killed = record?.status === 'applied' ? builtArmyUndoBlock(state, record) : undefined
  if (record !== undefined && killed !== undefined) return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId: record.logId, reason: killed })
  const reversed = reverseRecord(state, recordId, at, removedByHand, withItsBuild)
  return record === undefined || !reversed.ok ? reversed : ok(callOffBuiltBattle(state, reversed.value, record))
}

function reverseRecord(
  state: GameState,
  recordId: string,
  at?: string,
  removedByHand = false,
  /** The undo of the build that played this card or boost with it, which takes it back as the last step of its own. */
  withItsBuild = false,
): Result<GameState, EngineError> {
  const record = state.assistedActions.find((candidate) => candidate.id === recordId)
  if (record === undefined) return err({ kind: 'NOTHING_TO_UNDO', logId: recordId })
  if (record.status === 'undone') {
    return err({ kind: 'ASSISTED_ACTION_ALREADY_UNDONE', logId: record.logId })
  }
  if (record.status === 'superseded') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
  if (record.status === 'cancelled') {
    return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId: record.logId, reason: 'That action was cancelled with Mark Twain, so it cannot be undone.' })
  }
  const definition = definitionOf(record.kind)
  const player = playerOf(state, record.playerId)
  if (definition === undefined) return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
  if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId: record.playerId })
  // A card or boost played with a build is part of that build: taken back alone it would leave the build paid for hammers it no longer has
  if (!withItsBuild) {
    const holder = state.assistedActions.find(
      (other) => other.status === 'applied' && other.effect.kind === 'build' && other.effect.embedded?.includes(record.id) === true,
    )
    if (holder !== undefined) {
      return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId: record.logId, reason: 'This was played as part of a build. Undo the build instead, which takes it back too.' })
    }
  }

  const reversed = definition.reverse(state, player, record, at ?? null, removedByHand)
  if (!reversed.ok) return reversed

  const current = playerOf(reversed.value.state, record.playerId) ?? player
  const marked: GameState = {
    ...reversed.value.state,
    assistedActions: reversed.value.state.assistedActions.map((candidate) =>
      candidate.id === record.id ? { ...candidate, status: 'undone' as const } : candidate,
    ),
  }
  // A confirmed repeat shares the first use's key, so the key is freed only when no
  // other applied record of this player and turn still holds it. A resource ability that
  // was cancelled still holds it: it counts as used this turn.
  const stillHeld = marked.assistedActions.some(
    (candidate) =>
      (candidate.status === 'applied' || (candidate.status === 'cancelled' && resourceAbilityOf(candidate) !== undefined)) &&
      candidate.playerId === record.playerId &&
      candidate.turnNumber === record.turnNumber &&
      candidate.usageKey === record.usageKey,
  )
  const freed =
    record.usageKey === null || stillHeld
      ? marked
      : freeTurnAction(marked, current, record.turnNumber, record.usageKey)
  const logged = appendLog(freed, {
    username: 'System',
    // The original line stays; a piece taken off by hand adds this one, so the log shows what happened to it
    publicLog: `System: ${reversed.value.text}${removedByHand ? '. It was removed before End turn.' : ''}`,
    createdAt: at ?? null,
  })
  // The board changes the reversal made were recorded before this line existed:
  // count the line in, so stepping through the history shows them with it (the
  // same as the start player line in `actions/board.ts`).
  const firstNew = state.board.history.length
  const counted: GameState =
    logged.board.history.length === firstNew
      ? logged
      : {
          ...logged,
          board: {
            ...logged.board,
            history: logged.board.history.map((entry, index) =>
              index < firstNew ? entry : { ...entry, logLength: logged.log.length },
            ),
          },
        }
  // A wonder build that put its drawn card back in the deck: the board Undo must not bring the
  // drawn piece back while its card is in the deck, or the next draw would make a second one
  const effect = record.effect
  if (effect.kind === 'build' && 'drawn' in effect && effect.drawn !== undefined) {
    return ok({ ...counted, board: { ...counted.board, redo: [], undoFloor: counted.board.history.length } })
  }
  // Galileo's (and Cousteau's, and Giannini's free building's) undo wrote the reverse moves itself. Keep the board Undo from walking past them into
  // the forward moves, which would teleport the already-restored figures to the destination again.
  if (
    // A free culture advance another action holds (the Romans' wonder and city, the Arabs' coin, Mother Teresa, Sydney
    // Opera House, a conquest) was taken back by moving the leader marker, and a Great Person marker it placed was
    // removed: the board Undo must not move the marker forward again with the price refunded and the cards back in the deck.
    // The same goes for the plain Advance button (#369): its vote-undo moved the marker back too
    advanceEffectOf(record) !== undefined ||
    // A Zulu city explored huts: the reversal moved the tokens back to their squares and the cards back to the deck
    (effect.kind === 'foundCity' && effect.huts !== undefined && effect.huts.length > 0) ||
    // The city-states it took stand again: the board Undo must not take them off without the culture
    (effect.kind === 'foundCity' && (effect.cityState !== null || effect.disbanded !== undefined)) ||
    effect.kind === 'steamPower' ||
    (effect.kind === 'playCard' &&
      (effect.galileo !== undefined || effect.cardMove !== undefined || effect.harbors !== undefined || effect.disaster !== undefined || effect.encampment !== undefined || effect.defection !== undefined || effect.sabotage !== undefined ||
        // A coin marker the card took off an area came back by the vote, and the Sheet with it: the board Undo must not take it off again
        effect.coinDiscard?.some((taken) => taken.piece !== undefined) === true ||
        // The coin A Gift from Afar gave was taken off the recipient's area by the vote: the board Undo must not put it back
        effect.gift !== undefined)) ||
    // An ability paid with A Gift from Afar: the same, for the coin its payment gave
    resourceAbilityOf(record)?.some((spent) => spent.kind === 'card' && spent.gift !== undefined) === true ||
    effect.kind === 'gianniniBuild' ||
    effect.kind === 'wonderWalls' ||
    effect.kind === 'wonderFigure' ||
    // The vote put Mysticism's coin marker or the Teacher hut's token back: the board Undo must not take it off again
    (effect.kind === 'mysticism' && effect.marker !== undefined) ||
    (effect.kind === 'sotGrant' && effect.tokenPiece !== undefined) ||
    (effect.kind === 'atomicTheory' && effect.mode === 'nuke') ||
    effect.kind === 'agriculture' ||
    (effect.kind === 'monarchy' && effect.wonder !== undefined) ||
    (effect.kind === 'philosophy' && effect.marker !== null) ||
    // The Ark moved the leader marker back, and the School of Confucius took its Great Person marker off
    record.kind === 'relic:ark' ||
    (effect.kind === 'relicGreatPerson' && effect.marker !== null) ||
    // The great person the Americans drew in setup took a marker the same way
    (effect.kind === 'setupGreatPerson' && effect.marker !== null) ||
    (effect.kind === 'gunpowder' && (effect.wonder !== undefined || effect.building !== undefined)) ||
    (effect.kind === 'combustion' && (effect.building !== undefined || effect.unwalled !== undefined))
  ) {
    return ok({ ...counted, board: { ...counted.board, redo: [], undoFloor: counted.board.history.length } })
  }
  return ok(counted)
}

/**
 * The applied build or Building Program start that put this piece on the board, while
 * its City Management is still open: the owner has not pressed End turn for that phase.
 * Only the owner's own piece counts. `undefined` for any other piece.
 */
function openBuildOf(state: GameState, playerId: string, pieceId: string): AssistedActionRecord | undefined {
  const currentTurn = turnStatus(state).currentTurn
  // The newest first: a wonder keeps its piece id from one build to the next
  return [...state.assistedActions].reverse().find((record) => {
    if (record.status !== 'applied' || record.playerId !== playerId) return false
    const effect = record.effect
    const placedHere =
      (effect.kind === 'build' && 'pieceId' in effect && effect.pieceId === pieceId) ||
      (effect.kind === 'startBuildingProgram' && effect.pieceId === pieceId)
    if (!placedHere) return false
    // Only the turn that is being played: a phase unmarked in an older turn does not reopen its builds
    if (record.turnNumber !== currentTurn) return false
    const turn = playerOf(state, playerId)?.playerTurns.find((candidate) => candidate.turnNumber === record.turnNumber)
    return turn?.done?.[record.phase] !== true
  })
}

/**
 * The owner takes a piece that a build put on the board off it again, before pressing
 * End turn for City Management: the whole build is taken back, as an undo vote would, so
 * the trade comes back and a used Building Program marker is put back, and a new System
 * line says so. The line that reported the build stays. The piece may have been moved
 * since; it is taken off wherever it is.
 *
 * `undefined` when the piece is not a build's piece, when it is not the owner who removes
 * it, when End turn has been pressed for that turn's City Management, or when the wonder
 * drawn into the market after a wonder is no longer there, or when a Great Person the build held
 * in reserve has been placed somewhere else since: the caller then removes it as any other
 * piece, and from then on it is a plain removal. A unit places nothing and is never
 * taken back this way. After a take-back the board Undo cannot go back
 * past it (`undoFloor`, as after taking back a civilization reveal), so it cannot restore the
 * piece alone.
 */
export function takeBackOpenBuild(
  state: GameState,
  input: { readonly playerId: string; readonly pieceId: string; readonly at?: string },
): Result<GameState, EngineError> | undefined {
  const record = openBuildOf(state, input.playerId, input.pieceId)
  if (record === undefined) return undefined
  // The wonder drawn after this one has been taken, so this one cannot go back with it: the
  // piece is removed as any other, which is what the player asked for
  if (record.effect.kind === 'build' && 'drawn' in record.effect && drawnWonderGone(state, record.effect.drawn) !== undefined) {
    return undefined
  }
  // A Great Person this build held in reserve has been placed somewhere else since, so it cannot go back
  // with the build: the piece is removed as any other, which is what the player asked for
  if (record.effect.kind === 'build' && 'reserved' in record.effect && reservedUndoBlock(state, record.playerId, record.effect) !== undefined) {
    return undefined
  }
  // The Romans' free advance for this wonder cannot be taken back (the marker has moved on, a Great Person marker it placed has
  // left the player's area, or a reward card is gone): the piece is removed as any other. The advance is reversed on a copy of the
  // game, exactly as the take-back below will, so its every refusal is met here and none comes up after the build is half undone.
  if (record.effect.kind === 'build' && 'advance' in record.effect && record.effect.advance !== undefined && record.effect.advance !== null) {
    const holder = playerOf(state, record.playerId)
    if (holder === undefined || !reverseAdvanceEffect(state, holder, record, record.effect.advance, input.at ?? null).ok) return undefined
  }
  // An army that has fought is not refunded: it is removed as any other
  if (builtArmyFoughtBlock(state, record) !== undefined) return undefined
  // Military Tradition gave a free unit for this army: the army is removed as any other, and the unit stays
  if (militaryTraditionUndoBlock(state, record) !== undefined) return undefined
  // Engineering's second build stands on this one: it cannot go back alone, so the piece is removed as any other
  if (engineeringSecondOf(state, record) !== undefined) return undefined
  const reversed = reverseAssistedAction(state, record.id, input.at, true)
  // A We Love card or tech boost played with the build cannot come back (the card has left the discard pile, say): the piece is removed as any other
  if (!reversed.ok && record.effect.kind === 'build' && record.effect.embedded !== undefined && record.effect.embedded.length > 0) return undefined
  if (!reversed.ok) return reversed

  // A vote that was asked on the build's line is answered by this: close it, or it would
  // stay on every player's list of votes waiting and no vote could ever pass.
  const next = reversed.value
  const asked = next.log.find((entry) => entry.id === record.logId)
  const closed =
    asked === undefined || asked.undo === null || asked.undo.done
      ? next
      : {
          ...next,
          log: next.log.map((entry) =>
            entry.id === asked.id && entry.undo !== null ? { ...entry, undo: { ...entry.undo, done: true } } : entry,
          ),
        }
  // The board Undo must not bring the piece back while the build stays undone and the trade
  // refunded: nothing made before this may be reverted by it, and Redo is cleared
  return ok({ ...closed, board: { ...closed.board, redo: [], undoFloor: closed.board.history.length } })
}
