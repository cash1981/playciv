/**
 * Communism played after the fact (human 2026-12-24): the player picks a square another player's figure walked through
 * this turn. The game goes back to before the first such figure left it, the figure walks only as far as that square,
 * and the square is locked. Everything else done since that walk is undone, as the rewind of a cancellation does it.
 */
import { travelFigure } from './actions/board.js'
import type { Cell } from './blockade.js'
import { mapTop } from './board.js'
import type { Board, BoardChange, BoardPiece } from './board.js'
import { squareLabel } from './build-options.js'
import { figureBelongsTo } from './movement.js'
import type { FigureOwner } from './movement.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import { reshuffleChanged, rewind } from './rewind.js'
import type { GameState } from './state.js'
import { turnStatus } from './turn.js'

/** What is asked of another player: all of it is public, so the web can say what a square would do before it is chosen. */
export type PullBackPlayer = FigureOwner & {
  readonly playerId: string
  readonly username: string
}

export interface PulledFigure {
  readonly pieceId: string
  readonly label: string
  readonly ownerId: string
  readonly username: string
}

export interface CommunismPullBack {
  /** `rev` of the saved game to go back to. */
  readonly beforeRevision: number
  /** The board history entry of the first walk that left the square. */
  readonly historyIndex: number
  readonly figures: readonly PulledFigure[]
}

interface Walk {
  readonly index: number
  readonly pieceId: string
  /** The square it started on and every square it entered, in order. */
  readonly cells: readonly Cell[]
  readonly routed: boolean
  readonly rev: number | undefined
}

const same = (a: Cell, b: Cell): boolean => a.column === b.column && a.row === b.row

/** Every piece that is or has been on the board, so a figure that was disbanded or killed since is still known. */
function piecesEverOf(board: Board): ReadonlyMap<string, BoardPiece> {
  const pieces = new Map<string, BoardPiece>()
  for (const { change } of board.history) {
    if (change.kind === 'remove') pieces.set(change.piece.id, change.piece)
    if (change.kind === 'disband') pieces.set(change.figure.id, change.figure)
  }
  for (const piece of board.pieces) pieces.set(piece.id, piece)
  return pieces
}

/** This turn's walks of ordinary travel that are still on the board: those a rewind took back are left out. */
function walksOf(board: Board, pieces: ReadonlyMap<string, BoardPiece>, turnNumber: number): readonly Walk[] {
  let walks: readonly Walk[] = []
  // The walks on the board before each entry: an `undoOf` goes back to them, so taking one back gives its walks again
  const walksBefore: (readonly Walk[])[] = []
  board.history.forEach((entry, index) => {
    walksBefore.push(walks)
    const change: BoardChange = entry.change
    if (change.kind === 'undoOf') {
      walks = walksBefore[index - change.changes.length] ?? []
      return
    }
    if (change.kind !== 'move') return
    const after = change.movement?.to
    const before = change.movement?.from
    // A card that moves a figure spends no movement, so it is no walk
    if (after?.turn !== turnNumber || after.reason !== 'travel' || after.used <= (before?.turn === turnNumber ? before.used : 0)) return
    const piece = pieces.get(change.pieceId)
    if (piece === undefined) return
    const cellOf = (at: { readonly x: number; readonly y: number }): Cell => ({
      column: Math.floor((at.x + piece.width / 2) / board.squareSize),
      row: Math.floor((at.y + piece.height / 2 - mapTop(board)) / board.squareSize),
    })
    const start = cellOf(change.from)
    const end = cellOf(change.to)
    // Exploring spends movement and stays where it is
    if (change.route === undefined && same(start, end)) return
    walks = [...walks, { index, pieceId: piece.id, cells: [start, ...(change.route ?? [end])], routed: change.route !== undefined, rev: change.rev }]
  })
  return walks
}

/** For each figure of another player, its first walk that left `square`. */
function leavingWalks(
  board: Board, others: readonly PullBackPlayer[], turnNumber: number, square: Cell,
): { readonly walks: readonly Walk[]; readonly leaving: ReadonlyMap<string, { readonly walk: Walk; readonly owner: PullBackPlayer; readonly label: string }> } {
  const pieces = piecesEverOf(board)
  const walks = walksOf(board, pieces, turnNumber)
  const leaving = new Map<string, { walk: Walk; owner: PullBackPlayer; label: string }>()
  for (const walk of walks) {
    if (leaving.has(walk.pieceId) || walk.rev === undefined) continue
    const at = walk.cells.findIndex((cell) => same(cell, square))
    if (at < 0 || at === walk.cells.length - 1) continue
    const piece = pieces.get(walk.pieceId)
    const owner = piece === undefined ? undefined : others.find((other) => figureBelongsTo(other, piece))
    if (piece !== undefined && owner !== undefined) leaving.set(walk.pieceId, { walk, owner, label: piece.label })
  }
  return { walks, leaving }
}

/**
 * What locking `square` pulls back: the figures of the other players that walked out of it this turn, and the saved game
 * to go back to. `null` when no figure left it, so the square is only locked.
 */
export function communismPullBackOf(
  board: Board, others: readonly PullBackPlayer[], turnNumber: number, square: Cell,
): CommunismPullBack | null {
  const found = [...leavingWalks(board, others, turnNumber, square).leaving.values()]
  const first = found.reduce<(typeof found)[number] | undefined>((best, next) => best === undefined || next.walk.index < best.walk.index ? next : best, undefined)
  if (first?.walk.rev === undefined) return null
  return {
    beforeRevision: first.walk.rev,
    historyIndex: first.walk.index,
    figures: found.map(({ walk, owner, label }) => ({ pieceId: walk.pieceId, label, ownerId: owner.playerId, username: owner.username })),
  }
}

export const otherPlayersOf = (state: GameState, playerId: string): readonly PullBackPlayer[] =>
  state.players.filter((player) => player.playerId !== playerId)

/** The saved revision the server must load before Communism can be played on `square`; undefined when nothing is pulled back. */
export function communismRewindRevision(state: GameState, playerId: string, square: Cell): number | undefined {
  return communismPullBackOf(state.board, otherPlayersOf(state, playerId), turnStatus(state).currentTurn, square)?.beforeRevision
}

/** The saved game must be this game as it was before the walk: everything it holds is still here, in the same order. */
function isBaseline(state: GameState, baseline: GameState, pull: CommunismPullBack): boolean {
  const prefix = (before: readonly { readonly id: string }[], now: readonly { readonly id: string }[]): boolean =>
    before.length <= now.length && before.every((entry, index) => entry.id === now[index]?.id)
  return baseline.id === state.id && baseline.rev === pull.beforeRevision &&
    baseline.board.history.length <= pull.historyIndex &&
    prefix(baseline.board.history, state.board.history) && prefix(baseline.log, state.log) && prefix(baseline.assistedActions, state.assistedActions) &&
    turnStatus(baseline).currentTurn === turnStatus(state).currentTurn
}

export interface PulledBack {
  readonly state: GameState
  /** The figures left standing on the square. */
  readonly figures: readonly PulledFigure[]
  /** Figures whose walk could not be made again in the game gone back to: they stand where that game has them. */
  readonly left: readonly PulledFigure[]
}

/**
 * Goes back to `baseline` and walks each pulled figure again, the last walk only as far as `square`. Orders, notes and
 * the log stay, and the lines since then are marked undone. `Err` is a sentence for the player.
 */
export function pullBackTo(
  state: GameState, baseline: GameState | undefined, playerId: string, square: Cell, requestId: string, at: string | undefined,
): Result<PulledBack | null, string> {
  const turnNumber = turnStatus(state).currentTurn
  const others = otherPlayersOf(state, playerId)
  const pull = communismPullBackOf(state.board, others, turnNumber, square)
  if (pull === null) return ok(null)
  if (baseline === undefined || !isBaseline(state, baseline, pull)) return err('The game as it was before that move is not saved, so no figure can be moved back.')
  if (baseline.players.length !== state.players.length || !baseline.players.every((p) => state.players.some((q) => q.playerId === p.playerId))) {
    return err('A player has joined or left since that move, so no figure can be moved back.')
  }
  if ((baseline.cancellations?.events.length ?? 0) !== (state.cancellations?.events.length ?? 0)) {
    return err('A card or action has been cancelled since that move, so no figure can be moved back.')
  }

  const { walks, leaving } = leavingWalks(state.board, others, turnNumber, square)
  const { cancellations: _rewound, ...rewound } = reshuffleChanged(rewind(state, baseline, turnNumber, null, requestId), state)
  void _rewound
  // A rewind for Communism is no cancellation: that history is left exactly as it was
  let next: GameState = { ...rewound, ...(state.cancellations === undefined ? {} : { cancellations: state.cancellations }) }

  // A figure built, or a tile explored, after the first walk is gone again: a walk that needed it cannot be made again.
  // The first figure's walk is the one gone back to, so only that one must stand on the square
  const first = walks.find((walk) => walk.index === pull.historyIndex)?.pieceId
  const failed = new Set<string>()
  for (const walk of walks) {
    const pulled = leaving.get(walk.pieceId)
    // What the saved game already holds is not walked again, and nothing after the walk that left the square is
    if (pulled === undefined || failed.has(walk.pieceId) || walk.index < baseline.board.history.length || walk.index > pulled.walk.index) continue
    const cells = walk.index === pulled.walk.index ? walk.cells.slice(1, walk.cells.findIndex((cell) => same(cell, square)) + 1) : walk.cells.slice(1)
    const end = cells.at(-1)
    if (end === undefined) continue
    const moved = travelFigure(next, {
      playerId: pulled.owner.playerId, pieceId: walk.pieceId, column: end.column, row: end.row, announce: false, replayed: true,
      ...(walk.routed ? { route: cells } : {}), ...(at === undefined ? {} : { at }),
    })
    if (moved.ok) next = moved.value
    else if (walk.pieceId === first) return err(`${pulled.owner.username}'s ${pulled.label} cannot be left on ${squareLabel(square)}. Choose another square.`)
    else failed.add(walk.pieceId)
  }
  // No board Undo may take a replayed walk back: the figure would be off the square and could walk round it
  next = { ...next, board: { ...next.board, redo: [], undoFloor: next.board.history.length } }
  return ok({
    state: next,
    figures: pull.figures.filter((figure) => !failed.has(figure.pieceId)),
    left: pull.figures.filter((figure) => failed.has(figure.pieceId)),
  })
}
