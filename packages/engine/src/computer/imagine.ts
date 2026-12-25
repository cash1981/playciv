/**
 * What the computer thinks with instead of the real game (issue #195): the same game with everything its player cannot see
 * replaced by a guess. The cards in the opponents' hidden hands and in the decks are one pool for each deck, dealt again at
 * random over the same places; face-down techs and policies become others their owner could hold; private notes, log lines and
 * rewards are gone, and so is the seed that decides the next draw.
 *
 * The pool is sorted before it is dealt, so the guess depends only on what the player can know and on `seed`: two games that
 * differ only in hidden things give the same one. Whatever the computer then does with it, engine functions included, cannot
 * reveal anything (`computer-imagine.test.ts`).
 */

import type { Item, SocialPolicyItem, TechItem, UnitItem } from '../item.js'
import type { Rng } from '../random.js'
import { shuffle } from '../random.js'
import type { GameState, Playerhand } from '../state.js'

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

export function imagine(state: GameState, playerId: string, seed: Rng): GameState {
  const hiddenCards = state.players
    .filter((p) => p.playerId !== playerId)
    .flatMap((p) => [...p.items.filter(isHiddenCard), ...p.barbarians.filter((unit) => !unit.inBattle)])
  const underTokens = state.underTokens ?? []
  const [dealt, afterCards] = redeal([...state.items, ...hiddenCards, ...underTokens.map(({ item }) => item)], seed)
  let rng = afterCards

  /** The card now in this place, with the marks of the place itself. */
  const at = <T extends Item>(place: T): T => {
    const card = dealt.get(place.id)
    if (card === undefined) return place
    const { hidden, ownerId } = place
    return { ...card, hidden, ownerId, ...('inBattle' in place ? { inBattle: place.inBattle } : {}) } as unknown as T
  }

  const guessTechs = (player: Playerhand): readonly TechItem[] => {
    const known = new Set(player.techsChosen.filter((tech) => !tech.hidden).map((tech) => tech.name))
    return player.techsChosen.map((tech) => {
      if (!tech.hidden) return tech
      const [options, after] = shuffle(state.techs.filter((o) => o.level === tech.level && !known.has(o.name)).sort(byId), rng)
      rng = after
      const guess = options[0]
      if (guess === undefined) return tech
      known.add(guess.name)
      return { ...tech, id: guess.id, name: guess.name, type: guess.type }
    })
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
      return { ...policy, id: guess.id, name: guess.name, type: guess.type, flipside: guess.flipside }
    })
  }

  const players = state.players.map((player): Playerhand => {
    if (player.playerId === playerId) return player
    const techsChosen = guessTechs(player)
    const revealed = new Set(player.techsChosen.filter((tech) => !tech.hidden).map((tech) => tech.name))
    const publicOnly = (record: Readonly<Record<string, number>>): Readonly<Record<string, number>> =>
      Object.fromEntries(Object.entries(record).filter(([name]) => revealed.has(name)))
    return {
      ...player,
      items: player.items.map(at),
      battlehand: player.battlehand.map((unit) => at<UnitItem>(unit)),
      barbarians: player.barbarians.map((unit) => at<UnitItem>(unit)),
      techsChosen,
      socialPolicies: guessPolicies(player),
      researchTurns: publicOnly(player.researchTurns),
      techGrants: [],
      pendingRewards: [],
      gamenote: null,
      email: null,
    }
  })

  return {
    ...state,
    items: state.items.map(at),
    ...(underTokens.length === 0 ? {} : { underTokens: underTokens.map((token) => ({ ...token, item: at(token.item) })) }),
    players,
    // Private lines are blanked, not dropped: rules that look back at the log read public lines by their place
    log: state.log.map((entry) => (entry.playerId === playerId || entry.privateLog === '' ? entry : { ...entry, privateLog: '', item: null })),
    logSecret: '',
    rng,
  }
}
