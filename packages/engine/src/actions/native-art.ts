import { countLinesIn } from '../assisted-culture.js'
import { collectedTokenOf, removeFollowingToken, removeSurplusToken } from '../assisted-resources.js'
import type { Item } from '../item.js'
import { itemName } from '../item.js'
import { appendItemLog, appendPublicLog } from '../log.js'
import type { GameState, Playerhand } from '../state.js'
import { withPlayer } from '../state.js'
import { removePiece } from './board.js'

/** Fame and Fortune p. 7. Only the two printed markers give culture. */
export function nativeArtCulture(card: Item): 3 | 6 | undefined {
  if (card.kind === 'hut' && card.name === 'Native Art (3)') return 3
  if (card.kind === 'village' && card.name === 'Native Art (6)') return 6
  return undefined
}

/** Reveal and spend the held card together. An old draw, reveal or discard vote must not return it for a second payout. */
export function resolveNativeArt(state: GameState, player: Playerhand, card: Item, culture: 3 | 6): GameState {
  const total = player.stats.culture + culture
  const discarded = { ...card, hidden: true }
  const spent = withPlayer(
    { ...state, discardedItems: [...state.discardedItems, discarded] },
    {
      ...player,
      items: player.items.filter((item) => item.id !== card.id),
      stats: { ...player.stats, culture: total },
    },
  )
  const logged = appendItemLog(spent, 'DISCARD', player.username, player.playerId, discarded)
  const sealed = {
    ...logged,
    log: logged.log.map((entry) => entry.item?.id === card.id ? { ...entry, superseded: true, undo: null } : entry),
  }
  return appendPublicLog(sealed, player.username, player.playerId, `gained ${culture} (${total}) culture from ${itemName(card)}`)
}

/**
 * Manual draws and older hands have no new map collection record. A piece tied to this exact card is the one removed;
 * without one, a discarded card takes a token from the area (`held`), a drawn one only a token no other card accounts for.
 */
export function resolveManualNativeArt(
  state: GameState,
  player: Playerhand,
  card: Item,
  culture: 3 | 6,
  fromPieceId: string | undefined,
  held: boolean,
): GameState {
  const paid = resolveNativeArt(state, player, card, culture)
  const pieceId = fromPieceId ?? state.tokenCollections?.find((entry) => entry.itemId === card.id)?.pieceId
  if (pieceId === undefined) {
    const kind = card.kind === 'village' ? 'village' : 'hut'
    return held ? removeFollowingToken(paid, collectedTokenOf(paid, player.playerId, kind)) : removeSurplusToken(paid, player.playerId, kind)
  }
  const removed = removePiece(paid, { playerId: player.playerId, pieceId })
  // Already taken off by hand: that removal must not be board-undone (or redone over) either
  if (!removed.ok) return sealBoard(paid)
  // A board undo of the removal alone would put the spent token back on the map.
  return countLinesIn(sealBoard(removed.value), [removed.value.board.history.at(-1)?.id])
}

const sealBoard = (state: GameState): GameState => ({
  ...state,
  board: { ...state.board, redo: [], undoFloor: state.board.history.length },
})
