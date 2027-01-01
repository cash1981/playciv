import { useEffect, useRef } from 'react'

import type { PlayerView } from '../lib/api.js'
import { endTurnState } from './EndTurn.js'
import type { Run } from './GameView.js'
import { offerOnMap, reserveMarkers } from './greatPersonPlacement.js'
import { useMapPicker } from './mapPick.js'

/**
 * The reminder in Start of turn: a Great Person whose marker waits in the viewer's player area (pushed off by a building,
 * or never placed) has no effect there, and may be put back on the map now.
 *
 * The pick on the map that the button opens is closed when what it was opened on no longer holds: Start of turn is over
 * or out of sight, a Build has started, or the marker or its squares have changed.
 */
export function GreatPersonReserve({
  gameId,
  view,
  busy,
  readOnly,
  run,
  interrupted = false,
}: {
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
  /** A Build has started: the map belongs to it. */
  readonly interrupted?: boolean
}): React.JSX.Element | null {
  const mapPicker = useMapPicker()
  const turn = endTurnState(view)
  const markers = turn !== null && turn.kind === 'open' && turn.phase === 'SOT' ? reserveMarkers(view) : []
  const squares = view.you?.greatPersonSquares ?? []
  const squaresKey = squares.map((square) => `${square.column},${square.row},${square.replaces?.kind ?? ''}`).join(' ')

  // The pick this component has open, so that it never closes another's
  const picking = useRef<{ readonly markerId: string; readonly squaresKey: string } | null>(null)
  const picker = useRef(mapPicker)
  picker.current = mapPicker
  useEffect(() => {
    const pick = picking.current
    if (pick === null) return
    if (!interrupted && !readOnly && pick.squaresKey === squaresKey && markers.some((marker) => marker.id === pick.markerId)) return
    picking.current = null
    picker.current?.cancel()
  })
  useEffect(
    () => () => {
      if (picking.current !== null) picker.current?.cancel()
      picking.current = null
    },
    [],
  )

  if (markers.length === 0) return null

  return (
    <section className="phase-group" aria-label="Great people in your player area">
      <h3 className="phase-group-title">Great people in your player area</h3>
      <p>
        {squares.length === 0
          ? 'A great person has no effect there, and none of your cities has a square for one now.'
          : 'A great person has no effect there. You may put one back on the map now, in Start of turn.'}
      </p>
      {interrupted && squares.length > 0 && <p>Finish or cancel your build first.</p>}
      {squares.length > 0 && (
        <div className="row">
          {markers.map((marker) => (
            <button
              key={marker.id}
              type="button"
              className="small"
              disabled={busy || readOnly || interrupted || mapPicker === null}
              onClick={() => {
                if (mapPicker === null) return
                const mine = { markerId: marker.id, squaresKey }
                picking.current = mine
                void offerOnMap({ gameId, view, mapPicker, marker, squares, run }).finally(() => {
                  if (picking.current === mine) picking.current = null
                })
              }}
            >
              Place {marker.label} on the map
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
