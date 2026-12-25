/**
 * The four victories, and the end of the game at the first of them (human, 2026-12-25).
 *
 * The base rules (p. 22-23, 26) and Fame and Fortune p. 6 let each one win at once: 15 coins, Space Flight researched, the
 * Culture Victory space reached, or a defended capital taken. Coins come from many places and some are read from the board
 * (a scout leaving a coin square can give its owner the 15th, FAQ 2.0 p. 2), so this compares the state before and after an
 * action instead of asking every reducer. The server runs it after every action, and whoever drives the engine directly must
 * do the same.
 *
 * Only a victory reached by the action counts. A game saved with one already in it goes on until somebody reaches another, or a
 * player ends it by hand.
 */

import { coinSourcesOf, totalCoins } from './coins.js'
import { CULTURE_VICTORY_STEP } from './board.js'
import { cultureMarkerOf } from './culture-track.js'
import { SPACE_FLIGHT } from './actions/player.js'
import { appendInfoLog, appendPublicLog } from './log.js'
import { findPlayer } from './state.js'
import type { GameState, Playerhand } from './state.js'
import { gameHasStarted, turnOrderOf } from './turn.js'

/** Base rules p. 22 and 26: a player who accumulates this many coins wins at once. Invested coins do not count (F&F p. 12). */
export const COINS_FOR_ECONOMIC_VICTORY = 15

export type VictoryKind = 'military' | 'tech' | 'culture' | 'economic'

const coinsOf = (state: GameState, player: Playerhand): number => totalCoins(coinSourcesOf(state, player))

/** The victories the player's own standing shows. The military one is an event, not a standing: see `militaryWinnerOf`. */
const HAS_REACHED: Readonly<Record<Exclude<VictoryKind, 'military'>, (state: GameState, player: Playerhand) => boolean>> = {
  // A tech chosen face down is private until it is revealed
  tech: (_state, player) => player.techsChosen.some((tech) => tech.name === SPACE_FLIGHT && !tech.hidden),
  culture: (state, player) => cultureMarkerOf(state, player)?.step === CULTURE_VICTORY_STEP,
  economic: (state, player) => coinsOf(state, player) >= COINS_FOR_ECONOMIC_VICTORY,
}

/** Who took a capital in the battle this action ended, if it did. */
function militaryWinnerOf(before: GameState, after: GameState): string | undefined {
  const winner = after.endedBattle?.militaryVictory
  return winner !== undefined && before.endedBattle?.battle.id !== after.endedBattle?.battle.id ? winner : undefined
}

/** The victories `playerId` reached between the two states. */
export function victoriesReached(before: GameState, after: GameState, playerId: string): readonly VictoryKind[] {
  const now = findPlayer(after, playerId)
  if (now === undefined) return []
  const earlier = findPlayer(before, playerId)
  const standing = (['tech', 'culture', 'economic'] as const).filter(
    (kind) => HAS_REACHED[kind](after, now) && (earlier === undefined || !HAS_REACHED[kind](before, earlier)),
  )
  return militaryWinnerOf(before, after) === playerId ? ['military', ...standing] : standing
}

/**
 * Ends the game when the action reached a victory, and returns `after` itself when it did not. An economic victory writes its
 * own line here; the reducers have already written the others. Several players can win with one action (techs are revealed
 * together): the one first in turn order wins (FAQ 2.0 p. 2), in the turn the action was made in. A capital taken comes before
 * that: the battle is won before anything it frees can count.
 */
export function settleVictory(before: GameState, after: GameState): GameState {
  if (before === after || !before.active || !after.active || !gameHasStarted(after)) return after

  const reached = turnOrderOf(before)
    .map(({ playerId }) => ({ player: findPlayer(after, playerId), kinds: victoriesReached(before, after, playerId) }))
    .flatMap(({ player, kinds }) => (player === undefined || kinds.length === 0 ? [] : [{ player, kinds }]))
  const winner = (reached.find(({ kinds }) => kinds.includes('military')) ?? reached[0])?.player
  if (winner === undefined) return after

  let next = after
  for (const { player, kinds } of reached) {
    if (!kinds.includes('economic')) continue
    next = appendPublicLog(next, player.username, player.playerId, `has ${coinsOf(after, player)} coins: an Economic victory`)
  }
  next = appendInfoLog(next, `${winner.username} won the game! Congratulations!`)
  // What was open in a live game ends with it, as when the players agree to end it
  return {
    ...next,
    active: false,
    winner: winner.username,
    ...(next.live === true ? { readyCheck: null, endVote: null, kick: null } : {}),
  }
}
