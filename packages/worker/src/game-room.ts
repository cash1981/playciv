/**
 * One Durable Object per live game (issue #473): the sockets of the pages watching it. It holds no game data: the Worker
 * hands it the revision number to pass on. Sockets hibernate, so a quiet table costs no duration on the Free plan.
 */

import { MAX_WATCHERS, PING, PONG } from '@civ/server'

export const ROOM_CHANGED_URL = 'https://game-room/changed'

export class GameRoom implements DurableObject {
  constructor(private readonly ctx: DurableObjectState) {
    // Answered without waking the object
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === 'POST' && request.url === ROOM_CHANGED_URL) {
      const message = await request.text()
      for (const socket of this.ctx.getWebSockets()) {
        try {
          socket.send(message)
        } catch {
          // Closing: it asks for changes itself when it reconnects
        }
      }
      return new Response(null, { status: 204 })
    }
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 })
    }
    if (this.ctx.getWebSockets().length >= MAX_WATCHERS) return new Response('Too many watchers', { status: 503 })
    const pair = new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1])
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  /**
   * A page only ever pings, which is answered above without waking. Anything else is somebody keeping the object awake,
   * which counts against the plan.
   */
  webSocketMessage(socket: WebSocket): void {
    socket.close(1008, 'Nothing is listened to')
  }

  webSocketError(socket: WebSocket): void {
    socket.close(1011)
  }
}
