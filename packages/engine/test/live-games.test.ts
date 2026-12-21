import { describe, expect, it } from 'vitest'

import {
  answerEndGame,
  createGame,
  endGame,
  expireReadyCheck,
  gameHasStarted,
  joinGame,
  markReady,
  proposeEndGame,
  toPlayerView,
  unwrap,
  unwrapErr,
  withdrawFromGame,
} from '../src/index.js'
import type { GameState } from '../src/index.js'

const AT = '2026-12-21T12:00:00.000Z'
const LATER = '2026-12-21T12:00:30.000Z'
const TOO_LATE = '2026-12-21T12:01:00.000Z'

const join = (state: GameState, name: string): GameState =>
  unwrap(joinGame(state, { playerId: `id-${name}`, username: name, gameCreator: state.players.length === 0, at: AT }))

const table = (seats = 3, live = true): GameState => {
  const names = ['anna', 'bo', 'cleo'].slice(0, seats)
  return names.reduce(join, createGame({ name: 'Evening', numOfPlayers: seats, seed: 'live', live }))
}

const ready = (state: GameState, name: string, at = LATER): GameState =>
  unwrap(markReady(state, { playerId: `id-${name}`, at }))

const started = (): GameState => ['anna', 'bo', 'cleo'].reduce((state, name) => ready(state, name), table())

describe('a turn-based game', () => {
  it('starts on the last seat and carries none of the live fields', () => {
    const state = table(3, false)
    expect(gameHasStarted(state)).toBe(true)
    expect(state).not.toHaveProperty('live')
    expect(state).not.toHaveProperty('readyCheck')
    const view = toPlayerView(state, 'id-anna')
    expect(view).not.toHaveProperty('live')
    expect(view).not.toHaveProperty('readyCheck')
    expect(view).not.toHaveProperty('endVote')
  })

  it('is still ended by its creator alone', () => {
    const state = table(3, false)
    expect(unwrap(endGame(state, { playerId: 'id-anna', username: 'anna', winner: 'anna' })).winner).toBe('anna')
  })
})

describe('the ready check', () => {
  it('opens when the last seat is taken instead of starting the game', () => {
    const state = table()
    expect(gameHasStarted(state)).toBe(false)
    expect(state.readyCheck).toEqual({ deadline: TOO_LATE, readyPlayerIds: [] })
    expect(table(3).players).toHaveLength(3)
  })

  it('starts the game when everybody has confirmed', () => {
    const two = ready(ready(table(), 'anna'), 'bo')
    expect(gameHasStarted(two)).toBe(false)
    expect(toPlayerView(two, 'id-cleo').readyCheck?.ready.slice().sort()).toEqual(['anna', 'bo'])
    const all = ready(two, 'cleo')
    expect(gameHasStarted(all)).toBe(true)
    expect(all.readyCheck).toBeNull()
  })

  it('takes a second confirmation as no change', () => {
    const once = ready(table(), 'anna')
    expect(ready(once, 'anna')).toBe(once)
  })

  it('refuses a confirmation after the deadline and from an outsider', () => {
    expect(unwrapErr(markReady(table(), { playerId: 'id-anna', at: TOO_LATE })).kind).toBe('LIVE_REFUSED')
    expect(unwrapErr(markReady(table(), { playerId: 'id-zed', at: LATER })).kind).toBe('NO_ACCESS')
  })

  it('changes nothing before the deadline', () => {
    const state = table()
    expect(unwrap(expireReadyCheck(state, { at: LATER }))).toBe(state)
  })

  it('frees the seats of the silent players after the deadline', () => {
    const next = unwrap(expireReadyCheck(ready(ready(table(), 'anna'), 'bo'), { at: TOO_LATE }))
    expect(next.players.map((player) => player.username)).toEqual(['anna', 'bo'])
    expect(next.withdrawnPlayers).toEqual([])
    expect(next.readyCheck).toBeNull()
    // The seat fills again, and everybody confirms anew
    expect(join(next, 'dora').readyCheck?.readyPlayerIds).toEqual([])
  })

  it('hands the table on when the creator is silent', () => {
    const next = unwrap(expireReadyCheck(ready(table(), 'bo'), { at: TOO_LATE }))
    expect(next.players.map((player) => player.username)).toEqual(['bo'])
    expect(next.players[0]?.gameCreator).toBe(true)
  })

  it('keeps the creator when nobody confirmed', () => {
    const next = unwrap(expireReadyCheck(table(), { at: TOO_LATE }))
    expect(next.players.map((player) => player.username)).toEqual(['anna'])
    expect(next.players[0]?.gameCreator).toBe(true)
  })

  it('is called off when a player leaves', () => {
    expect(unwrap(withdrawFromGame(table(), 'id-bo')).readyCheck).toBeNull()
  })
})

describe('ending a live game', () => {
  it('cannot be done by the creator alone, or by anybody leaving', () => {
    const state = started()
    expect(unwrapErr(endGame(state, { playerId: 'id-anna', username: 'anna', winner: 'anna' })).kind).toBe('LIVE_REFUSED')
    expect(unwrapErr(withdrawFromGame(state, 'id-bo')).kind).toBe('LIVE_REFUSED')
  })

  it('keeps its players after it has ended, so no result is taken back', () => {
    const over = unwrap(endGame(started(), { playerId: 'id-root', username: 'admin' }))
    expect(unwrapErr(withdrawFromGame(over, 'id-bo')).kind).toBe('LIVE_REFUSED')
  })

  it('holds an admin who is playing to the vote, but not one who is not', () => {
    const state = started()
    expect(unwrapErr(endGame(state, { playerId: 'id-anna', username: 'admin' })).kind).toBe('LIVE_REFUSED')
    expect(unwrap(endGame(state, { playerId: 'id-root', username: 'admin' })).active).toBe(false)
  })

  it('can be called off by the creator before it starts, without a winner', () => {
    const state = table()
    expect(unwrapErr(endGame(state, { playerId: 'id-anna', username: 'anna', winner: 'anna' })).kind).toBe('LIVE_REFUSED')
    const ended = unwrap(endGame(state, { playerId: 'id-anna', username: 'anna' }))
    expect(ended.active).toBe(false)
    expect(ended.readyCheck).toBeNull()
  })

  it('passes when every player agrees, and names the proposed winner', () => {
    const asked = unwrap(proposeEndGame(started(), { playerId: 'id-anna', winner: 'bo' }))
    expect(asked.active).toBe(true)
    expect(toPlayerView(asked, 'id-bo').endVote).toEqual({ proposedBy: 'anna', winner: 'bo', agreed: ['anna'] })
    const two = unwrap(answerEndGame(asked, { playerId: 'id-bo', agree: true }))
    expect(two.active).toBe(true)
    const ended = unwrap(answerEndGame(two, { playerId: 'id-cleo', agree: true }))
    expect(ended.active).toBe(false)
    expect(ended.winner).toBe('bo')
    expect(ended.endVote).toBeNull()
    expect(ended.log.at(-1)?.publicLog).toMatch(/^System: .* Ended this game$/)
  })

  it('is stopped by one vote against', () => {
    const asked = unwrap(proposeEndGame(started(), { playerId: 'id-anna', winner: 'anna' }))
    const refused = unwrap(answerEndGame(asked, { playerId: 'id-cleo', agree: false }))
    expect(refused.active).toBe(true)
    expect(refused.endVote).toBeNull()
    expect(refused.winner).toBeNull()
  })

  it('refuses a second proposal, an unknown winner and a vote nobody opened', () => {
    const state = started()
    const asked = unwrap(proposeEndGame(state, { playerId: 'id-anna' }))
    expect(unwrapErr(proposeEndGame(asked, { playerId: 'id-bo' })).kind).toBe('LIVE_REFUSED')
    expect(unwrapErr(proposeEndGame(state, { playerId: 'id-anna', winner: 'zed' })).kind).toBe('PLAYER_NOT_FOUND')
    expect(unwrapErr(answerEndGame(state, { playerId: 'id-bo', agree: true })).kind).toBe('LIVE_REFUSED')
  })
})
