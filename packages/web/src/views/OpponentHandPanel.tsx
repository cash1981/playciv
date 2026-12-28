import type { OpaqueHandCard, OpaquePlayerhand, PublicHandCounts } from '@civ/engine'

import { useT } from '../i18n/index.js'
import type { PlainMessageKey, TranslateFn } from '../i18n/index.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'

interface Props {
  readonly opponents: readonly OpaquePlayerhand[]
}

const UNIT_TYPE_LABELS: readonly { readonly key: 'infantry' | 'artillery' | 'mounted' | 'aircraft'; readonly labelKey: PlainMessageKey }[] = [
  { key: 'infantry', labelKey: 'Game.Term.Infantry' },
  { key: 'artillery', labelKey: 'Game.Term.Artillery' },
  { key: 'mounted', labelKey: 'Game.Term.Mounted' },
  { key: 'aircraft', labelKey: 'Game.Term.Aircraft' },
]

const CATEGORIES: readonly { readonly key: keyof PublicHandCounts; readonly labelKey: PlainMessageKey }[] = [
  { key: 'cultureCards', labelKey: 'Game.Term.CultureCards' },
  { key: 'huts', labelKey: 'Game.Term.Huts' },
  { key: 'villages', labelKey: 'Game.Term.Villages' },
  { key: 'greatPersons', labelKey: 'Game.Term.GreatPeople' },
  { key: 'units', labelKey: 'Game.Term.Units' },
]

export function OpponentHandPanel({ opponents }: Props): React.JSX.Element {
  const t = useT()
  return (
    <CollapsiblePanel id="opponent-hands" title={t('Game.Panel.OtherPlayersHands')}>
      {opponents.map((opponent) => (
        <section className="opponent-hand" key={opponent.playerId} aria-label={`${opponent.username}'s hand`}>
          <h3>{opponent.username}</h3>
          {CATEGORIES.map(({ key, labelKey }) => {
            const count = opponent.publicHand[key]
            if (count === 0) return null
            const label = t(labelKey)
            return (
              <div className="opponent-hand-category" key={key}>
                <h4>{label} ({count}){key === 'units' && unitTypeSummary(opponent, t)}</h4>
                <ul className="opponent-hand-cards" aria-label={label}>
                  {/* A server older than this page sends the counts only: the cards are then drawn blank */}
                  {opponent.handCards === undefined
                    ? Array.from({ length: count }, (_, index) => <li className="opponent-hand-card" key={index} aria-label="Face-down card" />)
                    : opponent.handCards
                        .filter((card) => card.category === key)
                        .map((card, index) => (
                          <li className="opponent-hand-card" key={card.itemNumber ?? index} aria-label={cardName(card)}>
                            {card.cultureLevel !== undefined && <span aria-hidden="true">Level {card.cultureLevel}</span>}
                            {card.itemNumber !== undefined && <span aria-hidden="true">#{card.itemNumber}</span>}
                          </li>
                        ))}
                </ul>
              </div>
            )
          })}
          {CATEGORIES.every(({ key }) => opponent.publicHand[key] === 0) && <p className="muted">No cards in these categories.</p>}
        </section>
      ))}
    </CollapsiblePanel>
  )
}

const cardName = (card: OpaqueHandCard): string =>
  `Face-down card${card.cultureLevel === undefined ? '' : `, level ${card.cultureLevel}`}${card.itemNumber === undefined ? '' : `, item number ${card.itemNumber}`}`

function unitTypeSummary(opponent: OpaquePlayerhand, t: TranslateFn): string {
  const parts = UNIT_TYPE_LABELS.flatMap(({ key, labelKey }) => {
    const count = opponent.unitTypes?.[key] ?? 0
    return count > 0 ? [`${count} ${t(labelKey).toLowerCase()}`] : []
  })
  return parts.length > 0 ? `: ${parts.join(', ')}` : ''
}
