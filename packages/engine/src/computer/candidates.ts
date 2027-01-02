/**
 * The moves the computer considers (issue #195). They are read from the same lists a person's buttons are drawn from, so what is
 * offered here is what the player may do now. A move that still turns out to be refused is dropped when it is tried
 * (`choose.ts`), so a list may be generous but never has to be exact.
 */

import { livePendingRewards } from '../assisted-culture.js'
import { obsoletableWondersOf } from '../obsolete-wonders.js'
import { barbarianOfferViewsOf } from '../assisted-barbarian.js'
import { conquestOfferViewsOf } from '../assisted-conquest.js'
import { startOfTurnViewOf } from '../assisted-sot.js'
import { availableActionsFor } from '../assisted.js'
import { GUNPOWDER_COST, gunpowderTargetsOf } from '../assisted-gunpowder.js'
import type { AssistedPayload } from '../assisted-core.js'
import { mapCellOf } from '../blockade.js'
import { areaAt, playerAreas } from '../board.js'
import type { Cell } from '../blockade.js'
import { brandenburgForbiddenFor } from '../brandenburg.js'
import { buildOptionsOf, greatPersonSquaresOf } from '../build-options.js'
import { repositionableFiguresOf } from '../build-reposition.js'
import { cityActionsOf } from '../city-actions.js'
import { foundCityCheck, foundingFiguresOf, ownCityPieces } from '../city-founding.js'
import { communismLocksOf } from '../communism.js'
import { isCultureHandOver } from '../culture-hand.js'
import { greatPersonMarkerAssetId, greatPersonMarkersLeft, stackingLimitOf } from '../great-person-effects.js'
import { pendingKillsView } from '../great-person-kill.js'
import { itemName } from '../item.js'
import type { Item, TechItem } from '../item.js'
import { lootClaimViewsOf } from '../loot.js'
import type { LootEffect, LootOption } from '../loot.js'
import { resourcePaymentOptions } from '../assisted-resources.js'
import { researchTradeCostOf } from '../research-cost.js'
import { marketKinds } from '../market-resources.js'
import { figureBelongsTo, groupMovementOptions, planGroupRoute, planRoute, figureMovementOptions } from '../movement.js'
import type { MovementPlayer } from '../movement.js'
import { researchRefusalsOf } from '../actions/player.js'
import { INVESTMENT_CARDS, grantUsableIn, openPhaseOf } from '../sot.js'
import { socialPolicySlots, unrevealedPolicies } from '../social-policy-slots.js'
import { setupViewOf } from '../setup.js'
import { findPlayer } from '../state.js'
import type { AssistedActionKind, FreeBuildingChoice, GameState, InvestmentCard, Playerhand, TechGrant } from '../state.js'
import { pyramidNoRoomReason } from '../tech-pyramid.js'
import { resourceName } from '../tile-icons.js'
import { turnHolder, turnStatus } from '../turn.js'
import type { TurnPhase } from '../turn.js'
import { cardMoves } from './card-choices.js'
import { SUN_TZU } from '../battle-cards.js'
import { CARDS_WITH_OWN_BUTTON } from '../card-timing.js'
import type { PlayCardPayload } from '../assisted-core.js'
import { applyComputerMove } from './moves.js'
import { WANTED_CITIES, occupantsOf, waitsForIrrigation, waitsForSavings } from './strategy.js'
import type { ComputerMove } from './moves.js'

const action = (kind: AssistedActionKind, payload?: AssistedPayload): ComputerMove =>
  payload === undefined ? { kind: 'action', action: kind } : { kind: 'action', action: kind, payload }

/** What the game waits for from the computer whoever's turn it is: an undo to answer, an offer, a kill it could cancel. */
export function answersOf(state: GameState, player: Playerhand): ComputerMove | null {
  const undo = state.log.find(
    (entry) => entry.undo != null && !entry.undo.done && entry.superseded !== true && !(player.playerId in entry.undo.votes),
  )
  if (undo !== undefined) return { kind: 'voteUndo', logId: undo.id, agree: true }
  const offer = state.tradeOffers.find(
    (candidate) => candidate.status === 'pending' && candidate.senderId !== player.playerId && candidate.recipientIds.includes(player.playerId) &&
      !candidate.responses.some((response) => response.playerId === player.playerId),
  )
  if (offer !== undefined) return { kind: 'declineTrade', offerId: offer.id }
  const kill = pendingKillsView(state, player.playerId).find((candidate) => candidate.yours)
  return kill === undefined ? null : { kind: 'passKill', recordId: kill.recordId }
}

function policyMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const hidden = player.socialPolicies.find((policy) => policy.hidden)
  if (hidden !== undefined) return [{ kind: 'revealPolicy', name: hidden.name }]
  if (socialPolicySlots(state, player).free <= 0) return []
  const held = new Set(player.socialPolicies.flatMap((policy) => [policy.name, policy.flipside]))
  return state.socialPolicies.filter((policy) => !held.has(policy.name)).map(({ name }) => ({ kind: 'choosePolicy', name }))
}

/** With Bureaucracy ready, each policy it holds for each other one it could have instead, the other side included. */
function switchPolicyMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const ready = availableActionsFor(state, player.playerId).some((candidate) => candidate.action === 'bureaucracy' && candidate.status === 'ready')
  if (!ready) return []
  return player.socialPolicies.flatMap(({ name: from }) => {
    const kept = new Set(player.socialPolicies.filter((policy) => policy.name !== from).flatMap((policy) => [policy.name, policy.flipside]))
    return state.socialPolicies
      .filter((policy) => policy.name !== from && !kept.has(policy.name))
      .map(({ name: to }): ComputerMove => ({ kind: 'switchPolicy', from, to }))
  })
}

/** The setup steps still to do. Squares are weighed by the evaluation, so all are offered. */
export function setupMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  if (player.civilization === null) {
    return player.items.filter((item) => item.kind === 'civ').map((item) => ({ kind: 'revealCivilization', itemNumber: item.itemNumber }))
  }
  const steps = setupViewOf(state, player)?.steps ?? []
  const step = (id: string): (typeof steps)[number] | undefined => steps.find((candidate) => candidate.id === id && candidate.status === 'todo')
  const capital = step('capital')
  if (capital !== undefined && capital.squares.length > 0) {
    return capital.squares.map(({ column, row, direction }) => ({ kind: 'setCapital', column, row, ...(direction === undefined ? {} : { direction }) }))
  }
  const figure = step('figures')?.items.find((item) => item.status === 'todo' && item.squares.length > 0)
  if (figure !== undefined) return figure.squares.map(({ column, row }) => ({ kind: 'setupFigure', figure: figure.id, column, row }))
  const policies = policyMoves(state, player)
  if (policies.length > 0) return policies
  const wonder = step('wonder')
  if (wonder !== undefined && wonder.squares.length > 0) return wonder.squares.map(({ column, row }) => ({ kind: 'setupWonder', column, row }))
  if (step('trade') !== undefined) return [{ kind: 'setupTrade' }]
  if (step('greatPerson') !== undefined) return [action('setupGreatPerson')]
  return []
}

function lootEffects(option: LootOption): readonly LootEffect[] {
  switch (option.kind) {
    case 'trade':
    case 'culture':
      return [{ kind: option.kind, amount: option.max }]
    case 'resource':
      return option.items.map((item) => ({ kind: 'resource', item }))
    case 'resourcePiece':
      return option.pieces.map(({ id }) => ({ kind: 'resourcePiece', pieceId: id }))
    case 'coinDiscard':
    case 'coinSteal':
      return option.sources.map((source) => ({ kind: option.kind, source }))
    case 'tech':
      return [{ kind: 'tech' }]
    case 'cultureCard':
      return option.levels.map((level) => ({ kind: 'cultureCard', level }))
  }
}

/**
 * The trade to loot when it takes the loser below the cost of the highest tech they have room for (the owner's advice): then
 * nothing else is taken.
 */
function tradeThatDenies(state: GameState, loserId: string | null | undefined, options: readonly LootOption[]): LootEffect | null {
  const loser = loserId === null || loserId === undefined ? undefined : findPlayer(state, loserId)
  const trade = options.find((option) => option.kind === 'trade')
  if (loser === undefined || trade === undefined || trade.kind !== 'trade') return null
  const level = [5, 4, 3, 2, 1].find((candidate) => pyramidNoRoomReason(occupantsOf(loser), candidate) === undefined)
  const cost = level === undefined ? null : researchTradeCostOf(level, loser.civilization?.name)
  if (cost === null || loser.stats.trade < cost || loser.stats.trade - trade.max >= cost) return null
  return { kind: 'trade', amount: trade.max }
}

const GENERAL_MARKER = 'great people/general'

/** Of the cards offered, a General whenever one can be kept: the computer prefers them to every other Great Person. */
function preferredOf(state: GameState, player: Playerhand, candidateIds: readonly string[]): readonly string[] {
  if (greatPersonMarkersLeft(state, GENERAL_MARKER) === 0) return candidateIds
  const generals = candidateIds.filter((id) => player.items.some((item) => item.id === id && greatPersonMarkerAssetId(item) === GENERAL_MARKER))
  return generals.length > 0 ? generals : candidateIds
}

const VILLAGE_TOKEN = 'resources/village'

/**
 * Whether the marker has only just been gained: it has not moved, and the board has not changed since it landed, apart from
 * other Great Persons and the village token that gave it (taken off after the marker, on the same line).
 */
function justGained(state: GameState, markerId: string): boolean {
  const { history, pieces } = state.board
  const at = history.reduce((found, { change }, index) => (change.kind === 'place' && change.piece.id === markerId ? index : found), -1)
  const gain = history[at]
  if (gain === undefined) return false
  const isPerson = (id: string): boolean => pieces.some((piece) => piece.id === id && piece.category === 'greatperson')
  return history.slice(at + 1).every(({ change, logLength }) => {
    if (change.kind === 'place') return change.piece.category === 'greatperson'
    if (change.kind === 'move') return change.pieceId !== markerId && isPerson(change.pieceId)
    return change.kind === 'remove' && change.piece.assetId === VILLAGE_TOKEN && logLength === gain.logLength
  })
}

/**
 * Putting a Great Person marker of its own area on the map: at once when it has just been gained, and otherwise only at the
 * start of a turn (one a building of its own has pushed off, or one there was no square for). Only empty squares are offered,
 * so nothing is destroyed for it.
 */
function greatPersonMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === player.playerId)
  if (area === undefined) return []
  const held = state.board.pieces.filter(
    (piece) => piece.category === 'greatperson' && areaAt([area], piece.x + piece.width / 2, piece.y + piece.height / 2) !== undefined,
  )
  const marker = held.find((piece) => justGained(state, piece.id) || phaseToPlay(state, player.playerId) === 'SOT')
  if (marker === undefined) return []
  return greatPersonSquaresOf(state, player)
    .filter((square) => square.replaces === undefined)
    .map(({ column, row }) => ({ kind: 'placeGreatPerson', pieceId: marker.id, column, row }))
}

/** Choices the computer has open, which come before anything else: each list holds the possible answers to the first one. */
export function openChoices(state: GameState, player: Playerhand): readonly ComputerMove[] {
  // A policy it has chosen is revealed at once: no phase ends while one is face down
  const [hidden] = unrevealedPolicies(player)
  if (hidden !== undefined) return [{ kind: 'revealPolicy', name: hidden }]
  const reward = livePendingRewards(player)[0]
  if (reward !== undefined) return preferredOf(state, player, reward.candidateIds).map((itemId) => action('chooseReward', { rewardId: reward.id, itemId }))
  const markers = greatPersonMoves(state, player)
  if (markers.length > 0) return markers
  const claim = lootClaimViewsOf(state, player).find((candidate) => candidate.open)
  if (claim !== undefined) {
    const denial = tradeThatDenies(state, claim.loserId, claim.options)
    const effects = denial === null ? claim.options.flatMap(lootEffects) : [denial]
    const takings = effects.map((effect): ComputerMove => ({ kind: 'takeLoot', claimId: claim.id, effect }))
    return takings.length > 0 ? takings : [{ kind: 'dismissLoot', claimId: claim.id }]
  }
  const freeTech = freeTechMoves(state, player)
  if (freeTech.length > 0) return freeTech
  const reopen = reopenMoves(state, player)
  if (reopen.length > 0) return reopen
  // The house rule's two tiles (a game it took over): it cannot know more of one than the other
  const offer = state.pendingTileOffer
  if (offer?.playerId === player.playerId) {
    return ([0, 1] as const).map((choice) => ({ kind: 'chooseTile', offerId: offer.preview.offerId, choice }))
  }
  const freeResource = freeResourceMoves(state, player)
  if (freeResource.length > 0) return freeResource
  const conquest = conquestOfferViewsOf(state, player)[0]
  if (conquest !== undefined) return [true, false].map((accept) => action('claimConquest', { offerId: conquest.id, accept }))
  const barbarian = barbarianOfferViewsOf(state, player)[0]
  if (barbarian !== undefined) {
    const open = barbarian.choices.filter(({ blocked }) => blocked === null).map(({ choice }) => choice)
    // A free scout is passed over like a built one, unless it is all there is to take
    const others = wantsNoScout(state, player) ? open.filter((choice) => choice !== 'scout') : open
    return (others.length > 0 ? others : open).map((choice) => action('claimBarbarian', { offerId: barbarian.id, choice }))
  }
  const toPlace = repositionableFiguresOf(state, player).find((figure) => figure.required === true && figure.squares.length > 0)
  if (toPlace !== undefined) return toPlace.squares.map(({ column, row }) => ({ kind: 'reposition', pieceId: toPlace.pieceId, column, row }))
  if (isCultureHandOver(state, player)) {
    return player.items.filter(isCultureCard).map((item) => ({ kind: 'discardCard', sheetName: item.sheetName, itemNumber: item.itemNumber, name: itemName(item) }))
  }
  // A lost city leaves a policy too many, and its player gives back one of their choice (W&W p. 10)
  const slots = socialPolicySlots(state, player)
  if (slots.held > slots.maximum) return player.socialPolicies.map(({ name }) => ({ kind: 'returnPolicy', name }))
  return []
}

const isCultureCard = (item: Item): boolean => item.kind === 'cultureI' || item.kind === 'cultureII' || item.kind === 'cultureIII'

const freeBuildings = (kind: AssistedActionKind, choices: readonly FreeBuildingChoice[]): readonly ComputerMove[] =>
  choices.flatMap(({ assetId, squares }) =>
    squares.map(({ cityPieceId, column, row }) => action(kind, { cityPieceId, assetId, column, row })),
  )

function usableGrants(state: GameState, player: Playerhand, phase: TurnPhase | null): Playerhand['techGrants'] {
  const { currentTurn } = turnStatus(state)
  return player.techGrants.filter((grant) => grant.usedFor === undefined && grant.turnNumber === currentTurn && grantUsableIn(grant, phase))
}

/** The free techs a player may learn now, less the one they have chosen and not revealed, which is what spends one. */
export function openGrants(state: GameState, player: Playerhand): Playerhand['techGrants'] {
  const open = usableGrants(state, player, openPhaseOf(state, player.playerId))
  return techToReveal(player) === undefined ? open : open.slice(1)
}

const grantCovers = (grant: TechGrant, tech: TechItem): boolean =>
  (grant.level === null || grant.level === tech.level) && (grant.allowedTechNames?.includes(tech.name) ?? true)

const techToReveal = (player: Playerhand, grants?: Playerhand['techGrants']): TechItem | undefined =>
  player.techsChosen.find((tech) =>
    tech.hidden && player.researchTurns[tech.name] === undefined && (grants?.some((grant) => grantCovers(grant, tech)) ?? true))

/** The techs a free tech can be. */
export function grantedTechs(state: GameState, player: Playerhand, grants: Playerhand['techGrants']): readonly TechItem[] {
  if (grants.length === 0) return []
  const known = new Set(player.techsChosen.map((tech) => tech.name))
  return state.techs.filter((tech) =>
    !known.has(tech.name) &&
    pyramidNoRoomReason(occupantsOf(player), tech.level) === undefined &&
    grants.some((grant) => grantCovers(grant, tech)))
}

/**
 * A free tech is chosen face down and then revealed. Both are owed and not weighed: it is never worse than nothing, it is lost
 * when the turn ends, and one left face down is in the way of the next.
 */
function freeTechMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  if (!player.techGrants.some((grant) => grant.usedFor === undefined)) return []
  const phase = openPhaseOf(state, player.playerId)
  const grants = usableGrants(state, player, phase)
  // Loot can be learned in Research, but a hidden tech from another phase may no longer have a usable grant.
  const waiting = techToReveal(player, phase === 'RESEARCH' ? grants : undefined)
  const moves: readonly ComputerMove[] = waiting !== undefined
    ? [{ kind: 'revealTech', techName: waiting.name }]
    : grantedTechs(state, player, grants).map((tech) => ({ kind: 'research', techName: tech.name }))
  // Only what the game accepts: it waits for the computer as long as there is a choice here
  return moves.filter((move) => applyComputerMove(state, player.playerId, move).ok)
}

/**
 * A free tech another player's card gave after the computer had ended Start of Turn: it takes the phase back to learn it
 * (human 2026-12-31). Only when there is then a tech to learn, so that it is never taken back for nothing.
 */
function reopenMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const { currentTurn } = turnStatus(state)
  const waiting = player.techGrants.some((grant) => grant.usedFor === undefined && grant.turnNumber === currentTurn && (grant.phase ?? 'SOT') === 'SOT')
  // Only straight after its Start of Turn: later it has acted on it, and would be given a second one
  if (!waiting || openPhaseOf(state, player.playerId) !== 'TRADE') return []
  const collected = player.playerTurns.find((turn) => turn.turnNumber === currentTurn)?.tradeCollected ?? 0
  // Reopening takes the collected trade back and ending it collects it again, so a spent part would come back as a gift
  if (player.stats.trade < collected) return []
  const move: ComputerMove = { kind: 'reopenStart', turnNumber: currentTurn }
  const reopened = applyComputerMove(state, player.playerId, move)
  const holder = reopened.ok ? findPlayer(reopened.value, player.playerId) : undefined
  return reopened.ok && holder !== undefined && freeTechMoves(reopened.value, holder).length > 0 ? [move] : []
}

/** The Germans' free resource, one at a time and whichever the game still accepts: owed, so it is taken and not weighed up. */
function freeResourceMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  if (!(state.techRevealEffects ?? []).some((effect) => effect.playerId === player.playerId && effect.paid !== true && (effect.resourcesOwed ?? 0) > 0)) return []
  return marketKinds(state)
    .map((kind) => action('germanResource', { marketResource: resourceName(kind) }))
    .filter((move) => applyComputerMove(state, player.playerId, move).ok)
}

/** Buttons that need another player, an answer or a judgement the evaluation cannot make: left alone. */
const LEFT_ALONE: ReadonlySet<string> = new Set([
  'writing', 'civilService', 'massMedia', 'communism', 'steamPower', 'mathematics', 'ballistics', 'animalHusbandryHeal', 'biologyHeal',
  'metalworking', 'combustion', 'bureaucracy', 'sot:ecology', 'cultureAdvanceSkip',
  // Answered as an open choice (`freeResourceMoves`)
  'germanResource',
])

/** The production boosts: worth nothing alone, so they are tried together with a build (`choose.ts`). */
export const BOOSTS: ReadonlySet<string> = new Set(['animalHusbandry', 'construction', 'banking', 'plastics', 'friendlyWorkers'])

function buttonMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const rivals = state.players.filter((candidate) => candidate.playerId !== player.playerId)
  const cities = cityActionsOf(state, player)
  return availableActionsFor(state, player.playerId)
    .filter((candidate) => candidate.status === 'ready' && !LEFT_ALONE.has(candidate.action) && !BOOSTS.has(candidate.action))
    .flatMap((candidate): readonly ComputerMove[] => {
      const kind = candidate.action
      const payment = candidate.payment?.options[0]?.choice
      switch (kind) {
        case 'horsebackRiding':
          return rivals.map(({ playerId }) => action(kind, { targetId: playerId }))
        case 'mysticism':
          return rivals.flatMap(({ playerId, stats }) =>
            Object.entries(stats.coinSources).filter(([, coins]) => coins > 0).map(([source]) => action(kind, { targetId: playerId, source })))
        case 'agriculture':
          return (['north', 'west', 'east', 'south'] as const).map((direction) => action(kind, { direction }))
        case 'monarchy':
          return [
            ...obsoletableWondersOf(state.board, rivals).map(({ pieceId }) => action(kind, { mode: 'obsolete', wonderPieceId: pieceId })),
            ...rivals.map(({ playerId }) => action(kind, { mode: 'kill', targetId: playerId })),
          ]
        case 'atomicTheory':
          return cities.length === 0 ? [] : [action(kind, { mode: 'extraActions' })]
        case 'gunpowder': {
          // The targets the game accepts; a building in no one's outskirts costs nobody anything, so it is left alone
          const { wonders, buildings } = gunpowderTargetsOf(state, state.players, player.playerId)
          const [resources] = resourcePayments(state, player, GUNPOWDER_COST)
          if (resources === undefined) return []
          return [
            ...wonders.map(({ pieceId }) => ({ mode: 'obsolete', wonderPieceId: pieceId })),
            ...buildings.filter(({ ownerUsername }) => ownerUsername !== null).slice(0, 8).map(({ pieceId }) => ({ mode: 'destroy', buildingPieceId: pieceId })),
          ].map((target) => action(kind, { ...target, resources } as unknown as AssistedPayload))
        }
        case 'sot:machuPicchu':
          return ['Wheat', 'Iron', 'Silk', 'Incense'].map((marketResource) => action(kind, { marketResource }))
        case 'pottery':
        case 'philosophy': {
          const count = kind === 'pottery' ? 2 : 3
          const tokens = resourcePayments(state, player, count).map((resources) => action(kind, { resources }))
          return [...tokens, ...giftPayments(state, player, count).map((payment) => action(kind, payment as unknown as AssistedPayload))]
        }
        default: {
          const recipient = candidate.payment?.options[0]?.giftRecipients?.[0]?.playerId
          return [payment === undefined ? action(kind) : action(kind, { payments: [recipient === undefined ? payment : { ...payment, giftTo: recipient }] } as AssistedPayload)]
        }
      }
    })
}

/**
 * "Any 2" and "any 3" paid with gift cards, tokens making up the rest: the owner's advice is to use them on such abilities. A
 * Gift from Afar, which gives the other side a coin, comes after the other gifts.
 */
function giftPayments(state: GameState, player: Playerhand, count: number): readonly { readonly resources: readonly string[]; readonly payments: readonly unknown[] }[] {
  const options = resourcePaymentOptions(state, player.playerId, Array.from({ length: count }, () => null))
    .filter(({ usesCurie, choice }) => usesCurie !== true && choice.kind !== 'kremlin')
  const costs = (option: (typeof options)[number]): number => (option.choice.kind !== 'card' ? 1 : option.giftRecipients === undefined ? 0 : 2)
  const chosen = [...options].sort((a, b) => costs(a) - costs(b))
    .filter((option, index, all) => all.findIndex((other) => other.choice.id === option.choice.id) === index)
    .slice(0, count)
  if (chosen.length < count || !chosen.some((option) => option.choice.kind === 'card')) return []
  const payments = chosen.map(({ choice, giftRecipients }) => (giftRecipients === undefined ? choice : { ...choice, giftTo: giftRecipients[0]?.playerId }))
  return [{ resources: chosen.map(({ choice }) => choice.resource), payments }]
}

/** The resource tokens to pay with for "any 2" and "any 3", from the hand and the player's area. */
function resourcePayments(state: GameState, player: Playerhand, count: number): readonly (readonly string[])[] {
  const names = resourcePaymentOptions(state, player.playerId, [null])
    .filter(({ choice, usesCurie }) => choice.kind !== 'card' && choice.kind !== 'kremlin' && usesCurie !== true)
    .map(({ choice }) => choice.resource)
  return names.length < count ? [] : [names.slice(0, count)]
}

/**
 * The investment cards from the best down (human, 2027-01-01): the Military-Industrial Complex and Endowment for the Arts,
 * then Public Education, which needs three markers before it gives anything, and Infrastructure last.
 */
const INVESTMENT_RANKS: readonly (readonly InvestmentCard[])[] = [['mic', 'efta'], ['pe'], ['infra']]

/** The cards of the best rank that can still use a marker; all of them when none can. */
function investmentsWanted<T extends { readonly key: InvestmentCard }>(player: Playerhand, cards: readonly T[]): readonly T[] {
  const open = (card: T): boolean =>
    player.stats[card.key] < Math.max(...(INVESTMENT_CARDS.find((info) => info.key === card.key)?.thresholds ?? [0]))
  for (const rank of INVESTMENT_RANKS) {
    const wanted = cards.filter((card) => rank.includes(card.key) && open(card))
    if (wanted.length > 0) return wanted
  }
  return cards
}

function startOfTurnMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const moves: ComputerMove[] = [...policyMoves(state, player)]
  for (const figure of foundingFiguresOf(state, player)) {
    if (foundCityCheck(state, player, figure).ok) moves.push(action('foundCity', { figurePieceId: figure.id }))
  }
  const view = startOfTurnViewOf(state, player)
  for (const option of view.government.options) moves.push(action('switchGovernment', { government: option.government }))
  if (view.invest.coins.length > 0) {
    const cards = investmentsWanted(player, view.invest.cards)
    for (const coin of view.invest.coins) for (const card of cards) moves.push(action('invest', { source: coin.key, card: card.key }))
  }
  for (const city of view.feudalism?.cities ?? []) {
    for (const choice of city.choices) if (choice.available) moves.push(action('feudalismHarvest', { cityPieceId: city.pieceId, resource: choice.resource }))
  }
  moves.push(
    ...freeBuildings('gianniniBuild', view.giannini?.choices ?? []),
    ...freeBuildings('tajMahalBuild', view.tajMahal?.choices ?? []),
    ...(view.greatWall?.cities ?? []).map(({ pieceId }) => action('greatWallWalls', { cityPieceId: pieceId })),
    ...(view.hangingGardens?.figures ?? [])
      .filter(({ available, kind }) => available && !(kind === 'scout' && wantsNoScout(state, player)))
      .map(({ kind }) => action('hangingGardensFigure', { figure: kind })),
  )
  const centres = view.cities
  for (const scout of view.scouts) {
    for (const city of centres) moves.push(action('assignScout', { scoutPieceId: scout.pieceId, cityPieceId: city.pieceId }))
  }
  return moves
}

/**
 * Lorenzo, Alan Turing and Jim Henson have a button of their own, which works only faceup: the card is turned up for it. (The
 * other Great Persons are turned up by playing them, and Sun Tzu by passing.)
 */
function facedownWorkers(player: Playerhand): readonly ComputerMove[] {
  return player.items.flatMap((item): readonly ComputerMove[] =>
    item.kind === 'greatperson' && item.hidden && item.name !== SUN_TZU && CARDS_WITH_OWN_BUTTON.has(item.name) &&
    !player.pendingRewards.some((reward) => reward.candidateIds.includes(item.id))
      ? [{ kind: 'revealPerson', itemNumber: item.itemNumber }]
      : [])
}

/** The free buildings that may be put down in any phase. */
function anyPhaseBuildings(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const view = startOfTurnViewOf(state, player)
  return [
    ...freeBuildings('spanishBuild', view.spanish?.choices ?? []),
    ...(view.houseFreeBuildings ?? []).flatMap(({ techName, choices }) => freeBuildings(`houseFreeBuild:${techName}` as AssistedActionKind, choices)),
  ]
}

/** With its cities founded, a new scout would only be there to be looted (human, 2026-12-26). */
const wantsNoScout = (state: GameState, player: Playerhand): boolean => ownCityPieces(state, player).length >= WANTED_CITIES

export function buildMoves(state: GameState, player: Playerhand, onlyCity?: string): readonly ComputerMove[] {
  const settled = wantsNoScout(state, player)
  return buildOptionsOf(state, player)
    .filter((city) => city.status === 'ready' && (onlyCity === undefined || city.cityPieceId === onlyCity))
    .flatMap((city) => city.choices.filter((choice) => !(settled && choice.item.kind === 'scout')).flatMap((choice): readonly ComputerMove[] => {
      const base = {
        cityPieceId: city.cityPieceId,
        item: choice.item,
        ...(choice.tradeToPay > 0 ? { rush: true } : {}),
        ...(choice.freeOnly === true ? { free: true } : {}),
      }
      return choice.placement === 'none'
        ? [action('build', base as AssistedPayload)]
        : choice.squares.map(({ column, row }) => action('build', { ...base, target: { column, row } } as AssistedPayload))
    }))
}

function cityMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  return cityActionsOf(state, player).flatMap((city): readonly ComputerMove[] => {
    if (city.actedThisTurn.length > 0 && !city.extraAction) return []
    const { cityPieceId, devoteToTheArts, harvest, startBuildingProgram } = city
    return [
      ...buildMoves(state, player, cityPieceId),
      ...(devoteToTheArts.status === 'ready'
        ? [action('devoteToTheArts', { cityPieceId, scoutPieceIds: devoteToTheArts.scouts.map(({ pieceId }) => pieceId) })]
        : []),
      ...(harvest.status === 'ready' ? harvest.choices.filter(({ available }) => available) : []).map(({ resource, scoutPieceId }) =>
        action('harvest', { cityPieceId, resource, ...(scoutPieceId === null ? {} : { scoutPieceId }) })),
      ...(startBuildingProgram.status === 'ready' ? [action('startBuildingProgram', { cityPieceId })] : []),
    ]
  })
}

/** The boosts that are ready, for each city they can go to. */
export function boostMoves(state: GameState, player: Playerhand): readonly { readonly move: ComputerMove; readonly cityPieceId: string }[] {
  const ready = availableActionsFor(state, player.playerId).filter((candidate) => candidate.status === 'ready' && BOOSTS.has(candidate.action))
  if (ready.length === 0) return []
  return cityActionsOf(state, player)
    .filter((city) => city.actedThisTurn.length === 0 || city.extraAction)
    .flatMap(({ cityPieceId }) => ready.map((candidate) => ({ move: action(candidate.action, { cityPieceId }), cityPieceId })))
}

function movementMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const { currentTurn } = turnStatus(state)
  const mover = { ...player, stackingLimit: stackingLimitOf(state, player) } as unknown as MovementPlayer
  const locks = communismLocksOf(state)
  const forbidden = brandenburgForbiddenFor(state, player.playerId)
  const moves: ComputerMove[] = []
  const stacks = new Map<string, { readonly cell: Cell; readonly pieces: (typeof state.board.pieces)[number][] }>()
  for (const piece of state.board.pieces) {
    if (piece.category !== 'figure' || !figureBelongsTo(player, piece)) continue
    const cell = mapCellOf(state.board, piece)
    if (cell === null) continue
    const key = `${cell.column}:${cell.row}`
    const stack = stacks.get(key) ?? { cell, pieces: [] }
    stack.pieces.push(piece)
    stacks.set(key, stack)
    const options = figureMovementOptions(state.board, mover, piece, currentTurn, locks, forbidden)
    if (options === null) continue
    for (const { column, row } of options.explore) moves.push({ kind: 'explore', pieceIds: [piece.id], column, row })
    for (const to of options.destinations) {
      const planned = planRoute(state.board, mover, piece, currentTurn, [], to, locks, forbidden)
      if (planned.ok) moves.push({ kind: 'travel', pieceIds: [piece.id], column: to.column, row: to.row, route: planned.route })
    }
  }
  for (const { pieces } of stacks.values()) {
    if (pieces.length < 2) continue
    const options = groupMovementOptions(state.board, mover, pieces, currentTurn, locks, forbidden)
    for (const to of options?.destinations ?? []) {
      const planned = planGroupRoute(state.board, mover, pieces, currentTurn, [], to, locks, forbidden)
      if (planned.ok) moves.push({ kind: 'travel', pieceIds: pieces.map(({ id }) => id), column: to.column, row: to.row, route: planned.route })
    }
  }
  return moves
}

function researchMoves(state: GameState, player: Playerhand): readonly ComputerMove[] {
  const { currentTurn } = turnStatus(state)
  if (player.techsChosen.some((tech) => player.researchTurns[tech.name] === currentTurn)) return []
  const refused = researchRefusalsOf(state, player)
  const known = new Set(player.techsChosen.map((tech) => tech.name))
  return state.techs
    .filter((tech) => !known.has(tech.name) && !(tech.name in refused) && pyramidNoRoomReason(occupantsOf(player), tech.level) === undefined &&
      !waitsForIrrigation(state, player, tech) && !waitsForSavings(state, player, tech))
    .map((tech) => ({ kind: 'research', techName: tech.name }))
}

type Follower = (state: GameState, player: Playerhand, payload: PlayCardPayload) => readonly ComputerMove[]

/** Cards worth nothing until what they help is done: each is scored with the best of it (`choose.ts`). */
const FOLLOWERS: Readonly<Record<string, Follower>> = {
  Michelangelo: (state, player) => buildMoves(state, player).filter((move) =>
    move.kind === 'action' && (move.payload as { readonly item?: { readonly kind?: string } }).item?.kind === 'wonder'),
  'Ada Lovelace': (state, player) => cityMoves(state, player),
  'Supply Drop': (state, player) => cityMoves(state, player),
  'Captain James Cook': (state, player) => movementMoves(state, player),
  'Andrew Carnegie': (state, player) => buttonMoves(state, player).filter((move) => move.kind === 'action' && move.action === 'cultureAdvance'),
}

/** The "We Love the ... Day!" cards: hammers for one city this turn, so what it builds with them. */
const hammerDay: Follower = (state, player, payload) => buildMoves(state, player, payload.hammerCityId)

export function pairedCardMoves(
  state: GameState,
  player: Playerhand,
): readonly { readonly move: ComputerMove; readonly followers: (after: GameState) => readonly ComputerMove[] }[] {
  return cardMoves(state, player).flatMap((move) => {
    if (move.kind !== 'action' || move.action !== 'playCard') return []
    const payload = move.payload as unknown as PlayCardPayload
    const item = player.items.find((candidate) => candidate.id === payload.itemId)
    if (item === undefined) return []
    const follow = payload.hammerCityId === undefined ? FOLLOWERS[itemName(item)] : hammerDay
    if (follow === undefined) return []
    const followers = (after: GameState): readonly ComputerMove[] => {
      const owner = findPlayer(after, player.playerId)
      return owner === undefined ? [] : follow(after, owner, payload)
    }
    return [{ move, followers }]
  })
}

/** The phase the computer is to play now, or `null` while the turn is someone else's. */
export function phaseToPlay(state: GameState, playerId: string): TurnPhase | null {
  return turnHolder(state)?.playerId === playerId ? openPhaseOf(state, playerId) : null
}

/** Every optional move of the phase. Ending the phase is not among them: it is what is left when none of them helps. */
export function phaseMoves(state: GameState, playerId: string, phase: TurnPhase, liked?: Readonly<Record<string, number>>): readonly ComputerMove[] {
  const player = findPlayer(state, playerId)
  if (player === undefined) return []
  const always = [...buttonMoves(state, player), ...cardMoves(state, player, liked), ...facedownWorkers(player), ...anyPhaseBuildings(state, player)]
  switch (phase) {
    case 'SOT':
      return [...always, ...startOfTurnMoves(state, player)]
    case 'TRADE':
      return always
    case 'CM':
      return [...always, ...cityMoves(state, player)]
    case 'MOVEMENT':
      return [...always, ...movementMoves(state, player)]
    case 'RESEARCH':
      return [...always, ...researchMoves(state, player), ...switchPolicyMoves(state, player)]
  }
}
