/** The computer takes the seat of somebody who leaves a live game (issue #522). */
import { describe, expect, it } from 'vitest'

import {
  COMPUTER_PLAYER_ID,
  answerEndGame,
  computerStep,
  computerToMove,
  continueWithComputer,
  createGame,
  dealStartingCivs,
  joinGame,
  leaveLiveGame,
  markReady,
  proposeEndGame,
  toPlayerView,
  unwrap,
} from '../src/index.js'
import type { GameState } from '../src/index.js'

const AT = '2027-01-01T12:00:00.000Z'
const NAMES = ['anna', 'bo', 'cleo', 'dan', 'eve']

/** A started live game with everybody's civilizations dealt. */
function started(seats: number): GameState {
  const names = NAMES.slice(0, seats)
  const joined = names.reduce(
    (state, name) => unwrap(joinGame(state, { playerId: `id-${name}`, username: name, gameCreator: state.players.length === 0, at: AT })),
    createGame({ name: 'Evening', numOfPlayers: seats, seed: `takeover-${seats}`, live: true }),
  )
  return dealStartingCivs(names.reduce((state, name) => unwrap(markReady(state, { playerId: `id-${name}`, at: AT })), joined))
}

const left = (seats: number, who = 'bo'): GameState =>
  unwrap(leaveLiveGame(started(seats), { playerId: `id-${who}`, at: AT, continueAs: 'next' }))
const takenOver = (seats: number, who = 'bo'): GameState =>
  unwrap(continueWithComputer(left(seats, who), { gameId: 'next', name: 'Evening, with the computer' }))

/** Every computer move the takeover seat makes until it waits for a person. */
function play(state: GameState): GameState {
  let next = state
  for (let moves = 0; moves < 200 && computerToMove(next, COMPUTER_PLAYER_ID); moves++) {
    const step = unwrap(computerStep(next, COMPUTER_PLAYER_ID, AT))
    if (step.move === null) break
    next = step.state
  }
  return next
}

describe('leaving a live game', () => {
  it('ends it as before, and says where the play goes on', () => {
    const finished = left(3)
    expect(finished.active).toBe(false)
    expect(finished.winners).toEqual(['anna', 'cleo'])
    expect(finished.forfeit?.playerId).toBe('id-bo')
    expect(finished.continuedAs).toBe('next')
    expect(toPlayerView(finished, 'id-anna').continuedAs).toBe('next')
  })

  it('gives the computer the seat in an unrated copy, and leaves the finished game alone', () => {
    const finished = left(3)
    const before = JSON.stringify(finished)
    const game = unwrap(continueWithComputer(finished, { gameId: 'next', name: 'Evening, with the computer' }))
    expect(JSON.stringify(finished)).toBe(before)
    expect(game).toMatchObject({ id: 'next', active: true, winner: null, unrated: true, vsComputer: true, live: true, continuedFrom: finished.id })
    expect(game).not.toHaveProperty('winners')
    expect(game).not.toHaveProperty('forfeit')
    expect(game).not.toHaveProperty('continuedAs')
    expect(game.players.map((player) => player.username)).toEqual(finished.players.map((player) => (player.username === 'bo' ? 'Computer' : player.username)))
    // The leaver holds nothing there any more, and sees what anybody watching sees
    expect(game.players.some((player) => player.playerId === 'id-bo')).toBe(false)
    expect(toPlayerView(game, 'id-bo').you).toBeNull()
    const seat = game.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)!
    expect(seat.items.map((item) => item.id)).toEqual(finished.players.find((player) => player.playerId === 'id-bo')!.items.map((item) => item.id))
  })

  it.each([2, 3, 4, 5])('lets the computer play on with %i at the table', (seats) => {
    const game = takenOver(seats)
    expect(computerToMove(game, COMPUTER_PLAYER_ID)).toBe(true)
    const after = play(game)
    expect(after.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)!.items).not.toEqual(
      game.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)!.items,
    )
  })

  it('does not wait for the computer when the others agree to end', () => {
    const proposed = unwrap(proposeEndGame(takenOver(3), { playerId: 'id-anna' }))
    expect(unwrap(answerEndGame(proposed, { playerId: 'id-cleo', agree: true, winner: null })).active).toBe(false)
  })

  it('takes nobody over a second time', () => {
    const again = unwrap(leaveLiveGame(takenOver(3), { playerId: 'id-cleo', at: AT, continueAs: 'third' }))
    expect(again.active).toBe(false)
    expect(again).not.toHaveProperty('continuedAs')
    expect(continueWithComputer(again, { gameId: 'third', name: 'x' }).ok).toBe(false)
  })

  it('names the computer apart from everybody at the table', () => {
    const finished = left(3)
    const clash: GameState = { ...finished, players: finished.players.map((player) => (player.playerId === 'id-cleo' ? { ...player, username: 'Computer' } : player)) }
    const game = unwrap(continueWithComputer(clash, { gameId: 'next', name: 'x' }))
    expect(game.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)!.username).toBe('The computer')
  })

  it('gives the computer no phase time twice, and none of the note and address of the leaver', () => {
    const finished = left(3)
    const noted: GameState = {
      ...finished,
      players: finished.players.map((player) => (player.playerId === 'id-bo' ? { ...player, email: 'bo@example.com', gamenote: 'mine' } : player)),
      clock: { ...finished.clock!, credited: ['id-bo:1:SOT', 'id-anna:1:SOT'] },
    }
    const game = unwrap(continueWithComputer(noted, { gameId: 'next', name: 'x' }))
    expect(game.clock!.credited).toEqual(['computer:1:SOT', 'id-anna:1:SOT'])
    expect(game.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)).toMatchObject({ email: null, gamenote: null })
    // Nothing from before the takeover can be cancelled: its saved games are not here
    expect(game.cancellations!.sealedThrough).toBe(finished.log.length)
  })

  it('counts a victory somebody still there had already reached, once the turn is over', () => {
    const finished = left(3)
    const rich = (state: GameState, playerId: string): GameState => ({
      ...state,
      players: state.players.map((player) => (player.playerId === playerId ? { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, sheet: 15 } } } : player)),
    })
    const game = unwrap(continueWithComputer(rich(finished, 'id-anna'), { gameId: 'next', name: 'x' }))
    expect(game.active).toBe(true)
    expect(game.reachedVictories).toEqual([{ playerId: 'id-anna', kind: 'economic', turnNumber: 1 }])
    expect(game.log.at(-1)!.publicLog).toContain('anna had already reached an economic victory. The game ends when this turn is over')
    // The leaver's own does not become the computer's
    expect(unwrap(continueWithComputer(rich(finished, 'id-bo'), { gameId: 'next', name: 'x' }))).not.toHaveProperty('reachedVictories')
  })

  it('refuses a game that is still on', () => {
    expect(continueWithComputer(started(3), { gameId: 'next', name: 'x' }).ok).toBe(false)
  })
})
