/**
 * Wonders whose card text is a number the engine can apply (decisions.md, "Wonder effects"). Like the Statue of Zeus,
 * a wonder counts only for its explicit owner and not while it is blockaded. An obsolete wonder is disabled and has no owner.
 */

import { blockadedPieceIds } from './blockade.js'
import { activeWonderOwnerIds } from './coins.js'
import type { UnitItem } from './item.js'
import type { GameState } from './state.js'

/** The board asset id has an apostrophe in it, as the wonder table has. */
export const LEONARDOS_WORKSHOP_ASSET_ID = "wonders/leonardo'sworkshop"
/** Leonardo's Workshop: "Your unit cards never cost more than 5 hammers to build". */
export const LEONARDOS_WORKSHOP_UNIT_COST_CAP = 5

export const HIMEJI_ASSET_ID = 'wonders/himejisamuraicastle'
/** Himeji Samurai Castle: "Battle: All of your units are +1 strength". Strength is the unit's attack (`civ-strength.ts`). */
export const HIMEJI_STRENGTH = 1

/** Porcelain Tower: techs cost 5 less trade to research (`research-cost.ts`). */
export const PORCELAIN_TOWER_ASSET_ID = 'wonders/porcelaintower'

export const GREAT_WALL_ASSET_ID = 'wonders/greatwall'

/** The Pentagon: "Battle: Your units cannot be trumped" (`ArenaUnit.untrumpable`, `faceOffDamage`). */
export const PENTAGON_ASSET_ID = 'wonders/pentagon'

/** The Kremlin: "Any Time: Once per turn, you may spend any two resources instead of a spy" (`assisted-resources.ts`). */
export const KREMLIN_ASSET_ID = 'wonders/kremlin'

/** The Oracle: "Battle: Your opponent must play with his or her hand faceup for you to see". */
export const ORACLE_ASSET_ID = 'wonders/oracle'

/** Whether `playerId` owns the wonder and it is not blockaded by an enemy figure. */
export function ownsActiveWonder(state: GameState, playerId: string, assetId: string): boolean {
  return activeWonderOwnerIds(state.board.pieces, assetId, blockadedPieceIds(state)).has(playerId)
}

/**
 * What The Oracle shows its owner: the units its opponent has drawn for the battle and not yet placed in the arena, in the
 * battle the owner takes part in against another player. `undefined` when there is nothing to show: no battle, no active
 * Oracle, the owner is not in the battle, or the other side is the barbarians (nobody's hand). The units already placed
 * are in the arena for everyone.
 */
export function oracleSightOf(state: GameState, viewerId: string, opponentId: string): readonly UnitItem[] | undefined {
  const battle = state.battle
  if (battle === null || battle.attacker.kind !== 'player' || battle.defender.kind !== 'player') return undefined
  const sides = [battle.attacker.playerId, battle.defender.playerId]
  if (viewerId === opponentId || !sides.includes(viewerId) || !sides.includes(opponentId)) return undefined
  if (!ownsActiveWonder(state, viewerId, ORACLE_ASSET_ID)) return undefined
  return state.players.find((player) => player.playerId === opponentId)?.battlehand.filter((unit) => !unit.inBattle)
}
