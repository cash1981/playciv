/**
 * Live games (issue #473): the ready check that starts one, and the vote that ends one. Both are public, and neither
 * touches a card. The time is always passed in by the caller.
 */

import type { EngineError } from '../errors.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import { appendInfoLog, appendPublicLog } from '../log.js'
import type { EndVote, GameState, Playerhand } from '../state.js'
import { findPlayer, findPlayerByUsername } from '../state.js'
import { gameHasStarted } from '../turn.js'
import { startIfAllPlayers, withdrawFromGame } from './game.js'

type LiveResult = Result<GameState, EngineError>

const refuse = (reason: string): LiveResult => err({ kind: 'LIVE_REFUSED', reason })

/** The player in a live game that is still on, or why there is none. */
function liveMember(state: GameState, playerId: string): Result<Playerhand, EngineError> {
  if (state.live !== true) return err({ kind: 'LIVE_REFUSED', reason: 'This is not a live game.' })
  if (!state.active) return err({ kind: 'LIVE_REFUSED', reason: 'This game has ended.' })
  const player = findPlayer(state, playerId)
  return player === undefined ? err({ kind: 'NO_ACCESS', playerId }) : ok(player)
}

const expired = (deadline: string | null, at: string): boolean =>
  deadline !== null && Date.parse(at) >= Date.parse(deadline)

export interface ReadyInput {
  readonly playerId: string
  readonly at: string
}

/** Confirms the viewer is here. The last confirmation starts the game. Confirming twice changes nothing. */
export function markReady(state: GameState, input: ReadyInput): LiveResult {
  const member = liveMember(state, input.playerId)
  if (!member.ok) return member
  const check = state.readyCheck
  if (check == null) return refuse('There is no ready check running.')
  if (expired(check.deadline, input.at)) return refuse('The ready check has run out.')
  if (check.readyPlayerIds.includes(input.playerId)) return ok(state)

  const readyPlayerIds = [...check.readyPlayerIds, input.playerId]
  const confirmed = appendPublicLog(state, member.value.username, input.playerId, 'is ready')
  if (!confirmed.players.every((player) => readyPlayerIds.includes(player.playerId))) {
    return ok({ ...confirmed, readyCheck: { ...check, readyPlayerIds } })
  }
  return ok(startIfAllPlayers({ ...confirmed, readyCheck: null }))
}

/** Nothing has been done with this hand, so it can go away with its player instead of waiting for a successor. */
const untouched = (state: GameState, player: Playerhand): boolean =>
  player.civilization === null &&
  player.items.length === 0 &&
  player.techsChosen.length === 0 &&
  player.socialPolicies.length === 0 &&
  player.playerTurns.length === 0 &&
  !state.board.pieces.some((piece) => piece.placedBy === player.playerId)

/**
 * After the deadline, the players who did not confirm lose their seats and the table is open again. When nobody
 * confirmed, the creator keeps the table. Changes nothing before the deadline, so anyone may ask at any time.
 */
export function expireReadyCheck(state: GameState, input: { readonly at: string }): LiveResult {
  const check = state.readyCheck
  if (state.live !== true || !state.active || check == null || !expired(check.deadline, input.at)) return ok(state)

  const silent = state.players.filter((player) => !check.readyPlayerIds.includes(player.playerId))
  const host = silent.find((player) => player.gameCreator) ?? silent[0]
  const removed = silent.length === state.players.length
    ? silent.filter((player) => player.playerId !== host?.playerId)
    : silent

  let next: GameState = { ...state, readyCheck: null }
  for (const player of removed) {
    const left = withdrawFromGame(next, player.playerId)
    if (!left.ok) return left
    next = untouched(state, player)
      ? { ...left.value, withdrawnPlayers: left.value.withdrawnPlayers.filter((gone) => gone.playerId !== player.playerId) }
      : left.value
  }
  return ok(appendInfoLog(next, 'The ready check ran out'))
}

/** Ends the game once every player in it has agreed; until then the state is returned as it is. */
function settle(state: GameState, vote: EndVote): LiveResult {
  if (!state.players.every((player) => vote.agreedPlayerIds.includes(player.playerId))) {
    return ok({ ...state, endVote: vote })
  }
  const named = vote.winner === null ? state : appendInfoLog(state, `${vote.winner} won the game! Congratulations!`)
  return ok(appendInfoLog(
    { ...named, active: false, winner: vote.winner ?? state.winner, endVote: null },
    'All players agreed and Ended this game',
  ))
}

export interface ProposeEndInput {
  readonly playerId: string
  /** The username proposed as winner; left out to end without one. */
  readonly winner?: string
}

/** Asks the others to end a started game. The proposer has agreed by asking. */
export function proposeEndGame(state: GameState, input: ProposeEndInput): LiveResult {
  const member = liveMember(state, input.playerId)
  if (!member.ok) return member
  if (!gameHasStarted(state)) return refuse('The game has not started, so there is nothing to vote on.')
  if (state.endVote != null) return refuse('There is already a vote on ending the game.')

  const winner = input.winner === undefined || input.winner === '' ? null : input.winner
  if (winner !== null && findPlayerByUsername(state, winner) === undefined) {
    return err({ kind: 'PLAYER_NOT_FOUND', playerId: winner })
  }
  const asked = appendPublicLog(
    state,
    member.value.username,
    input.playerId,
    winner === null ? 'proposed to end the game without a winner' : `proposed to end the game with ${winner} as the winner`,
  )
  return settle(asked, { proposedBy: input.playerId, winner, agreedPlayerIds: [input.playerId] })
}

export interface AnswerEndInput {
  readonly playerId: string
  readonly agree: boolean
}

/** One answer against closes the vote; the last answer for ends the game. */
export function answerEndGame(state: GameState, input: AnswerEndInput): LiveResult {
  const member = liveMember(state, input.playerId)
  if (!member.ok) return member
  const vote = state.endVote
  if (vote == null) return refuse('There is no vote on ending the game.')

  if (!input.agree) {
    const refused = appendPublicLog(state, member.value.username, input.playerId, 'voted against ending the game')
    return ok({ ...refused, endVote: null })
  }
  if (vote.agreedPlayerIds.includes(input.playerId)) return ok(state)
  const agreed = appendPublicLog(state, member.value.username, input.playerId, 'agreed to end the game')
  return settle(agreed, { ...vote, agreedPlayerIds: [...vote.agreedPlayerIds, input.playerId] })
}
