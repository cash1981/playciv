/**
 * The Friendly Barbarian prompt (issue #411). A Friendly Barbarian hut that was drawn waits for the player's choice: a free unit
 * of any unlocked type, or a free army or scout on the square where the hut lay. Shown above the phase tabs in "Your actions".
 *
 * Nothing here is a rule: the choices and why one is stopped (a full square, no figure left, a locked unit type) come from
 * `view.you.barbarianOffers`; one press sends one `claimBarbarian` and the engine checks it again.
 */

import { useT } from '../i18n/index.js'
import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { pressOnce } from './AssistedActions.js'
import type { Run } from './GameView.js'
import './ConquestPrompt.css'

interface Props {
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
}

/** The open Friendly Barbarian offers of the viewer, each with every answer. Nothing when there is none. */
export function BarbarianPrompt({ gameId, view, busy, readOnly, run }: Props): React.JSX.Element | null {
  const t = useT()
  const offers = view.you?.barbarianOffers ?? []
  if (view.you === null || offers.length === 0) return null
  const playerId = view.you.playerId

  const answer = (offerId: string, choice: string): void => {
    const key = `${gameId}:${playerId}:claimBarbarian:${offerId}:${choice}`
    void pressOnce(key, run, (requestId) => api.actionWithArgs(gameId, 'claimBarbarian', requestId, view.rev, { offerId, choice }), view)
  }

  return (
    <section className="assisted-conquest" aria-label="Friendly Barbarian">
      {offers.map((offer) => (
        <div key={offer.id} className="assisted-conquest-offer">
          <p className="assisted-conquest-text">
            Friendly Barbarians in the hut on {offer.square}. Take a free unit, or a free army or scout on {offer.square}.
          </p>
          <div className="assisted-action">
            {offer.choices.map((choice) => (
              <button
                key={choice.choice}
                type="button"
                className="small"
                disabled={busy || readOnly || choice.blocked !== null}
                title={choice.blocked ?? undefined}
                onClick={() => answer(offer.id, choice.choice)}
              >
                {choice.label}
              </button>
            ))}
          </div>
          {offer.choices
            .filter((choice) => choice.blocked !== null && (choice.choice === 'army' || choice.choice === 'scout'))
            .map((choice) => (
              <p key={choice.choice} className="assisted-conquest-stopped muted">
                {choice.choice === 'army' ? t('Game.Term.Army') : t('Game.Term.Scout')}: {choice.blocked}
              </p>
            ))}
        </div>
      ))}
    </section>
  )
}
