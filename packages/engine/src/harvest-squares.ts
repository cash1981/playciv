/**
 * Each resource icon is harvested once a turn (human, 2026-12-26), by Feudalism or by a city. The extra action of Ada
 * Lovelace or Supply Drop, and Angkor Wat's second harvest, may take an icon again.
 *
 * A harvest is not tied to one square. It records every square its choice covered, and one more harvest fits as long as
 * all of the turn's harvests can still be given an icon of their own, so the player never has to pick a square.
 */

import type { GameState, Playerhand } from './state.js'
import { turnStatus } from './turn.js'

export interface IconHarvest {
  /** The record of the harvest; absent for the one being asked about. */
  readonly id?: string
  readonly resource: string
  readonly squares: readonly string[]
  /** Taken with a card's extra action: it may take an icon that another harvest of the turn holds. */
  readonly again?: boolean
  /** The city that harvested; absent for Feudalism. */
  readonly city?: string
  /** Angkor Wat's second harvest: it may share an icon with another harvest of its city. */
  readonly second?: boolean
}

const iconsOf = (harvest: IconHarvest): readonly string[] => harvest.squares.map((square) => `${harvest.resource}@${square}`)

/** The player's harvests in force this turn. One recorded before squares were kept is not counted. */
function harvestsOfThisTurn(state: GameState, player: Playerhand): readonly IconHarvest[] {
  const turn = turnStatus(state).currentTurn
  return state.assistedActions.flatMap((record): readonly IconHarvest[] => {
    const effect = record.effect
    if (record.status !== 'applied' || record.playerId !== player.playerId || record.turnNumber !== turn) return []
    if ((effect.kind !== 'harvest' && effect.kind !== 'feudalismHarvest') || effect.squares === undefined) return []
    const city = effect.kind === 'harvest' ? effect : undefined
    return [{
      id: record.id,
      resource: effect.resource.toLowerCase(),
      squares: effect.squares,
      ...(city === undefined ? {} : { city: city.cityPieceId }),
      ...(record.lovelaceCreditId !== undefined ? { again: true } : {}),
      ...(city?.pairedWith === undefined ? {} : { second: true }),
    }]
  })
}

/** Whether every harvest can be given one of its icons, no two the same (bipartite matching). */
function fits(demands: readonly (readonly string[])[]): boolean {
  const holder = new Map<string, number>()
  const give = (demand: number, seen: Set<string>): boolean =>
    (demands[demand] ?? []).some((icon) => {
      if (seen.has(icon)) return false
      seen.add(icon)
      const other = holder.get(icon)
      if (other !== undefined && !give(other, seen)) return false
      holder.set(icon, demand)
      return true
    })
  return demands.every((_, demand) => give(demand, new Set()))
}

interface Demand {
  /** The cities that took this harvest's icon: its own, and those that took it again. */
  readonly holders: readonly (string | undefined)[]
  readonly icons: readonly string[]
  /** Its place among the turn's harvests, in the order they were made. */
  readonly order: number
}

/** A harvest that needs no icon of its own when it can take one that another harvest holds. */
const mayShare = (harvest: IconHarvest): boolean => harvest.again === true || harvest.second === true

/** Whether each of `sharing` can take an icon again, from an earlier harvest that owns one, with every owner still having its own. */
function share(owners: readonly Demand[], sharing: readonly (IconHarvest & Demand)[]): boolean {
  const [next, ...rest] = sharing
  if (next === undefined) return fits(owners.map((owner) => owner.icons))
  const wanted = next.icons
  return owners.some((host, index) => {
    // Only what was taken before can be taken again. A card's extra action takes any harvest's icon, Angkor Wat's
    // second harvest only one of its own city's
    if (host.order > next.order || (next.again !== true && !host.holders.includes(next.city))) return false
    const shared = host.icons.filter((icon) => wanted.includes(icon))
    return shared.length > 0 && share(owners.map((owner, at) => (at === index ? { ...owner, icons: shared, holders: [...owner.holders, next.city] } : owner)), rest)
  })
}

/** Whether `next` fits beside the turn's harvests. */
export function iconLeftFor(state: GameState, player: Playerhand, next: IconHarvest): boolean {
  const all = [...harvestsOfThisTurn(state, player), next].map((harvest, order) => ({ ...harvest, icons: iconsOf(harvest), order, holders: [harvest.city] }))
  const maySharers = all.filter(mayShare)
  // Each of those takes an icon of its own or shares one: try every split
  const split = (index: number, owners: readonly Demand[], sharing: readonly (typeof all)[number][]): boolean => {
    const harvest = maySharers[index]
    if (harvest === undefined) return share(owners, sharing)
    return split(index + 1, [...owners, harvest], sharing) || split(index + 1, owners, [...sharing, harvest])
  }
  return split(0, all.filter((harvest) => !mayShare(harvest)), [])
}
