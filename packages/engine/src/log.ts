/**
 * Port of `GameLog.createAndSetLog` and `GameLogAction`.
 *
 * The texts are reproduced character for character, double spaces included.
 * Java wrote `username + " drew " + DELIM + ...` with `DELIM = " - "`, giving
 * "cash1981 drew  - Civ : Americans". The ported tests match on these strings,
 * so they have not been tidied up.
 */

import type { Item } from './item.js'
import { itemName, revealAll, revealPublic } from './item.js'
import type { GameLogEntry, GameState, LogType } from './state.js'
import { nextId } from './random.js'

const DELIM = ' - '

/** Whose number an item gets: a seat, or anything else that carries its names. */
export interface NumberHolder {
  readonly username: string
  readonly numberName?: string
}

const numberedAs = (holder: NumberHolder): string => holder.numberName ?? holder.username

/** The seat behind a log line, for its number; the name given when there is no such seat (a spectator, the system). */
export function numberHolderOf(state: GameState, playerId: string | null, username: string): NumberHolder {
  const seats = [...state.players, ...state.withdrawnPlayers]
  return seats.find((seat) => (playerId === null ? seat.username === username : seat.playerId === playerId)) ?? { username }
}

/**
 * Java: `GameLog.uniqueItemNumber` — used for techs and social policy, where
 * the item must not be cross-referenced between players. Java added the first
 * three digits of `username.hashCode()` to the item number. That offset, and the
 * tech's catalogue number, are both public, so the number gave the tech away to
 * anyone who subtracted. It is now a hash keyed with the game's `secret`, so
 * the same card still gets a different number for each player, and the same
 * number on every line about it, but it cannot be matched to the catalogue.
 */
export function uniqueItemNumber(secret: string, username: string, itemNumber: number): string {
  return `. Item number #${uniqueNumber(secret, username, itemNumber)}`
}

/**
 * A short number for each player's view of an item: a keyed permutation of 1..999, so two different items never share
 * a number for one player, the number has at most three digits, and the key hides which item is which. It is a 10-bit
 * Feistel network that is applied again while the result lies outside 0..998 (cycle walking), which keeps it a
 * permutation of that range. Numbers beyond 999 (items made late in a long game) are permuted within their own block.
 */
const BLOCK = 999
const HALF_BITS = 5
const HALF_MASK = (1 << HALF_BITS) - 1

function feistel(secret: string, username: string, block: number, index: number): number {
  let left = (index >> HALF_BITS) & HALF_MASK
  let right = index & HALF_MASK
  for (let round = 0; round < 6; round += 1) {
    const mixed = keyedHash(`${secret}|${username}|${block}|${round}|${right}`) & HALF_MASK
    ;[left, right] = [right, left ^ mixed]
  }
  return (left << HALF_BITS) | right
}

/**
 * The number a log line gives an item held by `username`: the catalogue-wide
 * item number, except for a tech or social policy, whose number is the
 * per-player one (the plain one can be looked up by anyone).
 */
export function loggedItemNumber(secret: string, holder: NumberHolder, item: Item): number {
  return item.kind === 'tech' || item.kind === 'socialpolicy'
    ? uniqueNumber(secret, numberedAs(holder), item.itemNumber)
    : item.itemNumber
}

/** `item number #N`, for a card named or hidden in the rest of the line. */
export function itemNumberText(secret: string, holder: NumberHolder, item: Item): string {
  return `item number #${loggedItemNumber(secret, holder, item)}`
}

/** `item number #N` or `item numbers #A, #B`, for cards hidden in the rest of the line. */
export function itemNumbersText(secret: string, holder: NumberHolder, items: readonly Item[]): string {
  const numbers = items.map((item) => `#${loggedItemNumber(secret, holder, item)}`).join(', ')
  return `item number${items.length === 1 ? '' : 's'} ${numbers}`
}

/** A card named in full with its number, for the owner's private log and for open information. */
export function numberedItemName(secret: string, holder: NumberHolder, item: Item): string {
  return `${itemName(item)} ${itemNumberText(secret, holder, item)}`
}

function uniqueNumber(secret: string, username: string, itemNumber: number): number {
  const index = Math.max(0, itemNumber - 1)
  const block = Math.floor(index / BLOCK)
  let place = index % BLOCK
  do place = feistel(secret, username, block, place)
  while (place >= BLOCK)
  return block * BLOCK + place + 1
}

/**
 * A fallback key for a game created without one, for tests. It is a hash of the
 * seed under its own prefix, so it is as guessable as the seed and is never equal
 * to an id that `nextId` hands out (an earlier version used `nextId` itself and
 * the first log entry id was then the key). The server always passes a random key.
 */
export function deriveLogSecret(seed: number, gameId: string): string {
  return `derived-${keyedHash(`logSecret|${seed}|${gameId}`).toString(16)}`
}

/** cyrb53: a 53-bit string hash. Not cryptographic; the secret is what protects. */
export function keyedHash(text: string): number {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

/** How a public line may name an item, and which number it may carry. */
export interface PublicItemSubject {
  readonly name: string
  readonly itemNumber: number
}

/**
 * The item as a line everyone can read may name it, when that line is about an
 * earlier log entry of type `logType`: an undo request, a vote, the result of
 * an undo. It gives away no more than the original entry's public line did.
 * A hidden tech or social policy stays hidden and carries the per-player number
 * (the plain one is the catalogue number, which anyone can look up). Draws show
 * the type only. Discards and reveals are public already, and so is a
 * tech the player has revealed.
 *
 * `owner` is whoever the original entry belongs to, and `secret` is the
 * game's `logSecret`. With no `logType`, the item's own `hidden` flag decides.
 */
export function publicItemSubject(
  logType: LogType | null,
  owner: NumberHolder,
  item: Item,
  secret: string,
): PublicItemSubject {
  const publicAlready =
    logType === 'DISCARD' ||
    logType === 'REVEAL' ||
    (logType === 'REMOVED_TECH' && !item.hidden) ||
    (logType === null && !item.hidden)
  const itemNumber =
    item.kind === 'tech' || item.kind === 'socialpolicy'
      ? uniqueNumber(secret, numberedAs(owner), item.itemNumber)
      : item.itemNumber
  if (publicAlready) return { name: revealAll(item), itemNumber }
  if (item.kind === 'tech') return { name: 'a hidden technology', itemNumber }
  if (item.kind === 'socialpolicy') return { name: 'a hidden social policy', itemNumber }
  return { name: revealPublic(item), itemNumber }
}

/**
 * The undo request for an earlier entry of type `original`. The requester sees
 * the whole item when it is theirs (`requesterIsOwner`), everyone else the
 * subject of `publicItemSubject`. Anyone in the game may ask for an undo, so a
 * requester who is not the owner must not learn what the item is.
 */
export function createUndoRequestTexts(
  username: string,
  original: LogType | null,
  item: Item,
  owner: NumberHolder,
  requesterIsOwner: boolean,
  secret: string,
): LogTexts {
  const subject = publicItemSubject(original, owner, item, secret)
  const suffix = `. Item number #${subject.itemNumber}`
  const privateName = requesterIsOwner ? revealAll(item) : subject.name
  return {
    privateLog: `${username} has requested undo of ${DELIM}${privateName}${suffix}`,
    publicLog: `${username} has requested undo of ${DELIM}${subject.name}${suffix}`,
  }
}

/** Java's `String.hashCode()`, as a 32-bit integer. */
export function javaStringHashCode(text: string): number {
  let hash = 0
  for (let i = 0; i < text.length; i++) {
    hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0
  }
  return hash
}

export interface LogTexts {
  readonly privateLog: string
  readonly publicLog: string
}

/**
 * Java: `GameLog.createAndSetLog(LogType, int)`.
 *
 * Note which types hide their contents publicly: SOCIAL_POLICY, TECH and
 * REMOVED_TECH. The rest reveal `revealPublic()`, which for most types is just
 * the class name.
 */
export function createLogTexts(
  logType: LogType,
  username: string,
  item: Item | null,
  itemNumber: number,
  secret: string,
  turnNumber?: number,
  /** The name the per-player number is keyed on, when it is not `username`: see `NumberHolder`. */
  numberName: string = username,
): LogTexts {
  const itemNumberText = `. Item number #${itemNumber}`
  const uniqueText = uniqueItemNumber(secret, numberName, itemNumber)
  const all = item === null ? '' : revealAll(item)
  const pub = item === null ? '' : revealPublic(item)

  switch (logType) {
    case 'ITEM':
      return {
        privateLog: `${username} drew ${DELIM}${all}${itemNumberText}`,
        publicLog: `${username} drew ${DELIM}${pub}${itemNumberText}`,
      }
    case 'BATTLE':
      return {
        privateLog: `${username} plays ${DELIM}${all}`,
        publicLog: `${username} reveals ${DELIM}${pub}`,
      }
    case 'TRADE_BETWEEN_PLAYERS': {
      const suffix =
        item !== null && (item.kind === 'tech' || item.kind === 'socialpolicy')
          ? uniqueText
          : itemNumberText
      return {
        privateLog: `${username} has received ${DELIM}${all}${suffix}`,
        publicLog: `${username} has received ${DELIM}${pub}${suffix}`,
      }
    }
    case 'SOCIAL_POLICY':
      return {
        privateLog: `${username} has chosen ${DELIM}${all}${uniqueText}`,
        publicLog: `${username} has chosen a hidden social policy${uniqueText}`,
      }
    case 'TECH':
      return {
        privateLog: `${username} has researched ${DELIM}${all}${uniqueText}`,
        publicLog: `${username} has researched a hidden technology${uniqueText}`,
      }
    // A tech the player has already revealed is public, so its removal names it.
    // The unique number is the same one the TECH and REVEAL lines carry, which
    // is how a removal is tied back to the card.
    case 'REMOVED_TECH':
      return {
        privateLog: `${username} has removed ${DELIM}${all}${uniqueText}`,
        publicLog:
          item !== null && item.kind === 'tech' && !item.hidden
            ? `${username} has removed ${DELIM}${all}${uniqueText}`
            : `${username} has removed a hidden technology${uniqueText}`,
      }
    case 'REMOVED_SOCIAL_POLICY':
      return {
        privateLog: `${username} has removed ${DELIM}${all}${uniqueText}`,
        publicLog: `${username} has removed a hidden social policy${uniqueText}`,
      }
    // Java: DISCARD reveals everything publicly too — the card is out of play
    case 'DISCARD':
      return {
        privateLog: `${username} has discarded ${DELIM}${all}${itemNumberText}`,
        publicLog: `${username} has discarded ${DELIM}${all}${itemNumberText}`,
      }
    case 'REVEAL': {
      const suffix =
        item !== null && (item.kind === 'tech' || item.kind === 'socialpolicy')
          ? uniqueText
          : itemNumberText
      const text = `${username} has revealed ${DELIM}${all}${suffix}`
      return { privateLog: text, publicLog: text }
    }
    // The undo request has its own writer, `appendUndoRequestLog`, which knows
    // what the undone entry was. Without that, be careful.
    case 'UNDO': {
      if (item !== null) return createUndoRequestTexts(username, null, item, { username, numberName }, true, secret)
      const text = `${username} has requested undo of ${DELIM}${itemNumberText}`
      return { privateLog: text, publicLog: text }
    }
    case 'SOT':
      return phase(username, 'start of turn', turnNumber)
    case 'SETUP':
      return phase(username, 'setup', turnNumber)
    case 'TRADE':
      return phase(username, 'trade', turnNumber)
    case 'CM':
      return phase(username, 'city management', turnNumber)
    case 'MOVEMENT':
      return phase(username, 'movement', turnNumber)
    case 'RESEARCH':
      return phase(username, 'research', turnNumber)
    // Java set no text for these in createAndSetLog
    case 'SHUFFLE':
    case 'WITHDRAW':
    case 'JOIN':
    case 'VOTE':
      return { privateLog: '', publicLog: '' }
  }
}

function phase(username: string, name: string, turnNumber?: number): LogTexts {
  const prefix = turnNumber === undefined ? '' : `Turn ${turnNumber} - `
  const text = `${prefix}${username} has updated ${name} phase`
  return { privateLog: text, publicLog: text }
}

// ---------------------------------------------------------------------------
// Loggskriving
// ---------------------------------------------------------------------------

interface AppendOptions {
  readonly username: string
  readonly logType?: LogType
  readonly privateLog?: string
  readonly publicLog?: string
  readonly item?: Item
  readonly playerId?: string
  /** ISO timestamp, supplied by the caller since the engine stays pure. */
  readonly createdAt?: string | null
  /** Marks the line as the report of an assisted action, see `GameLogEntry`. */
  readonly assistedActionId?: string
}

/** Appends one log entry and returns the new state. */
export function appendLog(state: GameState, options: AppendOptions): GameState {
  const [id, rng] = nextId(state.rng)
  const entry: GameLogEntry = {
    id,
    username: options.username,
    logType: options.logType ?? null,
    privateLog: options.privateLog ?? '',
    publicLog: options.publicLog ?? '',
    item: options.item ?? null,
    playerId: options.playerId ?? null,
    undo: null,
    createdAt: options.createdAt ?? null,
    ...(options.assistedActionId === undefined ? {} : { assistedActionId: options.assistedActionId }),
  }
  return { ...state, rng, log: [...state.log, entry] }
}

/**
 * Java: `GameLogAction.createUndoLog` — logged as coming from "System".
 *
 * `message` is what everyone reads. When the owner of the item may read more
 * than that, `owner` carries their id and the full wording, and only they see it.
 */
export function appendUndoLog(
  state: GameState,
  message: string,
  itemNumber: number,
  owner?: { readonly playerId: string; readonly message: string },
): GameState {
  const text = `System: ${message}. Item number #${itemNumber}`
  return appendLog(state, {
    username: 'System',
    ...(owner === undefined ? {} : { playerId: owner.playerId }),
    privateLog: owner === undefined ? text : `System: ${owner.message}. Item number #${itemNumber}`,
    publicLog: text,
  })
}

/**
 * The start of an undo vote for an earlier entry of type `original`, which
 * belongs to `ownerUsername`. Java used the item's full text for everyone.
 */
export function appendUndoRequestLog(
  state: GameState,
  username: string,
  playerId: string,
  item: Item,
  original: LogType | null,
  ownerUsername: string,
  requesterIsOwner: boolean,
): GameState {
  const texts = createUndoRequestTexts(
    username,
    original,
    item,
    numberHolderOf(state, null, ownerUsername),
    requesterIsOwner,
    state.logSecret,
  )
  // The item rides along only for its owner: the requester's own entry is
  // returned to them in full, so a non-owner must not get it.
  return appendLog(state, {
    username,
    logType: 'UNDO',
    ...(requesterIsOwner ? { item } : {}),
    playerId,
    ...texts,
  })
}

/**
 * Java: `GameLogAction.createGameLog(Draw, pbfId, username, vote)` — logglinjen
 * for a cast undo vote. `itemPublicName` and `itemNumber` come from
 * `publicItemSubject`, so a hidden tech or social policy stays hidden.
 */
export function appendVoteLog(
  state: GameState,
  username: string,
  playerId: string,
  itemPublicName: string,
  itemNumber: number,
  vote: boolean,
): GameState {
  return appendLog(state, {
    username,
    playerId,
    logType: 'VOTE',
    publicLog: `${username} has voted ${vote ? 'yes' : 'no'} to undo ${itemPublicName} with item number ${itemNumber}`,
  })
}

/**
 * The undo request for an assisted action, which has no item. `subject` is the
 * public description of the action ("Chivalry used by cash1981"), so the line
 * says no more than the action's own line did.
 */
export function appendAssistedUndoRequestLog(
  state: GameState,
  username: string,
  playerId: string,
  subject: string,
): GameState {
  const text = `${username} has requested undo of ${subject}`
  return appendLog(state, {
    username,
    logType: 'UNDO',
    playerId,
    privateLog: text,
    publicLog: text,
  })
}

/** The vote line for an assisted action, see {@link appendAssistedUndoRequestLog}. */
export function appendAssistedVoteLog(
  state: GameState,
  username: string,
  playerId: string,
  subject: string,
  vote: boolean,
): GameState {
  return appendLog(state, {
    username,
    playerId,
    logType: 'VOTE',
    publicLog: `${username} has voted ${vote ? 'yes' : 'no'} to undo ${subject}`,
  })
}

/** Java: `GameLogAction.createGameLog(Draw, LogType)`. */
export function appendItemLog(
  state: GameState,
  logType: LogType,
  username: string,
  playerId: string,
  item: Item,
): GameState {
  const { numberName } = numberHolderOf(state, playerId, username)
  const texts = createLogTexts(logType, username, item, item.itemNumber, state.logSecret, undefined, numberName)
  return appendLog(state, { username, logType, item, playerId, ...texts })
}

/**
 * The random Great Person discard (`discardRandomGreatPerson`), which has no
 * Java counterpart. It keeps the `DISCARD` log type so undo still returns the
 * card to hand, but says "randomly" the way the loot lines do — the human asked
 * for that wording.
 */
export function appendRandomDiscardLog(
  state: GameState,
  username: string,
  playerId: string,
  item: Item,
): GameState {
  const text = `${username} has randomly discarded ${DELIM}${revealAll(item)}. Item number #${item.itemNumber}`
  return appendLog(state, {
    username,
    logType: 'DISCARD',
    item,
    playerId,
    privateLog: text,
    publicLog: text,
  })
}

/** Java: `GameLogAction.createCommonPublicLog` — prefixes the username. */
export function appendPublicLog(
  state: GameState,
  username: string,
  playerId: string,
  message: string,
): GameState {
  return appendLog(state, {
    username,
    playerId,
    publicLog: `${username} ${message}`,
    privateLog: '',
  })
}

/** Java: `GameLogAction.createCommonPrivateLog`. */
export function appendPrivateLog(
  state: GameState,
  username: string,
  playerId: string,
  message: string,
): GameState {
  return appendLog(state, {
    username,
    playerId,
    privateLog: `${username} ${message}`,
    publicLog: '',
  })
}

/** Java: `GameLogAction.createCommonPrivatePublicLog`. */
export function appendPrivatePublicLog(
  state: GameState,
  username: string,
  playerId: string,
  message: string,
): GameState {
  return appendLog(state, {
    username,
    playerId,
    privateLog: `${username} ${message}`,
    publicLog: `${username} ${message}`,
  })
}

/** Java: `DrawAction.logShuffle` — logged as coming from "System". */
export function appendShuffleLog(state: GameState, sheetLabel: string): GameState {
  return appendLog(state, {
    username: 'System',
    logType: 'SHUFFLE',
    publicLog: `${sheetLabel} reshuffled and put back in the deck`,
  })
}

/** Java: `BaseAction.createInfoLog`. */
export function appendInfoLog(state: GameState, message: string): GameState {
  return appendLog(state, { username: 'System', publicLog: `System: ${message}` })
}
