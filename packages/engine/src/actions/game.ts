/**
 * Port of the game part of `no.asgari.civilization.server.action.GameAction`.
 *
 * Deliberately not ported here:
 *
 * - `createNewGame` — lives in `create-game.ts`, ported from `PBFTestAction`
 * - `addMapLink` / `addAssetLink` — pointed at a Google Presentation and
 *   Spreadsheet in an iframe, which are going away
 * - `chat` / `getChat` / `getPublicChat` — messages without game rules, so they
 *   belong in the server package
 * - highscores, tournaments, `sendMailToAll`, `deleteGame`, email settings —
 *   these query across games or are infrastructure
 * - DTO mapping (`mapGameDTO`, `createPbfDTO`) — replaced by `toPlayerView`
 */

import { settleKills } from '../great-person-kill.js'
import type { EngineError } from '../errors.js'
import type { Item } from '../item.js'
import { DEFAULT_GOVERNMENT } from '../government.js'
import { compareItems, isUnit } from '../item.js'
import { appendInfoLog, appendPrivatePublicLog, appendPublicLog } from '../log.js'
import { shuffle } from '../random.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import type { GameState, Playerhand } from '../state.js'
import { DEFAULT_PLAYER_STATS, withdrawnSeatLocksColor } from '../state.js'
import { dealStartingCivs } from './draw.js'
import { startMissingTurns } from './new-turn.js'
import { BOARD_SYSTEM_ACTOR, movePieceUnchecked, placeStartMarker, rotatePieceUnchecked } from './board.js'
import { civTileAssetId, startingCorner } from '../board.js'
import { gameHasStarted } from '../turn.js'
import {
  PLAYER_COLORS,
  findPlayer,
  findPlayerByUsername,
  hasUserAccess,
} from '../state.js'

type ActionResult = Result<GameState, EngineError>

export interface JoinGameInput {
  readonly playerId: string
  readonly username: string
  readonly email?: string
  readonly color?: string
  /** Java: `createNewGame` finished with `joinGame(..., gameCreator = true)`. */
  readonly gameCreator?: boolean
  /** ISO time of the join, which a live game's ready check counts from. */
  readonly at?: string
}

/**
 * Java: `GameAction.joinGame`.
 *
 * If someone has withdrawn, the new player takes over their hand and all their
 * log entries are rewritten to the new username. Otherwise a fresh hand is
 * created with the next free colour.
 */
export function joinGame(state: GameState, input: JoinGameInput): ActionResult {
  if (state.numOfPlayers === state.players.length) {
    return err({ kind: 'GAME_IS_FULL', numOfPlayers: state.numOfPlayers })
  }
  if (state.players.some((player) => player.playerId === input.playerId)) {
    return err({ kind: 'ALREADY_JOINED', playerId: input.playerId })
  }
  if (state.refusedPlayerIds?.includes(input.playerId) === true) {
    return err({ kind: 'LIVE_REFUSED', reason: 'The host of this table has refused you a seat.' })
  }
  // A private game (issue #348) seats only the people the creator invited.
  if (state.invitedPlayerIds !== undefined && !state.invitedPlayerIds.includes(input.playerId)) {
    return err({ kind: 'NOT_INVITED', playerId: input.playerId })
  }

  if (input.color !== undefined && !PLAYER_COLORS.some((color) => color === input.color)) {
    return err({ kind: 'INVALID_PLAYER_COLOR', color: input.color })
  }

  const withdrawn = state.withdrawnPlayers[0]

  let next: GameState
  let joined: Playerhand

  if (withdrawn !== undefined) {
    let color = withdrawn.color
    if (withdrawnSeatLocksColor(state, withdrawn)) {
      if (input.color !== undefined && input.color !== withdrawn.color) {
        return err({ kind: 'WITHDRAWN_PLAYER_COLOR_MISMATCH', color: withdrawn.color })
      }
    } else {
      const fallback =
        withdrawn.color !== null && !state.players.some((player) => player.color === withdrawn.color)
          ? withdrawn.color
          : nextAvailableColor(state)
      const chosen = input.color ?? fallback
      if (chosen === undefined) return err({ kind: 'NO_COLOR_AVAILABLE' })
      if (state.players.some((player) => player.color === chosen)) {
        return err({ kind: 'PLAYER_COLOR_TAKEN', color: chosen })
      }
      color = chosen
    }
    // Java: takes over the hand and rewrites log entries to the new username
    // (and numbers the newcomer's cards under their own name, not an earlier name of the one who left)
    const { numberName: _leftBehind, ...hand } = withdrawn
    joined = {
      ...hand,
      color,
      gameCreator: false,
      // The private note stays with the player who wrote it; the newcomer takes over the cards, not the notes.
      gamenote: null,
      playerId: input.playerId,
      username: input.username,
      email: input.email ?? null,
    }
    next = {
      ...state,
      withdrawnPlayers: state.withdrawnPlayers.slice(1),
      log: state.log.map((entry) =>
        entry.username === withdrawn.username
          ? { ...entry, username: input.username }
          : entry,
      ),
    }
  } else {
    const color = input.color ?? nextAvailableColor(state)
    if (color === undefined) return err({ kind: 'NO_COLOR_AVAILABLE' })
    if (state.players.some((player) => player.color === color)) {
      return err({ kind: 'PLAYER_COLOR_TAKEN', color })
    }

    joined = {
      playerId: input.playerId,
      username: input.username,
      email: input.email ?? null,
      color,
      playernumber: 0,
      gameCreator: input.gameCreator ?? false,
      yourTurn: false,
      civilization: null,
      items: [],
      techsChosen: [],
      pyramidPlacements: [],
      barbarians: [],
      battlehand: [],
      socialPolicies: [],
      playerTurns: [],
      gamenote: null,
      stats: DEFAULT_PLAYER_STATS,
      government: DEFAULT_GOVERNMENT,
      pendingRewards: [],
      techGrants: [],
      techRevealTurns: {},
      researchTurns: {},
      archimedesCulture: {},
      wonderDiscount: 0,
      freeAdvances: 0,
      freeAdvancesTurn: 0,
      hensonWounds: 0,
      curieSubstitute: null,
    }
    next = state
  }

  next = { ...next, players: [...next.players, joined] }
  next = appendInfoLog(
    next,
    `${joined.username} joined the game and is playing color ${joined.color}`,
  )

  // A live game waits for everybody to confirm instead of starting on the last seat (issue #473)
  return ok(next.live === true ? openReadyCheck(next, input.at) : startIfAllPlayers(next))
}

/** How long a full live table has to confirm before the silent players lose their seats. */
export const LIVE_READY_SECONDS = 60

/** Starts the ready check of a live game whose last seat was just taken. */
function openReadyCheck(state: GameState, at: string | undefined): GameState {
  if (gameHasStarted(state) || state.players.length !== state.numOfPlayers) return state
  const deadline = at === undefined ? null : new Date(Date.parse(at) + LIVE_READY_SECONDS * 1000).toISOString()
  return appendInfoLog(
    { ...state, readyCheck: { deadline, readyPlayerIds: [] } },
    'Every seat is taken. Waiting for everybody to be ready',
  )
}

/**
 * Java: `chooseColorForPlayer` used `Sets.difference` and took the first
 * element of a HashSet, so in unspecified order. Here the order in
 * `PLAYER_COLORS` is followed, so the same game gives the same colours.
 */
export function nextAvailableColor(state: GameState): string | undefined {
  const taken = new Set(state.players.map((player) => player.color))
  return PLAYER_COLORS.find((color) => !taken.has(color))
}

/**
 * Java: `GameAction.startIfAllPlayers`.
 *
 * When the last seat is filled the players are shuffled, the first one takes
 * the turn, everyone gets a player number and civ cards to choose from. If
 * someone already has the turn the game is under way and nothing happens.
 */
export function startIfAllPlayers(state: GameState): GameState {
  if (state.players.some((player) => player.yourTurn)) return state
  if (state.numOfPlayers !== state.players.length) return state

  const [shuffled, rng] = shuffle(state.players, state.rng)
  const players = shuffled.map((player, index) => ({
    ...player,
    playernumber: index + 1,
    yourTurn: index === 0,
  }))

  let next: GameState = seatCivilizationTiles({ ...state, players, rng })
  next = appendInfoLog(next, 'Game has now started. Good luck, and have fun!')
  next = giveFirstPlayerTheStartMarker(next, players[0])

  const order = players
    .map((player, index) => `${ORDINAL_NAMES[index] ?? ''} player is ${player.username}. `)
    .join('')
  const ordered = appendInfoLog(next, order)
  // Against the computer the person may first say which civilizations to play (`chooseCivilizations` deals then)
  return ordered.civChoiceOpen === true ? ordered : dealStartingCivs(ordered)
}

/**
 * Turn 1 is never started by `startMissingTurns` (it begins after the baseline), so nothing
 * else puts the start player marker on the board: the first player gets it here, in their
 * area, and is recorded as the turn 1 starter. Later turns rotate it from there.
 */
function giveFirstPlayerTheStartMarker(state: GameState, first: Playerhand | undefined): GameState {
  if (first === undefined) return state
  const placed = placeStartMarker(state, first, BOARD_SYSTEM_ACTOR, undefined)
  return {
    ...placed,
    startPlayerId: first.playerId,
    turnStarters: { ...placed.turnStarters, 1: first.username },
  }
}

/**
 * A civilization can be revealed before the game starts, while every player is
 * still numbered 0 and so is laid out in the first corner. Starting numbers the
 * seats, so those tiles are moved to the corner of the seat their owner got;
 * otherwise two tiles share a corner and one hides the other.
 */
function seatCivilizationTiles(state: GameState): GameState {
  let next = state
  for (const player of state.players) {
    if (player.civilization === null) continue
    const assetId = civTileAssetId(player.civilization.name)
    const tile = next.board.pieces.find(
      (piece) =>
        piece.category === 'civtile' && piece.assetId === assetId && piece.placedBy === player.playerId,
    )
    if (tile === undefined) continue

    const corner = startingCorner(next.board, player.playernumber)
    if (tile.x === corner.x && tile.y === corner.y && tile.rotation === corner.rotation) continue
    const moved = movePieceUnchecked(next, {
      playerId: BOARD_SYSTEM_ACTOR,
      pieceId: tile.id,
      x: corner.x,
      y: corner.y,
    })
    if (moved !== undefined) next = moved
    if (tile.rotation !== corner.rotation) {
      next =
        rotatePieceUnchecked(next, {
          playerId: BOARD_SYSTEM_ACTOR,
          pieceId: tile.id,
          rotation: corner.rotation,
        }) ?? next
    }
  }
  return next
}

/** Java: `getNameForPlayerNumber`. */
const ORDINAL_NAMES = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'] as const

/**
 * Java: `GameAction.withdrawFromGame`.
 *
 * If the one withdrawing is the game creator, the role passes to a random
 * other player. If there is nobody else, the game has to be ended instead.
 */
export function withdrawFromGame(
  state: GameState,
  playerId: string,
  /** What the log says the player did; a host taking the seat back is not the player withdrawing. */
  note = 'withdrew from game',
): ActionResult {
  if (!hasUserAccess(state, playerId)) return err({ kind: 'NO_ACCESS', playerId })
  // Leaving would drop the player from the standings, so it waits for a rule that records it as a loss (issue #473)
  // Refused for a finished one too: leaving it would take the result out of the standings
  if (state.live === true && gameHasStarted(state)) {
    return err({ kind: 'LIVE_REFUSED', reason: 'You cannot leave a live game that has started.' })
  }

  // The computer cannot take over as creator, and nobody can take the seat
  if (state.vsComputer === true) return err({ kind: 'GAME_CREATOR_MUST_END_GAME', playerId })

  const player = findPlayer(state, playerId) as Playerhand
  let next = state

  if (player.gameCreator) {
    const others = state.players.filter(
      (candidate) => candidate.username !== player.username,
    )
    const [candidates] = shuffle(others, state.rng)
    const successor = candidates[0]
    if (successor === undefined) {
      return err({ kind: 'GAME_CREATOR_MUST_END_GAME', playerId })
    }

    next = {
      ...next,
      players: next.players.map((candidate) =>
        candidate.playerId === successor.playerId
          ? { ...candidate, gameCreator: true }
          : candidate,
      ),
    }
    next = appendPrivatePublicLog(
      next,
      successor.username,
      successor.playerId,
      'Is now game creator',
    )
  }

  next = {
    ...next,
    players: next.players.filter((candidate) => candidate.playerId !== playerId),
    withdrawnPlayers: [...next.withdrawnPlayers, { ...player, gameCreator: false }],
  }

  // A table that is no longer full has nothing to confirm
  if (next.readyCheck != null) next = { ...next, readyCheck: null }

  // The player may have been the one holding the turn back; the turn then rolls over. A Great Person kill that only
  // waited for them is carried out.
  next = settleKills(next)
  return ok(startMissingTurns(appendPublicLog(next, player.username, playerId, note), undefined, undefined))
}

export interface EndGameInput {
  readonly playerId: string
  readonly username: string
  /** The winner's username. Left out when the game ends without one. */
  readonly winner?: string
  /** Set by the caller from the account's role. A name, "admin" included, gives no rights. */
  readonly admin?: boolean
}

/**
 * Java: `GameAction.endGame`.
 *
 * Only the game creator, or an admin, can end a game.
 * Java's last log line asking for donations to playciv.com is not ported.
 */
export function endGame(state: GameState, input: EndGameInput): ActionResult {
  if (input.admin !== true) {
    const player = findPlayer(state, input.playerId)
    if (player === undefined) {
      return err({ kind: 'PLAYER_NOT_FOUND', playerId: input.playerId })
    }
    if (!player.gameCreator) {
      return err({ kind: 'ONLY_GAME_CREATOR_CAN_END_GAME', playerId: input.playerId })
    }
  }

  // Nobody ends a started live game alone, the creator included; only an admin who is not playing may (issue #473)
  if (state.live === true) {
    const outsideAdmin = input.admin === true && findPlayer(state, input.playerId) === undefined
    if (gameHasStarted(state) && !outsideAdmin) {
      return err({ kind: 'LIVE_REFUSED', reason: 'A live game that has started ends when every player agrees to it.' })
    }
    if (!gameHasStarted(state) && input.winner !== undefined && input.winner !== '') {
      return err({ kind: 'LIVE_REFUSED', reason: 'A game that has not started has no winner.' })
    }
  }

  let next = state
  let winner = state.winner

  if (input.winner !== undefined && input.winner !== '') {
    if (findPlayerByUsername(state, input.winner) === undefined) {
      return err({ kind: 'PLAYER_NOT_FOUND', playerId: input.winner })
    }
    next = appendInfoLog(next, `${input.winner} won the game! Congratulations!`)
    winner = input.winner
  }

  next = { ...next, active: false, winner }
  if (next.live === true) next = { ...next, readyCheck: null, endVote: null, kick: null }
  // A newly named winner replaces the outcome of a kick or a leave
  if (input.winner !== undefined && input.winner !== '') {
    const { winners: _winners, forfeit: _forfeit, ...rest } = next
    void _winners, void _forfeit
    next = rest
  }
  return ok(appendInfoLog(next, `${input.username} Ended this game`))
}

/**
 * Java: `GameAction.getAllRevealedItems` — discarded items plus everything the players
 * has revealed. This is what the spreadsheet in the iframe used to show.
 */
export function allRevealedItems(state: GameState): readonly Item[] {
  const discarded = [...state.discardedItems].sort(compareItems)
  const revealed = state.players
    .flatMap((player) => player.items)
    .filter((item) => !item.hidden)
    .sort(compareItems)

  return [...discarded, ...revealed]
}

/**
 * One row of the "Revealed and Discarded Items" panel (issue #51). A public
 * item, who owns/revealed it, and whether it was revealed, discarded, or both.
 */
export interface RevealedEntry {
  readonly item: Item
  /**
   * Java: `Item.ownerId` — the revealing/owning player, kept even once
   * discarded. Today this is seeded `null` only for a discarded barbarian
   * unit (`discardBarbarians` deliberately clears `ownerId`, matching Java);
   * `username` below reads `'Barbarians'` for that case rather than inventing
   * a player. Not an absolute invariant — the log-enrichment step a few lines
   * down can still backfill a real `playerId` onto such a row from an
   * unrelated `REVEAL`/`DISCARD` entry sharing the same `itemNumber` (e.g. a
   * discard, reshuffle, and later barbarian re-draw of the same slot) —
   * pre-existing behaviour, unchanged here.
   */
  readonly playerId: string | null
  readonly username: string | null
  readonly revealed: boolean
  readonly discarded: boolean
  /** Newest matching log timestamp, used to order the feed newest first. */
  readonly createdAt: string | null
}

/**
 * The chronological feed behind the Revealed and Discarded Items panel.
 *
 * The public set starts with what `allRevealedItems` shows — discarded items and
 * non-hidden hand items — so hidden hands and hidden techs never appear. A public
 * `DISCARD` log row is also kept even after a reshuffle returns the card to the
 * deck or someone draws it hidden again: the discard itself was public, and a
 * history of it does not reveal where the card is now. Revealed cards that later
 * leave the public set without a discard still vanish, as before.
 *
 * Rows are keyed by `itemNumber`, so an item revealed and later discarded is one
 * row carrying both `revealed` and `discarded`. Newest first; rows with no known
 * timestamp sort last, keeping their relative order.
 */
export function revealedFeed(state: GameState): readonly RevealedEntry[] {
  const nameOf = (playerId: string | null): string | null => {
    if (playerId === null) return null
    const player =
      findPlayer(state, playerId) ??
      state.withdrawnPlayers.find((withdrawn) => withdrawn.playerId === playerId)
    return player?.username ?? null
  }

  // A discarded unit with no owner is, today, only ever a barbarian
  // (`discardBarbarians` deliberately clears `ownerId`, matching Java) — a
  // generic label, not the player who happened to be controlling them, since
  // barbarians are not actually owned by anyone. Any other unowned item (none
  // exist today) keeps showing no attribution at all, same as before.
  const displayName = (row: Pick<Row, 'item' | 'playerId'>): string | null =>
    row.playerId === null && isUnit(row.item) ? 'Barbarians' : nameOf(row.playerId)

  interface Row {
    item: Item
    playerId: string | null
    revealed: boolean
    discarded: boolean
    createdAt: string | null
    /** Log index of the newest contributing entry; -1 when the log names none. */
    logOrder: number
  }

  // Seed from the current public set: discarded items and non-hidden hand items.
  const rows = new Map<number, Row>()

  for (const item of state.discardedItems) {
    rows.set(item.itemNumber, {
      item,
      playerId: item.ownerId,
      revealed: false,
      discarded: true,
      createdAt: null,
      logOrder: -1,
    })
  }

  for (const player of state.players) {
    for (const item of player.items) {
      if (item.hidden) continue
      const existing = rows.get(item.itemNumber)
      if (existing === undefined) {
        rows.set(item.itemNumber, {
          item,
          playerId: item.ownerId ?? player.playerId,
          revealed: true,
          discarded: false,
          createdAt: null,
          logOrder: -1,
        })
      } else {
        existing.revealed = true
      }
    }
  }

  // Assisted card play discards without a DISCARD item log: the play line is
  // the public record. Keep that discard in the history even after a reshuffle
  // or hidden redraw, like a DISCARD entry.
  const itemById = (id: string): Item | undefined =>
    state.items.find((item) => item.id === id) ??
    state.discardedItems.find((item) => item.id === id) ??
    state.players.flatMap((player) => player.items).find((item) => item.id === id)

  // A record from before the discards were kept (`effect.discarded`) names its cards by where they are now. A card
  // that has left the pile may have been renumbered since, so only one still in the pile is named.
  const inPile = (item: Item): boolean => state.discardedItems.some((candidate) => candidate.id === item.id)
  const advanceOf = (record: (typeof state.assistedActions)[number]): { readonly drawn: readonly string[] } | undefined => {
    if (record.effect.kind === 'cultureAdvance' || record.effect.kind === 'relicGreatPerson' || record.effect.kind === 'philosophy' || record.effect.kind === 'setupGreatPerson') return record.effect
    if ('advance' in record.effect && record.effect.advance !== undefined && record.effect.advance !== null) {
      return record.effect.advance
    }
    return undefined
  }

  const newer = (a: string | null, b: string | null): string | null => {
    if (a === null) return b
    if (b === null) return a
    return a.localeCompare(b) >= 0 ? a : b
  }

  const rememberDiscard = (
    item: Item,
    record: (typeof state.assistedActions)[number],
    revealed: boolean,
    by: string = record.playerId,
  ): void => {
    const logOrder = state.log.findIndex((entry) => entry.id === record.logId)
    const existing = rows.get(item.itemNumber)
    if (existing !== undefined) {
      existing.discarded = true
      existing.revealed = existing.revealed || revealed
      if (existing.playerId === null) existing.playerId = by
      // The card is already in the public set (normally the discard pile), but
      // its row has no chronology yet. The play line is when it entered the
      // feed, so the newest-first order must use it rather than leaving the card
      // at the bottom of the history.
      existing.createdAt = newer(existing.createdAt, record.at)
      existing.logOrder = Math.max(existing.logOrder, logOrder)
      return
    }
    // The card may have been reshuffled and drawn hidden since. Its identity is
    // public from the discard line, but its current holder and visibility are not.
    rows.set(item.itemNumber, {
      item: { ...item, ownerId: by, hidden: true },
      playerId: by,
      revealed,
      discarded: true,
      createdAt: record.at,
      logOrder,
    })
  }

  for (const record of state.assistedActions) {
    if (record.status !== 'applied') continue
    const effect = record.effect
    // A Great Person card lost to a Defection is the struck player's discard, not the card player's
    if (effect.kind === 'playCard' && effect.defection?.card !== undefined) {
      rememberDiscard(effect.defection.card, record, !effect.defection.card.hidden, effect.defection.ownerId)
    }
    if (effect.kind === 'playCard' && effect.discarded) {
      rememberDiscard(effect.item, record, !effect.item.hidden)
      continue
    }
    if (effect.kind !== 'chooseReward' || effect.itemId === null) continue
    // The advance's public line names the cards not kept. The kept card is the
    // one record.effect.itemId; every other candidate was discarded.
    const origin = state.assistedActions.find(
      (candidate) => candidate.id === effect.rewardId || effect.rewardId.startsWith(`${candidate.id}:`),
    )
    if (origin === undefined || origin.status === 'undone') continue
    if (effect.discarded !== undefined) {
      for (const item of effect.discarded) rememberDiscard(item, record, false)
      continue
    }
    const advance = advanceOf(origin)
    if (advance === undefined) continue
    for (const id of advance.drawn) {
      if (id === effect.itemId) continue
      const item = itemById(id)
      if (item !== undefined && inPile(item)) rememberDiscard(item, record, false)
    }
  }

  // Enrich already-public rows from the log: chronology, revealing player, and
  // whether a discarded item was revealed first. A public DISCARD entry also
  // keeps its row after a reshuffle or hidden redraw; the discard was public,
  // so the history does not reveal where the card is now.
  const revealedNumbers = new Set(
    state.log.flatMap((entry) =>
      entry.logType === 'REVEAL' && entry.item !== null ? [entry.item.itemNumber] : [],
    ),
  )

  state.log.forEach((entry, logIndex) => {
    if (entry.item === null) return
    // A drawn tile goes straight to the discard pile; its draw line dates the row.
    if (entry.logType === 'ITEM' && entry.item.kind === 'tile') {
      const tileRow = rows.get(entry.item.itemNumber)
      if (tileRow === undefined || !tileRow.discarded) return
      tileRow.createdAt = newer(tileRow.createdAt, entry.createdAt)
      tileRow.logOrder = Math.max(tileRow.logOrder, logIndex)
      return
    }
    if (entry.logType !== 'REVEAL' && entry.logType !== 'DISCARD') return
    let row = rows.get(entry.item.itemNumber)
    if (row === undefined) {
      if (entry.logType !== 'DISCARD' || entry.item.kind === 'tech' || entry.item.kind === 'socialpolicy') {
        return
      }
      row = {
        item: entry.item,
        playerId: entry.playerId,
        revealed: revealedNumbers.has(entry.item.itemNumber),
        discarded: true,
        createdAt: null,
        logOrder: -1,
      }
      rows.set(entry.item.itemNumber, row)
    }
    if (entry.logType === 'REVEAL') row.revealed = true
    if (entry.logType === 'DISCARD') row.discarded = true
    row.createdAt = newer(row.createdAt, entry.createdAt)
    row.logOrder = Math.max(row.logOrder, logIndex)
    if (row.playerId === null) row.playerId = entry.playerId
  })

  // Newest first: by timestamp, then by log position for entries stamped in the
  // same request (matching the public-log route), then by seed order (later
  // seed = more recently added to the public set) for rows the log never
  // named, so those still read newest-first rather than in insertion order
  // (issue #68).
  return [...rows.values()]
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        (b.row.createdAt ?? '').localeCompare(a.row.createdAt ?? '') ||
        b.row.logOrder - a.row.logOrder ||
        b.index - a.index,
    )
    .map(({ row }) => ({
      item: row.item,
      playerId: row.playerId,
      username: displayName(row),
      revealed: row.revealed,
      discarded: row.discarded,
      createdAt: row.createdAt,
    }))
}
