/**
 * Telling a player of a live game that they are needed (issue #473): a sound and a mark in the browser tab when the
 * table is ready, when the game waits for them and when they are being kicked. It reads the player's own view, so it
 * works as long as the game page is open.
 */

import { useEffect, useRef } from 'react'

import type { PlayerView } from '@civ/engine'

import { playAlert, unlockOnGesture } from './alertSound.js'
import type { AlertKind } from './alertSound.js'

/** What is being asked of the viewer right now. `kick` and `ready` hold the deadline, so a new one sounds again. */
export interface LiveAlerts {
  readonly kick: string | null
  readonly ready: string | null
  readonly turn: boolean
}

/** A countdown is repeated until it is answered; a turn is announced once. */
export const REPEAT_MS = { kick: 5_000, ready: 15_000 } as const

type AlertView = Pick<PlayerView, 'live' | 'active' | 'you' | 'readyCheck' | 'kick' | 'clock'>

export function liveAlertsOf(view: AlertView): LiveAlerts {
  const me = view.you?.username
  if (view.live !== true || !view.active || me === undefined) return { kick: null, ready: null, turn: false }
  const check = view.readyCheck ?? null
  return {
    kick: view.kick?.target === me ? view.kick.deadline : null,
    ready: check !== null && !check.ready.includes(me) ? check.deadline ?? '' : null,
    // The running clock is the engine's own answer to whom the game waits for
    turn: view.clock?.running === me,
  }
}

const titleMark = ({ kick, ready, turn }: LiveAlerts): string | null => {
  if (kick !== null) return '⚠ You are being kicked!'
  if (ready !== null) return '● Are you ready?'
  return turn ? '● Your turn' : null
}

export function useLiveAlerts(view: AlertView | null): void {
  const alerts = view === null ? null : liveAlertsOf(view)
  const loaded = alerts !== null
  const kick = alerts?.kick ?? null
  const ready = alerts?.ready ?? null
  const turn = alerts?.turn ?? false
  const playing = view !== null && view.live === true && view.active && view.you !== null

  useEffect(() => (playing ? unlockOnGesture() : undefined), [playing])

  // A sound for what is new. What is already so when the page opens is not: the player is looking at it
  const before = useRef<LiveAlerts | null>(null)
  useEffect(() => {
    const previous = before.current
    before.current = loaded ? { kick, ready, turn } : null
    if (previous === null || !loaded) return
    if (kick !== null && kick !== previous.kick) playAlert('kick')
    else if (ready !== null && ready !== previous.ready) playAlert('ready')
    else if (turn && !previous.turn) playAlert('turn')
  }, [loaded, kick, ready, turn])

  const countdown: Extract<AlertKind, keyof typeof REPEAT_MS> | null =
    kick !== null ? 'kick' : ready !== null ? 'ready' : null
  useEffect(() => {
    if (countdown === null) return undefined
    const timer = setInterval(() => playAlert(countdown), REPEAT_MS[countdown])
    return () => clearInterval(timer)
  }, [countdown])

  const mark = titleMark({ kick, ready, turn })
  useEffect(() => {
    if (mark === null) return undefined
    const title = document.title
    document.title = `${mark} · ${title}`
    return () => {
      document.title = title
    }
  }, [mark])
}
