// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { LocalServer } from './localServer.js'
import type { GameStorage, LocalRequest, SavedGame } from './localServer.js'

const me = { id: 'player-1', username: 'Ada' }

function memory(): GameStorage & { readonly games: Map<string, SavedGame>; broken: boolean } {
  const games = new Map<string, SavedGame>()
  const storage = {
    games,
    broken: false,
    get: async (id: string) => games.get(id),
    all: async () => [...games.values()],
    delete: async (id: string) => void games.delete(id),
    put: async (game: SavedGame) => {
      if (storage.broken) throw new Error('quota exceeded')
      if ((games.get(game.id)?.version ?? 0) !== game.version - 1) return false
      games.set(game.id, game)
      return true
    },
  }
  return storage
}

const ask = async (server: LocalServer, method: string, path: string, body?: unknown, player: LocalRequest['player'] = me) => {
  const response = await server.handle({ method, path, player, ...(body === undefined ? {} : { body }) })
  return { status: response.status, body: (response.text === '' ? undefined : JSON.parse(response.text)) as any }
}

const start = async () => {
  const storage = memory()
  const server = new LocalServer(storage)
  const created = await ask(server, 'POST', '/api/games', { color: 'Red' })
  return { storage, server, id: created.body.id as string }
}

describe('a game on this device', () => {
  it('starts against the computer, is listed, and is saved', async () => {
    const { storage, server, id } = await start()
    expect(storage.games.get(id)?.version).toBe(1)
    const list = await ask(server, 'GET', '/api/games')
    expect(list.body).toMatchObject([{ id, vsComputer: true, unrated: true }])
  })

  it('gives the pieces of the board without a game, for a page that has no server to ask', async () => {
    const assets = await ask(new LocalServer(memory()), 'GET', '/api/board/assets')
    expect(assets.status).toBe(200)
    expect(assets.body.length).toBeGreaterThan(0)
  })

  it('takes a house rule the admin has added, sent with the request', async () => {
    const server = new LocalServer(memory())
    const rule = { id: 'added-by-admin', title: 'No huts', description: 'Huts are not used.' }
    const created = await ask(server, 'POST', '/api/games', { color: 'Red', houseRules: [{ catalogId: rule.id }], catalog: [rule] })
    expect(created.status).toBe(201)
    expect((await ask(server, 'GET', `/api/games/${created.body.id}`)).body.houseRules).toMatchObject([{ title: 'No huts' }])
  })

  it('hands over the saved game, which opens as it was', async () => {
    const { server, storage, id } = await start()
    const response = await server.handle({ method: 'GET', path: `/api/games/${id}/export`, player: me })
    expect(response.text).toBe(storage.games.get(id)!.data)
    expect((await ask(server, 'GET', `/api/games/${id}/export`, undefined, { id: 'other', username: 'Bo' })).status).toBe(404)
  })

  it('shows the player their own side only', async () => {
    const { server, id } = await start()
    const view = (await ask(server, 'GET', `/api/games/${id}`)).body
    expect(view.you.playerId).toBe(me.id)
    expect(JSON.stringify(view.opponents)).not.toContain('"items"')
    expect((await ask(server, 'GET', `/api/games/${id}`, undefined, { id: 'somebody', username: 'Bo' })).status).toBe(404)
  })

  it('goes on from what was saved, in the computer\'s turn too, without moving twice', async () => {
    const { storage, server, id } = await start()
    const move = (of: LocalServer) => ask(of, 'POST', `/api/games/${id}/computer`, {})
    const first = await move(server)
    expect(first.status).toBe(200)
    const again = new LocalServer(storage)
    expect((await ask(again, 'GET', `/api/games/${id}`)).body.rev).toBe(first.body.rev)
    expect((await move(again)).body.rev).toBeGreaterThan(first.body.rev)
    // The first tab has not seen that save, and reads it before it answers
    expect((await ask(server, 'GET', `/api/games/${id}`)).body.rev).toBeGreaterThan(first.body.rev)
  })

  it('says so when the browser cannot save, and keeps what was saved before', async () => {
    const { storage, server, id } = await start()
    const before = storage.games.get(id)
    storage.broken = true
    const failed = await ask(server, 'POST', `/api/games/${id}/computer`, {})
    expect(failed).toMatchObject({ status: 507, body: { error: 'STORAGE_FAILED' } })
    storage.broken = false
    expect(storage.games.get(id)).toBe(before)
    expect((await ask(server, 'GET', `/api/games/${id}`)).status).toBe(200)
  })

  it('can be deleted', async () => {
    const { storage, server, id } = await start()
    expect((await ask(server, 'POST', `/api/games/${id}/delete`, {})).status).toBe(204)
    expect(storage.games.size).toBe(0)
  })
})
