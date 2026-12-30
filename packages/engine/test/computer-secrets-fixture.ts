import { isUnit } from '../src/item.js'
import type { Item } from '../src/item.js'
import { shuffle } from '../src/random.js'
import type { GameState, Playerhand } from '../src/state.js'

/**
 * The same game with everything `playerId` cannot see changed: other cards of the same decks in the opponent's hand and in the
 * decks, the hand in another order, other units of it drawn for the battle, other hidden techs of other levels, other hidden
 * policies, another private log, note, orders and seeds.
 */
export function withOtherSecrets(state: GameState, playerId: string): GameState {
  const isSecret = (item: Item): boolean => item.hidden && !('inBattle' in item && item.inBattle)
  const places = [...state.items, ...state.players.filter((p) => p.playerId !== playerId).flatMap((p) => p.items.filter(isSecret))]
  const dealt = new Map<string, Item>()
  for (const sheet of new Set(places.map((item) => item.sheetName))) {
    const here = places.filter((item) => item.sheetName === sheet)
    const [mixed] = shuffle(here, 4711)
    here.forEach((place, index) => dealt.set(place.id, { ...(mixed[index] ?? place), hidden: place.hidden, ownerId: place.ownerId } as Item))
  }
  const swap = (item: Item): Item => dealt.get(item.id) ?? item
  const players = state.players.map((player): Playerhand => {
    if (player.playerId === playerId) return player
    const known = new Set(player.techsChosen.map((tech) => tech.name))
    const techsChosen = player.techsChosen.map((tech) => {
      const other = tech.hidden ? state.techs.find((option) => option.level !== tech.level && !known.has(option.name)) : undefined
      if (other === undefined) return tech
      known.add(other.name)
      return { ...other, hidden: true, ownerId: tech.ownerId }
    })
    const socialPolicies = player.socialPolicies.map((policy) => {
      const other = policy.hidden ? state.socialPolicies.find((option) => option.name === policy.flipside) : undefined
      return other === undefined ? policy : { ...other, hidden: true, ownerId: policy.ownerId }
    })
    const items = player.items.map((item) => (isSecret(item) ? swap(item) : item)).reverse()
    // As many units drawn for the battle, but others: the last of the hand instead of the ones that were drawn
    const played = player.battlehand.filter((unit) => unit.inBattle)
    const drawn = items.filter(isUnit).filter((unit) => !unit.inBattle).slice(-(player.battlehand.length - played.length) || Infinity)
    return {
      ...player,
      items,
      battlehand: [...played, ...drawn],
      techsChosen,
      socialPolicies,
      gamenote: 'I plan to attack',
      pyramidPlacements: player.pyramidPlacements.map((placement) => ({ ...placement, name: 'Another tech' })),
      playerTurns: player.playerTurns.map((turn) => (turn.revealed.CM ? turn : { ...turn, orders: { ...turn.orders, CM: 'Build an army' } })),
    }
  })
  return {
    ...state,
    items: state.items.map(swap),
    players,
    log: state.log.map((entry) => (entry.playerId === playerId || entry.privateLog === '' ? entry : { ...entry, privateLog: 'something else' })),
    logSecret: 'another secret',
    rng: state.rng + 1,
    ...(state.lootClaims === undefined ? {} : { lootClaims: state.lootClaims.map((claim) => ({ ...claim, rng: claim.rng + 1 })) }),
  }
}
