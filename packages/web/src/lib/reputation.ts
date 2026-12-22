/** Reputation as the pages show it (issue #473). */

import { useEffect, useState } from 'react'

import type { Reputation } from '@civ/engine'

import { api } from './api.js'

/** The server answers for this many at a time. */
const MAX_NAMES = 50

const NONE: Readonly<Record<string, Reputation>> = {}

/** Asked again only when the names change: a reputation changes when a game ends. */
export function useReputations(names: readonly string[]): Readonly<Record<string, Reputation>> {
  // Cut before sorting: the caller puts first whoever must not be left out
  const key = JSON.stringify([...new Set(names)].slice(0, MAX_NAMES).sort())
  const [known, setKnown] = useState(NONE)

  useEffect(() => {
    const wanted = JSON.parse(key) as string[]
    if (wanted.length === 0) return undefined
    let current = true
    void api.reputation(wanted).then(
      (answer) => { if (current) setKnown((before) => ({ ...before, ...answer })) },
      // Without it the names are shown alone
      () => undefined,
    )
    return () => { current = false }
  }, [key])

  return known
}
