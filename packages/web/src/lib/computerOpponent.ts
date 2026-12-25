/**
 * Keeps the computer playing (issue #195). The server moves it one step for each request, so the page of the person it plays
 * asks for the next one for as long as the game waits for the computer.
 */

import { useCallback, useEffect, useState } from 'react'

import type { PlayerView } from '@civ/engine'

/** Time to see what the computer did before it does the next thing. */
export const COMPUTER_PAUSE_MS = 500
/** Failures in a row before the player is asked to try again: a single one is often just the network. */
const MOST_FAILURES = 3
/** After this many it is asked for a simple move, in case the good one is more than the server has time for. */
const FAILURES_BEFORE_QUICK = 2

export type ComputerView = Pick<PlayerView, 'rev' | 'active' | 'vsComputer'> & { readonly you: unknown; readonly computerToMove?: boolean }

interface Options {
  /** True while the player's own action is on its way: the computer waits for it. */
  readonly paused: boolean
  /** Asks the server for one move, a simple one when `quick`, and answers with the revision after it. */
  readonly move: (quick: boolean) => Promise<number>
  readonly reload: () => Promise<unknown>
}

export interface ComputerOpponent {
  /** The computer is at it now. */
  readonly playing: boolean
  /** It did not get any further, and `retry` lets it try again. */
  readonly stopped: boolean
  readonly retry: () => void
}

export function useComputerOpponent(view: ComputerView | null, { paused, move, reload }: Options): ComputerOpponent {
  const [failures, setFailures] = useState(0)
  const [stoppedAt, setStoppedAt] = useState<number | null>(null)
  const rev = view?.rev ?? -1
  const waiting = view !== null && view.vsComputer === true && view.active && view.you !== null && view.computerToMove === true
  const stopped = waiting && (stoppedAt === rev || failures >= MOST_FAILURES)

  useEffect(() => {
    if (!waiting || stopped || paused) return undefined
    let gone = false
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const after = await move(failures >= FAILURES_BEFORE_QUICK)
          if (gone) return
          setFailures(0)
          // It had nothing to do after all: asking again would go on for ever
          if (after === rev) setStoppedAt(rev)
          await reload()
        } catch {
          if (gone) return
          // When another change came first, the reload brings it and the computer goes on from there
          await reload()
          if (!gone) setFailures((count) => count + 1)
        }
      })()
    }, COMPUTER_PAUSE_MS * (failures + 1))
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [waiting, stopped, paused, rev, failures, move, reload])

  const retry = useCallback(() => {
    setFailures(0)
    setStoppedAt(null)
  }, [])

  return { playing: waiting && !stopped, stopped, retry }
}
