/** Reputation as the pages show it (issue #473). */

import { useEffect, useState } from 'react'

import type { Reputation } from '@civ/engine'

import { api } from './api.js'
import { whenVisible } from './polling.js'

/** The server answers for this many at a time. */
const MAX_NAMES = 50

const NONE: Readonly<Record<string, Reputation>> = {}

/** A game that ends elsewhere changes a reputation, and with it who may join a table. */
export const REPUTATION_REFRESH_MS = 60_000

/** Asked when the names change, and again now and then while the page is looked at. */
export function useReputations(names: readonly string[]): Readonly<Record<string, Reputation>> {
  // Cut before sorting: the caller puts first whoever must not be left out
  const key = JSON.stringify([...new Set(names)].slice(0, MAX_NAMES).sort())
  const [known, setKnown] = useState(NONE)

  useEffect(() => {
    const wanted = JSON.parse(key) as string[]
    if (wanted.length === 0) return undefined
    let current = true
    const ask = (): void => {
      void api.reputation(wanted).then(
        (answer) => { if (current) setKnown((before) => ({ ...before, ...answer })) },
        // Without it the names are shown alone
        () => undefined,
      )
    }
    ask()
    const again = (): void => {
      if (document.visibilityState !== 'hidden') ask()
    }
    const timer = setInterval(again, REPUTATION_REFRESH_MS)
    const unsubscribe = whenVisible(again)
    return () => {
      current = false
      clearInterval(timer)
      unsubscribe()
    }
  }, [key])

  return known
}
