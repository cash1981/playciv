/**
 * Looking further ahead (issue #195, step 4). Instead of the move that looks best by itself, the computer follows each of a
 * few of them to the end of the phase, and on into its own next phase as if the opponent passed in between, and takes the
 * first move of the line that ends best. A line is also played on other guesses of what is hidden, and judged by how much better than
 * ending the phase at once it is on each of them, on average.
 */

import type { GameState } from '../state.js'
import { turnStatus } from '../turn.js'
import type { TurnPhase } from '../turn.js'
import { applyComputerMove } from './moves.js'
import type { ComputerMove } from './moves.js'

/** How far `deep` looks: the moves it follows, the moves it adds to each, and the other guesses it judges a line on. */
export interface PlanBudget {
  readonly lines: number
  readonly further: number
  readonly guesses: number
}
export const PLAN_BUDGET: PlanBudget = { lines: 3, further: 2, guesses: 2 }

/** Moves that use up something there is only so much of in a turn, so they cannot be made round and round. */
const SPENDING: ReadonlySet<string> = new Set(['travel', 'explore', 'research', 'build', 'devoteToTheArts', 'harvest', 'startBuildingProgram', 'switchPolicy'])
export const spends = (move: ComputerMove): boolean => SPENDING.has(move.kind === 'action' ? move.action : move.kind)

/** A move that has been tried: what it leads to and what that is worth. */
export interface Tried {
  readonly move: ComputerMove
  /** What is tried along with it, as the build a production boost is for: `next` is what they all lead to. */
  readonly rest?: readonly ComputerMove[]
  readonly score: number
  readonly next: GameState
}

/** A move of a follow-up, and who makes it: the opponent only ever ends a phase there. */
export interface Follow {
  readonly by: string
  readonly move: ComputerMove
}

export interface Planner {
  readonly playerId: string
  readonly phase: TurnPhase
  /** What leaving every move is worth, and how much more than nothing a gain must be. */
  readonly stay: number
  readonly margin: number
  /** The moves to follow, and to add to each; {@link PLAN_BUDGET} when absent. */
  readonly lines?: number
  readonly further?: number
  /** The best move from a position, when it is worth making. */
  readonly next: (state: GameState) => Tried | undefined
  /** What would come after the phase is ended, up to what it would do in its own next one: what a move now may pay off in. */
  readonly follow?: (ended: GameState) => readonly Follow[]
  /** What a position at the end of the phase, or of the follow-up, is worth. */
  readonly worth: (end: GameState) => number
  /**
   * What the opponent may take from the position the phase ends in. Judged there and not after the follow-up, which assumes
   * they take nothing: a figure left in reach is at risk however far it could walk on afterwards.
   */
  readonly risk?: (ended: GameState) => number
}

/**
 * The first move of the best line, or `null` when none is better than ending the phase at once. `candidates` are the moves
 * tried from `root`, the best first; `others` are other guesses of the same game. A move that does not gain by itself is only
 * followed when it spends something: a free one that changes nothing that is valued could be made for ever.
 */
export function planAhead(root: GameState, candidates: readonly Tried[], others: readonly GameState[], planner: Planner): ComputerMove | null {
  const { playerId, phase, stay, margin, lines = PLAN_BUDGET.lines, further: added = PLAN_BUDGET.further } = planner
  const applied = (state: GameState, move: ComputerMove, by: string = playerId): GameState | null => {
    const after = applyComputerMove(state, by, move)
    return after.ok ? after.value : null
  }
  /** The same moves on another state, or `null` when one of them cannot be made there. */
  const replayed = (guess: GameState, moves: readonly ComputerMove[]): GameState | null =>
    moves.reduce<GameState | null>((at, move) => (at === null ? null : applied(at, move)), guess)
  const endOf = (state: GameState): ComputerMove => ({ kind: 'endPhase', phase, turnNumber: turnStatus(state).currentTurn })
  /** What comes after the moves of this phase: ending it, and what would then be done in the next. */
  const after = (state: GameState): readonly Follow[] => {
    const end = endOf(state)
    const ended = applied(state, end)
    return ended === null ? [] : [{ by: playerId, move: end }, ...(planner.follow?.(ended) ?? [])]
  }
  /** The worth of `moves` played out on `guess` and followed up; a follow-up that cannot be made there counts as not made. */
  const valueOf = (guess: GameState, moves: readonly ComputerMove[], following: readonly Follow[]): number | null => {
    const at = replayed(guess, moves)
    if (at === null) return null
    const [end, ...rest] = following
    const ended = end === undefined ? at : applied(at, end.move, end.by) ?? at
    const followed = rest.reduce((state, { by, move }) => applied(state, move, by) ?? state, ended)
    return planner.worth(followed) - (planner.risk?.(ended) ?? 0)
  }

  const guesses = [root, ...others]
  const following = after(root)
  const atOnce = guesses.map((guess) => valueOf(guess, [], following)!)

  /** How much better than ending at once the line that starts with `first` is, on the guesses where it can be played. */
  const gainOf = (first: Tried): number => {
    const moves: ComputerMove[] = [first.move, ...(first.rest ?? [])]
    let at = first.next
    for (let further = 0; further < added && at.active; further++) {
      const step = planner.next(at)
      if (step === undefined) break
      moves.push(step.move, ...(step.rest ?? []))
      at = step.next
    }
    const then = after(at)
    const gains = guesses.flatMap((guess, index) => {
      const value = valueOf(index === 0 ? at : guess, index === 0 ? [] : moves, then)
      return value === null ? [] : [value - atOnce[index]!]
    })
    return gains.reduce((sum, gain) => sum + gain, 0) / gains.length
  }

  let best: ComputerMove | null = null
  let most = margin
  for (const candidate of candidates.filter(({ move, score }) => score > stay + margin || spends(move)).slice(0, lines)) {
    const gain = gainOf(candidate)
    if (gain > most) {
      best = candidate.move
      most = gain
    }
  }
  return best
}
