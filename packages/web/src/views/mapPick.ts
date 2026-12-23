/**
 * A small bridge between a card form and the board's square picker.
 *
 * A card that needs map squares opens the board picker with `begin` and awaits
 * the picked square (or `null` when cancelled). The provider lives in
 * `GameView`, which owns the board; the card form stays where it is in the hand
 * or the phase tab.
 */

import { createContext, useContext } from 'react'

import type { Cell } from '@civ/engine'

import type { PickableSquare } from './BoardView.js'

export interface MapPickRequest {
  /** What the cells are for, used by the fallback button names. */
  readonly title: string
  readonly cells: readonly PickableSquare[]
  /** A sentence for one cell's button, in place of the Build picker's "Place …" text. */
  readonly describeCell?: (cell: PickableSquare) => string
  /** What an earlier step of the same choice already put down, drawn on the map while this one is picked. */
  readonly placed?: PlacedPreview
}

/** Squares something is about to take, outlined together under one name. */
export interface PlacedPreview {
  readonly label: string
  readonly cells: readonly Cell[]
}

/** A route a card move would take, drawn on the map like a travel preview: the squares entered and the waypoints among them. */
export interface CardRoutePreview {
  readonly route: readonly Cell[]
  readonly via: readonly Cell[]
}

export interface MapPicker {
  /** Resolves with the picked square, or `null` when the player cancels. */
  readonly begin: (request: MapPickRequest) => Promise<PickableSquare | null>
  /** Cancel an open pick, resolving it with `null`; does nothing when none is open. */
  readonly cancel: () => void
  /**
   * Draws the route of a card move on the map, numbered as a travel route; `null` clears it. Optional: a picker
   * without it (a test double) just shows no route.
   */
  readonly showRoute?: (preview: CardRoutePreview | null) => void
}

export const MapPickerContext = createContext<MapPicker | null>(null)

export const useMapPicker = (): MapPicker | null => useContext(MapPickerContext)
