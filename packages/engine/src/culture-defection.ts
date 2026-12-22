/**
 * Defection, Mass Defection and Wholesale Defection. The cards are played in Movement and "may interrupt a figure's
 * movement", so they strike the board as it stands: the player picks a square on the map that holds figures of
 * another player, and which of them die.
 *
 * Reach (the card texts, see `card-reach.ts`): a Defection figure stands within 4 squares and a Mass Defection square
 * within 6 squares, without diagonals, of one of the player's own figures or cities, as if the figure could walk there
 * (water, huts, buildings and other figures do not matter). Wholesale Defection has no limit.
 *
 * Defection kills one figure (an army or a scout, never a Great Person). Mass Defection and Wholesale Defection kill a
 * Great Person or up to two figures in the chosen square. The figures leave the board at once, each a board entry of
 * its own whose piece and place in the stack are kept on the record, so an undo vote, or a cancel card that rewinds the
 * game, gives them back, and a counter of that cancel takes them off again with the rest of the rewound game.
 */

import { mapCellOf, pieceOwnerColorLookup } from './blockade.js'
import type { Cell } from './blockade.js'
import type { BoardPiece } from './board.js'
import { squareLabel } from './build-options.js'
import { putBackOnBoard, takeOffBoard } from './card-removal.js'
import type { RemovedPiece } from './card-removal.js'
import { distanceFromOrigins, inReach, reachOrigins } from './card-reach.js'
import { discardKilledCard, killCancellersOf, markersAwaitingKill } from './great-person-kill.js'
import type { Item } from './item.js'
import { figureBelongsTo } from './movement.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { GameState, Playerhand } from './state.js'

/** What a Defection card reaches: how far from the player's figures and cities (`null`: anywhere), and what it kills. */
export interface DefectionRule {
  readonly range: number | null
  /** The most figures it kills in the chosen square. */
  readonly kills: number
  /** Whether it may kill a Great Person instead of figures. */
  readonly greatPerson: boolean
}

export const DEFECTION_RULES: ReadonlyMap<string, DefectionRule> = new Map([
  ['Defection', { range: 4, kills: 1, greatPerson: false }],
  ['Mass Defection', { range: 6, kills: 2, greatPerson: true }],
  ['Wholesale Defection', { range: null, kills: 2, greatPerson: true }],
])

export const DEFECTION_CARDS: ReadonlySet<string> = new Set(DEFECTION_RULES.keys())

/** A figure or Great Person of another player that a card can strike. */
export interface DefectionFigure {
  readonly id: string
  readonly label: string
  readonly kind: 'figure' | 'greatperson'
  readonly ownerId: string
  readonly ownerName: string
}

/** A map square that holds something the card can strike. */
export interface DefectionSquare {
  readonly column: number
  readonly row: number
  readonly label: string
  /** Squares from the nearest own figure or city, without diagonals; absent when the player has neither on the map. */
  readonly distance?: number
  readonly figures: readonly DefectionFigure[]
}

/** What the player chose: a square and the figures in it to kill. */
export interface DefectionChoice {
  readonly column: number
  readonly row: number
  readonly pieceIds: readonly string[]
}

/** What is kept on the record of the card. */
export interface DefectionEffect {
  readonly ownerId: string
  readonly pieceIds: readonly string[]
  readonly square: { readonly column: number; readonly row: number; readonly label: string }
  /** The figures taken off the board, with their place in the stack and the board entry that did it, for the undo. */
  readonly removed: readonly RemovedPiece[]
  readonly waiting?: { readonly players: readonly string[]; readonly assetId: string }
  readonly card?: Item
  readonly resultLogId?: string
}

const keyOf = (cell: Cell): string => `${cell.column},${cell.row}`

/** The owner of a piece of another player: a figure's by its colour, a Great Person's by the city it stands at. */
function strikableOwner(
  state: GameState,
  player: Playerhand,
  piece: BoardPiece,
  rule: DefectionRule,
  ownerColorOf: (piece: BoardPiece) => string | undefined,
): Playerhand | undefined {
  if (piece.category === 'figure') return state.players.find((candidate) => candidate.playerId !== player.playerId && figureBelongsTo(candidate, piece))
  if (piece.category === 'greatperson' && rule.greatPerson) {
    const colour = ownerColorOf(piece)
    return colour === undefined ? undefined : state.players.find((candidate) => candidate.playerId !== player.playerId && candidate.color?.toLowerCase() === colour)
  }
  return undefined
}

/** Every square holding a figure (or, when the card may, a Great Person) of another player, with its distance from the player's reach. */
function candidateSquares(state: GameState, player: Playerhand, rule: DefectionRule): readonly DefectionSquare[] {
  const origins = reachOrigins(state, player)
  // One index of the board for every Great Person asked about
  const ownerColorOf = pieceOwnerColorLookup(state)
  const bySquare = new Map<string, { cell: Cell; figures: DefectionFigure[] }>()
  const doomed = markersAwaitingKill(state)
  for (const piece of state.board.pieces) {
    if (doomed.has(piece.id)) continue
    const owner = strikableOwner(state, player, piece, rule, ownerColorOf)
    const cell = owner === undefined ? null : mapCellOf(state.board, piece)
    if (owner === undefined || cell === null) continue
    const found = bySquare.get(keyOf(cell)) ?? { cell, figures: [] }
    found.figures.push({ id: piece.id, label: piece.label, kind: piece.category === 'figure' ? 'figure' : 'greatperson', ownerId: owner.playerId, ownerName: owner.username })
    bySquare.set(keyOf(cell), found)
  }
  return [...bySquare.values()].map(({ cell, figures }): DefectionSquare => {
    const distance = distanceFromOrigins(origins, cell)
    return { column: cell.column, row: cell.row, label: squareLabel(cell), ...(distance === undefined ? {} : { distance }), figures }
  })
}

/** The squares the card reaches that hold a figure (or Great Person) of another player, in map order. */
export function defectionSquaresOf(state: GameState, player: Playerhand, name: string): readonly DefectionSquare[] {
  const rule = DEFECTION_RULES.get(name)
  if (rule === undefined) return []
  return candidateSquares(state, player, rule)
    .filter((square) => inReach(square.distance, rule.range))
    .sort((a, b) => a.row - b.row || a.column - b.column)
}

export interface AppliedDefection {
  readonly state: GameState
  readonly effect: DefectionEffect
  readonly said: string
}

/** Checks the chosen square and figures against the card and takes the figures off the board. `Err` is a sentence for the player. */
export function applyDefection(
  state: GameState,
  player: Playerhand,
  name: string,
  choice: DefectionChoice | undefined,
  targets: readonly Playerhand[],
  at: string | undefined,
): Result<AppliedDefection | null, string> {
  const rule = DEFECTION_RULES.get(name)
  if (rule === undefined || choice === undefined) return ok(null)
  const label = squareLabel(choice)
  const square = candidateSquares(state, player, rule).find((candidate) => candidate.column === choice.column && candidate.row === choice.row)
  if (square === undefined) {
    return err(`${label} holds no ${rule.greatPerson ? 'figure or Great Person' : 'figure'} of another player.`)
  }
  if (!inReach(square.distance, rule.range)) {
    return err(
      `${label} is ${square.distance === undefined ? 'out of reach: you have no figure or city on the map' : `${square.distance} squares from your nearest figure or city`}, ` +
        `and ${name} reaches ${rule.range ?? 0} squares (no diagonals).`,
    )
  }
  const chosen = choice.pieceIds.map((id) => square.figures.find((figure) => figure.id === id))
  if (choice.pieceIds.length === 0 || new Set(choice.pieceIds).size !== choice.pieceIds.length || chosen.some((figure) => figure === undefined)) {
    return err(`Choose the figures on ${label} that ${name} kills.`)
  }
  const struck = chosen as readonly DefectionFigure[]
  const greatPeople = struck.filter((figure) => figure.kind === 'greatperson')
  const limit = rule.greatPerson ? `a Great Person or up to ${rule.kills} figures` : 'one figure'
  if (struck.length > rule.kills || (greatPeople.length > 0 && struck.length > 1)) {
    return err(`${name} kills ${limit} in the chosen square.`)
  }
  const owner = struck[0]?.ownerId
  if (struck.some((figure) => figure.ownerId !== owner)) return err('Choose figures of one player: the card names whose figures are killed.')
  if (targets.length !== 1 || targets[0]?.playerId !== owner) {
    return err(`Name ${struck[0]?.ownerName ?? 'the owner'}, whose ${struck[0]?.kind === 'greatperson' ? 'Great Person' : 'figure'} is struck, and nobody else.`)
  }

  const effect = { ownerId: owner ?? '', pieceIds: struck.map((figure) => figure.id), square: { column: square.column, row: square.row, label } }
  const person = greatPeople.length === 0 ? undefined : state.board.pieces.find((piece) => piece.id === greatPeople[0]?.id)
  // A killed Great Person costs a card, which shows it to everyone: that waits until nobody cancels (issue #470)
  const asked = person === undefined ? [] : killCancellersOf(state, player, effect.ownerId)
  if (person !== undefined && asked.length > 0) {
    return ok({
      state,
      effect: { ...effect, removed: [], waiting: { players: asked, assetId: person.assetId } },
      said: `, striking ${struck[0]?.ownerName ?? 'the owner'}'s ${person.label} on ${label}; those who could cancel it are asked first`,
    })
  }

  const taken = takeOffBoard(state, player.playerId, struck.map((figure) => figure.id), at, 'figures')
  if (!taken.ok) return err(taken.error)
  const { state: working, removed } = taken.value
  const labels = removed.map((entry) => entry.piece.label).join(', ')
  const lost = person === undefined ? null : discardKilledCard(working, effect.ownerId, person.assetId)
  return ok({
    state: lost?.state ?? working,
    effect: { ...effect, removed, ...(lost === null ? {} : { card: lost.card }) },
    said:
      `, striking ${struck[0]?.ownerName ?? 'the owner'}'s ${labels} on ${label} and taking ${removed.length === 1 ? 'it' : 'them'} off the board` +
      (lost === null ? '' : `; ${lost.said}`),
  })
}

/** Puts the figures a Defection killed back (see `putBackOnBoard`). */
export function restoreDefection(
  state: GameState,
  effect: DefectionEffect,
  by: { readonly playerId: string; readonly at?: string },
): GameState {
  return putBackOnBoard(state, effect.removed, by)
}
