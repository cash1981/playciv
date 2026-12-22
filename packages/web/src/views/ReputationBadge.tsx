/** A player's reputation next to their name (issue #473). Tapping it shows what it is made of. */

import { reputationLevel } from '@civ/engine'
import type { Reputation } from '@civ/engine'

import './ReputationBadge.css'

const times = (count: number, what: string): string => `${count} ${what}`

export function ReputationBadge({ name, reputation }: {
  readonly name: string
  /** `undefined` until it has been fetched: nothing is shown. */
  readonly reputation: Reputation | undefined
}): React.JSX.Element | null {
  if (reputation === undefined) return null
  const { score, counts } = reputation
  const level = score === null ? null : reputationLevel(score)
  const tone = score === null ? 'new' : score >= 75 ? 'good' : score >= 50 ? 'fair' : 'poor'
  return (
    <details className={`reputation reputation-${tone}`}>
      <summary aria-label={`Reputation of ${name}: ${score === null ? 'new player' : `${score}%, ${level}`}`}>
        {score === null ? 'New' : `${score}%`}
      </summary>
      <span className="reputation-details">
        {score === null ? 'No live games yet.' : (
          <>
            <strong>{level}.</strong>{' '}
            {[
              times(counts.finished + counts.overtime, 'finished'),
              times(counts.overtime, 'over time'),
              times(counts.left, 'left'),
              times(counts.kicked, 'kicked'),
              times(counts.missedReady, 'missed ready'),
            ].join(', ')}
          </>
        )}
      </span>
    </details>
  )
}
