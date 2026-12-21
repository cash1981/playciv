import { chooseTech } from '../src/actions/player.js'
import { unwrap } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'

const patch = (state: GameState, playerId: string, change: (player: Playerhand) => Playerhand): GameState => ({
  ...state,
  players: state.players.map((player) => (player.playerId === playerId ? change(player) : player)),
})

/**
 * Puts a tech in the pyramid as `chooseTech` does, for tests that are not about what research allows (#461): the trade
 * and the one-tech-per-phase rule are set aside for the call and the player's trade is left as it was.
 */
export function chooseAnyway(state: GameState, playerId: string, techName: string): GameState {
  const before = state.players.find((player) => player.playerId === playerId)
  if (before === undefined) throw new Error(`no player ${playerId}`)
  const open = patch(state, playerId, (player) => ({ ...player, stats: { ...player.stats, trade: 27 }, researchTurns: {} }))
  return patch(unwrap(chooseTech(open, { playerId, techName })), playerId, (player) => ({
    ...player,
    stats: { ...player.stats, trade: before.stats.trade },
    researchTurns: { ...before.researchTurns, ...player.researchTurns },
  }))
}
