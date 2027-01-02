/**
 * Immediate rewards from villages and huts (issue #411 and Fame and Fortune p. 7).
 * Native Art is discarded publicly for its printed culture, including on a loose draw.
 *
 * - **City-state**: the next city-state card is drawn and its piece is put on the village's square, in the stack just above the
 *   village token, so the armies standing there lie on top of it. The card goes to the discard pile, as an exploration tile's does.
 * - **Great person**: drawn as every Great Person is (`gainGreatPerson`): the Greeks and a revealed Organized Religion draw more
 *   cards, the player keeps one, and a card whose marker type has run out is discarded faceup.
 *
 * In each case the card is spent (discard pile) and the village token leaves the map. That removal is the last board entry
 * of the draw and belongs to the token's collection record; the card is gone from the hand, so the board Undo refuses
 * (`BOARD_UNDO_TOKEN_CARD_GONE`): the player has seen the card, as with a taken hidden item.
 */

import { countLinesIn, gainGreatPerson } from '../assisted-culture.js'
import { findBoardAsset } from '../board.js'
import { rewardDrawCount } from '../culture-track.js'
import { appendLog, appendPublicLog } from '../log.js'
import type { HutItem, Item, VillageItem } from '../item.js'
import type { BarbarianOffer, GameState, Playerhand } from '../state.js'
import { findPlayer, withPlayer } from '../state.js'
import type { MapToken } from '../zheng-he.js'
import { withBarbarianOffers } from '../assisted-barbarian.js'
import { nextId } from '../random.js'
import { removeSurplusToken } from '../assisted-resources.js'
import { draw } from './draw.js'
import { nativeArtCulture, resolveManualNativeArt, resolveNativeArt } from './native-art.js'
import type { DrawInput } from './draw.js'
import { placeUnchecked, removePiece } from './board.js'
import { turnStatus } from '../turn.js'

export type AutoVillage = 'citystate' | 'greatperson' | 'barbarian' | { readonly nativeArt: 3 | 6 }

/** Which villages resolve themselves: `undefined` for every other card. */
export function autoVillageOf(card: Item): AutoVillage | undefined {
  if (card.kind !== 'village' && card.kind !== 'hut') return undefined
  const nativeArt = nativeArtCulture(card)
  if (nativeArt !== undefined) return { nativeArt }
  const name = card.name.trim().toLowerCase().replace(/[\s-]+/g, '')
  if (name === 'citystate') return 'citystate'
  // A Great Person is a village card; a Friendly Barbarian is a hut card
  if (name === 'greatperson' && card.kind === 'village') return 'greatperson'
  if (name === 'friendlybarbarian' && card.kind === 'hut') return 'barbarian'
  return undefined
}

export interface ResolvedVillage {
  readonly state: GameState
  /** The board entry of the token's removal: the last one. */
  readonly historyId: string
}

/**
 * Resolves the village card `card`, just drawn into the player's hand from `token`. `undefined` when it cannot be done (no
 * city-state card left, no Great Person to gain, no such asset): nothing is changed and the card stays in the hand.
 */
export function resolveAutoVillage(
  drawn: GameState,
  playerId: string,
  token: MapToken,
  card: VillageItem | HutItem,
  kind: AutoVillage,
  square: string,
  at: string | undefined,
  figureMovesAtOnce = false,
): ResolvedVillage | undefined {
  const player = findPlayer(drawn, playerId)
  if (player === undefined) return undefined
  const atPart = at === undefined ? {} : { at }

  let worked: Worked | undefined
  if (typeof kind === 'object') {
    worked = { state: resolveNativeArt(drawn, player, card, kind.nativeArt), countedIds: [] }
  } else {
    const spent: GameState = {
      ...withPlayer(drawn, { ...player, items: player.items.filter((item) => item.id !== card.id) }),
      discardedItems: [...drawn.discardedItems, { ...card, hidden: true }],
    }
    worked =
      kind === 'citystate'
        ? placeCityState(spent, player, token, square, at)
        : kind === 'barbarian'
          ? offerBarbarian(spent, player, token, square, figureMovesAtOnce)
          : gainFromVillage(spent, player, `the village on ${square}`, at)
  }
  if (worked === undefined) return undefined

  const removed = removePiece(worked.state, { playerId, pieceId: token.piece.id, ...atPart })
  if (!removed.ok) return undefined
  const historyId = removed.value.board.history.at(-1)?.id
  if (historyId === undefined) return undefined
  const logged = appendPublicLog(removed.value, player.username, player.playerId, `removed the ${card.kind} token on ${square} from the map`)
  return { state: countLinesIn(logged, [...worked.countedIds, historyId]), historyId }
}

interface Worked {
  readonly state: GameState
  readonly countedIds: readonly (string | undefined)[]
}

function placeCityState(state: GameState, player: Playerhand, token: MapToken, square: string, at: string | undefined): Worked | undefined {
  const index = state.items.findIndex((item) => item.sheetName === 'CITY_STATES')
  const item = state.items[index]
  if (item === undefined || item.kind !== 'citystate') return undefined
  const asset = findBoardAsset(`city-states/${(item.description ?? '').replace(/ /g, '')}`)
  if (asset === undefined) return undefined
  // Centred on the village's square, in the stack where the village token lies: above the map tiles, under every figure
  const stackIndex = state.board.pieces.findIndex((piece) => piece.id === token.piece.id)
  const taken: GameState = {
    ...state,
    items: [...state.items.slice(0, index), ...state.items.slice(index + 1)],
    discardedItems: [...state.discardedItems, { ...item, ownerId: player.playerId, hidden: true }],
  }
  const placed = placeUnchecked(taken, {
    playerId: player.playerId,
    assetId: asset.id,
    x: Math.round(token.piece.x + (token.piece.width - asset.width) / 2),
    y: Math.round(token.piece.y + (token.piece.height - asset.height) / 2),
    ...(stackIndex < 0 ? {} : { index: stackIndex }),
    ...(token.piece.tileId === undefined ? {} : { tileId: token.piece.tileId }),
    ...(at === undefined ? {} : { at }),
  })
  if (placed === undefined) return undefined
  const line = `drew a city-state from the village on ${square}: ${item.name.replace(/\.$/, '')}, and placed it there under the figures`
  return {
    state: appendPublicLog(placed, player.username, player.playerId, line),
    countedIds: [placed.board.history.at(-1)?.id],
  }
}

/** A Friendly Barbarian: the choice is the player's, so an offer is opened where the hut lay (`assisted-barbarian.ts`). */
function offerBarbarian(state: GameState, player: Playerhand, token: MapToken, square: string, figureMovesAtOnce: boolean): Worked {
  const [id, rng] = nextId(state.rng)
  const offer: BarbarianOffer = {
    id, playerId: player.playerId, square, column: token.cell.column, row: token.cell.row,
    ...(figureMovesAtOnce ? {} : { lockedTurn: turnStatus(state).currentTurn }),
  }
  const opened = withBarbarianOffers({ ...state, rng }, [...(state.barbarianOffers ?? []), offer])
  const line = `found Friendly Barbarians in the hut on ${square}: a free unit, or a free army or scout there`
  return { state: appendPublicLog(opened, player.username, player.playerId, line), countedIds: [] }
}

function gainFromVillage(state: GameState, player: Playerhand, where: string, at: string | undefined): Worked | undefined {
  // A transport-safe id (the server accepts `[A-Za-z0-9._:-]`, at most 64) that is unique per draw, whatever `where` says
  const [unique, rng] = nextId(state.rng)
  const requestId = `village:${unique}`
  const gained = gainGreatPerson({ ...state, rng }, player, {
    requestId,
    at,
    count: rewardDrawCount(state, player, 'greatPerson'),
    level: 1,
    step: 0,
  })
  // No marker or no card left: nothing is gained, and the village stays a card in the hand
  if (!gained.ok || gained.value.outcome === 'none') return undefined
  const said = appendPublicLog(gained.value.state, player.username, player.playerId, `drew a great person from ${where}: ${gained.value.phrase}`)
  const logged =
    gained.value.privateText === ''
      ? said
      : appendLog(said, { username: player.username, playerId: player.playerId, privateLog: gained.value.privateText, createdAt: at ?? null })
  return { state: logged, countedIds: [gained.value.marker?.historyId] }
}

/**
 * The Draw buttons resolve Native Art and Great Person rewards immediately.
 * A City-state stays in the hand because a loose draw has no destination square.
 */
export function drawResolvingVillage(state: GameState, input: DrawInput): ReturnType<typeof draw> {
  const drawn = draw(state, input)
  if (!drawn.ok || (input.sheetName !== 'VILLAGES' && input.sheetName !== 'HUTS')) return drawn
  const held = new Set((findPlayer(state, input.playerId)?.items ?? []).map((item) => item.id))
  const holder = findPlayer(drawn.value, input.playerId)
  const card = holder?.items.find((item) => !held.has(item.id))
  if (holder === undefined || card === undefined) return drawn
  const culture = nativeArtCulture(card)
  // A card Zheng He saw under a token since removed loses that binding in the draw, so the piece is read from before it
  const fromPieceId = input.fromPieceId ?? state.underTokens?.find((token) => token.item.id === card.id)?.pieceId
  if (culture !== undefined) return { ok: true, value: resolveManualNativeArt(drawn.value, holder, card, culture, fromPieceId, false) }
  if (card.kind !== 'village' || autoVillageOf(card) !== 'greatperson') return drawn
  const spent: GameState = {
    ...withPlayer(drawn.value, { ...holder, items: holder.items.filter((item) => item.id !== card.id) }),
    discardedItems: [...drawn.value.discardedItems, { ...card, hidden: true }],
  }
  const gained = gainFromVillage(removeSurplusToken(spent, holder.playerId, 'village'), holder, 'a village', undefined)
  if (gained === undefined) return drawn
  // The card was seen and spent: its draw line cannot be voted back on its own
  const sealed = { ...gained.state, log: gained.state.log.map((line) => (line.item?.id === card.id && line.logType === 'ITEM' ? { ...line, undo: null, superseded: true } : line)) }
  // A marker placed here belongs to no assisted action: the board Undo must not take it off and leave the card in the hand
  const floored = gained.countedIds.some((id) => id !== undefined)
    ? { ...sealed, board: { ...sealed.board, redo: [], undoFloor: sealed.board.history.length } }
    : sealed
  return { ok: true, value: countLinesIn(floored, gained.countedIds) }
}
