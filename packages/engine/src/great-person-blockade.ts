/**
 * Which Great Person card a blockade puts out of play (issue #418).
 *
 * The rule has two parts. FAQ 2.0 (p. 5): a card's ability works while the player has at least one token of its type that is
 * not blockaded, and not while every token of the type is blockaded; that is `blockadedGreatPersonTypes`. The human adds that
 * a player may hold only as many cards of a type as they have tokens of it (a card with no token is not allowed), so each
 * blockaded token takes one card out of play once the tokens left over for the cards are used up. With `c` faceup cards of a
 * type, `n` tokens on the map and `b` of them blockaded, `max(0, b - max(0, n - c))` cards are out (all of them when every
 * token is blockaded). Which card is picked, when that is not all of them, is random (the game's seeded RNG) and stored as
 * `GreatPersonItem.blockaded`, so it is stable between actions, replays and undos, and is public: only faceup cards are
 * picked, and a hidden card is neither counted nor marked. A type with no token on the map is untouched, as before: the
 * players may not track their tokens.
 *
 * `reconcileGreatPersonBlockades` is run by the server after every action and reads the resulting state only, so a token
 * freed, a figure moved, a card revealed, discarded or put back by an Undo all end in the right picks. It keeps cards that are
 * already out where it can and draws only for the difference.
 */

import { GREAT_PERSON_CARD_TYPES, greatPersonTokenCounts } from './blockade.js'
import type { GreatPersonItem, Item } from './item.js'
import { appendPublicLog } from './log.js'
import { shuffle } from './random.js'
import type { GameState, Playerhand } from './state.js'
import { withPlayer } from './state.js'

const isFaceupCard = (item: Item, type: string, player: Playerhand): item is GreatPersonItem =>
  item.kind === 'greatperson' &&
  item.type === type &&
  !item.hidden &&
  // A card still being chosen between is not the player's yet
  !player.pendingRewards.some((reward) => reward.candidateIds.includes(item.id))

/** How many of the `faceup` cards of a type are out of play, given the player's tokens of it on the map. */
export function cardsOutOfPlay(faceup: number, tokens: number, blockaded: number): number {
  if (tokens === 0 || faceup === 0) return 0
  if (blockaded === tokens) return faceup
  return Math.min(faceup, Math.max(0, blockaded - Math.max(0, tokens - faceup)))
}

/** The state with each player's blockaded Great Person cards marked and unmarked to match the board. */
export function reconcileGreatPersonBlockades(state: GameState): GameState {
  let next = state
  for (const player of state.players) {
    if (player.color === null) continue
    const hasCards = player.items.some((item) => item.kind === 'greatperson' && (!item.hidden || item.blockaded === true))
    if (!hasCards) continue
    next = reconcilePlayer(next, player.playerId)
  }
  return next
}

function reconcilePlayer(state: GameState, playerId: string): GameState {
  const player = state.players.find((candidate) => candidate.playerId === playerId)
  if (player === undefined) return state
  const counts = greatPersonTokenCounts(state, player)
  let rng = state.rng
  const flip = new Map<string, boolean>()

  // A mark on a card that is no longer faceup, or is being chosen between, means nothing
  for (const item of player.items) {
    if (item.kind !== 'greatperson' || item.blockaded !== true) continue
    if (item.hidden || player.pendingRewards.some((reward) => reward.candidateIds.includes(item.id))) flip.set(item.id, false)
  }

  for (const [, type] of GREAT_PERSON_CARD_TYPES) {
    const faceup = player.items.filter((item): item is GreatPersonItem => isFaceupCard(item, type, player))
    const count = counts[type] ?? { tokens: 0, blockaded: 0 }
    const need = cardsOutOfPlay(faceup.length, count.tokens, count.blockaded)
    const marked = faceup.filter((item) => item.blockaded === true)
    if (marked.length === need) continue
    if (marked.length > need) {
      const [picked, after] = shuffle(marked, rng)
      rng = after
      for (const item of picked.slice(0, marked.length - need)) flip.set(item.id, false)
    } else {
      const [picked, after] = shuffle(faceup.filter((item) => item.blockaded !== true), rng)
      rng = after
      for (const item of picked.slice(0, need - marked.length)) flip.set(item.id, true)
    }
  }
  if (flip.size === 0) return state

  const items = player.items.map((item): Item => {
    const to = flip.get(item.id)
    if (to === undefined || item.kind !== 'greatperson') return item
    const { blockaded: _old, ...rest } = item
    return to ? { ...rest, blockaded: true } : rest
  })
  let next = withPlayer({ ...state, rng }, { ...player, items })
  for (const item of player.items) {
    const to = flip.get(item.id)
    if (to === undefined || item.kind !== 'greatperson' || item.hidden) continue
    if (to === (item.blockaded === true)) continue
    next = appendPublicLog(
      next,
      player.username,
      player.playerId,
      to
        ? `loses ${item.name} while an enemy figure blockades a ${item.type ?? 'Great Person'} token (the card and its bonuses are out of play)`
        : `has ${item.name} back in play: the ${item.type ?? 'Great Person'} blockade no longer covers it`,
    )
  }
  return next
}
