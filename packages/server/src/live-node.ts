/**
 * The local Node server's side of the live socket (issue #473). Production runs the same protocol in a Durable Object
 * (`packages/worker/src/game-room.ts`); this file is not part of the importable server, so `ws` never reaches the Worker.
 */

import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

import { WebSocketServer } from 'ws'
import type { WebSocket } from 'ws'

import type { LiveChanges } from './live-changes.js'
import { CHAT_MESSAGE, MAX_WATCHERS, PING, PONG, changedMessage, liveSocketGameId } from './live-changes.js'

export interface UpgradingServer {
  on(event: 'upgrade', listener: (request: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown
}

export interface NodeLiveHub extends LiveChanges {
  /** Takes the server's WebSocket upgrades. Only a game `isWatchable` answers for gets sockets. */
  attach(server: UpgradingServer, isWatchable: (gameId: string) => Promise<boolean>): void
  /** Drops every socket, or the server cannot close. */
  close(): void
}

const refuse = (socket: Duplex, status: string): void => {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

export function createNodeLiveHub(): NodeLiveHub {
  // Nothing a page says is acted on, so it is allowed to say very little
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 })
  const rooms = new Map<string, Set<WebSocket>>()

  const join = (gameId: string, socket: WebSocket): void => {
    const room = rooms.get(gameId) ?? new Set<WebSocket>()
    rooms.set(gameId, room.add(socket))
    socket.on('message', (data) => {
      if (String(data) === PING) socket.send(PONG)
    })
    // Without a listener a broken frame would end the process
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      room.delete(socket)
      if (room.size === 0 && rooms.get(gameId) === room) rooms.delete(gameId)
    })
  }

  const tell = (gameId: string, message: string): void => {
    for (const socket of rooms.get(gameId) ?? []) socket.send(message, () => undefined)
  }

  return {
    attach(server, isWatchable) {
      server.on('upgrade', (request, socket, head) => {
        socket.on('error', () => socket.destroy())
        // Cut by hand: `new URL` throws on a path such as `//`, which here would end the process
        const gameId = liveSocketGameId((request.url ?? '').split('?', 1)[0] ?? '')
        if (gameId === undefined) return refuse(socket, '404 Not Found')
        void isWatchable(gameId).then(
          (watchable) => {
            if (!watchable) return refuse(socket, '404 Not Found')
            if ((rooms.get(gameId)?.size ?? 0) >= MAX_WATCHERS) return refuse(socket, '503 Service Unavailable')
            sockets.handleUpgrade(request, socket, head, (opened) => join(gameId, opened))
          },
          () => refuse(socket, '500 Internal Server Error'),
        )
      })
    },
    changed: (gameId, rev) => tell(gameId, changedMessage(rev)),
    chatted: (gameId) => tell(gameId, CHAT_MESSAGE),
    close() {
      for (const room of rooms.values()) for (const socket of room) socket.terminate()
      rooms.clear()
    },
  }
}
