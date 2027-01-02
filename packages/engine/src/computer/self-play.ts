/** A whole game of the computer against itself, for the tests and for tuning the weights (issue #195). */

import { createGame } from '../create-game.js'
import { dealStartingCivs } from '../actions/draw.js'
import { gameHasStarted, turnStatus } from '../turn.js'
import type { GameState } from '../state.js'
import { cancelForComputer, computerCancelOf } from './cancel.js'
import { computerStep } from './choose.js'
import type { ComputerMove } from './moves.js'
import type { Weights } from './weights.js'

export interface SelfPlayInput {
  readonly seed: string
  /** The weights of the player who created the game, and of the other. */
  readonly weights: readonly [Weights, Weights]
  readonly maxTurns: number
  /** How many play, each seat taken by the computer; two when absent. Seats without weights of their own take the first. */
  readonly numOfPlayers?: number
  /** The civilization of a seat, by name, for comparing weights on one; `null` or absent leaves it to the deal. */
  readonly civilizations?: readonly [string | null, string | null]
  /** Changes the dealt game before it is played, for a match set up by hand. */
  readonly prepare?: (dealt: GameState) => GameState
  /** Who decides for a seat; the computer with that seat's weights when absent. Lets two versions of it meet. */
  readonly step?: (state: GameState, seat: number, playerId: string) => ReturnType<typeof computerStep>
  readonly onMove?: (state: GameState, playerId: string, move: ComputerMove) => void
}

export interface SelfPlayResult {
  readonly state: GameState
  readonly moves: number
  /** The seat that won, or `null` when the turn limit came first or nobody could move. */
  readonly winner: number | null
  readonly turns: number
  readonly stuck: string | null
}

const SEATS = ['computer-a', 'computer-b', 'computer-c', 'computer-d', 'computer-e'] as const
const NAMES = ['Ada', 'Bo', 'Cy', 'Di', 'Ed'] as const
const COLORS = ['Red', 'Blue', 'Green', 'Yellow', 'Purple'] as const
/** Far more than a turn takes; reached only when the computer repeats itself. */
const MOVES_PER_TURN = 400

/** The dealt game with each named seat holding only that civilization; the cards it held go back under the deck. */
function withCivilizations(dealt: GameState, civilizations: readonly [string | null, string | null]): GameState {
  return civilizations.reduce((state, name, seat) => {
    if (name === null) return state
    const playerId = SEATS[seat]!
    const player = state.players.find((candidate) => candidate.playerId === playerId)
    const holder = state.players.find((candidate) => candidate.items.some((item) => item.kind === 'civ' && item.name === name))
    const card = [...state.items, ...(holder?.items ?? [])].find((item) => item.kind === 'civ' && item.name === name)
    if (player === undefined || card === undefined) return state
    const released = player.items.filter((item) => item.kind === 'civ' && item.id !== card.id)
    // The other seat keeps as many cards as it was dealt: it gets one of those given up, or the next in the deck
    const swapped = holder === undefined || holder.playerId === playerId ? undefined : released[0] ?? state.items.find((item) => item.kind === 'civ')
    return {
      ...state,
      items: [
        ...state.items.filter((item) => item.id !== card.id && item.id !== swapped?.id),
        ...released.filter((item) => item.id !== swapped?.id).map((item) => ({ ...item, ownerId: null })),
      ],
      players: state.players.map((candidate) => {
        if (candidate.playerId === playerId) {
          return { ...candidate, items: [...candidate.items.filter((item) => item.kind !== 'civ'), { ...card, ownerId: playerId, hidden: true }] }
        }
        if (candidate.playerId !== holder?.playerId) return candidate
        return {
          ...candidate,
          items: candidate.items.flatMap((item) =>
            item.id !== card.id ? [item] : swapped === undefined ? [] : [{ ...swapped, ownerId: candidate.playerId, hidden: true }]),
        }
      }),
    }
  }, dealt)
}

export function selfPlay({ seed, weights, maxTurns, civilizations, prepare, step: decide, onMove, numOfPlayers = 2 }: SelfPlayInput): SelfPlayResult {
  const seats = SEATS.slice(0, numOfPlayers)
  const dealt = dealStartingCivs(
    createGame({
      name: seed,
      numOfPlayers,
      seed,
      players: seats.map((playerId, seat) => ({ playerId, username: NAMES[seat]!, color: COLORS[seat]!, ...(seat === 0 ? { gameCreator: true, yourTurn: true } : {}) })),
    }),
  )
  const seated = civilizations === undefined ? dealt : withCivilizations(dealt, civilizations)
  let state: GameState = { ...(prepare === undefined ? seated : prepare(seated)), vsComputer: true }
  let moves = 0
  let stuck: string | null = null
  // Every state by its number, which the self-play counts as the server does: a cancellation goes back to one of them
  const saved = new Map<number, GameState>([[state.rev, state]])
  const keep = (next: GameState): void => {
    state = { ...next, rev: state.rev + 1 }
    saved.set(state.rev, state)
  }
  while (state.active && turnStatus(state).currentTurn <= maxTurns) {
    let moved = false
    for (const [index, playerId] of seats.entries()) {
      const cancel = computerCancelOf(state, playerId)
      if (cancel !== null) {
        keep(cancelForComputer(state, playerId, cancel, saved.get(cancel.revision)).state)
        moved = true
        moves++
        break
      }
      const step = decide?.(state, index, playerId) ?? computerStep(state, playerId, undefined, weights[index] ?? weights[0])
      if (!step.ok) {
        stuck = JSON.stringify(step.error)
        break
      }
      if (step.value.move === null) continue
      onMove?.(state, playerId, step.value.move)
      keep(step.value.state)
      moved = true
      moves++
      break
    }
    if (stuck === null && !moved) stuck = `nobody can move in turn ${turnStatus(state).currentTurn}${gameHasStarted(state) ? '' : ' (setup)'}`
    if (moves > MOVES_PER_TURN * maxTurns) stuck = 'it never ends'
    if (stuck !== null) break
  }
  const seat = NAMES.slice(0, numOfPlayers).indexOf(state.winner as (typeof NAMES)[number])
  const winner = seat < 0 ? null : seat
  return { state, moves, winner, turns: turnStatus(state).currentTurn, stuck }
}
