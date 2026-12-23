/** Unrated games: fixed at creation, public, and absent from a rated game. */

import { describe, expect, it } from 'vitest'

import { createGame, toPlayerView } from '../src/index.js'

describe('unrated games', () => {
  it('marks the game and every view of it', () => {
    const game = createGame({ name: 'Trial', numOfPlayers: 2, seed: 'trial', unrated: true })
    expect(game.unrated).toBe(true)
    expect(toPlayerView(game, 'somebody').unrated).toBe(true)
  })

  it('leaves a rated game and its views as they were', () => {
    const game = createGame({ name: 'Match', numOfPlayers: 2, seed: 'match', unrated: false })
    expect(game).not.toHaveProperty('unrated')
    expect(toPlayerView(game, 'somebody')).not.toHaveProperty('unrated')
  })
})
