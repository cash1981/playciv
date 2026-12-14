/**
 * The Russian civilization ability (issue #368): "Once per turn, the Russians may move an army or scout into an enemy city and
 * sacrifice that figure to research a tech known by that civilization for free. Armies sacrificed this way cannot also attack."
 *
 * A Russian figure that ends its move on the centre square of another player's city may be sacrificed (`sacrifice` on the
 * travel request) instead of attacking: the figure goes back to the supply and the player gets a free tech grant limited to the
 * revealed techs of the city's owner, learned in the same dialog as Thomas Edison's or Think Tank's. The grant is spent in the
 * Movement phase of the same turn, and never in Research. The move and the removal are two board entries, undone one after the other; the
 * grant carries the id of the removal's entry, so the board Undo finds it again, and that Undo is refused once a tech was
 * learned with it. The one use a turn is the grant itself: it is on the player's list for the turn it was given in.
 */

import type { Cell } from './blockade.js'
import { foreignCityAt } from './conquest.js'
import { figureKindOf } from './disband.js'
import { figureBelongsTo } from './movement.js'
import type { BoardPiece } from './board.js'
import type { GameState, Playerhand, TechGrant } from './state.js'
import { openPhaseOf } from './sot.js'
import { turnStatus } from './turn.js'

export const RUSSIANS = 'Russians'
export const RUSSIAN_SACRIFICE_SOURCE = 'Russian sacrifice'

/** The id of the free tech given by the sacrifice whose removal is the board history entry `historyId`. */
export const sacrificeGrantId = (historyId: string): string => `russian-sacrifice:${historyId}`

/** Whether the player has used the sacrifice in turn `turn` (and not taken it back). */
export const usedSacrificeIn = (player: Pick<Playerhand, 'techGrants'>, turn: number): boolean =>
  player.techGrants.some((grant) => grant.source === RUSSIAN_SACRIFICE_SOURCE && grant.turnNumber === turn)

/** Whether the player has used the sacrifice this turn (and not taken it back). */
export const sacrificedThisTurn = (state: GameState, player: Playerhand): boolean => usedSacrificeIn(player, turnStatus(state).currentTurn)

/**
 * The techs `viewer` may take from an owner with `ownerTechs`: the owner's revealed techs the viewer has not revealed. A tech the viewer holds hidden is
 * still on the list, as with the exchange cards: leaving it out would tell the others, through the log, that they hold it.
 */
export function stealableTechNames(ownerTechs: readonly { readonly name: string; readonly hidden: boolean }[], viewer: Pick<Playerhand, 'techsChosen'>): readonly string[] {
  const known = new Set(viewer.techsChosen.filter((tech) => !tech.hidden).map((tech) => tech.name))
  return ownerTechs
    .filter((tech) => !tech.hidden && !known.has(tech.name))
    .map((tech) => tech.name)
    .sort((a, b) => a.localeCompare(b))
}

export type SacrificePlan =
  | { readonly ok: true; readonly owner: Playerhand; readonly techNames: readonly string[] }
  | { readonly ok: false; readonly reason: string }

const refuse = (reason: string): SacrificePlan => ({ ok: false, reason })

/**
 * Whether `piece` standing on (or about to move to) `cell` may be sacrificed: a Russian army or scout, on the centre of another
 * player's city, not yet used this turn, the owner having a revealed tech the Russians have not revealed.
 */
export function planSacrifice(state: GameState, player: Playerhand, piece: BoardPiece, cell: Cell): SacrificePlan {
  if (player.civilization?.name !== RUSSIANS) return refuse('Only the Russians can sacrifice a figure for a tech.')
  if (figureKindOf(piece) === undefined || !figureBelongsTo(player, piece)) return refuse(`${piece.label} is not one of your figures.`)
  if (openPhaseOf(state, player.playerId) !== 'MOVEMENT') return refuse('A figure is sacrificed in the Movement phase: the free tech is learned there and not later.')
  if (sacrificedThisTurn(state, player)) return refuse('The Russians can sacrifice a figure only once per turn.')
  const found = foreignCityAt(state, player, cell)
  if (found === undefined) return refuse("A figure is sacrificed in another player's city: that square holds none.")
  const techNames = stealableTechNames(found.owner.techsChosen, player)
  if (techNames.length === 0) return refuse(`${found.owner.username} has no revealed tech you have not already revealed, so there is nothing to learn.`)
  return { ok: true, owner: found.owner, techNames }
}

/** The grant for a sacrifice: free techs of the city's owner, spent in Movement this turn. */
export function sacrificeGrant(state: GameState, player: Playerhand, historyId: string, techNames: readonly string[]): TechGrant {
  const heldHidden = player.techsChosen.filter((tech) => tech.hidden && techNames.includes(tech.name)).map((tech) => tech.name)
  return {
    id: sacrificeGrantId(historyId),
    source: RUSSIAN_SACRIFICE_SOURCE,
    level: null,
    turnNumber: turnStatus(state).currentTurn,
    allowedTechNames: techNames,
    phase: 'MOVEMENT',
    ...(heldHidden.length === 0 ? {} : { heldHidden }),
  }
}


