/**
 * Expected game pace (issue #448): pure metadata chosen at creation time.
 */

import { describe, expect, it } from 'vitest'

import { createGame } from '../src/create-game.js'
import { GAME_PACES, isGamePace } from '../src/game-pace.js'
import type { GamePace } from '../src/game-pace.js'
import { migrateGameState } from '../src/migrate.js'
import type { GameState } from '../src/state.js'
import { toPlayerView } from '../src/state.js'

const base = (pace?: GamePace | null): GameState =>
  createGame({
    name: 'paced',
    numOfPlayers: 2,
    seed: 'paced',
    players: [{ playerId: 'a', username: 'A' }],
    ...(pace === undefined ? {} : { pace }),
  })

describe('game pace', () => {
  it('defaults to null when omitted', () => {
    expect(base().pace).toBeNull()
  })

  it.each(GAME_PACES)('createGame stores pace %s', (pace) => {
    expect(base(pace).pace).toBe(pace)
  })

  it('toPlayerView exposes pace to seated players and spectators', () => {
    const paced = base('fast')
    expect(toPlayerView(paced, 'a').pace).toBe('fast')
    expect(toPlayerView(paced, 'stranger').pace).toBe('fast')
    expect(toPlayerView(base(), 'a').pace).toBeNull()
    expect(toPlayerView(base(), 'stranger').pace).toBeNull()
  })

  it('migrateGameState defaults missing pace to null and preserves existing pace', () => {
    const { pace: _dropped, ...older } = base('fast')
    expect(migrateGameState(older as unknown as GameState).pace).toBeNull()
    expect(migrateGameState({ ...older, pace: 'unknown' } as unknown as GameState).pace).toBeNull()
    expect(migrateGameState(base('moderate')).pace).toBe('moderate')
  })

  it('isGamePace accepts valid tiers and rejects invalid values', () => {
    for (const pace of GAME_PACES) {
      expect(isGamePace(pace)).toBe(true)
    }
    for (const invalid of ['', 'slow', 'standard', 'turbo', null, undefined, 123, {}]) {
      expect(isGamePace(invalid)).toBe(false)
    }
  })
})
