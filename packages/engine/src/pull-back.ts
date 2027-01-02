/**
 * Communism and the Defection cards played after the fact (human 2026-12-24): a square another player's figure walked
 * through this turn is picked. The game goes back to before the first walk that has to be taken back, the figure walks
 * only as far as that square, and there it is locked (Communism) or struck (Defection). Everything else done since that
 * walk is undone, as the rewind of a cancellation does it.
 */
import { placeWalkedFigure, travelFigure } from './actions/board.js'
import type { TravelFigureInput } from './actions/board.js'
import { travelFigureCollecting } from './actions/token-collection.js'
import { mapCellOf } from './blockade.js'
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
import { mapTokensOf } from './zheng-he.js'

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

export interface PullBack {
  /** `rev` of the saved game to go back to. */
  readonly beforeRevision: number
  /** The board history entry of the first walk that left the square. */
  readonly historyIndex: number
  readonly figures: readonly PulledFigure[]
}

export interface Walk {
  readonly index: number
  readonly pieceId: string
  /** The square it started on and every square it entered, in order. */
  readonly cells: readonly Cell[]
  readonly routed: boolean
  readonly rev: number | undefined
}

/** A figure to leave on the square: the walk that takes it there. */
interface Target {
  readonly walk: Walk
  readonly owner: PullBackPlayer
  readonly label: string
  /** The walk is made again only as far as the square, which it went on past; `false` when all of it is made again. */
  readonly left: boolean
}

const same = (a: Cell, b: Cell): boolean => a.column === b.column && a.row === b.row

/** Every piece that is or has been on the board, so a figure that was disbanded or killed since is still known. */
export function piecesEverOf(board: Board): ReadonlyMap<string, BoardPiece> {
  const pieces = new Map<string, BoardPiece>()
  for (const { change } of board.history) {
    if (change.kind === 'remove') pieces.set(change.piece.id, change.piece)
    if (change.kind === 'disband') pieces.set(change.figure.id, change.figure)
  }
  for (const piece of board.pieces) pieces.set(piece.id, piece)
  return pieces
}

/** This turn's walks of ordinary travel that are still on the board: those a rewind took back are left out. */
export function walksOf(board: Board, pieces: ReadonlyMap<string, BoardPiece>, turnNumber: number): readonly Walk[] {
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

/** The figures whose moves the action behind `walk` ended. A stack's first step holds them for all its figures. */
function endedBy(board: Board, walk: Walk): ReadonlySet<string> {
  return new Set(board.history.flatMap(({ change }, index) =>
    change.kind === 'move' && (index === walk.index || (walk.rev !== undefined && change.rev === walk.rev))
      ? (change.stilled ?? []).map((entry) => entry.pieceId)
      : []))
}

/** For each figure of another player, its first walk that left `square`. */
function leavingTargets(
  walks: readonly Walk[], pieces: ReadonlyMap<string, BoardPiece>, others: readonly PullBackPlayer[], square: Cell,
): ReadonlyMap<string, Target> {
  const targets = new Map<string, Target>()
  for (const walk of walks) {
    if (targets.has(walk.pieceId) || walk.rev === undefined) continue
    const at = walk.cells.findIndex((cell) => same(cell, square))
    if (at < 0 || at === walk.cells.length - 1) continue
    const piece = pieces.get(walk.pieceId)
    const owner = piece === undefined ? undefined : others.find((other) => figureBelongsTo(other, piece))
    if (piece !== undefined && owner !== undefined) targets.set(walk.pieceId, { walk, owner, label: piece.label, left: true })
  }
  return targets
}

const standsOn = (board: Board, pieceId: string, square: Cell): boolean => {
  const piece = board.pieces.find((candidate) => candidate.id === pieceId)
  const cell = piece === undefined ? null : mapCellOf(board, piece)
  return cell !== null && same(cell, square)
}

/**
 * What Communism walks again. A figure that came back and stands on the square is where it is to be locked, so it asks for
 * no rewind; when another one does, its walks are made again in full.
 */
function communismTargets(
  board: Board, walks: readonly Walk[], pieces: ReadonlyMap<string, BoardPiece>, others: readonly PullBackPlayer[], square: Cell,
): { readonly targets: ReadonlyMap<string, Target>; readonly rewinding: readonly Target[] } {
  const targets = new Map(leavingTargets(walks, pieces, others, square))
  const rewinding: Target[] = []
  for (const [pieceId, target] of targets) {
    if (!standsOn(board, pieceId, square)) {
      rewinding.push(target)
      continue
    }
    const last = walks.filter((walk) => walk.pieceId === pieceId).at(-1)
    const end = last?.cells.at(-1)
    if (last !== undefined && end !== undefined && same(end, square)) targets.set(pieceId, { ...target, walk: last, left: false })
  }
  return { targets, rewinding }
}

const figuresOf = (targets: Iterable<Target>): readonly PulledFigure[] =>
  [...targets].map(({ walk, owner, label }) => ({ pieceId: walk.pieceId, label, ownerId: owner.playerId, username: owner.username }))

/** The saved game to go back to for these walks: the one before the first of them. */
function pullOf(targets: readonly Target[]): PullBack | null {
  const first = targets.reduce<Target | undefined>((best, next) => best === undefined || next.walk.index < best.walk.index ? next : best, undefined)
  if (first?.walk.rev === undefined) return null
  return { beforeRevision: first.walk.rev, historyIndex: first.walk.index, figures: figuresOf(targets) }
}

/**
 * What locking `square` pulls back: the figures of the other players that walked out of it this turn, and the saved game
 * to go back to. `null` when no figure left it, so the square is only locked.
 */
export function communismPullBackOf(
  board: Board, others: readonly PullBackPlayer[], turnNumber: number, square: Cell,
): PullBack | null {
  const pieces = piecesEverOf(board)
  return pullOf(communismTargets(board, walksOf(board, pieces, turnNumber), pieces, others, square).rewinding)
}

export const otherPlayersOf = (state: GameState, playerId: string): readonly PullBackPlayer[] =>
  state.players.filter((player) => player.playerId !== playerId)

/** The saved revision the server must load before Communism can be played on `square`; undefined when nothing is pulled back. */
export function communismRewindRevision(state: GameState, playerId: string, square: Cell): number | undefined {
  return communismPullBackOf(state.board, otherPlayersOf(state, playerId), turnStatus(state).currentTurn, square)?.beforeRevision
}

/**
 * Whether the walk did more than move the figure when it arrived, so that striking it there must take the walk back. A
 * group moves as entries of one group, so what any of them took on arrival counts for each.
 */
export function arrivalDidSomething(board: Board, walk: Walk): boolean {
  const entry = board.history[walk.index]
  if (entry === undefined) return false
  const onBoard = new Set(board.history.map((other) => other.id))
  return board.history.some((other) => other.playerId === entry.playerId &&
    (other.id === entry.id || (entry.group !== undefined && other.group === entry.group)) &&
    other.eventful !== undefined && (other.eventful === true || onBoard.has(other.eventful)))
}

/**
 * The walks that put the figures a Defection chose on `square`: for one still standing there the walk that brought it, for
 * one that has gone the first walk that left it. `rewinding` are those that cannot be struck in the game as it stands.
 */
function struckTargets(
  state: GameState, walks: readonly Walk[], pieces: ReadonlyMap<string, BoardPiece>, others: readonly PullBackPlayer[], square: Cell, pieceIds: readonly string[],
): { readonly targets: ReadonlyMap<string, Target>; readonly rewinding: readonly Target[] } {
  const leaving = leavingTargets(walks, pieces, others, square)
  const targets = new Map<string, Target>()
  const rewinding: Target[] = []
  for (const pieceId of pieceIds) {
    const piece = state.board.pieces.find((candidate) => candidate.id === pieceId)
    if (standsOn(state.board, pieceId, square)) {
      const walk = walks.filter((candidate) => candidate.pieceId === pieceId).at(-1)
      const owner = others.find((other) => piece !== undefined && figureBelongsTo(other, piece))
      const end = walk?.cells.at(-1)
      if (walk === undefined || walk.rev === undefined || owner === undefined || piece === undefined || end === undefined || !same(end, square)) continue
      const target = { walk, owner, label: piece.label, left: false }
      targets.set(pieceId, target)
      if (arrivalDidSomething(state.board, walk)) rewinding.push(target)
    } else {
      const target = leaving.get(pieceId)
      if (target === undefined) continue
      targets.set(pieceId, target)
      rewinding.push(target)
    }
  }
  return { targets, rewinding }
}

/** The saved revision the server must load before a Defection can be played on this choice; undefined when nothing is taken back. */
export function defectionRewindRevision(
  state: GameState, playerId: string, choice: Cell & { readonly pieceIds: readonly string[] },
): number | undefined {
  const pieces = piecesEverOf(state.board)
  const walks = walksOf(state.board, pieces, turnStatus(state).currentTurn)
  return pullOf(struckTargets(state, walks, pieces, otherPlayersOf(state, playerId), choice, choice.pieceIds).rewinding)?.beforeRevision
}

/** The saved game must be this game as it was before the walk: everything it holds is still here, in the same order. */
function isBaseline(state: GameState, baseline: GameState, pull: PullBack): boolean {
  const prefix = (before: readonly { readonly id: string }[], now: readonly { readonly id: string }[]): boolean =>
    before.length <= now.length && before.every((entry, index) => entry.id === now[index]?.id)
  return baseline.id === state.id && baseline.rev === pull.beforeRevision &&
    baseline.board.history.length <= pull.historyIndex &&
    prefix(baseline.board.history, state.board.history) && prefix(baseline.log, state.log) && prefix(baseline.assistedActions, state.assistedActions) &&
    turnStatus(baseline).currentTurn === turnStatus(state).currentTurn
}

/**
 * The walk that now ends on the square: a figure forced to stop on a hut or relic takes it (rules 281 and 283; a village
 * starts no fight). Its battle and scouts are the caller's to settle.
 */
function walkAsFarAsSquare(state: GameState, input: TravelFigureInput) {
  const village = mapTokensOf(state.board).some((token) => token.sheet === 'VILLAGES' && same(token.cell, input))
  return travelFigureCollecting(state, { ...input, collectToken: !village, noContactBattle: true })
}

export interface PulledBack {
  readonly state: GameState
  /** The figures left standing on the square. */
  readonly figures: readonly PulledFigure[]
  /** Figures whose walk could not be made again in the game gone back to: they stand where that game has them. */
  readonly left: readonly PulledFigure[]
  /** The walks made again that ended on the square: what arriving there starts is settled by the caller. */
  readonly arrivals: readonly { readonly playerId: string; readonly pieceId: string; readonly historyIndex: number }[]
}

export interface PullBackRequest {
  /** Who plays the Communism or the Defection. */
  readonly playerId: string
  readonly square: Cell
  /** The figures a Defection strikes; without them every figure of another player that left the square (Communism). */
  readonly pieceIds?: readonly string[]
  readonly requestId: string
  readonly at: string | undefined
}

/**
 * Goes back to `baseline` and walks each figure again, the last walk only as far as the square. Orders, notes and the
 * log stay, and the lines since then are marked undone. `null` when the game as it stands already will do. `Err` is a
 * sentence for the player.
 */
export function pullBackTo(state: GameState, baseline: GameState | undefined, request: PullBackRequest): Result<PulledBack | null, string> {
  const { playerId, square, pieceIds, requestId, at } = request
  const turnNumber = turnStatus(state).currentTurn
  const others = otherPlayersOf(state, playerId)
  const pieces = piecesEverOf(state.board)
  const walks = walksOf(state.board, pieces, turnNumber)
  const struck = pieceIds === undefined ? undefined : struckTargets(state, walks, pieces, others, square, pieceIds)
  const { targets, rewinding } = struck ?? communismTargets(state.board, walks, pieces, others, square)
  const pull = pullOf(rewinding)
  if (pull === null) return ok(null)
  if (baseline === undefined || !isBaseline(state, baseline, pull)) return err('The game as it was before that move is not saved, so no figure can be moved back.')
  if (baseline.players.length !== state.players.length || !baseline.players.every((p) => state.players.some((q) => q.playerId === p.playerId))) {
    return err('A player has joined or left since that move, so no figure can be moved back.')
  }
  if ((baseline.cancellations?.events.length ?? 0) !== (state.cancellations?.events.length ?? 0)) {
    return err('A card or action has been cancelled since that move, so no figure can be moved back.')
  }

  const { cancellations: _rewound, ...rewound } = reshuffleChanged(rewind(state, baseline, turnNumber, null, requestId), state)
  void _rewound
  // This rewind is no cancellation: that history is left exactly as it was
  let next: GameState = { ...rewound, ...(state.cancellations === undefined ? {} : { cancellations: state.cancellations }) }

  // A figure built, or a tile explored, after the first walk is gone again: a walk that needed it cannot be made again
  // A figure with no movement recorded since that game stands as that game has it, so any walk made again comes after its own
  const movedSince = new Set(state.board.history.slice(baseline.board.history.length).flatMap(({ change }) =>
    change.kind === 'move' && change.movement !== undefined ? [change.pieceId] : []))
  const failed = new Set<string>()
  const arrivals: { playerId: string; pieceId: string; historyIndex: number }[] = []
  for (const walk of walks) {
    const target = targets.get(walk.pieceId)
    // What the saved game already holds is not walked again, and nothing after the walk to the square is
    if (target === undefined || failed.has(walk.pieceId) || walk.index < baseline.board.history.length || walk.index > target.walk.index) continue
    const last = walk.index === target.walk.index
    const cells = last && target.left ? walk.cells.slice(1, walk.cells.findIndex((cell) => same(cell, square)) + 1) : walk.cells.slice(1)
    const end = cells.at(-1)
    if (end === undefined) continue
    const historyIndex = next.board.history.length
    // A walk made again ends the moves it ended the first time, and that of every figure that has not moved since
    const ended = endedBy(state.board, walk)
    const stills = (pieceId: string): boolean => ended.has(pieceId) || !movedSince.has(pieceId)
    const first = state.board.history[walk.index]?.change
    const grouped = first?.kind === 'move' && first.movement?.to?.grouped === true
    const input: TravelFigureInput = {
      playerId: target.owner.playerId, pieceId: walk.pieceId, column: end.column, row: end.row, announce: false, replayed: true, stills, ...(grouped ? { grouped } : {}),
      ...(walk.routed ? { route: cells } : {}), ...(at === undefined ? {} : { at }),
    }
    // A Defection strikes a figure wherever on its way it is, so there it need not be allowed to stop
    const moved = last && pieceIds !== undefined
      ? placeWalkedFigure(next, { playerId: target.owner.playerId, pieceId: walk.pieceId, route: cells, stills, ...(grouped ? { grouped } : {}), ...(at === undefined ? {} : { at }) })
      : last ? walkAsFarAsSquare(next, input) : travelFigure(next, input)
    if (!moved.ok) failed.add(walk.pieceId)
    else {
      next = moved.value
      if (last) arrivals.push({ playerId: target.owner.playerId, pieceId: walk.pieceId, historyIndex })
    }
  }
  const all = figuresOf(targets.values())
  // Of a Communism only those that had to go back are moved back; a figure that had come back never left, so it is not one
  const goingBack = pieceIds === undefined ? new Set(rewinding.map((target) => target.walk.pieceId)) : undefined
  const figures = all.filter((figure) => !failed.has(figure.pieceId) && goingBack?.has(figure.pieceId) !== false)
  const unmoved = all.filter((figure) => failed.has(figure.pieceId))
  // A Communism leaves whoever it can; a Defection strikes what was chosen, or nothing
  const refused = goingBack === undefined ? unmoved[0] : figures.length === 0 ? unmoved.find((figure) => goingBack.has(figure.pieceId)) : undefined
  if (refused !== undefined) {
    const done = pieceIds === undefined ? 'left' : 'struck'
    return err(`${refused.username}'s ${refused.label} cannot be ${done} on ${squareLabel(square)}. Choose another square.`)
  }
  // No board Undo may take a replayed walk back: the figure would be off the square and could walk round it
  next = { ...next, board: { ...next.board, redo: [], undoFloor: next.board.history.length } }
  return ok({ state: next, figures, left: unmoved, arrivals })
}
