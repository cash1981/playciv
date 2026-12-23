/**
 * The live game's socket (issue #473): the server says that the game changed, and the page asks for its own view as it
 * always has. Polling (`polling.ts`) stays underneath, so a socket that cannot be had costs only speed.
 */

/** How often the page checks that the socket still works, and how long it waits for the answer. */
export const PING_MS = 25_000
export const PONG_WAIT_MS = 10_000
/** How long between attempts, one step longer after each that failed. */
export const RECONNECT_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const

export interface LiveSocketListener {
  /** The game is now at `rev`, or gone. */
  readonly changed: (rev: number) => void
  /** The timeline has a new line. */
  readonly chat: () => void
  /** The socket opened, or an open one was lost. */
  readonly connected: (up: boolean) => void
}

const socketUrl = (gameId: string): string =>
  `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/api/games/${encodeURIComponent(gameId)}/socket`

/** The revision the game is at, `'chat'` for a new timeline line, or `null` for anything else. */
function announced(data: unknown): number | 'chat' | null {
  if (typeof data !== 'string') return null
  try {
    const message = JSON.parse(data) as { type?: unknown; rev?: unknown } | null
    if (message?.type === 'chat') return 'chat'
    return message?.type === 'changed' && typeof message.rev === 'number' ? message.rev : null
  } catch {
    return null
  }
}

/** Keeps a socket to the game open until the returned function is called. */
export function followLiveSocket(gameId: string, listener: LiveSocketListener): () => void {
  if (typeof WebSocket === 'undefined') return () => undefined

  let socket: WebSocket | null = null
  let up = false
  let failures = 0
  let stopped = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let beat: ReturnType<typeof setInterval> | undefined
  let silence: ReturnType<typeof setTimeout> | undefined

  const forget = (): void => {
    clearInterval(beat)
    clearTimeout(silence)
    silence = undefined
    const old = socket
    socket = null
    old?.close()
  }

  const lose = (lost: WebSocket): void => {
    if (lost !== socket) return
    forget()
    if (up) {
      up = false
      listener.connected(false)
    }
    if (stopped) return
    retry = setTimeout(open, RECONNECT_MS[Math.min(failures, RECONNECT_MS.length - 1)])
    failures += 1
  }

  const ping = (): void => {
    const asked = socket
    if (asked === null || asked.readyState !== WebSocket.OPEN) return
    // A connection that died without saying so is only found out by not answering
    silence ??= setTimeout(() => lose(asked), PONG_WAIT_MS)
    asked.send('ping')
  }

  function open(): void {
    clearTimeout(retry)
    if (stopped) return
    const opened = new WebSocket(socketUrl(gameId))
    socket = opened
    opened.addEventListener('open', () => {
      if (opened !== socket) return
      up = true
      beat = setInterval(ping, PING_MS)
      listener.connected(true)
    })
    opened.addEventListener('message', (event: MessageEvent) => {
      if (opened !== socket) return
      clearTimeout(silence)
      silence = undefined
      // Only a socket that has carried something has worked; one that is closed again at once keeps backing off
      failures = 0
      const news = announced(event.data)
      if (news === 'chat') listener.chat()
      else if (news !== null) listener.changed(news)
    })
    opened.addEventListener('close', () => lose(opened))
    opened.addEventListener('error', () => lose(opened))
  }

  // A phone that was asleep has often lost the socket: try now, or check the one there is
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') return
    if (socket === null) {
      failures = 0
      open()
    } else ping()
  }

  document.addEventListener('visibilitychange', onVisibility)
  open()
  return () => {
    stopped = true
    clearTimeout(retry)
    document.removeEventListener('visibilitychange', onVisibility)
    forget()
  }
}
