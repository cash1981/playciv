/**
 * Every wonder in the game, one tab per era, opened from the site menu. The
 * catalogue is the printed list combined with the engine's corrected cost and
 * discount table (`WONDER_DATA`), identical for every game, so this takes no
 * game state.
 */

import { useState } from 'react'
import type { RefObject } from 'react'

import {
  WONDER_ERAS,
  WONDER_REFERENCE,
  wonderAssetId,
  wonderDataOf,
} from '@civ/engine'
import type { WonderEra } from '@civ/engine'

import { useT } from '../i18n/index.js'
import { ReferenceCard } from './ReferenceCard.js'
import { ReferenceDialog } from './ReferenceDialog.js'
import { Tabs } from './Tabs.js'

interface Props {
  readonly onClose: () => void
  readonly returnFocusTo?: RefObject<HTMLElement | null>
}

export function WondersDialog({ onClose, returnFocusTo }: Props): React.JSX.Element {
  const t = useT()
  const [active, setActive] = useState<WonderEra>(WONDER_ERAS[0] ?? 'Ancient')
  const wonders = WONDER_REFERENCE.filter((wonder) => wonder.type === active)

  return (
    <ReferenceDialog
      titleId="wonders-title"
      title={t('Game.Panel.Wonders')}
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
    >
      <Tabs
        tabs={WONDER_ERAS.map((era) => ({ key: era, label: era }))}
        active={active}
        onSelect={setActive}
      />
      <div className="reference-card-grid">
        {wonders.map((wonder) => {
          const data = wonderDataOf(wonderAssetId(wonder.name))
          const lines = (wonder.description ?? '')
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== '')
          return (
            <ReferenceCard key={wonder.name} name={wonder.name} image={null} imageAlt="">
              {data !== undefined && (
                <p className="muted">
                  Cost: {data.cost} hammers
                  {data.discount === undefined ? '' : ` (${data.discount.cost} with ${data.discount.tech})`}
                </p>
              )}
              {lines.map((line, index) => (
                <p key={index}>{line}</p>
              ))}
            </ReferenceCard>
          )
        })}
      </div>
    </ReferenceDialog>
  )
}
