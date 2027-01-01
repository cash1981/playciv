/**
 * A newly gained Great Person is offered on the map (issue #474). Every way of gaining one puts its marker in the
 * player's own area, so a marker there that the page has not seen before is a new one: the squares it may go on are
 * highlighted, and the player either picks one or keeps the marker in their area.
 *
 * A marker is offered once. One already on the board when the page was opened, one moved back from the map (replaced by
 * a building) and one the player put in their area by hand are not offered: those are put back from the Start of turn tab
 * (`GreatPersonReserve`).
 */

import { useEffect, useRef, useState } from 'react'

import { areaAt, boardAreas, mapTop } from '@civ/engine'
import type { BoardPiece, BuildSquare } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import type { Run } from './GameView.js'
import type { MapPicker } from './mapPick.js'

/** Dispatched on `window` with piece ids when the player has put a piece on the board from the palette: those are not offered. */
export const HAND_PLACED_EVENT = 'civ:hand-placed'

export interface PlacingGreatPerson {
  readonly pieceId: string
  readonly label: string
}

interface Args {
  readonly gameId: string
  /** The live view, never a replayed one. */
  readonly view: PlayerView | null
  readonly mapPicker: MapPicker
  /** No replay, request or other square pick is in the way. */
  readonly idle: boolean
  /** A replay or a Build has started: an open offer gives way to it, and the marker stays where it is. */
  readonly interrupted: boolean
  readonly run: Run
}

/** The viewer's own Great Person markers that are still in their player area. */
export function reserveMarkers(view: PlayerView): readonly BoardPiece[] {
  const you = view.you
  if (you === null || view.board?.pieces === undefined) return []
  const areas = boardAreas(view.board, [you, ...view.opponents])
  return view.board.pieces.filter(
    (piece) => piece.category === 'greatperson' && areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId === you.playerId,
  )
}

interface Offer {
  readonly gameId: string
  readonly view: PlayerView
  readonly mapPicker: MapPicker
  readonly marker: BoardPiece
  readonly squares: readonly BuildSquare[]
  readonly run: Run
}

/** Highlights the squares the marker may go on and moves it to the picked one. Backing out leaves it where it is. */
export async function offerOnMap({ gameId, view, mapPicker, marker, squares, run }: Offer): Promise<void> {
  const board = view.board
  const label = marker.label
  const cell = await mapPicker.begin({
    title: `${label} great person`,
    cells: squares,
    describeCell: (picked) => `Place ${label} great person on ${picked.label}${picked.note === undefined ? '' : `. ${picked.note}`}`,
  })
  if (cell === null) return
  if (cell.replaces?.kind === 'wonder' && !window.confirm(`${cell.note ?? 'This destroys a wonder.'} Place it anyway?`)) return
  const x = cell.column * board.squareSize + (board.squareSize - marker.width) / 2
  const y = mapTop(board) + cell.row * board.squareSize + (board.squareSize - marker.height) / 2
  void run(() => api.movePiece(gameId, marker.id, Math.round(x), Math.round(y)))
}

export function useGreatPersonPlacement({ gameId, view, mapPicker, idle, interrupted, run }: Args): PlacingGreatPerson | null {
  const known = useRef<{ readonly key: string; readonly ids: Set<string> } | null>(null)
  const waiting = useRef<string[]>([])
  const [placing, setPlacing] = useState<PlacingGreatPerson | null>(null)

  useEffect(() => {
    const remember = (event: Event): void => {
      if (!(event instanceof CustomEvent) || !Array.isArray(event.detail)) return
      const ids = event.detail as readonly string[]
      for (const id of ids) known.current?.ids.add(id)
      waiting.current = waiting.current.filter((id) => !ids.includes(id))
    }
    window.addEventListener(HAND_PLACED_EVENT, remember)
    return () => window.removeEventListener(HAND_PLACED_EVENT, remember)
  }, [])

  useEffect(() => {
    if (view === null || view.board?.pieces === undefined) return
    const key = `${gameId}/${view.you?.playerId ?? ''}`
    const all = view.board.pieces.filter((piece) => piece.category === 'greatperson').map((piece) => piece.id)
    if (known.current?.key !== key) {
      known.current = { key, ids: new Set(all) }
      waiting.current = []
      return
    }
    for (const piece of reserveMarkers(view)) {
      if (!known.current.ids.has(piece.id)) waiting.current.push(piece.id)
    }
    for (const id of all) known.current.ids.add(id)
  }, [gameId, view])

  useEffect(() => {
    if (view === null || view.you === null || !view.active || !idle || placing !== null) return
    const squares = view.you.greatPersonSquares ?? []
    const reserve = reserveMarkers(view)
    let piece: BoardPiece | undefined
    while (piece === undefined && waiting.current.length > 0) {
      const id = waiting.current.shift()
      piece = reserve.find((candidate) => candidate.id === id)
    }
    // With no city there is nowhere to offer: the marker waits in the area, to be dragged out later
    if (piece === undefined || squares.length === 0) return
    const marker = piece
    setPlacing({ pieceId: marker.id, label: marker.label })
    void offerOnMap({ gameId, view, mapPicker, marker, squares, run }).then(() => setPlacing(null))
  }, [gameId, view, mapPicker, idle, placing, run])

  // The offer opened by itself, so it must not take the taps meant for what the player then started
  useEffect(() => {
    if (interrupted && placing !== null) mapPicker.cancel()
  }, [interrupted, placing, mapPicker])

  // The marker can leave the area while the offer is open (its draw undone, or dragged out by hand): nothing is left to place
  useEffect(() => {
    if (placing === null || view === null || view.board?.pieces === undefined) return
    if (!reserveMarkers(view).some((piece) => piece.id === placing.pieceId)) mapPicker.cancel()
  }, [view, placing, mapPicker])

  return placing
}
