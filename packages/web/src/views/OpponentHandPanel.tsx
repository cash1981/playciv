import type { OpaqueHandCard, OpaquePlayerhand, PublicHandCounts } from '@civ/engine'

import { CollapsiblePanel } from './CollapsiblePanel.js'

interface Props {
  readonly opponents: readonly OpaquePlayerhand[]
}

const UNIT_TYPE_LABELS: readonly { readonly key: 'infantry' | 'artillery' | 'mounted' | 'aircraft'; readonly label: string }[] = [
  { key: 'infantry', label: 'Infantry' },
  { key: 'artillery', label: 'Artillery' },
  { key: 'mounted', label: 'Mounted' },
  { key: 'aircraft', label: 'Aircraft' },
]

const CATEGORIES: readonly { readonly key: keyof PublicHandCounts; readonly label: string }[] = [
  { key: 'cultureCards', label: 'Culture cards' },
  { key: 'huts', label: 'Huts' },
  { key: 'villages', label: 'Villages' },
  { key: 'greatPersons', label: 'Great people' },
  { key: 'units', label: 'Units' },
]

export function OpponentHandPanel({ opponents }: Props): React.JSX.Element {
  return (
    <CollapsiblePanel id="opponent-hands" title="Other players' hands">
      {opponents.map((opponent) => (
        <section className="opponent-hand" key={opponent.playerId} aria-label={`${opponent.username}'s hand`}>
          <h3>{opponent.username}</h3>
          {CATEGORIES.map(({ key, label }) => {
            const count = opponent.publicHand[key]
            if (count === 0) return null
            return (
              <div className="opponent-hand-category" key={key}>
                <h4>{label} ({count}){key === 'units' && unitTypeSummary(opponent)}</h4>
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

function unitTypeSummary(opponent: OpaquePlayerhand): string {
  const parts = UNIT_TYPE_LABELS.flatMap(({ key, label }) => {
    const count = opponent.unitTypes?.[key] ?? 0
    return count > 0 ? [`${count} ${label.toLowerCase()}`] : []
  })
  return parts.length > 0 ? `: ${parts.join(', ')}` : ''
}
