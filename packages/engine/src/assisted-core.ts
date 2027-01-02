/**
 * What every assisted action shares: the definition type, the availability
 * vocabulary, and the helpers that write a turn's usage keys. Split out of
 * `assisted.ts` so the action files (`assisted.ts`, `assisted-cards.ts` and the
 * Start of Turn files) can use them without importing each other in a circle.
 *
 * Like `assisted.ts`, this file imports only types from `state.ts` and nothing
 * from the board actions, so it is safe inside the `state.ts` import cycle that
 * `assisted.ts` documents. Keep it that way.
 */

import { boardAreas, findBoardAsset, indexUnderFigures, locationOf, remainingBoardAssetCount, supplyPoolOf, supplyPieces, whiteFigureCivilization } from './board.js'
import type { BoardAsset, BoardPiece } from './board.js'
import type { BuildPayload } from './build-options.js'
import type { CultureLevel } from './culture-track.js'
import type { EngineError } from './errors.js'
import type { Government } from './government.js'
import { nextId } from './random.js'
import type { Result } from './result.js'
import type { ResourcePaymentChoice } from './assisted-resources.js'
import type { SheetName } from './sheet-name.js'
import type {
  AssistedActionKind,
  AssistedActionRecord,
  AssistedEffect,
  AssistedStatus,
  GameState,
  InvestmentCard,
  Playerhand,
  PlayerStats,
  SpentResource,
} from './state.js'
import { capitalOf } from './sot.js'
import { publicTurn, publicTurnKey, sameTurn, turnStatus } from './turn.js'
import type { PlayerTurn, TurnPhase } from './turn.js'

export const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`
export const ROMAN = ['', 'I', 'II', 'III'] as const

export const levelSheet = (level: CultureLevel): SheetName =>
  level === 1 ? 'CULTURE_1' : level === 2 ? 'CULTURE_2' : 'CULTURE_3'

// These two read the player list directly, so this module does not need the
// value exports of `state.ts`, which in turn builds the projection from here.
export const playerOf = (state: GameState, playerId: string): Playerhand | undefined =>
  state.players.find((player) => player.playerId === playerId)

/** The civilization whose Great Persons give free units (`assisted-aztecs.ts`), and how many each one gives. */
export const AZTEC_CIVILIZATION = 'Aztecs'
export const AZTEC_UNIT_CREDITS = 2

/** The free-unit credits a player holds (server only, never projected). */
export const aztecCreditsOf = (state: GameState, playerId: string): number => state.aztecFreeUnits?.[playerId] ?? 0

/** The state with the player's credits set, never below 0. */
export const withAztecCredits = (state: GameState, playerId: string, credits: number): GameState => ({
  ...state,
  aztecFreeUnits: { ...state.aztecFreeUnits, [playerId]: Math.max(0, credits) },
})

export const withPlayerHand = (state: GameState, player: Playerhand): GameState => ({
  ...state,
  players: state.players.map((existing) =>
    existing.playerId === player.playerId ? player : existing,
  ),
})

/** Why an action cannot be pressed: every status except `ready`. */
export interface BlockedAvailability {
  readonly status: Exclude<AssistedStatus, 'ready'>
  readonly reason: string
}

/** Whether an action can be pressed now. A union, so `status !== 'ready'` narrows to the reason it is blocked. */
export type AssistedAvailability = (
  | { readonly status: 'ready'; readonly reason: string; readonly warning?: string }
  | BlockedAvailability
) & { readonly anyPlayersMovement?: boolean }

export const READY: AssistedAvailability = { status: 'ready', reason: 'Ready to use.' }

export const blocked = (
  status: BlockedAvailability['status'],
  reason: string,
): BlockedAvailability => ({
  status,
  reason,
})

// ---------------------------------------------------------------------------
// City Management, the shared predicate
// ---------------------------------------------------------------------------

/**
 * The player's turn record while their City Management phase is open: Start of
 * Turn and Trade are done, City Management, Movement and Research are not.
 * `undefined` otherwise. `purchaseCoin` and every action that works "during City
 * Management" use this, so they cannot disagree about when that is.
 */
export function openCityManagementTurn(
  state: GameState,
  player: Playerhand,
): PlayerTurn | undefined {
  const turnNumber = turnStatus(state).currentTurn
  const turn = player.playerTurns.find((candidate) => candidate.turnNumber === turnNumber)
  if (
    turn === undefined ||
    !turn.done.SOT ||
    !turn.done.TRADE ||
    turn.done.CM ||
    turn.done.MOVEMENT ||
    turn.done.RESEARCH
  ) {
    return undefined
  }
  return turn
}

/**
 * Writes a usage key on the turn, on the player's own record and on the public
 * copy, together with the new stats. One place, so retries and phase re-marking
 * see the same thing.
 */
export function useTurnAction(
  state: GameState,
  player: Playerhand,
  turn: PlayerTurn,
  usageKey: string,
  stats: PlayerStats,
): GameState {
  // A confirmed repeat finds the key already there: it is never written twice, so
  // one undo of the key's last holder frees it (see `reverseAssistedAction`).
  const updatedTurn = turn.usedActions.includes(usageKey)
    ? turn
    : { ...turn, usedActions: [...turn.usedActions, usageKey] }
  // The record does not exist yet in a Start of Turn before the player wrote or marked anything
  const known = player.playerTurns.some((candidate) => sameTurn(candidate, updatedTurn))
  const playerTurns = known
    ? player.playerTurns.map((candidate) => (sameTurn(candidate, updatedTurn) ? updatedTurn : candidate))
    : [...player.playerTurns, updatedTurn]
  return {
    ...withPlayerHand(state, { ...player, playerTurns, stats }),
    publicTurns: { ...state.publicTurns, [publicTurnKey(updatedTurn)]: publicTurn(updatedTurn) },
  }
}

/** The inverse of {@link useTurnAction}'s usage key: frees the use on that turn. */
export function freeTurnAction(
  state: GameState,
  player: Playerhand,
  turnNumber: number,
  usageKey: string,
): GameState {
  const turn = player.playerTurns.find((candidate) => candidate.turnNumber === turnNumber)
  if (turn === undefined) return state
  const at = turn.usedActions.indexOf(usageKey)
  if (at === -1) return state
  const updatedTurn = {
    ...turn,
    usedActions: turn.usedActions.filter((_, index) => index !== at),
  }
  const playerTurns = player.playerTurns.map((candidate) =>
    sameTurn(candidate, updatedTurn) ? updatedTurn : candidate,
  )
  return {
    ...withPlayerHand(state, { ...player, playerTurns }),
    publicTurns: { ...state.publicTurns, [publicTurnKey(updatedTurn)]: publicTurn(updatedTurn) },
  }
}

export interface Applied {
  readonly state: GameState
  readonly effect: AssistedEffect
  /** The public line the action wrote, the last one in the log. */
  readonly logId: string
}

export interface Reversed {
  readonly state: GameState
  /** The public sentence for the new log line. */
  readonly text: string
}

/** What `chooseReward` carries: which pending reward and which of its cards to keep. */
export interface ChooseRewardPayload {
  readonly rewardId: string
  readonly itemId: string
}

/** What `startBuildingProgram` carries: the city whose centre gets the marker. */
export interface StartBuildingProgramPayload {
  readonly cityPieceId: string
}

/**
 * What `devoteToTheArts` carries: the city, the scouts whose squares are sent to it, and
 * optionally the culture the player typed instead of the estimate.
 */
export interface DevoteToTheArtsPayload {
  readonly cityPieceId: string
  readonly scoutPieceIds?: readonly string[]
  readonly culture?: number
  /** Charles Darwin: turn all of the city's culture into trade. */
  readonly darwin?: boolean
}

/** What `harvest` carries: the city, the resource, and the scout when the resource is under one rather than in the outskirts. */
export interface HarvestPayload {
  readonly cityPieceId: string
  readonly resource: string
  readonly scoutPieceId?: string
}

/**
 * What `upgradeBuildings` carries: the asset id of one basic building to flip
 * (`buildings/granary`), or nothing to flip every family that can be flipped.
 */
export interface UpgradeBuildingsPayload {
  readonly family?: string
}

/**
 * What `playCard` carries: the card, the players it names (a card that names every
 * other player ignores them) and the resource it is played as, when it has one.
 */
export interface CardSquare {
  readonly column: number
  readonly row: number
}

export interface PlayCardPayload {
  readonly itemId: string
  readonly targets: readonly string[]
  /** The owners of the United Nations among the targets whom the player has asked and who agreed to a culture event against them. */
  readonly consents?: readonly string[]
  readonly resource?: string
  /** Mother Teresa: the coin counter to give from. */
  readonly coinSource?: string
  /** Albert Einstein: what to spend, and how much of it, to gain the same amount of the other. */
  readonly convert?: { readonly from: 'trade' | 'culture'; readonly amount: number }
  /** Jacques Cousteau: the squares of the Harbors to build, up to 3, each in the outskirts of the named city. */
  readonly harbors?: readonly { readonly cityPieceId: string; readonly column: number; readonly row: number }[]
  /** Frida Kahlo: the ids of the culture cards in the player's own hand to discard before drawing back up. None is allowed. */
  readonly discard?: readonly string[]
  /** Gustavus Adolphus: the unit sheet for each unit of the battle force, as many as it has. */
  readonly units?: readonly string[]
  /** Nikola Tesla: the name of the tech, added to the pyramid in this Research, to place one level lower. */
  readonly tech?: string
  /** Marie Curie: the resource to spend instead of Uranium on the next resource ability. */
  readonly substitute?: string
  /** We Love the Despot, Queen and President Day: the city piece that produces the extra hammers. Not `cityPieceId`: other payloads are told apart by that key. */
  readonly hammerCityId?: string
  /** Counterfeiters, Depression and Bank Scandal: for each target with coin tokens on more than one counter, the counter that loses a coin. */
  readonly coinPicks?: readonly { readonly targetId: string; readonly source: string }[]
  /** Drought, Deforestation and Flooding: the map square for the disaster token. */
  readonly disasterSquare?: CardSquare
  /** Defection, Mass Defection and Wholesale Defection: the map square to strike and the figures in it to kill. */
  readonly defection?: { readonly column: number; readonly row: number; readonly pieceIds: readonly string[] }
  /** Roaming Horde: the map square, the owner and the kind (army or city) that the barbarians attack. */
  readonly horde?: { readonly column: number; readonly row: number; readonly ownerId: string; readonly kind: 'army' | 'city' }
  /** Sabotage, Catastrophe and Disaster: the buildings of other players to destroy, wherever they stand. */
  readonly sabotage?: { readonly pieceIds: readonly string[] }
  /** Migrants, Colonists and Immigrants in City Management: each policy to switch and the policy it becomes (its reverse side or a card not in use). */
  readonly policySwitches?: readonly { readonly from: string; readonly to: string }[]
  /** The map square whose figures move (Galileo and the movement culture cards). */
  readonly from?: CardSquare
  /** The empty square they move to. */
  readonly to?: CardSquare
  /**
   * Migrants, Colonists, Immigrants, Disoriented, Lost and Out of Position: the squares the figures enter, in order,
   * excluding `from` and ending on `to`, one cardinal step at a time. Each is checked like a square of ordinary travel
   * and the route's own length must fit the card. Absent: the shortest legal route is used.
   */
  readonly route?: readonly CardSquare[]
  /** A one-figure movement card: the chosen figure when the source square holds several. */
  readonly figureId?: string
  /** Hannibal: any or all of the figures in the source square. */
  readonly figureIds?: readonly string[]
}

/**
 * What an action may carry: `chooseReward` takes the reward and card, `build` takes
 * the city, item and square, `startBuildingProgram` the city, `upgradeBuildings`
 * an optional family and `playCard` the card, who it names and its resource.
 */
/** What `switchGovernment` carries: the government to become, or `Anarchy`. */
export interface GovernmentPayload {
  readonly government: Government
}

/** What `invest` carries: the coin counter the coin comes from, and the card that gets the marker. */
export interface InvestPayload {
  readonly source: string
  readonly card: InvestmentCard
}

/** What `gianniniBuild` carries: the city, the building and the empty square for A. P. Giannini's free building. */
export interface GianniniBuildPayload {
  readonly cityPieceId: string
  readonly assetId: string
  readonly column: number
  readonly row: number
}

/** What `hangingGardensFigure` carries: which figure goes on the wonder's square. */
export interface WonderFigurePayload {
  readonly figure: 'army' | 'scout'
}

/** What `notreDameResearch` carries: the second tech. */
export interface NotreDamePayload {
  readonly techName: string
}

/** What `communism` carries: the square whose figures may not leave this turn. */
export interface CommunismPayload {
  readonly square: CardSquare
}

/** What `combustion` carries: the army figure that acts; the square, and the building or walls, follow from it. */
export interface CombustionPayload {
  readonly pieceId: string
}

/**
 * What `gunpowder` carries: the two resource tokens to pay, by name, in the player's own choice, and what it does: `obsolete`
 * the ancient or medieval wonder `wonderPieceId`, or `destroy` the building `buildingPieceId`.
 */
export interface GunpowderPayload {
  readonly resources: readonly string[]
  readonly mode: 'obsolete' | 'destroy'
  readonly wonderPieceId?: string
  readonly buildingPieceId?: string
}

/** What Pottery and Philosophy carry, as Gunpowder does: the resource tokens to pay, by name (2 and 3). Education carries nothing. */
export interface ResourcesPayload {
  readonly resources: readonly string[]
}

/** What Animal Husbandry, Construction, Banking and Plastics carry: the city that produces more this turn. */
export interface ProductionBoostPayload {
  readonly cityPieceId: string
}

/** What Friendly Workers carries (#421): the city that produces more this turn, and which village item of that name to use (the first when absent). */
export interface FriendlyWorkersPayload {
  readonly cityPieceId: string
  readonly itemId?: string
}

/** What Horseback Riding, Writing, Civil Service and Mass Media carry: the other player, and for a cancel what is cancelled, as free text. */
export interface TargetPlayerPayload {
  readonly targetId: string
  readonly note?: string
}

/** What Mysticism carries: the opponent and the coin counter (`CoinSourceKey`) one coin token is taken from. */
export interface MysticismPayload {
  readonly targetId: string
  readonly source: string
}

/** What Monarchy carries: `obsolete` the ancient wonder to disable (`wonderPieceId`); `kill` the other player whose hand loses a unit card (`targetId`). */
export interface MonarchyPayload {
  readonly mode: 'obsolete' | 'kill'
  readonly targetId?: string
  readonly wonderPieceId?: string
}

/** What Metalworking carries: the arena unit (`ArenaUnit.id`) of the player's own that gets +3 attack. */
export interface ArenaUnitPayload {
  readonly arenaUnitId: string
}

/** What Atomic Theory carries: `extraActions`, or `nuke` with the city (`cityPieceId`) to destroy. */
export interface AtomicTheoryPayload {
  readonly mode: 'extraActions' | 'nuke'
  readonly cityPieceId?: string
}

/** What Agriculture carries: the side of the capital the second city square lies on. */
export interface AgriculturePayload {
  readonly direction: 'north' | 'west' | 'east' | 'south'
  readonly figureTarget?: CardSquare
}

/** What `steamPower` carries: the square whose figures move, and the water square they move to. */
export interface SteamPowerPayload {
  readonly from: CardSquare
  readonly to: CardSquare
}

/** What `feudalismHarvest` carries: the city whose outskirts are harvested, and the resource. */
export interface FeudalismHarvestPayload {
  readonly cityPieceId: string
  readonly resource: string
}

/** What Machu Picchu carries: the resource it takes from the market. */
export interface MarketResourcePayload {
  readonly marketResource: string
}

/** What `foundCity` carries: the figure that stands where the city goes. */
export interface FoundCityPayload {
  readonly figurePieceId: string
}

/** What `claimConquest` carries: the open offer, and whether the player takes its reward. */
export interface ClaimConquestPayload {
  readonly offerId: string
  readonly accept: boolean
}

/** What `claimBarbarian` carries: the open offer and the answer ('army', 'scout' or a unit type). */
export interface ClaimBarbarianPayload {
  readonly offerId: string
  readonly choice: string
}

/** What `assignScout` carries: the scout, and the city to send its square to (`null` stops it). */
export interface AssignScoutPayload {
  readonly scoutPieceId: string
  readonly cityPieceId: string | null
}

export type AssistedPayload = (
  | ChooseRewardPayload
  | BuildPayload
  | StartBuildingProgramPayload
  | DevoteToTheArtsPayload
  | HarvestPayload
  | UpgradeBuildingsPayload
  | PlayCardPayload
  | GovernmentPayload
  | InvestPayload
  | GianniniBuildPayload
  | WonderFigurePayload
  | NotreDamePayload
  | CommunismPayload
  | CombustionPayload
  | GunpowderPayload
  | ResourcesPayload
  | ProductionBoostPayload
  | FriendlyWorkersPayload
  | TargetPlayerPayload
  | MysticismPayload
  | MonarchyPayload
  | ArenaUnitPayload
  | AtomicTheoryPayload
  | AgriculturePayload
  | SteamPowerPayload
  | FeudalismHarvestPayload
  | MarketResourcePayload
  | FoundCityPayload
  | AssignScoutPayload
  | ClaimConquestPayload
  | ClaimBarbarianPayload
  | { readonly payments?: readonly ResourcePaymentChoice[] }
) & { readonly payments?: readonly ResourcePaymentChoice[] }

export interface ApplyContext {
  readonly requestId: string
  readonly at: string | undefined
  /** Only `chooseReward`, `build`, `startBuildingProgram`, `upgradeBuildings` and `playCard` read it, each its own shape; every other action ignores it. */
  readonly payload: AssistedPayload | undefined
  /**
   * True when the action was `used` this turn and the player confirmed using it
   * again. It pays and applies as a first use; only the log line says so.
   */
  readonly confirmedRepeat: boolean
  /**
   * The player answered yes to "this city has already acted this turn, act again?". Read only by the
   * four city actions, which refuse a second action of one city without it.
   */
  readonly confirmedAnotherCityAction: boolean
  /** The saved game an action that rewinds goes back to (Communism), loaded by the caller. */
  readonly baseline?: GameState | undefined
}

export type AssistedActionDefinition = {
  readonly kind: AssistedActionKind
  /** The tech card this action belongs to, as the tech dialog names it. `null` for an action that is not a card. */
  readonly techName: string | null
  readonly label: string
  /**
   * Whether it is an entry of `availableActions`, a button. `chooseReward` is
   * not: it answers a choice the viewer already has and carries a payload.
   */
  readonly button: boolean
  /**
   * How often it can be done. A key (the default for a card) is written on the
   * turn and allows it once per turn; `null`, as for the culture advance, means
   * repeatable: it is never `used`, and each press needs its own `requestId`.
   */
  readonly usageKey: string | null
  /** Only a token or card in the hand can pay it: a bare piece in the player area is not offered (the cancelling techs, which keep the paid item). */
  readonly itemPaymentsOnly?: boolean
  /**
   * The phase tab the action belongs to, and that must be open to press it. `'ANY'`
   * is for an action that is not bound to one phase (it works whenever the tech or
   * card allows); its record then keeps the phase the player is working on.
   */
  readonly phase: TurnPhase | 'ANY'
  /** The heading the action is listed under in its tab. */
  readonly group: string
  /** One payable slot per entry; `null` accepts any resource. Absent for non-resource actions. */
  readonly cost?: readonly (string | null)[]
  /** What the button says when "Use <label>" is not it ("Draw two level II events"). */
  readonly buttonText?: string
  /**
   * What an applied record is called in the public list and in an undo request, when
   * that is more than the action's label (a card played is called by its name).
   * Public, so it may name only what the log line already named.
   */
  readonly labelOf?: (record: AssistedActionRecord) => string
  /**
   * The rule allows it once and nothing grants another use (a government change, the
   * invested coin, a social policy, a wonder), so a player cannot override `used` by
   * confirming and the button is disabled instead.
   */
  readonly strictOnce?: boolean
  availability(state: GameState, playerId: string): AssistedAvailability
  apply(state: GameState, player: Playerhand, context: ApplyContext): Result<Applied, EngineError>
  /**
   * Takes the action back. `pieceMayHaveMoved` is set when the owner removes the
   * placed piece by hand: the piece is then wherever it was moved to, so a build
   * and a Building Program start do not insist that it is still on its square.
   */
  reverse(
    state: GameState,
    player: Playerhand,
    record: AssistedActionRecord,
    at: string | null,
    pieceMayHaveMoved?: boolean,
  ): Result<Reversed, EngineError>
}

export const rejected = (action: string, availability: BlockedAvailability): EngineError => ({
  kind: 'ASSISTED_ACTION_REJECTED',
  action,
  status: availability.status,
  reason: availability.reason,
})

/** The tech must be chosen, and revealed because a hidden one is private. */
export function techBlock(player: Playerhand, techName: string): BlockedAvailability | undefined {
  const tech = player.techsChosen.find((candidate) => candidate.name === techName)
  if (tech === undefined) return blocked('not-owned', `You do not have ${techName}.`)
  if (tech.hidden) return blocked('unavailable', `Reveal ${techName} before using it.`)
  return undefined
}

/**
 * Mass Media: "Your culture events cannot be canceled, regardless of other game effects." A sentence for the player when `target`
 * has the tech revealed, so a cancel aimed at one of their culture events is refused; `undefined` otherwise. A hidden tech is
 * private and does not count. A cancellation from the log of a recorded culture event is refused for every canceller
 * (`cancellationRefusal` in `twain.ts`), as is countering a cancellation made with their culture card (`cancellation.ts`);
 * the log-only card plays that always cancel a culture event (`CULTURE_EVENT_CANCELS`) refuse a named owner too.
 */
export function massMediaShield(target: Playerhand): string | undefined {
  return target.techsChosen.some((tech) => tech.name === 'Mass Media' && !tech.hidden)
    ? `${target.username} has Mass Media, so their culture events cannot be canceled. Nothing was spent.`
    : undefined
}

/** Added to the public line of a use the player confirmed after the card was used. */
export const REPEAT_NOTE = ' (used again, confirmed by the player)'

/** The reason for `used`: it still blocks a plain press, but the player can override it. */
export const usedReason = (label: string): string =>
  `${label} has already been used this turn. The rules allow it once per turn; you will be asked to confirm before using it again.`

export const PHASE_REASON = 'Only available during your open City Management phase.'

/** The cards drawn for a choice, which stay in the hand until one is kept: none of them is the player's yet. */
export const waitingCardIds = (player: Playerhand): ReadonlySet<string> =>
  new Set(player.pendingRewards.flatMap((reward) => reward.candidateIds))

export const lastLogId = (state: GameState): string => state.log.at(-1)?.id ?? ''

/**
 * Why a free tech cannot be taken back, or `undefined` when it can. A grant that a tech was learned with
 * stays on the player marked with that tech (`usedFor`): removing the tech frees it again, so the
 * refusal says what to do and it works.
 */
export function grantUndoBlock(player: Playerhand, grantId: string): string | undefined {
  const grant = player.techGrants.find((candidate) => candidate.id === grantId)
  if (grant === undefined) return 'The free tech this gave is no longer on your list, so it cannot be taken back.'
  return grant.usedFor === undefined
    ? undefined
    : `You learned ${grant.usedFor} with it. Remove ${grant.usedFor} first, then undo this.`
}

/**
 * Why a set of pieces cannot all be put back on the board for lack of supply, or `undefined`. A piece taken off the board freed
 * a place in its pool (the six Library, University and so on, the army or scout of a colour, a Great Person marker, a resource
 * token), and another player's build or placement may have used it since. The whole restoration is counted together, per pool,
 * against what the board holds now, so a refusal changes nothing. `placeBack` itself never refuses.
 */
export function restoreSupplyBlock(state: GameState, pieces: readonly BoardPiece[]): string | undefined {
  const pools = new Map<string, { readonly asset: BoardAsset; readonly ownerId: string | undefined; count: number }>()
  for (const piece of pieces) {
    const asset = findBoardAsset(piece.assetId)
    if (asset === undefined) continue
    // A white figure that names its owner is counted against their supply alone (`whiteFigureIsOf`)
    const ownerId = whiteFigureCivilization(asset.id) === undefined ? undefined : piece.ownerId ?? undefined
    const key = `${supplyPoolOf(asset)} ${ownerId ?? ''}`
    const found = pools.get(key)
    if (found === undefined) pools.set(key, { asset, ownerId, count: 1 })
    else found.count += 1
  }
  for (const { asset, ownerId, count } of pools.values()) {
    const supply = ownerId === undefined ? state.board.pieces : supplyPieces(state.board.pieces, ownerId)
    const remaining = remainingBoardAssetCount(asset, supply, state.numOfPlayers)
    if (remaining !== undefined && remaining < count) {
      return (
        `Putting back ${count === 1 ? 'the' : count} ${asset.label}${count === 1 ? '' : ' pieces'} would use more of the supply than is left ` +
        `(${remaining} left): another build or placement has used the freed place. Undo that first.`
      )
    }
  }
  return undefined
}

/**
 * Puts the exact piece back, same id and same place, as a board history entry
 * so the history bar and board replay see it. It lands on top of the stack, which
 * is what replaying a `place` change does. Not through `placePiece`: that would
 * make a new piece, snap it into the next free slot and refuse it when the
 * supply count is full, and an undo must not be refused halfway.
 */
export function placeBack(
  state: GameState,
  player: Playerhand,
  piece: BoardPiece,
  at: string | null,
): GameState {
  if (state.board.pieces.some((candidate) => candidate.id === piece.id)) return state
  const [id, rng] = nextId(state.rng)
  const areas = boardAreas(state.board, state.players)
  const index = indexUnderFigures(state.board.pieces, piece)
  return {
    ...state,
    rng,
    board: {
      ...state.board,
      pieces: index === undefined ? [...state.board.pieces, piece] : [...state.board.pieces.slice(0, index), piece, ...state.board.pieces.slice(index)],
      history: [
        ...state.board.history,
        {
          id,
          at,
          playerId: player.playerId,
          username: player.username,
          description: `${player.username} put back ${piece.label} at ${locationOf(state.board, areas, piece)}`,
          change: { kind: 'place', piece, onTop: true, ...(index === undefined ? {} : { index }) },
          logLength: state.log.length,
        },
      ],
      redo: [],
    },
  }
}

/** The assisted actions that are a city's action for the turn (base rules p. 15: build, devote to the arts or harvest; W&W p. 7: start a Building Program). */
export const CITY_ACTION_LABELS: Readonly<Partial<Record<AssistedActionKind, string>>> = {
  build: 'Build',
  startBuildingProgram: 'Start Building Program',
  devoteToTheArts: 'Devote to the Arts',
  harvest: 'Harvest',
}

export const LOVELACE_NAME = 'Ada Lovelace'
export const SUPPLY_DROP_NAME = 'Supply Drop'

/** One city action of the turn that is still in force: the city it counts against and what it is called. */
interface CityActionRecord {
  readonly cityPieceId: string
  readonly label: string
}

/** Jerry Garcia's devotion is the capital's action for the turn (the other cities may still act). */
const GARCIA_ACTION_LABEL = 'Devote to the Arts (Jerry Garcia)'

/** The city a record is an action of, with its name: a city action, or Jerry Garcia's play for the capital. */
export function cityActionOf(record: Pick<AssistedActionRecord, 'kind' | 'effect'>): CityActionRecord | undefined {
  const effect = record.effect
  if (effect.kind === 'playCard') {
    return effect.garcia === undefined ? undefined : { cityPieceId: effect.garcia.capitalPieceId, label: GARCIA_ACTION_LABEL }
  }
  const label = CITY_ACTION_LABELS[record.kind]
  if (label === undefined || !('cityPieceId' in effect) || effect.cityPieceId === null) return undefined
  return { cityPieceId: effect.cityPieceId, label }
}

/**
 * What a tech's resource ability paid, when the record is one: every ability of a tech that spends a resource token or
 * a culture card played as one. An ability that costs nothing (Bureaucracy, healing) is not a resource ability, and
 * neither is the legacy note of Writing, Civil Service or Mass Media (those cancel from the log now).
 */
export function resourceAbilityOf(record: Pick<AssistedActionRecord, 'effect'>): readonly SpentResource[] | undefined {
  const effect = record.effect
  const paid = ((): readonly SpentResource[] => {
    switch (effect.kind) {
      case 'productionBoost': case 'pottery': case 'philosophy': case 'education': case 'horsebackRiding':
      case 'mysticism': case 'gunpowder': case 'metalworking': case 'atomicTheory': case 'bureaucracy': case 'monarchy':
        return effect.spent
      // Chivalry, Currency and Metal Casting: one Incense for culture
      case 'communism': case 'techWounds': case 'steamPower': case 'chivalry': case 'currency': case 'metalCasting':
        return [effect.spent]
      case 'sotNote':
        return effect.spent === null ? [] : [effect.spent]
      default:
        return []
    }
  })()
  return paid.length === 0 ? undefined : paid
}

/** The player's city actions of the current turn that have not been undone, oldest first. */
function cityActionRecordsThisTurn(state: GameState, player: Playerhand, turn: number = turnStatus(state).currentTurn): readonly CityActionRecord[] {
  return state.assistedActions.flatMap((record) => {
    const action = cityActionOf(record)
    // Engineering's second build shares the first build's action: it is not an action of its own. Only a second build that Twain or
    // Writing cancelled after its first build was undone is still the city's action of the turn, as the cancelled action is
    const sharing = record.effect.kind === 'build' ? record.effect.engineering : undefined
    if (sharing !== undefined && !(record.status === 'cancelled' && state.assistedActions.find((other) => other.id === sharing.firstRecordId)?.status !== 'applied')) return []
    if (action === undefined || record.status === 'undone' || record.status === 'superseded' || record.playerId !== player.playerId || record.turnNumber !== turn) return []
    // A city action Mark Twain cancelled is still the city's action of the turn
    return [record.status === 'cancelled' ? { ...action, label: `${action.label} (cancelled by Mark Twain)` } : action]
  })
}

/** The usage key of Engineering: once per turn, written by the second build it splits the production for. */
export const ENGINEERING_KEY = 'card:Engineering'

/** The Egyptians' civilization name, and the usage key of their free build: once per turn, written by the build that used it. */
export const EGYPTIANS = 'Egyptians'
export const EGYPT_FREE_BUILD_KEY = 'civ:Egyptians:free-build'

/** Whether the Egyptians' free build is on offer now: their civilization, an open City Management phase and the key unused this turn. */
export function egyptFreeBuildOpen(state: GameState, player: Playerhand): boolean {
  if (player.civilization?.name !== EGYPTIANS) return false
  const turn = openCityManagementTurn(state, player)
  return turn !== undefined && !turn.usedActions.includes(EGYPT_FREE_BUILD_KEY)
}

/** What Engineering offers a city's second build this turn. */
export interface EngineeringSecondBuild {
  /** The record of the first build, which the second shares the production with. */
  readonly firstRecordId: string
  /** What the first build cost, and the production the city had for it. */
  readonly firstCost: number
  readonly production: number
  /** What is left for the second build: the production less the first cost, never below 0. */
  readonly remaining: number
}

/**
 * Engineering (once per turn, "split the production to purchase two items"): the second build of a city whose only action
 * this turn is one applied build that recorded its cost. Needs the tech revealed, an open City Management phase and the
 * key unused. Derived from the records, so an undo or a cancellation brings it back.
 */
export function engineeringSecondBuild(state: GameState, player: Playerhand, cityPieceId: string): EngineeringSecondBuild | undefined {
  if (techBlock(player, 'Engineering') !== undefined) return undefined
  const turn = openCityManagementTurn(state, player)
  if (turn === undefined || turn.usedActions.includes(ENGINEERING_KEY)) return undefined
  const first = onlyBuildOf(state, player, cityPieceId)
  if (first === undefined) return undefined
  // Another allowance that covers the second build (Atomic Theory, the capital's extra action, an unused Lovelace or Supply Drop
  // credit) wins: that build is a whole action with the city's full production and Engineering stays unused
  if (extraCityActionFor(state, player, cityPieceId, CITY_ACTION_LABELS.build) !== undefined) return undefined
  // The Egyptians' free build is its own action and cannot be combined with Engineering (rulings 80 and 164, FAQ 2.0)
  if ('free' in first.effect && first.effect.free === true) return undefined
  const { cost, production } = first.effect
  return { firstRecordId: first.id, firstCost: cost, production, remaining: Math.max(0, production - cost) }
}

/**
 * The city's only action of the turn, when it is one applied build that recorded its cost and production, else undefined.
 * Engineering's own second builds do not count as actions.
 */
function onlyBuildOf(
  state: GameState,
  player: Playerhand,
  cityPieceId: string,
): (AssistedActionRecord & { readonly effect: { readonly kind: 'build'; readonly cost: number; readonly production: number } }) | undefined {
  const current = turnStatus(state).currentTurn
  const records = state.assistedActions.filter(
    (record) =>
      record.playerId === player.playerId &&
      record.turnNumber === current &&
      record.status !== 'undone' &&
      record.status !== 'superseded' &&
      !(record.effect.kind === 'build' && record.effect.engineering !== undefined) &&
      cityActionOf(record)?.cityPieceId === cityPieceId,
  )
  const [first] = records
  // Counted the way the city's actions are counted: a split second build that was cancelled after its first was undone still is
  // an action of the city, so a new build beside it is a second action and Engineering does not apply
  const counted = cityActionRecordsThisTurn(state, player, current).filter((action) => action.cityPieceId === cityPieceId)
  if (counted.length > 1) return undefined
  if (records.length !== 1 || first === undefined || first.status !== 'applied' || first.effect.kind !== 'build') return undefined
  const { cost, production } = first.effect
  if (cost === undefined || production === undefined) return undefined
  return first as AssistedActionRecord & { readonly effect: { readonly kind: 'build'; readonly cost: number; readonly production: number } }
}

/**
 * Whether Engineering is revealed and already used this turn although this city's only action is a build it could have split
 * (the capital under Monarchy is refused for another reason): the refusal of a further build then says so.
 */
export function engineeringSpentFor(state: GameState, player: Playerhand, cityPieceId: string): boolean {
  if (techBlock(player, 'Engineering') !== undefined) return false
  if (openCityManagementTurn(state, player)?.usedActions.includes(ENGINEERING_KEY) !== true) return false
  return onlyBuildOf(state, player, cityPieceId) !== undefined && !isMonarchyCapital(state, player, cityPieceId)
}

/**
 * The city actions this city has taken this turn that are still in force (not undone), by name, oldest
 * first. A city may take one a turn as a rule; the game does not forbid more, it asks first.
 */
export function cityActionsTakenThisTurn(state: GameState, player: Playerhand, cityPieceId: string): readonly string[] {
  return cityActionRecordsThisTurn(state, player)
    .filter((record) => record.cityPieceId === cityPieceId)
    .map((record) => record.label)
}

/**
 * The cards whose play gives a city one more action. Ada Lovelace's is for any city. Supply Drop's is played in City
 * Management and is for a city that is not the capital, so it is used first and Ada's stays for the capital.
 */
const EXTRA_ACTION_CARDS: readonly { readonly name: string; readonly phase?: TurnPhase; readonly capital: boolean }[] = [
  { name: SUPPLY_DROP_NAME, phase: 'CM', capital: false },
  { name: LOVELACE_NAME, capital: true },
]

/** The cards whose play is an extra city action: an undo of the play is refused while an action used it. */
export const EXTRA_ACTION_CARD_NAMES: readonly string[] = EXTRA_ACTION_CARDS.map((card) => card.name)

/**
 * The plays of this turn, still in force, that no city action has used yet and that suit this city. An action that used
 * one carries its id as `lovelaceCreditId`, so undoing that action frees it again and an action taken before the card was
 * played used none.
 */
function extraActionCredits(state: GameState, player: Playerhand, cityPieceId: string): readonly { readonly id: string; readonly name: string }[] {
  const turn = turnStatus(state).currentTurn
  // A city action that Twain or Writing cancelled still counts as taken, and it used its credit
  const used = new Set(state.assistedActions.flatMap((record) => ((record.status === 'applied' || record.status === 'cancelled') && record.lovelaceCreditId !== undefined ? [record.lovelaceCreditId] : [])))
  const isCapital = capitalOf(state, player)?.id === cityPieceId
  return EXTRA_ACTION_CARDS.filter((card) => card.capital || !isCapital).flatMap((card) =>
    state.assistedActions.flatMap((record) =>
      record.status === 'applied' &&
      record.playerId === player.playerId &&
      record.turnNumber === turn &&
      record.effect.kind === 'playCard' &&
      record.effect.name === card.name &&
      (card.phase === undefined || record.phase === card.phase) &&
      !used.has(record.id)
        ? [{ id: record.id, name: card.name }]
        : [],
    ),
  )
}

/** The Great Person or culture card play (Ada Lovelace, Supply Drop) this city could use now, as a second or later action. */
export function extraActionCardFor(state: GameState, player: Playerhand, cityPieceId: string): { readonly id: string; readonly name: string } | undefined {
  return cityActionsTakenThisTurn(state, player, cityPieceId).length === 0 ? undefined : extraActionCredits(state, player, cityPieceId)[0]
}

/**
 * Whether Atomic Theory's "extra action with each city" is in force this turn for the player: an applied, not undone,
 * record of it. Derived from the record, so the undo vote removes it.
 */
export function atomicExtraActionsActive(state: GameState, player: Playerhand): boolean {
  const turn = turnStatus(state).currentTurn
  return state.assistedActions.some(
    (record) =>
      record.status === 'applied' &&
      record.playerId === player.playerId &&
      record.turnNumber === turn &&
      record.effect.kind === 'atomicTheory' &&
      record.effect.mode === 'extraActions',
  )
}

/** An action's name without what it was taken through: Jerry Garcia's devotion is still a devotion. */
const baseActionName = (label: string): string => label.replace(/ \(.*\)$/, '')

/** Whether this city is the capital of a player under Monarchy. */
const isMonarchyCapital = (state: GameState, player: Playerhand, cityPieceId: string): boolean =>
  player.government === 'Monarchy' && capitalOf(state, player)?.id === cityPieceId

/** The extra city action that covers one more action of a city: the line for the log, and the card play it uses up, if any. */
export interface ExtraCityAction {
  readonly note: string
  readonly creditId?: string
}

/**
 * The extra action that covers this city's next action, or undefined when none does and the player is asked first. A city
 * that has not acted yet is covered by nothing, as its first action needs none, unless `action` is undefined: that asks
 * whether an extra action is on offer to the city at all (the flag the client reads). In order:
 * - Atomic Theory gives every city one more action.
 * - Monarchy gives the capital one, not the same action as its first ("You cannot take the same action twice with your
 *   capital in the same turn").
 * Those two cover a city that has acted exactly once; a city that has acted twice is back to the cards:
 * - Supply Drop (a city that is not the capital) and Ada Lovelace, one action each, the credit of the play that is used.
 * Everything is derived from the applied records, so an undo vote removes it.
 */
export function extraCityActionFor(state: GameState, player: Playerhand, cityPieceId: string, action: string | undefined): ExtraCityAction | undefined {
  const taken = cityActionsTakenThisTurn(state, player, cityPieceId)
  const [first] = taken
  if (first === undefined && action !== undefined) return undefined
  if (first !== undefined && taken.length === 1) {
    if (atomicExtraActionsActive(state, player)) return { note: ATOMIC_ACTION_NOTE }
    if (isMonarchyCapital(state, player, cityPieceId) && (action === undefined || baseActionName(first) !== baseActionName(action))) return { note: MONARCHY_ACTION_NOTE }
  }
  const credit = extraActionCredits(state, player, cityPieceId)[0]
  return credit === undefined ? undefined : { note: ` (an extra city action from ${credit.name})`, creditId: credit.id }
}

/**
 * How many city actions still in force each of the player's cities has taken in a turn (the current one unless `turn` says
 * another: an undo of an earlier turn's allowance counts that turn's actions, not the new turn's), by city piece id.
 */
export function cityActionCountsThisTurn(state: GameState, player: Playerhand, turn?: number): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const record of cityActionRecordsThisTurn(state, player, turn)) counts.set(record.cityPieceId, (counts.get(record.cityPieceId) ?? 0) + 1)
  return counts
}

/** Whether a city action still in force used this card play's credit. */
export const lovelaceCreditWasUsed = (state: GameState, creditId: string): boolean =>
  state.assistedActions.some((record) => (record.status === 'applied' || record.status === 'cancelled') && record.lovelaceCreditId === creditId)

export const SECOND_ACTION_NOTE = ' (a second action of this city this turn, confirmed by the player)'
export const ATOMIC_ACTION_NOTE = ' (an extra city action from Atomic Theory)'
export const MONARCHY_ACTION_NOTE = ' (the additional capital action of Monarchy)'

/**
 * What the city's earlier actions this turn mean for one more: nothing to say, a note for the log
 * when the player confirmed it, or the refusal that makes the client ask first.
 */
export function earlierCityActions(
  state: GameState,
  player: Playerhand,
  city: { readonly cityPieceId: string; readonly label: string },
  confirmed: boolean,
  action: string,
): { readonly refusal: BlockedAvailability | undefined; readonly note: string } {
  // Anarchy: the capital can take no action (the government card, also one a Citizens are Revolting card put there)
  if (player.government === 'Anarchy' && capitalOf(state, player)?.id === city.cityPieceId) {
    return { refusal: blocked('unavailable', `${city.label} is your capital and you are in Anarchy: it cannot take any action.`), note: '' }
  }
  const taken = cityActionsTakenThisTurn(state, player, city.cityPieceId)
  if (taken.length === 0) return { refusal: undefined, note: '' }
  const extra = extraCityActionFor(state, player, city.cityPieceId, action)
  if (extra !== undefined) return { refusal: undefined, note: extra.note }
  // A rule of the card, not a second action to ask about: a confirmation does not lift it, and the client does not ask about the capital's second action under Monarchy
  if (taken.length === 1 && isMonarchyCapital(state, player, city.cityPieceId)) {
    return {
      refusal: blocked('used', `${city.label} has already taken ${taken.join(', ')} this turn. Monarchy lets the capital take one more action, but not the same action twice.`),
      note: '',
    }
  }
  if (confirmed) return { refusal: undefined, note: SECOND_ACTION_NOTE }
  return {
    refusal: blocked(
      'used',
      `${city.label} has already acted this turn (${taken.join(', ')}). A city takes one action each turn; you are asked to confirm before it takes another.`,
    ),
    note: '',
  }
}
