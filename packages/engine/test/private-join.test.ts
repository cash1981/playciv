/** Private games (issue #348): `joinGame` seats only the invited. */

import { describe, expect, it } from 'vitest'

import { PLAYER_COLORS, createGame, joinGame, toPlayerView, withdrawFromGame } from '../src/index.js'
import { migrateGameState } from '../src/migrate.js'
import type { GameState } from '../src/index.js'

describe('joinGame in a private game', () => {
  const base = createGame({ name: 'private', numOfPlayers: 3, seed: 'private', secret: 's', players: [] })
  const state = { ...base, invitedPlayerIds: ['a', 'b'] }

  it('refuses a player who was not invited', () => {
    const result = joinGame(state, { playerId: 'c', username: 'c' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.kind).toBe('NOT_INVITED')
  })

  it('seats an invited player, and anyone in a public game', () => {
    expect(joinGame(state, { playerId: 'b', username: 'b' }).ok).toBe(true)
    expect(joinGame(base, { playerId: 'c', username: 'c' }).ok).toBe(true)
  })

  it('keeps a withdrawn seat for the invited too: a stranger cannot take it over', () => {
    const seated = (id: string) => (current: GameState): GameState => {
      const result = joinGame(current, { playerId: id, username: id })
      if (!result.ok) throw new Error('join failed')
      return result.value
    }
    const full = seated('b')(seated('a')(state))
    const left = withdrawFromGame(full, 'b')
    if (!left.ok) throw new Error('withdraw failed')
    expect(left.value.withdrawnPlayers).toHaveLength(1)
    const stranger = joinGame(left.value, { playerId: 'c', username: 'c' })
    expect(stranger.ok).toBe(false)
    if (!stranger.ok) expect(stranger.error.kind).toBe('NOT_INVITED')
    // Only an invited account that is not seated may take the freed seat.
    expect(joinGame(left.value, { playerId: 'b', username: 'b' }).ok).toBe(true)
  })

  it('survives a migration', () => {
    expect(migrateGameState(state as unknown as GameState).invitedPlayerIds).toEqual(['a', 'b'])
  })

  it('projects private, mayJoin, and availableColors onto PlayerView without leaking invitedPlayerIds', () => {
    const joinedA = joinGame(state, { playerId: 'a', username: 'a', color: 'Red' })
    if (!joinedA.ok) throw new Error('join failed')

    const publicView = toPlayerView(base, 'stranger')
    expect(publicView.private).toBe(false)
    expect(publicView.mayJoin).toBe(true)
    expect(publicView.availableColors).toEqual([...PLAYER_COLORS])

    const invitedView = toPlayerView(joinedA.value, 'b')
    expect(invitedView.private).toBe(true)
    expect(invitedView.mayJoin).toBe(true)
    expect(invitedView.availableColors).toEqual(PLAYER_COLORS.filter((color) => color !== 'Red'))
    expect(JSON.stringify(invitedView)).not.toContain('invitedPlayerIds')

    const strangerView = toPlayerView(joinedA.value, 'c')
    expect(strangerView.private).toBe(true)
    expect(strangerView.mayJoin).toBe(false)

    const anonView = toPlayerView(joinedA.value, '')
    expect(anonView.private).toBe(true)
    expect(anonView.mayJoin).toBe(false)

    // Before the game starts, a withdrawal leaves all untaken colors available
    const joinedB = joinGame(joinedA.value, { playerId: 'b', username: 'b', color: 'Blue' })
    if (!joinedB.ok) throw new Error('join failed')
    const leftBeforeStart = withdrawFromGame(joinedB.value, 'b')
    if (!leftBeforeStart.ok) throw new Error('withdraw failed')
    const preStartView = toPlayerView(leftBeforeStart.value, 'b')
    expect(preStartView.availableColors).toEqual(PLAYER_COLORS.filter((color) => color !== 'Red'))

    // Once all seats fill and the game starts, a withdrawal narrows availableColors to that seat's color
    const rejoinedB = joinGame(leftBeforeStart.value, { playerId: 'b', username: 'b', color: 'Blue' })
    if (!rejoinedB.ok) throw new Error('join failed')
    const startedWithA = joinGame({ ...rejoinedB.value, invitedPlayerIds: ['a', 'b', 'c'] }, {
      playerId: 'c', username: 'c', color: 'Purple',
    })
    if (!startedWithA.ok) throw new Error('join failed')
    const leftStarted = withdrawFromGame(startedWithA.value, 'b')
    if (!leftStarted.ok) throw new Error('withdraw failed')
    const replacementView = toPlayerView(leftStarted.value, 'b')
    expect(replacementView.availableColors).toEqual(['Blue'])
  })
})
