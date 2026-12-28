/**
 * Every unique culture event card across stages I–III, one tab per stage, opened
 * from the site menu. The catalogue is the printed list with full-deck copy
 * counts, identical for every game, so this takes no game state and cannot
 * show anyone's hand.
 */

import { useState } from 'react'
import type { RefObject } from 'react'

import { CULTURE_EVENT_REFERENCE } from '@civ/engine'
import type { CultureEventReference, CultureEventStage } from '@civ/engine'

import { useT } from '../i18n/index.js'
import type { PlainMessageKey } from '../i18n/index.js'
import { ReferenceCard } from './ReferenceCard.js'
import { ReferenceDialog } from './ReferenceDialog.js'
import { Tabs } from './Tabs.js'

interface Props {
  readonly onClose: () => void
  readonly returnFocusTo?: RefObject<HTMLElement | null>
}

type StageKey = '1' | '2' | '3'

const STAGES: readonly { readonly key: StageKey; readonly stage: CultureEventStage; readonly labelKey: PlainMessageKey }[] = [
  { key: '1', stage: 1, labelKey: 'Game.Term.CultureI' },
  { key: '2', stage: 2, labelKey: 'Game.Term.CultureII' },
  { key: '3', stage: 3, labelKey: 'Game.Term.CultureIII' },
]

function cardsForStage(stage: CultureEventStage): readonly CultureEventReference[] {
  return CULTURE_EVENT_REFERENCE.filter((card) => card.stage === stage)
}

export function CultureCardsDialog({ onClose, returnFocusTo }: Props): React.JSX.Element {
  const t = useT()
  const [active, setActive] = useState<StageKey>('1')
  const stage = STAGES.find((candidate) => candidate.key === active)?.stage ?? 1
  const cards = cardsForStage(stage)
  const totalInDeck = cards.reduce((sum, card) => sum + card.count, 0)

  return (
    <ReferenceDialog
      titleId="culture-cards-title"
      title={t('Game.Term.CultureCards')}
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
    >
      <Tabs
        tabs={STAGES.map(({ key, labelKey }) => ({ key, label: t(labelKey) }))}
        active={active}
        onSelect={setActive}
      />
      <p className="muted">
        {totalInDeck} cards in deck ({cards.length} unique)
      </p>
      <div className="reference-card-grid">
        {cards.map((card) => (
          <ReferenceCard key={card.name} name={card.name} image={null} imageAlt="">
            <p className="muted">
              {card.count === 1 ? '1 copy in deck' : `${card.count} copies in deck`}
            </p>
            <p>{card.description}</p>
          </ReferenceCard>
        ))}
      </div>
    </ReferenceDialog>
  )
}
