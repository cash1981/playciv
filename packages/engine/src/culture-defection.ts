/**
 * Defection, Mass Defection and Wholesale Defection played against a move in the log. The cards are played in
 * Movement and "may interrupt a figure's movement", so the player picks the move of another player this turn and
 * the square of its route the figure is on when the card strikes: any square it left, passed or reached.
 *
 * Range (the card texts): a Defection square lies within 4 squares and a Mass Defection square within 6 squares,
 * without diagonals, of one of the player's own figures or cities. Wholesale Defection has no range.
 *
 * The card kills the figures of that move: Defection one, Mass Defection and Wholesale Defection up to two of the
 * figures that moved (a Great Person, or another figure that stands on the square, is still taken off by hand). They
 * leave the board at once, each a board entry of its own whose piece and place in the stack are kept on the record,
 * so an undo vote, or a cancel card that rewinds the game, gives them back, and a counter of that cancel takes them off
 * again with the rest of the rewound game.
 */

import { mapCellOf, pieceColorOf } from './blockade.js'
import type { Cell } from './blockade.js'
import { findPiece } from './board.js'
import { putPieceBackKeepingSheet, removePieceKeepingSheet } from './actions/board.js'
import type { BoardHistoryEntry, BoardPiece } from './board.js'
import { squareLabel } from './build-options.js'
import { blockingCells } from './empty-square.js'
import { figureBelongsTo } from './movement.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { GameState, Playerhand } from './state.js'
import { turnStatus } from './turn.js'

/** The cards and how far from the player's own figures and cities a square may be, `null` for no limit. */
export const DEFECTION_RANGES: ReadonlyMap<string, number | null> = new Map([
  ['Defection', 4],
  ['Mass Defection', 6],
  ['Wholesale Defection', null],
])

export const DEFECTION_CARDS: ReadonlySet<string> = new Set(DEFECTION_RANGES.keys())

/** How many of the figures that moved a card kills. */
export const DEFECTION_KILLS: ReadonlyMap<string, number> = new Map([
  ['Defection', 1],
  ['Mass Defection', 2],
  ['Wholesale Defection', 2],
])

/** A square of a recorded route, with whether the card reaches it. */
export interface DefectionSquare {
  readonly column: number
  readonly row: number
  readonly label: string
  readonly inRange: boolean
  /** Squares from the nearest own figure or city, without diagonals; absent when the player has neither on the map. */
  readonly distance?: number
}

/** A move of another player this turn, as the player sees it in the log. */
export interface DefectionTarget {
  /** The public log line of the move. */
  readonly logId: string
  readonly text: string
  readonly ownerId: string
  readonly ownerName: string
  /** The figures that moved, in the order of the board history. */
  readonly pieceIds: readonly string[]
  readonly figures: readonly string[]
  /** Where they stood at the start of the move and on each square entered. A move with no recorded route lists its two ends only. */
  readonly squares: readonly DefectionSquare[]
}

/** What the player chose: a move's log line and one square of it. */
export interface DefectionChoice {
  readonly logId: string
  readonly column: number
  readonly row: number
  /** The figures of the move to kill, when it has more than the card kills; otherwise all of them. */
  readonly pieceIds?: readonly string[]
}

/** What is kept on the record of the card. */
export interface DefectionEffect {
  readonly logId: string
  readonly ownerId: string
  readonly pieceIds: readonly string[]
  readonly square: { readonly column: number; readonly row: number; readonly label: string }
  /** The figures taken off the board, with their place in the stack and the board entry that did it, for the undo. */
  readonly removed: readonly { readonly piece: BoardPiece; readonly index: number; readonly historyId: string }[]
}

const keyOf = (cell: Cell): string => `${cell.column},${cell.row}`
const distanceBetween = (a: Cell, b: Cell): number => Math.abs(a.column - b.column) + Math.abs(a.row - b.row)

/** The squares of the player's own figures and cities on the map. */
function ownCells(state: GameState, player: Playerhand): readonly Cell[] {
  const colour = player.color?.toLowerCase()
  return state.board.pieces.flatMap((piece): readonly Cell[] => {
    if (piece.category === 'figure') {
      if (!figureBelongsTo(player, piece)) return []
      const at = mapCellOf(state.board, piece)
      return at === null ? [] : [at]
    }
    if (piece.category === 'city' && colour !== undefined && pieceColorOf(piece) === colour) return blockingCells(state.board, piece)
    return []
  })
}

const cellAt = (state: GameState, piece: BoardPiece, point: { readonly x: number; readonly y: number }): Cell | null =>
  mapCellOf(state.board, { ...piece, x: point.x, y: point.y })

interface TravelMove {
  readonly entry: BoardHistoryEntry
  readonly piece: BoardPiece
  readonly cells: readonly Cell[]
  /** Where the line of this move stands in the log. */
  readonly lineIndex: number
}

/**
 * The index of the public line a move wrote. It is counted into the entry's `logLength`, and lies between the end of
 * the entry before and its own end; a group move writes its line before its first entry, which the others share.
 */
function lineOf(state: GameState, first: number): number | undefined {
  const history = state.board.history
  const entry = history[first]
  if (entry === undefined) return undefined
  const from = history[first - 1]?.logLength ?? 0
  const prefix = `${entry.username} moved `
  for (let at = Math.min(entry.logLength, state.log.length) - 1; at >= from; at -= 1) {
    if (state.log[at]?.publicLog.startsWith(prefix)) return at
  }
  return undefined
}

/** The moves of figures this turn, each with the squares of its route, in the order they were made. */
function travelMoves(state: GameState): readonly TravelMove[] {
  const turn = turnStatus(state).currentTurn
  const history = state.board.history
  const moves: TravelMove[] = []
  history.forEach((entry, index) => {
    const change = entry.change
    if (change.kind !== 'move' || change.movement?.to?.reason !== 'travel' || change.movement.to.turn !== turn) return
    const piece = findPiece(state.board, change.pieceId)
    if (piece === undefined || piece.category !== 'figure') return
    const first = entry.group === undefined ? index : history.findIndex((candidate) => candidate.id === entry.group)
    const lineIndex = lineOf(state, first < 0 ? index : first)
    const start = cellAt(state, piece, change.from)
    const end = cellAt(state, piece, change.to)
    if (lineIndex === undefined || start === null || end === null) return
    // An exploration (same square) or a card move (movement untouched) keeps the reason 'travel' but writes no line of a move
    if (keyOf(start) === keyOf(end) || JSON.stringify(change.movement.from) === JSON.stringify(change.movement.to)) return
    // Without a recorded route only the ends are known: several routes were possible
    const entered = change.route === undefined || change.route.length === 0 ? [end] : change.route
    const cells = [start, ...entered].filter((cell, at, all) => at === 0 || keyOf(cell) !== keyOf(all[at - 1] as Cell))
    moves.push({ entry, piece, cells, lineIndex })
  })
  return moves
}

/**
 * The moves of other players this turn the card can be played against, one per log line (a group move is one line),
 * each with its squares and whether the card's range reaches them. A move the board Undo took back is not listed.
 */
export function defectionTargetsOf(state: GameState, player: Playerhand, name: string): readonly DefectionTarget[] {
  const range = DEFECTION_RANGES.get(name)
  if (range === undefined) return []
  const own = ownCells(state, player)
  const byLine = new Map<number, TravelMove[]>()
  for (const move of travelMoves(state)) {
    if (figureBelongsTo(player, move.piece)) continue
    byLine.set(move.lineIndex, [...(byLine.get(move.lineIndex) ?? []), move])
  }
  return [...byLine.entries()].flatMap(([lineIndex, moves]): readonly DefectionTarget[] => {
    const line = state.log[lineIndex]
    const lead = moves[0]
    const owner = lead === undefined ? undefined : state.players.find((candidate) => figureBelongsTo(candidate, lead.piece))
    if (line === undefined || lead === undefined || owner === undefined) return []
    // A group travels along one route; the figure that went farthest sets it
    const longest = moves.reduce((best, move) => (move.cells.length > best.cells.length ? move : best), lead)
    const squares = longest.cells.map((cell): DefectionSquare => {
      const nearest = own.length === 0 ? undefined : Math.min(...own.map((mine) => distanceBetween(mine, cell)))
      return {
        column: cell.column,
        row: cell.row,
        label: squareLabel(cell),
        inRange: range === null || (nearest !== undefined && nearest <= range),
        ...(nearest === undefined ? {} : { distance: nearest }),
      }
    })
    return [{
      logId: line.id,
      text: line.publicLog,
      ownerId: owner.playerId,
      ownerName: owner.username,
      pieceIds: moves.map((move) => move.piece.id),
      figures: moves.map((move) => move.piece.label),
      squares,
    }]
  })
}

export interface AppliedDefection {
  readonly state: GameState
  readonly effect: DefectionEffect
  readonly said: string
}

/** Checks the chosen move, square and figures against the card and takes the figures off the board. `Err` is a sentence for the player. */
export function applyDefection(
  state: GameState,
  player: Playerhand,
  name: string,
  choice: DefectionChoice | undefined,
  targets: readonly Playerhand[],
  at: string | undefined,
): Result<AppliedDefection | null, string> {
  if (!DEFECTION_CARDS.has(name) || choice === undefined) return ok(null)
  const target = defectionTargetsOf(state, player, name).find((candidate) => candidate.logId === choice.logId)
  if (target === undefined) return err('That move is not in the log any more, or it is not a move of another player this turn.')
  if (targets.length !== 1 || targets[0]?.playerId !== target.ownerId) {
    return err(`Name ${target.ownerName}, whose figure moved, and nobody else.`)
  }
  const square = target.squares.find((candidate) => candidate.column === choice.column && candidate.row === choice.row)
  if (square === undefined) return err(`${squareLabel(choice)} is not on the route of that move.`)
  if (!square.inRange) {
    const range = DEFECTION_RANGES.get(name)
    return err(
      `${square.label} is ${square.distance === undefined ? 'out of reach: you have no figure or city on the map' : `${square.distance} squares from your nearest figure or city`}, ` +
        `and ${name} reaches ${range ?? 0} squares (no diagonals).`,
    )
  }

  // The figures that die: all of the move when the card kills as many, else the ones the player chose
  const limit = DEFECTION_KILLS.get(name) ?? 1
  const chosen = choice.pieceIds ?? (target.pieceIds.length <= limit ? target.pieceIds : undefined)
  if (chosen === undefined) {
    return err(`${target.ownerName} moved ${target.pieceIds.length} figures together: choose ${limit === 1 ? 'the one' : `up to ${limit}`} that ${name} kills.`)
  }
  if (chosen.length === 0 || chosen.length > limit || new Set(chosen).size !== chosen.length || chosen.some((id) => !target.pieceIds.includes(id))) {
    return err(`${name} kills ${limit === 1 ? 'one figure' : `up to ${limit} figures`} of that move.`)
  }
  let working = state
  const removed: DefectionEffect['removed'][number][] = []
  for (const pieceId of chosen) {
    const piece = findPiece(working.board, pieceId)
    if (piece === undefined) return err('One of those figures is no longer on the board.')
    const taken = removePieceKeepingSheet(working, { playerId: player.playerId, pieceId, ...(at === undefined ? {} : { at }) })
    if (taken === undefined) return err('One of those figures could not be taken off the board.')
    working = taken.state
    removed.push({ piece, index: taken.index, historyId: taken.historyId })
  }
  const route = target.squares.map((candidate) => candidate.label).join(' → ')
  const labels = removed.map((entry) => entry.piece.label).join(', ')
  return ok({
    state: working,
    effect: {
      logId: target.logId,
      ownerId: target.ownerId,
      pieceIds: chosen,
      square: { column: square.column, row: square.row, label: square.label },
      removed,
    },
    said: `, striking ${target.ownerName}'s ${labels} on ${square.label} (its move ${route}) and taking ${removed.length === 1 ? 'it' : 'them'} off the board`,
  })
}

/** Puts the figures a Defection killed back, each at its old place in the stack, newest first. */
export function restoreDefection(
  state: GameState,
  effect: DefectionEffect,
  by: { readonly playerId: string; readonly at?: string },
): GameState {
  return [...(effect.removed ?? [])].reverse().reduce(
    (working, entry) => putPieceBackKeepingSheet(working, { playerId: by.playerId, piece: entry.piece, index: entry.index, ...(by.at === undefined ? {} : { at: by.at }) }),
    state,
  )
}
