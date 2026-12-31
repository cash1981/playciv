/**
 * @civ/engine — the domain logic for Civilization: The Board Game
 * (Fantasy Flight, with Fame and Fortune and Wisdom and Warfare).
 *
 * No HTTP, no database, no UI. Every reducer is a pure function of the shape
 * `(state, action) => Result<GameState, EngineError>`.
 */

export * from './result.js'
export * from './errors.js'
export * from './reputation.js'
export * from './random.js'
export * from './sheet-name.js'
export * from './item.js'
export * from './civ-starting-tech.js'
export * from './tech-pyramid.js'
export * from './coins.js'
export * from './board.js'
export * from './terrain.js'
export * from './movement.js'
export * from './galileo.js'
export * from './steam-power.js'
export * from './empty-square.js'
export * from './card-movement.js'
export * from './brandenburg.js'
export * from './communism.js'
export * from './combustion.js'
export * from './atomic-theory.js'
export * from './metropolis.js'
export * from './setup.js'
export * from './social-policy-slots.js'
export * from './civ-strength.js'
export * from './research-cost.js'
export * from './obsolete-wonders.js'
export * from './destroy-buildings.js'
export { gunpowderTargetsOf } from './assisted-gunpowder.js'
export * from './tile-icons.js'
export * from './migrate.js'
export * from './turn.js'
export * from './victory.js'
export { cancelForComputer, computerCancelOf } from './computer/cancel.js'
export type { ComputerCancel } from './computer/cancel.js'
export { computerStep, computerToMove } from './computer/choose.js'
export type { ComputerStep, Effort } from './computer/choose.js'
export type { ComputerMove } from './computer/moves.js'
export * from './computer/seat.js'
export * from './computer/level.js'
export * from './rename-seats.js'
export * from './clock.js'
export * from './highscore.js'
export * from './undo.js'
export * from './state.js'
export * from './house-rules.js'
export * from './house-free-building.js'
export * from './loot.js'
export * from './loot-board.js'
export * from './blockade.js'
export * from './build-item.js'
export * from './build-options.js'
export { PRODUCTION_BOOSTS, WE_LOVE_HAMMERS } from './hammer-data.js'
export type { BuildPayOption, HammerBoost, HammerCard, HammerSources } from './build-sources.js'
export * from './build-reposition.js'
export * from './limits.js'
export * from './assisted-techs.js'
export * from './market-resources.js'
export * from './building-data.js'
export * from './wonder-data.js'
export * from './wonder-effects.js'
export * from './great-person-data.js'
export * from './city-actions.js'
export * from './city-gather.js'
export * from './city-production.js'
export * from './disband.js'
export * from './russian-sacrifice.js'
export * from './city-defence.js'
export * from './combat-bonus.js'
export * from './culture-hand.js'
export * from './culture-track.js'
export * from './log.js'
export * from './assisted.js'
export { reconcilePyramidsBlockade } from './pyramids-blockade.js'
export { playableCardsOf } from './assisted-cards.js'
export { KING_NAME, TWAIN_NAME } from './twain.js'
export { answerLaterUndo, applyCancellation, cancellationBaselineRevision, laterUndoBaselineRevision, cancellationHistory, cancellationView, isCancellationCard } from './cancellation.js'
export type { LaterUndoAnswer, PendingLaterUndo, CancellationCommand, CancellationEvent, CancellationInput, CancellationHistory, CancellationView } from './cancellation.js'
export { ANY_RESOURCES, parseResourcePayments } from './assisted-resources.js'
export { GIFT_CARD } from './culture-gift.js'
export type { ResourcePaymentChoice, ResourcePaymentOption } from './assisted-resources.js'
export { boardTokensOf, mapTokensOf } from './zheng-he.js'
export { DEFECTION_CARDS } from './culture-defection.js'
export type { BoardToken, MapToken } from './zheng-he.js'
export {
  GOVERNMENT_UNLOCK_TECH,
  INVESTABLE_COIN_SOURCES,
  INVESTMENT_CARDS,
  PYRAMIDS_ASSET_ID,
  anarchyForLostPyramids,
  canEnterAnarchy,
  governmentOptionsOf,
  isImmuneToAnarchy,
  unlockedGovernments,
} from './sot.js'
export type { GovernmentOption, InvestmentCardInfo } from './sot.js'
export { MAX_CITIES, MAX_CITIES_WITH_IRRIGATION, cityLimitOf, foundCityCheck } from './city-founding.js'
export { livePendingRewards } from './assisted-culture.js'
export * from './card-timing.js'
export type { DefectionChoice, DefectionFigure, DefectionSquare } from './culture-defection.js'
export { passKillCancel, pendingKillsView } from './great-person-kill.js'
export type { PassKillInput, PendingKillView } from './great-person-kill.js'
export type { HordeChoice, HordeSquare, HordeTarget } from './culture-horde.js'
export type { PolicySwitch } from './culture-policy-switch.js'
export type { SabotageBuilding, SabotageChoice, SabotageSquare } from './culture-sabotage.js'
export { PHASE_REASON, openCityManagementTurn } from './assisted-core.js'
export type {
  AssistedAvailability,
  AssistedPayload,
  BlockedAvailability,
  ArenaUnitPayload,
  AtomicTheoryPayload,
  AgriculturePayload,
  AssignScoutPayload,
  ChooseRewardPayload,
  ClaimBarbarianPayload,
  ClaimConquestPayload,
  CombustionPayload,
  CommunismPayload,
  GunpowderPayload,
  MonarchyPayload,
  MysticismPayload,
  FriendlyWorkersPayload,
  ProductionBoostPayload,
  ResourcesPayload,
  TargetPlayerPayload,
  DevoteToTheArtsPayload,
  FeudalismHarvestPayload,
  MarketResourcePayload,
  FoundCityPayload,
  GianniniBuildPayload,
  GovernmentPayload,
  HarvestPayload,
  InvestPayload,
  PlayCardPayload,
  StartBuildingProgramPayload,
  SteamPowerPayload,
  UpgradeBuildingsPayload,
  WonderFigurePayload,
  NotreDamePayload,
} from './assisted-core.js'
export * from './trade-offers.js'
export * from './henry-ford.js'
export * from './great-person-blockade.js'
export * from './trade-estimate.js'
export * from './game-pace.js'
export * from './gamedata.js'
export * from './create-game.js'
export * from './battle.js'
export * from './battle-cards.js'
export * from './chinese-save.js'
export * from './government.js'
export * from './actions/draw.js'
export { drawResolvingVillage } from './actions/village-reward.js'
export * from './actions/player.js'
export * from './actions/undo.js'
export * from './actions/turn.js'
export * from './actions/game.js'
export * from './actions/live.js'
export * from './actions/board.js'
export * from './actions/explore.js'
export * from './actions/tile-choice.js'
export * from './actions/travel-group.js'
export * from './actions/token-collection.js'
export { seedTileTokens, tileTokensSeeded } from './actions/tile-tokens.js'
export * from './explore.js'
export * from './actions/arena.js'
export { communismPullBackOf, communismRewindRevision, defectionRewindRevision } from './pull-back.js'
export type { PullBack, PullBackPlayer, PulledFigure } from './pull-back.js'
