/**
 * Port of `PBF` and `Playerhand`.
 *
 * PBF stood for "play by forum" and was the Mongo document for a game. The
 * `mapLink` and `assetLink` fields are deliberately left out — they pointed at
 * a Google Presentation and a Google Spreadsheet in an iframe, and are going
 * away.
 */

import type { HouseFreeBuildKind } from './house-free-building.js'
import type { HouseRuleAutomation } from './house-rules.js'
import type { GameClock, TimeControl } from './clock.js'
import type { HutItem, Item, SocialPolicyItem, TechItem, UnitItem, CivItem, PyramidPlacement, VillageItem } from './item.js'
import { isUnit, itemImage } from './item.js'
import { drawTokensOf } from './zheng-he.js'
import { cancellationView } from './cancellation.js'
import type { CancellationHistory, CancellationView } from './cancellation.js'
import type { TeslaEffect } from './tesla.js'
import type { PolicySwitchEffect } from './culture-policy-switch.js'
import type { Rng } from './random.js'
import type { Board, BoardArea, BoardPiece, PieceFace, PieceMovement } from './board.js'
import { boardAreas } from './board.js'
import { blockadedGreatPersonTypes, blockadedPieceIds } from './blockade.js'
import { pendingKillsView } from './great-person-kill.js'
import type { PendingKillView } from './great-person-kill.js'
import { combatBonusOf } from './combat-bonus.js'
import { ownCityPieces } from './city-founding.js'
import { socialPolicySlots } from './social-policy-slots.js'
import type { SocialPolicySlots } from './social-policy-slots.js'
import { cityDefenceOf } from './city-defence.js'
import { greatPersonMarkerAssetId, stackingLimitOf } from './great-person-effects.js'
import { brandenburgZonesOf } from './brandenburg.js'
import type { BrandenburgZone } from './brandenburg.js'
import { communismLocksOf } from './communism.js'
import type { CityProduction } from './city-production.js'
import { cityProductionsOf } from './city-production.js'
import { tradeEstimateOf } from './trade-estimate.js'
import type { TradeEstimate } from './trade-estimate.js'
import type { PlacedBuildItem, UnitBuildItem, UnitType, WallsBuildItem } from './build-item.js'
import type { BuildSquare, CityBuildOptions, ReplacedPiece } from './build-options.js'
import { buildOptionsOf, greatPersonSquaresOf } from './build-options.js'
import { repositionableFiguresOf } from './build-reposition.js'
import type { RepositionableFigure } from './build-reposition.js'
import { researchRefusalsOf } from './actions/player.js'
import { notreDameViewOf } from './assisted-notre-dame.js'
import type { NotreDameView } from './assisted-notre-dame.js'
import { cityActionsOf, upgradeOptionsOf } from './city-actions.js'
import { pyramidsChoiceOf } from './pyramids-blockade.js'
import type { CityActionOptions, UpgradeFamilyOption } from './city-actions.js'
import { BASE_CULTURE_HAND_SIZE, cultureHandSizeOf } from './culture-hand.js'
import type { CoinSourceKey, CoinSources } from './coins.js'
import { EMPTY_COIN_SOURCES, coinSourcesOf } from './coins.js'
import { oracleSightOf } from './wonder-effects.js'
import type { PlayerTurn, TurnPhase } from './turn.js'
import type { WaitingFor } from './turn.js'
import {
  gameHasStarted,
  startPlayerName,
  turnHolderStage,
  turnStatus,
} from './turn.js'
import type { Undo } from './undo.js'
import type { ArenaRefight, ArenaUnit, Battle, BattleSideId, BattleSideSummary } from './battle.js'
import type { TechCoinGrant } from './tech-coins.js'
import type { DiscardedKilledCard } from './killed-units.js'
import type { Government } from './government.js'
import { availableActionsFor, publicAssistedActions } from './assisted.js'
import type { ResourcePaymentOption } from './assisted-resources.js'
import type { TakenCoinMarker } from './culture-coins.js'
import { livePendingRewards } from './assisted-culture.js'
import { barbarianOfferViewsOf } from './assisted-barbarian.js'
import { conquestOfferViewsOf } from './assisted-conquest.js'
import { lootClaimViewsOf, publicLootClaimsOf } from './loot.js'
import type { RemovedPiece } from './card-removal.js'
import type { LootClaim, LootClaimSummary, LootClaimView } from './loot.js'
import { chineseSaveViewOf } from './chinese-save.js'
import type { ChineseSaveView } from './chinese-save.js'
import { playableCardsOf } from './assisted-cards.js'
import { startOfTurnViewOf } from './assisted-sot.js'
import { setupViewOf } from './setup.js'
import type { SetupView } from './setup.js'
import type { GovernmentOption } from './sot.js'
import type { PlayableCard } from './card-timing.js'
import { cultureMarkerOf } from './culture-track.js'
import type { CultureLevel, CultureSpaceKind } from './culture-track.js'
import type { SheetName } from './sheet-name.js'
import type { GamePace } from './game-pace.js'
import type { ComputerLevel } from './computer/level.js'

/**
 * A government a player lost to Anarchy (The Citizens are Revolting!, or the Pyramids made obsolete), with what an undo needs
 * to give it back: the Democracy and Organized Religion coins as they were, and whether the policy was revealed.
 */
export interface GovernmentLoss {
  readonly targetId: string
  readonly from: Government
  readonly democracyCoin: number
  readonly religionCoin: number
  readonly religionPolicy: boolean
}

/**
 * What a blockade of the Pyramids left on their owner (ruling 236). `loss` is what Anarchy took (`null` when Dr. Martin Luther
 * King kept them out of it), `causedBy` the board history entry that made the blockade, `lifted` that the government is theirs to choose.
 */
export interface PyramidsBlockade {
  readonly loss: GovernmentLoss | null
  readonly causedBy: string | null
  readonly lifted: boolean
}

export type GameType = 'WAW'

/** Java: `Playerhand.green()` and friends. */
export const PLAYER_COLORS = ['Green', 'Yellow', 'Purple', 'Red', 'Blue'] as const
export type PlayerColor = (typeof PLAYER_COLORS)[number]

/**
 * The per-player status board, replacing a manual spreadsheet the players used
 * to keep alongside the game. Public — every member of the game may see and
 * edit every player's numbers, as at a physical table.
 */
export interface PlayerStats {
  /**
   * One coin counter per source, replacing the old status board's single
   * `coins` number. See {@link CoinSources} for the sources and their limits.
   * Bank, Adam Smith and Great People entries are derived from board/card
   * eligibility by `coinSourcesOf`; a legacy Bank value is retained as a floor
   * so an existing save does not silently lose coins.
   */
  readonly coinSources: CoinSources
  readonly trade: number
  readonly culture: number
  /**
   * Ignored on read: the projections replace it with `cultureHandSizeOf`, which
   * counts revealed cards only.
   */
  readonly cultureHandSize: number
  readonly infantry: number
  readonly artillery: number
  readonly mounted: number
  /**
   * Whether the player has unlocked Aircraft units. Set when they reveal Flight
   * (`revealTech`), and tickable by hand like every other status value.
   */
  readonly aircraft: boolean
  readonly stacking: number
  /**
   * What `reconcileHenryFordMovement` has done for Henry Ford: `written` (his +1 is in `mvmt`, card faceup and not blockaded)
   * or `blockaded` (card faceup, point taken out). Absent when he is not faceup, and for a save that predates it: those
   * players typed his point themselves or not at all, so it is neither taken out of the base for a tech speed nor
   * subtracted when he goes.
   */
  readonly henryFordInMovement?: 'written' | 'blockaded'
  /**
   * Movement is the one status value the players write as an expression:
   * natural religion adds one movement to an army figure, written `3+1`. It is
   * stored exactly as typed and, like the rest of the board, is never used in a
   * calculation. See {@link isMovementValue} for what is allowed.
   */
  readonly mvmt: string
  /** Ignored on read: the projections replace it with `combatBonusOf` (issue #197). */
  readonly combat: number
  /**
   * Free text, so a player can write `+1` or `5+2`; it is never used in a
   * calculation. See {@link isCombatHandSizeValue} for the limit.
   */
  readonly combatHandSize: string
  readonly efta: number
  readonly infra: number
  readonly mic: number
  readonly pe: number
}

export const DEFAULT_PLAYER_STATS: PlayerStats = {
  coinSources: EMPTY_COIN_SOURCES,
  trade: 0,
  culture: 0,
  cultureHandSize: BASE_CULTURE_HAND_SIZE,
  infantry: 1,
  artillery: 1,
  mounted: 1,
  aircraft: false,
  stacking: 2,
  mvmt: '2',
  combat: 0,
  combatHandSize: '',
  efta: 0,
  infra: 0,
  mic: 0,
  pe: 0,
}

/** The longest Combat hand size text accepted: room for `5+1+2`, not for an essay. */
export const MAX_COMBAT_HAND_SIZE_LENGTH = 20

/** Whether `value` is acceptable Combat hand size text: a string of at most 20 characters once trimmed (empty clears it). */
export function isCombatHandSizeValue(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length <= MAX_COMBAT_HAND_SIZE_LENGTH
}

/**
 * What a Movement value may look like: a base number followed by zero or more
 * `+<bonus>` parts, as in `2`, `3+1` or `2+1+1`. Deliberately strict, so a typo
 * like `3+` or `+1` is refused rather than stored.
 */
export const MOVEMENT_VALUE_PATTERN = /^\d+(?:\+\d+)*$/

/**
 * True for a Movement value. A non-negative integer is accepted for callers
 * that still send a bare number (and for games saved before Movement was text);
 * it is stored in its string form. Shared by the engine and the client so the
 * two cannot drift apart.
 */
export function isMovementValue(value: unknown): value is number | string {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0
  return typeof value === 'string' && MOVEMENT_VALUE_PATTERN.test(value)
}

export interface Playerhand {
  readonly playerId: string
  readonly username: string
  /**
   * The name this seat's hidden techs and social policies are numbered under, once the account has been renamed (see
   * `renameSeats`): the numbers are derived from a name, and every line about one card must keep the same number.
   */
  readonly numberName?: string
  readonly email: string | null
  readonly color: string | null
  readonly playernumber: number
  readonly gameCreator: boolean
  /** Java: `yourTurn` — only one player has this set at a time. */
  readonly yourTurn: boolean
  /** Java: `civilization` — the chosen civilization. */
  readonly civilization: CivItem | null
  /** A hidden hand. Only the owner should see the contents. */
  readonly items: readonly Item[]
  readonly techsChosen: readonly TechItem[]
  /** Great Persons placed face-down as a blank pyramid occupant (Sir Isaac
   *  Newton). Always public once placed — see the task brief. */
  readonly pyramidPlacements: readonly PyramidPlacement[]
  /** Java: at most three barbarian units at a time. */
  readonly barbarians: readonly UnitItem[]
  readonly battlehand: readonly UnitItem[]
  readonly socialPolicies: readonly SocialPolicyItem[]
  /** Java: `playerTurns` — the player's own turn orders, private until revealed. */
  readonly playerTurns: readonly PlayerTurn[]
  /** Java: `gamenote` — the player's private note about the game. */
  readonly gamenote: string | null
  /** The status board. New in this port — see {@link PlayerStats}. */
  readonly stats: PlayerStats
  /** Public shared bookkeeping for the civilization's current government. */
  readonly government: Government
  /** Set while a blockade of the Pyramids has taken something from the player; see {@link PyramidsBlockade}. */
  readonly pyramidsBlockade?: PyramidsBlockade
  /**
   * Card choices waiting for the owner after a culture advance. Private: the
   * candidates are in the hand, hidden, and only the owner's projection carries
   * this list. Stored in the state, so a refresh resumes the choice and never draws again.
   */
  readonly pendingRewards: readonly PendingReward[]
  /**
   * Techs the player may learn now without researching them: paid for by Rationalism, or
   * given by a card, a hut or an investment. The player picks and reveals the tech in
   * the tech panel; revealing a tech that fits a grant spends it. Own view only.
   */
  readonly techGrants: readonly TechGrant[]
  /**
   * The turn each tech was first revealed, by tech name. A government is unlocked
   * for a direct change during the Start of Turn of the next turn, so the turn a
   * tech was learned decides whether switching to its government needs Anarchy.
   * Techs revealed before this was recorded have no entry.
   */
  readonly techRevealTurns: Readonly<Record<string, number>>
  /**
   * The turn each tech was chosen during the player's Research phase, by tech name.
   * A player who researched has their trade kept as coins when the next turn starts;
   * one who only ended Research keeps it. Hidden like the rest of the hand, and a
   * removed tech is taken back out.
   */
  readonly researchTurns: Readonly<Record<string, number>>
  /**
   * Culture Archimedes gave for each tech, by tech name, so removing that tech
   * takes exactly that back. Own bookkeeping; never shown to opponents.
   */
  readonly archimedesCulture: Readonly<Record<string, number>>
  /**
   * Production off the next wonder build from Michelangelo, 0 when not armed.
   * Own view only: the card is public when played, but the armed state is hand
   * bookkeeping until the build shows the discount.
   */
  readonly wonderDiscount: number
  /**
   * Free culture advances Andrew Carnegie granted that the player has not made yet. The Advance
   * and Shakespeare buttons spend one per advance instead of the price, in City Management of
   * the turn `freeAdvancesTurn` only: from another turn they are ignored. Own view only.
   */
  readonly freeAdvances: number
  /** The turn the free advances were earned in, 0 when there are none. */
  readonly freeAdvancesTurn: number
  /** The wound markers Jim Henson has collected, one for each wonder built while he was faceup. */
  readonly hensonWounds: number
  /**
   * The resource Marie Curie lets the next Uranium spend use instead, or `null`.
   * Own view only, like the rest of the hand.
   */
  readonly curieSubstitute: string | null
  /**
   * The turn in which The Kremlin paid a Spy, so it is used once a turn. Kept on the hand and not in the turn record, which an
   * action that paid first writes back whole. Private bookkeeping: never in a view.
   */
  readonly kremlinTurn?: number
  /**
   * The one-time setup before turn 1 (issue #374). Absent in a game saved before it existed: such a player has no setup,
   * no gate and no Setup tab. Private bookkeeping: opponents and spectators never get it, and the owner's view carries
   * `PlayerViewSelf.setup` instead.
   */
  readonly setup?: PlayerSetup
}

/** What setup puts on the board and in the stats, as pieces and ids to take back. Never projected as is. */
export interface SetupPlacement {
  /** `capital` (the city marker), the colour `army` and `scout`, the civilization's `white` figure, or Egypt's `wonder`. */
  readonly slot: 'capital' | 'army' | 'scout' | 'white' | 'wonder'
  readonly pieceId: string
  /**
   * `true` for a piece setup created (taking the step back removes it); `false` for one that was lying in the player's
   * area (the white figure, Egypt's wonder, a capital marker from an earlier reveal): taking it back puts it in the area.
   */
  readonly created: boolean
}

/** The setup record of one player. Step status is derived from the board and the hand; this holds only what cannot be. */
export interface PlayerSetup {
  /** Set when the civilization is revealed. Start of Turn cannot be marked done until setup is finished. */
  readonly required: boolean
  /**
   * Set when setup is finished (the Finish setup button or the gate letting Start of Turn through), so a later manual board
   * edit cannot close it again.
   */
  readonly finished: boolean
  /**
   * Set when the player passed the turn on from the Setup tab without finishing (issue #374): the next player may choose
   * their civilization, and this player's steps stay doable. Public through the log line only.
   */
  readonly passed?: boolean
  /** The trade the starting count added to `stats.trade`, so a solo undo takes back exactly it. Absent until counted. */
  readonly trade?: number
  /** The pieces setup placed, in the order it placed them. */
  readonly placed: readonly SetupPlacement[]
  /** Every board history entry setup wrote, so the board Undo leaves them to the setup's own undo. */
  readonly historyIds: readonly string[]
}

/** A free tech to learn, with the level it must have (`null` for any level). */
export interface TechGrant {
  /** The `requestId` of the action that granted it. */
  readonly id: string
  /** What granted it, as the log names it: "Rationalism", "Teacher". */
  readonly source: string
  readonly level: 1 | 2 | 3 | 4 | 5 | null
  /** The turn it was granted; it can only be used in that turn's Start of Turn. */
  readonly turnNumber: number
  /** When set, only these tech names can be learned with the grant (Thomas Edison). */
  readonly allowedTechNames?: readonly string[]
  /**
   * The phase the free tech is learned in, when it is not the Start of Turn (Education: City Management). A grant
   * without it is spent by a reveal in the Start of Turn. `ANY` is a tech won as loot (`loot.ts`): its holder may learn it at once, in
   * whatever phase they are in and whoever's turn it is (a defender who wins in the attacker's turn has no Movement phase open).
   */
  readonly phase?: 'CM' | 'MOVEMENT' | 'ANY'
  /** The names on `allowedTechNames` the player already held hidden when the grant was given (the Russian sacrifice), so an undo hides them again instead of removing them. */
  readonly heldHidden?: readonly string[]
  /**
   * The tech that was learned with it, once one was. The grant stays on the player so that removing that
   * tech (or taking its reveal back by vote) gives the free tech back, and so the action that granted
   * it can still be undone after the tech has been taken off again.
   */
  readonly usedFor?: string
}

/**
 * A reward of a culture advance that still has to be resolved: the player drew
 * `candidateIds.length` cards, keeps `keep` of them and discards the rest.
 */
export interface PendingReward {
  /** The `requestId` of the advance that drew them. */
  readonly id: string
  readonly kind: CultureSpaceKind
  readonly level: CultureLevel
  /** The space the marker moved to. */
  readonly step: number
  /** Ids of the drawn cards, which are in the player's hand until the choice is made. */
  readonly candidateIds: readonly string[]
  readonly keep: 1
}

/** A pending reward in the owner's projection, with the candidate cards in the clear. */
export interface PendingRewardView {
  readonly id: string
  readonly kind: CultureSpaceKind
  readonly level: CultureLevel
  readonly step: number
  readonly candidates: readonly Item[]
  readonly keep: 1
}

/** Java: `GameLog.LogType`. */
export type LogType =
  | 'TRADE_BETWEEN_PLAYERS'
  | 'BATTLE'
  | 'ITEM'
  | 'TECH'
  | 'REMOVED_TECH'
  | 'SHUFFLE'
  | 'DISCARD'
  | 'WITHDRAW'
  | 'JOIN'
  | 'REVEAL'
  | 'UNDO'
  | 'SOCIAL_POLICY'
  | 'REMOVED_SOCIAL_POLICY'
  | 'VOTE'
  | 'SETUP'
  | 'SOT'
  | 'TRADE'
  | 'CM'
  | 'MOVEMENT'
  | 'RESEARCH'

/**
 * Java: `GameLog`. Java stored the whole item on the log document and let the
 * resource layer filter it; that was the security hole noted in todo.txt. Here
 * the item sits on its own field that the `publicLog` projection never touches.
 */
export interface GameLogEntry {
  readonly superseded?: boolean
  readonly id: string
  readonly username: string
  readonly logType: LogType | null
  /** Full information. Only ever shown to whoever made the draw. */
  readonly privateLog: string
  /** What everyone may see. Never reveals the contents of a hidden item. */
  readonly publicLog: string
  /**
   * The item the draw was about, if any. Java: `GameLog.draw.item`. For the
   * private view and undo only — never send this out in a public projection.
   */
  readonly item: Item | null
  /** Java: `GameLog.draw.playerId` — whose draw it is. */
  readonly playerId: string | null
  /**
   * Java: `GameLog.draw.undo`. Set when someone has asked to undo this log
   * entry. The undo hangs off the log entry because it is the action being
   * taken back, not the item.
   */
  readonly undo: Undo | null
  /**
   * Only on the REVEAL entry of a civilization: what that reveal handed out by
   * itself, so an undo can take exactly that back. Absent on reveals made before
   * it was recorded; an undo then rebuilds it from the log where it can.
   * Server-side only, like `item`; no public projection copies it.
   */
  readonly civSetup?: CivRevealSetup
  /** On the DISCARD or give entry of a hut or village: the token that left the area or moved with the card, for the undo. */
  readonly tokenPiece?: BoardPiece
  /** ISO timestamp assigned by the server when this entry is persisted. */
  readonly createdAt: string | null
  /**
   * The `requestId` of the assisted action this line reports (see
   * `AssistedActionRecord`). It makes the line a target for the undo vote even
   * though it carries no item.
   */
  readonly assistedActionId?: string
}

export type TradeOfferStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'countered' | 'expired'
export type TradeOfferAction = 'accept' | 'decline' | 'withdraw' | 'choose'
export interface TradeOfferTransitionRequest {
  readonly requestId: string
  readonly actorId: string
  readonly action: TradeOfferAction | 'counter'
  readonly terms: string | null
}

/**
 * One recipient's answer to an offer that went to several players. Accepting here only says "I
 * would": the offer stays pending until the sender chooses one of the players who accepted.
 */
export interface TradeOfferResponse {
  readonly playerId: string
  readonly action: 'accept' | 'decline'
}

/** An explicit negotiation record. Terms are deliberately opaque prose. */
export interface TradeOffer {
  readonly id: string
  readonly requestId: string
  readonly senderId: string
  /** Who the offer went to: one player, a few of them, or everybody else when `open`. */
  readonly recipientIds: readonly string[]
  /** An open deal: sent to every other player in the game, not to chosen ones. */
  readonly open: boolean
  /** Answers from the recipients of an offer that went to several; empty for a single recipient. */
  readonly responses: readonly TradeOfferResponse[]
  /** The player the deal was made with, once it is accepted. */
  readonly chosenId: string | null
  readonly terms: string
  readonly turnNumber: number
  readonly phase: TurnPhase
  readonly status: TradeOfferStatus
  readonly parentOfferId: string | null
  readonly transitionRequests: readonly TradeOfferTransitionRequest[]
  readonly createdAt: string | null
  readonly resolvedAt: string | null
  readonly logId: string
}

/** Safe public projection of a trade offer. Request ids and effect data never leave the engine. */
export interface PublicTradeOffer {
  readonly id: string
  readonly senderId: string
  readonly senderUsername: string
  readonly recipientIds: readonly string[]
  readonly recipientUsernames: readonly string[]
  readonly open: boolean
  readonly responses: readonly { readonly playerId: string; readonly username: string; readonly action: 'accept' | 'decline' }[]
  readonly chosenId: string | null
  readonly chosenUsername: string | null
  readonly terms: string
  readonly turnNumber: number
  readonly phase: TurnPhase
  readonly status: TradeOfferStatus
  readonly parentOfferId: string | null
  readonly createdAt: string | null
  readonly resolvedAt: string | null
  readonly logId: string
}

/** The assisted actions the game can perform for a player. See `assisted.ts`. */
export type AssistedActionKind =
  | CultureCardKind
  | 'germanResource'
  | 'democracy'
  | 'printingPress'
  | 'cultureAdvance'
  | 'chooseReward'
  | 'build'
  | 'startBuildingProgram'
  | 'upgradeBuildings'
  | 'playCard'
  | 'cultureAdvanceSkip'
  | 'expansionism'
  | 'pacifism'
  | 'patronage'
  | 'rationalismI'
  | 'rationalismII'
  | 'democracyTrade'
  | 'fundamentalismCulture'
  | 'feudalismHarvest'
  | 'switchGovernment'
  | 'pyramidsGovernment'
  | 'invest'
  | 'gianniniBuild'
  // The Start of Turn wonders that build for free (assisted-wonder-free.ts)
  | 'tajMahalBuild'
  | 'greatWallWalls'
  | 'hangingGardensFigure'
  | 'angkorWatHarvest'
  | 'notreDameResearch'
  // The American great person drawn in setup (setup.ts), laid out like the School of Confucius'
  | 'setupGreatPerson'
  // The Spanish free basic building for a tile explored (assisted-spanish.ts); its effect is `gianniniBuild`'s
  | 'spanishBuild'
  // The "Free building" house rule, one per tech (assisted-house-free-building.ts); its effect is `gianniniBuild`'s too
  | HouseFreeBuildKind
  | 'foundCity'
  | 'assignScout'
  // The answer to a conquest offer (the Romans' free advance, the Chinese 3 culture, or no thanks): `conquest.ts`
  | 'claimConquest'
  // The free unit or figure a Friendly Barbarian hut gives (`assisted-barbarian.ts`, issue #411)
  | 'claimBarbarian'
  | 'devoteToTheArts'
  | 'harvest'
  | 'communism'
  | 'steamPower'
  // The unit techs of issue #327: Iron wounds in a battle, Gunpowder's Any 2 and Combustion's once-per-turn destruction
  | 'mathematics'
  // Animal Husbandry and Biology heal units in a battle, once per battle (issue #354)
  | 'animalHusbandryHeal'
  | 'biologyHeal'
  | 'ballistics'
  | 'gunpowder'
  | 'combustion'
  // A Friendly Workers village gives one city +4 production (#421, assisted-friendly-workers.ts)
  | 'friendlyWorkers'
  // The resource abilities of the other techs (#327, slice 2): production boosts, Any N, Spy and Silk (assisted-tech-abilities.ts)
  | 'animalHusbandry'
  | 'construction'
  | 'banking'
  | 'plastics'
  | 'pottery'
  | 'philosophy'
  | 'education'
  | 'horsebackRiding'
  | 'mysticism'
  | 'writing'
  | 'civilService'
  | 'massMedia'
  | 'monarchy'
  | 'metalworking'
  | 'atomicTheory'
  | 'bureaucracy'
  | 'agriculture'
  // Military Tradition's free unit after an army figure is built, one button per unit type (assisted-military-tradition.ts)
  | `militaryTradition:${UnitType}`
  // The Aztecs' free unit for a Great Person gained, one button per unit type (assisted-aztecs.ts)
  | `aztecs:${UnitType}`
  // A Start of Turn ability of a wonder, a Great Person, a tech, a hut or a relic: `sot:<ability>` (assisted-abilities.ts)
  | `sot:${string}`
  // The one-time ability of a relic that is claimed as soon as an army has taken it: `relic:<ability>` (assisted-relics.ts)
  | `relic:${string}`

/** The four investment cards, by the status-board counter that holds their markers. */
export type InvestmentCard = 'infra' | 'efta' | 'mic' | 'pe'

/** The cards that spend a resource token for culture: "Incense, City Management: gain N culture". */
export type CultureCardKind = 'chivalry' | 'currency' | 'metalCasting'

/** Why a player can or cannot press an assisted action right now. */
export type AssistedStatus =
  | 'ready'
  | 'used'
  | 'needs-resource'
  | 'wrong-phase'
  | 'not-owned'
  | 'unavailable'

/**
 * The resource an action paid, exactly, so an undo puts back the same
 * one: a hut/village from the hand (moved to `discardedItems`) with its collected
 * icon if present, the board resource with its position, or the culture card played as the resource.
 * `arabCulture` is the culture the Arabs were given for this spend, taken back as far as it is still there when the
 * resource is returned.
 */
export type SpentResource =
  | {
      readonly kind: 'hut' | 'village'
      readonly resource: string
      readonly itemId: string
      /** The collected icon removed with the held item; absent in older saves or when no matching icon remained. */
      readonly tokenPiece?: BoardPiece
      readonly curieSubstitute?: string
      /** The Indians spent this token as the named resource (incense, iron, silk or wheat); `resource` is what it really is. */
      readonly asResource?: string
      readonly arabCulture?: number
      readonly kremlin?: KremlinPart
    }
  | { readonly kind: 'piece'; readonly resource: string; readonly piece: BoardPiece; readonly curieSubstitute?: string; readonly asResource?: string; readonly arabCulture?: number; readonly kremlin?: KremlinPart }
  // A culture card played as the resource (A Gift from Afar, A Generous Gift, A Princely Gift), discarded like a played card.
  // `gift`: A Gift from Afar also put a coin token in the chosen player's area; an undo takes exactly that coin back.
  | { readonly kind: 'card'; readonly resource: string; readonly itemId: string; readonly curieSubstitute?: string; readonly arabCulture?: number; readonly gift?: GiftCoin; readonly kremlin?: KremlinPart }

/**
 * The Kremlin paid this spend as a Spy with two resources: the spend itself is the first, `second` the other, and `turnNumber`
 * the turn whose once-a-turn use it took, which an undo frees.
 */
export interface KremlinPart {
  readonly second: SpentResource
  readonly turnNumber: number
}

/**
 * The coin token A Gift from Afar gave: the player who received it, the `markers/coin1` piece put in that player's area
 * and the board history entry that placed it (which also raised the recipient's Sheet counter by 1). An undo removes
 * exactly this piece, and refuses when it has left the recipient's area. A cancellation rewinds the whole action, so
 * the coin goes with it. Server side only, never in a view.
 */
export interface GiftCoin {
  readonly toId: string
  readonly pieceId: string
  readonly historyId: string
}

/**
 * The Great Person marker a culture advance put in the player's area: which piece, where it
 * landed and the board history entry that placed it. An undo removes exactly this
 * piece, and refuses when it has left the owner's area.
 */
export interface GreatPersonMarker {
  readonly assetId: string
  readonly pieceId: string
  readonly position: { readonly x: number; readonly y: number }
  readonly historyId: string
  /**
   * The free-unit credits this Great Person gave its owner as the Aztecs (`aztecFreeUnits`), so an undo takes back
   * exactly these, as far as they are unused. Absent for every other civilization. Never projected.
   */
  readonly aztecCredits?: number
}

/**
 * What a culture advance did, enough to take it back. A free advance granted by another
 * action (the Romans' new city, the Arabs' invested coin) is stored in that action's
 * effect under `advance`, and the card choice it leaves finds it there.
 */
export interface CultureAdvanceEffect {
  readonly kind: 'cultureAdvance'
  readonly fromStep: number
  readonly toStep: number
  /** What was paid, after the discounts. */
  readonly culture: number
  readonly trade: number
  /** The leader piece that moved, where it was and where it went, and the board history entry of the move. */
  readonly markerPieceId: string
  readonly markerFrom: { readonly x: number; readonly y: number }
  readonly markerTo: { readonly x: number; readonly y: number }
  readonly historyId: string
  /** The advance spent one of Andrew Carnegie's free advances instead of paying, so an undo gives it back. */
  readonly freeAdvance?: true
  readonly reward: CultureSpaceKind
  readonly level: CultureLevel
  readonly sheetName: SheetName
  /** Every card drawn, in draw order. */
  readonly drawn: readonly string[]
  /** The card kept, or `null` while the choice is still pending. */
  readonly kept: string | null
  /**
   * Great Person space only (absent on a culture event and on records saved
   * before the markers existed): the faceup cards discarded because no marker of
   * their type was left, and the marker taken once a card is kept.
   */
  readonly rejected?: readonly string[]
  readonly marker?: GreatPersonMarker | null
}

/**
 * What an army put on another player's figures without walking there did: started a battle (`battleId`), joined the builder's
 * own (`joined`), or killed lone scouts (`scouts`).
 */
export interface BuiltArmyFight {
  readonly pieceId: string
  readonly battleId?: string
  readonly joined?: true
  readonly scouts?: true
}

/** What an action changed, enough to reverse it. Server side only, never in a view. */
export type AssistedEffect =
  | { readonly kind: CultureCardKind; readonly culture: number; readonly spent: SpentResource }
  | {
      /** A Start of Turn ability that only adds trade and culture (a policy, a government, a wonder). */
      readonly kind: 'statGain'
      readonly trade: number
      readonly culture: number
      /** What it is called in the undo line: "Expansionism". */
      readonly subject: string
    }
  | {
      /** Culture spent on a card draw, with the cards drawn (Patronage). */
      readonly kind: 'patronage'
      readonly culture: number
      readonly level: CultureLevel
      readonly sheetName: SheetName
      readonly drawn: readonly string[]
      readonly kept: string | null
    }
  | {
      /** Trade paid for a free tech to learn (Rationalism). */
      readonly kind: 'techGrant'
      readonly trade: number
      readonly grantId: string
      readonly subject: string
    }
  | {
      readonly kind: 'switchGovernment'
      readonly from: Government
      readonly to: Government
      /** The two coin counters a government holds, before the change, so an undo puts them back exactly. */
      readonly democracyCoin: number
      readonly religionCoin: number
      /** The choice after a lifted blockade of the Pyramids: the mark an undo puts back. */
      readonly pyramids?: PyramidsBlockade
    }
  | {
      readonly kind: 'invest'
      /** The coin counter the coin came from, and the investment card that got the marker. */
      readonly source: string
      readonly card: InvestmentCard
      /** The free tech an activated Public Education gave, or `null`. */
      readonly grantId: string | null
      /** The free advance an Arab investment gave, or `null`. */
      readonly advance: CultureAdvanceEffect | null
      /** A. P. Giannini was faceup and active when the coin was invested: one free building is owed (`gianniniBuild`). */
      readonly giannini?: true
      /** He was revealed after the invest (`late-reveal.ts`): the building is owed also when the Start of Turn is done. */
      readonly gianniniLate?: string
    }
  | {
      /** A. P. Giannini's free building after an invest: the city, the building and the square, and the piece it put on the board. */
      readonly kind: 'gianniniBuild'
      readonly cityPieceId: string
      readonly assetId: string
      /** The building's display name, for the log and the undo. */
      readonly label: string
      readonly square: { readonly column: number; readonly row: number; readonly label: string }
      readonly pieceId: string
      /** The board history entry that placed it. */
      readonly historyId: string
      /** The limited building this one replaced, as `build` keeps it: exactly as it stood, and the entry that removed it. Absent when the square was empty. */
      readonly replaced?: { readonly piece: BoardPiece; readonly historyId: string }
      /** The Great Person this one replaced, held in the player's area, as `build` keeps it. Absent when none was replaced. */
      readonly reserved?: { readonly piece: BoardPiece; readonly historyId: string }
    }
  | {
      /** The Great Wall's free City Walls: the city marker turned to its walled side. */
      readonly kind: 'wonderWalls'
      readonly cityPieceId: string
      readonly cityLabel: string
      readonly walls: { readonly pieceId: string; readonly from: PieceFace; readonly to: PieceFace; readonly historyId: string }
    }
  | {
      /** Notre-Dame's second research: the tech it added, in the Research phase of that turn. */
      readonly kind: 'notreDameResearch'
      readonly techName: string
      readonly researchTurn: number
    }
  | {
      /** The Hanging Gardens' free army or scout on the wonder's square. */
      readonly kind: 'wonderFigure'
      readonly figure: 'army' | 'scout'
      readonly square: { readonly column: number; readonly row: number; readonly label: string }
      readonly pieceId: string
      readonly historyId: string
    }
  | {
      /** A city founded in place of a scout (or an army under the Republic). */
      readonly kind: 'foundCity'
      /** The figure as it stood, so an undo puts the same piece back, and the board history entry that removed it. */
      readonly figure: BoardPiece
      readonly figureHistoryId: string
      /** The city piece that was placed, where, and the history entry that placed it. */
      readonly cityPieceId: string
      readonly position: { readonly x: number; readonly y: number }
      readonly historyId: string
      readonly square: { readonly column: number; readonly row: number; readonly label: string }
      /** A city-state that stood on the square and was destroyed (+3 culture), as it stood. */
      readonly cityState: { readonly piece: BoardPiece; readonly historyId: string } | null
      /** City-states next to the square that the house rule "City next to city state" disbanded. */
      readonly disbanded?: readonly { readonly piece: BoardPiece; readonly historyId: string }[]
      /** The culture the destroyed and disbanded city-states gave. */
      readonly culture: number
      /** The huts a Zulu city explored at once: the collection's board entry, the token and where it lay, and the card. */
      readonly huts?: readonly {
        readonly historyId: string
        readonly pieceId: string
        readonly from: { readonly x: number; readonly y: number }
        readonly itemId: string
      }[]
      /** The free advance the Romans get for a new city, or `null`. */
      readonly advance: CultureAdvanceEffect | null
      /**
       * Own figures that stood on the square and were put in the outskirts of the new city (`repositionBuiltFigure`): the figure and
       * the board history entries of its moves and the square it stands on after the last one. They belong to the city like `historyId`, so the board Undo leaves them alone.
       */
      readonly placed?: readonly { readonly pieceId: string; readonly historyIds: readonly string[]; readonly column: number; readonly row: number }[]
      /** Figures that fought where they were put next to the city (`built-army.ts`). */
      readonly fought?: readonly BuiltArmyFight[]
    }
  | {
      /** The choice made for a Friendly Barbarian offer; the offer is kept as it stood, so an undo opens it again. */
      readonly kind: 'barbarianClaim'
      readonly offer: BarbarianOffer
      readonly unit: { readonly unitType: string; readonly card: { readonly itemId: string; readonly sheetName: SheetName } } | null
      readonly figure: { readonly kind: 'army' | 'scout'; readonly pieceId: string; readonly historyId: string } | null
    }
  | {
      /** The answer to a conquest offer. The offer is kept as it stood, so an undo opens it again. */
      readonly kind: 'conquestClaim'
      readonly offer: ConquestOffer
      readonly accepted: boolean
      /** The culture the Chinese were given; 0 for the Romans and for a decline. */
      readonly culture: number
      /** The free advance the Romans took, or `null` (declined, or no space left to advance to). */
      readonly advance: CultureAdvanceEffect | null
      /**
       * The village token the answer took into the player's area: its board entry, the token and where it lay, and the card.
       * `null` when nothing was drawn (declined, a city, or the token was no longer on the square); absent in older saves.
       */
      readonly village?: {
        readonly historyId: string
        readonly pieceId: string
        readonly from: { readonly x: number; readonly y: number }
        readonly itemId: string
      } | null
    }
  | {
      /** A scout's square sent to a city for the turn, or `cityPieceId: null` to stop sending it. */
      readonly kind: 'assignScout'
      readonly scoutPieceId: string
      readonly cityPieceId: string | null
      readonly column: number
      readonly row: number
      readonly square: string
      readonly cityLabel: string | null
    }
  | {
      /** A Start of Turn ability the game only logs; the player does the rest on the map. */
      readonly kind: 'sotNote'
      readonly subject: string
      /** The resource it cost (Ecology), exactly, so an undo puts the same token back. */
      readonly spent: SpentResource | null
    }
  | {
      /** Friendly Workers (#421): the village item discarded for +`amount` production in one city this turn. */
      readonly kind: 'friendlyWorkers'
      readonly cityPieceId: string
      readonly cityLabel: string
      readonly amount: number
      /** The village item and its collected icon, put back by an undo. */
      readonly spent: SpentResource
    }
  | {
      /** A free tech to learn, from a wonder, a relic or a Teacher hut. */
      readonly kind: 'sotGrant'
      readonly subject: string
      readonly grantId: string
      /** The hut that was discarded for it, as it stood in the hand, or `null`. */
      readonly hut: Item | null
      /** The hut's token that left the player's area with it. */
      readonly tokenPiece?: BoardPiece
    }
  | {
      /** A free advance on the culture track from a wonder (Sydney Opera House). */
      readonly kind: 'sotAdvance'
      readonly subject: string
      readonly advance: CultureAdvanceEffect
    }
  | {
      /** A coin token added to a wonder (Panama Canal). */
      readonly kind: 'sotCoin'
      readonly subject: string
      readonly pieceId: string
      /** The board history entry that set the coins, so the board's own Undo leaves it to the vote. */
      readonly historyId: string
    }
  | {
      /** Culture events drawn from the deck of the player's choice (Cristo Redentor). */
      readonly kind: 'sotDraw'
      readonly subject: string
      readonly sheetName: SheetName
      readonly drawn: readonly string[]
      /** The cards kept, in the hand: the ones with no choice to make, then each card a choice kept. The others went to the discard pile. */
      readonly kept: readonly string[]
    }
  | {
      /** Investment markers added without paying a coin (the Seven Cities of Gold). */
      readonly kind: 'sotInvest'
      readonly subject: string
      readonly card: InvestmentCard
      readonly markers: number
      /** The free tech an activated Public Education gave, or `null`. */
      readonly grantId: string | null
    }
  | {
      /** Big Ben, Machu Picchu or the Germans: the tokens taken from the market into the player's area. */
      readonly kind: 'marketResources'
      readonly subject: string
      /** The Germans only: the tech whose free resource this was. */
      readonly germanTech?: string
      readonly tokens: readonly {
        readonly resource: string
        readonly pieceId: string
        readonly historyId: string
      }[]
    }
  | {
      /** A resource taken from the market by the Feudalism government. */
      readonly kind: 'feudalismHarvest'
      readonly resource: string
      readonly pieceId: string
      readonly position: { readonly x: number; readonly y: number }
      readonly historyId: string
      /** The squares the harvest could have used (`harvest-squares.ts`); absent in older saves. */
      readonly squares?: readonly string[]
    }
  | {
      readonly kind: 'playCard'
      /** The card as it stood in the hand, so an undo puts the same one back. */
      readonly item: Item
      /** True when the card went to the discard pile; false for a Great Person that stayed faceup. */
      readonly discarded: boolean
      /** The players the card named, in the order they were chosen. */
      readonly targets: readonly string[]
      readonly resource: string | null
      /** The culture an Arab player was given for playing the card as `resource` (`awardArabCulture`), so an undo takes it back as far as it is still there. Absent for any other player. */
      readonly arabCulture?: number
      /** A Gift from Afar played as a resource: the coin token it gave the chosen player, so an undo takes exactly that back. */
      readonly gift?: GiftCoin
      /** The card's name as the line printed it. */
      readonly name: string
      /** What the game did for the card besides logging it: trade and culture gained, as actually added. Negative for what Albert Einstein spent. */
      readonly gain?: { readonly trade: number; readonly culture: number }
      /** A unit card the game drew into the hand for the card, so an undo can put it back. */
      readonly drew?: { readonly itemId: string; readonly sheetName: SheetName }
      /** The start player marker the game moved for the card: who held it, and the board entry of the move. */
      readonly starter?: { readonly from: string; readonly historyId: string }
      /** The player's own free tech the card granted (Thomas Edison; Exchange of Ideas, Knowledge Shared, Think Tank). */
      readonly grantId?: string
      /** The free tech the other player got from a tech exchange card (Exchange of Ideas, Knowledge Shared, Think Tank). `grantId` is the player's own. */
      readonly exchange?: { readonly otherId: string; readonly grantId: string }
      /** The production discount the card armed (Michelangelo), so an undo can take it back. */
      readonly wonderDiscount?: number
      /** The extra hammers a culture card gave one city this turn (We Love the ... Day!). Derived into the city's production while the record stands. */
      readonly hammers?: { readonly cityPieceId: string; readonly cityLabel: string; readonly amount: number }
      /** The government a Citizens are Revolting card replaced with Anarchy, and the counters it changed, so an undo can put them back. */
      readonly anarchy?: GovernmentLoss
      /** A coin the card moved to another player (Mother Teresa). */
      readonly coin?: { readonly source: string; readonly targetId: string }
      /** The free culture advance the card gave (Mother Teresa). */
      readonly advance?: CultureAdvanceEffect
      /** The Harbors Jacques Cousteau built, to be taken off again by an undo. */
      readonly harbors?: readonly {
        readonly pieceId: string
        readonly historyId: string
        readonly cityPieceId: string
        readonly square: { readonly column: number; readonly row: number; readonly label: string }
      }[]
      /**
       * Frida Kahlo: the culture cards discarded (as they stood in the hand, so an undo puts the same ones back),
       * the ids of the cards drawn in their place and the deck they came from. Never projected.
       */
      readonly frida?: {
        readonly discarded: readonly Item[]
        /** Every card drawn: with Mysticism two for each place in the hand, one of which is kept. */
        readonly drawn: readonly string[]
        /** The drawn cards kept so far: the draws with no choice at once, the others as the player chooses. */
        readonly kept?: readonly string[]
        readonly sheetName: SheetName
      }
      /** The free culture advances the card banked for the Advance buttons (Andrew Carnegie). */
      readonly freeAdvances?: number
      /** The Uranium substitution the card armed (Marie Curie), or `null` when it was not armed. */
      readonly curieSubstitute?: string
      /** A once-per-turn marker the card wrote (Captain James Cook), so an undo frees it. */
      readonly usedAction?: { readonly key: string; readonly turnNumber: number }
      /** Jerry Garcia: the capital whose action it was and each city devoted, with the culture the estimate gave it. */
      readonly garcia?: {
        readonly capitalPieceId: string
        readonly cities: readonly { readonly cityPieceId: string; readonly cityLabel: string; readonly culture: number }[]
      }
      /** The culture Akira Kurosawa's holders gained because this devotion was made. */
      readonly kurosawa?: readonly KurosawaPayment[]
      /** Zheng He: the tokens given an identity by his look, so an undo can put them back in the deck. Never projected. */
      readonly zhengHe?: { readonly bound: readonly UnderToken[] }
      /** A battle card: the battle it was played in, and what it changed there, so an undo can take it back. */
      readonly battleCard?: {
        readonly battleId: string
        readonly bonus?: number
        readonly saved?: readonly string[]
        /** Florence Nightingale after the battle: the discarded cards she took back, for an undo to discard again. */
        readonly returned?: readonly DiscardedKilledCard[]
        readonly zhukov?: boolean
      }
      /** Nikola Tesla: the tech placed one row lower and where it was, so an undo can move it back. Never projected. */
      readonly tesla?: TeslaEffect
      /** Gustavus Adolphus: what the card discarded and drew, so an undo can put it back. Never projected. */
      readonly gustavus?: {
        readonly discarded: readonly UnitItem[]
        readonly drew: readonly { readonly itemId: string; readonly sheetName: SheetName }[]
      }
      /** Duty and Honor, Nationalism and Patriotism: the unit cards drawn into the hand, so an undo can put them back. Never projected. */
      readonly freeUnits?: {
        readonly drew: readonly { readonly itemId: string; readonly sheetName: SheetName }[]
      }
      /** Migrants, Colonists, Immigrants in City Management: the policies switched and what the switch changed, so an undo can put them back. Never projected. */
      readonly policySwitch?: PolicySwitchEffect
      /** A movement culture card: the source and destination, and each moved figure. */
      readonly cardMove?: {
        readonly card: string
        readonly kind: 'one' | 'group' | 'hannibal'
        /** The colours (lowercase) of the owners of the figures that moved, as they stood: Bread and Circuses needs no piece left on the board. */
        readonly owners?: readonly string[]
        readonly from: { readonly column: number; readonly row: number }
        readonly to: { readonly column: number; readonly row: number }
        readonly moves: readonly {
          readonly pieceId: string
          readonly from: { readonly x: number; readonly y: number }
          readonly to: { readonly x: number; readonly y: number }
          readonly movement: PieceMovement | null
          readonly historyId: string
        }[]
      }
      /** Counterfeiters, Depression, Bank Scandal: the coin each target discarded and from which counter, so an undo gives it back. */
      readonly coinDiscard?: readonly {
        readonly targetId: string
        readonly source: CoinSourceKey
        /** The coin marker taken off the target's area with the Sheet coin: the piece, its place in the stack and the board entry. */
        readonly piece?: { readonly piece: BoardPiece; readonly index: number; readonly historyId: string }
      }[]
      /** Drought, Deforestation, Flooding: the token put on the map, so an undo takes off exactly this one. */
      readonly disaster?: {
        readonly pieceId: string
        readonly historyId: string
        readonly square: { readonly column: number; readonly row: number; readonly label: string }
        /** Who had the square in a city then, by colour (lowercase): Bread and Circuses. */
        readonly cityColors?: readonly string[]
      }
      /** Barbarian Encampment: the village token put on the map, so an undo takes off exactly this one. */
      readonly encampment?: {
        readonly pieceId: string
        readonly historyId: string
        readonly square: { readonly column: number; readonly row: number; readonly label: string }
      }
      /** Defection, Mass Defection, Wholesale Defection: the square that was struck and the figures killed there; they leave the board. */
      readonly defection?: {
        readonly ownerId: string
        readonly pieceIds: readonly string[]
        readonly square: { readonly column: number; readonly row: number; readonly label: string }
        /** The figures taken off the board, with their place in the stack and the board entry, so an undo puts them back. */
        readonly removed: readonly { readonly piece: BoardPiece; readonly index: number; readonly historyId: string; readonly above?: string | null; readonly sharedWith?: readonly string[] }[]
        /** A Great Person kill nobody has carried out yet: the opponents still to say whether they cancel (issue #470). */
        readonly waiting?: { readonly players: readonly string[]; readonly assetId: string }
        /** The Great Person card the owner lost with the marker, so an undo gives it back. */
        readonly card?: Item
        /** The line written when a waiting kill was carried out: part of the card play, not later play. */
        readonly resultLogId?: string
        /** The figures whose walks were taken back to strike them (server only needs it, to cancel the card). */
        readonly pulledBack?: readonly string[]
      }
      /** Sabotage, Catastrophe, Disaster: the buildings destroyed; they leave the board and return to the market. */
      readonly sabotage?: {
        readonly ownerIds: readonly string[]
        readonly pieceIds: readonly string[]
        /** The buildings taken off the board, with their place in the stack and the board entry, so an undo puts them back. */
        readonly removed: readonly { readonly piece: BoardPiece; readonly index: number; readonly historyId: string; readonly above?: string | null; readonly sharedWith?: readonly string[] }[]
      }
      /**
       * Roaming Horde: the battle the card opened (barbarians attack, rank II), the player attacked and the square. `barbarianIds` are
       * the three barbarian cards the player drew; an undo returns them to their decks while they are still unplaced. `opened` is the
       * battle exactly as the card opened it, so an undo can tell that nothing happened in it, and `endedBefore` the ended battle the
       * card cleared, put back by the undo.
       */
      readonly horde?: {
        readonly battleId: string
        readonly targetId: string
        readonly square: { readonly column: number; readonly row: number; readonly label: string }
        readonly kind: 'army' | 'city'
        readonly barbarianIds: readonly string[]
        readonly opened: Battle
        readonly endedBefore?: EndedBattle
      }
      /** Galileo Galilei: the edge source and destination, and each figure's before/after position. */
      readonly galileo?: {
        readonly from: { readonly column: number; readonly row: number }
        readonly to: { readonly column: number; readonly row: number }
        readonly moves: readonly {
          readonly pieceId: string
          readonly from: { readonly x: number; readonly y: number }
          readonly to: { readonly x: number; readonly y: number }
          readonly movementFrom: PieceMovement | null
          readonly historyId: string
        }[]
      }
    }
  | {
      readonly kind: 'communism'
      readonly square: { readonly column: number; readonly row: number }
      readonly spent: SpentResource
      /** The figures of other players that had walked on and were put back on the square. */
      readonly pulledBack?: readonly string[]
    }
  | {
      /** Mathematics or Ballistics: the Iron paid and the wounds it owes in the battle (`Battle.techWounds`). */
      readonly kind: 'techWounds'
      readonly tech: string
      readonly wounds: number
      readonly battleId: string
      readonly spent: SpentResource
    }
  | TechAbilityEffect
  | {
      /**
       * Animal Husbandry or Biology: the heal pressed in the battle (`Battle.heals`). Biology heals at once, so `units` lists what each
       * unit had before and after, for the undo; Animal Husbandry owes `wounds` and lists none.
       */
      readonly kind: 'techHeal'
      readonly tech: string
      readonly battleId: string
      readonly wounds: number
      readonly units: readonly { readonly arenaUnitId: string; readonly before: number; readonly after: number }[]
    }
  | {
      /** Combustion: the army that acted, the square it stands on and what is to be destroyed there, for the log and the undo line. */
      readonly kind: 'combustion'
      readonly pieceId: string
      readonly square: { readonly column: number; readonly row: number }
      readonly walls: boolean
      readonly subject: string
      /** A building that was removed from the board, exactly as it stood, with the history entry that removed it. Absent for walls. */
      readonly building?: { readonly piece: BoardPiece; readonly label: string; readonly square: string; readonly historyId: string }
      /** The walled city marker that was turned back to its plain side, and the history entry that turned it. Absent for a building. */
      readonly unwalled?: { readonly pieceId: string; readonly from: PieceFace; readonly to: PieceFace; readonly historyId: string }
    }
  | {
      readonly kind: 'militaryTradition'
      readonly unitType: UnitType
      /** The card drawn and its deck; an undo puts it back and shuffles that deck. Never projected. */
      readonly card: { readonly itemId: string; readonly sheetName: SheetName }
    }
  | {
      /** The Great Person cards the School of Confucius gave, laid out like the Great Person space of the culture track. */
      readonly kind: 'relicGreatPerson'
      readonly subject: string
      readonly drawn: readonly string[]
      /** Cards discarded faceup because their marker type was out. */
      readonly rejected: readonly string[]
      readonly kept: string | null
      readonly marker: GreatPersonMarker | null
    }
  | {
      /** The great person the Americans draw in setup (`setup.ts`): laid out like the School of Confucius', the cards drawn, those discarded faceup, the one kept and its marker. */
      readonly kind: 'setupGreatPerson'
      readonly drawn: readonly string[]
      readonly rejected: readonly string[]
      readonly kept: string | null
      readonly marker: GreatPersonMarker | null
    }
  | {
      /** A free unit card from Attila's Village; an undo puts it back and shuffles that deck. Never projected. */
      readonly kind: 'relicUnit'
      readonly subject: string
      readonly unitType: UnitType
      readonly card: { readonly itemId: string; readonly sheetName: SheetName }
    }
  | {
      readonly kind: 'steamPower'
      readonly from: { readonly column: number; readonly row: number }
      readonly to: { readonly column: number; readonly row: number }
      readonly spent: SpentResource
      readonly moves: readonly {
        readonly pieceId: string
        readonly from: { readonly x: number; readonly y: number }
        readonly to: { readonly x: number; readonly y: number }
        readonly movementFrom: PieceMovement | null
        readonly historyId: string
      }[]
    }
  | {
      readonly kind: 'coinPurchase'
      readonly source: 'democracy' | 'printingPress'
      readonly resource: 'trade' | 'culture'
      readonly cost: number
    }
  | CultureAdvanceEffect
  | {
      readonly kind: 'chooseReward'
      readonly rewardId: string
      /** The card kept, or `null` when no candidate was left in the hand and the choice was only dropped. */
      readonly itemId: string | null
      /**
       * The cards discarded with the choice, as they were then (face and item number). The public history names
       * them by this, not by the card's place now: it may have been reshuffled and renumbered since. Absent on
       * records saved before this was kept.
       */
      readonly discarded?: readonly Item[]
    }
  | {
      readonly kind: 'build'
      readonly cityPieceId: string
      /** What was built: a building, a wonder or a figure, which stands on the map. */
      readonly item: PlacedBuildItem
      /** The map square, as numbers from the map's top left corner, and the label the log used. */
      readonly square: { readonly column: number; readonly row: number; readonly label: string }
      /** The piece that was placed, where it went and the board history entry that placed it. */
      readonly pieceId: string
      readonly position: { readonly x: number; readonly y: number }
      readonly historyId: string
      /**
       * A figure only: the board history entries of the times the owner put it on another square of the
       * city while City Management was open (`repositionBuiltFigure`). `square` and `position` follow the
       * figure; these entries belong to the build like `historyId`, so the board Undo leaves them alone.
       */
      readonly repositioned?: readonly string[]
      /** An army only: it fought where it was put (`built-army.ts`), so it stays there and may not be refunded. */
      readonly fought?: readonly BuiltArmyFight[]
      /**
       * A wonder is not placed but moved out of the market: where it stood there, and the
       * board history entry that made the player its owner. Absent for a building and a figure.
       */
      readonly wonder?: { readonly from: { readonly x: number; readonly y: number }; readonly ownerHistoryId: string }
      /**
       * A wonder only: the wonder the build drew into the market to replace it, so an undo can put it
       * back in the deck. The card, the piece that was placed and the board history entry that placed it.
       * Absent when no wonder was left to draw. Server side only, like every effect.
       */
      readonly drawn?: DrawnWonder
      /**
       * The building or wonder this one replaced (base rules p. 17): exactly as it stood, and the
       * board history entry that removed it, so an undo puts the same piece back. Absent when the
       * square was empty.
       */
      readonly replaced?: { readonly piece: BoardPiece; readonly historyId: string }
      /**
       * The Great Person this build replaced (base rules p. 18): held in reserve, which is moved to the
       * player's area, and the board history entry that moved it. The piece as it stood, so an undo
       * moves it back to its square. Absent when none was replaced.
       */
      readonly reserved?: { readonly piece: BoardPiece; readonly historyId: string }
      /** The trade paid for the missing production; 0 when the city's production was enough. */
      readonly trade: number
      /**
       * What the build cost in production and what the city had to build with when it was made (the figure the
       * options showed, caravan and Building Program included). Engineering's second build in the city takes
       * its remaining production from them. Absent on an older record: no second build is offered then.
       */
      readonly cost?: number
      readonly production?: number
      /** Engineering's second build in this city: the record of the first build it shares the production with. */
      readonly engineering?: { readonly firstRecordId: string }
      /** The request ids of the We Love cards and tech boosts played as part of this build, oldest first: each is an action record of its own, which an undo of the build takes back newest first. */
      readonly embedded?: readonly string[]
      /** Built for free with the Egyptians' ability: no production or trade was spent, and the ability's key is used this turn. */
      readonly free?: true
      /** The Building Program marker the build used up, exactly as it stood, and the history entry that removed it. `null` without one. */
      readonly marker: { readonly piece: BoardPiece; readonly historyId: string } | null
      /** The caravan the build used up (Fame and Fortune p. 7), as `marker` is kept. Absent without one. */
      readonly caravan?: { readonly piece: BoardPiece; readonly historyId: string }
      /** Production taken off by Michelangelo, so an undo arms it again. */
      readonly wonderDiscount?: number
      /** Jim Henson took a wound marker for this wonder, so an undo takes it off again. */
      readonly hensonWound?: true
      /** He was revealed after the build (`late-reveal.ts`): the undo of that reveal takes the wound off too. */
      readonly hensonLate?: string
      /** Education added a coin for this wonder (once per turn, max 4), so an undo takes it off again. */
      readonly educationCoin?: TechCoinGrant
      /** The free culture advance the Romans get for a wonder, so an undo takes it back. Absent for other builds and civs. */
      readonly advance?: CultureAdvanceEffect | null
    }
  | {
      readonly kind: 'build'
      readonly cityPieceId: string
      /** A military unit: no square and no piece, only a card in the hand. */
      readonly item: UnitBuildItem
      /**
       * The card that was drawn and its deck. An undo puts the card back in that deck
       * and shuffles the deck again. Server side only, like every effect: never
       * projected.
       */
      readonly card: {
        readonly itemId: string
        readonly sheetName: SheetName
      }
      readonly trade: number
      readonly marker: { readonly piece: BoardPiece; readonly historyId: string } | null
      readonly caravan?: { readonly piece: BoardPiece; readonly historyId: string }
      /**
       * What the build cost in production and what the city had to build with when it was made (the figure the
       * options showed, caravan and Building Program included). Engineering's second build in the city takes
       * its remaining production from them. Absent on an older record: no second build is offered then.
       */
      readonly cost?: number
      readonly production?: number
      /** Engineering's second build in this city: the record of the first build it shares the production with. */
      readonly engineering?: { readonly firstRecordId: string }
      /** The request ids of the We Love cards and tech boosts played as part of this build, oldest first: each is an action record of its own, which an undo of the build takes back newest first. */
      readonly embedded?: readonly string[]
    }
  | {
      readonly kind: 'build'
      readonly cityPieceId: string
      /** City Walls: no square and no new piece, the city marker is turned over to its walled side. */
      readonly item: WallsBuildItem
      /** The city marker (the same piece before and after), how it looked before and after, and the board history entry that turned it over. */
      readonly walls: {
        readonly pieceId: string
        readonly from: PieceFace
        readonly to: PieceFace
        readonly historyId: string
      }
      readonly trade: number
      readonly marker: { readonly piece: BoardPiece; readonly historyId: string } | null
      readonly caravan?: { readonly piece: BoardPiece; readonly historyId: string }
      /**
       * What the build cost in production and what the city had to build with when it was made (the figure the
       * options showed, caravan and Building Program included). Engineering's second build in the city takes
       * its remaining production from them. Absent on an older record: no second build is offered then.
       */
      readonly cost?: number
      readonly production?: number
      /** Engineering's second build in this city: the record of the first build it shares the production with. */
      readonly engineering?: { readonly firstRecordId: string }
      /** The request ids of the We Love cards and tech boosts played as part of this build, oldest first: each is an action record of its own, which an undo of the build takes back newest first. */
      readonly embedded?: readonly string[]
      /** Built for free with the Egyptians' ability: no production or trade was spent, and the ability's key is used this turn. */
      readonly free?: true
    }
  | {
      readonly kind: 'startBuildingProgram'
      readonly cityPieceId: string
      /** The city as the log named it, for example "Capital B3", kept for the undo line. */
      readonly cityLabel: string
      /** The centre square the marker was put on (the anchor square of a metropolis). */
      readonly square: { readonly column: number; readonly row: number; readonly label: string }
      /** The marker that was placed, where it went and the board history entry that placed it. */
      readonly pieceId: string
      readonly position: { readonly x: number; readonly y: number }
      readonly historyId: string
    }
  | {
      readonly kind: 'devoteToTheArts'
      readonly cityPieceId: string
      readonly cityLabel: string
      /** The culture added to the player's stock, which an undo takes off again. */
      readonly culture: number
      /** The Charles Darwin play that turned this city's culture into trade. */
      readonly darwinActivationId?: string
      /** The trade added instead, when Charles Darwin turned the city's culture into trade. */
      readonly trade?: number
      /** The once-per-turn marker Charles Darwin wrote, so an undo frees it. */
      readonly usedAction?: { readonly key: string; readonly turnNumber: number }
      /** The culture Akira Kurosawa's holders gained because of this devotion. */
      readonly kurosawa?: readonly KurosawaPayment[]
    }
  | {
      readonly kind: 'harvest'
      readonly cityPieceId: string
      readonly cityLabel: string
      /** The resource token that was put in the player's area: `wheat`, `silk`, `incense` or `iron`. */
      readonly resource: string
      /** The token that was placed and the board history entry that placed it. */
      readonly pieceId: string
      readonly historyId: string
      /** The squares the harvest could have used (`harvest-squares.ts`); absent in older saves. */
      readonly squares?: readonly string[]
      /** A card's extra action took an icon that was already harvested this turn. */
      readonly again?: boolean
      /** Angkor Wat's second harvest only: the record of the harvest it shares the city action with. */
      readonly pairedWith?: string
    }
  | {
      readonly kind: 'upgradeBuildings'
      /** Every building flipped, in the order it was flipped (board order). */
      readonly flipped: readonly {
        /** The basic building exactly as it stood, so an undo puts the same piece back. */
        readonly from: BoardPiece
        /** The map square both forms stand on. */
        readonly square: { readonly column: number; readonly row: number; readonly label: string }
        /** The upgraded piece that replaced it, where it went, and the two board history entries (the removal, the placement). */
        readonly pieceId: string
        readonly position: { readonly x: number; readonly y: number }
        readonly removedHistoryId: string
        readonly placedHistoryId: string
      }[]
    }

/**
 * What the resource abilities of the techs did (#327, slice 2), enough to take each back. Every one paid `spent`
 * (a token or a culture card each), which an undo puts back. Server side only, like every effect: the drawn card of
 * Philosophy and the discarded card of Monarchy are never projected.
 */
export type TechAbilityEffect =
  | {
      /** Animal Husbandry, Construction, Banking, Plastics: one city produces `amount` more this turn. */
      readonly kind: 'productionBoost'
      readonly tech: string
      readonly cityPieceId: string
      readonly cityLabel: string
      readonly amount: number
      readonly spent: readonly SpentResource[]
    }
  | {
      /** Pottery: one coin added to its counter (max 4). */
      readonly kind: 'pottery'
      readonly spent: readonly SpentResource[]
    }
  | {
      /** Philosophy: a Great Person gained, as a culture advance gains one: the cards drawn, those discarded faceup, the one kept and its marker. */
      readonly kind: 'philosophy'
      readonly spent: readonly SpentResource[]
      readonly drawn: readonly string[]
      readonly rejected: readonly string[]
      readonly kept: string | null
      readonly marker: GreatPersonMarker | null
    }
  | {
      /** Education: a free tech that may be learned in City Management (`TechGrant.phase`). */
      readonly kind: 'education'
      readonly spent: readonly SpentResource[]
      readonly grantId: string
    }
  | {
      /** Horseback Riding: the trade each player was given, as actually added. */
      readonly kind: 'horsebackRiding'
      readonly spent: readonly SpentResource[]
      readonly gained: number
      readonly targetId: string
      readonly targetGained: number
    }
  | {
      /** Mysticism: one coin token taken off the named counter of another player. */
      readonly kind: 'mysticism'
      readonly spent: readonly SpentResource[]
      readonly targetId: string
      readonly source: string
      /** The target's coin marker that left their area with a Sheet coin. */
      readonly marker?: TakenCoinMarker
    }
  | {
      /** Writing, Civil Service, Mass Media: a Spy paid to cancel something of another player, which the game only logs. */
      readonly kind: 'cancelAbility'
      readonly tech: string
      readonly spent: readonly SpentResource[]
      readonly targetId: string
      readonly note: string
    }
  | {
      /**
       * Gunpowder: the two tokens paid, then `obsolete` (an ancient or medieval wonder disabled: `wonder`, as Monarchy keeps it) or
       * `destroy` (a building removed from the board, exactly as it stood with the history entry that removed it, so an undo puts
       * it back).
       */
      readonly kind: 'gunpowder'
      readonly spent: readonly SpentResource[]
      readonly mode: 'obsolete' | 'destroy'
      readonly wonder?: { readonly pieceId: string; readonly label: string; readonly ownerId: string; readonly ownerUsername: string; readonly historyId: string; readonly anarchy?: GovernmentLoss }
      readonly building?: { readonly piece: BoardPiece; readonly label: string; readonly square: string; readonly historyId: string }
    }
  | {
      /** Metalworking: +3 attack on one of the player's own arena units, with the attack before and after so an undo can tell whether it was edited since. */
      readonly kind: 'metalworking'
      readonly spent: readonly SpentResource[]
      readonly battleId: string
      readonly arenaUnitId: string
      readonly before: number
      readonly after: number
      /** The face-off on the unit's front that the new attack made fight again, when there was one to fight again. */
      readonly refight?: ArenaRefight
    }
  | {
      /** Atomic Theory, "extra action with each city": every city of the player may act once more this turn (`extraCityActionFor`). */
      readonly kind: 'atomicTheory'
      readonly mode: 'extraActions'
      readonly spent: readonly SpentResource[]
    }
  | {
      /** Atomic Theory, nuke: the city and what stood in its outskirts, each exactly as it stood and with the board history entry that removed it. */
      readonly kind: 'atomicTheory'
      readonly mode: 'nuke'
      readonly spent: readonly SpentResource[]
      readonly cityPieceId: string
      readonly cityLabel: string
      readonly ownerId: string
      readonly removed: readonly { readonly piece: BoardPiece; readonly historyId: string }[]
    }
  | {
      /**
       * Agriculture: the capital marker turned over to the metropolis marker (walled when the capital was) on the capital's square and
       * the neighbouring one, as one board history entry. `from` and `to` are the faces, so the undo puts the capital back exactly as it
       * stood, walls and all.
       */
      readonly kind: 'agriculture'
      readonly spent: readonly SpentResource[]
      readonly cityPieceId: string
      /** The capital's square before ('B3'); the metropolis keeps the capital's square as its anchor. */
      readonly capitalSquare: string
      readonly direction: 'north' | 'west' | 'east' | 'south'
      readonly square: string
      readonly from: PieceFace
      readonly to: PieceFace
      readonly historyId: string
      readonly overbuilt?: readonly { readonly piece: BoardPiece; readonly historyId: string; readonly reserved: boolean }[]
      readonly figures?: readonly {
        readonly piece: BoardPiece
        readonly to: { readonly x: number; readonly y: number }
        readonly historyId: string
      }[]
    }
  | {
      /** Bureaucracy: one social policy may be switched during Research this turn. */
      readonly kind: 'bureaucracy'
      readonly spent: readonly SpentResource[]
    }
  | {
      /**
       * Monarchy: `obsolete` disabled one ancient wonder (`wonder`: the former owner and the board history entry of the
       * change, so an undo can restore it and the board Undo leaves it to the vote); `kill` discarded one unit card from the
       * target's hand, as it stood, so an undo can return it.
       */
      readonly kind: 'monarchy'
      readonly spent: readonly SpentResource[]
      readonly mode: 'obsolete' | 'kill'
      readonly wonder?: { readonly pieceId: string; readonly label: string; readonly ownerId: string; readonly ownerUsername: string; readonly historyId: string; readonly anarchy?: GovernmentLoss }
      readonly targetId?: string
      readonly killed?: UnitItem
      /** The card was one of the units drawn for a battle (in the battlehand), so an undo puts it back there too. */
      readonly inBattlehand?: true
    }

/** Culture Akira Kurosawa gave his holder for another player's devotion, kept for the undo. */
/**
 * What lies under a hut or village piece on the map once Zheng He's player has looked: the item, taken out
 * of the deck so that a shuffle cannot change it. Server only, never projected.
 */
export interface UnderToken {
  readonly pieceId: string
  readonly item: HutItem | VillageItem
  /** The map square the piece lay on when the player looked ("C2"), so a piece moved away can still be told apart. */
  readonly square?: string
}

/** What revealing a tech gave a civilization: culture, and free unit cards by their id and deck. */
export interface TechRevealEffect {
  readonly playerId: string
  readonly techName: string
  readonly culture: number
  readonly units: readonly { readonly itemId: string; readonly sheetName: SheetName }[]
  /**
   * Set on what is left of an effect when the tech was taken back but some of its reward could not be recovered
   * (culture that is spent, a unit card that left the hand): the reward was paid once and stays paid, so revealing the
   * same tech again does not pay it twice. Such a record carries no culture and no units, only the Germans' resources the player
   * does not have (`resourcesOwed`), which wait for the next reveal.
   */
  readonly paid?: true
  /** The Germans: free resources from the market still to be taken for the tech (`assisted-germans.ts`). */
  readonly resourcesOwed?: number
  /** The tokens the Germans took for it, so taking the tech back takes them back. */
  readonly resourceTokens?: readonly { readonly resource: string; readonly pieceId: string; readonly historyId: string }[]
}

/** One player's last Discard of barbarian units (`barbarianDiscards`). */
export interface BarbarianDiscard {
  readonly playerId: string
  /** The cards, by id and the item number they had: a reshuffle renumbers a card, so a match on both is the same card. */
  readonly units: readonly { readonly id: string; readonly itemNumber: number }[]
  readonly turnNumber: number
  /** Where the battle stood (`barbarianBattleKey`): the Undo closes when a battle starts or ends, even in the same turn. */
  readonly battleKey: string
}

/**
 * Which battle phase the game is in: the id of the battle on, or of the one that just ended, or none. A battle that starts or
 * ends changes it, so it differs again even when no battle is on at both moments.
 */
export function barbarianBattleKey(state: GameState): string {
  return state.battle !== null ? `on:${state.battle.id}` : `off:${state.endedBattle?.battle.id ?? 'none'}`
}

/** A battle a move started (`startedBattles`): the board entry of the move, the battle, and the ended battle it replaced. Server only. */
export interface StartedBattle {
  readonly historyId: string
  readonly battleId: string
  readonly endedBefore: EndedBattle | null
  /** The players of the battle, so a Redo of the move can start it again. */
  readonly attackerId: string
  /** A player, or `'barbarians'` for the fight for a village. */
  readonly opponentId: string
  /** The army that made the move, so a Redo can check that it still meets the opponent. */
  readonly moverId: string
  /** The Undo of the move called the battle off, and a Redo of the move starts it again. */
  readonly calledOff?: true
}

/**
 * The scouts an army's move killed on arrival (they stood alone on the square) and the loot claims it made, so the board Undo of
 * the move can bring the scouts back and remove the claims, and a Redo can do both again. Server only, never projected: it names
 * the killed figures' board entries.
 */
export interface StartedLoot {
  /** The board history entry of the army's move: the Undo that takes it back also takes the claims away. */
  readonly historyId: string
  /** The army that made the move and its player, so a Redo can check that it still stands alone with the scouts' square. */
  readonly moverId: string
  readonly attackerId: string
  /** The square the scouts stood on ("E4"). */
  readonly square: string
  /** Each owner whose scouts were killed, with the pieces. */
  readonly kills: readonly { readonly loserId: string; readonly pieceIds: readonly string[] }[]
  /** The scouts as taken off the board, one board entry each. */
  readonly removed: readonly RemovedPiece[]
  /** The claims the kill made (one per owner that had something to lose). */
  readonly claimIds: readonly string[]
  /** The Undo of the move took the kill back: a Redo of the move kills and gives the claims again. */
  readonly undone?: true
}

/** One hut or village a figure collected: the token's move into the player's area, and the card it gave. Server only. */
export interface TokenCollection {
  /** The board history entry that moved the token into the player's area. */
  readonly historyId: string
  readonly playerId: string
  readonly pieceId: string
  /** The card that went to the hand. */
  readonly itemId: string
  /** What lay under the token (Zheng He's look) before the draw, to be put back under it. */
  readonly under: UnderToken | null
  /** "J6": where the token lay. */
  readonly square: string
  /** Culture the collection gave (the Chinese for a hut), taken back with the token. Absent when it gave none. */
  readonly culture?: number
}

/**
 * An own army of a Roman or Chinese player ended its move on a village token, or (Romans) on another player's city: the
 * conquest the next battle that player wins with that army may settle (`conquest.ts`). At most one per player, a newer
 * qualifying move replaces it. Server only: it names a piece, so a projection must never carry it.
 */
export interface PendingConquest {
  readonly playerId: string
  /** The army that made the move. */
  readonly pieceId: string
  readonly column: number
  readonly row: number
  /** "B4": where it stands. */
  readonly square: string
  readonly kind: 'village' | 'city'
}

/** The civilizations whose conquests give an extra reward (the civ cards, issue #368). Any other civ only gets the village. */
export type ConquestCiv = 'Romans' | 'Chinese'

/**
 * A conquest the player won a battle for and has not answered yet: take the civ reward (the Romans' free advance, the
 * Chinese 3 culture) or leave it. Public in effect (the log says the battle was won), but only shown to its owner.
 */
export interface ConquestOffer {
  readonly id: string
  readonly playerId: string
  readonly kind: 'village' | 'city'
  readonly square: string
  /** The player's civilization name (`''` before one is chosen); only the Romans and the Chinese have an extra reward. */
  readonly civ: string
}

/**
 * An open offer as its owner sees it: `blocked` says why accepting is stopped now (a card choice waiting, a hand over its
 * size), `nothing` why a Roman advance has nothing to move (no leader marker on the track, or already on the last space),
 * in which case accepting only closes the offer.
 */
export interface ConquestOfferView extends Omit<ConquestOffer, 'playerId'> {
  readonly blocked: string | null
  readonly nothing: string | null
  /** A village offer whose token is no longer on the square: accepting then gives only the civ's extra (if it has one). */
  readonly villageGone: boolean
}

/**
 * A Friendly Barbarian hut that was drawn and not answered yet (issue #411): a free unit of any unlocked type, or a free army or
 * scout on the square where the hut lay. Public in effect (the log says it was found), shown to its owner to answer.
 */
export interface BarbarianOffer {
  readonly id: string
  readonly playerId: string
  readonly square: string
  readonly column: number
  readonly row: number
  /**
   * The turn in which a figure taken from this offer may not move. Absent when it may move at once: the Zulu found the hut
   * with a city in Start of Turn (and on offers saved before this field).
   */
  readonly lockedTurn?: number
}

/** One answer to a barbarian offer, and why it is stopped now (`null` when it can be chosen). */
export interface BarbarianChoiceView {
  readonly choice: 'army' | 'scout' | 'infantry' | 'artillery' | 'mounted' | 'aircraft' | 'none'
  readonly label: string
  readonly blocked: string | null
}

export interface BarbarianOfferView {
  readonly id: string
  readonly square: string
  readonly choices: readonly BarbarianChoiceView[]
}

/** A hut or village piece a draw can be made from (`drawTokens` in the view). Positions are public. */
export interface DrawTokenView {
  readonly pieceId: string
  readonly sheet: SheetName
  /** What the button says: the square ("J6"), or "C2 (in cash1981's area)" for a piece that was read on C2 and moved. */
  readonly label: string
}

export interface KurosawaPayment {
  readonly playerId: string
  readonly culture: number
  /** The Akira Kurosawa play that caused this payment. */
  readonly cardActionId?: string
  /** Paid when he was revealed after the devotion (`late-reveal.ts`): the undo of that play takes it back. */
  readonly late?: true
}

/** The wonder a wonder build drew into the market, for its undo: the card, the piece that was placed and the history entry that placed it. */
export interface DrawnWonder {
  readonly item: Item
  readonly pieceId: string
  readonly historyId: string
}

/**
 * One applied assisted action. `id` is the client's `requestId`, which is what
 * makes a retry, a refresh or a second tab harmless. `phase` and `turnNumber`
 * stay on the record so a later "reopen phase" can find what belongs to it.
 */
export interface AssistedActionRecord {
  /** Available protection before the action, even if it was still hidden. Private. */
  readonly kingAtAction?: string | null
  /** Whether Dr. Martin Luther King was faceup and unblocked for the player when the action was taken. Private. */
  readonly kingFaceupAtAction?: boolean
  /** Exact saved revision before the action (not inferred from its last log line). */
  readonly beforeRevision?: number
  /** Actual submitted choices, private like the effect. */
  readonly selectedInputs?: unknown
  readonly id: string
  readonly kind: AssistedActionKind
  readonly playerId: string
  readonly turnNumber: number
  readonly phase: TurnPhase
  /** The key written to the player's `PlayerTurn.usedActions`, or `null` for a repeatable action. */
  readonly usageKey: string | null
  readonly at: string | null
  /** The public log line the action wrote. */
  readonly logId: string
  /** `cancelled`: Mark Twain cancelled it and the game was rewound to before it. The record stays, so the city has acted. */
  readonly status: 'applied' | 'undone' | 'cancelled' | 'superseded'
  readonly effect: AssistedEffect
  /** The Ada Lovelace play whose extra city action this record consumed. */
  readonly lovelaceCreditId?: string
  /**
   * Set when the card had already been used this turn and the player confirmed
   * using it again. The record then shares the first use's `usageKey`, which is
   * freed only when no applied record holds it any more.
   */
  readonly confirmedRepeat?: boolean
}

/** One entry of `PlayerView.you.availableActions`: the viewer's own button state. */
export interface AvailableAction {
  /** Private payment options for the viewer's own hand and player area only. */
  readonly payment?: {
    readonly cost: readonly (string | null)[]
    readonly options: readonly ResourcePaymentOption[]
  }
  readonly action: AssistedActionKind
  readonly label: string
  /** The phase tab the button belongs to; `'ANY'` for an action that works in every phase. */
  readonly phase: TurnPhase | 'ANY'
  /** Listed under every phase tab, as it is played in any player's movement. */
  readonly anyPlayersMovement?: boolean
  /** The heading it is listed under in its tab. */
  readonly group: string
  /** What the button says when "Use <label>" is not it. */
  readonly buttonText?: string
  /** The tech card this action belongs to, when it is a button. Safe for the viewer. */
  readonly techName?: string
  readonly status: AssistedStatus
  /** A readable sentence, also when `status` is `ready`. */
  readonly reason: string
  /**
   * Whether a `used` action may be pressed again after the player confirms it.
   * False for a rule that allows the action once per turn and gives no second
   * use (a social policy, a wonder): the button is disabled instead of asking.
   * True for a card that can grant another use, where the player is the override.
   */
  readonly repeatable: boolean
  /** A ready action that the player should think twice about, for example a culture card over the hand size. */
  readonly warning?: string
}

/** An assisted action as everybody may read it. No effect, no hut or piece identity. */
export interface PublicAssistedAction {
  readonly id: string
  readonly kind: AssistedActionKind
  readonly label: string
  readonly playerId: string
  readonly username: string
  readonly turnNumber: number
  readonly phase: TurnPhase
  /** `cancelled`: Mark Twain cancelled it and the game was rewound to before it. The record stays, so the city has acted. */
  readonly status: 'applied' | 'undone' | 'cancelled' | 'superseded'
  /** The public log line, as it was written. */
  readonly text: string
  readonly logId: string
  /** Present, and true, for a use the player confirmed after the card was used this turn. Not secret. */
  readonly confirmedRepeat?: boolean
}

/** What revealing a civilization put in place, as ids and pieces to take back. */
export interface CivRevealSetup {
  /** Starting units drawn into the hand. Empty when the player already had units. */
  readonly unitIds: readonly string[]
  /** The other civilization cards, discarded when this one was chosen. */
  readonly discardedCivIds: readonly string[]
  /** Pieces placed on the board: the starting tile, the leader marker and Egypt's wonder. */
  readonly pieceIds: readonly string[]
  /** Egypt's own starting wonder, taken off the deck. */
  readonly wonders: readonly Item[]
  /** Set on the reveal that completed the table and dealt the shared wonders. */
  readonly dealt?: {
    readonly wonders: readonly Item[]
    readonly pieceIds: readonly string[]
  }
  /** The civilization's travel speed bonus (Spain) written into `stats.mvmt`: what it was and what the reveal set it to. */
  readonly mvmt?: { readonly before: string; readonly set: string }
  /** Recorded only when the starting tech raised the mounted level. */
  readonly mounted?: { readonly before: number; readonly set: number }
}

/**
 * House rules are public before joining and fixed at creation. Catalog and creator text have no engine effect.
 * Only a rule the game enforces carries an automation identifier (`house-rules.ts`).
 */
export interface HouseRule {
  readonly automation?: HouseRuleAutomation
  readonly id: string
  readonly title: string
  readonly description: string
  readonly catalogId: string | null
}

export function usesTileChoice(state: Pick<GameState, 'live' | 'houseRules'>): boolean {
  return state.live === true && state.houseRules.some((rule) => rule.automation === 'tileChoice')
}

/** A victory reached against the computer, and the turn it was reached in (`victory.ts`). */
export interface ReachedVictory {
  readonly playerId: string
  readonly kind: 'tech' | 'culture' | 'economic'
  readonly turnNumber: number
}

/** Who has confirmed a live game may start, and until when the others can. */
export interface ReadyCheck {
  /** ISO time after which the players who did not answer lose their seats; `null` when the caller gave no time. */
  readonly deadline: string | null
  readonly readyPlayerIds: readonly string[]
}

/** A proposal to end a live game. It passes when every player in the game has agreed. */
export interface EndVote {
  readonly proposedBy: string
  /** The username the proposal names as winner, or `null` to end without one. */
  readonly winner: string | null
  readonly agreedPlayerIds: readonly string[]
}

/** A kick counting down against the player the game waits for. */
export interface PendingKick {
  readonly targetId: string
  readonly byId: string
  readonly deadline: string
  /** What the game waited for when the kick started (`waitingOn`): it is called off once that changes. */
  readonly waitingKey: string
}

/** A kick that was called off, remembered so that taking it back resumes the countdown. */
export interface CalledOffKick extends PendingKick {
  readonly remainingMs: number
  readonly calledOffAt: string
}

/** How a live game was lost: the player who ran out of time or left. Everybody else won. */
export interface Forfeit {
  readonly reason: 'kick' | 'left'
  readonly playerId: string
  readonly username: string
  readonly at: string
}

export interface GameState {
  readonly cancellations?: CancellationHistory
  readonly id: string
  readonly name: string
  readonly gameType: GameType
  /**
   * ISO timestamp of when the game was created, stamped by the server. `null`
   * for games saved before the field existed (migrated games show no date).
   * Public data, like `winner`.
   */
  readonly createdAt: string | null
  readonly numOfPlayers: number
  /**
   * A private game (issue #348): the account ids allowed to join, the creator included. Absent on a public game,
   * where anyone may take a free seat. Ids only, so nothing here is a hidden-information leak.
   */
  readonly invitedPlayerIds?: readonly string[]
  /**
   * A live game (issue #473): everybody plays in one sitting. Fixed at creation and absent on a turn-based game, so
   * nothing about those changes. A live game starts when every seat is taken and everybody has confirmed they are ready
   * (`actions/live.ts`), and once started it ends when all players agree or at a military victory.
   */
  readonly live?: boolean
  /**
   * A game against the computer (issue #195): a victory of any kind ends it (`settleVictory`, human 2026-12-25 and 2027-01-01). Absent on
   * a game between people, which only a military victory ends by itself.
   */
  readonly vsComputer?: boolean
  /** How hard the computer of such a game plays; absent means normal. */
  readonly computerLevel?: ComputerLevel
  /**
   * Set while the person in a new game against the computer has not said which civilizations to play (`chooseCivilizations`).
   * No civilization card is dealt and the computer waits.
   */
  readonly civChoiceOpen?: true
  /** Cancellations the computer tried and was refused, so that it does not ask again (issue #195). No view carries it. */
  readonly computerDeclined?: readonly string[]
  /** The ready check of a full live game that has not started yet; `null` or absent when none is running. */
  readonly readyCheck?: ReadyCheck | null
  /** Account ids the host of a live table has refused a seat: they cannot take one here again. Absent when none. */
  readonly refusedPlayerIds?: readonly string[]
  /** The open proposal to end a started live game; `null` or absent when none is open. */
  readonly endVote?: EndVote | null
  /** Absent on a turn-based game, and on a live game made before clocks. */
  readonly clock?: GameClock
  readonly kick?: PendingKick | null
  readonly calledOffKick?: CalledOffKick | null
  /** The usernames that won, when a live game ended by a kick or by leaving. `winner` is then their names joined. */
  readonly winners?: readonly string[]
  readonly forfeit?: Forfeit
  /** The house rules chosen at creation (issue #402). Public, never changed afterwards; `[]` for none. */
  readonly houseRules: readonly HouseRule[]
  /** Only the explorer sees the preview. Deck identities stay on the server. */
  readonly pendingTileOffer?: import('./actions/tile-choice.js').TileOffer
  /** The unrated game the play went on in after somebody left this one (issue #522). */
  readonly continuedAs?: string
  /** The finished game this one was copied from. */
  readonly continuedFrom?: string
  /** Against the computer: the culture, tech and economic victories reached, which decide the game when their turn is over. */
  readonly reachedVictories?: readonly ReachedVictory[]
  /** The pairs behind the tiles placed under the tile choice rule, for Undo. Server only. */
  readonly chosenTileOffers?: readonly import('./actions/tile-choice.js').ChosenTile[]
  /** Expected play pace chosen at creation (issue #448). Public metadata only; `null` when unspecified. */
  readonly pace: GamePace | null
  /** Chosen at creation and never changed: the game counts nowhere in the highscore. Absent on a rated game. */
  readonly unrated?: boolean
  /** The reputation a player needs to join this live game (issue #473). Absent when anybody may. */
  readonly minReputation?: number
  readonly active: boolean
  readonly winner: string | null
  /** The deck. Java: `PBF.items`. */
  readonly items: readonly Item[]
  /** Java: `PBF.discardedItems` — what a reshuffle draws back from. */
  readonly discardedItems: readonly Item[]
  /**
   * Hut and village items set aside under the pieces on the map by Zheng He's look (`zheng-he.ts`). Server
   * only: a projection must never carry it. Absent until a first look.
   */
  readonly underTokens?: readonly UnderToken[]
  /**
   * Hut and village tokens a figure collected by moving onto them (issue #364), so the board Undo can put the token
   * back and return the card. Server only: it names the drawn card, so a projection must never carry it.
   */
  readonly tokenCollections?: readonly TokenCollection[]
  /**
   * The battles a move started by ending on another player's figures, so the board Undo of the move can call the battle off. Server
   * only, never projected: `endedBefore` is the ended battle the new one replaced, with the real unit cards of its arena.
   */
  readonly startedBattles?: readonly StartedBattle[]
  /** The scout kills of moves (`loot.ts`, `StartedLoot`): server only, never projected. */
  readonly startedLoot?: readonly StartedLoot[]
  /**
   * The barbarian units each player's last Discard put on the discard pile, so a player who discarded them by mistake can take
   * them back (`undoDiscardBarbarians`): one record per player, with the turn and the battle phase it was made in.
   * The Undo closes when that player draws barbarians again, the turn or the battle changes, or a unit leaves the pile. Server
   * only: the view carries only whether the Undo is open.
   */
  readonly barbarianDiscards?: readonly BarbarianDiscard[]
  /** What the first reveal of a tech gave its player (Germans, Greeks), so taking the tech back takes it back. Server only, never projected. */
  readonly techRevealEffects?: readonly TechRevealEffect[]
  /** The conquests an army may have made with its last move (Romans, Chinese), one per player. Server only, never projected. */
  readonly pendingConquests?: readonly PendingConquest[]
  /** The conquests won and not answered yet. Each owner sees their own in the view (`you.conquestOffers`), nobody else's. */
  readonly conquestOffers?: readonly ConquestOffer[]
  /** The Friendly Barbarian huts found and not answered yet. Each owner sees their own in the view (`you.barbarianOffers`). */
  readonly barbarianOffers?: readonly BarbarianOffer[]
  /**
   * The loot the winners of battles have received and not taken yet (`loot.ts`). The winner sees theirs with the effects open
   * (`you.lootClaims`), everyone a summary (`lootClaims`); the hidden-item picks and what was taken never leave the server.
   */
  readonly lootClaims?: readonly LootClaim[]
  readonly players: readonly Playerhand[]
  /** Java: `withdrawnPlayers` — the hands of players who have withdrawn. */
  readonly withdrawnPlayers: readonly Playerhand[]
  /** Techs are chosen rather than drawn, so everyone sees the whole list. */
  readonly techs: readonly TechItem[]
  readonly socialPolicies: readonly SocialPolicyItem[]
  /**
   * Java: `publicTurns`, keyed on `turnNumber + username`. It stores a masked
   * public copy until each phase is revealed.
   */
  readonly publicTurns: Readonly<Record<string, PlayerTurn>>
  readonly log: readonly GameLogEntry[]
  /**
   * Every assisted action performed, with what it spent and gained. The
   * `effect` inside is for undo only and is never part of a projection.
   */
  readonly assistedActions: readonly AssistedActionRecord[]
  /** Explicit free-text trade negotiations; no reducer interprets the terms. */
  readonly tradeOffers: readonly TradeOffer[]
  /** The board and the pieces on it. Every player sees the whole board. */
  readonly board: Board
  readonly rng: Rng
  /**
   * Keys the item numbers a public log line carries for a hidden tech or social
   * policy (`uniqueItemNumber`). Server only: a projection must never carry it,
   * or the numbers could be matched against the tech list again.
   */
  readonly logSecret: string
  /**
   * The free-unit credits an Aztec player holds, by player id: two for every Great Person gained, one spent per free
   * unit drawn (`assisted-aztecs.ts`). Absent or missing for a player means none. Server only: a projection must never
   * carry it; the owner sees only the "N of M left" of the buttons.
   */
  readonly aztecFreeUnits?: Readonly<Record<string, number>>
  /**
   * The free buildings a Spanish player was given for exploring, one per tile: the board entry that laid the tile and who
   * explored it (`spanish-credit.ts`). What is left is these minus the applied `spanishBuild` records. Server only: a
   * projection must never carry it; the owner sees only the "N of M left" of the availability text.
   */
  readonly spanishFreeBuildings?: readonly { readonly playerId: string; readonly historyId: string }[]
  /** The next `itemNumber`. Java: `ItemReader.itemCounter`, a global AtomicInteger. */
  readonly itemCounter: number
  /**
   * Whether the start-of-game ancient wonders have been dealt onto the board.
   * The deal happens once, when the last civilization is revealed. This flag is
   * the authority for that — a wonder *piece* on the board is not, because a
   * moderator may place wonder art from the palette, which must not cancel the
   * deal.
   */
  readonly wondersDealt: boolean
  /**
   * The first turn `turnStatus` looks at. Every turn below it counts as finished
   * for everybody. A game that was played with the old baton gets it set to the
   * turn it had reached when it was migrated (`migrateGameState`), read from
   * every player's records and not only the baton holder's, so it does not start
   * over at turn 1 and a player who never wrote an early turn cannot hold the
   * current turn back. 1 by default.
   */
  readonly chatOrdersStartTurn: number
  /**
   * The start player the engine last put in place (the marker moving to them at
   * the start of a turn, or a game being migrated from the old baton), by player
   * id. It is only the fallback of `startPlayerOf`, used when the marker is
   * missing or lies outside every player's area. Public. Null until then.
   */
  readonly startPlayerId: string | null
  /**
   * Who started each turn, turn number to username, so the title of an old turn
   * stays right after the marker has moved on. Also the guard that stops a turn
   * from being started twice. Public. Empty until the first turn is started.
   */
  readonly turnStarters: Readonly<Record<number, string>>
  /**
   * The public turn orders of the old baton view have been copied into the
   * timeline. True for a game created by this code. Nothing changes it after a game
   * is loaded; `migrateGameState` still derives it for a save that lacks it, so
   * that old saves load as before. Public, but not in the view.
   */
  readonly legacyOrdersCopied: boolean
  /**
   * The orders revealed before versions were stored have been copied into the
   * timeline. True for a game created by this code, false for a loaded game
   * that lacks it. Nothing changes it after a game is loaded; it is kept only so
   * that old saves load as before. Public, but not in the view.
   */
  readonly legacyRevealsCopied: boolean
  /**
   * Spain's +1 travel speed is part of the typed Movement (`3`, not `2+1`). True for a game created by this code and for a save
   * that `migrateGameState` has converted; absent in an older save, which is converted once on its next load. After that a
   * Movement typed by hand is never rewritten. Public, but not in the view.
   */
  readonly spanishMovementMigrated?: boolean
  /**
   * The currently active battle, or null if no battle is in progress.
   * At most one battle may be active per game at a time.
   */
  readonly battle: Battle | null
  /**
   * The battle most recently ended with "End battle", kept so the player who
   * ended it can undo an accidental press. `null` when there is nothing to
   * undo. Cleared when a new battle is initiated; no other action expires it.
   * Never sent to a client as is: the view carries `endedBy` (`battleUndo`)
   * and a copy with every id scrubbed (`lastBattle`).
   */
  readonly endedBattle: EndedBattle | null
  /**
   * Monotonically increasing revision counter. Incremented by `applyToGame`
   * on every write. Used to detect concurrent edits: the server returns 409
   * if the client's `rev` does not match the stored one.
   */
  readonly rev: number
}

export interface EmptiedBattlehand {
  readonly playerId: string
  readonly unitIds: readonly string[]
  /** Those that were face down in the hand before End battle revealed them. */
  readonly hiddenIds: readonly string[]
}

/** A battle that was ended and can still be brought back by `endedBy`. */
export interface EndedBattle {
  /** The battle exactly as it stood when it was ended, arena included. */
  readonly battle: Battle
  /** The player who pressed End battle, and the only one who may undo it. */
  readonly endedBy: string
  /**
   * Per-side totals as they stood at End battle, the ones its log line
   * reports. Frozen because the combat bonus follows the board, which keeps
   * changing. Null for a battle ended before they were kept.
   */
  readonly summary: readonly BattleSideSummary[] | null
  /** The fortification marker the end removed (Fame and Fortune p. 7), exactly as it stood, so an undo puts it back. */
  readonly fortification?: BoardPiece
  /** The Code of Laws coin the winner earned for this battle, so an undo takes it off again. */
  readonly codeOfLawsCoin?: TechCoinGrant
  /** What the Aztecs gained for this battle (3 trade for a win, 1 culture per killed unit), so an undo takes it off again. */
  readonly aztecs?: { readonly playerId: string; readonly trade: number; readonly culture: number }
  /** The killed Chinese unit (its arena unit id) the Chinese saved after this battle, so an undo marks it killed again. */
  readonly chineseSaved?: string
  /** The cards of the killed units this end discarded, so a save can take one back and an undo all of them. */
  readonly killedDiscarded?: readonly DiscardedKilledCard[]
  /** The battlehands this end revealed and emptied (the living units, in order), so an undo gives them back. */
  readonly emptiedBattlehands?: readonly EmptiedBattlehand[]
  /** The barbarian units this end put on the discard pile, so an undo gives them back to who played them. */
  readonly barbariansDiscarded?: { readonly playerId: string; readonly units: readonly { readonly id: string; readonly itemNumber: number }[] }
  /** The players whose killed units a Reveal battlehand has named, or who drew a new battlehand since: those cards are not listed again (#415). */
  readonly killedRevealed?: readonly string[]
  /**
   * The conquests this end settled: the offers it made (an undo removes the ones still open, and is refused for one that was
   * answered) and the pending conquests it used up (an undo gives them back, so ending the battle again can offer again).
   */
  readonly conquest?: { readonly offerIds: readonly string[]; readonly pending: readonly PendingConquest[] }
  /** The loot claim this end made for the winner. Undoing the end removes it, and is refused once anything was taken from it. */
  readonly lootClaimId?: string
  /** Set when the attacker beat a defended capital: the attacker's player id. It ends the game (`victory.ts`). */
  readonly militaryVictory?: string
  /** The loser's figures on the battle square that the end killed, taken off the board; an undo puts them back. */
  readonly killedFigures?: readonly RemovedPiece[]
  /** Saved arena units that kept or returned a winning army. Undo the end before undoing that save. */
  readonly armySavingUnits?: readonly string[]
  /**
   * The winner's unsaved deaths (less those Nightingale has saved since), the most armies the square could lose and the armies
   * actually lost, for End battle undo and Nightingale's saves and their undo.
   */
  readonly winnerLosses?: {
    readonly playerId: string
    readonly killed: number
    readonly cap: number
    readonly removed: readonly RemovedPiece[]
  }
  /** The city this end razed (the defender lost a non-capital city) with what it took along, in the order removed; an undo puts them back. */
  readonly razed?: { readonly cityLabel: string; readonly removed: readonly RemovedPiece[] }
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export function findPlayer(state: GameState, playerId: string): Playerhand | undefined {
  return state.players.find((player) => player.playerId === playerId)
}

/**
 * New in the port, no Java counterpart. Who is on turn, and which phase of
 * their turn they should be working on. Derived only from public `done` flags
 * and the start marker, never order text, so it is safe in `PlayerView` for
 * every viewer, not just the active player.
 */
export interface ActiveTurnStatus {
  readonly playerId: string
  readonly username: string
  readonly turnNumber: number
  readonly phase: TurnPhase
  /**
   * Everybody who has not finished the current turn and the phase they are on.
   * Public, derived from the `done` flags.
   */
  readonly waitingFor: readonly WaitingFor[]
  /** The username of whoever started this turn, `null` when there is nobody. Public. */
  readonly startPlayer: string | null
  /**
   * `'setup'` while the holder was picked by the setup stage (issue #374): a player passed the turn on in setup and this
   * one still has to choose their civilization or do their setup. Absent otherwise.
   */
  readonly stage?: 'setup'
}

/**
 * There is no baton: the turn belongs to `turnHolder`, and the turn number and
 * phase come from `turnStatus`. `null` when there are no active players, and while
 * the game has not started (`gameHasStarted`): a lobby has no turn yet.
 */
export function activeTurnStatus(state: GameState): ActiveTurnStatus | null {
  if (!gameHasStarted(state)) return null
  const picked = turnHolderStage(state)
  if (picked === undefined) return null
  const holder = picked.holder
  const status = turnStatus(state)
  const phase = status.players.find((player) => player.playerId === holder.playerId)?.phase
  return {
    playerId: holder.playerId,
    username: holder.username,
    turnNumber: status.currentTurn,
    // The holder has not finished the earliest open phase, so it is their first
    // open phase too. `SOT` only satisfies the type.
    phase: phase ?? 'SOT',
    waitingFor: status.waitingFor,
    startPlayer: startPlayerName(state, status.currentTurn),
    ...(picked.stage === 'setup' ? { stage: 'setup' as const } : {}),
  }
}

export function findPlayerByUsername(
  state: GameState,
  username: string,
): Playerhand | undefined {
  return state.players.find((player) => player.username === username)
}

/** Java: `misc.SecurityCheck.hasUserAccess` — is the player in this game. */
export function hasUserAccess(state: GameState, playerId: string): boolean {
  return state.players.some((player) => player.playerId === playerId)
}

export function findLogEntry(state: GameState, logId: string): GameLogEntry | undefined {
  return state.log.find((entry) => entry.id === logId)
}

/** Replaces one log entry and leaves the rest alone. */
export function withLogEntry(state: GameState, entry: GameLogEntry): GameState {
  return {
    ...state,
    log: state.log.map((existing) => (existing.id === entry.id ? entry : existing)),
  }
}

/** Replaces one player hand and leaves the rest alone. */
export function withPlayer(state: GameState, player: Playerhand): GameState {
  return {
    ...state,
    players: state.players.map((existing) =>
      existing.playerId === player.playerId ? player : existing,
    ),
  }
}

// ---------------------------------------------------------------------------
// Status board (issue #43) — read-only derived numbers
// ---------------------------------------------------------------------------

/**
 * Where a player's leader marker sits on the culture track, or `null` when it
 * has not been placed yet (no civilization chosen, no colour, or the marker is
 * off the track). The marker itself is placed by `placeLeaderMarker` in
 * `actions/player.ts` when a civilization is revealed.
 */
export function cultureMarkerLevelOf(state: GameState, playerId: string): number | null {
  const player = findPlayer(state, playerId)
  if (player === undefined) return null
  return cultureMarkerOf(state, player)?.step ?? null
}

/**
 * How many city pieces (capital, city or metropolis, walled or not) belong to a
 * player. A city's colour is read off its asset id — for example "cities/redcity2"
 * belongs to Red (see `pieceColorOf`). A city piece still lying in a player area
 * is a marker waiting to be placed (the Chinese walled capital, the Indian
 * metropolis), not a city, and is not counted (see `ownCityPieces`). There is no
 * equivalent for `building` pieces: the manifest has one generic image per building
 * type, with no per-colour artwork, so `buildingCountOf` below falls back to
 * `placedBy` instead.
 */
export function cityCountOf(state: GameState, playerId: string): number {
  const player = findPlayer(state, playerId)
  if (player === undefined || player.color === null) return 0
  return ownCityPieces(state, player).length
}

/**
 * How many building pieces belong to a player. Buildings carry no per-colour
 * artwork (see {@link cityCountOf}), so ownership is read off `placedBy`
 * instead — who put the piece on the board. Pieces can be moved by anyone
 * afterwards, same as any other board piece, so this undercounts a building
 * that changed hands after being moved; there is no stronger signal in the
 * board model to attribute it by.
 */
export function buildingCountOf(state: GameState, playerId: string): number {
  return state.board.pieces.filter(
    (piece) => piece.category === 'building' && piece.placedBy === playerId,
  ).length
}

/**
 * The stats with the derived numbers filled in: `combat` is computed from the
 * board, MIC, government and civilization (issue #197), and Bank, Adam Smith
 * and Great People coins from public board/card eligibility (issues #241 and
 * #253). A legacy Bank value is retained as a floor for compatibility.
 */
function derivedStats(state: GameState, player: Playerhand): PlayerStats {
  return {
    ...player.stats,
    coinSources: coinSourcesOf(state, player),
    combat: combatBonusOf(state, player),
    cultureHandSize: cultureHandSizeOf(state, player),
  }
}

function withDerivedStats(state: GameState, player: Playerhand): Playerhand {
  return { ...player, stats: derivedStats(state, player) }
}

// ---------------------------------------------------------------------------
// Projections — what a given player gets to see
// ---------------------------------------------------------------------------

/**
 * A blank pyramid occupant as an opponent sees it: the slot only, never the
 * placed card's name. See `OpaquePlayerhand.pyramidPlacements`.
 */
export interface PublicPyramidPlacement {
  readonly slot: 1 | 2 | 3 | 4 | 5
}

/** What other players see of a hand: counts, not contents. */
export interface PublicHandCounts {
  readonly cultureCards: number
  readonly huts: number
  readonly villages: number
  readonly greatPersons: number
  readonly units: number
}

/**
 * The six public Great Person marker types (`great people/<type>`), matching the
 * artwork under `packages/web/public/board/great people/`.
 */
export type GreatPersonMarkerType =
  | 'artist'
  | 'builder'
  | 'general'
  | 'humanitarian'
  | 'merchant'
  | 'scientist'

/**
 * One card of an opponent's hand as the table may see it: the number every public line about it carries, a culture
 * card's level and a unit's type (which their backs show), and a Great Person's marker type once gained (omitted while
 * a multi-draw choice is unresolved). Never the card itself, and no id.
 */
export interface OpaqueHandCard {
  readonly category: keyof PublicHandCounts
  /** Absent in an old game whose numbers give the cards away (`numberedInCatalogueOrder`). */
  readonly itemNumber?: number
  readonly cultureLevel?: 1 | 2 | 3
  /** On the card back of every unit card, so public. */
  readonly unitType?: UnitType
  /** Public from the matching Great Person marker on the board; omitted while a multi-draw choice is unresolved. */
  readonly greatPersonType?: GreatPersonMarkerType
  /** Name of a Great Person card that its owner has already revealed (`!item.hidden`). Absent while hidden. */
  readonly revealedName?: string
  /** Card-front image filename (`itemImage(item)`) for a revealed Great Person. Absent while hidden. */
  readonly revealedImage?: string
  /** Printed effect text of a revealed Great Person, for tooltip display. Absent while hidden. */
  readonly revealedDescription?: string
}

export interface OpaquePlayerhand {
  readonly playerId: string
  readonly username: string
  readonly color: string | null
  readonly playernumber: number
  readonly gameCreator: boolean
  readonly yourTurn: boolean
  /** The civilization is public as soon as it has been revealed. */
  readonly civilization: CivItem | null
  readonly numberOfItemsInHand: number
  /** Counts of the five public hand categories; no item data or order. */
  readonly publicHand: PublicHandCounts
  /** The same cards one by one, ordered by item number (by category, level and type where no number is sent): never in draw order. */
  readonly handCards: readonly OpaqueHandCard[]
  /** How many of the hand's units are of each type; the unit type is on the card back, so it is public. */
  readonly unitTypes: Readonly<Record<UnitType, number>>
  readonly numberOfTechsChosen: number
  readonly numberOfBarbarians: number
  readonly numberOfSocialPolicies: number
  /**
   * How many units are drawn for a battle. Which ones stay hidden until they are placed in the arena or the
   * battlehand is revealed.
   */
  readonly numberOfBattlehandUnits: number
  /**
   * The units of the opponent's side not yet placed in the arena, named to the owner of an active The Oracle in a battle
   * (`oracleSightOf`): their battlehand, or the barbarian units when this player controls the barbarians being fought.
   * Absent otherwise.
   */
  readonly oracleBattlehand?: readonly UnitItem[]
  /** `oracleBattlehand` holds barbarian units, not this player's battlehand. */
  readonly oracleBarbarians?: true
  /**
   * Revealed techs only. Java: `getTechsForAllPlayers` filtered on
   * `!isHidden()`, which is how the tech pyramid becomes public.
   */
  readonly revealedTechs: readonly TechItem[]
  /**
   * Revealed social policies only (issue #140), the mirror of
   * `revealedTechs`. Java had no public social-policy projection — the
   * in-repo `revealSocialPolicy` is the port-only feature that publishes one —
   * so a hidden policy stays private and only `numberOfSocialPolicies` is
   * public until its owner reveals it.
   */
  readonly revealedSocialPolicies: readonly SocialPolicyItem[]
  /**
   * Great Persons placed face-down as a blank pyramid occupant. The *slot* is
   * public — everyone sees the pyramid layout — but the card's identity is
   * not: Sir Isaac Newton's printed effect places the card "facedown" as a
   * "blank" tech card, so the name is stripped in `opaque()` below.
   */
  readonly pyramidPlacements: readonly PublicPyramidPlacement[]
  /** The status board (issue #43) is public, unlike the rest of the hand. */
  readonly stats: PlayerStats
  /** Effective stacking from the typed base, revealed techs and public bonuses only. */
  readonly stackingLimit: number
  readonly government: Government
  /** Derived from the board, so it cannot drift out of step. See `state.ts`. */
  readonly cultureMarkerLevel: number | null
  readonly cityCount: number
  readonly buildingCount: number
  /**
   * Each city's production estimate with its arithmetic. Derived from the public
   * board and from revealed cards only (see `city-production.ts`), so an opponent
   * gets the same figures a spectator would.
   */
  readonly cities: readonly CityProduction[]
}

/**
 * A game created before item numbers were shuffled (November 2026) numbered its cards in catalogue order, the technologies
 * last: there one known number gives away which card every other number is.
 */
const numberedInCatalogueOrder = (state: GameState): boolean =>
  state.techs.length > 8 && state.techs.every((tech, index) => tech.itemNumber > (state.techs[index - 1]?.itemNumber ?? -Infinity))

const UNIT_TYPE_ORDER: Readonly<Record<UnitType, number>> = {
  infantry: 0,
  artillery: 1,
  mounted: 2,
  aircraft: 3,
}

const GREAT_PERSON_MARKER_TYPES: Readonly<Record<string, GreatPersonMarkerType>> = {
  'great people/artist': 'artist',
  'great people/builder': 'builder',
  'great people/general': 'general',
  'great people/humanitarian': 'humanitarian',
  'great people/merchant': 'merchant',
  'great people/scientist': 'scientist',
}

function greatPersonMarkerTypeOf(item: Item): GreatPersonMarkerType | undefined {
  const assetId = greatPersonMarkerAssetId(item)
  return assetId === undefined ? undefined : GREAT_PERSON_MARKER_TYPES[assetId]
}

function opaqueHandCards(
  items: readonly Item[],
  pendingGreatPersonIds: ReadonlySet<string>,
  numbered: boolean,
): readonly OpaqueHandCard[] {
  const cards = items
    .flatMap((item): (OpaqueHandCard & { readonly itemNumber: number })[] => {
      const { itemNumber } = item
      if (item.kind === 'cultureI') return [{ category: 'cultureCards', itemNumber, cultureLevel: 1 }]
      if (item.kind === 'cultureII') return [{ category: 'cultureCards', itemNumber, cultureLevel: 2 }]
      if (item.kind === 'cultureIII') return [{ category: 'cultureCards', itemNumber, cultureLevel: 3 }]
      if (item.kind === 'hut') return [{ category: 'huts', itemNumber }]
      if (item.kind === 'village') return [{ category: 'villages', itemNumber }]
      if (item.kind === 'greatperson') {
        const isPending = pendingGreatPersonIds.has(item.id)
        const greatPersonType = isPending ? undefined : greatPersonMarkerTypeOf(item)
        const revealed = !isPending && !item.hidden
        const image = revealed ? itemImage(item) : null
        return [{
          category: 'greatPersons',
          itemNumber,
          ...(greatPersonType === undefined ? {} : { greatPersonType }),
          ...(revealed
            ? {
                revealedName: item.name,
                ...(image === null ? {} : { revealedImage: image }),
                ...(item.description === null || item.description === '' ? {} : { revealedDescription: item.description }),
              }
            : {}),
        }]
      }
      return isUnit(item) ? [{ category: 'units', itemNumber, unitType: item.kind }] : []
    })
  if (numbered) return cards.sort((a, b) => a.itemNumber - b.itemNumber)
  // Sorted by category, level and type: the order by number would say as much as the number does, and hand order shows the draws
  return cards
    .map(({ itemNumber: _hidden, ...card }): OpaqueHandCard => card)
    .sort((a, b) =>
      a.category.localeCompare(b.category)
      || (a.cultureLevel ?? 0) - (b.cultureLevel ?? 0)
      || (a.unitType === undefined ? -1 : UNIT_TYPE_ORDER[a.unitType]) - (b.unitType === undefined ? -1 : UNIT_TYPE_ORDER[b.unitType])
      || (a.greatPersonType ?? '').localeCompare(b.greatPersonType ?? '')
      || (a.revealedName ?? '').localeCompare(b.revealedName ?? ''),
    )
}

function opaque(state: GameState, player: Playerhand, viewerId: string): OpaquePlayerhand {
  const oracleSight = oracleSightOf(state, viewerId, player.playerId)
  const pendingGreatPersonIds = new Set(
    livePendingRewards(player)
      .filter((reward) => reward.kind === 'greatPerson')
      .flatMap((reward) => reward.candidateIds),
  )
  return {
    playerId: player.playerId,
    username: player.username,
    color: player.color,
    playernumber: player.playernumber,
    gameCreator: player.gameCreator,
    yourTurn: player.yourTurn,
    civilization: player.civilization,
    numberOfItemsInHand: player.items.length,
    publicHand: {
      cultureCards: player.items.filter((item) => item.kind === 'cultureI' || item.kind === 'cultureII' || item.kind === 'cultureIII').length,
      huts: player.items.filter((item) => item.kind === 'hut').length,
      villages: player.items.filter((item) => item.kind === 'village').length,
      greatPersons: player.items.filter((item) => item.kind === 'greatperson').length,
      units: player.items.filter(isUnit).length,
    },
    handCards: opaqueHandCards(player.items, pendingGreatPersonIds, !numberedInCatalogueOrder(state)),
    unitTypes: {
      infantry: player.items.filter((item) => item.kind === 'infantry').length,
      artillery: player.items.filter((item) => item.kind === 'artillery').length,
      mounted: player.items.filter((item) => item.kind === 'mounted').length,
      aircraft: player.items.filter((item) => item.kind === 'aircraft').length,
    },
    numberOfTechsChosen: player.techsChosen.length,
    numberOfBarbarians: player.barbarians.length,
    numberOfSocialPolicies: player.socialPolicies.length,
    numberOfBattlehandUnits: player.battlehand.length,
    ...(oracleSight === undefined
      ? {}
      : { oracleBattlehand: oracleSight.units, ...(oracleSight.barbarians ? { oracleBarbarians: true as const } : {}) }),
    revealedTechs: player.techsChosen.filter((tech) => !tech.hidden),
    revealedSocialPolicies: player.socialPolicies.filter((policy) => !policy.hidden),
    pyramidPlacements: player.pyramidPlacements.map((placement) => ({ slot: placement.slot })),
    stats: derivedStats(state, player),
    stackingLimit: stackingLimitOf(state, player),
    government: player.government,
    cultureMarkerLevel: cultureMarkerLevelOf(state, player.playerId),
    cityCount: cityCountOf(state, player.playerId),
    buildingCount: buildingCountOf(state, player.playerId),
    cities: cityProductionsOf(state, player),
  }
}

/** One log entry as everyone may see it. The item contents are gone. */
export interface PublicLogEntry {
  readonly superseded?: boolean
  readonly id: string
  readonly username: string
  readonly logType: LogType | null
  readonly publicLog: string
  /** Present on the line of an assisted action, so anyone can ask to undo it. */
  readonly assistedActionId?: string
}

export function toPublicLog(entry: GameLogEntry): PublicLogEntry {
  return {
    ...(entry.superseded === undefined ? {} : { superseded: entry.superseded }),
    id: entry.id,
    username: entry.username,
    logType: entry.logType,
    publicLog: entry.publicLog,
    ...(entry.assistedActionId === undefined ? {} : { assistedActionId: entry.assistedActionId }),
  }
}

export function publicTradeOffers(state: GameState): readonly PublicTradeOffer[] {
  const currentTurn = turnStatus(state).currentTurn
  return state.tradeOffers.map((offer) => ({
    id: offer.id,
    senderId: offer.senderId,
    senderUsername: findPlayer(state, offer.senderId)?.username ?? offer.senderId,
    recipientIds: offer.recipientIds,
    recipientUsernames: offer.recipientIds.map((id) => findPlayer(state, id)?.username ?? id),
    open: offer.open,
    responses: offer.responses.map((response) => ({
      playerId: response.playerId,
      username: findPlayer(state, response.playerId)?.username ?? response.playerId,
      action: response.action,
    })),
    chosenId: offer.chosenId,
    chosenUsername: offer.chosenId === null ? null : (findPlayer(state, offer.chosenId)?.username ?? offer.chosenId),
    terms: offer.terms,
    turnNumber: offer.turnNumber,
    phase: offer.phase,
    status: offer.status === 'pending' && (
      offer.turnNumber < currentTurn ||
      findPlayer(state, offer.senderId) === undefined ||
      offer.recipientIds.every((id) => findPlayer(state, id) === undefined)
    ) ? 'expired' : offer.status,
    parentOfferId: offer.parentOfferId,
    createdAt: offer.createdAt,
    resolvedAt: offer.resolvedAt,
    logId: offer.logId,
  }))
}

/** The viewer's own hand, plus the same derived board numbers opponents get. */
/** An answer on whether something can be done now: the status of a button, and why. */
export interface NowAnswer {
  readonly status: AssistedStatus
  readonly reason: string
}

/**
 * The choices behind the Start of Turn actions that need one, with the engine's own
 * answer on each. Own view only, blanked for a replayed revision.
 */
/** One figure of the viewer that can found a city or send its square to one. */
export interface ScoutView {
  readonly pieceId: string
  /** The square it stands on, for example "E5". */
  readonly square: string
  /** What the square is, or `null` when the map data has no terrain for it. */
  readonly terrain: string | null
  /** A scout, or an army (the Republic's armies found cities, and the English gather as scouts). */
  readonly figure: 'scout' | 'army'
  /** The city it sends its square to this turn: the one chosen, else the capital; `null` without a capital on the map or on a centre of an own city. */
  readonly assignedTo: string | null
  /** Whether `assignedTo` is the capital because no city was chosen. */
  readonly assignedByDefault: boolean
  /** Whether it can send its square at all: a scout, or an English army, not on a centre of the player's own city. */
  readonly canSend: boolean
  /** Whether it can found a city where it stands, and every reason it cannot. */
  readonly found: {
    readonly ok: boolean
    readonly reasons: readonly string[]
    /** Huts a Zulu city explores at once. */
    readonly zuluHuts: readonly string[]
    /** Squares of the city-states next to it that founding disbands (house rule "City next to city state"). */
    readonly cityStates?: readonly string[]
  }
}

/** A building the player may build for free, with every square in their cities where it can stand. */
export interface FreeBuildingChoice {
  readonly assetId: string
  readonly label: string
  readonly squares: readonly {
    readonly cityPieceId: string
    readonly cityLabel: string
    readonly column: number
    readonly row: number
    readonly label: string
    /** The player's own building, wonder or Great Person on the square, which the free building replaces (a limited building in a city that has one). Absent for an empty square. */
    readonly replaces?: ReplacedPiece
    /** Something to tell the player about this square before they pick it. */
    readonly note?: string
  }[]
}

export interface StartOfTurnView {
  readonly government: NowAnswer & {
    readonly current: Government
    /** The governments that can be taken now, and whether each goes through Anarchy. */
    readonly options: readonly GovernmentOption[]
    readonly canEnterAnarchy: boolean
  }
  /** The Feudalism harvest, only while the government is Feudalism. */
  readonly feudalism:
    | (NowAnswer & {
        /** Each city of the player with what its outskirts hold, read from the tile data. */
        readonly cities: readonly {
          readonly pieceId: string
          readonly label: string
          readonly choices: readonly {
            readonly resource: string
            /** "Wheat at C4 and D5". */
            readonly label: string
            readonly available: boolean
            readonly unavailableReason: string | null
          }[]
        }[]
      })
    | null
  readonly invest: NowAnswer & {
    /** The coin counters that hold a coin which can be invested. */
    readonly coins: readonly { readonly key: string; readonly label: string; readonly coins: number }[]
    readonly cards: readonly {
      readonly key: InvestmentCard
      readonly label: string
      readonly ability: string
      readonly thresholds: readonly number[]
      /** The markers on the card now. */
      readonly markers: number
    }[]
    /** Every coin the player has, printed ones included. */
    readonly totalCoins: number
  }
  /**
   * A. P. Giannini's free building after an invest, `null` unless his card is faceup and active. The choices
   * name the viewer's own cities and the buildings they have unlocked: own view only.
   */
  readonly giannini: (NowAnswer & { readonly choices: readonly FreeBuildingChoice[] }) | null
  /**
   * The Spanish free basic building for a tile explored: `null` unless the viewer is Spanish and holds a credit. Its
   * reason says "N of M left"; the credit itself is server-only. Own view only, like the choices, which are basic
   * buildings (unlocked or not) with every legal square of the viewer's cities.
   */
  readonly spanish: (NowAnswer & { readonly choices: readonly FreeBuildingChoice[] }) | null
  /**
   * The "Free building" house rule: one entry per tech whose free building is still to be built, with the building and
   * every legal square of the viewer's cities. Absent in a game without the rule. Own view only.
   */
  readonly houseFreeBuildings?: readonly (NowAnswer & {
    readonly techName: string
    readonly choices: readonly FreeBuildingChoice[]
  })[]
  /** Taj Mahal's free building, `null` unless the viewer owns an active Taj Mahal. The choices are like Giannini's. */
  readonly tajMahal: (NowAnswer & { readonly choices: readonly FreeBuildingChoice[] }) | null
  /** The Great Wall's free City Walls: the own cities that may take them. `null` unless the viewer owns an active Great Wall. */
  readonly greatWall: (NowAnswer & { readonly cities: readonly { readonly pieceId: string; readonly label: string }[] }) | null
  /** The Hanging Gardens' free figure: the square of the wonder and which figures can be put on it. `null` unless the viewer owns an active Hanging Gardens. */
  readonly hangingGardens:
    | (NowAnswer & {
        readonly square: string | null
        readonly figures: readonly { readonly kind: 'army' | 'scout'; readonly available: boolean; readonly reason: string | null }[]
      })
    | null
  /** The cities the player has and may have: building one needs fewer than the limit. */
  readonly cityLimit: { readonly have: number; readonly max: number }
  /** The player's own cities on the map, for choosing where a scout sends its square. */
  readonly cities: readonly { readonly pieceId: string; readonly label: string }[]
  /** Whether founding a city and sending a square can be done now: only in the player's open Start of Turn. */
  readonly scoutsNow: NowAnswer
  /** The figures that can found a city or send their square to one, with what stops them. */
  readonly scouts: readonly ScoutView[]
  /** Free techs the player may learn in this Start of Turn. */
  readonly techGrants: readonly {
    readonly id: string
    readonly source: string
    readonly level: 1 | 2 | 3 | 4 | 5 | null
    readonly allowedTechNames?: readonly string[]
    /** `CM` for a free tech learned in City Management (Education), `MOVEMENT` for the Russian sacrifice; absent for the Start of Turn. */
    readonly phase?: 'CM' | 'MOVEMENT' | 'ANY'
    /** Whether revealing a tech now uses it up: the player's open phase is the phase it is learned in. */
    readonly usableNow: boolean
  }[]
}

export interface PlayerViewSelf extends Omit<Playerhand, 'pendingRewards' | 'setup'> {
  /**
   * The setup steps still to do before turn 1 (issue #374), or `null` when the player has none (a game saved before setup,
   * or setup is finished). Only ever the viewer's own, and blanked for a replayed revision.
   */
  readonly setup: SetupView | null
  /** Effective stacking from the typed base, revealed techs, Russia and active Louis Pasteur. */
  readonly stackingLimit: number
  /** Whether the viewer's last Discard of barbarian units can still be taken back. */
  readonly canUndoBarbarianDiscard: boolean
  /**
   * The card choices waiting for the viewer, each with its candidate cards.
   * Only ever the viewer's own: an opponent or a spectator gets no such field,
   * not even a count.
   */
  readonly pendingRewards: readonly PendingRewardView[]
  /**
   * The viewer's own open conquest offers (a won battle for a village or a city, as the Romans or the Chinese). Only ever the
   * viewer's own, like `pendingRewards`; empty for a replayed revision.
   */
  readonly conquestOffers: readonly ConquestOfferView[]
  /** The viewer's own open Friendly Barbarian offers, with each answer and why it is stopped. Empty for a replayed revision. */
  readonly barbarianOffers: readonly BarbarianOfferView[]
  /** The loot the viewer has won and not finished with, with the effects open to them. Only ever the viewer's own; empty for a replayed revision. */
  readonly lootClaims: readonly LootClaimView[]
  /**
   * The killed units the viewer may save as the Chinese after the battle that has just ended, or null. Only ever the
   * viewer's own; null for a replayed revision.
   */
  readonly chineseSave: ChineseSaveView | null
  readonly cultureMarkerLevel: number | null
  readonly cityCount: number
  /**
   * How many social policies the viewer may hold and holds (issue #378): counts only, no policy name. Own view only, like
   * `setup`; `null` for a replayed revision. The opponents' view keeps `numberOfSocialPolicies`.
   */
  readonly socialPolicySlots: SocialPolicySlots | null
  readonly buildingCount: number
  /** The viewer's cities, as `OpaquePlayerhand.cities` gives them for everybody. */
  readonly cities: readonly CityProduction[]
  /** The stored trade after the city collection, or the guess (trade so far plus city trade) before it. */
  readonly tradeEstimate: TradeEstimate
  /**
   * The Great Person card types the viewer cannot use for now (issue #241): they
   * have tokens of the type on the map and every one is blockaded. Derived from
   * the public board and the viewer's colour, never from the hand, and not part
   * of `OpaquePlayerhand`.
   */
  readonly blockadedGreatPersonTypes: readonly string[]
  /** The governments the viewer may take because a blockade of the Pyramids lifted; `null` when there is no such choice. */
  readonly pyramidsChoice: readonly Government[] | null
  /**
   * What the viewer can press right now, one entry per assisted action. Only
   * ever built for the viewer's own player: it depends on their hand and on
   * the resource tokens they hold, so nobody else gets it.
   */
  readonly availableActions: readonly AvailableAction[]
  /**
   * The culture event and Great Person cards in the viewer's hand that can be played
   * at some time, each with whether it can be played now. Names cards from the hand,
   * so it is the own view only: never for another player or a spectator, and blanked
   * for a replayed revision.
   */
  readonly playableCards: readonly PlayableCard[]
  /** The choices behind the Start of Turn actions. Own view only; `null` for a replayed revision. */
  readonly startOfTurn: StartOfTurnView | null
  /**
   * What each of the viewer's cities can build now (assisted Build). Derived
   * from the viewer's revealed techs and trade, so it exists on the own view only:
   * never on `OpaquePlayerhand`, never for a spectator, and blanked for a replayed
   * revision.
   */
  readonly buildOptions: readonly CityBuildOptions[]
  /** Where a Great Person marker waiting in the viewer's player area may be placed (issue #474). Own view only. */
  readonly greatPersonSquares?: readonly BuildSquare[]
  /**
   * What the viewer can do with each city besides building: start a Building
   * Program, devote it to the arts and harvest a resource. Own view only, like
   * `buildOptions`.
   */
  readonly cityActions: readonly CityActionOptions[]
  /**
   * The techs the viewer cannot research now, by name, with the reason (#461): the trade is too low, or this Research
   * phase's tech is chosen. Free techs are never listed. Names hidden choices, so own view only; blanked for a replayed
   * revision.
   */
  readonly researchRefusals: Readonly<Record<string, string>>
  /** Notre-Dame's second research, `null` without an active Notre-Dame. Own view only. */
  readonly notreDame: NotreDameView | null
  /**
   * The building families the viewer can flip to their upgraded form now: the
   * upgraded tech is revealed and a basic building stands in one of their cities.
   * Own view only, because it depends on the viewer's techs; empty for a viewer
   * with no such building.
   */
  readonly upgradeOptions: readonly UpgradeFamilyOption[]
  /**
   * The armies and scouts a Build placed in the City Management that is open now, with the squares each
   * can still be put on without an undo. Own view only, like `buildOptions`; empty otherwise.
   */
  readonly repositionableFigures: readonly RepositionableFigure[]
}

/**
 * The game state seen by one player: their own hand in the clear, the others'
 * as counts, the deck as a count only, and a log where other people's draws
 * appear in public form alone.
 */
export interface PlayerView {
  readonly cancellations?: CancellationView
  /** Great Person kills waiting for the opponents to say whether they cancel (issue #470). Public. */
  readonly pendingKills?: readonly PendingKillView[]
  readonly id: string
  readonly name: string
  readonly gameType: GameType
  readonly numOfPlayers: number
  /** The game's house rules, public to every viewer. */
  readonly houseRules: readonly HouseRule[]
  /** Expected play pace (issue #448), public to every viewer; `null` when unspecified. */
  readonly pace: GamePace | null
  /** Set only for a game that counts nowhere in the highscore. */
  readonly unrated?: boolean
  /** The unrated game the play went on in after somebody left this one (issue #522). */
  readonly continuedAs?: string
  /** Set only for a game against the computer (issue #195). */
  readonly vsComputer?: boolean
  /** Set only when its computer does not play at the normal level. */
  readonly computerLevel?: ComputerLevel
  /** Set only for the person asked which civilizations to play against the computer: what they can ask for. */
  readonly civChoice?: { readonly civilizations: readonly string[] }
  /** Set only for a live game that asks for a reputation to join. */
  readonly minReputation?: number
  /** Set only for a live game (issue #473), with the two below; a turn-based view carries none of the three. */
  readonly live?: boolean
  readonly started?: boolean
  /** Usernames that have confirmed, and the deadline; `null` when no ready check is running. Public. */
  readonly readyCheck?: { readonly deadline: string | null; readonly ready: readonly string[] } | null
  /** Set only for a viewer the host of this live table has refused a seat. Nobody else is told who was refused. */
  readonly refusedYou?: true
  /** The open proposal to end the game, by username; `null` when none is open. Public. */
  readonly endVote?: { readonly proposedBy: string; readonly winner: string | null; readonly agreed: readonly string[] } | null
  readonly clock?: ClockView | null
  readonly kick?: { readonly target: string; readonly by: string; readonly deadline: string } | null
  readonly forfeit?: { readonly reason: 'kick' | 'left'; readonly username: string }
  readonly active: boolean
  readonly winner: string | null
  readonly numberOfItemsInDeck: number
  readonly numberOfDiscardedItems: number
  /** The hut and village pieces Draw Hut and Draw Village can be made from: every one on a map square, and a moved one that has something under it. */
  readonly drawTokens: readonly DrawTokenView[]
  readonly you: PlayerViewSelf | null
  readonly opponents: readonly OpaquePlayerhand[]
  /** Whose turn it is and which phase they should be working on. */
  readonly activeTurn: ActiveTurnStatus | null
  readonly techs: readonly TechItem[]
  /** Only the exploring seat sees the preview. It is never part of the shared board or its history. */
  readonly board: Board & { readonly tileOffer?: import('./actions/tile-choice.js').TileOffer['preview'] }
  /** Derived from the player list, so it cannot drift out of step. */
  readonly boardAreas: readonly BoardArea[]
  /**
   * Buildings, Great Person tokens and wonders an enemy figure stands on (issue #241).
   * Derived from the public board alone, so every player gets the same list.
   */
  readonly blockadedPieceIds: readonly string[]
  /** Squares locked by Communism for the current turn, public. */
  readonly communismLocks: readonly { readonly column: number; readonly row: number }[]
  /** The outskirts each Brandenburg Gate in effect keeps clear of other players' figures, public. */
  readonly brandenburgZones: readonly BrandenburgZone[]
  readonly log: readonly (PublicLogEntry | GameLogEntry)[]
  /** Assisted actions already performed, public summary only. */
  readonly assistedActions: readonly PublicAssistedAction[]
  readonly tradeOffers: readonly PublicTradeOffer[]
  /**
   * The active battle, or null. The arena is fully public — both sides see all
   * units once placed. Units NOT in the arena remain subject to existing
   * hidden-info rules (the hand, private techs).
   */
  readonly battle: Battle | null
  /** Set while the ended battle can still be undone, by `endedBy` alone. */
  readonly battleUndo: { readonly endedBy: string } | null
  /**
   * The battle most recently ended, as it stood when it ended, so everyone
   * can still see how it finished. Null while a battle is active, before any
   * battle has ended, and once a new battle starts or the ended one is undone.
   */
  readonly lastBattle: LastBattleView | null
  /**
   * Per-side totals derived from the arena. Empty when no battle is active.
   * Derived rather than stored so it cannot drift out of step.
   */
  readonly battleSummary: readonly BattleSideSummary[]
  /** The loot claims of won battles: who won it from whom and how much is left. No effects and nothing taken: those are the winner's (`you.lootClaims`). */
  readonly lootClaims: readonly LootClaimSummary[]
  /** A private game (issue #348): only invited players can join. */
  readonly private?: boolean
  /** Whether the viewer is permitted to take a seat: false for a private game they are not invited to. It does not say a seat is free; combine with `you === null` and the seat count. */
  readonly mayJoin?: boolean
  /** Colors a joining player may pick (only the withdrawn player's color when its seat locks the color). */
  readonly availableColors?: readonly string[]
  /** Current revision counter — sent back so the client can include it in writes. */
  readonly rev: number
}

/**
 * Whether a player taking over the `withdrawn` seat must keep its color. Once
 * the game has started the color is fixed; before the start it is still fixed
 * when the withdrawn hand carries color-bound state (a revealed civilization or
 * any piece it placed), because the leader marker and the culture track find
 * their pieces by the player's color and a different color would orphan them.
 */
export function withdrawnSeatLocksColor(state: GameState, withdrawn: Playerhand): boolean {
  return (
    gameHasStarted(state) ||
    withdrawn.civilization !== null ||
    state.board.pieces.some((piece) => piece.placedBy === withdrawn.playerId)
  )
}

/**
 * Colors a player joining `state` may choose: when a seat was vacated and its
 * color is locked (see {@link withdrawnSeatLocksColor}) the replacement must
 * take that withdrawn player's color; otherwise any unused color in
 * `PLAYER_COLORS`.
 */
export function availablePlayerColors(state: GameState): readonly string[] {
  const withdrawn = state.withdrawnPlayers[0]
  if (withdrawn !== undefined && withdrawnSeatLocksColor(state, withdrawn)) {
    return withdrawn.color === null ? [] : [withdrawn.color]
  }
  const taken = new Set(state.players.map((player) => player.color))
  return PLAYER_COLORS.filter((color) => !taken.has(color))
}

/** The clocks as every player and spectator sees them, by username. */
export interface ClockView extends TimeControl {
  readonly leftMs: Readonly<Record<string, number>>
  readonly running: string | null
  readonly since: string | null
}

function clockViewOf(state: GameState): ClockView | null {
  const clock = state.clock
  if (clock === undefined) return null
  return {
    bankSeconds: clock.bankSeconds,
    incrementSeconds: clock.incrementSeconds,
    leftMs: Object.fromEntries(
      state.players.map((player) => [player.username, clock.leftMs[player.playerId] ?? clock.bankSeconds * 1000]),
    ),
    running: state.players.find((player) => player.playerId === clock.running)?.username ?? null,
    since: clock.since,
  }
}

/** The live-game fields of a view: nothing at all for a turn-based game. Usernames only, all of it public. */
function liveViewOf(state: GameState): Pick<PlayerView, 'live' | 'started' | 'readyCheck' | 'endVote' | 'clock' | 'kick' | 'forfeit'> {
  if (state.live !== true) return {}
  const namesOf = (ids: readonly string[]): readonly string[] =>
    state.players.filter((player) => ids.includes(player.playerId)).map((player) => player.username)
  const { readyCheck, endVote } = state
  return {
    live: true,
    started: gameHasStarted(state),
    readyCheck: readyCheck == null ? null : { deadline: readyCheck.deadline, ready: namesOf(readyCheck.readyPlayerIds) },
    endVote: endVote == null ? null : {
      proposedBy: namesOf([endVote.proposedBy])[0] ?? '',
      winner: endVote.winner,
      agreed: namesOf(endVote.agreedPlayerIds),
    },
    clock: clockViewOf(state),
    kick: state.kick == null ? null : {
      target: namesOf([state.kick.targetId])[0] ?? '',
      by: namesOf([state.kick.byId])[0] ?? '',
      deadline: state.kick.deadline,
    },
    ...(state.forfeit === undefined ? {} : { forfeit: { reason: state.forfeit.reason, username: state.forfeit.username } }),
  }
}

/**
 * Whether `viewerId` is allowed to take a seat: any viewer in a public game,
 * only an invited player in a private one (issue #348). Never a viewer the host of a live table has refused.
 */
export function mayJoinGame(state: GameState, viewerId: string | undefined): boolean {
  if (viewerId !== undefined && state.refusedPlayerIds?.includes(viewerId) === true) return false
  if (state.invitedPlayerIds === undefined) return true
  return viewerId !== undefined && viewerId !== '' && state.invitedPlayerIds.includes(viewerId)
}

/**
 * The final arena of an ended battle, public to every viewer. Its units were
 * face up in the arena while the battle ran; what is new is that their cards
 * are now back in hidden hands. So no id survives: no card, slot or battle id,
 * and not the card's log number. The log lines and the numbers on face-down
 * hand cards can still tell which card is which.
 * Departed units are left out, except the ones Florence Nightingale saved (`savedDeparted`).
 */
export interface LastBattleView {
  readonly endedBy: string
  /** Per-side totals at End battle, the same the log line gives. */
  readonly summary: readonly BattleSideSummary[]
  /** The side the end-of-battle rule names the winner; a draw goes to the defender. */
  readonly winner: BattleSideId | null
  /** Every unit has `id` and `unit.id` set to `<side>-<position>`, `itemNumber` 0 and no arrival. */
  readonly arena: readonly ArenaUnit[]
  /** The units Florence Nightingale saved that another unit had replaced on their front, so none is in the arena. */
  readonly savedDeparted: readonly ArenaUnit[]
  /** The player id of the attacker who beat a defended capital: a military victory. Public (a line says so too). Absent otherwise. */
  readonly militaryVictory?: string
}

/** The winner by remaining HP plus combat bonus; a draw goes to the defender. */
export function battleWinner(summaries: readonly BattleSideSummary[]): BattleSideSummary | null {
  const attacker = summaries.find((s) => s.side === 'attacker')
  const defender = summaries.find((s) => s.side === 'defender')
  if (attacker === undefined || defender === undefined) return null
  return attacker.totalHealth + attacker.combatBonus > defender.totalHealth + defender.combatBonus
    ? attacker
    : defender
}

function lastBattleOf(state: GameState): LastBattleView | null {
  const ended = state.endedBattle
  if (ended === null || state.battle !== null) return null
  const summary = ended.summary ?? summariesOf(state, ended.battle)
  return {
    endedBy: ended.endedBy,
    summary,
    winner: battleWinner(summary)?.side ?? null,
    arena: ended.battle.arena.map((u): ArenaUnit => {
      const id = `${u.side}-${u.position}`
      return { ...u, id, unit: { ...u.unit, id, itemNumber: 0 }, arrival: null }
    }),
    savedDeparted: ended.battle.departedUnits
      .filter((u) => u.killed && u.saved === true)
      .map((u, index): ArenaUnit => {
        const id = `${u.side}-departed-${index}`
        return { ...u, id, unit: { ...u.unit, id, itemNumber: 0 }, arrival: null }
      }),
    ...(ended.militaryVictory === undefined ? {} : { militaryVictory: ended.militaryVictory }),
  }
}

/** Derived per-side totals for the active battle. Exported for `endBattleAction`'s winner check. */
export function battleSummaries(state: GameState): readonly BattleSideSummary[] {
  return state.battle === null ? [] : summariesOf(state, state.battle)
}

function summariesOf(state: GameState, battle: Battle): readonly BattleSideSummary[] {

  const sides = [
    { sideId: 'attacker' as const, side: battle.attacker },
    { sideId: 'defender' as const, side: battle.defender },
  ]

  const cityDefence = cityDefenceOf(state, battle)
  return sides.map(({ sideId, side }) => {
    // A killed unit stays in the arena until the battle ends (issue #71, so a
    // kill can be undone) but should not count toward the living totals.
    const units = battle.arena.filter((u) => u.side === sideId && !u.killed)
    const player = findPlayer(state, side.playerId)
    const label =
      side.kind === 'barbarians'
        ? 'Barbarians'
        : (player?.username ?? side.playerId)
    const defence = sideId === 'defender' ? cityDefence : null
    const cardBonus = (battle.cardBonuses ?? [])
      .filter((bonus) => side.kind === 'player' && bonus.playerId === side.playerId)
      .reduce((sum, bonus) => sum + bonus.amount, 0)
    const combatBonus =
      (side.kind === 'player' && player !== undefined ? combatBonusOf(state, player) : 0) +
      (defence?.total ?? 0) +
      cardBonus
    return {
      side: sideId,
      kind: side.kind,
      playerId: side.playerId,
      label,
      unitCount: units.length,
      totalHealth: units.reduce((sum, u) => sum + u.health, 0),
      totalAttack: units.reduce((sum, u) => sum + u.attack, 0),
      combatBonus,
      cityDefence: defence,
    }
  })
}

/**
 * The viewer's pending rewards with the candidate cards looked up in their hand.
 * A reward with no candidate left in the hand is not shown (`livePendingRewards`).
 */
function pendingRewardViews(player: Playerhand): readonly PendingRewardView[] {
  return livePendingRewards(player).map(({ candidateIds, ...reward }) => ({
    ...reward,
    candidates: candidateIds.flatMap((id) => {
      const item = player.items.find((candidate) => candidate.id === id)
      return item === undefined ? [] : [item]
    }),
  }))
}

/**
 * Why the viewer's last Discard of barbarian units cannot be taken back, or `undefined` when it can: they hold no barbarians
 * again, the turn and the battle are those of the Discard, and every discarded unit is still on the discard pile.
 */
export function barbarianDiscardUndoBlock(state: GameState, playerId: string): string | undefined {
  const last = state.barbarianDiscards?.find((record) => record.playerId === playerId)
  if (last === undefined) return 'You have no discard of barbarian units to take back.'
  const player = findPlayer(state, playerId)
  if (player === undefined) return 'You are not in this game.'
  if (player.barbarians.length > 0) return 'You hold barbarian units again: discard them before taking back the earlier ones.'
  if (last.turnNumber !== turnStatus(state).currentTurn || last.battleKey !== barbarianBattleKey(state)) {
    return 'The turn or the battle has moved on since you discarded the barbarian units, so they cannot be taken back.'
  }
  if (last.units.some(({ id, itemNumber }) => !state.discardedItems.some((item) => item.id === id && item.itemNumber === itemNumber))) {
    return 'The discarded units are no longer all on the discard pile (a reshuffle took them), so they cannot be taken back.'
  }
  return undefined
}

export function toPlayerView(
  state: GameState,
  viewerId: string,
  /** `logLimit` keeps only the newest lines of `log`: the page asks the paged log endpoints for history (#410). */
  options: { readonly logLimit?: number } = {},
): PlayerView {
  const player = findPlayer(state, viewerId)
  const you: PlayerViewSelf | null =
    player === undefined
      ? null
      : {
          ...withDerivedStats(state, player),
          stackingLimit: stackingLimitOf(state, player),
          canUndoBarbarianDiscard: barbarianDiscardUndoBlock(state, viewerId) === undefined,
          cultureMarkerLevel: cultureMarkerLevelOf(state, viewerId),
          cityCount: cityCountOf(state, viewerId),
          socialPolicySlots: socialPolicySlots(state, player),
          buildingCount: buildingCountOf(state, viewerId),
          cities: cityProductionsOf(state, player),
          tradeEstimate: tradeEstimateOf(state, player),
          blockadedGreatPersonTypes: blockadedGreatPersonTypes(state, player),
          pyramidsChoice: pyramidsChoiceOf(state, player),
          availableActions: availableActionsFor(state, viewerId),
          playableCards: playableCardsOf(state, player),
          startOfTurn: startOfTurnViewOf(state, player),
          buildOptions: buildOptionsOf(state, player),
          greatPersonSquares: greatPersonSquaresOf(state, player),
          cityActions: cityActionsOf(state, player),
          researchRefusals: researchRefusalsOf(state, player),
          notreDame: notreDameViewOf(state, player),
          upgradeOptions: upgradeOptionsOf(state, player),
          repositionableFigures: repositionableFiguresOf(state, player),
          pendingRewards: pendingRewardViews(player),
          conquestOffers: conquestOfferViewsOf(state, player),
          barbarianOffers: barbarianOfferViewsOf(state, player),
          lootClaims: lootClaimViewsOf(state, player),
          chineseSave: chineseSaveViewOf(state, player),
          setup: setupViewOf(state, player),
        }
  return {
    id: state.id,
    name: state.name,
    gameType: state.gameType,
    numOfPlayers: state.numOfPlayers,
    active: state.active,
    winner: state.winner,
    houseRules: state.houseRules,
    pace: state.pace ?? null,
    ...(state.unrated === true ? { unrated: true } : {}),
    ...(state.vsComputer === true ? { vsComputer: true } : {}),
    ...(state.continuedAs === undefined ? {} : { continuedAs: state.continuedAs }),
    ...(state.computerLevel === undefined ? {} : { computerLevel: state.computerLevel }),
    ...(state.civChoiceOpen === true && player !== undefined
      ? { civChoice: { civilizations: state.items.flatMap((item) => (item.kind === 'civ' ? [item.name] : [])).sort() } }
      : {}),
    ...(state.minReputation === undefined ? {} : { minReputation: state.minReputation }),
    ...liveViewOf(state),
    ...(state.refusedPlayerIds?.includes(viewerId) === true ? { refusedYou: true as const } : {}),
    numberOfItemsInDeck: state.items.length,
    numberOfDiscardedItems: state.discardedItems.length,
    drawTokens: drawTokensOf(state),
    you,
    opponents: state.players
      .filter((player) => player.playerId !== viewerId)
      .map((player) => opaque(state, player, viewerId)),
    activeTurn: activeTurnStatus(state),
    techs: state.techs,
    board: player && state.active && state.pendingTileOffer?.playerId === viewerId
      ? { ...state.board, tileOffer: state.pendingTileOffer.preview }
      : state.board,
    boardAreas: boardAreas(state.board, state.players),
    blockadedPieceIds: blockadedPieceIds(state),
    communismLocks: communismLocksOf(state),
    brandenburgZones: brandenburgZonesOf(state),
    log: (options.logLimit === undefined ? state.log : state.log.slice(-options.logLimit)).map((entry) =>
      entry.playerId === viewerId ? entry : toPublicLog(entry),
    ),
    assistedActions: publicAssistedActions(state),
    cancellations: cancellationView(state, viewerId),
    pendingKills: pendingKillsView(state, viewerId),
    tradeOffers: publicTradeOffers(state),
    battle: state.battle,
    battleUndo: state.endedBattle === null ? null : { endedBy: state.endedBattle.endedBy },
    lastBattle: lastBattleOf(state),
    battleSummary: battleSummaries(state),
    lootClaims: publicLootClaimsOf(state),
    private: state.invitedPlayerIds !== undefined,
    mayJoin: mayJoinGame(state, viewerId),
    availableColors: availablePlayerColors(state),
    rev: state.rev,
  }
}
