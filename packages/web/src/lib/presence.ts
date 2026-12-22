/**
 * The heartbeat behind "players online" (issue #473): while somebody signed in has the page visible, the server hears
 * from them every two minutes, with whether they are waiting in the live lobby.
 */

import { useEffect, useSyncExternalStore } from 'react'

import { api } from './api.js'
import type { PresencePlace } from './api.js'

// Every heartbeat is a database write, and the free plan counts them
export const HEARTBEAT_MS = 120_000

/** Views that count as the live lobby whatever the address says, such as a live table waiting to start. */
let waiting = 0
const listeners = new Set<() => void>()

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const change = (by: number): void => {
  waiting += by
  for (const listener of listeners) listener()
}

/** Counts the caller as waiting in the live lobby while `active` and mounted. */
export function useInLiveLobby(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined
    change(1)
    return () => change(-1)
  }, [active])
}

export function usePresence(playerId: string | null, onLivePage: boolean): void {
  const atTable = useSyncExternalStore(subscribe, () => waiting > 0, () => false)
  const place: PresencePlace = onLivePage || atTable ? 'live' : 'site'

  useEffect(() => {
    if (playerId === null) return undefined
    const beat = (): void => {
      // A heartbeat must never disturb the page, whatever goes wrong
      if (document.visibilityState !== 'hidden') void Promise.resolve().then(() => api.presence(place)).catch(() => undefined)
    }
    beat()
    const timer = setInterval(beat, HEARTBEAT_MS)
    document.addEventListener('visibilitychange', beat)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', beat)
    }
  }, [playerId, place])
}
