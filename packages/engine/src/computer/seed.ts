import type { GameState } from '../state.js'
import { turnStatus } from '../turn.js'

/** A seed from what everyone can see: the same game gives the same decision. */
export function publicSeed(state: GameState, playerId: string): number {
  let hash = 2166136261
  for (const char of `${state.id}|${playerId}|${turnStatus(state).currentTurn}|${state.log.length}|${state.board.history.length}`) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  }
  return hash | 0
}
