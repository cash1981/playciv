/**
 * Sabotage, Catastrophe and Disaster: culture events that destroy buildings and "return them to the market". They are
 * played from the map like the Defection cards (`culture-defection.ts`): the player clicks a square that holds a building
 * of another player, a popup confirms, and the building leaves the board at once. Buildings are not counted on a
 * supply sheet, so the building is back in the market when its piece is off the board.
 *
 * Reach (the card texts, see `card-reach.ts`): Sabotage and Catastrophe choose one building within 4 and 6 squares, without
 * diagonals, of one of the player's own figures or cities, as if the figure could walk there. Disaster has no limit and
 * destroys up to two buildings of any other player or players, in the same or in different squares.
 *
 * Only buildings count, not wonders, and never one of the player's own (Disaster's text says "any other player"; Sabotage and Catastrophe follow Defection). A
 * building's owner is the owner of the city it stands in the outskirts of, else the player who placed it. Each building
 * is a board entry of its own whose piece and place in the stack are kept on the record, so an undo vote, or a cancel card
 * that rewinds the game, gives it back, and a counter of that cancel takes it off again.
 */

import { mapCellOf, pieceOwnerColorLookup } from './blockade.js'
import type { Cell } from './blockade.js'
import { buildingNameOf } from './building-data.js'
import { squareLabel } from './build-options.js'
import { distanceFromOrigins, inReach, reachOrigins } from './card-reach.js'
import { putBackOnBoard, takeOffBoard } from './card-removal.js'
import type { RemovedPiece } from './card-removal.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { GameState, Playerhand } from './state.js'

/** What a card reaches: how far from the player's figures and cities (`null`: anywhere), and how many buildings it destroys. */
export interface SabotageRule {
  readonly range: number | null
  readonly destroys: number
}

export const SABOTAGE_RULES: ReadonlyMap<string, SabotageRule> = new Map([
  ['Sabotage', { range: 4, destroys: 1 }],
  ['Catastrophe', { range: 6, destroys: 1 }],
  ['Disaster', { range: null, destroys: 2 }],
])

export const SABOTAGE_CARDS: ReadonlySet<string> = new Set(SABOTAGE_RULES.keys())

/** A building of another player that a card can destroy. */
export interface SabotageBuilding {
  readonly id: string
  readonly label: string
  readonly ownerId: string
  readonly ownerName: string
}

/** A map square that holds a building the card can destroy. */
export interface SabotageSquare {
  readonly column: number
  readonly row: number
  readonly label: string
  /** Squares from the nearest own figure or city, without diagonals; absent when the player has neither on the map. */
  readonly distance?: number
  readonly buildings: readonly SabotageBuilding[]
}

/** What the player chose: the buildings to destroy, wherever they stand. */
export interface SabotageChoice {
  readonly pieceIds: readonly string[]
}

/** What is kept on the record of the card. */
export interface SabotageEffect {
  readonly ownerIds: readonly string[]
  readonly pieceIds: readonly string[]
  /** The buildings taken off the board, with their place in the stack and the board entry that did it, for the undo. */
  readonly removed: readonly RemovedPiece[]
}

const keyOf = (cell: Cell): string => `${cell.column},${cell.row}`

/** Every square holding a building of another player, with its distance from the player's reach. */
function candidateSquares(state: GameState, player: Playerhand): readonly SabotageSquare[] {
  const origins = reachOrigins(state, player)
  // One index of the board for every building asked about
  const ownerColorOf = pieceOwnerColorLookup(state)
  const bySquare = new Map<string, { cell: Cell; buildings: SabotageBuilding[] }>()
  for (const piece of state.board.pieces) {
    if (piece.category !== 'building') continue
    const cell = mapCellOf(state.board, piece)
    const colour = cell === null ? undefined : ownerColorOf(piece)
    const owner =
      colour === undefined ? undefined : state.players.find((candidate) => candidate.playerId !== player.playerId && candidate.color?.toLowerCase() === colour)
    if (cell === null || owner === undefined) continue
    const found = bySquare.get(keyOf(cell)) ?? { cell, buildings: [] }
    found.buildings.push({ id: piece.id, label: buildingNameOf(piece.assetId) ?? piece.label, ownerId: owner.playerId, ownerName: owner.username })
    bySquare.set(keyOf(cell), found)
  }
  return [...bySquare.values()].map(({ cell, buildings }): SabotageSquare => {
    const distance = distanceFromOrigins(origins, cell)
    return { column: cell.column, row: cell.row, label: squareLabel(cell), ...(distance === undefined ? {} : { distance }), buildings }
  })
}

/** The squares the card reaches that hold a building of another player, in map order. */
export function sabotageSquaresOf(state: GameState, player: Playerhand, name: string): readonly SabotageSquare[] {
  const rule = SABOTAGE_RULES.get(name)
  if (rule === undefined) return []
  return candidateSquares(state, player)
    .filter((square) => inReach(square.distance, rule.range))
    .sort((a, b) => a.row - b.row || a.column - b.column)
}

export interface AppliedSabotage {
  readonly state: GameState
  readonly effect: SabotageEffect
  readonly said: string
}

/** Checks the chosen buildings against the card and takes them off the board. `Err` is a sentence for the player. */
export function applySabotage(
  state: GameState,
  player: Playerhand,
  name: string,
  choice: SabotageChoice | undefined,
  targets: readonly Playerhand[],
  at: string | undefined,
): Result<AppliedSabotage | null, string> {
  const rule = SABOTAGE_RULES.get(name)
  if (rule === undefined || choice === undefined) return ok(null)
  const squares = candidateSquares(state, player)
  const chosen = choice.pieceIds.flatMap((id) =>
    squares.flatMap((square) => square.buildings.filter((candidate) => candidate.id === id).map((building) => ({ square, building }))),
  )
  if (choice.pieceIds.length === 0 || new Set(choice.pieceIds).size !== choice.pieceIds.length || chosen.length !== choice.pieceIds.length) {
    return err(`Choose the buildings of other players that ${name} destroys.`)
  }
  if (chosen.length > rule.destroys) return err(`${name} destroys ${rule.destroys === 1 ? 'one building' : `up to ${rule.destroys} buildings`}.`)
  const far = chosen.find((entry) => !inReach(entry.square.distance, rule.range))
  if (far !== undefined) {
    return err(
      `The ${far.building.label} on ${far.square.label} is ${far.square.distance === undefined ? 'out of reach: you have no figure or city on the map' : `${far.square.distance} squares from your nearest figure or city`}, ` +
        `and ${name} reaches ${rule.range ?? 0} squares (no diagonals).`,
    )
  }
  const owners = [...new Set(chosen.map((entry) => entry.building.ownerId))]
  if (targets.length !== owners.length || !owners.every((owner) => targets.some((target) => target.playerId === owner))) {
    const named = [...new Map(chosen.map((entry) => [entry.building.ownerId, entry.building.ownerName])).values()].join(' and ')
    return err(`Name ${named}, whose ${chosen.length === 1 ? 'building is' : 'buildings are'} destroyed, and nobody else.`)
  }

  const taken = takeOffBoard(state, player.playerId, chosen.map((entry) => entry.building.id), at)
  if (!taken.ok) return err(taken.error.replace('pieces', 'buildings'))
  const list = chosen.map((entry) => `${entry.building.ownerName}'s ${entry.building.label} on ${entry.square.label}`).join(' and ')
  return ok({
    state: taken.value.state,
    effect: { ownerIds: owners, pieceIds: chosen.map((entry) => entry.building.id), removed: taken.value.removed },
    said: `, destroying ${list} and returning ${chosen.length === 1 ? 'it' : 'them'} to the market`,
  })
}

/** Puts the buildings a card destroyed back (see `putBackOnBoard`). */
export function restoreSabotage(
  state: GameState,
  effect: SabotageEffect,
  by: { readonly playerId: string; readonly at?: string },
): GameState {
  return putBackOnBoard(state, effect.removed, by)
}
