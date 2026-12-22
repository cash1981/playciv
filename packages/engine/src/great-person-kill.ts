/**
 * A Great Person killed by Mass Defection or Wholesale Defection (issue #470). The marker leaves the board and its owner
 * discards a card when they are left with more cards of the type than markers (Fame and Fortune p. 12, "Killing Great
 * People"). The discard makes the card public, so when an opponent could cancel the Defection the kill waits: each
 * opponent who could is asked, and the marker and card are only touched once all of them have said no. A cancellation in
 * the meantime rewinds the card play, and the question goes with its record. Who is asked and who has said no are public
 * (human 2026-12-22).
 */

import { massMediaShield } from './assisted-core.js'
import { GREAT_PERSON_CARD_TYPES, mapCellOf, pieceOwnerColorLookup } from './blockade.js'
import { areaAt, boardAreas, findBoardAsset } from './board.js'
import { deckWith } from './item-number.js'
import { BOARD_SYSTEM_ACTOR } from './actions/board.js'
import { takeOffBoard } from './card-removal.js'
import type { EngineError } from './errors.js'
import type { Item } from './item.js'
import { appendLog, numberedItemName } from './log.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import { shuffle } from './random.js'
import type { AssistedActionRecord, GameState, Playerhand } from './state.js'

/** The card type Mark Twain has: any card of it may be him, so it counts as a possible cancel. */
const TWAIN_CARD_TYPE = 'Artist or Thinker'

/**
 * Whether a player holds something that might cancel the Defection, judged by the kind of card and not its name. Bread and
 * Circuses (level I) stops a culture event only for the player it is aimed at, so a level I card counts for the struck
 * player alone; Jousting Tourney (II) and Primetime TV (III) stop any.
 */
function mightCancel(player: Playerhand, struck: boolean): boolean {
  const culture = (item: Item): boolean => item.kind === 'cultureI' || item.kind === 'cultureII' || item.kind === 'cultureIII'
  if (player.items.some((item) => item.kind === 'cultureII' || item.kind === 'cultureIII' || (struck && item.kind === 'cultureI'))) return true
  if (player.items.some((item) => item.kind === 'greatperson' && item.type === TWAIN_CARD_TYPE)) return true
  // Civil Service pays with a Spy, which can only be on a hut, a village or a culture card in the hand
  return player.techsChosen.some((tech) => tech.name === 'Civil Service' && !tech.hidden) &&
    player.items.some((item) => item.kind === 'hut' || item.kind === 'village' || culture(item))
}

/**
 * Who is asked before the kill happens: each other player who might cancel; nobody when none could, or when the
 * attacker's Mass Media protects the card.
 */
export function killCancellersOf(state: GameState, attacker: Playerhand, ownerId: string): readonly string[] {
  if (massMediaShield(attacker) !== undefined) return []
  return state.players
    .filter((player) => player.playerId !== attacker.playerId && mightCancel(player, player.playerId === ownerId))
    .map((player) => player.playerId)
}

/** The owner's markers of one type, on the map and in reserve (their player area). */
function markersOf(state: GameState, owner: Playerhand, assetId: string): number {
  const ownerColorOf = pieceOwnerColorLookup(state)
  const areas = boardAreas(state.board, state.players)
  const colour = owner.color?.toLowerCase()
  return state.board.pieces.filter((piece) => {
    if (piece.assetId !== assetId) return false
    if (mapCellOf(state.board, piece) !== null) return ownerColorOf(piece) === colour
    return areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId === owner.playerId
  }).length
}

export interface KilledCard {
  readonly state: GameState
  /** The card as it stood in the hand, so an undo gives it back as it was. */
  readonly card: Item
  /** "Alice discarded the Great Person card Mark Twain item number #7", for the public log. */
  readonly said: string
}

/**
 * The card the owner loses for a marker of `assetId` that has just left the board: one of that type at random, only when
 * they now hold more cards of it than markers. At most one for one marker, so a player who never tracked their markers
 * does not lose several cards at once. `null` when they keep all of them.
 */
export function discardKilledCard(state: GameState, ownerId: string, assetId: string): KilledCard | null {
  const owner = state.players.find((player) => player.playerId === ownerId)
  const type = GREAT_PERSON_CARD_TYPES.find(([id]) => id === assetId)?.[1]
  if (owner === undefined || type === undefined) return null
  const cards = owner.items.filter(
    (item) => item.kind === 'greatperson' && item.type === type &&
      !owner.pendingRewards.some((reward) => reward.candidateIds.includes(item.id)),
  )
  if (cards.length <= markersOf(state, owner, assetId)) return null
  const [shuffled, rng] = shuffle(cards, state.rng)
  const card = shuffled[0]
  if (card === undefined) return null
  return {
    state: {
      ...state,
      rng,
      players: state.players.map((player) =>
        player.playerId === ownerId ? { ...player, items: player.items.filter((item) => item.id !== card.id) } : player),
      // Faceup to the bottom of the deck; the new number keeps it from being followed there
      ...deckWith(state, [card]),
    },
    card,
    said: `${owner.username} discarded the Great Person card ${numberedItemName(state.logSecret, owner.username, card)}`,
  }
}

type PlayedKill = Extract<AssistedActionRecord['effect'], { readonly kind: 'playCard' }>

/** The play records whose kill still waits for an answer. A cancelled or undone play asks nothing. */
function waitingKills(state: GameState): readonly { readonly record: AssistedActionRecord; readonly effect: PlayedKill }[] {
  return state.assistedActions.flatMap((record) =>
    record.status === 'applied' && record.effect.kind === 'playCard' && record.effect.defection?.waiting !== undefined
      ? [{ record, effect: record.effect }]
      : [])
}

/** The markers a Defection has struck and is still waiting to kill: they cannot be struck a second time. */
export const markersAwaitingKill = (state: GameState): ReadonlySet<string> =>
  new Set(waitingKills(state).flatMap(({ effect }) => effect.defection?.pieceIds ?? []))

const nameOf = (state: GameState, playerId: string): string =>
  (state.players.find((p) => p.playerId === playerId) ?? state.withdrawnPlayers.find((p) => p.playerId === playerId))?.username ?? 'System'

const markerName = (assetId: string): string => (findBoardAsset(assetId)?.label ?? 'Great Person').toLowerCase()

const withEffect = (state: GameState, recordId: string, effect: PlayedKill): GameState => ({
  ...state,
  assistedActions: state.assistedActions.map((record) => (record.id === recordId ? { ...record, effect } : record)),
})

/** Everyone has said no: the marker leaves the board and the card rule is applied. */
function resolveKill(state: GameState, record: AssistedActionRecord, effect: PlayedKill, at: string | undefined): GameState {
  const kill = effect.defection
  if (kill?.waiting === undefined) return state
  const { assetId } = kill.waiting
  // The marker may have been taken off by hand while the question was open; the card rule still applies
  const standing = kill.pieceIds.filter((id) => state.board.pieces.some((piece) => piece.id === id))
  // In the System's name, on the map and in the log: a kill carried out after the answers is not the attacker playing on,
  // which would answer an open question of theirs about a later cancellation
  const taken = takeOffBoard(state, BOARD_SYSTEM_ACTOR, standing, at, 'figures')
  const removed = taken.ok ? taken.value.removed : []
  const board = taken.ok ? taken.value.state : state
  const lost = discardKilledCard(board, kill.ownerId, assetId)
  const text =
    `System: ${nameOf(state, record.playerId)}'s ${effect.name} took effect: ${nameOf(state, kill.ownerId)}'s ` +
    `${markerName(assetId)} great person on ${kill.square.label} was killed` +
    (lost === null ? '' : `, and ${lost.said}`)
  const logged = appendLog(lost?.state ?? board, {
    username: 'System',
    playerId: BOARD_SYSTEM_ACTOR,
    publicLog: text,
    privateLog: text,
    createdAt: at ?? null,
  })
  const resultLogId = logged.log.at(-1)?.id
  const counted: GameState = {
    ...logged,
    board: {
      ...logged.board,
      history: logged.board.history.map((entry) =>
        removed.some((piece) => piece.historyId === entry.id) ? { ...entry, logLength: logged.log.length } : entry),
    },
  }
  const { waiting: _answered, ...settled } = kill
  void _answered
  return withEffect(counted, record.id, {
    ...effect,
    defection: {
      ...settled,
      removed,
      ...(lost === null ? {} : { card: lost.card }),
      ...(resultLogId === undefined ? {} : { resultLogId }),
    },
  })
}

export interface PassKillInput {
  /** The record of the card play. */
  readonly recordId: string
  readonly playerId: string
  readonly at?: string
}

/** "No, I will not cancel it". The last no carries out the kill. */
export function passKillCancel(state: GameState, input: PassKillInput): Result<GameState, EngineError> {
  const found = waitingKills(state).find(({ record }) => record.id === input.recordId)
  const kill = found?.effect.defection
  if (found === undefined || kill?.waiting === undefined || !kill.waiting.players.includes(input.playerId)) {
    return err({ kind: 'ASSISTED_ACTION_REJECTED', action: 'playCard', status: 'unavailable', reason: 'There is no question for you to answer here any more.' })
  }
  const { record, effect } = found
  const players = kill.waiting.players.filter(
    (id) => id !== input.playerId && state.players.some((player) => player.playerId === id),
  )
  const text = `${nameOf(state, input.playerId)} will not cancel ${effect.name} against ${nameOf(state, kill.ownerId)}'s great person`
  // A vote line: it is an answer, not play, so it does not count as play after the card for a later cancellation
  const logged = appendLog(state, {
    username: nameOf(state, input.playerId),
    playerId: input.playerId,
    logType: 'VOTE',
    publicLog: text,
    privateLog: text,
    createdAt: input.at ?? null,
  })
  const next: PlayedKill = { ...effect, defection: { ...kill, waiting: { ...kill.waiting, players } } }
  const answered = withEffect(logged, record.id, next)
  return ok(players.length === 0 ? resolveKill(answered, record, next, input.at) : answered)
}

/** Carries out the kills nobody is left to answer, after a player has left the game. */
export function settleKills(state: GameState, at?: string): GameState {
  return waitingKills(state).reduce((current, { record, effect }) => {
    const present = effect.defection?.waiting?.players.some((id) => current.players.some((player) => player.playerId === id))
    return present === true ? current : resolveKill(current, record, effect, at)
  }, state)
}

/** One open question, built from what is already public: the card play's line and the names of those still to answer. */
export interface PendingKillView {
  readonly recordId: string
  /** The card play's log line: what a cancel card is aimed at. */
  readonly logId: string
  readonly card: string
  readonly by: string
  readonly owner: string
  readonly marker: string
  readonly square: string
  readonly waitingFor: readonly string[]
  /** The viewer is one of those who must answer. */
  readonly yours: boolean
}

export function pendingKillsView(state: GameState, viewerId: string): readonly PendingKillView[] {
  return waitingKills(state).flatMap(({ record, effect }): readonly PendingKillView[] => {
    const kill = effect.defection
    if (kill?.waiting === undefined) return []
    return [{
      recordId: record.id,
      logId: record.logId,
      card: effect.name,
      by: nameOf(state, record.playerId),
      owner: nameOf(state, kill.ownerId),
      marker: markerName(kill.waiting.assetId),
      square: kill.square.label,
      waitingFor: kill.waiting.players.map((id) => nameOf(state, id)),
      yours: kill.waiting.players.includes(viewerId),
    }]
  })
}
