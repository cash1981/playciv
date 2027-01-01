/**
 * The four victories (human, 2026-12-25). Each is announced. A military victory ends every game at once. The other three end
 * only a game against the computer; between people the game goes on, and the players name the winner when they end it.
 *
 * Against the computer those three follow the official Advanced Tiebreaker (FAQ 2.0 p. 6; human 2027-01-01): the turn is
 * played out, and among those who reached one the highest Victory Score wins; equal scores share the victory.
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
import type { GameState, Playerhand, ReachedVictory } from './state.js'
import { gameHasStarted, turnOrderOf, turnStatus } from './turn.js'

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
 * The culture, tech and economic victories that stand now, as if reached in the current turn: for a game between people that
 * is copied to be played on against the computer, where they count from then on.
 */
export function standingVictories(state: GameState): readonly ReachedVictory[] {
  const turnNumber = turnStatus(state).currentTurn
  return turnOrderOf(state).flatMap(({ playerId }) => {
    const player = findPlayer(state, playerId)
    if (player === undefined) return []
    return (['tech', 'culture', 'economic'] as const)
      .filter((kind) => HAS_REACHED[kind](state, player))
      .map((kind) => ({ playerId, kind, turnNumber }))
  })
}

/** The player's own standing is a victory now, or they reached one this turn (`reachedVictories`). */
export function hasVictory(state: GameState, player: Playerhand): boolean {
  return (state.reachedVictories ?? []).some((entry) => entry.playerId === player.playerId) ||
    Object.values(HAS_REACHED).some((reached) => reached(state, player))
}

/** The wonders the player has: on the board in their name, or obsoleted while it was theirs. A destroyed one is gone. */
function wondersOf(state: GameState, playerId: string): number {
  return state.board.pieces.filter((piece) => {
    if (piece.category !== 'wonder') return false
    if (piece.disabled !== true) return piece.ownerId === playerId
    // Obsoleting clears the owner: the change that did it still says whose it was
    const obsoleted = state.board.history
      .map(({ change }) => change)
      .reverse()
      .find((change) => change.kind === 'owner' && change.pieceId === piece.id && change.disabled?.to === true)
    return obsoleted?.kind === 'owner' && obsoleted.from === playerId
  }).length
}

/** FAQ 2.0 p. 6: learned technologies, spaces advanced on the culture track, coins and wonders. */
export function victoryScore(state: GameState, player: Playerhand): number {
  return player.techsChosen.length + (cultureMarkerOf(state, player)?.step ?? 0) + coinsOf(state, player) +
    wondersOf(state, player.playerId)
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
    case 'economic': {
      const coins = coinsOf(after, winner)
      // Reaching 15 counts even when they were spent before the turn was over
      return coins >= COINS_FOR_ECONOMIC_VICTORY
        ? `${winner.username} has ${coins} coins: the economic victory`
        : `${winner.username} reached ${COINS_FOR_ECONOMIC_VICTORY} coins during the turn: the economic victory`
    }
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
 * Whether the action took something back: a board Undo, a vote to undo that passed, a loot taking or an ended battle taken
 * back, or a cancellation.
 */
function tookBack(before: GameState, after: GameState): boolean {
  if (after.board.history.length < before.board.history.length) return true
  if ((after.cancellations?.events.length ?? 0) > (before.cancellations?.events.length ?? 0)) return true
  // Claim by claim: a used-up one is dropped when a new claim is made, which takes nothing back
  const had = new Map((before.lootClaims ?? []).map((claim) => [claim.id, claim.taken.length]))
  if ((after.lootClaims ?? []).some((claim) => claim.taken.length < (had.get(claim.id) ?? 0))) return true
  if (before.battle === null && after.battle !== null && before.endedBattle?.battle.id === after.battle.id) return true
  const undone = new Set(before.log.filter((entry) => entry.undo?.done === true).map((entry) => entry.id))
  return after.log.some((entry) => entry.undo?.done === true && !undone.has(entry.id))
}

/** Writes the closing lines and ends the game with these winners. */
function finish(state: GameState, winners: readonly string[], how: string): GameState {
  const names = winners.join(', ')
  let next = appendInfoLog(state, `${names} won the game! Congratulations!`)
  // The line that ends every finished game: the finish time is read from it
  next = appendInfoLog(next, `${how} Ended this game`)
  // What was open in a live game ends with it, as when the players agree to end it
  return {
    ...next,
    active: false,
    winner: names,
    ...(winners.length > 1 ? { winners } : {}),
    ...(next.live === true ? { readyCheck: null, endVote: null, kick: null } : {}),
  }
}

/** Ends a game against the computer whose turn with a victory in it is over (FAQ 2.0 p. 6). */
function decide(state: GameState, before: GameState, pending: readonly ReachedVictory[]): GameState {
  const contenders = turnOrderOf(before).flatMap(({ playerId }) => {
    const player = findPlayer(state, playerId)
    const kind = pending.find((entry) => entry.playerId === playerId)?.kind
    return player === undefined || kind === undefined ? [] : [{ player, kind, score: victoryScore(state, player) }]
  })
  const best = Math.max(...contenders.map(({ score }) => score))
  const winners = contenders.filter(({ score }) => score === best)
  const [first] = winners
  if (first === undefined) return state
  const scored = contenders.length === 1
    ? state
    : announce(state, before, `Victory scores: ${contenders.map(({ player, score }) => `${player.username} ${score}`).join(', ')}`)
  const how = winners.length === 1
    ? howWon(state, first.player, first.kind)
    : `${winners.map(({ player }) => player.username).join(' and ')} share the victory`
  return finish(scored, winners.map(({ player }) => player.username), how)
}

/** Against the computer: notes who has reached a victory, and decides the game once that turn is over. */
function settleAtTurnEnd(
  before: GameState,
  after: GameState,
  reached: readonly { readonly player: Playerhand; readonly kinds: readonly VictoryKind[] }[],
): GameState {
  const recorded = after.reachedVictories ?? []
  const undone = tookBack(before, after)
  // The culture space and Space Flight stay once reached, so one that is gone was taken back. The 15th coin counts even when
  // it is spent again (FAQ 2.0 p. 6 and the compiled rulings): it is gone only when what takes something back is what brings
  // the player under 15
  const standing = recorded.filter((entry) => {
    const player = findPlayer(after, entry.playerId)
    if (player === undefined) return false
    if (entry.kind !== 'economic' || HAS_REACHED.economic(after, player)) return HAS_REACHED[entry.kind](after, player)
    const earlier = findPlayer(before, entry.playerId)
    return !(undone && earlier !== undefined && HAS_REACHED.economic(before, earlier))
  })
  const turnNumber = turnStatus(before).currentTurn
  const added = reached.flatMap(({ player, kinds }) =>
    kinds.flatMap((kind): ReachedVictory[] =>
      kind === 'military' || standing.some((entry) => entry.playerId === player.playerId && entry.kind === kind)
        ? []
        : [{ playerId: player.playerId, kind, turnNumber }]))

  let next = after
  for (const { playerId, kind } of added) {
    const player = findPlayer(after, playerId)
    if (player === undefined) continue
    const what = kind === 'economic' ? `has ${coinsOf(after, player)} coins: an Economic victory` : `has reached a ${kind} victory`
    next = announce(next, before, `${player.username} ${what}. The game ends when this turn is over`)
  }
  const pending = [...standing, ...added]
  if (pending.length !== recorded.length || added.length > 0) next = { ...next, reachedVictories: pending }
  const over = turnStatus(after).currentTurn > Math.min(...pending.map((entry) => entry.turnNumber))
  return pending.length > 0 && over ? decide(next, before, pending) : next
}

/**
 * Announces the economic victories the action reached (the reducers have already written the others) and ends the game at a
 * military victory. Against the computer the other three end it when the turn is over (`settleAtTurnEnd`). Returns `after`
 * itself when there is nothing to act on. A capital taken comes before anything it frees can count.
 */
export function settleVictory(before: GameState, after: GameState): GameState {
  if (before === after || !before.active || !after.active || !gameHasStarted(after)) return after

  const reached = turnOrderOf(before)
    .map(({ playerId }) => ({ player: findPlayer(after, playerId), kinds: victoriesReached(before, after, playerId) }))
    .flatMap(({ player, kinds }) => (player === undefined || kinds.length === 0 ? [] : [{ player, kinds }]))
  const military = reached.find(({ kinds }) => kinds.includes('military'))
  if (military === undefined && after.vsComputer === true) return settleAtTurnEnd(before, after, reached)

  let next = after
  for (const { player, kinds } of reached) {
    if (!kinds.includes('economic')) continue
    next = announce(next, before, `${player.username} has ${coinsOf(after, player)} coins: an Economic victory`)
  }
  return military === undefined ? next : finish(next, [military.player.username], howWon(after, military.player, 'military'))
}
