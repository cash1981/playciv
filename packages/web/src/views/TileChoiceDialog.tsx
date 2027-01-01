import { useState } from 'react'
import { findBoardAsset } from '@civ/engine'
import type { TileOffer } from '@civ/engine'
import { useT } from '../i18n/index.js'
import { ChoiceDialog } from './ChoiceDialog.js'
import './TileChoiceDialog.css'

interface Props {
  readonly offer: TileOffer['preview']
  readonly busy: boolean
  readonly onChoose: (offerId: number, index: number) => void
}

export function TileChoiceDialog({ offer, busy, onChoose }: Props): React.JSX.Element {
  const t = useT()
  const [picked, setPicked] = useState<number | null>(null)
  const [open, setOpen] = useState(true)
  if (!open) return (
    <button type="button" className="primary" onClick={() => setOpen(true)}>Resume tile choice · {offer.square}</button>
  )
  return (
    <ChoiceDialog title={`Explore · ${offer.square}`} okLabel="Place tile" cancelLabel={t('General.Button.Close')} okDisabled={picked === null || busy}
      onOk={() => { if (picked !== null && !busy) onChoose(offer.offerId, picked) }} onCancel={() => setOpen(false)}>
      <p>Choose one tile for {offer.square}. Only you see these options. The other goes back into the shuffled deck.</p>
      <div className="tile-choice-pair">
        {offer.assets.map((id, index) => {
          const tile = findBoardAsset(id)
          return (
            <button key={id} type="button" disabled={busy} aria-pressed={picked === index} onClick={() => setPicked(index)}>
              <img src={`/board/${tile?.path}`} style={{ transform: `rotate(${offer.rotation}deg)` }} alt="" />
              {tile?.label ?? id}
            </button>
          )
        })}
      </div>
      <p className="muted">Costs 1 movement, from one figure of a group. Closing this preview keeps the same two tiles and target.</p>
    </ChoiceDialog>
  )
}
