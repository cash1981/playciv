/** Live games (issue #473): creation, the ready check, the vote to end and the front page numbers. */

import { beforeEach, describe, expect, it } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import { D1Repository } from '../src/store/d1.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp({})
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

const post = (token: string, url: string, payload: unknown = {}) =>
  inject(app, { method: 'POST', url, headers: bearer(token), payload })

interface View {
  readonly active: boolean
  readonly winner: string | null
  readonly live?: boolean
  readonly serverNow?: string
  readonly readyCheck?: { readonly deadline: string | null; readonly ready: string[] } | null
  readonly endVote?: { readonly agreed: string[] } | null
  readonly activeTurn: unknown
}

interface Status {
  readonly online: number
  readonly inLiveLobby: number
  readonly turnBasedGames: number
  readonly liveGames: { readonly name: string; readonly started: boolean }[]
}

const viewOf = async (token: string, gameId: string): Promise<View> =>
  (await inject(app, { url: `/api/games/${gameId}`, headers: bearer(token) })).json<View>()

async function fullTable(): Promise<{ id: string; anna: string; bo: string }> {
  const anna = await register('anna')
  const bo = await register('bo')
  const created = await post(anna, '/api/games', { name: 'Evening', numOfPlayers: 2, live: true })
  expect(created.status).toBe(201)
  const { id } = await created.json<{ id: string }>()
  expect((await post(bo, `/api/games/${id}/join`)).status).toBe(200)
  return { id, anna, bo }
}

async function startedGame(): Promise<{ id: string; anna: string; bo: string }> {
  const table = await fullTable()
  await post(table.anna, `/api/games/${table.id}/ready`)
  await post(table.bo, `/api/games/${table.id}/ready`)
  return table
}

describe('live games', () => {
  it('waits for everybody to be ready before it starts', async () => {
    const { id, anna, bo } = await fullTable()
    const waiting = await viewOf(anna, id)
    expect(waiting.live).toBe(true)
    expect(waiting.activeTurn).toBeNull()
    expect(waiting.serverNow).toBeDefined()
    expect(waiting.readyCheck?.ready).toEqual([])

    expect((await post(anna, `/api/games/${id}/ready`)).status).toBe(200)
    const rev = await repo.findGameRevisionCounter(id)
    // Asking again, or asking to expire before the deadline, saves nothing
    await post(anna, `/api/games/${id}/ready`)
    await post(bo, `/api/games/${id}/ready/expire`)
    expect(await repo.findGameRevisionCounter(id)).toBe(rev)

    const started = await (await post(bo, `/api/games/${id}/ready`)).json<View>()
    expect(started.readyCheck).toBeNull()
    expect(started.activeTurn).not.toBeNull()
  })

  it('cannot be ended, left or deleted by one player once started', async () => {
    const { id, anna } = await startedGame()
    expect((await post(anna, `/api/games/${id}/end`, { winner: 'anna' })).status).toBe(409)
    expect((await post(anna, `/api/games/${id}/withdraw`)).status).toBe(409)
    expect((await post(anna, `/api/games/${id}/delete`)).status).toBe(409)
    expect((await viewOf(anna, id)).active).toBe(true)
  })

  it('holds a playing admin to the same rules, and lets one who is not playing delete', async () => {
    const { id, anna } = await startedGame()
    const account = await repo.findPlayerByUsername('anna')
    if (account === undefined) throw new Error('no account')
    await repo.updatePlayer(account.id, { role: 'admin' })
    expect((await post(anna, `/api/games/${id}/delete`)).status).toBe(409)
    expect((await post(anna, `/api/games/${id}/end`, { winner: 'anna' })).status).toBe(409)

    const root = await register('root')
    const outsider = await repo.findPlayerByUsername('root')
    if (outsider === undefined) throw new Error('no account')
    await repo.updatePlayer(outsider.id, { role: 'admin' })
    expect((await post(root, `/api/games/${id}/delete`)).status).toBe(204)
  })

  it('ends with the proposed winner when everybody agrees', async () => {
    const { id, anna, bo } = await startedGame()
    const asked = await (await post(anna, `/api/games/${id}/end-vote`, { winner: 'bo' })).json<View>()
    expect(asked.active).toBe(true)
    expect(asked.endVote?.agreed).toEqual(['anna'])
    expect((await post(bo, `/api/games/${id}/end-vote/answer`, { agree: 'yes' })).status).toBe(400)
    const ended = await (await post(bo, `/api/games/${id}/end-vote/answer`, { agree: true })).json<View>()
    expect(ended.active).toBe(false)
    expect(ended.winner).toBe('bo')
  })

  it('shows who is online and the running live games, apart from the turn-based ones', async () => {
    const { anna, bo } = await fullTable()
    await post(anna, '/api/games', { name: 'Slow', numOfPlayers: 3 })
    expect((await post(anna, '/api/presence', { place: 'live' })).status).toBe(204)
    await post(bo, '/api/presence', { place: 'site' })

    const status = await (await inject(app, { url: '/api/public/status' })).json<Status>()
    expect(status.online).toBe(2)
    expect(status.inLiveLobby).toBe(1)
    expect(status.turnBasedGames).toBe(1)
    expect(status.liveGames).toEqual([expect.objectContaining({ name: 'Evening', started: false })])
  })

  it('counts and lists the same way in D1', async () => {
    const adapter = await createD1Adapter(readMigrations())
    const d1 = new D1Repository(adapter.db)
    const created = await createTestApp({})
    app = created.app
    const anna = await register('anna')
    await post(anna, '/api/games', { name: 'Evening', numOfPlayers: 2, live: true })
    await post(anna, '/api/games', { name: 'Slow', numOfPlayers: 2 })
    for (const game of await created.repo.allGames()) await d1.saveGame(game)
    const player = await created.repo.findPlayerByUsername('anna')
    if (player === undefined) throw new Error('no player')
    await d1.createPlayer(player)
    await d1.recordPresence(player.id, 'site', new Date(1000))
    await d1.recordPresence(player.id, 'live', new Date(2000))

    expect((await d1.activeLiveGames()).map((game) => game.name)).toEqual(['Evening'])
    expect(await d1.countActiveTurnBasedGames()).toBe(1)
    expect(await d1.countPresence(new Date(1500))).toEqual({ online: 1, inLiveLobby: 1 })
    expect(await d1.countPresence(new Date(2500))).toEqual({ online: 0, inLiveLobby: 0 })
    adapter.close()
  })
})
