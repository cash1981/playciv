/**
 * "Choose the move to strike in the log": playing Defection, Mass Defection or Wholesale Defection against a move starts
 * this mode, and the log then offers a Strike button on each move of another player this turn, which opens the squares
 * of its route. One small store, like `cancelPick.ts`, so the card and the log panel need no shared parent state.
 */

import { useSyncExternalStore } from 'react'

export interface DefectionPick {
  readonly itemId: string
  readonly name: string
}

let pick: DefectionPick | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function startDefectionPick(next: DefectionPick): void {
  pick = next
  emit()
}

export function stopDefectionPick(): void {
  if (pick === null) return
  pick = null
  emit()
}

/** The current mode without subscribing; for code that is not a component. */
export const getDefectionPick = (): DefectionPick | null => pick

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useDefectionPick(): DefectionPick | null {
  return useSyncExternalStore(subscribe, () => pick, () => pick)
}
