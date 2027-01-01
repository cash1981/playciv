/**
 * The last moves of a game (issue #195, step 3). A win one move away is taken by the scoring in `choose.ts`; this finds one
 * that takes several, such as devoting to the arts and then advancing on the culture track.
 */

import { CULTURE_VICTORY_STEP } from '../board.js'
import { coinSourcesOf, totalCoins } from '../coins.js'
import { cultureMarkerOf } from '../culture-track.js'
import { SPACE_FLIGHT } from '../actions/player.js'
import { findPlayer } from '../state.js'
import type { GameState, Playerhand } from '../state.js'
import type { TurnPhase } from '../turn.js'
import { COINS_FOR_ECONOMIC_VICTORY, victoriesReached } from '../victory.js'
import { boostMoves, phaseMoves } from './candidates.js'
import { applyComputerMove } from './moves.js'
import type { ComputerMove } from './moves.js'

/** A game this close to its end is searched for the last moves: coins short of the 15th, and culture steps short of the end. */
const COINS_SHORT = 4
const STEPS_SHORT = 5
/** The most moves in a row it looks at, and the most it tries in all. */
const DEEPEST = 3
const TRIES = 600

const nearVictory = (state: GameState, player: Playerhand): boolean =>
  totalCoins(coinSourcesOf(state, player)) >= COINS_FOR_ECONOMIC_VICTORY - COINS_SHORT ||
  (cultureMarkerOf(state, player)?.step ?? 0) >= CULTURE_VICTORY_STEP - STEPS_SHORT

function movesOf(state: GameState, playerId: string, phase: TurnPhase): readonly ComputerMove[] {
  const player = findPlayer(state, playerId)
  if (player === undefined) return []
  const boosts = phase === 'CM' ? boostMoves(state, player).map(({ move }) => move) : []
  return [...phaseMoves(state, playerId, phase), ...boosts]
}

/**
 * The first move of a way to win in this phase, shortest first, or `null` when there is none within reach. Researching Space
 * Flight wins too, although only once the research of the turn is shown.
 */
export function winningMove(state: GameState, playerId: string, phase: TurnPhase, most = TRIES): ComputerMove | null {
  const player = findPlayer(state, playerId)
  if (player === undefined) return null
  if (phase === 'RESEARCH') {
    const last = phaseMoves(state, playerId, phase).find((move) => move.kind === 'research' && move.techName === SPACE_FLIGHT)
    if (last !== undefined && applyComputerMove(state, playerId, last).ok) return last
  }
  if (!nearVictory(state, player)) return null

  let tries = most
  const search = (at: GameState, deeper: number): ComputerMove | null => {
    for (const move of movesOf(at, playerId, phase)) {
      if (tries-- <= 0) return null
      const applied = applyComputerMove(at, playerId, move)
      if (!applied.ok || applied.value === at) continue
      if (victoriesReached(state, applied.value, playerId).length > 0) return move
      if (deeper > 1 && search(applied.value, deeper - 1) !== null) return move
    }
    return null
  }
  // Shortest first, so it never takes the long way to a win
  for (let depth = 1; depth <= DEEPEST && tries > 0; depth++) {
    const found = search(state, depth)
    if (found !== null) return found
  }
  return null
}
