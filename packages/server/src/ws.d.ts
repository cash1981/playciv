/** The little of `ws` that `live-node.ts` uses, so no types package is needed. */
declare module 'ws' {
  import type { IncomingMessage } from 'node:http'
  import type { Duplex } from 'node:stream'

  export interface WebSocket {
    send(data: string, sent?: (error?: Error) => void): void
    terminate(): void
    on(event: 'message', listener: (data: unknown) => void): this
    on(event: 'error' | 'close', listener: () => void): this
  }

  export class WebSocketServer {
    constructor(options: { readonly noServer: boolean; readonly maxPayload: number })
    handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, opened: (socket: WebSocket) => void): void
  }
}
