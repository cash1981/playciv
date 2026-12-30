/**
 * Every unique hut token, village token, and city-state tile, one tab per
 * pool, opened from the site menu. The catalogue is the static printed list
 * with full-deck copy counts, identical for every game, so this takes no game
 * state and cannot reveal hidden markers.
 */

import { useState } from 'react'
import type { RefObject } from 'react'

import { CITY_STATE_REFERENCE, HUT_REFERENCE, VILLAGE_REFERENCE } from '@civ/engine'
import type { HutVillageReference } from '@civ/engine'

import { ReferenceCard } from './ReferenceCard.js'
import { ReferenceDialog } from './ReferenceDialog.js'
import { Tabs } from './Tabs.js'

interface Props {
  readonly onClose: () => void
  readonly returnFocusTo?: RefObject<HTMLElement | null>
}

type TabKey = 'huts' | 'villages' | 'city-states'

const TABS: readonly { readonly key: TabKey; readonly label: string }[] = [
  { key: 'huts', label: 'Huts' },
  { key: 'villages', label: 'Villages' },
  { key: 'city-states', label: 'City-states' },
]

function totalCopies(tokens: readonly HutVillageReference[]): number {
  return tokens.reduce((sum, token) => sum + token.count, 0)
}

const HUT_TOTAL = totalCopies(HUT_REFERENCE)
const VILLAGE_TOTAL = totalCopies(VILLAGE_REFERENCE)

function TokenGrid({ tokens }: { readonly tokens: readonly HutVillageReference[] }): React.JSX.Element {
  return (
    <div className="reference-card-grid">
      {tokens.map((token) => (
        <ReferenceCard
          key={token.name}
          name={token.name}
          image={`/items/${token.image}`}
          imageAlt=""
          imageSize="token"
        >
          <p className="muted">
            {token.count === 1 ? '1 copy in deck' : `${token.count} copies in deck`}
          </p>
          <p>{token.description}</p>
        </ReferenceCard>
      ))}
    </div>
  )
}

export function HutsVillagesDialog({ onClose, returnFocusTo }: Props): React.JSX.Element {
  const [active, setActive] = useState<TabKey>('huts')

  return (
    <ReferenceDialog
      titleId="huts-villages-title"
      title="Huts & villages"
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
    >
      <Tabs tabs={TABS} active={active} onSelect={setActive} />
      {active === 'huts' && (
        <>
          <p className="muted">
            {HUT_TOTAL} tokens in deck ({HUT_REFERENCE.length} unique). Explored peacefully by an army (scouts cannot enter).
          </p>
          <TokenGrid tokens={HUT_REFERENCE} />
        </>
      )}
      {active === 'villages' && (
        <>
          <p className="muted">
            {VILLAGE_TOTAL} tokens in deck ({VILLAGE_REFERENCE.length} unique). Defended by 3 rank I barbarian units (1 artillery, 1 infantry, 1 mounted).
          </p>
          <TokenGrid tokens={VILLAGE_REFERENCE} />
        </>
      )}
      {active === 'city-states' && (
        <>
          <p className="muted">
            {CITY_STATE_REFERENCE.length} tiles in deck. Control with a figure on its square — counts as your capital&apos;s outskirts, lets your capital place built figures there, and gives a garrisoned army a +4 combat bonus when defending. Building a city on top destroys it for 3 culture; cities cannot be built adjacent to a city-state (unless the house rule is enabled).
          </p>
          <div className="reference-card-grid">
            {CITY_STATE_REFERENCE.map((cs) => (
              <ReferenceCard
                key={cs.image}
                name={cs.name}
                image={`/items/${cs.image}`}
                imageAlt=""
                imageSize="token"
              />
            ))}
          </div>
        </>
      )}
    </ReferenceDialog>
  )
}
