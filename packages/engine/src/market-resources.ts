/**
 * Resource tokens taken from the market into a player's area by a wonder (Big Ben, Machu Picchu),
 * and given back by the undo. The market is the finite supply of each token on the board.
 */

import { placeUnchecked, removePiece } from './actions/board.js'
import { AREA_LABEL_HEIGHT, findBoardAsset, playerAreas, remainingBoardAssetCount } from './board.js'
import type { GameState } from './state.js'
import { RESOURCE_KINDS, resourceName } from './tile-icons.js'
import type { ResourceKind } from './tile-icons.js'

/** A token a wonder put in the player's area, with the board history entry that placed it. */
export interface MarketToken {
  readonly resource: string
  readonly pieceId: string
  readonly historyId: string
}

const assetOf = (kind: ResourceKind) => findBoardAsset(`resources/${kind}`)

/** What the market holds is public, so the player's view answers it as well as the state. */
export type MarketView = Pick<GameState, 'numOfPlayers'> & { readonly board: Pick<GameState['board'], 'pieces'> }

/** How many tokens of the kind the market still holds. */
export function marketCount(state: MarketView, kind: ResourceKind): number {
  const asset = assetOf(kind)
  return asset === undefined ? 0 : (remainingBoardAssetCount(asset, state.board.pieces, state.numOfPlayers) ?? 0)
}

/** The resources the market still holds a token of, in the fixed order of `RESOURCE_KINDS`. */
export const marketKinds = (state: MarketView): readonly ResourceKind[] =>
  RESOURCE_KINDS.filter((kind) => marketCount(state, kind) > 0)

/** The kind a payload named (case is forgiven), or `undefined`. */
export const marketKindOf = (name: unknown): ResourceKind | undefined =>
  typeof name === 'string' ? RESOURCE_KINDS.find((kind) => kind === name.trim().toLowerCase()) : undefined

/** Puts one token per kind into the player's area, side by side. `undefined` when the board refuses. */
export function takeFromMarket(
  state: GameState,
  playerId: string,
  kinds: readonly ResourceKind[],
  at: string | undefined,
): { readonly state: GameState; readonly tokens: readonly MarketToken[] } | undefined {
  const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === playerId)
  if (area === undefined) return undefined
  let working = state
  const tokens: MarketToken[] = []
  for (const [index, kind] of kinds.entries()) {
    if (marketCount(working, kind) <= 0) return undefined
    const asset = assetOf(kind)
    if (asset === undefined) return undefined
    const placed = placeUnchecked(working, {
      playerId,
      assetId: asset.id,
      x: area.x + 20 + index * (asset.width + 4),
      y: area.y + AREA_LABEL_HEIGHT + 10,
      ...(at === undefined ? {} : { at }),
    })
    const entry = placed?.board.history.at(-1)
    if (placed === undefined || entry === undefined || entry.change.kind !== 'place') return undefined
    working = placed
    tokens.push({ resource: resourceName(kind), pieceId: entry.change.piece.id, historyId: entry.id })
  }
  return { state: working, tokens }
}

/** Ties the placed tokens to the log line just written, as a board history entry is for the undo. */
export const withLogLength = (state: GameState, tokens: readonly MarketToken[]): GameState => ({
  ...state,
  board: {
    ...state.board,
    history: state.board.history.map((entry) =>
      tokens.some((token) => token.historyId === entry.id) ? { ...entry, logLength: state.log.length } : entry,
    ),
  },
})

/** Takes the tokens off the board again. A text says why not when one has left the player's area or the board. */
export function returnToMarket(
  state: GameState,
  playerId: string,
  tokens: readonly MarketToken[],
  at: string | null,
): GameState | string {
  const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === playerId)
  for (const token of tokens) {
    const piece = state.board.pieces.find((candidate) => candidate.id === token.pieceId)
    if (piece === undefined || area === undefined) return `The ${token.resource} token is no longer on the board.`
    const x = piece.x + piece.width / 2
    const y = piece.y + piece.height / 2
    if (x < area.x || x > area.x + area.width || y < area.y || y > area.y + area.height) {
      return `The ${token.resource} token has left your player area. Move it back first.`
    }
  }
  let working = state
  for (const token of tokens) {
    const removed = removePiece(working, { playerId, pieceId: token.pieceId, ...(at === null ? {} : { at }) })
    if (!removed.ok) return `The ${token.resource} token could not be taken off the board.`
    working = removed.value
  }
  return working
}
