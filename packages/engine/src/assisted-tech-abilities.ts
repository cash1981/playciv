/**
 * The resource abilities of the techs that are not in the unit slice (issue #327, slice 2): the production boosts of
 * Animal Husbandry, Construction, Banking and Plastics (Wheat), Pottery (Any 2), Philosophy (Any 3), Education (one each
 * of Incense, Iron, Silk and Wheat), Horseback Riding (Silk, Trade), Mysticism (Spy), the cancelling Spy abilities of Writing,
 * Civil Service and Mass Media, and Monarchy (Silk).
 *
 * They share one shape, so one factory ({@link techAbility}) builds them: the tech must be revealed, the phase open, the
 * card unused this turn (a confirmed repeat lifts only that), the payload is read and checked BEFORE anything is paid
 * (a refusal spends nothing), the resources are paid through the shared layer (`assisted-resources.ts`: a token first,
 * culture cards only for what tokens cannot cover) and the ability then does its own part. An undo takes the part back
 * or refuses with a reason, then returns exactly what was paid.
 *
 * What the game does not do: it never blocks the thing a cancel names (there is no pending action to stop; the other
 * player undoes it or corrects it by hand), and it does not track wonder obsolescence.
 */

import { anyGreatPersonMarkerLeft } from './great-person-effects.js'
import { PRODUCTION_BOOSTS } from './hammer-data.js'
import type { BoostSpec } from './hammer-data.js'
import {
  gainGreatPerson,
  markerUndoBlock,
  removeGreatPersonMarker,
  removedMarkerText,
  restoreDrawnCards,
  countLinesIn,
} from './assisted-culture.js'
import type { ArenaUnit } from './battle.js'
import { playerSideOf } from './battle-cards.js'
import { discardedName } from './gustavus.js'
import { obsoletableWondersOf } from './obsolete-wonders.js'
import type { ObsoletableWonder } from './obsolete-wonders.js'
import { putPieceBackKeepingSheet, setWonderOwner } from './actions/board.js'
import { takeCoinMarker } from './culture-coins.js'
import { fellOnArrival, refightWithAttack, undoRefight } from './actions/arena.js'
import {
  ANY_RESOURCES,
  anyResourceName,
  anyResourcesAvailability,
  eachResourceAvailability,
  itemPaymentIds,
  kremlinItemChoices,
  missingEachText,
  joinList,
  paymentFailureText,
  resourceAvailability,
  returnedText,
  returnResources,
  spendAnyResources,
  spendEachResource,
  spendResource,
} from './assisted-resources.js'
import type { ResourcePaymentChoice } from './assisted-resources.js'
import {
  PHASE_REASON,
  READY,
  REPEAT_NOTE,
  blocked,
  grantUndoBlock,
  lastLogId,
  openCityManagementTurn,
  playerOf,
  rejected,
  techBlock,
  useTurnAction,
  usedReason,
  withPlayerHand,
} from './assisted-core.js'
import type { ApplyContext, AssistedActionDefinition, AssistedAvailability, BlockedAvailability } from './assisted-core.js'
import { blockadedPieceIds } from './blockade.js'
import { activeWonderOwnerIds, coinSourcesOf, findCoinSource, totalCoins, withCoinSource } from './coins.js'
import type { CoinSourceKey } from './coins.js'
import { cityProductionsOf } from './city-production.js'
import type { EngineError } from './errors.js'
import { isUnit, itemName, revealAll } from './item.js'
import type { UnitItem } from './item.js'
import { rewardDrawCount } from './culture-track.js'
import { tradeCeilingOf } from './limits.js'
import { appendLog, itemNumberText } from './log.js'
import { nextInt } from './random.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import { INVESTABLE_COIN_SOURCES, PYRAMIDS_ASSET_ID, anarchyForLostPyramids, leaveAnarchy, openPhaseOf } from './sot.js'
import type {
  AssistedActionKind,
  AssistedActionRecord,
  GameState,
  GovernmentLoss,
  Playerhand,
  SpentResource,
  TechAbilityEffect,
  TechGrant,
} from './state.js'
import { createPlayerTurn, turnStatus } from './turn.js'
import type { PlayerTurn } from './turn.js'

const GROUP = 'Resource abilities'
const BATTLE_REASON = 'Used during a battle you are fighting in.'
const TRADE_REASON = 'Only available during your open Trade phase.'

/** Whether the planned target of an ability is a player (the other player of Horseback Riding, Mysticism, Monarchy). */
function isPlayerTarget(value: unknown): value is Playerhand {
  return typeof value === 'object' && value !== null && 'playerId' in value && 'stats' in value && 'items' in value
}

export type Payload = Readonly<Record<string, unknown>>
export type EffectKind = TechAbilityEffect['kind']
export type EffectOf<K extends EffectKind> = Extract<TechAbilityEffect, { readonly kind: K }>

export type AbilityPhase = 'CM' | 'TRADE' | 'MOVEMENT' | 'RESEARCH' | 'ANY'

export type Payment =
  | { readonly kind: 'one'; readonly resource: string }
  /** `count` resource tokens of the player's own choosing (Gunpowder's rule). */
  | { readonly kind: 'any'; readonly count: number }
  /** One resource of each of these kinds, nothing named by the player (Education). */
  | { readonly kind: 'each'; readonly kinds: readonly string[] }
  /** Nothing is paid (Bureaucracy). */
  | { readonly kind: 'none' }

/** What the ability did to the state besides the payment. */
export interface Acted<E> {
  readonly state: GameState
  /** The end of the public line, with its own separator: ", so Capital D5 produces 3 more this turn". */
  readonly said: string
  readonly effect: E
  /** Lines only the player reads (a drawn card named). */
  readonly privateLines?: readonly string[]
  /** Board history entries to count into the public line, as a culture advance does for its marker. */
  readonly historyIds?: readonly (string | undefined)[]
}

export interface TechAbility<K extends EffectKind, Plan> {
  readonly kind: AssistedActionKind
  readonly techName: string
  /** Which effect record the action writes. */
  readonly effectKind: K
  readonly phase: AbilityPhase
  readonly buttonText?: string
  /** The heading it is listed under; "Resource abilities" when absent. */
  readonly group?: string
  readonly payment: Payment
  /**
   * Answers with the `block` reason before the "used this turn" one. For an action that cannot be repeated because its subject
   * is gone (Agriculture's capital marker), so it does not show up as a used button that asks for a confirmed repeat.
   */
  readonly blockBeforeUsed?: true
  /** Refusals that do not depend on what the player chose; used by the availability and checked again on apply. */
  block?(state: GameState, player: Playerhand): BlockedAvailability | undefined
  /** A word of caution for a button that is ready (part of what the ability cannot do now); shown with the payment's own warning. */
  warn?(state: GameState, player: Playerhand): string | undefined
  /** Reads and checks the payload before anything is paid. The sentence is the reason for a refusal. */
  plan(state: GameState, player: Playerhand, payload: Payload): Result<Plan, string>
  /** Does the part that is not the payment, on the state after paying. */
  act(
    state: GameState,
    player: Playerhand,
    plan: Plan,
    spent: readonly SpentResource[],
    context: ApplyContext,
  ): Result<Acted<EffectOf<K>>, string>
  /** Takes it back, or says why it cannot be. `said` ends the undo line ("and the extra production was taken off"). */
  undo(
    state: GameState,
    player: Playerhand,
    effect: EffectOf<K>,
    record: AssistedActionRecord,
    at: string | null,
  ): Result<{ readonly state: GameState; readonly said: string }, string>
}

const usageKeyOf = (techName: string): string => `card:${techName}`

export function currentTurnOf(state: GameState, player: Playerhand): PlayerTurn {
  const turnNumber = turnStatus(state).currentTurn
  return player.playerTurns.find((turn) => turn.turnNumber === turnNumber) ?? createPlayerTurn(player.username, turnNumber)
}

/** The turn record while the phase the ability needs is open, `undefined` otherwise. */
function turnFor(state: GameState, player: Playerhand, phase: AbilityPhase): PlayerTurn | undefined {
  if (phase === 'CM') return openCityManagementTurn(state, player)
  if (phase === 'ANY') return currentTurnOf(state, player)
  return openPhaseOf(state, player.playerId) === phase ? currentTurnOf(state, player) : undefined
}

const phaseReason = (phase: AbilityPhase): string =>
  phase === 'TRADE' ? TRADE_REASON : phase === 'MOVEMENT' ? 'Only available during your open Movement phase.' : phase === 'RESEARCH' ? 'Only available during your open Research phase.' : PHASE_REASON

/** The other player a payload names, or the reason there is none. */
export function otherPlayer(state: GameState, player: Playerhand, payload: Payload): Result<Playerhand, string> {
  const id = payload['targetId']
  if (typeof id !== 'string' || id === '') return err('Choose another player.')
  if (id === player.playerId) return err('Choose another player, not yourself.')
  const target = playerOf(state, id)
  return target === undefined ? err('That player is not in this game.') : ok(target)
}

/** The resource names an "Any N" payment takes from the payload: exactly `count`, each a known resource. */
function namedResources(payload: Payload, count: number): Result<readonly string[], string> {
  const named = payload['resources']
  const asked = `Name exactly ${count} resources to pay: ${ANY_RESOURCES.join(', ')}.`
  if (!Array.isArray(named) || named.length !== count) return err(asked)
  const names = named.map(anyResourceName).filter((name): name is string => name !== undefined)
  return names.length !== count ? err(asked) : ok(names)
}

interface Paid {
  readonly state: GameState
  readonly spent: readonly SpentResource[]
  readonly said: string
}

/** Pays the ability's resources, or says why not: `unavailable` for names that do not fit, `needs-resource` for tokens and cards the player lacks. */
function pay(state: GameState, player: Playerhand, payment: Payment, payload: Payload, at: string | undefined, payments: readonly ResourcePaymentChoice[] | undefined): Result<Paid, BlockedAvailability> {
  if (payment.kind === 'none') return ok({ state, spent: [], said: '' })
  if (payment.kind === 'one') {
    const paid = spendResource(state, player.playerId, payment.resource, at, false, payments?.[0])
    return paid.ok
      ? ok({ state: paid.value.state, spent: [paid.value.spent], said: paid.value.said })
      : err(
          blocked(
            'needs-resource',
            paymentFailureText(state, player.playerId, payments, `You need ${/^[AEIOU]/.test(payment.resource) && payment.resource !== 'Uranium' ? 'an' : 'a'} ${payment.resource} token, or a culture card that can be played as one.`, [payment.resource]),
          ),
        )
  }
  if (payment.kind === 'each') {
    const each = spendEachResource(state, player.playerId, payment.kinds, at, payments)
    return each.ok ? ok(each.value) : err(blocked('needs-resource', paymentFailureText(state, player.playerId, payments, missingEachText(state, player.playerId, each.error.missing), payment.kinds)))
  }
  const names = namedResources(payload, payment.count)
  if (!names.ok) return err(blocked('unavailable', names.error))
  const paid = spendAnyResources(state, player.playerId, names.value, at, payments)
  if (!paid.ok) {
    return err(
      blocked('needs-resource', paymentFailureText(state, player.playerId, payments, `You cannot pay ${payment.count} resources: you hold too few resource tokens or culture cards that can be played as a resource.`, Array.from({ length: payment.count }, () => null))),
    )
  }
  return ok(paid.value)
}

function paymentAvailability(state: GameState, playerId: string, payment: Payment): AssistedAvailability {
  if (payment.kind === 'none') return READY
  if (payment.kind === 'one') return resourceAvailability(state, playerId, payment.resource)
  if (payment.kind === 'each') return eachResourceAvailability(state, playerId, payment.kinds)
  return anyResourcesAvailability(state, playerId, payment.count)
}

export function techAbility<K extends EffectKind, Plan>(spec: TechAbility<K, Plan>): AssistedActionDefinition {
  const usageKey = usageKeyOf(spec.techName)
  return {
    kind: spec.kind,
    techName: spec.techName,
    label: spec.techName,
    button: true,
    usageKey,
    phase: spec.phase,
    group: spec.group ?? GROUP,
    ...(spec.payment.kind === 'none' ? {} : {
      cost: spec.payment.kind === 'one' ? [spec.payment.resource]
        : spec.payment.kind === 'each' ? spec.payment.kinds
          : Array.from({ length: spec.payment.count }, () => null),
    }),
    ...(spec.buttonText === undefined ? {} : { buttonText: spec.buttonText }),

    availability(state, playerId) {
      const player = playerOf(state, playerId)
      if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
      const tech = techBlock(player, spec.techName)
      if (tech !== undefined) return tech
      const turn = turnFor(state, player, spec.phase)
      if (turn === undefined) return blocked('wrong-phase', phaseReason(spec.phase))
      const stopped = spec.block?.(state, player)
      if (stopped !== undefined && spec.blockBeforeUsed === true) return stopped
      if (turn.usedActions.includes(usageKey)) return blocked('used', usedReason(spec.techName))
      if (stopped !== undefined) return stopped
      const payable = paymentAvailability(state, playerId, spec.payment)
      const caution = payable.status === 'ready' ? spec.warn?.(state, player) : undefined
      if (payable.status !== 'ready' || caution === undefined) return payable
      return { ...payable, warning: payable.warning === undefined ? caution : `${payable.warning} ${caution}` }
    },

    apply(state, player, context) {
      const turn = turnFor(state, player, spec.phase)
      if (turn === undefined) return err(rejected(spec.kind, blocked('wrong-phase', phaseReason(spec.phase))))
      const stopped = spec.block?.(state, player)
      if (stopped !== undefined) return err(rejected(spec.kind, stopped))
      const refuse = (status: BlockedAvailability['status'], reason: string): EngineError =>
        rejected(spec.kind, blocked(status, reason))
      const payload: Payload = { ...context.payload }

      // Everything is checked before anything is paid, so a refusal spends nothing
      const planned = spec.plan(state, player, payload)
      if (!planned.ok) return err(refuse('unavailable', planned.error))
      const paid = pay(state, player, spec.payment, payload, context.at, context.payload?.payments)
      if (!paid.ok) return err(rejected(spec.kind, paid.error))

      const paying = playerOf(paid.value.state, player.playerId) ?? player
      // A target that is a player is read again from the paid state: a Gift from Afar paid for the ability may have changed it (its coin
      // counter), and an ability that writes its own copy back would undo that change
      const target = isPlayerTarget(planned.value) ? (playerOf(paid.value.state, planned.value.playerId) ?? planned.value) : planned.value
      const acted = spec.act(paid.value.state, paying, target as typeof planned.value, paid.value.spent, context)
      if (!acted.ok) return err(refuse('unavailable', acted.error))

      const after = playerOf(acted.value.state, player.playerId) ?? paying
      const marked = useTurnAction(acted.value.state, after, turn, usageKey, after.stats)
      const logged = appendLog(marked, {
        username: player.username,
        playerId: player.playerId,
        publicLog:
          `${player.username} used ${spec.techName}: ${paid.value.said}${acted.value.said}` +
          (context.confirmedRepeat ? REPEAT_NOTE : ''),
        privateLog: '',
        createdAt: context.at ?? null,
        assistedActionId: context.requestId,
      })
      const logId = lastLogId(logged)
      // What only the player may read follows the public line: a card is named here and never there
      const withPrivate = (acted.value.privateLines ?? []).reduce(
        (current, line) =>
          appendLog(current, { username: player.username, playerId: player.playerId, privateLog: line, createdAt: context.at ?? null }),
        logged,
      )
      return ok({
        state: countLinesIn(withPrivate, acted.value.historyIds ?? []),
        effect: acted.value.effect,
        logId,
      })
    },

    reverse(state, player, record, at) {
      const effect = record.effect
      if (effect.kind !== spec.effectKind) return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
      const typed = effect as EffectOf<K>
      const undone = spec.undo(state, player, typed, record, at)
      if (!undone.ok) return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId: record.logId, reason: undone.error })
      const holder = playerOf(undone.value.state, player.playerId) ?? player
      const returned = returnResources(undone.value.state, holder, typed.spent, at, record.logId)
      if (!returned.ok) return returned
      return ok({
        state: returned.value,
        text:
          `${player.username}'s ${spec.techName} was undone` +
          (typed.spent.length === 0 ? '' : `: ${joinList(typed.spent.map(returnedText))} returned`) +
          undone.value.said,
      })
    },
  }
}

// ---------------------------------------------------------------------------
// Obsoleting a wonder: Monarchy and Gunpowder
// ---------------------------------------------------------------------------

/** What an obsolete leaves for the undo: the wonder, its former owner and the board history entry of the change. */
export interface DisabledWonder {
  readonly pieceId: string
  readonly label: string
  readonly ownerId: string
  readonly ownerUsername: string
  readonly historyId: string
  /** The Pyramids' owner went into Anarchy with them (ruling 236): the government the undo gives back. */
  readonly anarchy?: GovernmentLoss
}

/**
 * Marks a wonder disabled through the same board change and history entry as the hand-made disable (`setWonderOwner` with
 * `disable: true`, issue #306): the owner is cleared, the piece stays and is drawn crossed out, its culture token is unaffected.
 */
export function disableWonder(
  state: GameState,
  player: Playerhand,
  wonder: ObsoletableWonder,
  at: string | undefined,
): Result<{ readonly state: GameState; readonly disabled: DisabledWonder; readonly said: string }, string> {
  const done = setWonderOwner(state, { playerId: player.playerId, pieceId: wonder.pieceId, ownerId: null, disable: true, ...(at === undefined ? {} : { at }) })
  const entry = done.ok ? done.value.board.history.at(-1) : undefined
  if (!done.ok || entry === undefined) return err(`${wonder.label} could not be disabled.`)
  // Without the Pyramids their owner may no longer know the government they are in (ruling 236)
  const isPyramids = state.board.pieces.some((piece) => piece.id === wonder.pieceId && piece.assetId === PYRAMIDS_ASSET_ID)
  const lost = isPyramids ? anarchyForLostPyramids(done.value, wonder.ownerId) : { state: done.value, note: '' }
  return ok({ state: lost.state, disabled: { ...wonder, historyId: entry.id, ...(lost.loss === undefined ? {} : { anarchy: lost.loss }) }, said: lost.note })
}

/** Takes the disable back: owner and flag as they were, or the reason it cannot be (the wonder or its owner changed since). */
export function enableWonder(
  state: GameState,
  player: Playerhand,
  wonder: DisabledWonder,
  at: string | null,
): Result<{ readonly state: GameState; readonly said: string }, string> {
  const piece = state.board.pieces.find((candidate) => candidate.id === wonder.pieceId)
  if (piece === undefined) return err(`${wonder.label} is no longer on the board, so it cannot be enabled again.`)
  if (piece.disabled !== true || (piece.ownerId ?? null) !== null) {
    return err(`${wonder.label} was changed since (its owner or its disabled mark is not as it was left), so it cannot be restored. Correct the owner list by hand.`)
  }
  if (playerOf(state, wonder.ownerId) === undefined) return err(`${wonder.ownerUsername} is no longer in the game, so ${wonder.label} cannot be given back.`)
  const restored = setWonderOwner(state, { playerId: player.playerId, pieceId: wonder.pieceId, ownerId: wonder.ownerId, ...(at === null ? {} : { at }) })
  if (!restored.ok) return err(`${wonder.label} could not be restored.`)
  const said = `${wonder.label} is enabled again and back with ${wonder.ownerUsername}`
  if (wonder.anarchy === undefined) return ok({ state: restored.value, said })
  // The government the obsolete took is given back, unless the player has left Anarchy since
  const governed = leaveAnarchy(restored.value, wonder.anarchy)
  return governed === undefined
    ? ok({ state: restored.value, said: `${said}; ${wonder.ownerUsername} has left Anarchy since, so the government stays as it is` })
    : ok({ state: governed, said: `${said}, back in ${wonder.anarchy.from}` })
}

// ---------------------------------------------------------------------------
// Production boosts: Animal Husbandry, Construction, Banking, Plastics
// ---------------------------------------------------------------------------

export { PRODUCTION_BOOSTS }

function productionBoost(spec: BoostSpec): AssistedActionDefinition {
  return techAbility<'productionBoost', { readonly pieceId: string; readonly label: string }>({
    kind: spec.kind,
    techName: spec.techName,
    effectKind: 'productionBoost',
    phase: 'CM',
    buttonText: `Use ${spec.techName} (Wheat: +${spec.amount} production)`,
    payment: { kind: 'one', resource: 'Wheat' },

    plan(state, player, payload) {
      const pieceId = payload['cityPieceId']
      const city = typeof pieceId === 'string' ? cityProductionsOf(state, player).find((candidate) => candidate.pieceId === pieceId) : undefined
      return city === undefined ? err('Choose one of your cities on the map.') : ok({ pieceId: city.pieceId, label: city.label })
    },

    // The bonus is not stored on the city: `cityProductionsOf` reads it from this record while it is applied
    act(state, _player, city, spent) {
      return ok({
        state,
        said: `, so ${city.label} produces ${spec.amount} extra production this turn`,
        effect: { kind: 'productionBoost', tech: spec.techName, cityPieceId: city.pieceId, cityLabel: city.label, amount: spec.amount, spent },
      })
    },

    undo(state, _player, effect) {
      return ok({ state, said: ` and the extra ${effect.amount} production was taken off ${effect.cityLabel}` })
    },
  })
}

// ---------------------------------------------------------------------------
// Pottery: Any 2, one coin on the tech
// ---------------------------------------------------------------------------

/** The coins a counter may hold: its printed limit, and 2 more for the owner of an active Internet (as Democracy's purchase). */
function coinCapacityOf(state: GameState, player: Playerhand, key: CoinSourceKey): number | null {
  const source = findCoinSource(key)
  if (source === undefined || source.max === null) return null
  const internet = activeWonderOwnerIds(state.board.pieces, 'wonders/internet', blockadedPieceIds(state))
  return source.max + (internet.has(player.playerId) ? 2 : 0)
}

const pottery = techAbility<'pottery', null>({
  kind: 'pottery',
  techName: 'Pottery',
  effectKind: 'pottery',
  phase: 'CM',
  buttonText: 'Use Pottery (any 2 resources: +1 coin)',
  payment: { kind: 'any', count: 2 },

  block(state, player) {
    const max = coinCapacityOf(state, player, 'pottery')
    return max !== null && player.stats.coinSources.pottery >= max
      ? blocked('unavailable', 'Pottery is already at its coin capacity.')
      : undefined
  },

  plan: () => ok(null),

  act(state, player, _plan, spent) {
    const coins = player.stats.coinSources.pottery + 1
    const stats = { ...player.stats, coinSources: withCoinSource(player.stats.coinSources, 'pottery', coins) }
    const next = withPlayerHand(state, { ...player, stats })
    return ok({
      state: next,
      said: ` and added 1 coin (${totalCoins(coinSourcesOf(next, { ...player, stats }))}) to Pottery`,
      effect: { kind: 'pottery', spent },
    })
  },

  undo(state, player) {
    if (player.stats.coinSources.pottery < 1) return err('Pottery holds no coin any more, so there is none to take off.')
    const stats = { ...player.stats, coinSources: withCoinSource(player.stats.coinSources, 'pottery', player.stats.coinSources.pottery - 1) }
    return ok({ state: withPlayerHand(state, { ...player, stats }), said: ' and 1 coin was removed from Pottery' })
  },
})

// ---------------------------------------------------------------------------
// Philosophy: Any 3, a random Great Person
// ---------------------------------------------------------------------------

const philosophy = techAbility<'philosophy', null>({
  kind: 'philosophy',
  techName: 'Philosophy',
  effectKind: 'philosophy',
  phase: 'CM',
  buttonText: 'Use Philosophy (any 3 resources: a great person)',
  payment: { kind: 'any', count: 3 },

  block: (state) =>
    anyGreatPersonMarkerLeft(state) ? undefined : blocked('unavailable', 'No Great Person marker is left, so no great person can be gained.'),

  plan: () => ok(null),

  // A Great Person is gained as a culture advance's Great Person space gains one (supply, marker and shuffle rules
  // included). The card is private: the public line has the marker type and the logged item number, the name goes to
  // the player's own log
  act(state, player, _plan, spent, context) {
    // As a Great Person space draws: one card, one more for Organized Religion and one more for the Greeks, of which they keep one
    const count = rewardDrawCount(state, player, 'greatPerson')
    const gained = gainGreatPerson(state, player, { requestId: context.requestId, at: context.at, count, level: 1, step: 0 })
    if (!gained.ok) return err(gained.error)
    if (gained.value.outcome === 'none') return err(`No great person could be gained: ${gained.value.phrase.replace(/^gained no Great Person, because /, '')}.`)
    return ok({
      state: gained.value.state,
      said: `, and ${gained.value.phrase}`,
      privateLines: gained.value.privateText === '' ? [] : [`Philosophy: ${gained.value.privateText}`],
      historyIds: [gained.value.marker?.historyId],
      effect: {
        kind: 'philosophy',
        spent,
        drawn: gained.value.drawn,
        rejected: gained.value.rejected,
        kept: gained.value.kept,
        marker: gained.value.marker,
      },
    })
  },

  // The card goes back to the deck (which is shuffled, as every undo of a draw does) if it is still in the hand
  undo(state, player, effect, record, at) {
    if (effect.marker !== null) {
      const blockedBy = markerUndoBlock(state, record.playerId, effect.marker)
      if (blockedBy !== undefined) return err(blockedBy)
    }
    const restored = restoreDrawnCards(state, player, record.id, [...effect.drawn, ...effect.rejected], effect.kept, 'GREAT_PERSON')
    if (!restored.ok) return err('The Great Person card is no longer in your hand, so Philosophy cannot be undone.')
    let deck = restored.value
    if (effect.marker !== null) {
      const removed = removeGreatPersonMarker(deck, record, effect.marker, at)
      if (!removed.ok) return err(removed.error)
      deck = removed.value
    }
    return ok({ state: deck, said: ` and the great person card was put back in the deck${removedMarkerText(effect.marker)}` })
  },
})

// ---------------------------------------------------------------------------
// Education: one of each of Incense, Iron, Silk and Wheat, a free tech in City Management
// ---------------------------------------------------------------------------

/**
 * The free tech is a `TechGrant` that is spent in City Management (`phase: 'CM'`) by revealing the tech the player
 * chose, in place of the Start of Turn the other grants wait for.
 */
const education = techAbility<'education', null>({
  kind: 'education',
  techName: 'Education',
  effectKind: 'education',
  phase: 'CM',
  buttonText: 'Use Education (Incense, Iron, Silk and Wheat: a free tech)',
  // Exactly these four, one of each (human, 2026-11-13): nothing is chosen, so the button pays directly. A token of the kind,
  // else a culture card that can be played as it; no card can be Incense, so an Incense token is always needed
  payment: { kind: 'each', kinds: ['Incense', 'Iron', 'Silk', 'Wheat'] },

  plan: () => ok(null),

  act(state, player, _plan, spent, context) {
    const grant: TechGrant = {
      id: context.requestId,
      source: 'Education',
      level: null,
      turnNumber: turnStatus(state).currentTurn,
      phase: 'CM',
    }
    return ok({
      state: withPlayerHand(state, { ...player, techGrants: [...player.techGrants, grant] }),
      said: ', and may learn a new tech of their choice for free: choose and reveal it in the tech tree during City Management',
      effect: { kind: 'education', spent, grantId: grant.id },
    })
  },

  undo(state, player, effect) {
    const spentGrant = grantUndoBlock(player, effect.grantId)
    if (spentGrant !== undefined) return err(spentGrant)
    return ok({
      state: withPlayerHand(state, { ...player, techGrants: player.techGrants.filter((grant) => grant.id !== effect.grantId) }),
      said: ' and the free tech was taken back',
    })
  },
})

// ---------------------------------------------------------------------------
// Horseback Riding: Silk in the Trade phase, 9 trade for the player and 6 for another
// ---------------------------------------------------------------------------

const HORSEBACK_SELF = 9
const HORSEBACK_OTHER = 6

const roomFor = (player: Playerhand, gain: number): number =>
  Math.max(0, Math.min(gain, tradeCeilingOf(player.civilization?.name) - player.stats.trade))

const horsebackRiding = techAbility<'horsebackRiding', Playerhand>({
  kind: 'horsebackRiding',
  techName: 'Horseback Riding',
  effectKind: 'horsebackRiding',
  phase: 'TRADE',
  buttonText: `Use Horseback Riding (Silk: +${HORSEBACK_SELF} trade, another player +${HORSEBACK_OTHER})`,
  payment: { kind: 'one', resource: 'Silk' },

  plan: otherPlayer,

  // Each gain stops at the end of the trade track; what was added is what an undo takes off
  act(state, player, target, spent) {
    const gained = roomFor(player, HORSEBACK_SELF)
    const targetGained = roomFor(target, HORSEBACK_OTHER)
    const mine = { ...player, stats: { ...player.stats, trade: player.stats.trade + gained } }
    const theirs = { ...target, stats: { ...target.stats, trade: target.stats.trade + targetGained } }
    return ok({
      state: withPlayerHand(withPlayerHand(state, mine), theirs),
      said: `, gaining ${gained} (${mine.stats.trade}) trade, and ${target.username} gained ${targetGained} (${theirs.stats.trade}) trade`,
      effect: { kind: 'horsebackRiding', spent, gained, targetId: target.playerId, targetGained },
    })
  },

  // Refused when a player has spent the trade since: the gain cannot be taken off what is no longer there
  undo(state, player, effect) {
    const target = playerOf(state, effect.targetId)
    if (target === undefined) return err('The other player is no longer in the game.')
    if (player.stats.trade < effect.gained) return err(`You have spent some of the ${effect.gained} trade since, so it cannot be taken back. Correct the trade by hand.`)
    if (target.stats.trade < effect.targetGained) return err(`${target.username} has spent some of the ${effect.targetGained} trade since, so it cannot be taken back.`)
    const mine = { ...player, stats: { ...player.stats, trade: player.stats.trade - effect.gained } }
    const theirs = { ...target, stats: { ...target.stats, trade: target.stats.trade - effect.targetGained } }
    return ok({
      state: withPlayerHand(withPlayerHand(state, mine), theirs),
      said: `, ${effect.gained} (${mine.stats.trade}) trade removed from ${player.username} and ${effect.targetGained} (${theirs.stats.trade}) from ${target.username}`,
    })
  },
})

// ---------------------------------------------------------------------------
// Mysticism: a Spy forces an opponent to discard a coin token of the player's choice
// ---------------------------------------------------------------------------

/** The counters that hold coin tokens, the ones a coin can be invested from (the printed "1 coin" and wonder coins are not tokens). */
const COIN_TOKEN_SOURCES: readonly string[] = INVESTABLE_COIN_SOURCES

const mysticism = techAbility<'mysticism', { readonly target: Playerhand; readonly source: CoinSourceKey; readonly label: string }>({
  kind: 'mysticism',
  techName: 'Mysticism',
  effectKind: 'mysticism',
  phase: 'CM',
  buttonText: 'Use Mysticism (Spy: an opponent discards a coin)',
  payment: { kind: 'one', resource: 'Spy' },

  plan(state, player, payload) {
    const target = otherPlayer(state, player, payload)
    if (!target.ok) return target
    const source = payload['source']
    const known = typeof source === 'string' && COIN_TOKEN_SOURCES.includes(source) ? findCoinSource(source) : undefined
    if (known === undefined) return err(`Choose one of the counters that hold coin tokens: ${COIN_TOKEN_SOURCES.map((key) => findCoinSource(key)?.label ?? key).join(', ')}.`)
    if (coinSourcesOf(state, target.value)[known.key as CoinSourceKey] < 1) return err(`${target.value.username} holds no coin on ${known.label}.`)
    return ok({ target: target.value, source: known.key as CoinSourceKey, label: known.label })
  },

  act(state, player, plan, spent, context) {
    const { target, source, label } = plan
    const counters = withCoinSource(target.stats.coinSources, source, target.stats.coinSources[source] - 1)
    const theirs = { ...target, stats: { ...target.stats, coinSources: counters } }
    const lowered = withPlayerHand(state, theirs)
    const taken = source === 'sheet' ? takeCoinMarker(lowered, target.playerId, { playerId: player.playerId, at: context.at }) : { state: lowered, marker: undefined }
    return ok({
      state: taken.state,
      said: `, so ${target.username} discards a coin from ${label} (${totalCoins(coinSourcesOf(taken.state, theirs))} left)`,
      effect: { kind: 'mysticism', spent, targetId: target.playerId, source, ...(taken.marker === undefined ? {} : { marker: taken.marker }) },
    })
  },

  undo(state, player, effect, _record, at) {
    const target = playerOf(state, effect.targetId)
    if (target === undefined) return err('The other player is no longer in the game.')
    const label = findCoinSource(effect.source)?.label ?? effect.source
    const key = effect.source as CoinSourceKey
    const theirs = {
      ...target,
      stats: { ...target.stats, coinSources: withCoinSource(target.stats.coinSources, key, target.stats.coinSources[key] + 1) },
    }
    const restored = withPlayerHand(state, theirs)
    const back =
      effect.marker === undefined
        ? restored
        : putPieceBackKeepingSheet(restored, { playerId: player.playerId, piece: effect.marker.piece, index: effect.marker.index, ...(at === null ? {} : { at }) })
    return ok({ state: back, said: ` and the coin was given back to ${target.username} on ${label}` })
  },
})

// ---------------------------------------------------------------------------
// Writing, Civil Service, Mass Media: a Spy cancels something of another player
// ---------------------------------------------------------------------------

interface CancelSpec {
  readonly kind: AssistedActionKind
  readonly techName: string
  readonly phase: 'ANY'
  /** What it cancels, for the line: "a city action". */
  readonly what: string
  /** A rule that goes with it ("the resources spent on it are lost"), or `''`. */
  readonly rule: string
}

const CANCELS: readonly CancelSpec[] = [
  { kind: 'writing', techName: 'Writing', phase: 'ANY', what: 'a city action', rule: '' },
  { kind: 'civilService', techName: 'Civil Service', phase: 'ANY', what: 'a culture event', rule: '' },
  { kind: 'massMedia', techName: 'Mass Media', phase: 'ANY', what: 'a resource ability', rule: ', and the resources spent on it are lost' },
]

const MAX_NOTE = 80

/**
 * The game has no pending action to stop, so the cancel is paid and logged and the cancelled thing is settled by hand:
 * the other player takes it back with the undo vote, or corrects it. The line says so.
 */
function cancelAbility(spec: CancelSpec): AssistedActionDefinition {
  const definition = techAbility<'cancelAbility', { readonly target: Playerhand; readonly note: string }>({
    kind: spec.kind,
    techName: spec.techName,
    effectKind: 'cancelAbility',
    phase: spec.phase,
    buttonText: `Use ${spec.techName} (Spy: cancel ${spec.what})`,
    payment: { kind: 'one', resource: 'Spy' },

    plan(state, player, payload) {
      const target = otherPlayer(state, player, payload)
      if (!target.ok) return target
      const note = payload['note']
      if (note !== undefined && (typeof note !== 'string' || note.length > MAX_NOTE)) return err(`The note must be text of at most ${MAX_NOTE} characters.`)
      // Control characters would break the public line; runs of them become one space (the route does the same)
      return ok({ target: target.value, note: (note ?? '').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() })
    },

    act(state, _player, plan, spent) {
      return ok({
        state,
        said:
          `, cancelling ${spec.what} of ${plan.target.username}${plan.note === '' ? '' : ` (${plan.note})`}${spec.rule}. ` +
          'The game does not stop it: settle it by hand, or undo it with the vote',
        effect: { kind: 'cancelAbility', tech: spec.techName, spent, targetId: plan.target.playerId, note: plan.note },
      })
    },

    undo(state) {
      return ok({ state, said: `; ${spec.what} that was cancelled is not brought back by the game` })
    },
  })
  // The cancel itself is made from the log (`cancellation.ts`): it rewinds the game to before the target. This button only
  // shows the Spy to pay with and starts that mode; pressing it as an action would log a cancel that stops nothing.
  return {
    ...definition,
    itemPaymentsOnly: true,
    strictOnce: true,
    availability(state, playerId) {
      const base = definition.availability(state, playerId)
      if (base.status === 'used') return { ...base, reason: `${spec.techName} has already been used this turn.` }
      if (base.status === 'ready' && itemPaymentIds(state, playerId, 'Spy').length === 0 && kremlinItemChoices(state, playerId).length === 0) {
        return blocked('needs-resource', 'A Spy that is only a piece in your player area cannot cancel: use a Spy token in your hand, or a culture card that can be played as one.')
      }
      return base
    },
    apply: () => err(rejected(spec.kind, blocked('unavailable', `Use the Cancel button next to ${spec.what} in the log: ${spec.techName} rewinds the game to before it.`))),
  }
}

// ---------------------------------------------------------------------------
// Monarchy: Silk, obsolete an ancient wonder (logged) or kill one random unit card of another player
// ---------------------------------------------------------------------------

type MonarchyPlan =
  | { readonly mode: 'obsolete'; readonly wonder: ObsoletableWonder }
  | { readonly mode: 'kill'; readonly target: Playerhand; readonly units: readonly UnitItem[] }

const BATTLE_ON = 'A battle is on, so no unit can be killed until it is over.'
const NO_WONDER = 'No ancient wonder is owned by another player, so there is none to obsolete.'

/** Never the player's own: nobody means to obsolete those (human, 2026-12-26). */
const rivalWondersOf = (state: GameState, player: Playerhand): readonly ObsoletableWonder[] =>
  obsoletableWondersOf(state.board, state.players.filter((other) => other.playerId !== player.playerId))

/**
 * The unit cards in a hand that a kill may take: every one of them. No battle is on (a kill is refused then), so none is in a
 * live arena; a unit that went back into the hand when End battle set its battle aside is an ordinary standing unit, and
 * undoing End battle already skips a card that has left the hand.
 */
const unitCardsOf = (player: Playerhand): readonly UnitItem[] => player.items.filter(isUnit)

const monarchy = techAbility<'monarchy', MonarchyPlan>({
  kind: 'monarchy',
  techName: 'Monarchy',
  effectKind: 'monarchy',
  phase: 'CM',
  buttonText: 'Use Monarchy (Silk: obsolete a wonder, or kill a random unit)',
  payment: { kind: 'one', resource: 'Silk' },

  // The button stays ready for the mode that works: the warning says why the other does not. Obsolete needs an ancient wonder
  // another player owns; the kill waits for the end of a battle
  warn(state, player) {
    const cautions = [
      ...(rivalWondersOf(state, player).length === 0 ? [NO_WONDER] : []),
      ...(state.battle === null ? [] : [BATTLE_ON]),
    ]
    return cautions.length === 0 ? undefined : cautions.join(' ')
  },

  plan(state, player, payload) {
    const mode = payload['mode']
    if (mode === 'obsolete') {
      const id = payload['wonderPieceId']
      const wonder = typeof id === 'string' ? rivalWondersOf(state, player).find((candidate) => candidate.pieceId === id) : undefined
      return wonder === undefined
        ? err('Choose an ancient wonder that another player owns and that is not disabled yet. Nothing was spent.')
        : ok({ mode, wonder })
    }
    if (mode !== 'kill') return err('Choose obsolete or kill.')
    if (state.battle !== null) return err('A battle is on: kill a unit when it is over (obsolete is still possible). Nothing was spent.')
    const target = otherPlayer(state, player, payload)
    if (!target.ok) return target
    const units = unitCardsOf(target.value)
    if (units.length === 0) return err(`${target.value.username} holds no unit card to kill.`)
    return ok({ mode, target: target.value, units })
  },

  act(state, player, plan, spent, context) {
    if (plan.mode === 'obsolete') {
      const disabled = disableWonder(state, player, plan.wonder, context.at)
      if (!disabled.ok) return err(disabled.error)
      return ok({
        state: disabled.value.state,
        said: `, obsoleting ${plan.wonder.label} of ${plan.wonder.ownerUsername}: the wonder is disabled${disabled.value.said}`,
        historyIds: [disabled.value.disabled.historyId],
        effect: { kind: 'monarchy', spent, mode: 'obsolete', wonder: disabled.value.disabled },
      })
    }
    // The random unit comes from the game's seed, so a replay of the same state kills the same card
    const [index, rng] = nextInt(state.rng, plan.units.length)
    const killed = plan.units[index]
    if (killed === undefined) return err(`${plan.target.username} holds no unit card to kill.`)
    const victim = plan.target
    const inBattlehand = victim.battlehand.some((unit) => unit.id === killed.id)
    const next = withPlayerHand({ ...state, rng }, {
      ...victim,
      items: victim.items.filter((item) => item.id !== killed.id),
      battlehand: victim.battlehand.filter((unit) => unit.id !== killed.id),
    })
    return ok({
      // A discard is open information, so the line names the unit in full with its item number, as Gustavus Adolphus' discards do
      state: { ...next, discardedItems: [...next.discardedItems, { ...killed, hidden: true }] },
      said: `, killing ${discardedName(killed)} from ${victim.username}'s hand`,
      effect: { kind: 'monarchy', spent, mode: 'kill', targetId: victim.playerId, killed, ...(inBattlehand ? { inBattlehand: true as const } : {}) },
    })
  },

  undo(state, player, effect, _record, at) {
    if (effect.mode === 'obsolete') {
      if (effect.wonder === undefined) return ok({ state, said: '; no wonder was recorded, so nothing is changed' })
      const enabled = enableWonder(state, player, effect.wonder, at)
      return enabled.ok ? ok({ state: enabled.value.state, said: ` and ${enabled.value.said}` }) : err(enabled.error)
    }
    if (effect.killed === undefined || effect.targetId === undefined) return ok({ state, said: '; nothing was killed' })
    const victim = playerOf(state, effect.targetId)
    if (victim === undefined) return err('The other player is no longer in the game.')
    const killed = effect.killed
    if (!state.discardedItems.some((item) => item.id === killed.id)) {
      return err(`${itemName(killed)} is no longer in the discard pile, so it cannot be returned to ${victim.username}.`)
    }
    // A battle reopened since the kill still has this card's unit in its arena (or among its fallen): the card comes back locked
    // in it, as every card of a unit in the arena is, so it cannot be placed on a second front
    const inActiveBattle =
      state.battle !== null && [...state.battle.arena, ...state.battle.departedUnits].some((unit) => unit.unit.id === killed.id)
    const returned = inActiveBattle && isUnit(killed) ? { ...killed, inBattle: true } : killed
    const back = withPlayerHand(state, {
      ...victim,
      items: [...victim.items, returned],
      battlehand: effect.inBattlehand === true ? [...victim.battlehand, returned as UnitItem] : victim.battlehand,
    })
    return ok({
      state: { ...back, discardedItems: back.discardedItems.filter((item) => item.id !== killed.id) },
      said: ` and ${discardedName(killed)} was returned to ${victim.username}'s hand`,
    })
  },
})

// ---------------------------------------------------------------------------
// Metalworking: Iron in a battle, one of the player's own arena units gets +3 attack
// ---------------------------------------------------------------------------

const METALWORKING_BONUS = 3

/** The arena unit of the battle on now, or the one End battle set aside, by the battle's id. */
function arenaUnitIn(state: GameState, battleId: string, arenaUnitId: string): ArenaUnit | undefined {
  const battle = state.battle?.id === battleId ? state.battle : state.endedBattle?.battle.id === battleId ? state.endedBattle.battle : undefined
  return battle?.arena.find((unit) => unit.id === arenaUnitId)
}

/** Replaces the whole arena of the battle on now or the one set aside. */
function withBattleArena(state: GameState, battleId: string, arena: readonly ArenaUnit[]): GameState {
  if (state.battle?.id === battleId) return { ...state, battle: { ...state.battle, arena } }
  if (state.endedBattle !== null && state.endedBattle.battle.id === battleId) {
    return { ...state, endedBattle: { ...state.endedBattle, battle: { ...state.endedBattle.battle, arena } } }
  }
  return state
}

/** The units of the battle on now that this player placed and Metalworking may boost: the living, and one that fell on its arrival. */
const ownArenaUnits = (state: GameState, playerId: string): readonly ArenaUnit[] => {
  const arena = state.battle?.arena ?? []
  return arena.filter((unit) => unit.placedBy === playerId && (!unit.killed || fellOnArrival(arena, unit)))
}

const metalworking = techAbility<'metalworking', ArenaUnit>({
  kind: 'metalworking',
  techName: 'Metalworking',
  effectKind: 'metalworking',
  phase: 'ANY',
  group: 'Battle',
  buttonText: `Use Metalworking (Iron: +${METALWORKING_BONUS} attack)`,
  payment: { kind: 'one', resource: 'Iron' },

  block(state, player) {
    if (state.battle === null) return blocked('wrong-phase', BATTLE_REASON)
    if (playerSideOf(state.battle, player.playerId) === null) return blocked('unavailable', 'You are not fighting in this battle.')
    if (ownArenaUnits(state, player.playerId).length === 0) return blocked('unavailable', 'You have no living unit in the arena to give attack to (nor one that fell the moment it was placed).')
    return undefined
  },

  plan(state, player, payload) {
    const id = payload['arenaUnitId']
    const unit = typeof id === 'string' ? ownArenaUnits(state, player.playerId).find((candidate) => candidate.id === id) : undefined
    return unit === undefined ? err('Choose one of your own living units in the arena, or one that fell the moment it was placed.') : ok(unit)
  },

  // Arena attack is typed by the players, so the +3 is added to what it shows now. A unit not announced yet is not named in
  // the public line, as the arena's own lines do not name it
  act(state, player, unit, spent) {
    const after = unit.attack + METALWORKING_BONUS
    const battleId = state.battle?.id ?? ''
    const named = unit.announced === false ? 'a unit it placed' : `${revealAll(unit.unit)} ${itemNumberText(state.logSecret, player, unit.unit)}`
    // A round already fought on the unit's front is fought again with the new attack (an Infantry that now out-hits a
    // Mounted it faces kills it first and takes nothing), so nobody has to correct the arena by hand
    const { arena, refight } = refightWithAttack(state.battle?.arena ?? [], unit.id, after)
    const next = withBattleArena(state, battleId, arena)
    return ok({
      state: next,
      // Not announced yet: the card is named in the player's own log, after the public line, and not in it
      privateLines:
        unit.announced === false
          ? [`Metalworking: ${revealAll(unit.unit)} ${itemNumberText(state.logSecret, player, unit.unit)} attack ${unit.attack} → ${after}`]
          : [],
      said: `, adding ${METALWORKING_BONUS} to the attack of ${named} (${unit.attack} → ${after})${refight === null ? '' : ' and the face-off on its front was fought again with the new attack'}`,
      effect: { kind: 'metalworking', spent, battleId, arenaUnitId: unit.id, before: unit.attack, after, ...(refight === null ? {} : { refight }) },
    })
  },

  undo(state, _player, effect) {
    const unit = arenaUnitIn(state, effect.battleId, effect.arenaUnitId)
    if (unit === undefined) return err('The unit is no longer in the arena, so its attack cannot be taken back.')
    if (unit.attack !== effect.after) return err(`The attack of the unit was edited since (it is ${unit.attack}, not ${effect.after}), so it cannot be taken back. Correct it by hand.`)
    const battle = state.battle?.id === effect.battleId ? state.battle : state.endedBattle?.battle.id === effect.battleId ? state.endedBattle.battle : undefined
    // What the fight again did to both units goes back first (each only while it still has what that round left it with), then the attack
    const arena = (effect.refight === undefined ? (battle?.arena ?? []) : undoRefight(battle?.arena ?? [], effect.refight)).map((candidate) =>
      candidate.id === unit.id ? { ...candidate, attack: effect.before } : candidate,
    )
    return ok({ state: withBattleArena(state, effect.battleId, arena), said: ` and the unit's attack went back from ${effect.after} to ${effect.before}${effect.refight === undefined ? '' : ', with the face-off on its front as it was before'}` })
  },
})

/** Every action of this file, in the order the projection lists them. */
export const TECH_ABILITY_ACTIONS: readonly AssistedActionDefinition[] = [
  ...PRODUCTION_BOOSTS.map(productionBoost),
  pottery,
  philosophy,
  education,
  horsebackRiding,
  mysticism,
  ...CANCELS.map(cancelAbility),
  monarchy,
  metalworking,
]
