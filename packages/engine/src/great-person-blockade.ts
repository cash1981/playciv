/**
 * Which Great Person card a blockade puts out of play (issue #418).
 *
 * The rule has two parts. FAQ 2.0 (p. 5): a card's ability works while the player has at least one token of its type that is
 * not blockaded, and not while every token of the type is blockaded; that is `blockadedGreatPersonTypes`. The human adds that
 * a player may hold only as many cards of a type as they have tokens of it (a card with no token is not allowed), so each
 * blockaded token takes one card out of play once the tokens left over for the cards are used up. With `c` cards of a
 * type in the hand (hidden ones too, human: the rule is about every card the player holds), `n` tokens on the map and `b` of them
 * blockaded, `max(0, b - max(0, n - c))` cards are out (all of them when every token is blockaded). Which card is picked,
 * when that is not all of them, is random (the game's seeded RNG) and stored as `GreatPersonItem.blockaded`, so it is stable
 * between actions, replays and undos. A hidden card carries its mark like any other, but the mark reaches only its owner
 * (opponents see card counts, never types or marks) and nothing is logged for it. A type with no token on the map is
 * untouched, as before: the players may not track their tokens.
 *
 * `reconcileGreatPersonBlockades` is run by the server after every action and reads the resulting state only, so a token
 * freed, a figure moved, a card revealed, discarded or put back by an Undo all end in the right picks. It keeps cards that are
 * already out where it can and draws only for the difference.
 */

import { GREAT_PERSON_CARD_TYPES, cardsOutOfPlay, greatPersonTokenCounts } from './blockade.js'
import type { GreatPersonItem, Item } from './item.js'
import { appendPublicLog } from './log.js'
import { shuffle } from './random.js'
import type { GameState, Playerhand } from './state.js'
import { withPlayer } from './state.js'

export { cardsOutOfPlay }

/** A card of the type in the hand, hidden or not: the rule counts every card the player holds (human, #418). */
const isCardOfType = (item: Item, type: string, player: Playerhand): item is GreatPersonItem =>
  item.kind === 'greatperson' &&
  item.type === type &&
  // A card still being chosen between is not the player's yet
  !player.pendingRewards.some((reward) => reward.candidateIds.includes(item.id))

/** The state with each player's blockaded Great Person cards marked and unmarked to match the board. */
export function reconcileGreatPersonBlockades(state: GameState): GameState {
  let next = state
  for (const player of state.players) {
    if (player.color === null) continue
    if (!player.items.some((item) => item.kind === 'greatperson')) continue
    next = reconcilePlayer(next, player.playerId)
  }
  return clearStaleMarks(next)
}

/** A card that left a hand (discarded, back in the deck) carries no mark into its next hand. */
function clearStaleMarks(state: GameState): GameState {
  const marked = (item: Item): boolean => item.kind === 'greatperson' && item.blockaded === true
  if (!state.discardedItems.some(marked) && !state.items.some(marked)) return state
  const clear = (item: Item): Item => {
    if (item.kind !== 'greatperson' || item.blockaded !== true) return item
    const { blockaded: _old, ...rest } = item
    return rest
  }
  return { ...state, discardedItems: state.discardedItems.map(clear), items: state.items.map(clear) }
}

function reconcilePlayer(state: GameState, playerId: string): GameState {
  const player = state.players.find((candidate) => candidate.playerId === playerId)
  if (player === undefined) return state
  const counts = greatPersonTokenCounts(state, player)
  let rng = state.rng
  const flip = new Map<string, boolean>()
  // Cards picked out of a larger set, for the log: "a random hidden card" against "a hidden card" when all of them go
  const randomIds = new Set<string>()

  // A mark on a card that is being chosen between means nothing
  for (const item of player.items) {
    if (item.kind !== 'greatperson' || item.blockaded !== true) continue
    if (player.pendingRewards.some((reward) => reward.candidateIds.includes(item.id))) flip.set(item.id, false)
  }

  for (const [, type] of GREAT_PERSON_CARD_TYPES) {
    const cards = player.items.filter((item): item is GreatPersonItem => isCardOfType(item, type, player))
    const count = counts[type] ?? { tokens: 0, blockaded: 0 }
    const need = cardsOutOfPlay(cards.length, count.tokens, count.blockaded)
    const marked = cards.filter((item) => item.blockaded === true)
    if (marked.length === need) continue
    if (marked.length > need) {
      const [picked, after] = shuffle(marked, rng)
      rng = after
      for (const item of picked.slice(0, marked.length - need)) flip.set(item.id, false)
    } else {
      const candidates = cards.filter((item) => item.blockaded !== true)
      const [picked, after] = shuffle(candidates, rng)
      rng = after
      const chosen = picked.slice(0, need - marked.length)
      for (const item of chosen) {
        flip.set(item.id, true)
        if (chosen.length < candidates.length) randomIds.add(item.id)
      }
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
    if (to === undefined || item.kind !== 'greatperson') continue
    if (to === (item.blockaded === true)) continue
    next = appendPublicLog(next, player.username, player.playerId, logText(item, to, randomIds.has(item.id)))
  }
  return next
}

/**
 * The public line for a card that goes out of play or comes back. A faceup card is named; a hidden card is not, but its type is
 * (the human wants that said): "a random hidden Artist or Thinker Great Person card" when the blockade picked it out of several,
 * "a hidden Artist or Thinker Great Person card" when every card of the type goes. The card and all its abilities and bonuses are off while it is out.
 */
function logText(item: GreatPersonItem, disabled: boolean, random: boolean): string {
  const type = item.type ?? 'Great Person'
  if (item.hidden) {
    const card = `${random && disabled ? 'a random hidden' : 'a hidden'} ${type} Great Person card`
    return disabled ? `has ${card} disabled by a blockade` : `has ${card} enabled again`
  }
  return disabled
    ? `has ${type} Great Person card ${item.name} disabled by a blockade (the card and all its abilities and bonuses are off)`
    : `has ${type} Great Person card ${item.name} enabled again (the blockade no longer covers it)`
}
