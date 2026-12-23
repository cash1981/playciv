/**
 * A Great Person kill waiting for the opponents (issue #470): those who might cancel the Defection are asked, and the
 * marker and card are only touched once all have said no. Cancelling from here is the same cancellation as the log's
 * Cancel button, with whatever the viewer holds that can reach this card; many have nothing and just answer no.
 */

import { itemName } from '@civ/engine'
import type { CancellationCommand, PendingKillView, ResourcePaymentChoice } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import type { Run } from './GameView.js'
import './ConquestPrompt.css'

interface Props {
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
}

interface CancelOption {
  readonly key: string
  readonly label: string
  readonly command: CancellationCommand
}

/** What the viewer can cancel the card play on `logId` with: their cards, and their techs with each Spy that can pay. */
function cancelOptions(view: PlayerView, logId: string): readonly CancelOption[] {
  const reaches = (targets: readonly { readonly logId: string; readonly blocked: string | null }[]): boolean =>
    targets.some((target) => target.logId === logId && target.blocked === null)
  const cards = (view.cancellations?.responseCards ?? [])
    .filter((card) => reaches(card.targets))
    .map((card): CancelOption => ({ key: card.itemId, label: `Yes, cancel with ${card.name}`, command: { logId, itemId: card.itemId } }))
  const itemOf = (id: string) => view.you?.items?.find((item) => item.id === id)
  const spyName = (id: string): string => {
    const item = itemOf(id)
    return item === undefined ? 'a Spy' : itemName(item)
  }
  const kindOf = (id: string): ResourcePaymentChoice['kind'] => {
    const kind = itemOf(id)?.kind
    return kind === 'hut' || kind === 'village' ? kind : 'card'
  }
  const techs = (view.cancellations?.techCancels ?? []).filter((entry) => reaches(entry.targets)).flatMap((entry) => {
    const option = (key: string, spent: string, payment: ResourcePaymentChoice): CancelOption => ({
      key: `${entry.tech}:${key}`,
      label: `Yes, cancel with ${entry.tech} (${spent})`,
      command: { logId, tech: entry.tech, payment },
    })
    const spies = entry.spies.flatMap((id): readonly CancelOption[] => {
      const payment: ResourcePaymentChoice = { resource: 'Spy', kind: kindOf(id), id }
      if (!entry.giftSpies.includes(id)) return [option(id, `spend ${spyName(id)}`, payment)]
      return entry.giftRecipients.map((to) =>
        option(`${id}:${to.playerId}`, `spend ${spyName(id)}, coin to ${to.username}`, { ...payment, giftTo: to.playerId }))
    })
    const kremlins = entry.kremlins.map((pair) =>
      option(`${pair.id}+${pair.second}`, `The Kremlin: ${spyName(pair.id)} and ${spyName(pair.second)}`, { resource: 'Spy', kind: 'kremlin', id: pair.id, second: pair.second }))
    return [...spies, ...kremlins]
  })
  return [...cards, ...techs]
}

const question = (kill: PendingKillView): string =>
  `${kill.by} played ${kill.card} against ${kill.owner}'s ${kill.marker} great person on ${kill.square}.`

/** One entry for each kill still open. Nothing when there is none. */
export function KillCancelPrompt({ gameId, view, busy, readOnly, run }: Props): React.JSX.Element | null {
  const kills = view.pendingKills ?? []
  if (kills.length === 0) return null
  const disabled = busy || readOnly

  return (
    <section className="assisted-conquest" aria-label="Great Person kill">
      {kills.map((kill) => {
        const options = kill.yours ? cancelOptions(view, kill.logId) : []
        return (
          <div key={kill.recordId} className={kill.yours ? 'assisted-conquest-offer vote-needed' : 'assisted-conquest-offer'}>
            <p className={kill.yours ? 'assisted-conquest-text vote-message' : 'assisted-conquest-text'}>
              {question(kill)} {kill.yours ? 'Do you want to cancel it?' : `Waiting for ${kill.waitingFor.join(', ')}.`}
            </p>
            {kill.yours && (
              <div className="assisted-action">
                <button
                  type="button"
                  className="small danger"
                  disabled={disabled}
                  onClick={() => void run(() => api.passKillCancel(gameId, kill.recordId, view.rev), { playsOn: false })}
                >
                  No, do not cancel
                </button>
                {options.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    className="small success"
                    disabled={disabled}
                    onClick={() => {
                      if (!window.confirm(`${option.label.replace(/^Yes, cancel/, 'Cancel')}? It takes effect at once.`)) return
                      void run(() => api.cancellation(gameId, option.command, view.rev, crypto.randomUUID()), { playsOn: false })
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}
