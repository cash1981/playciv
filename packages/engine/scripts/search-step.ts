/** The computer deciding by tree search where that applies, for `benchmark:computer --a search`. */

import { computerStep } from '../src/computer/choose.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { searchMove } from '../src/computer/search.js'
import { ok } from '../src/result.js'
import { settleVictory } from '../src/victory.js'

export const searchStep: typeof computerStep = (state, playerId, at, weights, effort) => {
  const move = searchMove(state, playerId, weights)
  const applied = move === undefined ? undefined : applyComputerMove(state, playerId, move, at)
  // What the search does not decide, and a move its guess allowed and the game does not, are the computer's as usual
  if (move === undefined || applied?.ok !== true) return computerStep(state, playerId, at, weights, effort)
  return ok({ state: settleVictory(state, applied.value), move })
}
