/**
 * Live games over a WebSocket (issue #473): an open page is told that its game or its chat changed, and then asks as it
 * always has. Only the revision number, or that there is something in the chat, is ever sent, so nothing hidden can leave
 * this way, and the socket needs no sign-in, as `GET /api/games/:gameId/rev` needs none.
 *
 * The two hosts carry it differently (`live-node.ts` locally, a Durable Object on Cloudflare) and share what is here.
 */

/** Tells whoever watches a game that it changed. */
export interface LiveChanges {
  changed(gameId: string, rev: number): void | Promise<void>
  /** A line was added to the timeline, which the revision number does not cover. */
  chatted(gameId: string): void | Promise<void>
}

export const noLiveChanges: LiveChanges = { changed: () => undefined, chatted: () => undefined }

/** The revision sent when the game is gone: it matches no page's revision, so the page asks and finds out. */
export const GAME_GONE_REV = -1

/** Far more than a table and its spectators; a game past this many sockets is polled by the rest. */
export const MAX_WATCHERS = 100

/** A page sends the first to see that the socket still works, and is answered with the second. */
export const PING = 'ping'
export const PONG = 'pong'

export const changedMessage = (rev: number): string => JSON.stringify({ type: 'changed', rev })
export const CHAT_MESSAGE = JSON.stringify({ type: 'chat' })

const SOCKET_PATH = /^\/api\/games\/([A-Za-z0-9_-]{1,64})\/socket$/

/** The game a socket path watches, or `undefined` for any other path. */
export const liveSocketGameId = (pathname: string): string | undefined => SOCKET_PATH.exec(pathname)?.[1]
