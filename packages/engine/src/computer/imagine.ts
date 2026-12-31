/**
 * What the computer thinks with instead of the real game (issue #195): the same game with everything its player cannot see
 * replaced by a guess. The cards in the opponents' hidden hands and in the decks are one pool for each deck, dealt again at
 * random over the same places; which units an opponent drew for a battle is guessed too; face-down techs and policies become
 * others their owner could hold; private notes, orders, log lines and rewards are gone, and so are the seeds of coming draws.
 *
 * The pool is sorted before it is dealt, so the guess depends only on what the player can know and on `seed`: two games that
 * differ only in hidden things give the same one. Whatever the computer then does with it, engine functions included, cannot
 * reveal anything (`computer.test.ts`).
 *
 * Left as it is: the bookkeeping that names cards by id only (`assistedActions`, `tokenCollections`, `startedBattles`,
 * `barbarianDiscards`). The rules use it to take things back, and nothing in this folder may read a card's identity from it,
 * with one exception: what the player's own Zheng He set aside under a hut or village was shown to it, and is not guessed.
 */

import { isUnit } from '../item.js'
import type { Item, SocialPolicyItem, TechItem, UnitItem } from '../item.js'
import type { Rng } from '../random.js'
import { shuffle } from '../random.js'
import type { GameState, Playerhand, UnderToken } from '../state.js'
import { pyramidNoRoomReason } from '../tech-pyramid.js'
import { TURN_PHASES } from '../turn.js'
import type { PlayerTurn } from '../turn.js'
import { oracleSightOf } from '../wonder-effects.js'

const byId = (a: { readonly id: string }, b: { readonly id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Hidden in an opponent's hand. A unit in the arena is public, although its card in the hand still counts as hidden. */
const isHiddenCard = (item: Item): boolean => item.hidden && !('inBattle' in item && item.inBattle)

/** Deals `pool` over the places of `slots`, deck by deck. A card keeps what belongs to its place: whether it is hidden and whose it is. */
function redeal(slots: readonly Item[], rng: Rng): readonly [ReadonlyMap<string, Item>, Rng] {
  const dealt = new Map<string, Item>()
  let next = rng
  for (const sheet of [...new Set(slots.map((item) => item.sheetName))].sort()) {
    const places = slots.filter((item) => item.sheetName === sheet)
    const [cards, after] = shuffle([...places].sort(byId), next)
    next = after
    places.forEach((place, index) => dealt.set(place.id, cards[index] ?? place))
  }
  return [dealt, next]
}

/** Face-up cards first, then the hidden ones deck by deck: the order of a hand tells when each card was drawn. */
const inPublicOrder = (items: readonly Item[]): readonly Item[] => [
  ...items.filter((item) => !isHiddenCard(item)).sort(byId),
  ...items.filter(isHiddenCard).sort((a, b) => (a.sheetName < b.sheetName ? -1 : a.sheetName > b.sheetName ? 1 : 0)),
]

const withoutPrivateOrders = (turn: PlayerTurn): PlayerTurn => ({
  ...turn,
  orders: Object.fromEntries(TURN_PHASES.map((phase) => [phase, turn.revealed[phase] ? turn.orders[phase] : ''])) as PlayerTurn['orders'],
})

/**
 * The huts and villages set aside that the player knows: what its own Zheng He put there, while it lies under the same piece.
 * What an earlier look of someone else had set aside it saw too, but which of those were on the map then is not recorded.
 */
export function tokensSeen(state: GameState, playerId: string): readonly UnderToken[] {
  const tokenKey = ({ pieceId, item }: UnderToken): string => `${pieceId}:${item.id}`
  const bound = new Set(state.assistedActions.flatMap((record) =>
    record.playerId === playerId && record.status === 'applied' && record.effect.kind === 'playCard'
      ? (record.effect.zhengHe?.bound ?? []).map(tokenKey)
      : []))
  return (state.underTokens ?? []).filter((token) => bound.has(tokenKey(token)))
}

export function imagine(state: GameState, playerId: string, seed: Rng): GameState {
  // The Oracle shows its owner what the other side has drawn for the battle
  const seen = new Set(
    state.players.flatMap((p) => oracleSightOf(state, playerId, p.playerId)?.units ?? []).map((unit) => unit.id),
  )
  const isUnknown = (item: Item): boolean => isHiddenCard(item) && !seen.has(item.id)
  const hiddenCards = state.players
    .filter((p) => p.playerId !== playerId)
    .flatMap((p) => [...inPublicOrder(p.items).filter(isUnknown), ...p.barbarians.filter((unit) => !unit.inBattle && !seen.has(unit.id))])
  const underTokens = state.underTokens ?? []
  const looked = new Set(tokensSeen(state, playerId))
  const unseen = underTokens.filter((token) => !looked.has(token))
  const [dealt, afterCards] = redeal([...state.items, ...hiddenCards, ...unseen.map(({ item }) => item)], seed)
  let rng = afterCards

  /** The card now in this place, with the marks of the place itself. */
  const at = <T extends Item>(place: T): T => {
    const card = dealt.get(place.id)
    if (card === undefined) return place
    const { hidden, ownerId } = place
    return { ...card, hidden, ownerId, ...('inBattle' in place ? { inBattle: place.inBattle } : {}) } as unknown as T
  }

  /** Only how many face-down techs there are is public, not their levels: each becomes one that fits the pyramid. */
  const guessTechs = (player: Playerhand): readonly TechItem[] => {
    const techs = player.techsChosen.filter((tech) => !tech.hidden)
    for (const _hidden of player.techsChosen.filter((tech) => tech.hidden)) {
      const isOpen = (tech: TechItem): boolean => !techs.some((known) => known.name === tech.name)
      const fits = (tech: TechItem): boolean => isOpen(tech) && pyramidNoRoomReason(techs, tech.level) === undefined
      const fitting = state.techs.filter(fits)
      const [options, after] = shuffle([...(fitting.length > 0 ? fitting : state.techs.filter(isOpen))].sort(byId), rng)
      rng = after
      const [guess] = options
      if (guess !== undefined) techs.push({ ...guess, hidden: true, ownerId: player.playerId })
    }
    return techs
  }
  const guessPolicies = (player: Playerhand): readonly SocialPolicyItem[] => {
    const known = new Set(player.socialPolicies.filter((p) => !p.hidden).flatMap((p) => [p.name, p.flipside]))
    return player.socialPolicies.map((policy) => {
      if (!policy.hidden) return policy
      const [options, after] = shuffle(state.socialPolicies.filter((o) => !known.has(o.name)).sort(byId), rng)
      rng = after
      const guess = options[0]
      if (guess === undefined) return policy
      known.add(guess.name).add(guess.flipside)
      return { ...guess, hidden: true, ownerId: policy.ownerId }
    })
  }

  /** The units drawn for a battle and not yet played: any of the hand's, as only their number is public. */
  const guessBattlehand = (player: Playerhand, hand: readonly Item[]): readonly UnitItem[] => {
    const played = player.battlehand.filter((unit) => unit.inBattle || seen.has(unit.id))
    const taken = new Set(played.map((unit) => unit.id))
    const [units, after] = shuffle(hand.filter(isUnit).filter((unit) => !unit.inBattle && !taken.has(unit.id)).sort(byId), rng)
    rng = after
    return [...played, ...units.slice(0, player.battlehand.length - played.length)]
  }

  const players = state.players.map((player): Playerhand => {
    if (player.playerId === playerId) return player
    const techsChosen = guessTechs(player)
    const revealed = new Set(player.techsChosen.filter((tech) => !tech.hidden).map((tech) => tech.name))
    const publicOnly = (record: Readonly<Record<string, number>>): Readonly<Record<string, number>> =>
      Object.fromEntries(Object.entries(record).filter(([name]) => revealed.has(name)))
    const items = inPublicOrder(player.items).map(at)
    return {
      ...player,
      items,
      battlehand: guessBattlehand(player, items),
      barbarians: player.barbarians.map((unit) => at<UnitItem>(unit)),
      techsChosen,
      socialPolicies: guessPolicies(player),
      pyramidPlacements: player.pyramidPlacements.map(({ slot }) => ({ slot, name: '' })),
      playerTurns: player.playerTurns.map(withoutPrivateOrders),
      researchTurns: publicOnly(player.researchTurns),
      techRevealTurns: publicOnly(player.techRevealTurns),
      techGrants: [],
      pendingRewards: [],
      gamenote: null,
      email: null,
    }
  })

  return {
    ...state,
    items: state.items.map(at),
    ...(underTokens.length === 0
      ? {}
      : { underTokens: underTokens.map((token) => (looked.has(token) ? token : { ...token, item: at(token.item) })) }),
    players,
    // Private lines are blanked, not dropped: rules that look back at the log read public lines by their place
    log: state.log.map((entry) => (entry.playerId === playerId || entry.privateLog === '' ? entry : { ...entry, privateLog: '', item: null })),
    ...(state.lootClaims === undefined ? {} : { lootClaims: state.lootClaims.map((claim) => ({ ...claim, rng })) }),
    logSecret: '',
    rng,
  }
}
