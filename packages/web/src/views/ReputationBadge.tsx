/**
 * A player's reputation next to their name (issue #473): a filled badge with the percentage and its level. Tapping it
 * shows what it is made of on a line of its own, so the name and the badge stay where they are.
 */

import { useState } from 'react'

import { reputationLevel } from '@civ/engine'
import type { Reputation } from '@civ/engine'

import './ReputationBadge.css'

const times = (count: number, what: string): string => `${count} ${what}`

export function ReputationBadge({ name, reputation }: {
  readonly name: string
  /** `undefined` until it has been fetched: nothing is shown. */
  readonly reputation: Reputation | undefined
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  if (reputation === undefined) return null
  const { score, counts } = reputation
  const level = score === null ? null : reputationLevel(score)
  const tone = score === null ? 'new' : score >= 75 ? 'good' : score >= 50 ? 'fair' : 'poor'
  return (
    <>
      <button
        type="button"
        className={`reputation reputation-${tone}`}
        aria-expanded={open}
        aria-label={`Reputation of ${name}: ${score === null ? 'new player' : `${score}%, ${level}`}`}
        onClick={() => setOpen(!open)}
      >
        {score === null ? 'New' : `${score}% ${level}`}
      </button>
      {open && (
        <span className="reputation-details">
          {score === null ? 'No live games yet.' : [
            times(counts.finished + counts.overtime, 'finished'),
            times(counts.overtime, 'over time'),
            times(counts.left, 'left'),
            times(counts.kicked, 'kicked'),
            times(counts.missedReady, 'missed ready'),
          ].join(', ')}
        </span>
      )}
    </>
  )
}
