/**
 * Wonders whose card text is a number the engine can apply (decisions.md, "Wonder effects"). Like the Statue of Zeus,
 * a wonder counts only for its explicit owner and not while it is blockaded; whether it was made obsolete is not tracked.
 */

import { blockadedPieceIds } from './blockade.js'
import { activeWonderOwnerIds } from './coins.js'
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

/** Whether `playerId` owns the wonder and it is not blockaded by an enemy figure. */
export function ownsActiveWonder(state: GameState, playerId: string, assetId: string): boolean {
  return activeWonderOwnerIds(state.board.pieces, assetId, blockadedPieceIds(state)).has(playerId)
}
