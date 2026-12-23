/**
 * Cancellations (Mark Twain, Jousting Tourney, Primetime TV, Bread and Circuses) and their counters
 * (a culture reaction, or Dr. Martin Luther King's protection). Each one takes effect at once, as an event
 * on the log; nobody is asked to respond. Saved revisions are supplied by the server, never embedded in
 * state or views.
 */
import { reverseAssistedAction } from './assisted.js'
import { angkorSecondOf } from './assisted-angkor.js'
import { cityActionOf, playerOf, resourceAbilityOf, techBlock, useTurnAction } from './assisted-core.js'
import { currentTurnOf } from './assisted-tech-abilities.js'
import { itemPaymentIds, joinList, kremlinItemChoices, paymentFailureText, spendResource } from './assisted-resources.js'
import type { ResourcePaymentChoice, SpendChoice } from './assisted-resources.js'
import { GIFT_CARD, giftRecipientName, giftRecipientsOf } from './culture-gift.js'
import { shuffleSheetTwice } from './assisted-culture.js'
import { renumberReturnedUnits } from './culture-unit-cards.js'
import { isGreatPersonBlockaded, pieceColorOf } from './blockade.js'
import { reconcileGreatPersonBlockades } from './great-person-blockade.js'
import type { EngineError } from './errors.js'
import { revertChange } from './board.js'
import type { BoardHistoryEntry } from './board.js'
import { itemName } from './item.js'
import type { Item } from './item.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { AssistedActionRecord, GameState, Playerhand, SpentResource } from './state.js'
import { createPlayerTurn, publicTurn, publicTurnKey, turnStatus, TURN_PHASES } from './turn.js'
import { KING_NAME, TWAIN_NAME, availableKingId, cancellationRefusal, holdsFaceupKing, twainTargetsOf } from './twain.js'

export const CULTURE_CANCELLATIONS = ['Bread and Circuses', 'Jousting Tourney', 'Primetime TV'] as const
export const isCancellationCard = (name: string): boolean =>
  name === TWAIN_NAME || (CULTURE_CANCELLATIONS as readonly string[]).includes(name)

/**
 * `cancel` rewinds an action; `counter` undoes the latest event with a culture reaction; `protect` is King
 * undoing a cancellation of his holder's city action, which leaves Twain in hand.
 */
export interface CancellationEvent {
  readonly id: string
  readonly kind: 'cancel' | 'counter' | 'protect'
  readonly playerId: string
  readonly card: Item
  /** Set when a tech made the event (Writing, Civil Service, Mass Media): `card` is then the Spy that was spent. */
  readonly tech?: string
  /** The Spy payment of a tech event, spent again when the event is countered. */
  readonly payment?: ResourcePaymentChoice
  /** The event's own log line, which a counter targets. */
  readonly logId: string
  /** The action's log line for `cancel`; the previous event's log line otherwise. */
  readonly targetLogId: string
  /** `rev` of the game just before this event: the saved state a counter rewinds to. */
  readonly priorRevision: number
  /**
   * The board history entries the event made after its rewind: a resource spent again (a cancelled ability's, the
   * Spy of a tech). Only a counter takes them back, so the board Undo refuses them.
   */
  readonly keptHistoryIds?: readonly string[]
}
/**
 * The question a cancellation leaves for the player whose action it cancelled, when other play had followed that
 * action: undo everything played after it too, or keep it. The cancelled action itself is already taken back.
 * The question lapses (an implicit "keep") as soon as its owner plays on, so it can never rewind new work.
 */
export interface PendingLaterUndo {
  /** The cancelling event's id (its request id). */
  readonly eventId: string
  /** Whose action was cancelled, and the only one who may answer. */
  readonly ownerId: string
  readonly recordId: string
  readonly targetLogId: string
  /** How many log lines, assisted records and board history entries there were once the cancellation was made. */
  readonly afterLog: number
  readonly afterRecords: number
  readonly afterHistory: number
}
export interface CancellationHistory {
  readonly floorTurn: number
  /** Log entries sealed by an event, so a later rewind cannot refund its card costs. */
  readonly sealedThrough: number
  /** Oldest first. Only the last one can be countered. */
  readonly events: readonly CancellationEvent[]
  /** Private request fingerprints prevent a retry from changing its meaning. */
  readonly requests: readonly { readonly id: string; readonly playerId: string; readonly fingerprint: string }[]
  /** Set while the owner of a cancelled action has not said whether to undo what was played after it. */
  readonly pending?: PendingLaterUndo | null
}
/** `logId` is an action's log line, or the latest event's log line to counter it. */
export interface CancellationCommand {
  readonly logId: string
  /** A card of the player's hand, or... */
  readonly itemId?: string
  /** ...a tech that cancels with a Spy, paid with `payment`. */
  readonly tech?: string
  readonly payment?: ResourcePaymentChoice
}

/** The techs that cancel with a Spy: Writing a city action, Civil Service a culture event, Mass Media a resource ability. */
export const TECH_CANCELS = ['Writing', 'Civil Service', 'Mass Media'] as const
export const isTechCancel = (name: string): boolean => (TECH_CANCELS as readonly string[]).includes(name)
const SPY = 'Spy'
const techUsageKey = (tech: string): string => `card:${tech}`

export const cancellationHistory = (state: GameState): CancellationHistory => state.cancellations ?? {
  floorTurn: turnStatus(state).currentTurn, sealedThrough: 0, events: [], requests: [],
}

const rejection = (reason: string): EngineError =>
  ({ kind: 'ASSISTED_ACTION_REJECTED', action: 'playCard', status: 'unavailable', reason })
const reject = (reason: string): Result<GameState, EngineError> => err(rejection(reason))

const nameOf = (state: GameState, playerId: string): string => state.players.find((p) => p.playerId === playerId)?.username ?? 'System'
const eventLogId = (id: string): string => `cancellation:${id}`

/** Events must not advance the gameplay random stream. IDs come from the request. */
function eventLog(state: GameState, id: string, publicLog: string, playerId: string): GameState {
  return { ...state, log: [...state.log, {
    id: eventLogId(id), publicLog, playerId,
    username: state.players.find((p) => p.playerId === playerId)?.username ?? 'System',
    privateLog: '', item: null, undo: null, logType: null, createdAt: null,
  }] }
}

export function availableReactionCard(state: GameState, playerId: string, itemId: string): Item | undefined {
  const player = state.players.find((p) => p.playerId === playerId)
  if (player === undefined || player.pendingRewards.some((r) => r.candidateIds.includes(itemId))) return undefined
  const card = player.items.find((i) => i.id === itemId)
  if (card?.kind === 'greatperson' && isGreatPersonBlockaded(state, player, card)) return undefined
  return card
}

/**
 * What a reaction (a card or a tech, by name) may cancel among the recorded actions. Twain: another player's city
 * action, culture event or resource ability. Writing: another player's city action. A culture event is stopped by
 * Jousting Tourney, Primetime TV and Civil Service, and by Bread and Circuses when it is aimed at the canceller. A
 * resource ability (an ability of a tech that spent a resource) is stopped by Primetime TV and Mass Media, and, when a
 * culture card paid it (A Gift from Afar, A Generous Gift, A Princely Gift: the card is what is cancelled), by Jousting
 * Tourney and Civil Service. Bread and Circuses stops an ability only when A Gift from Afar paid it and its coin went to
 * the canceller (ruling 249: the coin is what is aimed at them); never for the other cards or another recipient.
 */
function canCancel(name: string, record: AssistedActionRecord, playerId: string, state: GameState): boolean {
  if (name === KING_NAME) return false
  const paid = resourceAbilityOf(record)
  const ability = paid !== undefined
  if (name === 'Mass Media') return ability
  if (name === TWAIN_NAME) return record.playerId !== playerId
  if (name === 'Writing') return record.playerId !== playerId && cityActionOf(record) !== undefined
  if (name === 'Primetime TV' && ability) return true
  if ((name === 'Jousting Tourney' || name === 'Civil Service') && paid?.some((spent) => spent.kind === 'card') === true) return true
  if (name === 'Bread and Circuses' && paid?.some((spent) => spent.kind === 'card' && spent.gift?.toId === playerId) === true) return true
  if (record.effect.kind !== 'playCard' || !record.effect.item.kind.startsWith('culture')) return false
  if (name === 'Bread and Circuses') {
    if (record.effect.targets.includes(playerId)) return true
    const color = state.players.find((p) => p.playerId === playerId)?.color?.toLowerCase()
    if (color === undefined) return false
    // The owners as they stood when the card moved them; a record from before that was kept falls back to the board
    const owners = record.effect.cardMove?.owners
    if (owners !== undefined) return owners.includes(color)
    return record.effect.cardMove?.moves.some((move) => {
      const piece = state.board.pieces.find((p) => p.id === move.pieceId)
      return piece !== undefined && pieceColorOf(piece) === color
    }) === true
  }
  return name === 'Jousting Tourney' || name === 'Primetime TV' || name === 'Civil Service'
}

/**
 * Whether a reaction can undo the latest event. An event of a culture card is a culture event: Jousting Tourney,
 * Primetime TV, Civil Service and another player's Twain stop it, and Bread and Circuses when it cancelled a card the
 * canceller played. An event of a tech is a resource ability: Primetime
 * TV, Mass Media and another player's Twain stop it; so do Jousting Tourney and Civil Service when a culture card paid its
 * Spy (the card is what is cancelled), and Bread and Circuses when that card was A Gift from Afar whose coin went to the
 * canceller. King only protects his holder's city action from a cancellation.
 */
function canCounter(name: string, event: CancellationEvent, playerId: string, state: GameState): boolean {
  if (name === KING_NAME) {
    const record = state.assistedActions.find((r) => r.logId === event.targetLogId)
    return event.kind === 'cancel' && record !== undefined && cityActionOf(record) !== undefined && record.playerId === playerId
  }
  if (event.kind === 'protect') return false
  const twain = name === TWAIN_NAME && event.playerId !== playerId
  if (event.tech !== undefined) {
    const card = event.payment?.kind === 'card'
    return name === 'Primetime TV' || name === 'Mass Media' || twain ||
      (card && (name === 'Jousting Tourney' || name === 'Civil Service')) ||
      (name === 'Bread and Circuses' && card && event.payment?.giftTo === playerId)
  }
  return event.card.kind.startsWith('culture') &&
    (name === 'Jousting Tourney' || name === 'Primetime TV' || name === 'Civil Service' || twain ||
      (name === 'Bread and Circuses' && cancelsCardOf(state, event, playerId)))
}

/**
 * Whether the event cancelled something the player did (human 2026-12-11): the cancellation was aimed at them, so Bread and
 * Circuses may stop it as it may stop a card aimed at them. What was cancelled is a culture event, a resource ability (Pottery
 * paid with a hut counts: the cancel is aimed at its player) or an earlier cancellation, whichever the event's target is.
 */
function cancelsCardOf(state: GameState, event: CancellationEvent, playerId: string): boolean {
  const record = state.assistedActions.find((r) => r.logId === event.targetLogId)
  if (record !== undefined) return record.playerId === playerId
  return cancellationHistory(state).events.find((earlier) => earlier.logId === event.targetLogId)?.playerId === playerId
}

/** What a player reacts with: a card from the hand, or a tech paid with the Spy they chose. */
interface Reaction {
  readonly name: string
  readonly card: Item
  readonly tech?: string
  readonly payment?: ResourcePaymentChoice
}
const reactionOf = (event: CancellationEvent): Reaction => ({
  name: event.tech ?? itemName(event.card), card: event.card,
  ...(event.tech === undefined ? {} : { tech: event.tech }), ...(event.payment === undefined ? {} : { payment: event.payment }),
})

/** The Spy a tech event spends, by the player's own choice: a token or culture card that is an item (not a bare board piece). */
function techPayment(state: GameState, playerId: string, payment: ResourcePaymentChoice | undefined): Result<Item, string> {
  if (payment === undefined || payment.resource !== SPY) return err('Choose the Spy to pay with.')
  if (payment.kind === 'piece') return err('A Spy that is only a piece on the board cannot be used here. Use a Spy token in your hand or a culture card that can be played as one.')
  const items = playerOf(state, playerId)?.items
  const held = items?.find((item) => item.id === payment.id)
  if (payment.kind === 'kremlin') {
    // Both resources must be tokens in the hand or cards, as the Spy must: a piece on the board cannot be spent again after a rewind
    if (held === undefined || items?.some((item) => item.id === payment.second) !== true || !spendResource(state, playerId, SPY, undefined, false, payment).ok) {
      return err('The Kremlin cannot pay with those resources: use two tokens in your hand or culture cards that can be played as a resource, once a turn.')
    }
    return ok(held)
  }
  if (held === undefined || !spendResource(state, playerId, SPY, undefined, false, payment).ok) {
    return err(paymentFailureText(state, playerId, [payment], 'That Spy is not available.'))
  }
  return ok(held)
}

/** The tech's own refusal: revealed, not used this turn, and a Spy to pay. `state` is a game the actor must hold it in. */
function techRefusal(state: GameState, playerId: string, tech: string): string | undefined {
  const player = playerOf(state, playerId)
  if (player === undefined) return 'That player has left the game.'
  const block = techBlock(player, tech)
  if (block !== undefined) return block.reason
  if (currentTurnOf(state, player).usedActions.includes(techUsageKey(tech))) return `${tech} has already been used this turn.`
  return undefined
}

/**
 * The reaction a command names, checked in the game now and in the saved game before the target: the same card
 * (or the same revealed tech with the same Spy) must be there in both, because the cost is paid after the rewind.
 */
function reactionFrom(state: GameState, baseline: GameState, playerId: string, command: CancellationCommand): Result<Reaction, string> {
  const unavailable = 'That card must be available both before the original action and now.'
  if (command.tech !== undefined) {
    if (command.itemId !== undefined || !isTechCancel(command.tech)) return err('Name a card or one of Writing, Civil Service and Mass Media.')
    const refusal = techRefusal(state, playerId, command.tech) ?? techRefusal(baseline, playerId, command.tech)
    if (refusal !== undefined) return err(refusal)
    // A Gift from Afar as the Spy gives a coin token to the player named in the payment
    const gift = command.payment === undefined ? '' : paymentFailureText(state, playerId, [command.payment], '')
    if (gift !== '') return err(gift)
    const now = techPayment(state, playerId, command.payment)
    const before = techPayment(baseline, playerId, command.payment)
    if (!now.ok || !before.ok) return err('That Spy must be in your hand, or a culture card that can be played as one, both before the original action and now.')
    return ok({ name: command.tech, card: before.value, tech: command.tech, ...(command.payment === undefined ? {} : { payment: command.payment }) })
  }
  if (command.itemId === undefined || command.payment !== undefined) return err('Name a card or a tech.')
  const card = availableReactionCard(state, playerId, command.itemId)
  // A checkpoint saved before the per-card marks has none: draw them, as they were drawn for the state it became
  const historical = availableReactionCard(reconcileGreatPersonBlockades(baseline), playerId, command.itemId)
  if (card === undefined || historical === undefined || itemName(card) !== itemName(historical)) return err(unavailable)
  return ok({ name: itemName(card), card })
}

function validBaseline(current: GameState, baseline: GameState, record: AssistedActionRecord): boolean {
  // An action may write several log lines. Its primary log is NOT the revision boundary.
  const at = current.assistedActions.findIndex((r) => r.id === record.id)
  // The cards and boosts played with a build (`build.embedded`) and the build share the revision before them: that one saved game is
  // the baseline of each, so it may hold fewer actions than come before such a record, never more. Any other record starts exactly at its place
  const sharesBuildRevision =
    (record.effect.kind === 'build' && (record.effect.embedded?.length ?? 0) > 0) ||
    current.assistedActions.some((other) => other.effect.kind === 'build' && other.effect.embedded?.includes(record.id) === true)
  return baseline.id === current.id &&
    baseline.rev === record.beforeRevision &&
    (sharesBuildRevision ? baseline.assistedActions.length <= at : baseline.assistedActions.length === at) &&
    baseline.assistedActions.every((r, i) => r.id === current.assistedActions[i]?.id) &&
    baseline.log.length <= current.log.findIndex((l) => l.id === record.logId) &&
    baseline.log.every((l, i) => l.id === current.log[i]?.id)
}

const sameRoster = (a: GameState, b: GameState): boolean =>
  a.players.length === b.players.length && a.players.every((p) => b.players.some((other) => other.playerId === p.playerId))

function validEventBaseline(current: GameState, baseline: GameState, event: CancellationEvent): boolean {
  return baseline.id === current.id &&
    baseline.rev === event.priorRevision &&
    baseline.assistedActions.length <= current.assistedActions.length &&
    baseline.assistedActions.every((r, i) => r.id === current.assistedActions[i]?.id) &&
    baseline.log.length <= current.log.findIndex((l) => l.id === event.logId) &&
    baseline.log.every((l, i) => l.id === current.log[i]?.id)
}

function preserveWriting(baseline: GameState, current: GameState, rollbackTurn: number): GameState {
  const restore = (player: Playerhand): Playerhand => {
    const live = [...current.players, ...current.withdrawnPlayers].find((p) => p.playerId === player.playerId)
    if (live === undefined) return player
    const turns = live.playerTurns.map((turn) => {
      const previous = player.playerTurns.find((t) => t.turnNumber === turn.turnNumber)
      const restored = previous ?? createPlayerTurn(player.username, turn.turnNumber)
      // Earlier turns' gameplay survives the rollback, even if their writing was edited.
      if (turn.turnNumber < rollbackTurn) {
        return { ...restored, orders: turn.orders, history: turn.history, revealed: turn.revealed }
      }
      // Completed phases can receive later orders after the saved baseline.
      // Compare versions too: reverting to the original text still leaves later work.
      const revisionPhases = TURN_PHASES.filter((phase) => !restored.done[phase] ||
        restored.orders[phase] !== turn.orders[phase] ||
        restored.history[phase].length !== turn.history[phase].length ||
        restored.history[phase].some((version, index) =>
          version.markdown !== turn.history[phase][index]?.markdown ||
          version.at !== turn.history[phase][index]?.at))
      return { ...restored, orders: turn.orders, history: turn.history, revealed: turn.revealed,
        done: { ...restored.done, ...Object.fromEntries(revisionPhases.map((phase) => [phase, false])) },
        revisionPhases, needsRevision: revisionPhases.length > 0 }
    })
    return { ...player, gamenote: live.gamenote, playerTurns: [
      ...player.playerTurns.filter((t) => !turns.some((n) => n.turnNumber === t.turnNumber)), ...turns,
    ] }
  }
  const players = baseline.players.map(restore)
  const withdrawnPlayers = baseline.withdrawnPlayers.map(restore)
  return { ...baseline, players, withdrawnPlayers,
    publicTurns: { ...baseline.publicTurns, ...Object.fromEntries(
      [...players, ...withdrawnPlayers].flatMap((p) => p.playerTurns.map((t) => [publicTurnKey(t), publicTurn(t)])),
    ) } }
}

/**
 * Back to a saved state, keeping what the players wrote and the log. Entries after the saved state stay in
 * the log, marked as cancelled (the target) or superseded; the game's own counters never go backwards.
 */
function rewind(current: GameState, baseline: GameState, rollbackTurn: number, cancelled: AssistedActionRecord | null, requestId: string): GameState {
  return keepBoardHistory({ ...preserveWriting(baseline, current, rollbackTurn),
    rev: current.rev, rng: current.rng, logSecret: current.logSecret,
    // Votes, clocks and kicks of a live game are not gameplay: a rewind never brings back an answered vote or gives time
    // back (issue #473)
    ...(current.live === true
      ? {
          readyCheck: current.readyCheck ?? null,
          endVote: current.endVote ?? null,
          kick: current.kick ?? null,
          calledOffKick: current.calledOffKick ?? null,
          ...(current.clock === undefined ? {} : { clock: current.clock }),
        }
      : {}),
    itemCounter: Math.max(current.itemCounter, baseline.itemCounter),
    cancellations: cancellationHistory(current),
    log: [...baseline.log, ...current.log.slice(baseline.log.length).map((entry) => entry.id.startsWith('cancellation:') ? entry : {
      ...entry, undo: null, superseded: true,
      publicLog: entry.publicLog === '' || /^(Cancelled|Undone): /.test(entry.publicLog) ? entry.publicLog
        : `${entry.id === cancelled?.logId ? 'Cancelled' : 'Undone'}: ${entry.publicLog}`,
    })],
    assistedActions: [...baseline.assistedActions, ...current.assistedActions.slice(baseline.assistedActions.length)
      .map((r): AssistedActionRecord => ({ ...r, status: r.id === cancelled?.id ? 'cancelled' : 'superseded' }))],
  }, current, baseline, requestId)
}

/**
 * The board goes back to the saved one, but what happened on it stays in the history: the changes made after the saved game are
 * taken back by one more entry that reverts them, so stepping through the history shows the moves and then their undoing, as
 * the log shows the lines marked "Undone". Only when the history extends the saved one and reverting it gives exactly the saved
 * pieces; otherwise (a board Undo changed the history in between) the saved board and its history are used as they were.
 */
function keepBoardHistory(rewound: GameState, current: GameState, baseline: GameState, requestId: string): GameState {
  const history = current.board.history
  const later = history.slice(baseline.board.history.length)
  if (later.length === 0 || !baseline.board.history.every((entry, index) => entry.id === history[index]?.id)) return rewound
  const reverted = later.reduceRight<typeof current.board.pieces>((pieces, entry) => revertChange(pieces, entry.change), current.board.pieces)
  if (JSON.stringify(reverted) !== JSON.stringify(baseline.board.pieces)) return rewound
  const shown = later.slice(0, 5).map((entry) => entry.description).join('; ')
  const entry: BoardHistoryEntry = {
    id: `undo-of:${requestId}`, at: null, playerId: 'System', username: 'System',
    description: `System took back ${later.length} board change${later.length === 1 ? '' : 's'}: ${shown}${later.length > 5 ? '; …' : ''}`,
    change: { kind: 'undoOf', changes: later.map((l) => l.change) }, logLength: current.log.length,
  }
  // The board Undo must not walk back into what was taken back, and a redo of something undone before makes no sense now
  return { ...rewound, board: { ...rewound.board, history: [...history, entry], redo: [], undoFloor: history.length + 1 } }
}

/** The cards played are spent: out of every hand and into the discard pile, face down. */
function pay(state: GameState, costs: readonly Item[], revealed: ReadonlySet<string> = new Set()): GameState {
  const ids = new Set(costs.map((i) => i.id))
  return { ...state,
    players: state.players.map((p) => ({ ...p, items: p.items.filter((i) => !ids.has(i.id)).map((i) => revealed.has(i.id) ? { ...i, hidden: false } : i) })),
    discardedItems: [...state.discardedItems.filter((i) => !ids.has(i.id)), ...costs.map((i) => ({ ...i, hidden: true }))],
  }
}

/** A deck the rewind put back in an older order is shuffled twice, so nobody can read the order. */
function reshuffleChanged(state: GameState, before: GameState): GameState {
  let next = state
  const sheets = new Set([...before.items, ...state.items].map((i) => i.sheetName))
  for (const sheet of sheets) {
    const deck = (game: GameState) => game.items.filter((i) => i.sheetName === sheet).map((i) => i.id).join(',')
    if (deck(before) !== deck(next)) next = shuffleSheetTwice(next, sheet)
  }
  return next
}

/**
 * Pays a reaction on the rewound game: a card goes to the discard pile; a tech spends its Spy through the shared
 * resource layer (a token off the board too) and is marked used for the turn.
 */
function spendReaction(
  state: GameState, ownerId: string, reaction: Reaction, again = false,
): Result<{ readonly state: GameState; readonly said: string }, EngineError> {
  if (reaction.tech === undefined) return ok({ state: pay(state, [reaction.card]), said: '' })
  // The Spy of an event that stays in force is spent again after a rewind that took its Gift from Afar coin back: no coin again
  const choice: SpendChoice | undefined = reaction.payment === undefined ? undefined : again ? { ...reaction.payment, skipGift: true } : reaction.payment
  const spent = spendResource(state, ownerId, SPY, undefined, false, choice)
  const owner = playerOf(state, ownerId)
  if (!spent.ok || owner === undefined) return err(rejection(`${reaction.tech} could not be paid with that Spy after the rewind. Nothing was changed.`))
  const paying = playerOf(spent.value.state, ownerId) ?? owner
  const used = useTurnAction(spent.value.state, paying, currentTurnOf(spent.value.state, paying), techUsageKey(reaction.tech), paying.stats)
  return ok({ state: used, said: spent.value.said })
}

/**
 * A cancelled resource ability keeps what it cost: the rewind gave its resources back, so they are spent again (the
 * exact tokens or cards it paid), and the tech counts as used this turn, as a cancelled culture card stays discarded and a
 * cancelled city action stays the city's action of the turn. Only the effect is undone. A Gift from Afar that paid stays
 * discarded, but its coin was taken back by the rewind and is not given again.
 */
function keepAbilityCost(state: GameState, record: AssistedActionRecord, spent: readonly SpentResource[]): Result<GameState, EngineError> {
  let next = state
  for (const resource of spent) {
    // A Uranium spend made with Marie Curie's substitute is chosen as Uranium, as it was made
    const name = resource.kremlin !== undefined ? SPY : resource.curieSubstitute === undefined ? resource.resource : 'Uranium'
    const idOf = (paid: SpentResource): string => paid.kind === 'piece' ? paid.piece.id : paid.itemId
    // A Spy that The Kremlin paid is paid again by the same two resources
    const choice: SpendChoice = resource.kremlin !== undefined
      ? { resource: SPY, kind: 'kremlin', id: idOf(resource), second: idOf(resource.kremlin.second) }
      : {
        resource: name, kind: resource.kind, id: idOf(resource),
        ...(resource.kind === 'card' ? { skipGift: true as const } : {}),
      }
    const paid = spendResource(next, record.playerId, name, undefined, false, choice)
    if (!paid.ok) return err(rejection('The resources that ability spent cannot be kept spent after the rewind. Nothing was changed.'))
    next = paid.value.state
  }
  // The use consumed the substitute Marie Curie had armed, which the rewind armed again
  if (spent.some((resource) => resource.curieSubstitute !== undefined)) {
    next = { ...next, players: next.players.map((p) => p.playerId === record.playerId ? { ...p, curieSubstitute: null } : p) }
  }
  const owner = playerOf(next, record.playerId)
  if (owner === undefined || record.usageKey === null) return ok(next)
  const turn = owner.playerTurns.find((t) => t.turnNumber === record.turnNumber) ?? createPlayerTurn(owner.username, record.turnNumber)
  return ok(useTurnAction(next, owner, turn, record.usageKey, owner.stats))
}

/** Lines that are not play: a cancellation's own line, a vote or a request to undo, and lines already rewound. */
const isPlayLine = (entry: GameState['log'][number]): boolean =>
  !entry.id.startsWith('cancellation:') && entry.superseded !== true && entry.publicLog !== '' &&
  entry.logType !== 'VOTE' && entry.logType !== 'UNDO'

/**
 * Whether anything was played after the action (a later cancellation event, vote or request does not count). An action may
 * write several lines after its primary one, and a build several records: what one request wrote is stamped with one time and
 * shares one saved revision, so those lines and records are the action's own, not later play.
 */
function playedAfter(state: GameState, record: AssistedActionRecord): boolean {
  const at = state.log.findIndex((l) => l.id === record.logId)
  if (at < 0) return false
  const stamp = state.log[at]?.createdAt ?? null
  const index = state.assistedActions.findIndex((r) => r.id === record.id)
  // Angkor Wat's second harvest is part of the harvest's city action (ruling 201), not later play
  const pair = angkorSecondOf(state, record)
  // The line of a Great Person kill carried out after the answers belongs to the card play
  const killLine = record.effect.kind === 'playCard' ? record.effect.defection?.resultLogId : undefined
  const own = (l: GameState['log'][number]): boolean =>
    l.id === killLine || (pair !== undefined && (l.id === pair.logId || l.assistedActionId === pair.id))
  return state.assistedActions.slice(index + 1).some((r) => r.id !== pair?.id && r.beforeRevision !== record.beforeRevision) ||
    state.log.slice(at + 1).some((l) => isPlayLine(l) && !own(l) && (stamp === null || l.createdAt !== stamp))
}

/** Whether the owner has played on since the question was asked: that is an answer of "keep", whatever they then click. */
function ownerPlayedSince(state: GameState, pending: PendingLaterUndo): boolean {
  return state.log.slice(pending.afterLog).some((l) => l.playerId === pending.ownerId && isPlayLine(l)) ||
    state.assistedActions.slice(pending.afterRecords).some((r) => r.playerId === pending.ownerId) ||
    state.board.history.slice(pending.afterHistory).some((h) => h.playerId === pending.ownerId)
}

/** Who still has to answer whether what was played after a cancellation is undone too; `null` when nobody has to. */
export function pendingAnswerOf(state: GameState): { readonly playerId: string; readonly eventId: string } | null {
  const pending = cancellationHistory(state).pending
  if (pending == null || ownerPlayedSince(state, pending)) return null
  if (!state.players.some((player) => player.playerId === pending.ownerId)) return null
  return { playerId: pending.ownerId, eventId: pending.eventId }
}

/**
 * Takes the vote still open on line `at`. A request to undo something that was cancelled (or whose cancellation was undone)
 * must not come back as a question to its owner when the game is restored to before it. Votes on other lines stay.
 */
function withdrawVote(state: GameState, at: number): GameState {
  const open = state.log[at]
  if (open === undefined || open.undo === null || open.undo.done) return state
  return { ...state, log: state.log.map((l, i) => i === at ? { ...l, undo: null } : l) }
}

export interface CancellationInput {
  readonly playerId: string
  readonly requestId: string
  readonly command: CancellationCommand
}

/** The cards a cancelled action cost that stay spent: the culture event, an ability's resources. Shared by the rewind and the keep. */
function keepCancelledCosts(
  state: GameState, record: AssistedActionRecord,
): Result<GameState, EngineError> {
  const spentEvent = cityActionOf(record) === undefined && record.effect.kind === 'playCard' ? [record.effect.item] : []
  const ability = resourceAbilityOf(record)
  return ability === undefined ? ok(pay(state, spentEvent)) : keepAbilityCost(pay(state, spentEvent), record, ability)
}

/** The action alone is taken back, as an undo vote would: what was played after it stays. `undefined` when that cannot be done. */
function cancelAlone(state: GameState, record: AssistedActionRecord, reaction: Reaction, playerId: string):
  { readonly state: GameState; readonly said: string } | undefined {
  // Angkor Wat's second harvest goes with the harvest it shares the city action with, and Angkor Wat is free again (ruling 201)
  const pair = angkorSecondOf(state, record)
  const withoutPair = pair === undefined ? ok(state) : reverseAssistedAction(state, pair.id)
  if (!withoutPair.ok) return undefined
  const reversed = reverseAssistedAction(withoutPair.value, record.id)
  if (!reversed.ok) return undefined
  const ownLine = (l: GameState['log'][number], of: AssistedActionRecord): boolean => l.id === of.logId || l.assistedActionId === of.id
  const marked: GameState = { ...reversed.value,
    assistedActions: reversed.value.assistedActions.map((r) => r.id === record.id ? { ...r, status: 'cancelled' as const }
      : r.id === pair?.id ? { ...r, status: 'superseded' as const } : r),
    log: reversed.value.log.map((l) => ownLine(l, record) || (pair !== undefined && ownLine(l, pair))
      ? { ...l, undo: null, superseded: true, publicLog: l.publicLog === '' ? '' : `Cancelled: ${l.publicLog}` } : l),
  }
  const kept = keepCancelledCosts(marked, record)
  if (!kept.ok) return undefined
  const paid = spendReaction(kept.value, playerId, reaction)
  return paid.ok ? paid.value : undefined
}

/** The saved revision a command rewinds to, for the server to load; undefined when the target is unknown. */
export function cancellationBaselineRevision(state: GameState, logId: string): number | undefined {
  const latest = cancellationHistory(state).events.at(-1)
  return latest?.logId === logId ? latest.priorRevision : state.assistedActions.find((r) => r.logId === logId)?.beforeRevision
}

/** The caller must supply the exact saved baseline (see `cancellationBaselineRevision`). */
export function applyCancellation(
  state: GameState, input: CancellationInput, baseline?: GameState,
): Result<GameState, EngineError> {
  const history = cancellationHistory(state)
  const fingerprint = JSON.stringify(input.command)
  const retry = history.requests.find((r) => r.id === input.requestId)
  if (retry !== undefined) return retry.playerId === input.playerId && retry.fingerprint === fingerprint
    ? ok(state) : reject('This request id was already used for a different cancellation.')
  const actor = state.players.find((p) => p.playerId === input.playerId)
  if (actor === undefined) return err({ kind: 'NO_ACCESS', playerId: input.playerId })
  if (input.requestId.trim() === '') return reject('A request id is required.')
  if (!state.active) return reject('A cancellation cannot be made in an inactive game.')
  const { logId } = input.command
  const latest = history.events.at(-1)
  // `firstEntry`: how many board history entries the rewound game had, so the event owns the ones made after it
  // `asks`: the owner of the cancelled action is asked about what was played after it (the question ends with any other event)
  const finish = (next: GameState, event: CancellationEvent, firstEntry: number, asks?: string): Result<GameState, EngineError> => {
    const keptHistoryIds = next.board.history.slice(firstEntry).map((entry) => entry.id)
    const pending: PendingLaterUndo | null = asks === undefined ? null : {
      eventId: event.id, ownerId: asks, recordId: state.assistedActions.find((r) => r.logId === event.targetLogId)?.id ?? '',
      targetLogId: event.targetLogId, afterLog: next.log.length, afterRecords: next.assistedActions.length, afterHistory: next.board.history.length,
    }
    const { pending: _answered, ...rest } = history
    void _answered
    return ok({ ...next, cancellations: {
    ...rest, sealedThrough: next.log.length, events: [...history.events, keptHistoryIds.length === 0 ? event : { ...event, keptHistoryIds }],
    requests: [...history.requests, { id: input.requestId, playerId: input.playerId, fingerprint }], ...(pending === null ? {} : { pending }),
  } })
  }
  const eventOf = (reaction: Reaction, kind: CancellationEvent['kind'], targetLogId: string): CancellationEvent => ({
    id: input.requestId, kind, playerId: input.playerId, card: reaction.card,
    ...(reaction.tech === undefined ? {} : { tech: reaction.tech, ...(reaction.payment === undefined ? {} : { payment: reaction.payment }) }),
    logId: eventLogId(input.requestId), targetLogId, priorRevision: state.rev,
  })
  const withSpy = (said: string): string => said === '' ? '' : ` (${said})`
  // A card is named with its item number, as a played card is (the number is open information once the card is discarded); a tech has none
  const reactionName = (reaction: Reaction): string => reaction.tech === undefined ? `${reaction.name} item number #${reaction.card.itemNumber}` : reaction.name
  // The coins A Gift from Afar gave went with the rewind and are not given again; the cards stay discarded
  const coinsReturned = (recipients: readonly string[]): string => recipients.length === 0 ? ''
    : ` The coin${recipients.length === 1 ? '' : 's'} ${joinList(recipients.map((id) => giftRecipientName(state, id)))} got ${recipients.length === 1 ? 'was' : 'were'} returned.`

  if (latest !== undefined && logId === latest.logId) {
    if (baseline === undefined || !validEventBaseline(state, baseline, latest)) return reject('The exact game before that cancellation is unavailable. Nothing was changed.')
    if (!sameRoster(baseline, state)) return reject('Player membership changed since this cancellation. A table-agreed manual correction is required.')
    const reaction = reactionFrom(state, baseline, input.playerId, input.command)
    if (!reaction.ok) return reject(reaction.error)
    if (!canCounter(reaction.value.name, latest, input.playerId, state)) return reject('The printed card text does not permit this target.')
    const protect = reaction.value.name === KING_NAME
    // Back to the game as it was: its own turn is the boundary for what was written, not the turn of the action
    // the earlier cancellation had rewound to, or orders of turns the game has long passed would be reopened
    const rewound = rewind(state, baseline, turnStatus(baseline).currentTurn, null, input.requestId)
    // No reshuffle: the saved state is the game as it was, and nobody saw its deck orders
    let next = pay(rewound, [], protect ? new Set([reaction.value.card.id]) : undefined)
    let said = ''
    if (!protect) {
      const first = spendReaction(next, latest.playerId, reactionOf(latest), true)
      if (!first.ok) return err(first.error)
      const second = spendReaction(first.value.state, input.playerId, reaction.value)
      if (!second.ok) return err(second.error)
      next = second.value.state
      said = second.value.said
    }
    const text = state.log.find((l) => l.id === latest.logId)?.publicLog ?? ''
    // The game is back as it was before the cancellation, with any request to undo the action that was open then. That request
    // was given up when the action was cancelled: it must not come back as a question to the action's owner
    next = withdrawVote(next, next.log.findIndex((l) => l.id === latest.targetLogId))
    const latestName = reactionOf(latest).name
    const returned = protect || latest.payment?.kind !== 'card' || latest.payment.giftTo === undefined ? [] : [latest.payment.giftTo]
    return finish(eventLog(next, input.requestId, protect
      ? `${actor.username} revealed ${reactionName(reaction.value)}: the cancellation is undone and ${latest.tech === undefined ? latestName : 'the Spy'} stays in hand.`
      : `${actor.username} cancelled the cancellation (${text}) with ${reactionName(reaction.value)}${withSpy(said)}.${coinsReturned(returned)}`, input.playerId),
    eventOf(reaction.value, protect ? 'protect' : 'counter', latest.logId), rewound.board.history.length)
  }

  const record = state.assistedActions.find((r) => r.logId === logId)
  if (record === undefined || baseline === undefined || !validBaseline(state, baseline, record)) return reject('The exact game before that action is unavailable. Nothing was changed.')
  if (!sameRoster(baseline, state)) return reject('Player membership changed since this action. A table-agreed manual correction is required.')
  const actorBefore = baseline.players.find((p) => p.playerId === record.playerId)
  const refusal = cancellationRefusal(state, { ...record,
    kingAtAction: actorBefore === undefined ? null : availableKingId(baseline, actorBefore),
    kingFaceupAtAction: record.kingFaceupAtAction ?? (actorBefore !== undefined && holdsFaceupKing(baseline, actorBefore)) })
  if (refusal !== undefined) return reject(refusal)
  if (record.turnNumber < history.floorTurn) return reject(`That action is before cancellation was adopted (turn ${history.floorTurn}).`)
  if (state.log.findIndex((l) => l.id === record.logId) < history.sealedThrough) return reject('That action is before an earlier cancellation.')
  const reaction = reactionFrom(state, baseline, input.playerId, input.command)
  if (!reaction.ok) return reject(reaction.error)
  if (!canCancel(reaction.value.name, record, input.playerId, baseline)) return reject('The printed card text does not permit this target.')

  const text = state.log.find((l) => l.id === record.logId)?.publicLog ?? ''
  const ability = resourceAbilityOf(record)
  const gifted = [
    ...(ability ?? []).flatMap((spent) => spent.kind === 'card' && spent.gift !== undefined ? [spent.gift.toId] : []),
    ...(record.effect.kind === 'playCard' && record.effect.gift !== undefined ? [record.effect.gift.toId] : []),
  ]
  const abilityNote = ability === undefined ? '' : ' What the ability spent stays spent, and it counts as used this turn.'
  // Play went on after the action: only the action is taken back, and its owner is asked about the rest (human 2026-12-16).
  // When it cannot be taken back alone, everything after it goes with it, as it always did
  if (playedAfter(state, record)) {
    const alone = cancelAlone(state, record, reaction.value, input.playerId)
    if (alone !== undefined) {
      return finish(eventLog(alone.state, input.requestId, `${actor.username} cancelled "${text}" with ${reactionName(reaction.value)}${withSpy(alone.said)}. Only that action is taken back; what was played after it stays unless ${nameOf(state, record.playerId)} chooses to undo it.${abilityNote}${coinsReturned(gifted)}`, input.playerId),
        eventOf(reaction.value, 'cancel', record.logId), state.board.history.length, record.playerId)
    }
  }
  const rewound = rewind(state, baseline, record.turnNumber, record, input.requestId)
  // The culture event that was cancelled is spent too; a cancelled city action is not a card
  const kept = keepCancelledCosts(rewound, record)
  if (!kept.ok) return err(kept.error)
  const paid = spendReaction(kept.value, input.playerId, reaction.value)
  if (!paid.ok) return err(paid.error)
  // The unit cards the cancelled plays drew are back in their decks: renumbered first, so the holder cannot match a number to a later draw
  const renumbered = renumberReturnedUnits(paid.value.state, state.assistedActions.slice(baseline.assistedActions.length))
  const next = reshuffleChanged(renumbered, state)
  return finish(eventLog(next, input.requestId, `${actor.username} cancelled "${text}" with ${reactionName(reaction.value)}${withSpy(paid.value.said)}. Everything played after it is undone; orders and notes are kept.${abilityNote}${coinsReturned(gifted)}`, input.playerId),
    eventOf(reaction.value, 'cancel', record.logId), rewound.board.history.length)
}

/** The saved revision an answer of "undo it" rewinds to, for the server to load; undefined when no question is open. */
export function laterUndoBaselineRevision(state: GameState): number | undefined {
  const pending = cancellationHistory(state).pending
  return pending == null ? undefined : state.assistedActions.find((r) => r.id === pending.recordId)?.beforeRevision
}

const withoutPending = ({ pending: _pending, ...rest }: CancellationHistory): CancellationHistory => (void _pending, rest)

export interface LaterUndoAnswer {
  readonly playerId: string
  readonly requestId: string
  /** true: undo everything played after the cancelled action; false: keep it. */
  readonly undo: boolean
}

/**
 * The owner of a cancelled action answers whether what was played after it is undone too. "Keep" only closes the question.
 * "Undo" rewinds to before the action as a full cancellation does, and needs the exact saved baseline (see
 * `laterUndoBaselineRevision`). Once the owner has played on, the question has lapsed as "keep" and cannot be answered "undo".
 */
export function answerLaterUndo(state: GameState, input: LaterUndoAnswer, baseline?: GameState): Result<GameState, EngineError> {
  const history = cancellationHistory(state)
  const fingerprint = `later-undo:${input.undo}`
  const retry = history.requests.find((r) => r.id === input.requestId)
  if (retry !== undefined) return retry.playerId === input.playerId && retry.fingerprint === fingerprint
    ? ok(state) : reject('This request id was already used for a different answer.')
  const owner = state.players.find((p) => p.playerId === input.playerId)
  if (owner === undefined) return err({ kind: 'NO_ACCESS', playerId: input.playerId })
  if (input.requestId.trim() === '') return reject('A request id is required.')
  if (!state.active) return reject('A cancellation cannot be answered in an inactive game.')
  const pending = history.pending
  if (pending == null) return reject('There is no cancellation waiting for your answer.')
  if (pending.ownerId !== input.playerId) return reject('Only the player whose action was cancelled can answer.')
  const requests = [...history.requests, { id: input.requestId, playerId: input.playerId, fingerprint }]
  const event = history.events.find((e) => e.id === pending.eventId)
  const record = state.assistedActions.find((r) => r.id === pending.recordId)
  const text = (state.log.find((l) => l.id === pending.targetLogId)?.publicLog ?? '').replace(/^Cancelled: /, '')

  if (!input.undo) {
    return ok(eventLog({ ...state, cancellations: { ...withoutPending(history), requests } }, input.requestId,
      `${owner.username} chose to keep what was played after the cancelled "${text}".`, input.playerId))
  }
  if (ownerPlayedSince(state, pending)) return reject('You have played on since the cancellation, which keeps what was played after it. Nothing was changed.')
  if (event === undefined || record === undefined || history.events.at(-1)?.id !== event.id) return reject('That cancellation is no longer the latest event, so it cannot be answered.')
  if (baseline === undefined || !validBaseline(state, baseline, record)) return reject('The exact game before that action is unavailable. Nothing was changed.')
  if (!sameRoster(baseline, state)) return reject('Player membership changed since this action. A table-agreed manual correction is required.')

  const rewound = rewind(state, baseline, record.turnNumber, record, input.requestId)
  const kept = keepCancelledCosts(rewound, record)
  if (!kept.ok) return err(kept.error)
  const paid = spendReaction(kept.value, event.playerId, reactionOf(event))
  if (!paid.ok) return err(paid.error)
  const renumbered = renumberReturnedUnits(paid.value.state, state.assistedActions.slice(baseline.assistedActions.length))
  const next = eventLog(reshuffleChanged(renumbered, state), input.requestId,
    `${owner.username} chose to undo everything played after the cancelled "${text}". The lines stay in the log, marked Undone, and the board history keeps the moves and their undoing; orders and notes are kept.`, input.playerId)
  const keptHistoryIds = next.board.history.slice(rewound.board.history.length).map((entry) => entry.id)
  const { keptHistoryIds: _earlier, ...bare } = event
  void _earlier
  return ok({ ...next, cancellations: {
    ...withoutPending(history), sealedThrough: next.log.length, requests,
    events: history.events.map((e) => e.id === event.id ? (keptHistoryIds.length === 0 ? bare : { ...bare, keptHistoryIds }) : e),
  } })
}

/** Whitelisted projection: only the viewer's own cards, with the public log lines each can act on. */
export function cancellationView(state: GameState, viewerId: string) {
  const history = cancellationHistory(state)
  const latest = history.events.at(-1)
  const own = state.players.find((p) => p.playerId === viewerId)
  // One pass over the log: where each line lies and what it says, for every target of every card
  const lines = new Map(state.log.map((entry, index) => [entry.id, { index, text: entry.publicLog }]))
  const textOf = (logId: string): string => lines.get(logId)?.text ?? ''
  const recordTargets = (name: string) => state.assistedActions.filter((record) =>
    record.turnNumber >= history.floorTurn &&
    (lines.get(record.logId)?.index ?? -1) >= history.sealedThrough &&
    cancellationRefusal(state, record) === undefined && canCancel(name, record, viewerId, state))
    .map((r) => ({ logId: r.logId, text: textOf(r.logId), blocked: null as string | null }))
  const counterTarget = (name: string) => latest !== undefined && canCounter(name, latest, viewerId, state)
    ? [{ logId: latest.logId, text: textOf(latest.logId), blocked: null as string | null }] : []
  const pending = history.pending
  const pendingEvent = pending == null ? undefined : history.events.find((e) => e.id === pending.eventId)
  return {
    // The question the viewer is asked when their action was cancelled and play went on after it; gone once they have played on
    laterUndo: pending != null && pendingEvent !== undefined && pending.ownerId === viewerId && !ownerPlayedSince(state, pending)
      ? { eventId: pending.eventId, by: nameOf(state, pendingEvent.playerId), card: reactionOf(pendingEvent).name,
          action: textOf(pending.targetLogId).replace(/^Cancelled: /, '') }
      : null,
    // Historical availability is checked against the saved revision on submission.
    responseCards: own === undefined ? [] : own.items.filter((i) =>
      availableReactionCard(state, viewerId, i.id) !== undefined &&
      (isCancellationCard(itemName(i)) || itemName(i) === KING_NAME))
      .map((i) => ({ itemId: i.id, name: itemName(i),
        targets: [
          ...(itemName(i) === KING_NAME ? [] : itemName(i) === TWAIN_NAME
            ? twainTargetsOf(state, own).map((t) => ({ logId: t.logId, text: t.text, blocked: t.blocked }))
            : recordTargets(itemName(i))),
          ...counterTarget(itemName(i)),
        ] })),
    // The techs that cancel with a Spy: listed when revealed, unused this turn and a Spy in the hand can pay. Which Spy is the
    // player's choice; `spies` are the ids of those that still can, so a pick that has gone stale is seen.
    techCancels: own === undefined ? [] : TECH_CANCELS.filter((tech) =>
      techRefusal(state, viewerId, tech) === undefined && (itemPaymentIds(state, viewerId, SPY).length > 0 || kremlinItemChoices(state, viewerId).length > 0))
      .map((tech) => ({
        tech,
        spies: itemPaymentIds(state, viewerId, SPY),
        // The pairs of resources The Kremlin may pay a Spy with, as `payment.id` and `payment.second`
        kremlins: kremlinItemChoices(state, viewerId).map((choice) => ({ id: choice.id, second: choice.second ?? '' })),
        // The spies that are A Gift from Afar need a recipient, sent as `payment.giftTo`: one of `giftRecipients`
        giftSpies: itemPaymentIds(state, viewerId, SPY).filter((id) => own?.items.some((item) => item.id === id && itemName(item) === GIFT_CARD) === true),
        giftRecipients: giftRecipientsOf(state, viewerId),
        targets: [...recordTargets(tech), ...counterTarget(tech)],
      })),
  }
}
export type CancellationView = ReturnType<typeof cancellationView>
