/**
 * A prototype of tree search over what the computer cannot see (issue #195): information set Monte Carlo tree search. Each
 * round guesses the hidden part anew (`imagine`), walks one tree of moves shared by all the guesses, and judges where the walk
 * ends with the evaluation. The opponent moves in the tree too, on the same guess, towards what is worst for the computer.
 *
 * It is not used by any level. `benchmark:computer --a search` measures it.
 */

import type { GameState } from '../state.js'
import { findPlayer } from '../state.js'
import { turnStatus } from '../turn.js'
import type { TurnPhase } from '../turn.js'
import { settleVictory } from '../victory.js'
import { answersOf, boostMoves, openChoices, phaseMoves, phaseToPlay, setupMoves } from './candidates.js'
import { evaluate, readMap, replyRisk } from './evaluate.js'
import { winningMove } from './finish.js'
import { imagine } from './imagine.js'
import { applyComputerMove } from './moves.js'
import type { ComputerMove } from './moves.js'
import { spends } from './plan.js'
import { publicSeed } from './seed.js'
import { DEFAULT_WEIGHTS, weightsFor } from './weights.js'
import type { Weights } from './weights.js'

export interface SearchBudget {
  /** Rounds of the search. The same rounds on the same game give the same move: no clock is read. */
  readonly iterations: number
  /** The most moves from the position searched, its own and the opponent's. */
  readonly depth: number
}

export const SEARCH_BUDGET: SearchBudget = { iterations: 150, depth: 6 }

/** How much a little tried move is tried again, and how many moves a node opens as it is visited. */
const EXPLORE = 0.7
const WIDENING = 1.5
/** A gain of this many points is about as good as it gets: it decides how values are squeezed into 0 to 1. */
const SWING = 25

interface Node {
  /** The moves worth opening from here, the most promising first, as the first guess to come by saw them. */
  ordered?: readonly ComputerMove[]
  readonly children: Map<string, Child>
  visits: number
}

interface Child extends Node {
  readonly move: ComputerMove
  /** The sum of the values for the computer. */
  total: number
}

const node = (): Node => ({ children: new Map(), visits: 0 })
const keyOf = (move: ComputerMove): string => JSON.stringify(move)

/** Who is to play, and which phase; `null` when the game waits for something the search does not follow. */
function toPlay(state: GameState): { readonly playerId: string; readonly phase: TurnPhase } | null {
  if (!state.active || state.battle !== null) return null
  for (const { playerId } of state.players) {
    const phase = phaseToPlay(state, playerId)
    if (phase !== null) return { playerId, phase }
  }
  return null
}

function movesOf(state: GameState, playerId: string, phase: TurnPhase): readonly ComputerMove[] {
  const player = findPlayer(state, playerId)!
  const boosts = phase === 'CM' ? boostMoves(state, player).map(({ move }) => move) : []
  return [...phaseMoves(state, playerId, phase), ...boosts, { kind: 'endPhase', phase, turnNumber: turnStatus(state).currentTurn }]
}

const applied = (state: GameState, playerId: string, move: ComputerMove): GameState | null => {
  const result = applyComputerMove(state, playerId, move)
  return result.ok && result.value !== state ? settleVictory(state, result.value) : null
}

/**
 * The moves of a position, the one that looks best to its mover first. One that uses nothing of the turn is only among them
 * when it gains something: a free move that changes nothing that is valued, as a scout moved between cities, goes on for ever.
 */
function ordered(state: GameState, playerId: string, phase: TurnPhase, weights: Weights): readonly ComputerMove[] {
  const own = weightsFor(weights, findPlayer(state, playerId)!.civilization?.name)
  let map = readMap(state.board)
  const stay = evaluate(state, playerId, own, map)
  return movesOf(state, playerId, phase)
    .flatMap((move) => {
      const next = applied(state, playerId, move)
      if (next === null) return []
      map = readMap(next.board, map)
      const score = evaluate(next, playerId, own, map)
      return move.kind === 'endPhase' || spends(move) || score > stay + 0.001 ? [{ move, score }] : []
    })
    .sort((a, b) => b.score - a.score)
    .map(({ move }) => move)
}

/**
 * The move to make now, searched for, or `undefined` when this is not a move the search decides: an answer, a choice, setup or
 * a battle, which `chooseComputerMove` handles.
 */
export function searchMove(
  state: GameState,
  playerId: string,
  weights: Weights = DEFAULT_WEIGHTS,
  budget: SearchBudget = SEARCH_BUDGET,
): ComputerMove | undefined {
  const self = findPlayer(state, playerId)
  if (!state.active || self === undefined || state.battle !== null) return undefined
  if (answersOf(state, self) !== null) return undefined
  const seed = publicSeed(state, playerId)
  const first = imagine(state, playerId, seed)
  const me = findPlayer(first, playerId)!
  if (openChoices(first, me).length > 0 || setupMoves(first, me).length > 0) return undefined
  const phase = phaseToPlay(first, playerId)
  if (phase === null) return undefined
  const win = winningMove(first, playerId, phase)
  if (win !== null) return win

  const mine = weightsFor(weights, me.civilization?.name)
  const judged = (at: GameState): number =>
    at.winner === null || at.winner === undefined
      ? evaluate(at, playerId, mine, readMap(at.board))
      : (at.winners ?? [at.winner]).includes(me.username) ? 1e6 : -1e6

  const root = node()
  for (let iteration = 0; iteration < budget.iterations; iteration++) {
    let at = iteration === 0 ? first : imagine(state, playerId, seed + iteration)
    const before = judged(at)
    const path: Node[] = [root]
    let current: Node = root
    /** What the opponent could take when the computer's phase ended on this walk. */
    let risk: number | undefined
    for (let depth = 0; depth < budget.depth; depth++) {
      const turn = toPlay(at)
      if (turn === null) break
      current.ordered ??= ordered(at, turn.playerId, turn.phase, weights)
      const own = turn.playerId === playerId
      // Only the moves this guess allows count, and more of them the oftener the node is visited
      const open = Math.ceil(WIDENING * Math.sqrt(current.visits + 1))
      const legal: { readonly move: ComputerMove; readonly next: GameState }[] = []
      for (const move of current.ordered) {
        const next = applied(at, turn.playerId, move)
        if (next !== null) legal.push({ move, next })
        if (legal.length >= open) break
      }
      if (legal.length === 0) break
      const untried = legal.find(({ move }) => !current.children.has(keyOf(move)))
      const picked = untried ?? legal.reduce((best, option) => {
        const score = ({ move }: { readonly move: ComputerMove }): number => {
          const child = current.children.get(keyOf(move))!
          const mean = child.total / child.visits
          return (own ? mean : 1 - mean) + EXPLORE * Math.sqrt(Math.log(current.visits + 1) / child.visits)
        }
        return score(option) > score(best) ? option : best
      })
      let child = current.children.get(keyOf(picked.move))
      if (child === undefined) {
        child = { ...node(), move: picked.move, total: 0 }
        current.children.set(keyOf(picked.move), child)
      }
      if (own && picked.move.kind === 'endPhase') risk ??= replyRisk(at, playerId, mine)
      at = picked.next
      current = child
      path.push(child)
      // One new node a round: the evaluation judges what lies past it
      if (untried !== undefined) break
    }
    risk ??= replyRisk(at, playerId, mine)
    const value = 1 / (1 + Math.exp(-(judged(at) - risk - before) / SWING))
    for (const visited of path) {
      visited.visits++
      if (visited !== root) (visited as Child).total += value
    }
  }

  let best: Child | undefined
  for (const child of root.children.values()) {
    if (best === undefined || child.visits > best.visits || (child.visits === best.visits && child.total > best.total)) best = child
  }
  return best?.move
}
