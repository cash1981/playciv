/** A live game's room and the way to it (issue #473), with the little of Cloudflare they use stood in for. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import worker from '../src/index.js'
import { GameRoom, ROOM_CHANGED_URL } from '../src/game-room.js'

class FakeSocket {
  readonly sent: string[] = []
  closedWith: number | undefined
  constructor(private readonly broken = false) {}
  send(data: string): void {
    if (this.broken) throw new Error('closing')
    this.sent.push(data)
  }

  close(code: number): void { this.closedWith = code }
}

/** Node's own `Response` refuses status 101. */
class FakeResponse {
  readonly status: number
  constructor(readonly body: unknown, readonly init?: { status?: number; webSocket?: unknown }) {
    this.status = init?.status ?? 200
  }
}

const autoResponses: string[][] = []
const sockets: FakeSocket[] = []
const accepted: unknown[] = []
const room = (): GameRoom => new GameRoom({
  getWebSockets: () => sockets,
  acceptWebSocket: (socket: unknown) => accepted.push(socket),
  setWebSocketAutoResponse: (pair: { request: string; response: string }) => autoResponses.push([pair.request, pair.response]),
} as unknown as DurableObjectState)

const upgrade = (url: string): Request => new Request(url, { headers: { upgrade: 'websocket' } })

beforeEach(() => {
  sockets.length = 0
  accepted.length = 0
  vi.stubGlobal('Response', FakeResponse)
  vi.stubGlobal('WebSocketPair', class { readonly 0 = 'client'; readonly 1 = 'server' })
  vi.stubGlobal('WebSocketRequestResponsePair', class {
    constructor(readonly request: string, readonly response: string) {}
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('GameRoom', () => {
  it('answers a page’s ping without waking', () => {
    autoResponses.length = 0
    room()
    expect(autoResponses).toEqual([['ping', 'pong']])
  })

  it('passes a change on to every socket, whatever one of them does', async () => {
    const good = new FakeSocket()
    sockets.push(new FakeSocket(true), good)
    const answer = await room().fetch(new Request(ROOM_CHANGED_URL, { method: 'POST', body: 'changed' }))
    expect(answer.status).toBe(204)
    expect(good.sent).toEqual(['changed'])
  })

  it('takes a page in, up to the limit', async () => {
    expect((await room().fetch(upgrade('https://x/socket'))).status).toBe(101)
    expect(accepted).toEqual(['server'])
    sockets.push(...Array.from({ length: 100 }, () => new FakeSocket()))
    expect((await room().fetch(upgrade('https://x/socket'))).status).toBe(503)
    expect((await room().fetch(new Request('https://x/socket'))).status).toBe(426)
  })

  it('closes a socket that says more than a ping', () => {
    const socket = new FakeSocket()
    room().webSocketMessage(socket as unknown as WebSocket)
    expect(socket.closedWith).toBe(1008)
  })
})

describe('the Worker’s socket path', () => {
  const forwarded: string[] = []
  const env = (found: boolean) => ({
    DB: { prepare: () => ({ bind: () => ({ first: async () => (found ? { found: 1 } : null) }) }) },
    ASSETS: {},
    GAME_ROOMS: {
      idFromName: (name: string) => name,
      get: (name: string) => ({ fetch: async () => { forwarded.push(name); return new Response(null, { status: 101 }) } }),
    },
  }) as unknown as Parameters<typeof worker.fetch>[1]

  const ask = (found: boolean, request: Request) =>
    worker.fetch(request, env(found), {} as ExecutionContext)

  beforeEach(() => { forwarded.length = 0 })

  it('hands a live game’s socket to its own room, and no other', async () => {
    expect((await ask(true, upgrade('https://x/api/games/g1/socket'))).status).toBe(101)
    expect(forwarded).toEqual(['g1'])
    expect((await ask(false, upgrade('https://x/api/games/g2/socket'))).status).toBe(404)
    expect((await ask(true, new Request('https://x/api/games/g3/socket'))).status).toBe(426)
    expect(forwarded).toEqual(['g1'])
  })
})
