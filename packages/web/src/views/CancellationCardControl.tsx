import { startCancelPick } from '../lib/cancelPick.js'
import type { PlayerView } from '../lib/api.js'
import { revealPanel } from '../lib/reveal.js'
import { HelpHint } from './HelpHint.js'

interface Props {
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly?: boolean
  readonly itemId: string
  readonly name: string
}

/**
 * The card of a cancellation (Twain, Jousting Tourney, Primetime TV, Bread and Circuses). Playing it does
 * not pick the target here: it starts the cancel mode of the log, which offers a button on each log line
 * the card can act on. The cancellation takes effect at once.
 */
export function CancellationCardControl({ view, busy, readOnly, itemId, name }: Props): React.JSX.Element {
  const choice = view.cancellations?.responseCards.find((c) => c.itemId === itemId)
  const eligible = choice?.targets.some((t) => t.blocked === null) === true
  return <div className="play-card">
    <div className="play-card-row">
      <button type="button" className="small" aria-label={`Play ${name}`}
        disabled={busy || readOnly || !eligible}
        title={eligible ? undefined : 'Nothing in the log can be cancelled with it right now.'}
        onClick={() => { startCancelPick({ itemId, name }); revealPanel('log') }}>Play</button>
      {/* Only the reason Play is off: what the card does is printed on the card (its ? on the thumbnail) */}
      {!eligible && <HelpHint label={name}>Nothing in the log can be cancelled with it right now.</HelpHint>}
    </div>
  </div>
}
