/**
 * The page's side of the games on this device (issue #506): which ids are theirs, and the worker that answers for them. A
 * request for such a game never leaves the browser.
 */

import type { LocalPlayer, LocalRequest, LocalResponse } from '../local/localServer.js'

const KEY = 'playciv.localGames'
const PLAYER_KEY = 'playciv.localPlayer'

const read = <T>(key: string, fallback: T): T => {
  try {
    const stored = window.localStorage.getItem(key)
    return stored === null ? fallback : (JSON.parse(stored) as T)
  } catch {
    return fallback
  }
}

const ids = (): readonly string[] => read<readonly string[]>(KEY, [])

function saveIds(next: readonly string[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // The list of games brings the ids back the next time
  }
}

/** Who is signed in, so that a game on the device knows them. */
export function setLocalPlayer(player: LocalPlayer | null): void {
  try {
    if (player === null) window.localStorage.removeItem(PLAYER_KEY)
    else window.localStorage.setItem(PLAYER_KEY, JSON.stringify({ id: player.id, username: player.username }))
  } catch {
    // Storage that is turned off: playing on the device will say so
  }
}

export const isLocalGame = (gameId: string): boolean => ids().includes(gameId)

export function isLocalPath(path: string): boolean {
  const id = /^\/api\/games\/([^/?]+)/.exec(path)?.[1]
  return id !== undefined && isLocalGame(decodeURIComponent(id))
}

export type LocalTransport = (request: LocalRequest) => Promise<LocalResponse>

let transport: LocalTransport | undefined

function workerTransport(): LocalTransport {
  const worker = new Worker(new URL('../local/worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, (response: LocalResponse) => void>()
  let calls = 0
  worker.addEventListener('message', (event: MessageEvent<{ readonly call: number; readonly response: LocalResponse }>) => {
    waiting.get(event.data.call)?.(event.data.response)
    waiting.delete(event.data.call)
  })
  // A worker that stopped is replaced at the next request, and what was waiting for it is told
  worker.addEventListener('error', () => {
    transport = undefined
    worker.terminate()
    for (const answer of waiting.values()) {
      answer({ status: 507, text: JSON.stringify({ error: 'LOCAL_STOPPED', message: 'The game on this device stopped. Try again.' }) })
    }
    waiting.clear()
  })
  return (request) =>
    new Promise((resolve) => {
      const call = ++calls
      waiting.set(call, resolve)
      worker.postMessage({ call, request })
    })
}

/** For tests, which have no workers. */
export function setLocalTransport(replacement: LocalTransport | undefined): void {
  transport = replacement
}

export async function localSend(method: string, path: string, body?: unknown): Promise<Response> {
  const player = read<LocalPlayer | null>(PLAYER_KEY, null)
  if (player === null) {
    return new Response(JSON.stringify({ error: 'UNAUTHORIZED', message: 'Sign in to play the games on this device' }), { status: 401 })
  }
  transport ??= workerTransport()
  const { status, text } = await transport({ method, path, player, ...(body === undefined ? {} : { body }) })
  if (path === '/api/games' && method === 'GET' && status < 300) {
    // What is saved is the truth: an id that never got into the list, as when a tab closed too early, comes back here
    const saved = (JSON.parse(text) as readonly { readonly id: string }[]).map((game) => game.id)
    saveIds([...new Set([...ids(), ...saved])])
  }
  if (path === '/api/games' && method === 'POST' && status < 300) {
    saveIds([...ids(), (JSON.parse(text) as { readonly id: string }).id])
    // Ask the browser not to clear the games when it is short of room
    void navigator.storage?.persist?.().catch(() => undefined)
  }
  if (/\/delete$/.test(path) && status < 300) {
    const id = decodeURIComponent(path.split('/')[3]!)
    saveIds(ids().filter((other) => other !== id))
  }
  return new Response(status === 204 ? null : text, { status, headers: { 'content-type': 'application/json' } })
}
