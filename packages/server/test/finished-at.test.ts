/**
 * When a finished game ended, for the games list (the Finished column): the newest time in its log. An active game
 * has none, and neither does a game that ended before log lines carried a time.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import { finishedAtOf, toPublicSummary } from '../src/routes/games.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import { bearer, inject } from './helpers.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp()
  app = created.app
  repo = created.repo
})

async function register(username: string): Promise<string> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'hemmelig', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  return ((await response.json()) as { token: string }).token
}

interface Listed { id: string; active: boolean; finishedAt: string | null }

const listed = async (): Promise<Listed[]> =>
  (await (await inject(app, { url: '/api/public/games' })).json()) as Listed[]

describe('finishedAt in the games list', () => {
  it('is null while a game is active and the time it ended once it is over', async () => {
    const token = await register('ender')
    const open = (await (await inject(app, {
      method: 'POST', url: '/api/games', headers: bearer(token), payload: { name: 'Open', numOfPlayers: 3 },
    })).json()) as { id: string }
    const done = (await (await inject(app, {
      method: 'POST', url: '/api/games', headers: bearer(token), payload: { name: 'Done', numOfPlayers: 3 },
    })).json()) as { id: string }
    expect((await listed()).map((game) => game.finishedAt)).toEqual([null, null])

    const before = new Date().toISOString()
    const ended = await inject(app, { method: 'POST', url: `/api/games/${done.id}/end`, headers: bearer(token), payload: {} })
    expect(ended.status).toBe(200)

    const games = await listed()
    expect(games.find((game) => game.id === open.id)?.finishedAt).toBeNull()
    const finishedAt = games.find((game) => game.id === done.id)?.finishedAt ?? null
    expect(finishedAt).not.toBeNull()
    expect((finishedAt ?? '') >= before).toBe(true)
  })

  it('is the time of the end line, not of a later correction by an admin', async () => {
    const token = await register('corrector')
    const created = (await (await inject(app, {
      method: 'POST', url: '/api/games', headers: bearer(token), payload: { name: 'Fixed', numOfPlayers: 3 },
    })).json()) as { id: string }
    await inject(app, { method: 'POST', url: `/api/games/${created.id}/end`, headers: bearer(token), payload: {} })
    const game = await repo.findGame(created.id)
    if (game === undefined) throw new Error('the game was not saved')
    const endedAt = finishedAtOf(game)
    expect(endedAt).not.toBeNull()
    const [first] = game.log
    if (first === undefined) throw new Error('a game has log lines')
    const corrected = { ...game, log: [...game.log, { ...first, publicLog: 'System: admin set a score', createdAt: '2099-01-01T00:00:00.000Z' }] }
    expect(finishedAtOf(corrected)).toBe(endedAt)
  })

  it('is the time of the victory that ended a game against the computer, also when an admin ends it again later', async () => {
    const token = await register('victor')
    const second = await register('second')
    const { id } = (await (await inject(app, {
      method: 'POST', url: '/api/games', headers: bearer(token), payload: { name: 'Won', numOfPlayers: 2 },
    })).json()) as { id: string }
    await inject(app, { method: 'POST', url: `/api/games/${id}/join`, headers: bearer(second), payload: {} })
    const open = await repo.findGame(id)
    if (open === undefined) throw new Error('the game was not saved')
    await repo.saveGame({ ...open, vsComputer: true })
    const playerId = open.players.find((player) => player.username === 'victor')?.playerId
    const won = await inject(app, {
      method: 'POST', url: `/api/games/${id}/players/${playerId}/coin`, headers: bearer(token), payload: { source: 'sheet', value: 15 },
    })
    expect(won.status).toBe(200)
    // The game is decided when the turn is over
    const starts = open.players.find((player) => player.yourTurn)?.playerId === playerId
    for (const phase of ['SOT', 'TRADE', 'CM', 'MOVEMENT', 'RESEARCH']) {
      for (const seat of starts ? [token, second] : [second, token]) {
        await inject(app, { method: 'POST', url: `/api/games/${id}/turns/done`, headers: bearer(seat), payload: { phase } })
      }
    }
    const game = await repo.findGame(id)
    if (game === undefined) throw new Error('the game was not saved')
    const endedAt = finishedAtOf(game)
    expect(endedAt).toEqual(expect.any(String))
    const line = game.log.at(-1)!
    expect(line.publicLog).toBe('System: victor has 15 coins: the economic victory Ended this game')
    const again = { ...line, publicLog: 'System: admin Ended this game', createdAt: '2099-01-01T00:00:00.000Z' }
    expect(finishedAtOf({ ...game, log: [...game.log, again] })).toBe(endedAt)
  })

  it('is null for a finished game whose log lines carry no time (it ended before they were stamped)', async () => {
    const token = await register('old-ender')
    const created = (await (await inject(app, {
      method: 'POST', url: '/api/games', headers: bearer(token), payload: { name: 'Old', numOfPlayers: 3 },
    })).json()) as { id: string }
    const game = await repo.findGame(created.id)
    if (game === undefined) throw new Error('the game was not saved')
    const unstamped = { ...game, active: false, log: game.log.map((entry) => ({ ...entry, createdAt: null })) }
    expect(toPublicSummary(unstamped).finishedAt).toBeNull()
    // Once any line has a time, the newest one is the end
    const [first] = unstamped.log
    if (first === undefined) throw new Error('a new game has log lines')
    const stamped = { ...unstamped, log: [...unstamped.log, { ...first, createdAt: '2026-01-02T03:04:05.000Z' }] }
    expect(toPublicSummary(stamped).finishedAt).toBe('2026-01-02T03:04:05.000Z')
  })
})
