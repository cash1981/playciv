/**
 * Port of `no.asgari.civilization.server.action.DrawAction`.
 *
 * Everything is a pure function: `(state, action) => Result<GameState, EngineError>`.
 * Java mutated the pbf object and wrote to Mongo as it went; here new state is
 * returned, and errors are values rather than `WebApplicationException`.
 */

import {
  areaSlotRegion,
  firstFreeSlot,
  AREA_LABEL_HEIGHT,
  playerAreas,
  tileAssetIdForNumber,
  wonderAssetId,
  wondersArea,
} from '../board.js'
import type { Rotation } from '../board.js'
import { COMPUTER_PLAYER_ID } from '../computer/seat.js'
import type { EngineError } from '../errors.js'
import type { Item } from '../item.js'
import { isUnit, itemName, revealAll } from '../item.js'
import { deckWith } from '../item-number.js'
import { pendingChineseSaveCardIds } from '../killed-units.js'
import {
  appendInfoLog,
  appendItemLog,
  appendPrivatePublicLog,
  appendPublicLog,
  appendShuffleLog,
  itemNumberText,
} from '../log.js'
import { shuffle } from '../random.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'

import { cultureCardsHeld, cultureHandSizeOf, isCultureHandOver } from '../culture-hand.js'
import {
  anyGreatPersonMarkerLeft,
  greatPersonMarkerAssetId,
  greatPersonMarkerLabel,
  hasGreatPersonMarkerLeft,
} from '../great-person-effects.js'
import { placeUnchecked } from './board.js'
import { seedTileTokens } from './tile-tokens.js'
import type { SheetName } from '../sheet-name.js'
import { SHEET_LABEL, SHUFFLABLE_ITEMS, TECHS } from '../sheet-name.js'
import type { GameState, Playerhand } from '../state.js'
import { barbarianBattleKey, barbarianDiscardUndoBlock, findPlayer, usesTileChoice, withPlayer } from '../state.js'
import { turnHolder, turnStatus } from '../turn.js'
import { TOKEN_SHEET_NAMES, releaseLooseToken, releaseTokenOf } from '../zheng-he.js'

type DrawResult = Result<GameState, EngineError>

function requirePlayer(
  state: GameState,
  playerId: string,
): Result<Playerhand, EngineError> {
  const player = findPlayer(state, playerId)
  if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId })
  return ok(player)
}

/**
 * There is no baton, so "your turn" is `turnHolder`. Anyone else is refused with
 * `NOT_YOUR_TURN` unless the caller has been warned and confirmed
 * (`confirmedOutOfTurn`).
 */
function requireTurn(
  state: GameState,
  player: Playerhand,
  confirmedOutOfTurn: boolean | undefined,
): Result<Playerhand, EngineError> {
  if (turnHolder(state)?.playerId === player.playerId) return ok(player)
  if (confirmedOutOfTurn === true) return ok(player)
  return err({ kind: 'NOT_YOUR_TURN', playerId: player.playerId })
}

/** The culture decks: a card from one of them counts against the culture hand size. */
const CULTURE_SHEETS: ReadonlySet<SheetName> = new Set<SheetName>(['CULTURE_1', 'CULTURE_2', 'CULTURE_3'])

export interface DrawInput {
  readonly playerId: string
  readonly sheetName: SheetName
  /** The player was warned that it is not their turn and chose to draw anyway. */
  readonly confirmedOutOfTurn?: boolean
  /** The player was warned that the culture hand is over its size and chose to draw a culture card anyway. */
  readonly confirmedOverLimit?: boolean
  /** ISO timestamp for the marker a Great Person draw puts on the board. The engine itself stays pure. */
  readonly at?: string
  /**
   * A hut or village: the piece on the board the draw is from. It gives what lies under the piece (a token nobody has
   * looked under gives the top card) and the piece stays where it is. Without it the draw never gives an item under a
   * piece that is still on the board.
   */
  readonly fromPieceId?: string
}

/**
 * Java: `DrawAction.draw`.
 *
 * Takes the first item of the given type off the deck, puts it in the player's
 * hand, and logs it. If the deck has none of that type left it is reshuffled
 * from `discardedItems` and the draw is tried once more.
 */
export function draw(original: GameState, input: DrawInput): DrawResult {
  const tokenSheet = TOKEN_SHEET_NAMES.includes(input.sheetName)
  const from = tokenSheet && input.fromPieceId !== undefined ? releaseTokenOf(original, input.fromPieceId, input.sheetName) : undefined
  if (tokenSheet && input.fromPieceId !== undefined && from === undefined) {
    return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.fromPieceId })
  }
  // Without a choice, what lies under a piece that is gone from the board is the next of its sheet to be drawn
  const state = from !== undefined ? from.state : tokenSheet ? releaseLooseToken(original, input.sheetName) : original
  const drawn = drawFromDeck(state, input)
  if (!drawn.ok || from === undefined) return drawn
  const player = findPlayer(drawn.value, input.playerId)
  if (player === undefined) return drawn
  const kind = input.sheetName === 'VILLAGES' ? 'village' : 'hut'
  return ok(appendPublicLog(drawn.value, player.username, player.playerId, `drew the ${kind} from the token ${from.phrase}`))
}

function drawFromDeck(state: GameState, input: DrawInput): DrawResult {
  const found = requirePlayer(state, input.playerId)
  if (!found.ok) return found
  // The answer deals the civilization cards: one drawn by hand before it would come on top of the one named
  if (input.sheetName === 'CIV' && state.civChoiceOpen === true) return err({ kind: 'CIVILIZATIONS_UNANSWERED' })
  const turn = requireTurn(state, found.value, input.confirmedOutOfTurn)
  if (!turn.ok) return turn
  const player = turn.value

  if (input.sheetName === 'TILES' && usesTileChoice(state)) {
    return err({ kind: 'FIGURE_MOVE_ILLEGAL', reason: 'Use Explore on the map to choose a tile.' })
  }
  // Java logged a warning and returned Optional.empty() here
  if (TECHS.has(input.sheetName)) {
    return err({ kind: 'TECHS_ARE_CHOSEN_NOT_DRAWN', sheetName: input.sheetName })
  }

  if (
    CULTURE_SHEETS.has(input.sheetName) &&
    input.confirmedOverLimit !== true &&
    isCultureHandOver(state, player)
  ) {
    return err({
      kind: 'CULTURE_HAND_OVER',
      playerId: player.playerId,
      held: cultureCardsHeld(player),
      size: cultureHandSizeOf(state, player),
    })
  }

  // A Great Person card whose marker type is exhausted is discarded faceup and
  // another card is drawn. The manual Draw button follows the same rule as the
  // assisted culture gain.
  if (input.sheetName === 'GREAT_PERSON') return drawGreatPerson(state, player, input.at)

  const index = state.items.findIndex((item) => item.sheetName === input.sheetName)
  if (index >= 0) {
    return ok(takeFromDeck(state, player, index))
  }

  // The deck has none of this type. Java reshuffled and called draw() again.
  const reshuffled = reshuffleItems(state, input.sheetName)
  if (!reshuffled.ok) return reshuffled

  const retryIndex = reshuffled.value.items.findIndex(
    (item) => item.sheetName === input.sheetName,
  )
  if (retryIndex < 0) {
    // Cannot happen: reshuffle fails when it finds nothing to put back
    return err({ kind: 'ITEM_NOT_FOUND', sheetName: input.sheetName })
  }
  return ok(takeFromDeck(reshuffled.value, player, retryIndex))
}

/**
 * Draws one valid Great Person card for the manual Draw button. A card whose
 * marker type has no supply left is removed from the deck, named in a public
 * line and put on the discard pile faceup; the loop continues until a valid card
 * is found. With no marker of any type left nothing is drawn. One reshuffle of
 * the Great Person discards is allowed, as for any other draw.
 */
function drawGreatPerson(state: GameState, player: Playerhand, at: string | undefined): DrawResult {
  if (!anyGreatPersonMarkerLeft(state)) {
    return err({ kind: 'NO_MORE_ITEMS', what: 'Great Person cards with a marker left' })
  }

  let current = state
  const rejected: Item[] = []
  let reshuffled = false

  for (;;) {
    const index = current.items.findIndex((item) => item.sheetName === 'GREAT_PERSON')
    if (index < 0) {
      if (reshuffled) break
      const shuffled = reshuffleItems(current, 'GREAT_PERSON')
      if (!shuffled.ok) break
      current = shuffled.value
      reshuffled = true
      continue
    }

    const item = current.items[index] as Item
    if (hasGreatPersonMarkerLeft(current, item)) {
      const withRejected = putRejectedGreatPersons(current, player, rejected)
      const validIndex = withRejected.items.findIndex((candidate) => candidate.id === item.id)
      if (validIndex < 0) break
      return ok(withDrawnMarker(takeFromDeck(withRejected, player, validIndex), player.playerId, item, at))
    }

    const assetId = greatPersonMarkerAssetId(item)
    current = appendPublicLog(
      { ...current, items: current.items.filter((candidate) => candidate.id !== item.id) },
      player.username,
      player.playerId,
      `drew the Great Person card ${itemName(item)}, but ` +
        (assetId === undefined
          ? 'it has no marker type'
          : `no ${greatPersonMarkerLabel(assetId)} marker is left`) +
        ', so it was discarded faceup',
    )
    rejected.push(item)
  }

  const finished = putRejectedGreatPersons(current, player, rejected)
  if (rejected.length === 0) {
    return err({ kind: 'NO_MORE_ITEMS', what: 'Great Person cards with a marker left' })
  }
  return ok(
    appendPublicLog(
      finished,
      player.username,
      player.playerId,
      'found no Great Person card with a marker left to draw',
    ),
  )
}

/**
 * A drawn Great Person brings the marker of its type, into the player's own area (issue #474), as every other way of
 * gaining one does. It is kept on the draw's log line, so undoing the draw takes it off again: the board Undo steps past
 * the placement (it follows the card), though not past a later move of the marker. With no player area on the board there
 * is nowhere to put it.
 */
function withDrawnMarker(state: GameState, playerId: string, card: Item, at: string | undefined): GameState {
  const assetId = greatPersonMarkerAssetId(card)
  const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === playerId)
  if (assetId === undefined || area === undefined) return state
  const placed = placeUnchecked(state, {
    playerId,
    assetId,
    x: area.x + 20,
    y: area.y + AREA_LABEL_HEIGHT + 10,
    ...(at === undefined ? {} : { at }),
  })
  const entry = placed?.board.history.at(-1)
  if (placed === undefined || entry?.change.kind !== 'place') return state
  const { piece } = entry.change
  return {
    ...placed,
    log: placed.log.map((line, index) => (index === placed.log.length - 1 ? { ...line, tokenPiece: piece } : line)),
    board: {
      ...placed.board,
      history: placed.board.history.map((change) => (change.id === entry.id ? { ...change, logLength: placed.log.length, followsCard: true as const } : change)),
    },
  }
}

/** Puts the rejected cards on the public discard pile, hidden as every discard is. */
function putRejectedGreatPersons(
  state: GameState,
  player: Playerhand,
  rejected: readonly Item[],
): GameState {
  if (rejected.length === 0) return state
  return {
    ...state,
    discardedItems: [
      ...state.discardedItems,
      ...rejected.map((item): Item => ({ ...item, ownerId: player.playerId, hidden: true })),
    ],
  }
}

/**
 * Moves the item at `index` from the deck into the player's hand and logs the
 * draw. Java set `hidden = true` in `createDraw` — items come out of
 * ItemReader hidden already, so it is only a confirmation.
 *
 * An exploration tile skips the hand: it is laid on the map and its card goes
 * straight to the discard pile, where the Revealed and Discarded Items panel
 * shows it. Tiles are never reshuffled, so the card cannot be drawn again. A
 * vote undo of the draw line still puts the card back in the deck.
 */
function takeFromDeck(
  state: GameState,
  player: Playerhand,
  index: number,
  tileOrigin?: readonly [x: number, y: number],
  tileRotation?: Rotation,
): GameState {
  const item = state.items[index] as Item
  const drawn: Item = { ...item, ownerId: player.playerId, hidden: true }

  const withDeck: GameState = {
    ...state,
    items: [...state.items.slice(0, index), ...state.items.slice(index + 1)],
  }
  if (drawn.kind === 'tile') {
    const discarded: GameState = { ...withDeck, discardedItems: [...withDeck.discardedItems, drawn] }
    const logged = appendItemLog(discarded, 'ITEM', player.username, player.playerId, drawn)
    return placeExploredTile(logged, player.playerId, drawn, tileOrigin, tileRotation)
  }
  const withHand = withPlayer(withDeck, {
    ...player,
    items: [...player.items, drawn],
  })

  return appendItemLog(withHand, 'ITEM', player.username, player.playerId, drawn)
}

/** How many civilization cards each player is dealt when the game starts, to choose one of (the human's ruling). */
export const CIVS_DEALT = 2

/**
 * Deals every player who has not chosen a civilization up to {@link CIVS_DEALT} civ cards, in seat order. The cards are
 * hidden like any draw; choosing one (revealing it) discards the other. The deck is shuffled when the game is made, so
 * its first civ card is a random one and no randomness is used here. No turn check: the game start deals for everybody.
 */
export function dealStartingCivs(state: GameState, settled: ReadonlySet<string> = new Set()): GameState {
  let next = state
  for (const { playerId } of state.players) {
    if (settled.has(playerId)) continue
    for (;;) {
      const player = findPlayer(next, playerId)
      if (player === undefined || player.civilization !== null) break
      if (player.items.filter((item) => item.kind === 'civ').length >= CIVS_DEALT) break
      const index = next.items.findIndex((item) => item.kind === 'civ')
      if (index < 0) break
      next = takeFromDeck(next, player, index)
    }
  }
  return next
}

export interface ChooseCivilizationsInput {
  /** The person answering. */
  readonly playerId: string
  /** The civilization they want; absent, they are dealt {@link CIVS_DEALT} to choose one of, as usual. */
  readonly own?: string
  /** The one the computer is to play; absent, it is dealt and chooses as usual. */
  readonly computer?: string
}

/**
 * Deals the civilization cards of a game against the computer once the person has said which to play (human, 2027-01-01).
 * A seat with a civilization named gets that card alone, still hidden, and chooses it as it would any other.
 */
export function chooseCivilizations(state: GameState, { playerId, own, computer }: ChooseCivilizationsInput): Result<GameState, EngineError> {
  if (state.civChoiceOpen !== true) return err({ kind: 'CIVILIZATIONS_NOT_ASKED' })
  const person = findPlayer(state, playerId)
  const other = state.players.find((candidate) => candidate.playerId !== playerId)
  if (person === undefined || other === undefined || playerId === COMPUTER_PLAYER_ID) {
    return err({ kind: 'PLAYER_NOT_FOUND', playerId })
  }
  const { civChoiceOpen: _answered, ...open } = state
  let next: GameState = open
  const settled = new Set<string>()
  for (const [seat, name] of [[person.playerId, own], [other.playerId, computer]] as const) {
    if (name === undefined) continue
    const index = next.items.findIndex((item) => item.kind === 'civ' && item.name === name)
    const holder = findPlayer(next, seat)
    if (index < 0 || holder === undefined) return err({ kind: 'CIVILIZATION_NOT_AVAILABLE', name })
    next = takeFromDeck(next, holder, index)
    settled.add(seat)
  }
  return ok(dealStartingCivs(next, settled))
}

/**
 * A drawn exploration tile lands on the board straight away.
 *
 * The system does not know which area the player is exploring, so the tile ends
 * up in the first free 4 x 4 slot and is dragged and turned into place from
 * there. That is a convenience, not a game rule.
 */
function placeExploredTile(
  state: GameState,
  playerId: string,
  tile: Item,
  origin?: readonly [x: number, y: number],
  rotation?: Rotation,
): GameState {
  if (tile.kind !== 'tile') return state
  // Tile cards are named "1" to "27"; the images are tile01, tile15a, Tile26b …
  const assetId = tileAssetIdForNumber(Number(tile.name))
  if (assetId === undefined) return state

  const [x, y] = origin ?? firstFreeSlot(state.board)
  const placed = placeUnchecked(state, { playerId, assetId, x, y, ...(rotation === undefined ? {} : { rotation }) })
  if (placed === undefined) return state
  // The tile goes under everything else, so it is the first piece; its hut and village icons become tokens (issue #364)
  const laid = placed.board.pieces[0]
  if (laid === undefined) return placed
  const tagged: GameState = {
    ...placed,
    board: {
      ...placed.board,
      history: placed.board.history.map((entry) =>
        entry.change.kind === 'place' && entry.change.piece.id === laid.id ? { ...entry, drawnCard: tile.id } : entry,
      ),
    },
  }
  return seedTileTokens(tagged, laid.id, playerId)
}

/**
 * Draws the next exploration tile and lays it at `origin` instead of the first free slot: what a
 * figure's exploration does (issue #302). Like a manual draw the card goes to the discard pile,
 * faceup on the map from then on. Tiles are not reshuffled, so an empty deck refuses the draw.
 * It has no turn check: the caller (the figure's movement) has made its own.
 * `rotation` turns the tile as it is laid; left out, it lies unturned.
 */
export function drawTileAt(
  state: GameState,
  playerId: string,
  origin: readonly [x: number, y: number],
  rotation?: Rotation,
): DrawResult {
  const found = requirePlayer(state, playerId)
  if (!found.ok) return found
  const index = state.items.findIndex((item) => item.sheetName === 'TILES')
  if (index >= 0) return ok(takeFromDeck(state, found.value, index, origin, rotation))

  const reshuffled = reshuffleItems(state, 'TILES')
  if (!reshuffled.ok) return reshuffled
  const retryIndex = reshuffled.value.items.findIndex((item) => item.sheetName === 'TILES')
  if (retryIndex < 0) return err({ kind: 'ITEM_NOT_FOUND', sheetName: 'TILES' })
  return ok(takeFromDeck(reshuffled.value, found.value, retryIndex, origin, rotation))
}

/**
 * Draws a wonder off the deck onto the board instead of into a hand.
 *
 * The old system, and this engine until now, put drawn wonders in the player's
 * hidden hand. The owner asked for them to sit on the board instead: the wonder
 * is taken off the deck, placed as a piece (where it tidies into the next free
 * slot), and named in a public log line. Wonders are public information once
 * on the board, so nothing is added to any hand and the hand projection is
 * unchanged.
 *
 * This is the low-level placement, without a turn check — the start-of-game
 * reveal flow calls it directly, and reveal does not run on a player's turn.
 * The manual draw route goes through {@link drawWonder}, which checks the turn
 * first. It never reshuffles, because wonders are not shuffleable.
 */
export function drawWonderToBoard(
  state: GameState,
  playerId: string,
  sheetName: SheetName,
  /**
   * Who the public log credits. The start-of-game bulk deal is the system's,
   * not the last player who revealed a civ; a manual draw, and Egypt's own
   * starting wonder, are credited to the drawing player.
   */
  actor: 'player' | 'system' = 'player',
  /**
   * Where the piece lands: the shared Wonders area (every wonder except one),
   * or the drawing player's own board area — Egypt's starting wonder, per
   * issue #172.
   */
  destination: 'wonders' | 'own-area' = 'wonders',
): DrawResult {
  const found = requirePlayer(state, playerId)
  if (!found.ok) return found
  const player = found.value

  const index = state.items.findIndex((item) => item.sheetName === sheetName)
  const item = state.items[index]
  if (item === undefined || item.kind !== 'wonder') {
    return err({ kind: 'NO_MORE_ITEMS', what: SHEET_LABEL[sheetName] })
  }

  const withDeck: GameState = {
    ...state,
    items: [...state.items.slice(0, index), ...state.items.slice(index + 1)],
  }

  const area =
    destination === 'own-area'
      ? playerAreas(withDeck.board, withDeck.players).find((area) => area.playerId === playerId)
      : wondersArea(withDeck.board)
  if (area === undefined) {
    return err({ kind: 'PLAYER_NOT_FOUND', playerId })
  }

  const assetId = wonderAssetId(item.name)
  const region = areaSlotRegion(area)
  // A wonder placed in a player's own area is theirs from the moment it lands
  // — Egypt's starting wonder, per issue #172 — recorded as part of the same
  // `place` history entry so undo and replay carry the ownership with it. A
  // wonder placed in the shared Wonders area starts unowned, as before:
  // `setWonderOwner` assigns it explicitly, later, as its own history entry.
  const next = placeUnchecked(withDeck, {
    playerId,
    assetId,
    x: region.x,
    y: region.y,
    ...(destination === 'own-area' ? { ownerId: playerId } : {}),
  })
  // The wonder is off the deck now; if its art is missing there is nowhere to
  // put it, so fail rather than silently drop it and log a placement that did
  // not happen.
  if (next === undefined) {
    return err({ kind: 'BOARD_ASSET_NOT_FOUND', assetId })
  }

  const message =
    destination === 'own-area'
      ? `drew ${item.name} and placed it in ${player.username}'s area`
      : `drew ${item.name} and placed it in the Wonders area`
  return ok(
    actor === 'system'
      ? appendInfoLog(next, message)
      : appendPublicLog(next, player.username, playerId, message),
  )
}

/**
 * A manual wonder draw from the draw menu. Like every other draw it requires
 * the caller to have the turn; it then places the wonder on the board through
 * {@link drawWonderToBoard} rather than into the hand. The start-of-game reveal
 * flow does not use this — it is not on anyone's turn — and calls
 * `drawWonderToBoard` directly.
 */
export function drawWonder(state: GameState, input: DrawInput): DrawResult {
  const found = requirePlayer(state, input.playerId)
  if (!found.ok) return found
  const turn = requireTurn(state, found.value, input.confirmedOutOfTurn)
  if (!turn.ok) return turn
  return drawWonderToBoard(state, input.playerId, input.sheetName)
}

/**
 * Java: `DrawAction.reshuffleItems`.
 *
 * Note what this does NOT do: it takes nothing back from the players' hands.
 * Only `discardedItems` go back into the deck. `ItemReader.redrawableItems` was
 * built to do that but was never used anywhere in old-civ-rest. Types outside
 * SHUFFLABLE_ITEMS — huts, villages, tiles, city-states and wonders — cannot be
 * reshuffled at all, and give NOT_SHUFFLABLE.
 */
export function reshuffleItems(state: GameState, sheetName: SheetName): DrawResult {
  if (!SHUFFLABLE_ITEMS.has(sheetName)) {
    return err({ kind: 'NOT_SHUFFLABLE', sheetName })
  }

  // The casualties the Chinese may still save stay on the pile until they have chosen or the next battle starts
  const pending = pendingChineseSaveCardIds(state)
  const toPutBack = state.discardedItems.filter((item) => item.sheetName === sheetName && !pending.has(item.id))
  if (toPutBack.length === 0) {
    return err({ kind: 'NO_MORE_ITEMS', what: SHEET_LABEL[sheetName] })
  }
  const toKeep = state.discardedItems.filter((item) => item.sheetName !== sheetName || pending.has(item.id))

  const [shuffled, rng] = shuffle(toPutBack, state.rng)
  const next: GameState = {
    ...state,
    rng,
    ...deckWith(state, shuffled),
    discardedItems: toKeep,
  }

  return ok(appendShuffleLog(next, SHEET_LABEL[sheetName]))
}

// ---------------------------------------------------------------------------
// Battlehand
// ---------------------------------------------------------------------------

export interface BattlehandInput {
  readonly playerId: string
  readonly numberOfDraws: number
}

/**
 * Java: `DrawAction.drawUnitsFromBattlehandForBattle`.
 *
 * Empties the battlehand, picks up to `numberOfDraws` random units from the
 * hand and puts them in it. If the player has fewer units than asked for, all
 * of them are used.
 */
export function drawUnitsForBattle(initial: GameState, input: BattlehandInput): DrawResult {
  // A new hand starts afresh: the units killed in the last battle belong to the old one
  const state = withKilledRevealed(initial, input.playerId)
  const found = requirePlayer(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  const unitsInHand = player.items.filter(isUnit)

  if (unitsInHand.length === 0) {
    return ok(
      appendPublicLog(
        withPlayer(state, { ...player, battlehand: [] }),
        player.username,
        player.playerId,
        'has drawn 0 units from his battlehand',
      ),
    )
  }

  if (unitsInHand.length <= input.numberOfDraws) {
    const next = withPlayer(state, { ...player, battlehand: unitsInHand })
    // Java wrote "units his battlehand" here and "units from his battlehand"
    // below. The typo is kept because the logs are comparable data.
    return ok(
      appendPublicLog(
        next,
        player.username,
        player.playerId,
        `has drawn ${unitsInHand.length} units his battlehand`,
      ),
    )
  }

  const [shuffled, rng] = shuffle(unitsInHand, state.rng)
  const drawn = shuffled.slice(0, input.numberOfDraws)
  const next = withPlayer({ ...state, rng }, { ...player, battlehand: drawn })

  return ok(
    appendPublicLog(
      next,
      player.username,
      player.playerId,
      `has drawn ${drawn.length} units from his battlehand`,
    ),
  )
}

/** The cards of the player's units the last battle's End battle discarded as killed, while they are still on the pile. */
function killedCardsOf(state: GameState, playerId: string): readonly Item[] {
  if (state.endedBattle?.killedRevealed?.includes(playerId) === true) return []
  return (state.endedBattle?.killedDiscarded ?? [])
    .filter((record) => record.ownerId === playerId)
    .flatMap((record) => state.discardedItems.filter((item) => item.id === record.cardId))
}

/** The player's killed units of the last battle are not listed by a later Reveal battlehand: they were named once, or the hand is a new one. */
function withKilledRevealed(state: GameState, playerId: string): GameState {
  const ended = state.endedBattle
  if (ended === null || ended.killedRevealed?.includes(playerId) === true) return state
  return { ...state, endedBattle: { ...ended, killedRevealed: [...(ended.killedRevealed ?? []), playerId] } }
}

/** The units named in full with their item numbers, as a reveal of a battlehand writes them in the log (#415). */
export function battlehandRevealText(state: GameState, player: Playerhand, units: readonly Item[]): string {
  return units.map((unit) => `${revealAll(unit)} ${itemNumberText(state.logSecret, player, unit)}`).join(', ')
}

/**
 * Java: `DrawAction.revealAndDiscardBattlehand`.
 *
 * The name overstates it: units are not discarded to `discardedItems`, the
 * battlehand is only emptied. The units are still in the hand.
 *
 * Java's own `revealUnitConsumer` never flips the unit's hidden flag either —
 * it only builds the log message — so this was ported the same way at first.
 * That turns out to be a pre-existing Java bug, not a deliberate design: the
 * same "public items" set this engine's `revealedFeed` ports faithfully from
 * `GameAction.getAllRevealedItems` (issue #51) never showed these units
 * either, in Java or here, even though the log line right next to it already
 * declares the exact same units public. Fixed by revealing the exact
 * battlehand item instances (matched by `id`, unambiguous) alongside emptying
 * the battlehand, so the log and the public-items view agree. See
 * decisions.md — deliberately not backported to games already affected, since
 * only the log's free-text names survive for those, not a reliable item
 * reference.
 */
export function revealAndDiscardBattlehand(
  state: GameState,
  playerId: string,
): DrawResult {
  const found = requirePlayer(state, playerId)
  if (!found.ok) return found
  const player = found.value

  // The battlehand that was drawn, not only what is left of it (#415): the units End battle discarded as killed are no
  // longer in the hand, but they were part of it, so they are named first from the discard pile
  const killed = state.battle !== null ? [] : killedCardsOf(state, playerId)
  if (player.battlehand.length === 0 && killed.length === 0) return ok(state)

  const revealed = battlehandRevealText(state, player, [...killed, ...player.battlehand])
  const revealedIds = new Set(player.battlehand.map((unit) => unit.id))
  const emptied = withPlayer(state, {
    ...player,
    battlehand: [],
    items: player.items.map((item) =>
      revealedIds.has(item.id) ? { ...item, hidden: false } : item,
    ),
  })
  // The killed units are named once
  const next = killed.length === 0 ? emptied : withKilledRevealed(emptied, playerId)

  return ok(
    appendPrivatePublicLog(
      next,
      player.username,
      player.playerId,
      ` reveals ${revealed} from their battlehand`,
    ),
  )
}

/** Java: `DrawAction.endBattle` — clears `inBattle` on every unit in hand. */
export function endBattle(state: GameState, playerId: string): DrawResult {
  const found = requirePlayer(state, playerId)
  if (!found.ok) return found
  const player = found.value

  return ok(
    withPlayer(state, {
      ...player,
      items: player.items.map((item) =>
        isUnit(item) ? { ...item, inBattle: false } : item,
      ),
    }),
  )
}

// ---------------------------------------------------------------------------
// Barbarians
// ---------------------------------------------------------------------------

/** The order Java drew barbarians in, and the types it falls back on. */
const BARBARIAN_ORDER: readonly {
  readonly sheet: SheetName
  readonly fallbacks: readonly SheetName[]
}[] = [
  { sheet: 'INFANTRY', fallbacks: ['ARTILLERY', 'MOUNTED'] },
  { sheet: 'ARTILLERY', fallbacks: ['MOUNTED', 'INFANTRY'] },
  { sheet: 'MOUNTED', fallbacks: ['ARTILLERY', 'INFANTRY'] },
]

/**
 * Java: `DrawAction.drawBarbarians` — draws up to three barbarian units, one
 * of each type. If a type is empty a reshuffle is tried; failing that, another
 * type is drawn instead, in the order Java used.
 */
export function drawBarbarians(state: GameState, playerId: string): DrawResult {
  const found = requirePlayer(state, playerId)
  if (!found.ok) return found

  if (found.value.barbarians.length > 0) {
    return err({ kind: 'BARBARIANS_NOT_DISCARDED', playerId })
  }

  let current = state
  for (const { sheet, fallbacks } of BARBARIAN_ORDER) {
    const drawn = drawOneBarbarian(current, playerId, sheet, fallbacks)
    if (!drawn.ok) return drawn
    current = drawn.value
  }

  const player = findPlayer(current, playerId)
  if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId })
  // New units are in hand: this player's discard before them can no longer be taken back (the others' stay)
  current = withoutBarbarianDiscard(current, playerId)

  return ok(
    appendPrivatePublicLog(
      current,
      player.username,
      playerId,
      `has drawn ${player.barbarians.length} barbarian units`,
    ),
  )
}

function drawOneBarbarian(
  state: GameState,
  playerId: string,
  sheet: SheetName,
  fallbacks: readonly SheetName[],
): DrawResult {
  const direct = addBarbarian(state, playerId, sheet)
  if (direct !== null) return ok(direct)

  const reshuffled = reshuffleItems(state, sheet)
  if (reshuffled.ok) {
    const afterReshuffle = addBarbarian(reshuffled.value, playerId, sheet)
    if (afterReshuffle !== null) return ok(afterReshuffle)
  }

  // Java: when there was nothing to reshuffle, it tried another unit type
  for (const fallback of fallbacks) {
    const substituted = addBarbarian(state, playerId, fallback)
    if (substituted !== null) {
      const player = findPlayer(substituted, playerId)
      if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId })
      return ok(
        appendPrivatePublicLog(
          substituted,
          player.username,
          playerId,
          ` tried to draw ${SHEET_LABEL[sheet]} barbarian unit. However there are no more in the deck. Will instead draw ${SHEET_LABEL[fallback]} unit instead!`,
        ),
      )
    }
  }

  return err({ kind: 'NO_MORE_ITEMS', what: 'units' })
}

/** Java: `DrawAction.addBarbarian`. Returns null when the deck is empty. */
function addBarbarian(
  state: GameState,
  playerId: string,
  sheet: SheetName,
): GameState | null {
  const index = state.items.findIndex((item) => item.sheetName === sheet)
  if (index < 0) return null

  const item = state.items[index] as Item
  if (!isUnit(item)) return null

  const player = findPlayer(state, playerId)
  if (player === undefined) return null

  const withDeck: GameState = {
    ...state,
    items: [...state.items.slice(0, index), ...state.items.slice(index + 1)],
  }
  return withPlayer(withDeck, {
    ...player,
    barbarians: [...player.barbarians, { ...item, ownerId: playerId }],
  })
}

/**
 * Java: `DrawAction.discardBarbarians` — puts the barbarians in
 * `discardedItems`, clears their owner and reveals them publicly.
 */
export function discardBarbarians(state: GameState, playerId: string): DrawResult {
  const found = requirePlayer(state, playerId)
  if (!found.ok) return found
  const player = found.value

  if (player.barbarians.length === 0) return ok(state)

  const put = putBarbariansOnDiscard(state, player)
  return ok({
    ...put.state,
    barbarianDiscards: [
      ...(state.barbarianDiscards ?? []).filter((record) => record.playerId !== player.playerId),
      { playerId: player.playerId, units: put.units, turnNumber: turnStatus(state).currentTurn, battleKey: barbarianBattleKey(state) },
    ],
  })
}

/** The player's barbarian units onto the discard pile, named in the log. Also what ending a battle against them does. */
export function putBarbariansOnDiscard(
  state: GameState,
  player: Playerhand,
): { readonly state: GameState; readonly units: readonly { readonly id: string; readonly itemNumber: number }[] } {
  const discarded = player.barbarians.map((unit) => ({ ...unit, ownerId: null }))
  const revealed = player.barbarians.map(revealAll).join(', ')
  const next: GameState = {
    ...withPlayer(state, { ...player, barbarians: [] }),
    discardedItems: [...state.discardedItems, ...discarded],
  }
  return {
    state: appendPublicLog(next, player.username, player.playerId, ` reveals ${revealed} as barbarians`),
    units: discarded.map((unit) => ({ id: unit.id, itemNumber: unit.itemNumber })),
  }
}

/** The state without the player's record of a Discard (the other players' records stay). */
function withoutBarbarianDiscard(state: GameState, playerId: string): GameState {
  const { barbarianDiscards, ...rest } = state
  const others = (barbarianDiscards ?? []).filter((record) => record.playerId !== playerId)
  return others.length === 0 ? rest : { ...rest, barbarianDiscards: others }
}

/**
 * Takes the barbarian units the player's last Discard put on the discard pile back into their hand, as they were: for a Discard
 * pressed by mistake. Refused (`BARBARIAN_DISCARD_NOT_UNDOABLE`) when the player holds barbarians again, drew since, or a
 * reshuffle took a unit off the pile; nothing changes then.
 */
export function undoDiscardBarbarians(state: GameState, playerId: string): DrawResult {
  const found = requirePlayer(state, playerId)
  if (!found.ok) return found
  const player = found.value
  const blocked = barbarianDiscardUndoBlock(state, playerId)
  if (blocked !== undefined) return err({ kind: 'BARBARIAN_DISCARD_NOT_UNDOABLE', reason: blocked })
  const unitIds = (state.barbarianDiscards?.find((record) => record.playerId === playerId)?.units ?? []).map((unit) => unit.id)
  // A unit that was placed in the battle and went back to the hand with the discard: it is in the arena or has left it, as the battle says
  const inArena = new Set([...(state.battle?.arena ?? []), ...(state.battle?.departedUnits ?? [])].map((slot) => slot.unit.id))
  const taken = unitIds.flatMap((id) => {
    const unit = state.discardedItems.find((item) => item.id === id)
    return unit !== undefined && isUnit(unit) ? [{ ...unit, ownerId: playerId, inBattle: inArena.has(id) }] : []
  })
  const next: GameState = {
    ...withPlayer(withoutBarbarianDiscard(state, playerId), { ...player, barbarians: taken }),
    discardedItems: state.discardedItems.filter((item) => !unitIds.includes(item.id)),
  }
  return ok(
    appendPublicLog(
      next,
      player.username,
      player.playerId,
      ` takes back the discard of ${taken.length} barbarian ${taken.length === 1 ? 'unit' : 'units'}`,
    ),
  )
}
