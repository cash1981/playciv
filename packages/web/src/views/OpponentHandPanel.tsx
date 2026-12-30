import type { GreatPersonMarkerType, OpaqueHandCard, OpaquePlayerhand, PublicHandCounts, UnitType } from '@civ/engine'

import { useT } from '../i18n/index.js'
import type { PlainMessageKey, TranslateFn } from '../i18n/index.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'

interface Props {
  readonly opponents: readonly OpaquePlayerhand[]
}

interface TypeMeta<T extends string> {
  readonly key: T
  readonly image: string
}

const UNIT_TYPES: readonly (TypeMeta<UnitType> & { readonly labelKey: PlainMessageKey })[] = [
  { key: 'infantry', labelKey: 'Game.Term.Infantry', image: '/status-icons/infantry.png' },
  { key: 'artillery', labelKey: 'Game.Term.Artillery', image: '/status-icons/artillery.png' },
  { key: 'mounted', labelKey: 'Game.Term.Mounted', image: '/status-icons/mounted.png' },
  { key: 'aircraft', labelKey: 'Game.Term.Aircraft', image: '/status-icons/aircraft.png' },
]

const UNIT_TYPE_INFO = new Map(UNIT_TYPES.map((entry, index) => [entry.key, { ...entry, order: index }]))

const GREAT_PERSON_TYPES: readonly (TypeMeta<GreatPersonMarkerType> & { readonly label: string })[] = [
  { key: 'artist', label: 'Artist or Thinker', image: '/board/great%20people/artist.png' },
  { key: 'builder', label: 'Builder or Inventor', image: '/board/great%20people/builder.png' },
  { key: 'general', label: 'General', image: '/board/great%20people/general.png' },
  { key: 'humanitarian', label: 'Humanitarian', image: '/board/great%20people/humanitarian.png' },
  { key: 'merchant', label: 'Merchant or Explorer', image: '/board/great%20people/merchant.png' },
  { key: 'scientist', label: 'Scientist', image: '/board/great%20people/scientist.png' },
]

const GREAT_PERSON_TYPE_INFO = new Map(GREAT_PERSON_TYPES.map((entry, index) => [entry.key, { ...entry, order: index }]))

const HUT_IMAGE = '/board/resources/hut.png'
const VILLAGE_IMAGE = '/board/resources/village.png'
const GREAT_PERSON_BACK_IMAGE = '/items/greatperson_back.jpg'

const CULTURE_LEVEL_IMAGES: Readonly<Record<1 | 2 | 3, string>> = {
  1: '/items/culture1_back.png',
  2: '/items/culture2_back.png',
  3: '/items/culture3_back.png',
}

type SectionKey = 'cultureCards' | 'hutsAndVillages' | 'greatPersons' | 'units'

const SECTIONS: readonly {
  readonly key: SectionKey
  readonly labelKey: PlainMessageKey
  readonly categories: readonly (keyof PublicHandCounts)[]
}[] = [
  { key: 'cultureCards', labelKey: 'Game.Term.CultureCards', categories: ['cultureCards'] },
  { key: 'hutsAndVillages', labelKey: 'Game.Term.HutsAndVillages', categories: ['huts', 'villages'] },
  { key: 'greatPersons', labelKey: 'Game.Term.GreatPeople', categories: ['greatPersons'] },
  { key: 'units', labelKey: 'Game.Term.Units', categories: ['units'] },
]

function isRevealedGreatPerson(
  card: OpaqueHandCard,
): card is OpaqueHandCard & { readonly category: 'greatPersons'; readonly revealedName: string } {
  return card.category === 'greatPersons' && card.revealedName !== undefined
}

const isSafeItemImage = (file: string): boolean =>
  file !== '' && !file.includes('/') && !file.includes('\\') && !file.includes('..')

function compareOptionalNumber(a: number | undefined, b: number | undefined): number {
  if (a === b) return 0
  if (a === undefined) return 1
  if (b === undefined) return -1
  return a - b
}

export function OpponentHandPanel({ opponents }: Props): React.JSX.Element {
  const t = useT()
  return (
    <CollapsiblePanel id="opponent-hands" title={t('Game.Panel.OtherPlayersHands')}>
      {opponents.map((opponent) => (
        <section className="opponent-hand" key={opponent.playerId} aria-label={`${opponent.username}'s hand`}>
          <h3>{opponent.username}</h3>
          {SECTIONS.map(({ key, labelKey, categories }) => {
            const count = categories.reduce((sum, category) => sum + opponent.publicHand[category], 0)
            if (count === 0) return null
            // A server older than this page sends counts only: show generic artwork where the category alone determines it
            const rawCards = opponent.handCards === undefined
              ? categories.flatMap((category) =>
                  Array.from({ length: opponent.publicHand[category] }, (): OpaqueHandCard => ({ category })),
                )
              : opponent.handCards.filter((card) => categories.includes(card.category))
            const cards = displayCardsFor(key, rawCards)
            const label = t(labelKey)
            return (
              <div className="opponent-hand-category" key={key}>
                <h4>{label} ({count}){key === 'units' && unitTypeSummary(opponent, t)}</h4>
                <ul className="opponent-hand-cards" aria-label={label}>
                  {cards.map((card, index) => {
                    const art = cardImage(card)
                    const name = cardName(card, t)
                    const title = cardTitle(card, name)
                    const revealed = isRevealedGreatPerson(card)
                    if (art !== null) {
                      return (
                        <li
                          className={`opponent-hand-card opponent-hand-card--image${art.cardBack ? ' opponent-hand-card--cover' : ''}${revealed ? ' opponent-hand-card--revealed' : ''}`}
                          key={card.itemNumber ?? index}
                          aria-label={name}
                          title={title}
                        >
                          <span className="opponent-hand-art" aria-hidden="true">
                            <img
                              key={art.src}
                              src={art.src}
                              alt=""
                              onError={(event) => {
                                event.currentTarget.style.display = 'none'
                              }}
                            />
                          </span>
                          {revealed && <span className="opponent-hand-label opponent-hand-name" aria-hidden="true">{card.revealedName}</span>}
                          {card.cultureLevel !== undefined && <span className="opponent-hand-label" aria-hidden="true">Level {card.cultureLevel}</span>}
                          {card.itemNumber !== undefined && <span className="opponent-hand-label" aria-hidden="true">#{card.itemNumber}</span>}
                        </li>
                      )
                    }
                    return (
                      <li className="opponent-hand-card" key={card.itemNumber ?? index} aria-label={name} title={title}>
                        {card.cultureLevel !== undefined && <span aria-hidden="true">Level {card.cultureLevel}</span>}
                        {card.itemNumber !== undefined && <span aria-hidden="true">#{card.itemNumber}</span>}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
          {SECTIONS.every(({ categories }) => categories.every((category) => opponent.publicHand[category] === 0)) && <p className="muted">No cards in these categories.</p>}
        </section>
      ))}
    </CollapsiblePanel>
  )
}

interface CardArt {
  readonly src: string
  readonly cardBack?: true
}

function cardImage(card: OpaqueHandCard): CardArt | null {
  switch (card.category) {
    case 'huts':
      return { src: HUT_IMAGE }
    case 'villages':
      return { src: VILLAGE_IMAGE }
    case 'units': {
      const info = card.unitType === undefined ? undefined : UNIT_TYPE_INFO.get(card.unitType)
      return info === undefined ? null : { src: info.image }
    }
    case 'greatPersons': {
      if (isRevealedGreatPerson(card) && card.revealedImage !== undefined && isSafeItemImage(card.revealedImage)) {
        return { src: `/items/${encodeURIComponent(card.revealedImage)}` }
      }
      const info = card.greatPersonType === undefined ? undefined : GREAT_PERSON_TYPE_INFO.get(card.greatPersonType)
      return info === undefined
        ? { src: GREAT_PERSON_BACK_IMAGE, cardBack: true }
        : { src: info.image }
    }
    case 'cultureCards': {
      const src = card.cultureLevel === undefined ? undefined : CULTURE_LEVEL_IMAGES[card.cultureLevel]
      return src === undefined ? null : { src }
    }
  }
}

function displayCardsFor(section: SectionKey, cards: readonly OpaqueHandCard[]): readonly OpaqueHandCard[] {
  switch (section) {
    case 'cultureCards':
      return [...cards].sort((a, b) =>
        compareOptionalNumber(a.cultureLevel, b.cultureLevel)
        || compareOptionalNumber(a.itemNumber, b.itemNumber),
      )
    case 'hutsAndVillages':
      return [...cards].sort((a, b) =>
        (a.category === 'huts' ? 0 : 1) - (b.category === 'huts' ? 0 : 1)
        || compareOptionalNumber(a.itemNumber, b.itemNumber),
      )
    case 'units':
      return [...cards].sort((a, b) =>
        compareOptionalNumber(
          a.unitType === undefined ? undefined : UNIT_TYPE_INFO.get(a.unitType)?.order,
          b.unitType === undefined ? undefined : UNIT_TYPE_INFO.get(b.unitType)?.order,
        ) || compareOptionalNumber(a.itemNumber, b.itemNumber),
      )
    case 'greatPersons':
      return [...cards].sort((a, b) =>
        compareOptionalNumber(
          a.greatPersonType === undefined ? undefined : GREAT_PERSON_TYPE_INFO.get(a.greatPersonType)?.order,
          b.greatPersonType === undefined ? undefined : GREAT_PERSON_TYPE_INFO.get(b.greatPersonType)?.order,
        )
        || (isRevealedGreatPerson(a) ? 0 : 1) - (isRevealedGreatPerson(b) ? 0 : 1)
        || compareOptionalNumber(a.itemNumber, b.itemNumber),
      )
  }
}

function cardName(card: OpaqueHandCard, t: TranslateFn): string {
  const numberSuffix = card.itemNumber === undefined ? '' : `, item number ${card.itemNumber}`
  switch (card.category) {
    case 'huts':
      return `Face-down hut token${numberSuffix}`
    case 'villages':
      return `Face-down village token${numberSuffix}`
    case 'units': {
      const info = card.unitType === undefined ? undefined : UNIT_TYPE_INFO.get(card.unitType)
      return info === undefined
        ? `Face-down card${numberSuffix}`
        : `Face-down ${t(info.labelKey).toLowerCase()} card${numberSuffix}`
    }
    case 'greatPersons': {
      const info = card.greatPersonType === undefined ? undefined : GREAT_PERSON_TYPE_INFO.get(card.greatPersonType)
      if (isRevealedGreatPerson(card)) {
        return `${card.revealedName}${info === undefined ? '' : `, ${info.label}`}${numberSuffix}`
      }
      return info === undefined
        ? `Face-down Great Person card${numberSuffix}`
        : `Face-down ${info.label} Great Person card${numberSuffix}`
    }
    case 'cultureCards':
      return `Face-down card${card.cultureLevel === undefined ? '' : `, level ${card.cultureLevel}`}${numberSuffix}`
  }
}

const cardTitle = (card: OpaqueHandCard, name: string): string =>
  isRevealedGreatPerson(card) && card.revealedDescription !== undefined
    ? `${name} — ${card.revealedDescription}`
    : name

function unitTypeSummary(opponent: OpaquePlayerhand, t: TranslateFn): string {
  const parts = UNIT_TYPES.flatMap(({ key, labelKey }) => {
    const count = opponent.unitTypes?.[key] ?? 0
    return count > 0 ? [`${count} ${t(labelKey).toLowerCase()}`] : []
  })
  return parts.length > 0 ? `: ${parts.join(', ')}` : ''
}
