/**
 * The warning for a tech the player's pyramid has no room for (a level II tech needs two more level I techs than level II ones, and so
 * on). Placement is bookkeeping, so it is only a warning: the player can go on anyway, as when drawing out of turn.
 */

import { pyramidNoRoomReason } from '@civ/engine'

import type { PlayerView } from '../lib/api.js'

/** Why the viewer's own pyramid has no room for a tech of `level`, or `undefined` when it has (or there is no pyramid to read). */
export function techRoomWarning(you: PlayerView['you'], level: number): string | undefined {
  if (you === null || you === undefined) return undefined
  return pyramidNoRoomReason([...you.techsChosen, ...you.pyramidPlacements.map((placement) => ({ slot: placement.slot }))], level)
}

/** The question asked before researching or learning a tech with no room, or `undefined` when there is room. */
export function noRoomQuestion(you: PlayerView['you'], tech: { readonly name: string; readonly level: number }): string | undefined {
  const reason = techRoomWarning(you, tech.level)
  return reason === undefined ? undefined : `${reason} Add ${tech.name} to your techs anyway?`
}
