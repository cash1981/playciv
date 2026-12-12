/**
 * A Gift from Afar: "Any Time: Play this card as one of the following resources. Then, choose another player. That player
 * adds a coin token to his civilization sheet." The coin is a `markers/coin1` piece put in the chosen player's area through
 * the board history, which (`coin-marker.ts`) also raises that player's Sheet counter by 1, once.
 *
 * One helper serves both ways the card is played as a resource: paying for an ability (`assisted-resources.ts`) and the
 * card list's own Play (`assisted-cards.ts`). A cancellation rewinds the whole action, so the coin goes with it and is never
 * given again when the card's cost is spent again (ruling 249, human 2026-12-11).
 */

import { placeUnchecked, removePiece } from './actions/board.js'
import { areaAt, areaSlotRegion, boardAreas } from './board.js'
import { COIN_MARKER_ASSET_ID } from './coin-marker.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { GameState, GiftCoin } from './state.js'

export const GIFT_CARD = 'A Gift from Afar'

/** The players who may receive the coin: every other player of the game, as the picker lists them. */
export function giftRecipientsOf(state: GameState, payerId: string): readonly { readonly playerId: string; readonly username: string }[] {
  return state.players
    .filter((player) => player.playerId !== payerId)
    .map((player) => ({ playerId: player.playerId, username: player.username }))
}

/** Why `toId` cannot receive the coin, or `undefined` when it can. */
export function giftRecipientProblem(state: GameState, payerId: string, toId: string | undefined): string | undefined {
  if (toId === undefined || toId === '') return `Choose who receives the coin token of ${GIFT_CARD}.`
  if (toId === payerId) return `Choose another player to receive the coin token of ${GIFT_CARD}, not yourself.`
  const recipient = state.players.find((player) => player.playerId === toId)
  if (recipient === undefined) return `That player is not in this game, so they cannot receive the coin token of ${GIFT_CARD}.`
  if (boardAreas(state.board, state.players).find((area) => area.playerId === toId) === undefined) {
    return `${recipient.username} has no player area to put the coin token in.`
  }
  return undefined
}

/**
 * Puts the coin token in the recipient's player area as a board history entry: it is put at the area's slot region and
 * `placeUnchecked` tidies it into the free slot. `Err` is a sentence
 * for the player; nothing is changed then.
 */
export function giveGiftCoin(
  state: GameState,
  payerId: string,
  toId: string | undefined,
  at: string | undefined,
): Result<{ readonly state: GameState; readonly gift: GiftCoin }, string> {
  const problem = giftRecipientProblem(state, payerId, toId)
  if (problem !== undefined || toId === undefined) return err(problem ?? `Choose who receives the coin token of ${GIFT_CARD}.`)
  const area = boardAreas(state.board, state.players).find((candidate) => candidate.playerId === toId)
  if (area === undefined) return err(`The coin token of ${GIFT_CARD} has no player area to go in.`)
  const region = areaSlotRegion(area)
  const placed = placeUnchecked(state, {
    playerId: payerId,
    assetId: COIN_MARKER_ASSET_ID,
    x: region.x,
    y: region.y,
    ...(at === undefined ? {} : { at }),
  })
  const entry = placed?.board.history.at(-1)
  if (placed === undefined || entry === undefined || entry.change.kind !== 'place') {
    return err(`The coin token of ${GIFT_CARD} could not be placed.`)
  }
  const piece = entry.change.piece
  const landed = areaAt(boardAreas(placed.board, placed.players), piece.x + piece.width / 2, piece.y + piece.height / 2)
  if (landed?.playerId !== toId) return err(`The coin token of ${GIFT_CARD} could not be placed in the player area.`)
  return ok({ state: placed, gift: { toId, pieceId: piece.id, historyId: entry.id } })
}

const nameOf = (state: GameState, playerId: string): string => state.players.find((player) => player.playerId === playerId)?.username ?? 'the recipient'

/** Where the coin is checked before an undo: still on the board, and still in the recipient's area. */
export function giftUndoBlock(state: GameState, gift: GiftCoin): string | undefined {
  const piece = state.board.pieces.find((candidate) => candidate.id === gift.pieceId)
  if (piece === undefined) {
    return `The coin given by ${GIFT_CARD} is no longer on the board, so this cannot be undone.`
  }
  const inArea = areaAt(boardAreas(state.board, state.players), piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId === gift.toId
  if (!inArea) return `The coin given by ${GIFT_CARD} has left ${nameOf(state, gift.toId)}'s player area. Move it back first.`
  return undefined
}

/** Takes the coin off the board (the Sheet counter follows, never below 0). Call `giftUndoBlock` first. */
export function takeGiftCoinBack(state: GameState, payerId: string, gift: GiftCoin, at: string | null): Result<GameState, string> {
  const removed = removePiece(state, { playerId: payerId, pieceId: gift.pieceId, ...(at === null ? {} : { at }) })
  return removed.ok ? ok(removed.value) : err(`The coin given by ${GIFT_CARD} could not be taken off the board.`)
}

/** The name of the recipient, for the public lines. */
export const giftRecipientName = nameOf
