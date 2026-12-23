/** Unrated games: chosen at creation, shown in the lists, and counted nowhere in the highscore. */

import { createGame, joinGame } from '@civ/engine'
import type { GameState, HighscoreResult } from '@civ/engine'
import { describe, expect, it } from 'vitest'

import { createTestApp } from '../src/app.js'
import { D1Repository } from '../src/store/d1.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'

async function setUp() {
  const { app, repo } = await createTestApp({})
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username: 'anna', password: 'hemmelig', email: 'anna@example.com', securityAnswer: 'writing' },
  })
  const { token } = (await response.json()) as { token: string }
  const create = (payload: Record<string, unknown>) =>
    inject(app, { method: 'POST', url: '/api/games', headers: bearer(token), payload })
  return { app, repo, create }
}

/** A two player game that somebody has won. */
function wonGame(name: string, unrated: boolean): GameState {
  const first = joinGame(createGame({ name, numOfPlayers: 2, seed: name, unrated }),
    { playerId: 'a', username: 'Alice', gameCreator: true })
  const second = first.ok ? joinGame(first.value, { playerId: 'b', username: 'Bob' }) : undefined
  if (second === undefined || !second.ok) throw new Error('fixture join failed')
  return { ...second.value, active: false, winner: 'Alice' }
}

const countsOnlyTheRatedGame = (result: HighscoreResult): void => {
  expect(result.players.totalNumberOfGames).toBe(1)
  expect(result.ratings?.find((entry) => entry.username === 'Alice')?.games).toBe(1)
}

describe('unrated games', () => {
  it.each([false, true])('can be chosen when a game is created (live: %s)', async (live) => {
    const { app, repo, create } = await setUp()
    const created = await create({ name: 'Trial', numOfPlayers: 2, unrated: true, live })
    expect(created.status).toBe(201)
    const summary = (await created.json()) as { id: string; unrated?: boolean }
    expect(summary.unrated).toBe(true)
    expect((await repo.findGame(summary.id))?.unrated).toBe(true)
    const listed = await (await inject(app, { url: '/api/public/games' })).json<{ unrated?: boolean }[]>()
    expect(listed[0]?.unrated).toBe(true)
  })

  it('is rated unless chosen, and refuses anything but true or false', async () => {
    const { repo, create } = await setUp()
    const created = await create({ name: 'Match', numOfPlayers: 2 })
    const summary = (await created.json()) as { id: string; unrated?: boolean }
    expect(summary).not.toHaveProperty('unrated')
    expect(await repo.findGame(summary.id)).not.toHaveProperty('unrated')
    expect((await create({ name: 'Odd', numOfPlayers: 2, unrated: 'yes' })).status).toBe(400)
  })

  it('is left out of the highscore in the file store', async () => {
    const { repo } = await setUp()
    await repo.saveGame(wonGame('Rated', false))
    await repo.saveGame(wonGame('Unrated', true))
    expect(await repo.finishedGamesForHighscore()).toHaveLength(1)
    countsOnlyTheRatedGame(await repo.cachedHighscore())
  })

  it('is left out of the highscore in D1', async () => {
    const adapter = await createD1Adapter(readMigrations())
    const repo = new D1Repository(adapter.db)
    for (const username of ['Alice', 'Bob']) {
      await repo.createPlayer({ id: username, username, email: null, passwordHash: '', createdAt: '' })
    }
    await repo.saveGame(wonGame('Rated', false))
    await repo.saveGame(wonGame('Unrated', true))
    expect(await repo.finishedGamesForHighscore()).toHaveLength(1)
    countsOnlyTheRatedGame(await repo.cachedHighscore())
  })
})
