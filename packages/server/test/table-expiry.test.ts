/** Live tables that have not started are deleted after an idle hour (issue #473). */

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import { expireIdleTables, TABLES_PER_RUN, IDLE_TABLE_TTL_MS, EXPIRY_INTERVAL_MS } from '../src/table-expiry.js'
import { bearer, inject } from './helpers.js'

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
  return ((await response.json()) as { token: string }).token
}

const post = (token: string, url: string, payload: unknown = {}) =>
  inject(app, { method: 'POST', url, headers: bearer(token), payload })

async function open(token: string, live = true): Promise<string> {
  const response = await post(token, '/api/games', { name: `Table ${Math.random()}`, numOfPlayers: 2, live })
  return (await response.json<{ id: string }>()).id
}

const after = (ms: number): Date => new Date(Date.now() + ms)
const anHourLater = (): Date => after(IDLE_TABLE_TTL_MS + 1000)

describe('expireIdleTables', () => {
  it('deletes a table that has waited an hour, and tells its open pages', async () => {
    const id = await open(await register('anna'))
    const changed = vi.fn()

    expect(await expireIdleTables({ repo }, after(IDLE_TABLE_TTL_MS - 60_000))).toBe(0)
    expect(await expireIdleTables({ repo, liveChanges: { changed, chatted: vi.fn() } }, anHourLater())).toBe(1)

    expect(await repo.findGame(id)).toBeUndefined()
    expect(changed).toHaveBeenCalledWith(id, expect.any(Number))
  })

  it.each(['join', 'chat'] as const)('counts the hour from the last %s, not from creation', async (kind) => {
    const anna = await register('anna')
    const id = await open(anna)
    const game = await repo.findGame(id)
    // The table and everything in it so far is two hours old
    const old = new Date(Date.now() - 2 * IDLE_TABLE_TTL_MS).toISOString()
    await repo.saveGame({ ...game!, createdAt: old, log: game!.log.map((entry) => ({ ...entry, createdAt: old })) })
    const response = kind === 'join'
      ? await post(await register('bo'), `/api/games/${id}/join`)
      : await post(anna, `/api/games/${id}/chat`, { message: 'Still here' })
    expect(response.status).toBeLessThan(300)

    // A full table also waits for its ready check, which has run out long before this
    expect(await expireIdleTables({ repo }, after(IDLE_TABLE_TTL_MS - 60_000))).toBe(0)
    expect(await expireIdleTables({ repo }, anHourLater())).toBe(1)
  })

  it('reaches an idle table behind a full window of chatting ones', async () => {
    const anna = await register('anna')
    const chatting: string[] = []
    for (let i = 0; i < 20; i += 1) chatting.push(await open(anna))
    const quiet = await open(anna)
    const now = anHourLater()
    for (const id of chatting) {
      await repo.appendChat({
        id: `chat-${id}`, gameId: id, username: 'anna', message: 'hi', createdAt: now.toISOString(),
        kind: 'chat', turnNumber: null, phase: null,
      })
    }

    let deleted = 0
    for (let run = 0; run < 21; run += 1) {
      deleted += await expireIdleTables({ repo }, new Date(now.getTime() + run * EXPIRY_INTERVAL_MS))
      if (deleted > 0) break
    }

    expect(deleted).toBe(1)
    expect(await repo.findGame(quiet)).toBeUndefined()
  })

  it('does not wait for ever on a room that hangs', async () => {
    const id = await open(await register('anna'))
    const hangs = { changed: () => new Promise<void>(() => undefined), chatted: vi.fn() }

    expect(await expireIdleTables({ repo, liveChanges: hangs }, anHourLater())).toBe(1)
    expect(await repo.findGame(id)).toBeUndefined()
  })

  it('leaves started and turn-based games alone', async () => {
    const anna = await register('anna')
    const bo = await register('bo')
    const started = await open(anna)
    await post(bo, `/api/games/${started}/join`)
    await post(anna, `/api/games/${started}/ready`)
    await post(bo, `/api/games/${started}/ready`)
    const turnBased = await open(anna, false)

    expect(await expireIdleTables({ repo }, anHourLater())).toBe(0)
    expect(await repo.findGame(started)).toBeDefined()
    expect(await repo.findGame(turnBased)).toBeDefined()
  })

  it('waits for a running ready check, then deletes the table', async () => {
    const anna = await register('anna')
    const id = await open(anna)
    await post(await register('bo'), `/api/games/${id}/join`)
    const game = await repo.findGame(id)
    const deadline = Date.parse(game?.readyCheck?.deadline ?? '')
    // Everything at the table happened over an hour before the check's deadline
    const old = new Date(deadline - 2 * IDLE_TABLE_TTL_MS).toISOString()
    await repo.saveGame({ ...game!, createdAt: old, log: game!.log.map((entry) => ({ ...entry, createdAt: old })) })

    expect(await expireIdleTables({ repo }, new Date(deadline - 1000))).toBe(0)
    expect(await expireIdleTables({ repo }, new Date(deadline + 1000))).toBe(1)
    const events = await repo.reputationEventsFor(['anna', 'bo'])
    expect(events.map((event) => [event.username, event.kind]).sort()).toEqual([['anna', 'missedReady'], ['bo', 'missedReady']])
  })

  it('deletes only a few at a time, to stay within the request budget', async () => {
    const anna = await register('anna')
    for (let i = 0; i <= TABLES_PER_RUN; i += 1) await open(anna)

    expect(await expireIdleTables({ repo }, anHourLater())).toBe(TABLES_PER_RUN)
    expect(await expireIdleTables({ repo }, anHourLater())).toBe(1)
  })
})
