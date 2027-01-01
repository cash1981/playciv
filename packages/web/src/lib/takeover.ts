/**
 * After somebody leaves a live game the computer plays on in their seat, in a new unrated game (issue #522). Those still
 * playing are taken there when they see the old one end; later visitors of the old one have a button.
 */

import { useEffect, useRef } from 'react'

import type { PlayerView } from '@civ/engine'

import { api } from './api.js'
import { showToast } from './toasts.js'

/** The server saves the finished game before the new one, so the first look can come too early. */
export const TAKEOVER_TRIES = 5
export const TAKEOVER_WAIT_MS = 1000

/** Where this viewer plays on, or `null`: not for the leaver, nor for somebody only watching. */
export function takeoverOf(view: Pick<PlayerView, 'active' | 'continuedAs' | 'forfeit' | 'you'>): string | null {
  if (view.active || view.continuedAs === undefined || view.forfeit === undefined) return null
  return view.you === null || view.you.username === view.forfeit.username ? null : view.continuedAs
}

export function useTakeover(view: PlayerView | null, open: ((gameId: string) => void) | undefined): void {
  const sawRunning = useRef(false)
  const opener = useRef(open)
  opener.current = open
  if (view?.active === true) sawRunning.current = true
  const next = view === null ? null : takeoverOf(view)
  const leaver = view?.forfeit?.username

  useEffect(() => {
    if (next === null || !sawRunning.current) return undefined
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = (tries: number): void => {
      void api.gameRev(next).then(
        () => {
          if (gone) return
          showToast('notice', `${leaver} left and you won. The computer plays on in their seat; this game is unrated.`)
          opener.current?.(next)
        },
        () => {
          if (!gone && tries > 1) timer = setTimeout(() => look(tries - 1), TAKEOVER_WAIT_MS)
        },
      )
    }
    look(TAKEOVER_TRIES)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [next, leaver])
}
