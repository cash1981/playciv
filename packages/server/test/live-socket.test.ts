/** Live games over a WebSocket (issue #473): what is announced, and the local server's sockets. */

import { createGame } from '@civ/engine'
import type { GameState } from '@civ/engine'
import { serve } from '@hono/node-server'
import { connect } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import { CHAT_MESSAGE, GAME_GONE_REV, MAX_WATCHERS, changedMessage, liveSocketGameId } from '../src/live-changes.js'
import { createNodeLiveHub } from '../src/live-node.js'
import { D1Repository } from '../src/store/d1.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'

let app: App
let repo: JsonFileRepository
let announced: [string, number][]
/** Each announced chat, with how many rows the timeline had by then. */
let chats: [string, number][]
let failing = false
let hanging = false

beforeEach(async () => {
  announced = []
  chats = []
  failing = false
  hanging = false
  const created = await createTestApp({
    liveChanges: {
      changed: (gameId, rev) => {
        if (failing) throw new Error('no room')
        if (hanging) return new Promise<void>(() => undefined)
        announced.push([gameId, rev])
        return undefined
      },
      chatted: async (gameId) => {
        chats.push([gameId, (await repo.chatFor(gameId)).length])
      },
    },
  })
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

async function table(live: boolean): Promise<{ id: string; anna: string; bo: string }> {
  const anna = await register('anna')
  const bo = await register('bo')
  const created = await post(anna, '/api/games', { name: 'Evening', numOfPlayers: 2, live })
  const { id } = await created.json<{ id: string }>()
  expect((await post(bo, `/api/games/${id}/join`)).status).toBe(200)
  return { id, anna, bo }
}

describe('announcing a change', () => {
  it('announces a chat line and a done row of a live game once they are stored', async () => {
    const { id, anna, bo } = await table(true)
    await post(anna, `/api/games/${id}/ready`)
    await post(bo, `/api/games/${id}/ready`)
    expect((await post(anna, `/api/games/${id}/chat`, { message: 'hi' })).status).toBe(201)
    expect(chats).toEqual([[id, 1]])

    chats = []
    const holder = (await repo.findGame(id))?.players.find((player) => player.yourTurn)?.username
    expect((await post(holder === 'anna' ? anna : bo, `/api/games/${id}/turns/done`, { turnNumber: 1, phase: 'SOT' })).status).toBe(200)
    expect(chats).toEqual([[id, 2]])

    chats = []
    const token = holder === 'anna' ? anna : bo
    expect((await post(token, `/api/games/${id}/turns/undone`, { turnNumber: 1, phase: 'SOT' })).status).toBe(200)
    expect(chats).toEqual([[id, 3]])

    chats = []
    expect((await post(token, `/api/games/${id}/turns/order`, { turnNumber: 1, phase: 'SOT', markdown: 'hold' })).status).toBe(200)
    expect(chats).toEqual([[id, 4]])
  })

  it('announces no chat of a turn-based game', async () => {
    const { id, anna } = await table(false)
    expect((await post(anna, `/api/games/${id}/chat`, { message: 'hi' })).status).toBe(201)
    expect(chats).toEqual([])
  })

  it('announces every change to a live game with its revision, and nothing else', async () => {
    const { id, anna } = await table(true)
    expect(announced).toEqual([[id, await repo.findGameRevisionCounter(id)]])

    announced = []
    expect((await post(anna, `/api/games/${id}/ready`)).status).toBe(200)
    expect(announced).toEqual([[id, await repo.findGameRevisionCounter(id)]])

    announced = []
    // Already ready: nothing is saved. A private note is saved, but concerns nobody else
    await post(anna, `/api/games/${id}/ready`)
    expect((await post(anna, `/api/games/${id}/note`, { note: 'attack bo' })).status).toBe(200)
    expect(announced).toEqual([])
  })

  it('announces nothing for a turn-based game', async () => {
    await table(false)
    expect(announced).toEqual([])
  })

  it('saves the action when the announcement fails', async () => {
    const { id, anna } = await table(true)
    const before = await repo.findGameRevisionCounter(id)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    failing = true
    expect((await post(anna, `/api/games/${id}/ready`)).status).toBe(200)
    expect(await repo.findGameRevisionCounter(id)).toBe((before ?? 0) + 1)
    vi.restoreAllMocks()
  })

  it('does not keep an action waiting for an announcement that hangs', async () => {
    const { id, anna } = await table(true)
    hanging = true
    const asked = Date.now()
    expect((await post(anna, `/api/games/${id}/ready`)).status).toBe(200)
    expect(Date.now() - asked).toBeLessThan(3_000)
  })

  it('knows which games are watchable', async () => {
    const live = await table(true)
    expect(await repo.isActiveLiveGame(live.id)).toBe(true)
    expect(await repo.isActiveLiveGame('nothing')).toBe(false)
    await repo.saveGame({ ...(await repo.findGame(live.id) as GameState), active: false })
    expect(await repo.isActiveLiveGame(live.id)).toBe(false)
  })

  it('knows which games are watchable on D1 too', async () => {
    const d1 = new D1Repository((await createD1Adapter(readMigrations())).db)
    const state = createGame({ name: 'x', numOfPlayers: 2, seed: 's', live: true })
    await d1.saveGame(state)
    await d1.saveGame({ ...state, id: 'turns', name: 'y', live: false })
    await d1.saveGame({ ...state, id: 'over', name: 'z', active: false })
    expect(await d1.isActiveLiveGame(state.id)).toBe(true)
    for (const id of ['turns', 'over', 'nothing']) expect(await d1.isActiveLiveGame(id)).toBe(false)
  })

  it('tells the pages of a deleted live game to look again', async () => {
    const { id, anna } = await table(true)
    announced = []
    expect((await post(anna, `/api/games/${id}/delete`)).status).toBe(204)
    expect(announced).toEqual([[id, GAME_GONE_REV]])
  })

  it('knows its own path only', () => {
    expect(liveSocketGameId('/api/games/ab12/socket')).toBe('ab12')
    for (const path of ['/api/games/ab12', '/api/games//socket', '/api/games/ab12/socket/x', '/api/games/a.b/socket']) {
      expect(liveSocketGameId(path)).toBeUndefined()
    }
  })
})

describe('the local server’s sockets', () => {
  const hub = createNodeLiveHub()
  let server: ReturnType<typeof serve>
  let port: number

  beforeEach(async () => {
    server = serve({ fetch: () => new Response('ok'), port: 0, hostname: '127.0.0.1' })
    hub.attach(server, async (gameId) => gameId !== 'nothing')
    await new Promise<void>((listening) => server.on('listening', () => listening()))
    port = (server.address() as AddressInfo).port
  })

  afterEach(async () => {
    hub.close()
    await new Promise<void>((closed) => server.close(() => closed()))
  })

  interface Watcher {
    readonly socket: WebSocket
    readonly next: () => Promise<string>
  }

  const watch = async (path: string): Promise<Watcher> => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`)
    const heard: string[] = []
    let waiting: ((message: string) => void) | undefined
    socket.addEventListener('message', (event) => {
      if (waiting === undefined) heard.push(String(event.data))
      else waiting(String(event.data))
      waiting = undefined
    })
    await new Promise<void>((opened, failed) => {
      socket.addEventListener('open', () => opened())
      socket.addEventListener('error', () => failed(new Error('refused')))
    })
    return {
      socket,
      next: () => {
        const message = heard.shift()
        return message === undefined ? new Promise((resolve) => { waiting = resolve }) : Promise.resolve(message)
      },
    }
  }

  it('tells the watchers of that game, and only them, and answers a ping', async () => {
    const first = await watch('/api/games/g1/socket')
    const second = await watch('/api/games/g1/socket')
    const other = await watch('/api/games/g2/socket')

    hub.changed('g1', 7)
    expect(await first.next()).toBe(changedMessage(7))
    expect(await second.next()).toBe(changedMessage(7))
    hub.chatted('g1')
    expect(await first.next()).toBe(CHAT_MESSAGE)
    expect(await second.next()).toBe(CHAT_MESSAGE)

    // The first thing the other game's watcher hears is its own pong
    other.socket.send('ping')
    expect(await other.next()).toBe('pong')
  })

  it('refuses other paths and games there are none of', async () => {
    await expect(watch('/api/games/nothing/socket')).rejects.toThrow('refused')
    await expect(watch('/api/elsewhere')).rejects.toThrow('refused')
  })

  it('survives a path that is no URL', async () => {
    const answer = await new Promise<string>((resolve) => {
      const raw = connect(port, '127.0.0.1', () => {
        raw.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
      })
      raw.on('data', (data) => resolve(String(data)))
    })
    expect(answer).toContain('404')
  })

  it('takes no more than the limit for one game', async () => {
    await Promise.all(Array.from({ length: MAX_WATCHERS }, () => watch('/api/games/full/socket')))
    await expect(watch('/api/games/full/socket')).rejects.toThrow('refused')
  })
})
