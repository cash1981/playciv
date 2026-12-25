/** A whole game of the computer against itself, for the tests and for tuning the weights (issue #195). */

import { createGame } from '../create-game.js'
import { dealStartingCivs } from '../actions/draw.js'
import { gameHasStarted, turnStatus } from '../turn.js'
import type { GameState } from '../state.js'
import { computerStep } from './choose.js'
import type { ComputerMove } from './moves.js'
import type { Weights } from './weights.js'

export interface SelfPlayInput {
  readonly seed: string
  /** The weights of the player who created the game, and of the other. */
  readonly weights: readonly [Weights, Weights]
  readonly maxTurns: number
  /** Who decides for a seat; the computer with that seat's weights when absent. Lets two versions of it meet. */
  readonly step?: (state: GameState, seat: number, playerId: string) => ReturnType<typeof computerStep>
  readonly onMove?: (state: GameState, playerId: string, move: ComputerMove) => void
}

export interface SelfPlayResult {
  readonly state: GameState
  readonly moves: number
  /** The seat that won, or `null` when the turn limit came first or nobody could move. */
  readonly winner: 0 | 1 | null
  readonly turns: number
  readonly stuck: string | null
}

const SEATS = ['computer-a', 'computer-b'] as const
/** Far more than a turn takes; reached only when the computer repeats itself. */
const MOVES_PER_TURN = 400

export function selfPlay({ seed, weights, maxTurns, step: decide, onMove }: SelfPlayInput): SelfPlayResult {
  let state: GameState = {
    ...dealStartingCivs(
      createGame({
        name: seed,
        numOfPlayers: 2,
        seed,
        players: [
          { playerId: SEATS[0], username: 'Ada', color: 'Red', gameCreator: true, yourTurn: true },
          { playerId: SEATS[1], username: 'Bo', color: 'Blue' },
        ],
      }),
    ),
    vsComputer: true,
  }
  let moves = 0
  let stuck: string | null = null
  while (state.active && turnStatus(state).currentTurn <= maxTurns) {
    let moved = false
    for (const [index, playerId] of SEATS.entries()) {
      const step = decide?.(state, index, playerId) ?? computerStep(state, playerId, undefined, weights[index])
      if (!step.ok) {
        stuck = JSON.stringify(step.error)
        break
      }
      if (step.value.move === null) continue
      onMove?.(state, playerId, step.value.move)
      state = step.value.state
      moved = true
      moves++
      break
    }
    if (stuck === null && !moved) stuck = `nobody can move in turn ${turnStatus(state).currentTurn}${gameHasStarted(state) ? '' : ' (setup)'}`
    if (moves > MOVES_PER_TURN * maxTurns) stuck = 'it never ends'
    if (stuck !== null) break
  }
  const winner = state.winner === 'Ada' ? 0 : state.winner === 'Bo' ? 1 : null
  return { state, moves, winner, turns: turnStatus(state).currentTurn, stuck }
}
