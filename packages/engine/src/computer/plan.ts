/**
 * Looking further ahead (issue #195, step 4). Instead of the move that looks best by itself, the computer follows each of a
 * few of them to the end of the phase and takes the first move of the line that ends best. A line is also played on other
 * guesses of what is hidden, and judged by how much better than ending the phase at once it is on each of them, on average.
 */

import type { GameState } from '../state.js'
import { turnStatus } from '../turn.js'
import type { TurnPhase } from '../turn.js'
import { applyComputerMove } from './moves.js'
import type { ComputerMove } from './moves.js'

/** The moves it follows, and how many moves it adds to each. */
const LINES = 3
const FURTHER = 2

/** Moves that use up something there is only so much of in a turn, so they cannot be made round and round. */
const SPENDING: ReadonlySet<string> = new Set(['travel', 'explore', 'research', 'build', 'devoteToTheArts', 'harvest', 'startBuildingProgram'])
const spends = (move: ComputerMove): boolean => SPENDING.has(move.kind === 'action' ? move.action : move.kind)

/** A move that has been tried: what it leads to and what that is worth. */
export interface Tried {
  readonly move: ComputerMove
  /** What is tried along with it, as the build a production boost is for: `next` is what they all lead to. */
  readonly rest?: readonly ComputerMove[]
  readonly score: number
  readonly next: GameState
}

export interface Planner {
  readonly playerId: string
  readonly phase: TurnPhase
  /** What leaving every move is worth, and how much more than nothing a gain must be. */
  readonly stay: number
  readonly margin: number
  /** The best move from a position, when it is worth making. */
  readonly next: (state: GameState) => Tried | undefined
  /** What a position at the end of the phase is worth. */
  readonly worth: (end: GameState) => number
}

/**
 * The first move of the best line, or `null` when none is better than ending the phase at once. `candidates` are the moves
 * tried from `root`, the best first; `others` are other guesses of the same game. A move that does not gain by itself is only
 * followed when it spends something: a free one that changes nothing that is valued could be made for ever.
 */
export function planAhead(root: GameState, candidates: readonly Tried[], others: readonly GameState[], planner: Planner): ComputerMove | null {
  const { playerId, phase, stay, margin } = planner
  const ended = (state: GameState): GameState => {
    const after = applyComputerMove(state, playerId, { kind: 'endPhase', phase, turnNumber: turnStatus(state).currentTurn })
    return after.ok ? after.value : state
  }
  /** The end of the same moves on another guess, or `null` when one of them cannot be made there. */
  const replayed = (guess: GameState, moves: readonly ComputerMove[]): GameState | null =>
    moves.reduce<GameState | null>((at, move) => {
      const after = at === null ? null : applyComputerMove(at, playerId, move)
      return after === null || !after.ok ? null : after.value
    }, guess)

  const guesses = [root, ...others]
  const atOnce = guesses.map((guess) => planner.worth(ended(guess)))

  /** How much better than ending at once the line that starts with `first` is, on the guesses where it can be played. */
  const gainOf = (first: Tried): number => {
    const moves: ComputerMove[] = [first.move, ...(first.rest ?? [])]
    let at = first.next
    for (let further = 0; further < FURTHER && at.active; further++) {
      const step = planner.next(at)
      if (step === undefined) break
      moves.push(step.move, ...(step.rest ?? []))
      at = step.next
    }
    const gains = guesses.flatMap((guess, index) => {
      const end = index === 0 ? at : replayed(guess, moves)
      return end === null ? [] : [planner.worth(ended(end)) - atOnce[index]!]
    })
    return gains.reduce((sum, gain) => sum + gain, 0) / gains.length
  }

  let best: ComputerMove | null = null
  let most = margin
  for (const candidate of candidates.filter(({ move, score }) => score > stay + margin || spends(move)).slice(0, LINES)) {
    const gain = gainOf(candidate)
    if (gain > most) {
      best = candidate.move
      most = gain
    }
  }
  return best
}
