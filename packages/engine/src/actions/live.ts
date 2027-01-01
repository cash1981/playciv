/**
 * Live games (issue #473): the ready check that starts one, the vote that ends one, and the kick and the leave that end
 * one with a loser. All of it is public; the only cards touched
 * are the civ cards the start deals, hidden. The time is always passed in by the caller.
 */

import { KICK_SECONDS, timeLeftMs, waitingOn } from '../clock.js'
import { COMPUTER_PLAYER_ID, hasComputerSeat } from '../computer/seat.js'
import { renameSeats } from '../rename-seats.js'
import type { EngineError } from '../errors.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import { appendInfoLog, appendPublicLog } from '../log.js'
import type { EndVote, GameState, Playerhand } from '../state.js'
import { findPlayer, findPlayerByUsername } from '../state.js'
import { gameHasStarted, turnStatus } from '../turn.js'
import { standingVictories } from '../victory.js'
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
    const left = unseat(next, player)
    if (!left.ok) return left
    next = left.value
  }
  return ok(appendInfoLog(next, 'The ready check ran out'))
}

/**
 * Takes a seat back before the game starts. A hand somebody has used stays for whoever sits down next; one nobody has
 * touched goes with its player.
 */
function unseat(state: GameState, player: Playerhand, note?: string): LiveResult {
  const left = withdrawFromGame(state, player.playerId, note)
  if (!left.ok || !untouched(state, player)) return left
  return ok({ ...left.value, withdrawnPlayers: left.value.withdrawnPlayers.filter((gone) => gone.playerId !== player.playerId) })
}

export interface RefusePlayerInput {
  readonly playerId: string
  /** The seated player the host does not want to play with. */
  readonly username: string
  readonly at: string
}

/**
 * The host takes a seat back from a player, before the game starts, and that player cannot take one at this table again.
 * The ready check, if one was running, is off with the table no longer full. Pressing ready is how a host accepts.
 */
export function refusePlayer(state: GameState, input: RefusePlayerInput): LiveResult {
  // A ready check that has run out is settled first. It may take the seat by itself; the player is still refused
  const settled = expireReadyCheck(state, { at: input.at })
  if (!settled.ok) return settled
  const table = settled.value
  const member = liveMember(table, input.playerId)
  if (!member.ok) return member
  if (!member.value.gameCreator) return refuse('Only the host can refuse a player.')
  if (gameHasStarted(table)) return refuse('The game has started.')
  // Looked for where they sat when the host pressed
  const target = findPlayerByUsername(state, input.username)
  if (target === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId: input.username })
  if (target.playerId === input.playerId) return refuse('You cannot refuse yourself.')

  // The line everybody reads does not say that it was the host's doing: who was refused stays with the two of them
  const unseated = findPlayer(table, target.playerId) === undefined
    ? ok(table)
    : unseat(table, target, 'is no longer at the table')
  if (!unseated.ok) return unseated
  return ok({ ...unseated.value, refusedPlayerIds: [...(table.refusedPlayerIds ?? []), target.playerId] })
}

/** Ends the game once every player in it has agreed; until then the state is returned as it is. */
function settle(state: GameState, vote: EndVote): LiveResult {
  // The computer has no say in ending a game it took over (issue #522)
  if (!state.players.every((player) => player.playerId === COMPUTER_PLAYER_ID || vote.agreedPlayerIds.includes(player.playerId))) {
    return ok({ ...state, endVote: vote })
  }
  const named = vote.winner === null ? state : appendInfoLog(state, `${vote.winner} won the game! Congratulations!`)
  return ok(appendInfoLog(
    { ...named, active: false, winner: vote.winner ?? state.winner, endVote: null, kick: null },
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
  /** The winner named by the proposal the player saw, or `null`: an answer to a replaced proposal is refused. */
  readonly winner: string | null
}

/** One answer against closes the vote; the last answer for ends the game. */
export function answerEndGame(state: GameState, input: AnswerEndInput): LiveResult {
  const member = liveMember(state, input.playerId)
  if (!member.ok) return member
  const vote = state.endVote
  if (vote == null) return refuse('There is no vote on ending the game.')
  if (vote.winner !== input.winner) return refuse('The proposal has changed. Read it again before you answer.')

  if (!input.agree) {
    const refused = appendPublicLog(state, member.value.username, input.playerId, 'voted against ending the game')
    return ok({ ...refused, endVote: null })
  }
  if (vote.agreedPlayerIds.includes(input.playerId)) return ok(state)
  const agreed = appendPublicLog(state, member.value.username, input.playerId, 'agreed to end the game')
  return settle(agreed, { ...vote, agreedPlayerIds: [...vote.agreedPlayerIds, input.playerId] })
}

/** One player loses and everybody else wins: the game ends here (issue #473). */
function forfeit(state: GameState, loser: Playerhand, reason: 'kick' | 'left', at: string): LiveResult {
  const winners = state.players.filter((player) => player.playerId !== loser.playerId).map((player) => player.username)
  if (winners.length === 0) return refuse('There is nobody else in the game.')
  const winner = winners.join(', ')
  const lost = appendInfoLog(
    state,
    reason === 'kick' ? `${loser.username} was kicked: the time ran out` : `${loser.username} left the game`,
  )
  return ok({
    // The line that ends every finished game: the finish time is read from it
    ...appendInfoLog(
      appendInfoLog(lost, `${winner} won the game! Congratulations!`),
      `${reason === 'kick' ? 'The kick' : 'Leaving'} Ended this game`,
    ),
    active: false,
    winner,
    winners,
    forfeit: { reason, playerId: loser.playerId, username: loser.username, at },
    readyCheck: null,
    endVote: null,
    kick: null,
  })
}

/**
 * The game that goes on after somebody left it (issue #522): a copy of the finished one, as it stood, with the computer in
 * the leaver's seat. The finished game keeps the result; this one is unrated. Earlier turns stay in the finished game, so
 * nothing from before can be cancelled here.
 */
export function continueWithComputer(finished: GameState, input: { readonly gameId: string; readonly name: string }): LiveResult {
  const forfeited = finished.forfeit
  if (finished.active || finished.live !== true || forfeited?.reason !== 'left') return refuse('Nobody left this live game.')
  // A second leaver ends it: there is one computer seat
  if (hasComputerSeat(finished)) return refuse('The computer already has a seat in this game.')
  const { forfeit: _forfeit, winners: _winners, pendingTileOffer: offer, continuedAs: _continuedAs, ...rest } = finished
  const seated = replaced(rest, forfeited.playerId, COMPUTER_PLAYER_ID) as GameState
  const game: GameState = {
    ...seated,
    // The leaver's note and address are theirs, not the computer's
    players: seated.players.map((player) => (player.playerId === COMPUTER_PLAYER_ID ? { ...player, email: null, gamenote: null } : player)),
    // The phases that have given their time are written with the id in front, so the computer is not given them again
    ...(seated.clock === undefined
      ? {}
      : {
          clock: {
            ...seated.clock,
            credited: seated.clock.credited.map((key) =>
              key.startsWith(`${forfeited.playerId}:`) ? `${COMPUTER_PLAYER_ID}${key.slice(forfeited.playerId.length)}` : key),
          },
        }),
    // An offer of two tiles made to the leaver is dropped with it; somebody else's stands
    ...(offer === undefined || offer.playerId === forfeited.playerId ? {} : { pendingTileOffer: offer }),
    id: input.gameId,
    name: input.name,
    rev: 0,
    active: true,
    winner: null,
    unrated: true,
    vsComputer: true,
    continuedFrom: finished.id,
    readyCheck: null,
    endVote: null,
    kick: null,
    calledOffKick: null,
    endedBattle: null,
    cancellations: { floorTurn: turnStatus(finished).currentTurn, sealedThrough: finished.log.length, events: [], requests: [] },
  }
  if (game.players.every((player) => player.playerId === COMPUTER_PLAYER_ID)) return refuse('There is nobody left to play.')
  // Gives the computer its name
  const renamed = renameSeats(game, new Map())
  const started = appendInfoLog(renamed, `${forfeited.username} left: the computer plays their seat from here. This game is unrated`)
  // A victory one of those left had already reached counts from here: the game ends when this turn is over. The leaver's
  // own does not pass to the computer
  const reached = standingVictories(started).filter((entry) => entry.playerId !== COMPUTER_PLAYER_ID)
  if (reached.length === 0) return ok(started)
  const announced = reached.reduce((next, { playerId, kind }) => appendInfoLog(
    next,
    `${findPlayer(next, playerId)?.username ?? playerId} had already reached ${kind === 'economic' ? 'an economic' : `a ${kind}`} victory. The game ends when this turn is over`,
  ), started)
  return ok({ ...announced, reachedVictories: reached })
}

/** `value` with every string and key that is exactly `from` written as `to`. Account ids are long random strings. */
function replaced(value: unknown, from: string, to: string): unknown {
  if (value === from) return to
  if (Array.isArray(value)) return value.map((item) => replaced(item, from, to))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key === from ? to : key, replaced(item, from, to)]))
}

export interface KickInput {
  readonly playerId: string
  readonly at: string
}

/** Starts the countdown against the player the game waits for, once their time is used up. */
export function startKick(state: GameState, input: KickInput): LiveResult {
  const member = liveMember(state, input.playerId)
  if (!member.ok) return member
  if (state.clock === undefined) return refuse('This game has no clock.')
  if (state.kick != null) return refuse('A kick is already counting down.')

  const waiting = waitingOn(state)
  if (waiting === null) return refuse('The game is not waiting for anybody.')
  if (waiting.playerId === input.playerId) return refuse('The game is waiting for you.')
  // It moves only while somebody has the page open, and there is nobody to remove
  if (waiting.playerId === COMPUTER_PLAYER_ID) return refuse('The computer cannot be kicked.')
  const target = findPlayer(state, waiting.playerId)
  if (target === undefined) return refuse('The game is not waiting for anybody.')
  if (timeLeftMs(state.clock, target.playerId, input.at) > 0) return refuse(`${target.username} still has time left.`)

  const started = appendPublicLog(
    state,
    member.value.username,
    input.playerId,
    `started a kick against ${target.username}: ${KICK_SECONDS} seconds`,
  )
  return ok({
    ...started,
    kick: {
      targetId: target.playerId,
      byId: input.playerId,
      deadline: new Date(Date.parse(input.at) + KICK_SECONDS * 1000).toISOString(),
      waitingKey: waiting.key,
    },
  })
}

/** Whether a countdown has run out, so the game is over whatever arrives next. */
export function kickIsOverdue(state: GameState, at: string): boolean {
  return state.live === true && state.active && state.kick != null && expired(state.kick.deadline, at)
}

/** Ends the game once the countdown has run out. Changes nothing before that, so anyone may ask at any time. */
export function completeKick(state: GameState, input: { readonly at: string }): LiveResult {
  if (!kickIsOverdue(state, input.at)) return ok(state)
  const target = findPlayer(state, state.kick?.targetId ?? '')
  return target === undefined ? ok({ ...state, kick: null }) : forfeit(state, target, 'kick', input.at)
}

/** Leaving a started live game loses it. */
export function leaveLiveGame(state: GameState, input: KickInput & { readonly continueAs?: string }): LiveResult {
  const member = liveMember(state, input.playerId)
  if (!member.ok) return member
  if (!gameHasStarted(state)) return refuse('The game has not started: withdraw from it instead.')
  const left = forfeit(state, member.value, 'left', input.at)
  // Where the play goes on (`continueWithComputer`), said by the finished game so that those left are taken there
  if (!left.ok || input.continueAs === undefined || hasComputerSeat(state)) return left
  return ok({ ...left.value, continuedAs: input.continueAs })
}
