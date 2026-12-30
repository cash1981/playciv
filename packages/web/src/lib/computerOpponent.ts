/**
 * Keeps the computer playing (issue #195). The server moves it one step for each request, so the page of the person it plays
 * asks for the next one for as long as the game waits for the computer.
 */

import { useCallback, useEffect, useState } from 'react'

import type { ComputerLevel, PlayerView } from '@civ/engine'

import { ApiError } from './api.js'
import { whenVisible } from './polling.js'

/** How a game against the computer is named in the list and above the board. */
export const computerGameLabel = (level: ComputerLevel | undefined): string =>
  level === undefined ? 'Against the computer' : `Against the computer (${level})`

/** Time to see what the computer did before it does the next thing. */
export const COMPUTER_PAUSE_MS = 500
/** Failures in a row before the player is asked to try again: a single one is often just the network. */
const MOST_FAILURES = 4

export type ComputerView = Pick<PlayerView, 'rev' | 'active' | 'vsComputer'> & { readonly you: unknown; readonly computerToMove?: boolean }

interface Options {
  /** Time before each of the computer's moves, `COMPUTER_PAUSE_MS` when not given. */
  readonly pauseMs?: number
  /** True while the player's own action is on its way: the computer waits for it. */
  readonly paused: boolean
  /**
   * Asks the server for one move and answers with the revision after it. `tooMuch` is how often the server has failed at this
   * very move, so that it puts less thought into it.
   */
  readonly move: (tooMuch: number) => Promise<number>
  /** Loads the game again; `false` when that failed. */
  readonly reload: () => Promise<boolean | void>
}

export interface ComputerOpponent {
  /** The computer is at it now. */
  readonly playing: boolean
  /** It did not get any further, and `retry` lets it try again. */
  readonly stopped: boolean
  readonly retry: () => void
}

/** What went wrong since the game stood at `rev`. All is well again as soon as it moves on. */
interface Trouble {
  readonly rev: number
  readonly failures: number
  /** Those of them that were the server's: it gave up on the move, or made none. */
  readonly tooMuch: number
}

export function useComputerOpponent(view: ComputerView | null, { paused, move, reload, pauseMs = COMPUTER_PAUSE_MS }: Options): ComputerOpponent {
  const [trouble, setTrouble] = useState<Trouble>({ rev: -1, failures: 0, tooMuch: 0 })
  const rev = view?.rev ?? -1
  const failures = trouble.rev === rev ? trouble.failures : 0
  const tooMuch = trouble.rev === rev ? trouble.tooMuch : 0
  const waiting = view !== null && view.vsComputer === true && view.active && view.you !== null && view.computerToMove === true
  const stopped = waiting && failures >= MOST_FAILURES

  useEffect(() => {
    if (!waiting || stopped || paused) return undefined
    let gone = false
    const failed = (byServer: boolean): void => {
      if (!gone) setTrouble({ rev, failures: failures + 1, tooMuch: tooMuch + (byServer ? 1 : 0) })
    }
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const after = await move(tooMuch)
          if (gone) return
          const loaded = await reload()
          if (after === rev) failed(true)
          else if (loaded === false) failed(false)
        } catch (caught) {
          if (gone) return
          // When another change came first, the reload brings it, and the computer goes on from there
          await reload()
          // 507 is this device failing to save: thinking less would not help
          failed(caught instanceof ApiError && caught.status >= 500 && caught.status !== 507)
        }
      })()
    }, pauseMs * (failures + 1))
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [waiting, stopped, paused, rev, failures, tooMuch, move, reload, pauseMs])

  // What was too much for the server stays so: the next try starts with less thought
  const retry = useCallback(() => setTrouble((last) => ({ ...last, failures: 0 })), [])

  // A phone that slept in the middle of the computer's turn goes on by itself
  useEffect(() => (stopped ? whenVisible(retry) : undefined), [stopped, retry])

  return { playing: waiting && !stopped, stopped, retry }
}
