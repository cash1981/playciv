import { mapCellOf } from './blockade.js'
import type { Cell } from './blockade.js'
import { columnLabel, mapTop } from './board.js'
import type { Board, BoardPiece } from './board.js'
import { computerStep } from './computer/choose.js'
import { effortFor } from './computer/level.js'
import { selfPlay } from './computer/self-play.js'
import { DEFAULT_WEIGHTS } from './computer/weights.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import { findPlayer, toPublicLog } from './state.js'
import type { GameState } from './state.js'
import { TURN_PHASE_LABEL, turnStatus } from './turn.js'

type MapPiece = Pick<BoardPiece, 'assetId' | 'x' | 'y' | 'width' | 'height' | 'rotation'>

interface ReviewEvent {
  readonly action: number
  readonly actor: string
  readonly turn: number
  readonly phase: string
  readonly lines: readonly string[]
  readonly map?: readonly MapPiece[]
  readonly route?: readonly Cell[]
}

interface Review {
  readonly events: readonly ReviewEvent[]
  readonly outcome: string
  readonly board: { readonly columns: readonly string[]; readonly rows: number; readonly squareSize: number }
  readonly seats: readonly { readonly name: string; readonly color: string | null }[]
}

function mapPieces(board: Board): readonly MapPiece[] {
  const top = mapTop(board)
  return board.pieces.filter((piece) => mapCellOf(board, piece) !== null)
    .map(({ assetId, x, y, width, height, rotation }) => ({ assetId, x, y: y - top, width, height, rotation }))
}

/** Figures moving together share a route. Never infer a path from endpoints. */
function travelRoute(before: Board, after: Board): readonly Cell[] | undefined {
  for (const { change } of after.history.slice(before.history.length)) {
    if (change.kind !== 'move' || !change.route?.length) continue
    const piece = before.pieces.find((candidate) => candidate.id === change.pieceId)
    if (piece?.category !== 'figure') continue
    const start = mapCellOf(before, piece)
    if (start !== null) return [start, ...change.route.map(({ column, row }) => ({ column, row }))]
  }
  return undefined
}

/** Label the action before it changes phase, but show only what became public afterwards. */
export function publicReviewEvent(before: GameState, after: GameState, playerId: string, action: number): ReviewEvent | null {
  const lines = after.log.slice(before.log.length).map((entry) => toPublicLog(entry).publicLog).filter(Boolean)
  const pieces = before.board.pieces === after.board.pieces ? undefined : mapPieces(after.board)
  const changed = pieces !== undefined && JSON.stringify(pieces) !== JSON.stringify(mapPieces(before.board))
  if (lines.length === 0 && !changed) return null
  const route = changed ? travelRoute(before.board, after.board) : undefined
  const player = findPlayer(before, playerId)
  const { currentTurn, players } = turnStatus(before)
  const phase = players.find((entry) => entry.playerId === playerId)?.phase
  const inSetup = player?.civilization === null || (player?.setup?.required && !player.setup.finished)
  const label = before.battle !== null ? 'battle'
    : inSetup ? 'setup'
    : phase ? TURN_PHASE_LABEL[phase] : 'response'
  return {
    action, actor: player?.username ?? 'System', turn: currentTurn, phase: label, lines,
    ...(changed ? { map: pieces } : {}),
    ...(route === undefined ? {} : { route }),
  }
}

export function reviewSelfPlay(seed: string, maxTurns: number): Result<Review, string> {
  const events: ReviewEvent[] = []
  const effort = effortFor('normal', 0)
  let action = 0
  const game = selfPlay({
    seed,
    maxTurns,
    weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS],
    step(before, _seat, playerId) {
      const step = computerStep(before, playerId, undefined, DEFAULT_WEIGHTS, effort)
      if (step.ok && step.value.move !== null) {
        const event = publicReviewEvent(before, step.value.state, playerId, ++action)
        if (event !== null) events.push(event)
      }
      return step
    },
  })
  if (game.stuck !== null) return err(game.stuck)
  return finishReview(events, game.state, maxTurns)
}

export function finishReview(events: readonly ReviewEvent[], state: GameState, maxTurns: number): Result<Review, string> {
  const last = events.at(-1)
  if (last === undefined) return err('The game produced no public events.')
  const { columns, rows, squareSize } = state.board
  const board = { columns: Array.from({ length: columns }, (_, i) => columnLabel(i)), rows, squareSize }
  const seats = state.players.map(({ username, color }) => ({ name: username, color }))
  // Ending Research can advance the turn counter before revealing a winning tech.
  if (!state.active && state.winner !== null) return ok({ board, seats, events, outcome: `${state.winner} won on turn ${last.turn}.` })
  if (state.active && turnStatus(state).currentTurn > maxTurns) return ok({ board, seats, events, outcome: `Draw: turn limit (${maxTurns}) reached.` })
  return err('The game ended without a recognized winner.')
}
