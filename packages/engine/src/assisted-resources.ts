/**
 * Paying a resource for an assisted action, and putting it back on an undo.
 *
 * Automatic payments use a token first (a hut/village in the hand, then a piece in the player's area) and, when the
 * player has none, a culture card in the hand that can be played as that resource (A Generous Gift, A Princely Gift:
 * `card-timing.ts`), which is discarded as `playCard` discards it (human, 2026-11-13). Explicit payments may choose a
 * card even with tokens held. A Gift from Afar is only ever an explicit choice: it must name another player (`giftTo`),
 * who receives a coin token (`culture-gift.ts`, human 2026-12-11). Every resource ability pays through here.
 *
 * Its own file so the Start of Turn abilities that cost a resource (Ecology) and the
 * cards of `assisted.ts` share one body. Imports only what the registry already
 * imports; nothing here is computed at load time (see the cycle note in `assisted.ts`).
 */

import { BOARD_SYSTEM_ACTOR, markFollowsCard, movePieceUnchecked, removePiece, removePieceAsSystem } from './actions/board.js'
import { READY, blocked, placeBack, playerOf, restoreSupplyBlock, waitingCardIds, withPlayerHand } from './assisted-core.js'
import type { ApplyContext, AssistedAvailability } from './assisted-core.js'
import { areaAt, areaSlotRegion, nextFreeSlot, playerAreas } from './board.js'
import type { BoardPiece } from './board.js'
import { cardPlayRuleOf } from './card-timing.js'
import type { EngineError } from './errors.js'
import { itemName } from './item.js'
import type { Item } from './item.js'
import { appendPublicLog, itemNumberText } from './log.js'
import type { Result } from './result.js'
import { err, ok } from './result.js'
import type { GameState, Playerhand, SpentResource } from './state.js'
import { turnStatus } from './turn.js'
import { KREMLIN_ASSET_ID, ownsActiveWonder } from './wonder-effects.js'
import { GIFT_CARD, giftRecipientName, giftRecipientProblem, giftRecipientsOf, giftUndoBlock, giveGiftCoin, takeGiftCoinBack } from './culture-gift.js'

const ARABS = 'Arabs'

/**
 * The culture the Arabs gain for each resource they spend. The civilization card prints 2; the human chose 1, which is
 * the value of the FAQ 2.0 ("Advanced Arabia"). Change it here only.
 */
export const ARAB_RESOURCE_CULTURE = 1

const normalize = (name: string): string => name.trim().toLowerCase()

export interface ResourcePaymentChoice {
  readonly resource: string
  /** `kremlin`: two resources paid as the Spy by The Kremlin; `id` is the first, `second` the other. */
  readonly kind: 'hut' | 'village' | 'piece' | 'card' | 'kremlin'
  readonly id: string
  /** The Kremlin only: the id of the second token or card. */
  readonly second?: string
  /** A Gift from Afar only (`kind` 'card'): the other player who receives its coin token. Required for that card, refused for any other. */
  readonly giftTo?: string
}

/**
 * A choice as the engine spends it again after a cancellation rewound the action. `skipGift` spends A Gift from Afar
 * without giving its coin: the rewind took the coin back and a cancellation never gives it again. Never on the wire:
 * `parseResourcePayments` allows only the keys of `ResourcePaymentChoice`.
 */
export interface SpendChoice extends ResourcePaymentChoice {
  readonly skipGift?: true
}

export interface ResourcePaymentOption {
  readonly choice: ResourcePaymentChoice
  readonly label: string
  readonly usesCurie?: boolean
  /** A Kremlin payment that includes a bare piece in the player area, which some actions cannot take. */
  readonly usesPiece?: true
  /** A Gift from Afar only: the players who may receive its coin token; the picker sends one as `choice.giftTo`. */
  readonly giftRecipients?: readonly { readonly playerId: string; readonly username: string }[]
}

/** "Iron", "Iron and Wheat", "Iron, Wheat and Silk": a list as the public lines say it. */
export const joinList = (names: readonly string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`

/** The culture cards that can be played as a resource, by name (`card-timing.ts` lists what each allows). */
const RESOURCE_CARD_NAMES: readonly string[] = [GIFT_CARD, 'A Generous Gift', 'A Princely Gift']
const AFAR = GIFT_CARD
const isGift = (item: Item): boolean => itemName(item) === GIFT_CARD

/** Whether any culture card can be played as `resource`. */
const cardCanPay = (resource: string): boolean =>
  RESOURCE_CARD_NAMES.some((name) => cardPlayRuleOf(name).resources.some((allowed) => normalize(allowed) === normalize(resource)))

/** The same for this player: the Indians may spend a card played as another resource as one of theirs. */
const cardCanPayFor = (state: GameState, playerId: string, resource: string): boolean =>
  cardCanPay(resource) || indianResource(state, playerId, resource) !== undefined

/** What a warning says of A Gift from Afar: its coin token needs a recipient, chosen in the payment choice. */
const AFAR_NOTE = 'choose who receives its coin token in the payment choice'
const noteOf = (name: string): string => (name === AFAR ? AFAR_NOTE : '')

/**
 * The culture cards in the player's hand that can be played as `resource`: those that are not used, are not still a
 * candidate of a pending reward (those are not the player's yet) and whose play rule lists the resource (`null`: any resource at all). The card with the fewest allowed resources is played first, so A Princely Gift, the only
 * Uranium card, is kept for last; ties go to the first in hand order. `gifts`: 'skip' leaves A Gift from Afar out (an
 * automatic payment has no recipient to give it to); 'last' lists it after every other card (an availability check that
 * falls back to it); 'include' lists it by the same order as the others (the explicit choices).
 */
function resourceCards(player: Playerhand, resource: string | null, gifts: GiftMode = 'include'): readonly Item[] {
  const wanted = resource === null ? null : normalize(resource)
  const waiting = waitingCardIds(player)
  const allowed = (item: Item): readonly string[] => cardPlayRuleOf(itemName(item)).resources
  const candidates = player.items.filter(
    (item) =>
      item.kind.startsWith('culture') &&
      item.ownerId === player.playerId &&
      !item.used &&
      !waiting.has(item.id) &&
      (gifts !== 'skip' || !isGift(item)) &&
      allowed(item).some((name) => wanted === null || normalize(name) === wanted),
  )
  return candidates.sort((a, b) => (gifts === 'last' ? Number(isGift(a)) - Number(isGift(b)) : 0) || allowed(a).length - allowed(b).length)
}

/** Whether a payment may be A Gift from Afar: never automatically, last for a check that falls back to it. */
type GiftMode = 'skip' | 'last' | 'include'

/** All physical payments of this kind, in the legacy token-first preference order. */
function physicalPayments(state: GameState, playerId: string, resource: string, tokensOnly: boolean, gifts: GiftMode = 'include'): readonly SpentResource[] {
  const player = playerOf(state, playerId)
  if (player === undefined) return []
  const wanted = normalize(resource)
  const waiting = waitingCardIds(player)
  const held: SpentResource[] = player.items.flatMap((item) =>
    (item.kind === 'hut' || item.kind === 'village') && item.ownerId === playerId && !item.used && !waiting.has(item.id) && normalize(item.name) === wanted
      ? [{ kind: item.kind, resource, itemId: item.id }]
      : [],
  )
  const areas = playerAreas(state.board, state.players)
  const pieces: SpentResource[] = state.board.pieces.flatMap((piece) =>
    piece.category === 'resource' &&
    piece.assetId === `resources/${wanted}` &&
    areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId === playerId
      ? [{ kind: 'piece', resource, piece }]
      : [],
  )
  const cards = tokensOnly ? [] : cardPayments(state, player, resource, resource, gifts)
  return [...held, ...pieces, ...cards]
}

/** The cards in hand that can be played as `playable` (`null`: as anything), each as a payment of `resource`. */
function cardPayments(state: GameState, player: Playerhand, playable: string | null, resource: string, gifts: GiftMode): readonly SpentResource[] {
  // With nobody else in the game there is no one to receive the coin, so the Gift cannot be played at all
  const mode: GiftMode = gifts !== 'skip' && giftRecipientsOf(state, player.playerId).length === 0 ? 'skip' : gifts
  return resourceCards(player, playable, mode).map((card) => ({ kind: 'card', resource, itemId: card.id }))
}

/**
 * The payment a resource would be made with, without paying it: a token (a hut/village in the player's hand comes
 * first, then a `resources/<name>` piece whose centre lies in the player's own area; a piece outside every area
 * is nobody's and is never taken), else, unless `tokensOnly`, a culture card that can be played as the resource.
 * Marie Curie: a Uranium spend may use the resource she armed instead. A Gift from Afar is never picked, unless
 * `scratchGift` (an availability check, which pays a copy of the game) says it may be, after every other card.
 */
export function findResourcePayment(
  state: GameState,
  playerId: string,
  resource: string,
  tokensOnly = false,
  wildcard = true,
  scratchGift?: string,
): SpentResource | undefined {
  const player = playerOf(state, playerId)
  if (player === undefined) return undefined

  const curieSubstitute = resource === 'Uranium' ? player.curieSubstitute ?? undefined : undefined
  const paid = curieSubstitute ?? resource
  // A token of the resource, then (the Indians) a token of another resource, and only then a culture card, which is lost:
  // one that can be played as the resource, then (the Indians) one played as something else
  const indian = curieSubstitute === undefined && wildcard
  const gifts: GiftMode = scratchGift === undefined ? 'skip' : 'last'
  const payment =
    physicalPayments(state, playerId, paid, true)[0] ??
    (indian ? indianPayments(state, playerId, resource)[0] : undefined) ??
    (tokensOnly ? undefined : physicalPayments(state, playerId, paid, false, gifts)[0] ??
      (indian ? indianCardPayments(state, playerId, resource, gifts)[0] : undefined))
  return payment === undefined ? undefined : { ...payment, ...(curieSubstitute === undefined ? {} : { curieSubstitute }) }
}

/** The resources the Indians may spend any resource as (civilization card); Spy and Uranium requests are not covered. */
const INDIAN_RESOURCES: readonly string[] = ['Incense', 'Iron', 'Silk', 'Wheat']

/** `resource` as the Indians' ability names it, or nothing: another civilization, or a Spy or Uranium. */
function indianResource(state: GameState, playerId: string, resource: string): string | undefined {
  if (playerOf(state, playerId)?.civilization?.name !== 'Indians') return undefined
  return INDIAN_RESOURCES.find((name) => normalize(name) === normalize(resource))
}

/**
 * The culture cards an Indian player may spend as `resource` whatever they can be played as: a card played as a resource
 * is a resource spent (FAQ 2.0), so Incense too, which no card names.
 */
function indianCardPayments(state: GameState, playerId: string, resource: string, gifts: GiftMode): readonly SpentResource[] {
  const player = playerOf(state, playerId)
  const wanted = indianResource(state, playerId, resource)
  return player === undefined || wanted === undefined ? [] : cardPayments(state, player, null, wanted, gifts)
}

/** The tokens an Indian player may spend as `resource` although they are another resource. */
function indianPayments(state: GameState, playerId: string, resource: string): readonly SpentResource[] {
  const wanted = indianResource(state, playerId, resource)
  if (wanted === undefined) return []
  return ANY_RESOURCES.filter((other) => normalize(other) !== normalize(wanted)).flatMap((other) =>
    physicalPayments(state, playerId, other, true).flatMap((payment): SpentResource[] =>
      payment.kind === 'card' ? [] : [{ ...payment, asResource: wanted }],
    ),
  )
}

const paymentId = (payment: SpentResource): string => payment.kind === 'piece' ? payment.piece.id : payment.itemId

/** Explicit choices retain normal Uranium options as well as the armed, one-shot substitutes. */
function selectablePayments(state: GameState, playerId: string, resource: string, wildcard = true): readonly SpentResource[] {
  const direct = physicalPayments(state, playerId, resource, false)
  const indian = wildcard ? [...indianPayments(state, playerId, resource), ...indianCardPayments(state, playerId, resource, 'include')] : []
  const normal = [...direct, ...indian.filter((payment) => !direct.some((other) => other.kind === payment.kind && paymentId(other) === paymentId(payment)))]
  const substitute = resource === 'Uranium' ? playerOf(state, playerId)?.curieSubstitute : undefined
  if (substitute === undefined || substitute === null) return normal
  // A card that can pay Uranium directly needs no substitution. Its wire choice is the same either way.
  return [...normal, ...physicalPayments(state, playerId, substitute, false)
    .filter((payment) => !normal.some((other) => other.kind === payment.kind && paymentId(other) === paymentId(payment)))
    .map((payment) => ({ ...payment, curieSubstitute: substitute }))]
}

// ---------------------------------------------------------------------------
// The Kremlin: "Any Time: Once per turn, you may spend any two resources instead of a spy."
// ---------------------------------------------------------------------------

const SPY = 'Spy'

/** The player owns an unblockaded Kremlin and has not used it this turn. */
export function kremlinOpen(state: GameState, playerId: string): boolean {
  const player = playerOf(state, playerId)
  return player !== undefined && ownsActiveWonder(state, playerId, KREMLIN_ASSET_ID) && player.kremlinTurn !== turnStatus(state).currentTurn
}

/**
 * What The Kremlin may pay with: each token or card that could pay any resource but the Spy itself, once. A Gift from Afar
 * is left out (it needs a recipient), and with `tokensOnly` so is every card.
 */
function kremlinSources(state: GameState, playerId: string, tokensOnly: boolean): readonly SpentResource[] {
  const seen = new Set<string>()
  return ANY_RESOURCES.filter((resource) => resource !== SPY).flatMap((resource) =>
    physicalPayments(state, playerId, resource, tokensOnly, 'skip').filter((payment) => {
      const id = paymentId(payment)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    }),
  )
}

function sourceLabel(player: Playerhand, payment: SpentResource): string {
  if (payment.kind === 'card') return `${itemName(player.items.find((item) => item.id === payment.itemId) ?? { name: 'culture card' } as Item)} (as ${payment.resource})`
  return `${payment.resource} (${payment.kind === 'hut' ? 'hand' : payment.kind === 'village' ? 'village in hand' : 'player area'})`
}

/** Every pair of resources The Kremlin could pay as the Spy now: none when it is not the player's or is used. */
function kremlinOptions(state: GameState, playerId: string): readonly ResourcePaymentOption[] {
  const player = playerOf(state, playerId)
  if (player === undefined || !kremlinOpen(state, playerId)) return []
  const sources = kremlinSources(state, playerId, false)
  return sources.flatMap((first, index) =>
    sources.slice(index + 1).map((second): ResourcePaymentOption => ({
      choice: { resource: SPY, kind: 'kremlin', id: paymentId(first), second: paymentId(second) },
      label: `The Kremlin: ${sourceLabel(player, first)} and ${sourceLabel(player, second)}, instead of a Spy`,
      ...(first.kind === 'piece' || second.kind === 'piece' ? { usesPiece: true as const } : {}),
    })),
  )
}

/** The Kremlin payments made of held tokens and cards only: what a cancellation can pay, as it pays again after a rewind. */
export function kremlinItemChoices(state: GameState, playerId: string): readonly ResourcePaymentChoice[] {
  return kremlinOptions(state, playerId).filter((option) => option.usesPiece !== true).map((option) => option.choice)
}

/**
 * Pays a Spy with two resources of the player's choice through The Kremlin: both are paid as any payment is, the second as
 * its own spend (so the Arabs gain culture for each), and the use of the turn is taken. Nothing is paid unless both are.
 */
function payKremlin(
  state: GameState,
  playerId: string,
  at: string | undefined,
  tokensOnly: boolean,
  choice: SpendChoice,
): Result<SpendOutcome, 'NO_RESOURCE'> {
  const player = playerOf(state, playerId)
  if (player === undefined || choice.second === undefined || choice.second === choice.id || !kremlinOpen(state, playerId)) return err('NO_RESOURCE')
  const sources = kremlinSources(state, playerId, tokensOnly)
  const first = sources.find((payment) => paymentId(payment) === choice.id)
  const second = sources.find((payment) => paymentId(payment) === choice.second)
  if (first === undefined || second === undefined) return err('NO_RESOURCE')
  const pay = (current: GameState, source: SpentResource) =>
    payResource(current, playerId, source.resource, at, tokensOnly, { resource: source.resource, kind: source.kind, id: paymentId(source) }, false, undefined)
  const paidFirst = pay(state, first)
  if (!paidFirst.ok) return paidFirst
  const paidSecond = pay(paidFirst.value.state, second)
  if (!paidSecond.ok) return paidSecond
  const withCulture = withArabCulture(paidSecond.value, playerId)
  const holder = playerOf(withCulture.state, playerId)
  if (holder === undefined) return err('NO_RESOURCE')
  const turnNumber = turnStatus(withCulture.state).currentTurn
  const used = withPlayerHand(withCulture.state, { ...holder, kremlinTurn: turnNumber })
  const spent = { ...paidFirst.value.spent, kremlin: { second: withCulture.spent, turnNumber } } as SpentResource
  return ok({ state: used, spent, said: paymentText(used, holder, spent) })
}

/** Private, viewer-only choices, derived from exactly the rules used to consume explicit payments. */
export function resourcePaymentOptions(state: GameState, playerId: string, cost: readonly (string | null)[]): readonly ResourcePaymentOption[] {
  const resources = cost.includes(null) ? ANY_RESOURCES : [...new Set(cost.filter((resource): resource is string => resource !== null))]
  const player = playerOf(state, playerId)
  if (player === undefined) return []
  // An Any slot already lists every resource the player holds, so no token is offered a second time as another one
  const kremlin = resources.includes(SPY) && !cost.includes(null) ? kremlinOptions(state, playerId) : []
  return [...resources.flatMap((resource) => selectablePayments(state, playerId, resource, !cost.includes(null)).map((payment) => {
    const item = payment.kind === 'piece' ? undefined : player.items.find((candidate) => candidate.id === payment.itemId)
    const label = payment.kind === 'card'
      ? `${item === undefined ? 'Culture card' : itemName(item)} (as ${resource})`
      : `${payment.resource} (${payment.kind === 'hut' ? 'hand' : payment.kind === 'village' ? 'village in hand' : 'player area'})${payment.curieSubstitute === undefined && payment.asResource === undefined ? '' : ` (as ${resource})`}`
    return {
      choice: { resource, kind: payment.kind, id: paymentId(payment) },
      label,
      ...(payment.curieSubstitute === undefined ? {} : { usesCurie: true }),
      ...(item !== undefined && payment.kind === 'card' && isGift(item) ? { giftRecipients: giftRecipientsOf(state, playerId) } : {}),
    }
  })), ...kremlin]
}

/** The ids of the tokens and cards in the player's hand that could pay `resource` (never a bare piece in the player area). */
export function itemPaymentIds(state: GameState, playerId: string, resource: string): readonly string[] {
  return selectablePayments(state, playerId, resource).flatMap((payment) => payment.kind === 'piece' ? [] : [paymentId(payment)])
}

/** The token (never a card) a resource would be paid with. */
export function findResourceToken(state: GameState, playerId: string, resource: string): SpentResource | undefined {
  return findResourcePayment(state, playerId, resource, true)
}

/**
 * How a payment is named in the public line: "spent 1 Iron" for a board resource,
 * "spent 1 Wheat (hut) item number #N" for a held token, or "played <card> item number #N as
 * <resource>", the card named with its item number as `playCard` names a played card (a played card is open
 * information). A Gift from Afar adds ", giving <recipient> a coin token" (the recipient is public too).
 */
export function paymentText(state: GameState, player: Playerhand, spent: SpentResource): string {
  if (spent.kremlin !== undefined) {
    const { kremlin, ...first } = spent
    return `${paymentsText(state, player, [first, kremlin.second])} instead of a Spy with The Kremlin`
  }
  if (spent.kind !== 'card') return `spent 1 ${tokenText(state, player, spent)}`
  const item = player.items.find((candidate) => candidate.id === spent.itemId) ?? state.discardedItems.find((candidate) => candidate.id === spent.itemId)
  if (item === undefined) return `played a card as ${spent.resource}`
  const giving = spent.gift === undefined ? '' : `, giving ${giftRecipientName(state, spent.gift.toId)} a coin token`
  return `played ${itemName(item)} ${itemNumberText(state.logSecret, player, item)} as ${spent.resource}${giving}`
}

/** Held resources become public only when paid; board resources keep their plain resource wording. */
function tokenText(state: GameState, player: Playerhand, spent: Exclude<SpentResource, { readonly kind: 'card' }>): string {
  const as = spent.asResource === undefined ? '' : ` as ${spent.asResource}`
  if (spent.kind === 'piece') return `${spent.resource}${as}`
  const item = player.items.find((candidate) => candidate.id === spent.itemId) ?? state.discardedItems.find((candidate) => candidate.id === spent.itemId)
  return `${spent.resource} (${spent.kind})${item === undefined ? '' : ` ${itemNumberText(state.logSecret, player, item)}`}${as}`
}

/** Shared by explicit, Any and each payments; repeated held items keep their separate numbers. */
function paymentsText(state: GameState, player: Playerhand, spent: readonly SpentResource[]): string {
  const tokens = spent.flatMap((payment) => payment.kind === 'card' ? [] : [tokenText(state, player, payment)])
  const cards = spent.flatMap((payment) => payment.kind === 'card' ? [paymentText(state, player, payment)] : [])
  return [...(tokens.length === 0 ? [] : [`spent ${joinList(tokens)}`]), ...cards].join(' and ')
}

/** What an undo says came back: "the Spy token" or "the card played as Spy". */
export const returnedText = (spent: SpentResource): string =>
  spent.kremlin !== undefined ? 'the two resources paid with The Kremlin' : spent.kind === 'card' ? `the card played as ${spent.resource}${spent.gift === undefined ? '' : ' (its coin token is taken back)'}` : `the ${spent.resource} token`

const readyWith = (warning: string): AssistedAvailability => ({ status: 'ready', reason: READY.reason, warning })

/**
 * Whether the player can pay `resource`, for the availability of an action: ready with a `warning` naming the
 * card when only a card can pay (it would be played and discarded), `needs-resource` when nothing can. The
 * warning is the viewer's own: availability is computed for the viewer only.
 */
export function resourceAvailability(state: GameState, playerId: string, resource: string): AssistedAvailability {
  const payment = findResourcePayment(state, playerId, resource) ?? selectablePayments(state, playerId, resource)[0]
  if (payment === undefined && resource === SPY && kremlinOptions(state, playerId).length > 0) {
    return readyWith('You have no Spy: The Kremlin pays it with two other resources, once a turn. Choose them in the payment choice.')
  }
  if (payment === undefined) {
    const article = /^[AEIOU]/.test(resource) && resource !== 'Uranium' ? 'an' : 'a'
    return blocked(
      'needs-resource',
      `You need ${article} ${resource} token: a ${resource} hut or village in your hand or a ${resource} piece in your player area` +
        (cardCanPayFor(state, playerId, resource) ? ', or a culture card that can be played as that resource.' : '.'),
    )
  }
  if (payment.kind !== 'card' && payment.asResource !== undefined) {
    return readyWith(`You have no ${payment.asResource} token: your ${payment.resource} token would be spent as ${payment.asResource}.`)
  }
  return payment.kind === 'card' ? readyWith(cardWarning(state, playerId, payment)) : READY
}

function cardWarning(state: GameState, playerId: string, payment: SpentResource): string {
  const card = playerOf(state, playerId)?.items.find((item) => item.id === (payment.kind === 'card' ? payment.itemId : ''))
  const note = card === undefined ? '' : noteOf(itemName(card))
  return (
    `You have no ${payment.resource} token: ${card === undefined ? 'a culture card' : itemName(card)} in your hand would be played as ${payment.resource} and discarded` +
    (note === '' ? '.' : `. ${itemName(card as Item)}: ${note}.`)
  )
}

export interface SpendOutcome {
  readonly state: GameState
  /** Exactly what was spent, so an undo can put the same token back. */
  readonly spent: SpentResource
  /** The public words for the log: "spent 1 Iron", or "played <card> item number #N as Iron". */
  readonly said: string
}

/** One token of that kind lying in the player's area, never one bound under another. */
export function collectedTokenOf(state: GameState, playerId: string, kind: 'hut' | 'village', preferredId?: string): BoardPiece | undefined {
  const tokens = collectedTokensOf(state, playerId, kind)
  return tokens.find((piece) => piece.id === preferredId) ?? tokens[0]
}

function collectedTokensOf(state: GameState, playerId: string, kind: 'hut' | 'village'): readonly BoardPiece[] {
  const areas = playerAreas(state.board, state.players)
  return state.board.pieces.filter((piece) =>
    piece.category === 'resource' &&
    piece.assetId === `resources/${kind}` &&
    areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId === playerId &&
    !(state.underTokens ?? []).some((bound) => bound.pieceId === piece.id),
  )
}

/**
 * A card spent the moment it is drawn was never in the hand, so it takes a token only when the player's area holds more
 * tokens of its kind than they hold cards: one dragged there by hand, not one that belongs to a card they keep.
 */
export function removeSurplusToken(state: GameState, playerId: string, kind: 'hut' | 'village'): GameState {
  const tokens = collectedTokensOf(state, playerId, kind)
  const cards = playerOf(state, playerId)?.items.filter((item) => item.kind === kind).length ?? 0
  return tokens.length > cards ? removeFollowingToken(state, tokens[0]) : state
}

/** Takes a token off with its card; the board Undo steps past it. Nothing happens when there is none. */
export function removeFollowingToken(state: GameState, token: BoardPiece | undefined): GameState {
  const removed = token === undefined ? undefined : removePieceAsSystem(state, token.id)
  return removed === undefined ? state : markFollowsCard(state, removed)
}

/**
 * A hut or village card that changes hands (given, or taken as loot) takes its token to the new owner's area. No board
 * Undo takes the token back without the card, and the Undo steps past the move. Nothing moves when there is no token.
 */
export function moveCollectedToken(state: GameState, fromId: string, toId: string, kind: 'hut' | 'village'): GameState {
  const piece = collectedTokenOf(state, fromId, kind)
  const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === toId)
  if (piece === undefined || area === undefined) return state
  const region = areaSlotRegion(area)
  const [x, y] = nextFreeSlot(state.board, area, state.board.pieces, { x: region.x, y: region.y })
  const moved = movePieceUnchecked(state, { playerId: BOARD_SYSTEM_ACTOR, pieceId: piece.id, x, y, snap: false })
  return moved === undefined ? state : markFollowsCard(state, moved)
}

/**
 * A held hut or village card lies with its token in the player's area: both leave together. Removes at most one token of
 * that kind, never one bound under another; `tokenPiece` is absent when there is none, `undefined` when it could not go.
 */
export function removeCollectedToken(
  state: GameState,
  playerId: string,
  kind: 'hut' | 'village',
  at: string | undefined,
): { readonly state: GameState; readonly tokenPiece?: BoardPiece } | undefined {
  const tokenPiece = collectedTokenOf(state, playerId, kind)
  if (tokenPiece === undefined) return { state }
  const removed = removePiece(state, { playerId, pieceId: tokenPiece.id, ...(at === undefined ? {} : { at }) })
  return removed.ok ? { state: removed.value, tokenPiece } : undefined
}

/**
 * Pays one resource. A hut/village goes to `discardedItems` (hidden, as `discardItem` leaves it), removing at most
 * one same-kind, collected icon in the player's area. A piece is removed from
 * board through the board history, which is "back to stock" because supply is counted from the pieces on the
 * board; a culture card is discarded like a played card (`playCard`). `NO_RESOURCE` when the player has none.
 * A Gift from Afar is paid only by an explicit `choice` naming its recipient (`giftTo`), who gets a coin token; without
 * a choice it is never used, except by an availability check on a copy of the game, which passes `scratchGift`, a
 * placeholder recipient. `choice.skipGift` spends it without the coin (a cancellation's re-spend).
 */
export function spendResource(
  state: GameState,
  playerId: string,
  resource: string,
  at?: string,
  tokensOnly = false,
  choice?: SpendChoice,
  wildcard = true,
  scratchGift?: string,
): Result<SpendOutcome, 'NO_RESOURCE'> {
  const paid = payResource(state, playerId, resource, at, tokensOnly, choice, wildcard, scratchGift)
  return paid.ok ? ok(withArabCulture(paid.value, playerId)) : paid
}

/**
 * The Arabs gain culture for every resource they spend. This is the one place every spend goes through (single, any N,
 * one of each, chosen payments, event cards, the Spy of a cancellation), so a spend is counted once however it was
 * reached, and the amount is kept on the `SpentResource` for `returnResource`. A scratch spend (an availability check)
 * is discarded with its state. Taking a token off the board by hand is not a spend.
 */
function withArabCulture(outcome: SpendOutcome, playerId: string): SpendOutcome {
  // The resource really spent, as `returnResource` names it: a token spent in place of another (Marie Curie's substitute,
  // an Indian wildcard) is named the same in the gain line and in its take-back
  const awarded = awardArabCulture(outcome.state, playerId, outcome.spent.resource)
  if (awarded.culture === 0) return outcome
  return { ...outcome, state: awarded.state, spent: { ...outcome.spent, arabCulture: awarded.culture } }
}

/**
 * Gives the Arabs their culture for one resource (`ARAB_RESOURCE_CULTURE`) with the public line carrying the amount and
 * the new total. Nothing for another civilization (`culture` 0, the state as it was). The one place the gain and its
 * line are written: `spendResource` and a card played as a resource (`playCard`) both call it. The caller keeps the
 * `culture` it returns, and gives it to `takeBackArabCulture` when the action is undone.
 */
export function awardArabCulture(
  state: GameState,
  playerId: string,
  resource: string,
): { readonly state: GameState; readonly culture: number } {
  const holder = playerOf(state, playerId)
  if (holder?.civilization?.name !== ARABS) return { state, culture: 0 }
  const total = holder.stats.culture + ARAB_RESOURCE_CULTURE
  return {
    state: appendPublicLog(
      withPlayerHand(state, { ...holder, stats: { ...holder.stats, culture: total } }),
      holder.username,
      holder.playerId,
      `gained ${ARAB_RESOURCE_CULTURE} (${total}) culture for spending ${resource} as the Arabs`,
    ),
    culture: ARAB_RESOURCE_CULTURE,
  }
}

function payResource(
  state: GameState,
  playerId: string,
  resource: string,
  at: string | undefined,
  tokensOnly: boolean,
  choice: SpendChoice | undefined,
  wildcard: boolean,
  scratchGift: string | undefined,
): Result<SpendOutcome, 'NO_RESOURCE'> {
  if (choice?.kind === 'kremlin') return resource === SPY && choice.resource === SPY ? payKremlin(state, playerId, at, tokensOnly, choice) : err('NO_RESOURCE')
  const player = playerOf(state, playerId)
  const token = choice === undefined
    ? findResourcePayment(state, playerId, resource, tokensOnly, wildcard, scratchGift)
    : choice.resource !== resource ? undefined : selectablePayments(state, playerId, resource).find((payment) =>
      payment.kind === choice.kind && paymentId(payment) === choice.id && (!tokensOnly || payment.kind !== 'card'),
    )
  if (player === undefined || token === undefined) return err('NO_RESOURCE')

  if (token.kind !== 'piece') {
    const held = player.items.find((item) => item.id === token.itemId)
    if (held === undefined) return err('NO_RESOURCE')
    let working = state
    let spent = token
    // Only A Gift from Afar names a recipient
    if (choice?.giftTo !== undefined && !(token.kind === 'card' && isGift(held))) return err('NO_RESOURCE')
    if (token.kind !== 'card' && (held.kind === 'hut' || held.kind === 'village')) {
      const removed = removeCollectedToken(state, playerId, held.kind, at)
      if (removed === undefined) return err('NO_RESOURCE')
      working = removed.state
      if (removed.tokenPiece !== undefined) spent = { ...token, tokenPiece: removed.tokenPiece }
    }
    const next: GameState = {
      ...withPlayerHand(working, {
        ...player,
        items: player.items.filter((item) => item.id !== held.id),
        ...(token.curieSubstitute === undefined ? {} : { curieSubstitute: null }),
      }),
      discardedItems: [...working.discardedItems, { ...held, hidden: true }],
    }
    // A Gift from Afar also gives its coin token to the chosen player, unless a cancellation spends it again after the rewind took the coin
    if (token.kind === 'card' && isGift(held) && choice?.skipGift !== true) {
      const given = giveGiftCoin(next, playerId, choice?.giftTo ?? scratchGift, at)
      if (!given.ok) return err('NO_RESOURCE')
      const gifted: SpentResource = { ...token, gift: given.value.gift }
      return ok({ state: given.value.state, spent: gifted, said: paymentText(given.value.state, player, gifted) })
    }
    return ok({ state: next, spent, said: paymentText(next, player, spent) })
  }

  // A piece is no Gift either
  if (choice?.giftTo !== undefined) return err('NO_RESOURCE')
  const removed = removePiece(state, {
    playerId,
    pieceId: token.piece.id,
    ...(at === undefined ? {} : { at }),
  })
  if (!removed.ok) return err('NO_RESOURCE')
  const after = playerOf(removed.value, playerId)
  return ok({
    state:
      token.curieSubstitute === undefined || after === undefined
        ? removed.value
        : withPlayerHand(removed.value, { ...after, curieSubstitute: null }),
    spent: token,
    said: paymentText(removed.value, player, token),
  })
}

/** The single-resource actions all read choices here rather than accidentally ignoring their payload. */
export function spendActionResource(state: GameState, playerId: string, resource: string, context: ApplyContext): Result<SpendOutcome, 'NO_RESOURCE'> {
  const payments = context.payload?.payments
  if (payments !== undefined && !parseResourcePayments(payments, [resource]).ok) return err('NO_RESOURCE')
  return spendResource(state, playerId, resource, context.at, false, payments?.[0])
}

/**
 * Why a payment failed, in the player's words: the recipient A Gift from Afar still needs, or the card that would pay but
 * is never picked by itself. `choices` are the explicit choices (undefined or empty: an automatic payment); `fallback`
 * is the caller's own sentence for a plain lack of resources, and `cost` the resources it was paying (a null is an Any slot).
 */
export function paymentFailureText(
  state: GameState,
  playerId: string,
  choices: readonly (ResourcePaymentChoice | undefined)[] | undefined,
  fallback: string,
  cost: readonly (string | null)[] = [],
): string {
  const player = playerOf(state, playerId)
  for (const choice of choices ?? []) {
    if (choice === undefined) continue
    if (choice.kind !== 'card') {
      if (choice.giftTo !== undefined) return `Only ${GIFT_CARD} gives a coin token, so a ${choice.resource} token takes no recipient.`
      continue
    }
    const card = player?.items.find((item) => item.id === choice.id)
    if (card === undefined) continue
    if (!isGift(card)) {
      if (choice.giftTo !== undefined) return `Only ${GIFT_CARD} gives a coin token, so ${itemName(card)} takes no recipient.`
      continue
    }
    const problem = giftRecipientProblem(state, playerId, choice.giftTo)
    if (problem !== undefined) return problem
  }
  // The hint only when A Gift from Afar in the hand really would cover what is missing (its own resources, one card for one
  // slot, not a pending reward's candidate): the availability of the same cost, which tries it last with a placeholder recipient
  const automatic = (choices ?? []).every((choice) => choice === undefined)
  const covers = automatic && cost.length > 0 && (
    typeof cost[0] === 'string' && cost.length === 1 ? resourceAvailability(state, playerId, cost[0]).status === 'ready'
      : cost.every((slot) => slot === null) ? anyResourcesAvailability(state, playerId, cost.length).status === 'ready'
        : eachResourceAvailability(state, playerId, cost.filter((slot): slot is string => slot !== null)).status === 'ready')
  const holdsGift = player?.items.some((item) => item.kind.startsWith('culture') && !item.used && isGift(item)) === true
  if (automatic && cost.length === 1 && cost[0] === SPY && kremlinOptions(state, playerId).length > 0) {
    return `${fallback} The Kremlin can pay it, but only when you choose two resources in the payment choice.`
  }
  return covers && holdsGift
    ? `${fallback} ${GIFT_CARD} can pay it, but only when you choose it in the payment choice and say who receives its coin token.`
    : fallback
}

/** Puts back the exact held item and any collected icon, or the board resource. Callers pass the owning action's logId for refusals. */
export function returnResource(
  state: GameState,
  player: Playerhand,
  spent: SpentResource,
  at: string | null,
  logId = '',
): Result<GameState, EngineError> {
  if (spent.kremlin !== undefined) {
    const { kremlin, ...first } = spent
    const firstBack = returnResource(state, player, first, at, logId)
    if (!firstBack.ok) return firstBack
    const holder = playerOf(firstBack.value, player.playerId) ?? player
    const secondBack = returnResource(firstBack.value, holder, kremlin.second, at, logId)
    if (!secondBack.ok) return secondBack
    const freed = playerOf(secondBack.value, player.playerId) ?? holder
    // The use is freed only if no later use has taken it
    if (freed.kremlinTurn !== kremlin.turnNumber) return ok(secondBack.value)
    const { kremlinTurn: _used, ...unused } = freed
    return ok(withPlayerHand(secondBack.value, unused))
  }
  const restored = restoreResource(state, player, spent, at, logId)
  if (!restored.ok) return restored
  // A Gift from Afar's coin token goes back with the card (`resourceRestoreBlock` has checked it is still in the recipient's area)
  let current = restored.value
  if (spent.kind === 'card' && spent.gift !== undefined) {
    const taken = takeGiftCoinBack(current, player.playerId, spent.gift, at)
    if (!taken.ok) return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId, reason: taken.error })
    current = taken.value
  }
  return ok(takeBackArabCulture(current, player.playerId, spent.arabCulture ?? 0, spent.resource))
}

/**
 * The culture the Arabs were given for a resource goes back with it, as far as it is still there: culture spent since
 * stays spent, and the line says how much really went back. Never below 0. `given` is what `awardArabCulture` returned;
 * 0 changes nothing and writes nothing.
 */
export function takeBackArabCulture(state: GameState, playerId: string, given: number, resource: string): GameState {
  const holder = playerOf(state, playerId)
  if (given === 0 || holder === undefined) return state
  const taken = Math.min(holder.stats.culture, given)
  const left = holder.stats.culture - taken
  return appendPublicLog(
    withPlayerHand(state, { ...holder, stats: { ...holder.stats, culture: left } }),
    holder.username,
    holder.playerId,
    `took back ${taken === given ? given : `${taken} of ${given}`} (${left}) culture gained for spending ${resource} as the Arabs${taken === given ? '' : ' (the rest is spent)'}`,
  )
}

function restoreResource(
  state: GameState,
  player: Playerhand,
  spent: SpentResource,
  at: string | null,
  logId: string,
): Result<GameState, EngineError> {
  const blocked = resourceRestoreBlock(state, [spent])
  if (blocked !== undefined) return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId, reason: blocked })
  const restoredPlayer =
    spent.curieSubstitute === undefined ? player : { ...player, curieSubstitute: spent.curieSubstitute }
  if (spent.kind !== 'piece') {
    const inDiscard = state.discardedItems.find((item) => item.id === spent.itemId)
    const inDeck = state.items.find((item) => item.id === spent.itemId)
    const item = inDiscard ?? inDeck
    if (item === undefined) {
      return err({ kind: 'ITEM_NOT_FOUND', ...(spent.kind === 'card' ? {} : { sheetName: spent.kind === 'hut' ? 'HUTS' as const : 'VILLAGES' as const }) })
    }
    const restored = {
      ...withPlayerHand(state, { ...restoredPlayer, items: [...player.items, { ...item, hidden: true }] }),
      discardedItems: state.discardedItems.filter((candidate) => candidate.id !== item.id),
      items: state.items.filter((candidate) => candidate.id !== item.id),
    }
    return ok(spent.kind === 'card' || spent.tokenPiece === undefined ? restored : placeBack(restored, restoredPlayer, spent.tokenPiece, at))
  }
  return ok(placeBack(withPlayerHand(state, restoredPlayer), restoredPlayer, spent.piece, at))
}

const restoredPiece = (spent: SpentResource): BoardPiece | undefined =>
  spent.kind === 'piece' ? spent.piece : spent.kind === 'card' ? undefined : spent.tokenPiece

/** Check the entire refund before placeBack, which otherwise silently accepts an occupied ID. */
function resourceRestoreBlock(state: GameState, paid: readonly SpentResource[]): string | undefined {
  // The second resource of a Kremlin payment goes back with the first
  const spent = paid.flatMap((payment) => payment.kremlin === undefined ? [payment] : [payment, payment.kremlin.second])
  const pieces = spent.flatMap((payment) => {
    const piece = restoredPiece(payment)
    return piece === undefined ? [] : [piece]
  })
  for (const payment of spent) {
    const coin = payment.kind === 'card' ? payment.gift : undefined
    const problem = coin === undefined ? undefined : giftUndoBlock(state, coin)
    if (problem !== undefined) return problem
  }
  const ids = new Set(state.board.pieces.map((piece) => piece.id))
  for (const piece of pieces) {
    if (ids.has(piece.id)) return `The ${piece.label} piece is already on the board, so this payment cannot be returned. Undo its placement first.`
    ids.add(piece.id)
  }
  return restoreSupplyBlock(state, pieces)
}

// ---------------------------------------------------------------------------
// "Any N": N resource tokens of the player's own choosing (Gunpowder; Pottery and Philosophy later)
// ---------------------------------------------------------------------------

/**
 * The resources an "Any" payment may name: Incense, Iron, Silk, Wheat, Spy and Uranium (human, 2026-11-13).
 * Culture cards that can be played as a resource pay too, but only for what tokens cannot cover.
 */
export const ANY_RESOURCES: readonly string[] = ['Incense', 'Iron', 'Silk', 'Wheat', 'Spy', 'Uranium']

/** The canonical name of a resource a payload named (case and spacing are forgiven), or `undefined`. */
export const anyResourceName = (name: unknown): string | undefined =>
  typeof name === 'string' ? ANY_RESOURCES.find((resource) => normalize(resource) === normalize(name)) : undefined

/** Shared engine/API shape and slot validation. Eligibility is checked against fresh state when spending. */
export function parseResourcePayments(raw: unknown, cost: readonly (string | null)[] | undefined): Result<readonly ResourcePaymentChoice[], string> {
  if (cost === undefined) return err('This action does not take resource payments.')
  if (!Array.isArray(raw) || raw.length !== cost.length) return err(`payments must contain exactly ${cost.length} choices.`)
  const choices: ResourcePaymentChoice[] = []
  const ids = new Set<string>()
  const entries: readonly unknown[] = raw
  for (const [index, value] of entries.entries()) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return err('Each payment must be a resource, kind and id.')
    const resource = 'resource' in value ? value.resource : undefined
    const kind = 'kind' in value ? value.kind : undefined
    const id = 'id' in value ? value.id : undefined
    // The recipient of A Gift from Afar's coin token: an optional fourth key, for a card only
    const giftTo = 'giftTo' in value ? value.giftTo : undefined
    const wantsGift = 'giftTo' in value
    // The second resource of The Kremlin: a fourth key, for the `kremlin` kind only
    const second = 'second' in value ? value.second : undefined
    const wantsSecond = 'second' in value
    const idPattern = /^[A-Za-z0-9._:-]{1,64}$/
    if (
      Object.keys(value).length !== 3 + (wantsGift ? 1 : 0) + (wantsSecond ? 1 : 0) ||
      Object.keys(value).some((key) => !['resource', 'kind', 'id', 'giftTo', 'second'].includes(key)) ||
      (wantsGift && (kind !== 'card' || typeof giftTo !== 'string' || !idPattern.test(giftTo))) ||
      (kind === 'kremlin' ? typeof second !== 'string' || !idPattern.test(second) || second === id : wantsSecond) ||
      typeof resource !== 'string' || !ANY_RESOURCES.includes(resource) ||
      (kind !== 'hut' && kind !== 'village' && kind !== 'piece' && kind !== 'card' && kind !== 'kremlin') ||
      typeof id !== 'string' || !idPattern.test(id)
    ) return err('Each payment needs a known resource, kind (hut, village, piece, card or kremlin) and a valid id.')
    const required = cost[index]
    if (required !== null && resource !== required) return err(`Payment ${index + 1} must pay ${required ?? 'a resource'}.`)
    if (kind === 'kremlin' && required !== SPY) return err('The Kremlin pays a Spy only.')
    if (ids.has(id) || (typeof second === 'string' && ids.has(second))) return err('The same physical token or card cannot pay twice.')
    ids.add(id)
    if (typeof second === 'string') ids.add(second)
    choices.push({ resource, kind, id, ...(typeof giftTo === 'string' ? { giftTo } : {}), ...(typeof second === 'string' ? { second } : {}) })
  }
  return ok(choices)
}

/** Sequential immutable scratch payments: no fallback, no reused card, and no partial result on failure. */
export function spendChosenResources(
  state: GameState,
  playerId: string,
  cost: readonly (string | null)[],
  payments: readonly ResourcePaymentChoice[],
  at?: string,
): Result<SpendAnyOutcome, string> {
  const checked = parseResourcePayments(payments, cost)
  if (!checked.ok) return checked
  let current = state
  const spent: SpentResource[] = []
  for (const choice of checked.value) {
    const paid = spendResource(current, playerId, choice.resource, at, false, choice)
    if (!paid.ok) return err('That resource payment is no longer available.')
    current = paid.value.state
    spent.push(paid.value.spent)
  }
  const holder = playerOf(state, playerId)
  return ok({
    state: current,
    spent,
    said: holder === undefined ? '' : paymentsText(current, holder, spent),
  })
}

/**
 * Whether the player can pay `count` resources of any kind together, for the availability of an action: each is
 * paid from a scratch copy in turn, tokens of every kind first and culture cards only for what is left, so the
 * answer agrees with what paying does (the Marie Curie substitution included). Ready with a `warning` naming
 * exactly the cards that would be played, which is only the shortfall that tokens cannot cover. A Gift from Afar, which
 * the automatic payment never plays, is counted last and the warning says its recipient is to be chosen.
 */
export function anyResourcesAvailability(state: GameState, playerId: string, count: number): AssistedAvailability {
  // Tokens and the cards that pay by themselves first; A Gift from Afar only when that is not enough, paid to a placeholder recipient
  const placeholder = placeholderRecipient(state, playerId)
  const automatic = (scratchGift: string | undefined): readonly SpentResource[] => {
    let current = state
    const paid: SpentResource[] = []
    for (const tokensOnly of [true, false]) {
      for (const resource of ANY_RESOURCES) {
        while (paid.length < count) {
          const one = spendResource(current, playerId, resource, undefined, tokensOnly, undefined, true, scratchGift)
          if (!one.ok) break
          current = one.value.state
          paid.push(one.value.spent)
        }
      }
    }
    return paid
  }
  const spent = [automatic(undefined), automatic(placeholder)].find((paid) => paid.length >= count) ?? []
  if (spent.length < count) {
    // Legacy automatic Uranium always looks for the armed substitute, even when only real Uranium remains.
    // The explicit picker can still pay with that Uranium. Keep the automatic algorithm and its warnings
    // unchanged whenever it succeeds, but do not hide otherwise-payable explicit choices.
    const seen = new Set<string>()
    const choices: ResourcePaymentChoice[] = []
    const options = resourcePaymentOptions(state, playerId, [null])
      .filter((option) => option.usesCurie !== true)
      .sort((a, b) => Number(a.choice.kind === 'card') - Number(b.choice.kind === 'card'))
    for (const option of options) {
      if (seen.has(option.choice.id)) continue
      seen.add(option.choice.id)
      // A Gift from Afar is checked with a placeholder recipient: the real one is the player's choice
      choices.push(option.giftRecipients === undefined ? option.choice : { ...option.choice, giftTo: placeholder })
      if (choices.length === count) break
    }
    const explicit = spendChosenResources(state, playerId, Array.from({ length: count }, () => null), choices)
    if (explicit.ok) return paidAvailability(state, playerId, explicit.value.spent)
    return blocked(
      'needs-resource',
      `You need ${count} resources of your choice: resource huts or villages in your hand or resource pieces in your player area, or culture cards that can be played as a resource.`,
    )
  }
  return paidAvailability(state, playerId, spent)
}

/** The player any availability check gives A Gift from Afar's coin to: the real recipient is chosen with the payment. */
const placeholderRecipient = (state: GameState, playerId: string): string => giftRecipientsOf(state, playerId)[0]?.playerId ?? ''

/** Ready, with a `warning` naming exactly the cards that `spent` would play (none when tokens pay it all). */
function paidAvailability(state: GameState, playerId: string, spent: readonly SpentResource[]): AssistedAvailability {
  const holder = playerOf(state, playerId)
  const cards = spent.flatMap((payment) => {
    const card = payment.kind === 'card' ? holder?.items.find((item) => item.id === payment.itemId) : undefined
    return card === undefined ? [] : [itemName(card)]
  })
  if (cards.length === 0) return READY
  const notes = [...new Set(cards.map(noteOf).filter((note) => note !== ''))].map((note) => ` ${AFAR}: ${note}.`).join('')
  return readyWith(`Not enough resource tokens: ${cards.join(' and ')} in your hand would be played as a resource and discarded.${notes}`)
}

export interface SpendAnyOutcome {
  readonly state: GameState
  /** Exactly what was spent, so an undo can put the same tokens and cards back. */
  readonly spent: readonly SpentResource[]
  /** The public words for the log: "spent Iron and Wheat", cards named with their item numbers. */
  readonly said: string
}

/**
 * Pays one resource for each name in `resources`; the names are a preference, not a requirement. Each name is paid
 * by its own token first; then each one left over by any other unspent token the player holds (a hut, village or piece,
 * of the six kinds); and only what tokens cannot cover is paid with culture cards (the fewest-allowed card first,
 * whatever was named), never one card twice. A card is never burned while any token could pay. `missing` is the first name left unpaid, and nothing is spent then.
 */
export function spendAnyResources(
  state: GameState,
  playerId: string,
  resources: readonly string[],
  at?: string,
  payments?: readonly ResourcePaymentChoice[],
): Result<SpendAnyOutcome, { readonly missing: string }> {
  if (payments !== undefined) {
    const paid = spendChosenResources(state, playerId, resources.map(() => null), payments, at)
    return paid.ok ? paid : err({ missing: resources[0] ?? '' })
  }
  let current = state
  const slots: (SpentResource | undefined)[] = resources.map(() => undefined)
  // No Indian wildcard here: an Any cost already tries every kind itself, and a wildcard in step 1 would take the token another name holds
  const pay = (index: number, resource: string, tokensOnly: boolean): boolean => {
    const paid = spendResource(current, playerId, resource, at, tokensOnly, undefined, false)
    if (!paid.ok) return false
    current = paid.value.state
    slots[index] = paid.value.spent
    return true
  }
  // 1. The token that was named
  for (const [index, resource] of resources.entries()) pay(index, resource, true)
  // 2. Any other token, for what was named and not held
  for (const [index] of resources.entries()) {
    if (slots[index] !== undefined) continue
    for (const resource of ANY_RESOURCES) if (pay(index, resource, true)) break
  }
  // 3. Cards, for the shortfall, by the rule and in the order the availability uses: the fewest-allowed card
  // first over the six resources. The names do not steer which card is played, so the warning names exactly them
  for (const [index] of resources.entries()) {
    if (slots[index] !== undefined) continue
    for (const resource of ANY_RESOURCES) if (pay(index, resource, false)) break
  }
  const missingAt = slots.findIndex((slot) => slot === undefined)
  if (missingAt !== -1) return err({ missing: resources[missingAt] ?? '' })
  const spent = slots.filter((slot): slot is SpentResource => slot !== undefined)
  const holder = playerOf(state, playerId)
  const said = holder === undefined ? '' : paymentsText(current, holder, spent)
  return ok({ state: current, spent, said })
}

// ---------------------------------------------------------------------------
// One of each of a fixed list of kinds (Education: Incense, Iron, Silk and Wheat)
// ---------------------------------------------------------------------------

/**
 * Automatically pays one resource of each of the `kinds`: a token of the kind first (a hut/village, then a piece
 * in the player's area), else a culture card that can be played as that kind (the Indians: any resource card) (`resourceCards`: the fewest-allowed card
 * first, each card at most once, so several cards may be used when the player holds several). A token of another kind never
 * stands in, except for the Indians, whose token of another kind pays a kind that has no token of its own, before any card.
 * `missing` lists every kind neither can pay, and nothing is spent then.
 */
export function spendEachResource(
  state: GameState,
  playerId: string,
  kinds: readonly string[],
  at?: string,
  payments?: readonly ResourcePaymentChoice[],
  scratchGift?: string,
): Result<SpendAnyOutcome, { readonly missing: readonly string[] }> {
  if (payments !== undefined) {
    const paid = spendChosenResources(state, playerId, kinds, payments, at)
    return paid.ok ? paid : err({ missing: kinds })
  }
  let current = state
  const slots: (SpentResource | undefined)[] = kinds.map(() => undefined)
  // Every kind's own token first, so a wildcard token (the Indians) is never taken from the kind that needs it; then the wildcard; then cards
  for (const [tokensOnly, wildcard] of [[true, false], [true, true], [false, true]] as const) {
    for (const [index, kind] of kinds.entries()) {
      if (slots[index] !== undefined) continue
      const paid = spendResource(current, playerId, kind, at, tokensOnly, undefined, wildcard, scratchGift)
      if (!paid.ok) continue
      current = paid.value.state
      slots[index] = paid.value.spent
    }
  }
  const missing = kinds.filter((_, index) => slots[index] === undefined)
  if (missing.length > 0) return err({ missing })
  const spent = slots.filter((slot): slot is SpentResource => slot !== undefined)
  const holder = playerOf(state, playerId)
  const said = holder === undefined ? '' : paymentsText(current, holder, spent)
  return ok({ state: current, spent, said })
}

/** What the player lacks for {@link spendEachResource}, in words: only the Indians have a card for Incense. */
export function missingEachText(state: GameState, playerId: string, missing: readonly string[]): string {
  const noCard = missing.filter((kind) => !cardCanPayFor(state, playerId, kind))
  return (
    `You lack ${joinList(missing)}: each needs a resource token (a hut or village in your hand or a piece in your player area) or a culture card that can be played as it.` +
    (noCard.length === 0 ? '' : ` No culture card can be played as ${joinList(noCard)}, so ${noCard.length === 1 ? 'a token is' : 'tokens are'} always needed.`)
  )
}

/**
 * Whether the player can pay one of each of the `kinds`, for the availability of an action: ready with a `warning`
 * naming every card that would be played (the Gift from Afar note included), or `needs-resource` saying what is missing.
 */
export function eachResourceAvailability(state: GameState, playerId: string, kinds: readonly string[]): AssistedAvailability {
  // A Gift from Afar only when tokens and the other cards cannot pay: it needs a recipient, so it is checked with a placeholder
  const paid = spendEachResource(state, playerId, kinds)
  const withGift = paid.ok ? paid : spendEachResource(state, playerId, kinds, undefined, undefined, placeholderRecipient(state, playerId))
  return withGift.ok ? paidAvailability(state, playerId, withGift.value.spent) : blocked('needs-resource', missingEachText(state, playerId, withGift.error.missing))
}

/** Puts back every token of {@link spendAnyResources}, the last paid first. */
export function returnResources(
  state: GameState,
  player: Playerhand,
  spent: readonly SpentResource[],
  at: string | null,
  logId = '',
): Result<GameState, EngineError> {
  const blocked = resourceRestoreBlock(state, spent)
  if (blocked !== undefined) return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId, reason: blocked })
  let current = state
  let holder = player
  for (const token of [...spent].reverse()) {
    const returned = returnResource(current, holder, token, at, logId)
    if (!returned.ok) return returned
    current = returned.value
    holder = playerOf(current, player.playerId) ?? holder
  }
  return ok(current)
}
