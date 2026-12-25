/** Games against the computer (issue #195): created with its seat taken, moved one step for each request, and rated nowhere. */

import { COMPUTER_PLAYER_ID } from '@civ/engine'
import type { PlayerView } from '@civ/engine'
import { describe, expect, it } from 'vitest'

import { createTestApp } from '../src/app.js'
import type { Mailer } from '../src/mail.js'
import { bearer, inject } from './helpers.js'

type View = PlayerView & { readonly rev: number; readonly computerToMove?: boolean }

async function setUp() {
  const mails: Parameters<Mailer['send']>[0][] = []
  const { app, repo } = await createTestApp({ mailer: { send: async (mail) => { mails.push(mail) } } })
  const register = async (username: string): Promise<string> => {
    const response = await inject(app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username, password: 'hemmelig', email: `${username}@example.com`, securityAnswer: 'writing' },
    })
    return ((await response.json()) as { token: string }).token
  }
  const anna = await register('anna')
  const berit = await register('berit')
  const post = (url: string, payload: Record<string, unknown> = {}, token = anna) =>
    inject(app, { method: 'POST', url, headers: bearer(token), payload })
  const create = async (payload: Record<string, unknown> = {}): Promise<string> => {
    const response = await post('/api/games', { vsComputer: true, ...payload })
    expect(response.status).toBe(201)
    return ((await response.json()) as { id: string }).id
  }
  return { app, repo, mails, anna, berit, post, create }
}

describe('a game against the computer', () => {
  it('starts at once with the computer in the other seat, unrated, and mails nobody', async () => {
    const { app, repo, mails, create } = await setUp()
    const id = await create()
    const game = await repo.findGame(id)
    expect(game).toMatchObject({ name: 'anna against the computer', numOfPlayers: 2, vsComputer: true, unrated: true, active: true })
    expect(game?.players.map((player) => player.username).sort()).toEqual(['Computer', 'anna'])
    expect(game?.players.filter((player) => player.yourTurn)).toHaveLength(1)
    expect(mails).toEqual([])
    const listed = await (await inject(app, { url: '/api/public/games' })).json<{ vsComputer?: boolean }[]>()
    expect(listed[0]?.vsComputer).toBe(true)
  })

  it('is for one person, turn-based and without invitations', async () => {
    const { post } = await setUp()
    for (const payload of [{ numOfPlayers: 3 }, { live: true }, { invitedUsernames: ['berit'] }]) {
      expect((await post('/api/games', { name: 'Odd', vsComputer: true, ...payload })).status).toBe(400)
    }
    expect((await post('/api/games', { name: 'Odd', vsComputer: 'yes' })).status).toBe(400)
  })

  it('moves the computer one step for each request, in its own name, until it waits for the person', async () => {
    const { repo, post, create } = await setUp()
    const id = await create()
    let view: View | undefined
    let steps = 0
    for (; steps < 60; steps++) {
      const response = await post(`/api/games/${id}/computer`)
      expect(response.status).toBe(200)
      const next = (await response.json()) as View
      if (next.rev === view?.rev) break
      view = next
    }
    expect(steps).toBeGreaterThan(3)
    expect(steps).toBeLessThan(60)
    expect(view?.computerToMove).toBe(false)
    const game = await repo.findGame(id)
    const computer = game?.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)
    expect(computer?.civilization).not.toBeNull()
    expect(game?.players.find((player) => player.username === 'anna')?.civilization).toBeNull()
    const revisions = await repo.listGameRevisionSummaries(id)
    expect(revisions.slice(-1)[0]?.actor).toEqual({ playerId: COMPUTER_PLAYER_ID, username: 'Computer' })
  })

  it('also makes simple moves, for when a good one is too much work', async () => {
    const { post, create } = await setUp()
    const id = await create()
    const before = ((await (await post(`/api/games/${id}/computer`)).json()) as View).rev
    const response = await post(`/api/games/${id}/computer`, { quick: true })
    expect(response.status).toBe(200)
    expect(((await response.json()) as View).rev).toBeGreaterThan(before)
  })

  it('shows the person nothing of what the computer holds', async () => {
    const { repo, post, create } = await setUp()
    const id = await create()
    let text = ''
    for (let step = 0; step < 25; step++) text = await (await post(`/api/games/${id}/computer`)).text()
    const computer = (await repo.findGame(id))?.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)
    const secrets = computer?.items.filter((item) => item.hidden) ?? []
    expect(secrets.length).toBeGreaterThan(0)
    for (const item of secrets) expect(text).not.toContain(item.id)
  })

  it('is moved only by the person who plays it, and only where the computer plays', async () => {
    const { post, create, berit } = await setUp()
    const id = await create()
    expect((await post(`/api/games/${id}/computer`, {}, berit)).status).toBe(403)
    const people = (await (await post('/api/games', { name: 'People', numOfPlayers: 2 })).json()) as { id: string }
    expect((await post(`/api/games/${people.id}/computer`)).status).toBe(409)
    expect((await post('/api/games/nowhere/computer')).status).toBe(404)
  })

  it('cannot be left to the computer, only ended or deleted', async () => {
    const { post, create } = await setUp()
    const id = await create()
    expect((await post(`/api/games/${id}/withdraw`)).status).toBeGreaterThanOrEqual(400)
    expect((await post(`/api/games/${id}/delete`)).status).toBe(204)
  })
})
