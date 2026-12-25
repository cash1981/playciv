/**
 * The credits of the "Free building" house rule (issue #477): every tech a player has learned that unlocks a building
 * without a star (one a city may hold alongside others) gives that building once, for free.
 *
 * A credit is not stored: it is a revealed tech in the player's list, other than the civilization's starting tech, with
 * no applied `houseFreeBuild:<tech>` record (`assisted-house-free-building.ts`). So it arrives however the tech is
 * learned (research, a free tech, a stolen one), a hidden tech gives nothing away, and undoing the build gives it back.
 */

import { BUILDING_TECH_UNLOCKS, BUILDING_UPGRADES, LIMITED_BUILDINGS } from './building-data.js'
import { hasHouseRule } from './house-rules.js'
import type { GameState, Playerhand } from './state.js'

export type HouseFreeBuildKind = `houseFreeBuild:${string}`

export const houseFreeBuildKind = (techName: string): HouseFreeBuildKind => `houseFreeBuild:${techName}`

const unstarredUnlockOf = (techName: string): string | undefined =>
  Object.hasOwn(BUILDING_TECH_UNLOCKS, techName)
    ? BUILDING_TECH_UNLOCKS[techName]?.find((assetId) => !LIMITED_BUILDINGS.has(assetId))
    : undefined

/** Every tech that can give a free building, in the unlock table's order. */
export const FREE_BUILDING_TECHS: readonly string[] = Object.keys(BUILDING_TECH_UNLOCKS).filter(
  (techName) => unstarredUnlockOf(techName) !== undefined,
)

/** Whether the free building of this tech stands (built and not undone). */
export const freeBuildingUsed = (state: GameState, playerId: string, techName: string): boolean =>
  state.assistedActions.some(
    (record) => record.status === 'applied' && record.playerId === playerId && record.kind === houseFreeBuildKind(techName),
  )

/** Why a tech cannot be taken from the player now: its free building stands. `undefined` when it can. */
export const freeBuildingTechBlock = (state: GameState, playerId: string, techName: string): string | undefined =>
  freeBuildingUsed(state, playerId, techName)
    ? `The free building from ${techName} is built. Undo it first (on its log line).`
    : undefined

/** The techs whose free building the player still has to build. Empty without the house rule. */
export function freeBuildingTechsOf(state: GameState, player: Playerhand): readonly string[] {
  if (!hasHouseRule(state, 'freeBuilding')) return []
  const starting = player.civilization?.startingTech.name
  return player.techsChosen
    .filter((tech) => !tech.hidden && tech.name !== starting)
    .map((tech) => tech.name)
    .filter((name) => unstarredUnlockOf(name) !== undefined && !freeBuildingUsed(state, player.playerId, name))
}

/**
 * The building the tech's credit builds now: the one it unlocks, or that one's upgraded form once a revealed tech
 * unlocks it (only the upgraded form can be built then, as in Build).
 */
export function freeBuildingAssetOf(player: Playerhand, techName: string): string | undefined {
  const assetId = unstarredUnlockOf(techName)
  if (assetId === undefined) return undefined
  const upgrade = BUILDING_UPGRADES[assetId]
  const upgradeKnown =
    upgrade !== undefined &&
    player.techsChosen.some((tech) => !tech.hidden && BUILDING_TECH_UNLOCKS[tech.name]?.includes(upgrade) === true)
  return upgradeKnown ? upgrade : assetId
}
