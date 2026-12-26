/**
 * The four victories (human, 2026-12-25). Each is announced. A military victory ends every game at once. The other three end
 * only a game against the computer; between people the game goes on, and the players name the winner when they end it.
 *
 * The base rules (p. 22-23, 26) and Fame and Fortune p. 6 let each one win at once: 15 coins, Space Flight researched, the
 * Culture Victory space reached, or a defended capital taken. Coins come from many places and some are read from the board
 * (a scout leaving a coin square can give its owner the 15th, FAQ 2.0 p. 2), so this compares the state before and after an
 * action instead of asking every reducer. The server runs it after every action, and whoever drives the engine directly must
 * do the same.
 *
 * Only a victory reached by the action counts, so nothing is announced twice while it lasts.
 */

import { coinSourcesOf, totalCoins } from './coins.js'
import { CULTURE_VICTORY_STEP } from './board.js'
import { cultureMarkerOf } from './culture-track.js'
import { SPACE_FLIGHT } from './actions/player.js'
import { appendInfoLog, appendLog } from './log.js'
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

/**
 * Who took a capital in the battle this action ended, if it did. The battle must have been on before it: taking back a move that
 * started a battle, or a rewind, puts an older ended battle back, and that one is not won again.
 */
function militaryWinnerOf(before: GameState, after: GameState): string | undefined {
  const ended = after.endedBattle
  return ended !== null && before.battle?.id === ended.battle.id ? ended.militaryVictory : undefined
}

/** The victories `playerId` reached between the two states. */
export function victoriesReached(before: GameState, after: GameState, playerId: string): readonly VictoryKind[] {
  const now = findPlayer(after, playerId)
  const earlier = findPlayer(before, playerId)
  if (now === undefined || earlier === undefined) return []
  const standing = (['tech', 'culture', 'economic'] as const).filter(
    (kind) => HAS_REACHED[kind](after, now) && !HAS_REACHED[kind](before, earlier),
  )
  return militaryWinnerOf(before, after) === playerId ? ['military', ...standing] : standing
}

/** A player as the closing line names them: with the civilization they play, when they have one. */
const namedWithCivilization = (player: Playerhand): string =>
  player.civilization === null ? player.username : `${player.username} (${player.civilization.name})`

/** Whose capital the military winner took: the other side of the battle that was just ended. */
function beatenBy(after: GameState, winnerId: string): string {
  const sides = after.endedBattle === null ? [] : [after.endedBattle.battle.attacker, after.endedBattle.battle.defender]
  const loser = findPlayer(after, sides.find((side) => side.playerId !== winnerId)?.playerId ?? '')
  return loser === undefined ? 'the enemy' : namedWithCivilization(loser)
}

/** What the winner did, and which victory it is, as the line that ends the game says it. */
function howWon(after: GameState, winner: Playerhand, kind: VictoryKind): string {
  switch (kind) {
    case 'military':
      return `${winner.username} destroyed the capital of ${beatenBy(after, winner.playerId)}: the military victory`
    case 'tech':
      return `${winner.username} researched ${SPACE_FLIGHT}: the tech victory`
    case 'culture':
      return `${winner.username} reached the Culture Victory space: the culture victory`
    case 'economic':
      return `${winner.username} has ${coinsOf(after, winner)} coins: the economic victory`
  }
}

/**
 * A System line, so it never reads as the player playing on, with the time of the action that caused it, so a cancellation
 * counts it as that action's own line and not as later play (as `pyramids-blockade.ts` does).
 */
function announce(state: GameState, before: GameState, message: string): GameState {
  const at = state.log.slice(before.log.length).at(-1)?.createdAt ?? null
  return appendLog(state, { username: 'System', publicLog: `System: ${message}`, ...(at === null ? {} : { createdAt: at }) })
}

/**
 * Announces the economic victories the action reached (the reducers have already written the others) and ends the game at a
 * military victory or, against the computer, at any. Returns `after` itself when the action reached no victory it has to act
 * on. Several players can win with one action (techs are revealed together): the one first in turn order wins (FAQ 2.0 p. 2),
 * in the turn the action was made in. A capital taken comes before that: the battle is won before anything it frees can count.
 */
export function settleVictory(before: GameState, after: GameState): GameState {
  if (before === after || !before.active || !after.active || !gameHasStarted(after)) return after

  const reached = turnOrderOf(before)
    .map(({ playerId }) => ({ player: findPlayer(after, playerId), kinds: victoriesReached(before, after, playerId) }))
    .flatMap(({ player, kinds }) => (player === undefined || kinds.length === 0 ? [] : [{ player, kinds }]))
  let next = after
  for (const { player, kinds } of reached) {
    if (!kinds.includes('economic')) continue
    next = announce(next, before, `${player.username} has ${coinsOf(after, player)} coins: an Economic victory`)
  }
  const military = reached.find(({ kinds }) => kinds.includes('military'))
  const won = military ?? (after.vsComputer === true ? reached[0] : undefined)
  const [kind] = won?.kinds ?? []
  if (won === undefined || kind === undefined) return next
  const winner = won.player

  next = appendInfoLog(next, `${winner.username} won the game! Congratulations!`)
  // The line that ends every finished game: the finish time is read from it
  next = appendInfoLog(next, `${howWon(after, winner, kind)} Ended this game`)
  // What was open in a live game ends with it, as when the players agree to end it
  return {
    ...next,
    active: false,
    winner: winner.username,
    ...(next.live === true ? { readyCheck: null, endVote: null, kick: null } : {}),
  }
}
