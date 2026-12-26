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
  /** An extra action took an icon again, so it needs none of its own. */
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
      ...(city?.again === true ? { again: true } : {}),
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

/** Whether `next` can still have an icon of its own beside the turn's harvests. */
export function iconLeftFor(state: GameState, player: Playerhand, next: IconHarvest): boolean {
  const all = [...harvestsOfThisTurn(state, player), next]
  const owing = all.filter((harvest) => harvest.again !== true)
  // Angkor Wat's second harvest may be "from the same square twice": try it sharing an icon of its city's other harvest
  const second = owing.find((harvest) => harvest.second === true)
  if (second !== undefined) {
    const rest = owing.filter((harvest) => harvest !== second)
    const shares = all.some((first) => {
      if (first === second || first.city !== second.city) return false
      const shared = iconsOf(first).filter((icon) => iconsOf(second).includes(icon))
      return shared.length > 0 && fits(rest.map((harvest) => (harvest === first ? shared : iconsOf(harvest))))
    })
    if (shares) return true
  }
  return fits(owing.map(iconsOf))
}
