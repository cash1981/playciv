/**
 * Expected game pace over HTTP (issue #448): creating a game with or without a
 * pace, validation, and projection across lobby and game endpoints.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import { bearer, inject } from './helpers.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp()
  app = created.app
  repo = created.repo
})

async function register(username: string): Promise<{ id: string; token: string }> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'hemmelig', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  const body = (await response.json()) as { token: string; player: { id: string } }
  return { id: body.player.id, token: body.token }
}

const create = (token: string, payload: Record<string, unknown>) =>
  inject(app, { method: 'POST', url: '/api/games', headers: bearer(token), payload })

interface Summary {
  id: string
  name: string
  pace: string | null
}

describe('game pace API (issue #448)', () => {
  it('defaults pace to null across create, lobby, public lobby, and game views', async () => {
    const { token } = await register('pace-plain')
    const created = await create(token, { name: 'Plain pace', numOfPlayers: 2 })
    expect(created.status).toBe(201)
    const summary = (await created.json()) as Summary
    expect(summary.pace).toBeNull()

    const list = (await (await inject(app, { method: 'GET', url: '/api/games', headers: bearer(token) })).json()) as Summary[]
    expect(list.find((g) => g.id === summary.id)?.pace).toBeNull()

    const pub = (await (await inject(app, { method: 'GET', url: '/api/public/games' })).json()) as Summary[]
    expect(pub.find((g) => g.id === summary.id)?.pace).toBeNull()

    const playerView = (await (
      await inject(app, { method: 'GET', url: `/api/games/${summary.id}`, headers: bearer(token) })
    ).json()) as { pace: string | null }
    expect(playerView.pace).toBeNull()

    const spectatorView = (await (
      await inject(app, { method: 'GET', url: `/api/games/${summary.id}` })
    ).json()) as { pace: string | null }
    expect(spectatorView.pace).toBeNull()
  })

  it('persists and exposes a valid pace across all endpoints, including private games in the public lobby', async () => {
    const creator = await register('pace-fast')
    await register('pace-guest')
    const created = await create(creator.token, {
      name: 'Fast private',
      numOfPlayers: 2,
      invitedUsernames: ['pace-guest'],
      pace: 'fast',
    })
    expect(created.status).toBe(201)
    const summary = (await created.json()) as Summary
    expect(summary.pace).toBe('fast')
    expect((await repo.findGame(summary.id))?.pace).toBe('fast')

    const list = (await (
      await inject(app, { method: 'GET', url: '/api/games', headers: bearer(creator.token) })
    ).json()) as Summary[]
    expect(list.find((g) => g.id === summary.id)?.pace).toBe('fast')

    const pub = (await (await inject(app, { method: 'GET', url: '/api/public/games' })).json()) as Summary[]
    expect(pub.find((g) => g.id === summary.id)?.pace).toBe('fast')

    const playerView = (await (
      await inject(app, { method: 'GET', url: `/api/games/${summary.id}`, headers: bearer(creator.token) })
    ).json()) as { pace: string | null }
    expect(playerView.pace).toBe('fast')

    const spectatorView = (await (
      await inject(app, { method: 'GET', url: `/api/games/${summary.id}` })
    ).json()) as { pace: string | null }
    expect(spectatorView.pace).toBe('fast')
  })

  it.each([null, ''])('accepts explicit empty pace %p as null', async (pace) => {
    const { token } = await register('pace-empty')
    const response = await create(token, { name: `Empty pace ${String(pace)}`, numOfPlayers: 2, pace })
    expect(response.status).toBe(201)
    const summary = (await response.json()) as Summary
    expect(summary.pace).toBeNull()
    expect((await repo.findGame(summary.id))?.pace).toBeNull()
  })

  it.each(['turbo', 'slow', 'standard', 123, true, {}])('rejects invalid pace %p with 400', async (pace) => {
    const { token } = await register('pace-bad')
    const response = await create(token, { name: 'Bad pace', numOfPlayers: 2, pace })
    expect(response.status).toBe(400)
  })
})
