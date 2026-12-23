/** Reputation in live games (issue #473): what is recorded, who may see and remove it, and a table's minimum. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import { D1Repository } from '../src/store/d1.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import type { StoredReputationEvent } from '../src/store/types.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-22T12:00:00.000Z'))
  const created = await createTestApp({})
  app = created.app
  repo = created.repo
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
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

interface Seen { readonly score: number | null; readonly counts: Record<string, number> }

const seen = async (...names: string[]): Promise<Record<string, Seen>> =>
  (await inject(app, { url: `/api/reputation?${names.map((name) => `player=${name}`).join('&')}` }))
    .json<Record<string, Seen>>()
const scores = async (): Promise<(number | null | undefined)[]> => {
  const both = await seen('anna', 'bo')
  return [both['anna']?.score, both['bo']?.score]
}

async function table(extra: Record<string, unknown> = {}): Promise<{ id: string; anna: string; bo: string }> {
  const anna = await register('anna')
  const bo = await register('bo')
  const created = await post(anna, '/api/games', { numOfPlayers: 2, live: true, ...extra })
  expect(created.status).toBe(201)
  return { id: (await created.json<{ id: string }>()).id, anna, bo }
}

async function playing(extra: Record<string, unknown> = {}): Promise<{ id: string; anna: string; bo: string }> {
  const seats = await table(extra)
  expect((await post(seats.bo, `/api/games/${seats.id}/join`)).status).toBe(200)
  await post(seats.anna, `/api/games/${seats.id}/ready`)
  await post(seats.bo, `/api/games/${seats.id}/ready`)
  return seats
}

describe('reputation', () => {
  it('is New until something happens, then counts a finished game', async () => {
    const { id, anna, bo } = await playing()
    expect(await scores()).toEqual([null, null])

    await post(anna, `/api/games/${id}/end-vote`, { winner: 'anna' })
    await post(bo, `/api/games/${id}/end-vote/answer`, { agree: true, winner: 'anna' })
    expect(await scores()).toEqual([76, 76])
    expect((await seen('anna'))['anna']?.counts['finished']).toBe(1)
  })

  it('records nothing when all agree to stop without a winner, or in an unrated game', async () => {
    const stopped = await playing()
    await post(stopped.anna, `/api/games/${stopped.id}/end-vote`)
    await post(stopped.bo, `/api/games/${stopped.id}/end-vote/answer`, { agree: true, winner: null })
    expect(await scores()).toEqual([null, null])

    const created = await post(stopped.anna, '/api/games', { numOfPlayers: 2, live: true, unrated: true })
    const { id } = await created.json<{ id: string }>()
    await post(stopped.bo, `/api/games/${id}/join`)
    await post(stopped.anna, `/api/games/${id}/ready`)
    await post(stopped.bo, `/api/games/${id}/ready`)
    await post(stopped.bo, `/api/games/${id}/leave`)
    expect(await scores()).toEqual([null, null])
  })

  it('counts who left, and who stayed', async () => {
    const { id, bo } = await playing()
    expect((await post(bo, `/api/games/${id}/leave`)).status).toBe(200)
    const both = await seen('anna', 'bo')
    expect(both['anna']).toMatchObject({ score: 76 })
    // The first time is a warning
    expect(both['bo']).toMatchObject({ score: 75, counts: { left: 1 } })
  })

  it('counts a missed ready check', async () => {
    const { id, anna, bo } = await table()
    await post(bo, `/api/games/${id}/join`)
    await post(anna, `/api/games/${id}/ready`)
    vi.setSystemTime(new Date('2026-12-22T12:02:00.000Z'))
    expect((await post(anna, `/api/games/${id}/ready/expire`)).status).toBe(200)
    expect(await scores()).toEqual([null, 71])
  })

  it('counts the missed check when a join is what finds it run out', async () => {
    const { id, anna, bo } = await table()
    await post(bo, `/api/games/${id}/join`)
    await post(anna, `/api/games/${id}/ready`)
    vi.setSystemTime(new Date('2026-12-22T12:02:00.000Z'))
    // Nobody asked for the check to expire: the newcomer's join does, and fills the seat at once
    const carl = await register('carl')
    expect((await post(carl, `/api/games/${id}/join`)).status).toBe(200)
    expect(await scores()).toEqual([null, 71])
  })

  it('counts it when the table is called off instead', async () => {
    for (const how of ['end', 'delete']) {
      const created = await createTestApp({})
      app = created.app
      repo = created.repo
      vi.setSystemTime(new Date('2026-12-22T12:00:00.000Z'))
      const { id, anna, bo } = await table()
      await post(bo, `/api/games/${id}/join`)
      await post(bo, `/api/games/${id}/ready`)
      vi.setSystemTime(new Date('2026-12-22T12:02:00.000Z'))
      expect((await post(anna, `/api/games/${id}/${how}`)).status).toBeLessThan(300)
      expect(await scores(), how).toEqual([71, null])
    }
  })

  it('holds a player who let the check run out to the minimum again', async () => {
    const { id, anna, bo } = await table({ minReputation: 75 })
    expect((await post(bo, `/api/games/${id}/join`)).status).toBe(200)
    await post(anna, `/api/games/${id}/ready`)
    vi.setSystemTime(new Date('2026-12-22T12:02:00.000Z'))
    const account = await repo.findPlayerByUsername('bo')
    await repo.addReputationEvents([{
      id: 'earlier', playerId: account?.id ?? '', gameId: 'g', gameName: 'g', kind: 'missedReady',
      at: '2026-12-22T11:00:00.000Z',
    }])
    expect((await post(bo, `/api/games/${id}/join`)).status).toBe(403)
  })

  it('counts the miss being made when the minimum is asked about', async () => {
    const { id, anna, bo } = await table({ minReputation: 75 })
    await post(bo, `/api/games/${id}/join`)
    await post(anna, `/api/games/${id}/ready`)
    vi.setSystemTime(new Date('2026-12-22T12:02:00.000Z'))
    const refused = await post(bo, `/api/games/${id}/join`)
    expect(refused.status).toBe(403)
    expect((await refused.json<{ message: string }>()).message).toContain('Yours is 71%')
  })

  it('counts a missed check from its deadline, however late somebody sees it', async () => {
    const { id, anna, bo } = await table()
    await post(bo, `/api/games/${id}/join`)
    await post(anna, `/api/games/${id}/ready`)
    const deadline = (await repo.findGame(id))?.readyCheck?.deadline
    vi.setSystemTime(new Date('2026-12-28T12:00:00.000Z'))
    await post(anna, `/api/games/${id}/ready/expire`)
    expect((await repo.reputationEventsFor(['bo'])).map((event) => event.at)).toEqual([deadline])
  })

  it('holds a newcomer to their own reputation, not to a seat somebody else let run out', async () => {
    const { id, anna, bo } = await table({ minReputation: 75 })
    await post(bo, `/api/games/${id}/join`)
    await post(anna, `/api/games/${id}/ready`)
    vi.setSystemTime(new Date('2026-12-22T12:02:00.000Z'))
    const carl = await register('carl')
    expect((await post(carl, `/api/games/${id}/join`)).status).toBe(200)
  })

  it('counts no miss ahead of time at an unrated table, which records nothing', async () => {
    const { id, anna, bo } = await table({ unrated: true, minReputation: 75 })
    await post(bo, `/api/games/${id}/join`)
    await post(anna, `/api/games/${id}/ready`)
    vi.setSystemTime(new Date('2026-12-22T12:02:00.000Z'))
    expect((await post(bo, `/api/games/${id}/join`)).status).toBe(200)
  })

  it('refuses a minimum for a turn-based game', async () => {
    const { anna } = await table()
    const answer = await post(anna, '/api/games', { name: 'slow', numOfPlayers: 2, minReputation: 80 })
    expect(answer.status).toBe(400)
  })

  it('lets a table ask for a minimum, and counts a new player as 75', async () => {
    const high = await table({ minReputation: 80 })
    const refused = await post(high.bo, `/api/games/${high.id}/join`)
    expect(refused.status).toBe(403)
    expect(await refused.json<{ error: string; message: string }>()).toMatchObject({
      error: 'REPUTATION_TOO_LOW', message: 'This table asks for a reputation of 80% or more. Yours is 75%.',
    })
    // The host takes their own seat whatever their score, and is shown the minimum like everybody else
    const view = await inject(app, { url: `/api/games/${high.id}`, headers: bearer(high.anna) })
    expect((await view.json<{ minReputation: number }>()).minReputation).toBe(80)

    const low = await post(high.anna, '/api/games', { numOfPlayers: 2, live: true, minReputation: 75 })
    const { id } = await low.json<{ id: string }>()
    expect((await post(high.bo, `/api/games/${id}/join`)).status).toBe(200)

    expect((await post(high.anna, '/api/games', { numOfPlayers: 2, live: true, minReputation: 12 })).status).toBe(400)
  })

  it('lets only an admin see the events and remove one', async () => {
    const { id, anna, bo } = await playing()
    await post(bo, `/api/games/${id}/leave`)
    const url = '/api/admin/reputation?player=anna'
    expect((await inject(app, { url, headers: bearer(anna) })).status).toBe(403)

    const account = await repo.findPlayerByUsername('bo')
    await repo.updatePlayer(account?.id ?? '', { role: 'admin' })
    const events = await (await inject(app, { url, headers: bearer(bo) })).json<StoredReputationEvent[]>()
    expect(events.map((event) => event.kind)).toEqual(['finished'])

    const remove = `/api/admin/reputation/${encodeURIComponent(events[0]?.id ?? '')}`
    expect((await inject(app, { method: 'DELETE', url: remove, headers: bearer(anna) })).status).toBe(403)
    expect((await inject(app, { method: 'DELETE', url: remove, headers: bearer(bo) })).status).toBe(204)
    expect((await inject(app, { method: 'DELETE', url: remove, headers: bearer(bo) })).status).toBe(404)
    expect((await scores())[0]).toBeNull()
  })

  it('never fails a game action', async () => {
    const { id, bo } = await playing()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(repo, 'addReputationEvents').mockRejectedValue(new Error('no table'))
    expect((await post(bo, `/api/games/${id}/leave`)).status).toBe(200)
  })

  it('is stored the same way on D1', async () => {
    const d1 = new D1Repository((await createD1Adapter(readMigrations())).db)
    await d1.createPlayer({ id: 'p1', username: 'anna', email: null, passwordHash: 'x', createdAt: '2026-12-22T00:00:00.000Z' })
    const event: StoredReputationEvent =
      { id: 'g:p1:end', playerId: 'p1', gameId: 'g', gameName: 'x', kind: 'left', at: '2026-12-22T12:00:00.000Z' }
    await d1.addReputationEvents([event])
    await d1.addReputationEvents([{ ...event, kind: 'finished' }])
    expect(await d1.reputationEventsFor(['anna', 'nobody'])).toEqual([{ ...event, username: 'anna' }])

    await d1.deletePlayer('p1')
    expect(await d1.deleteReputationEvent(event.id)).toBe(false)
  })
})
