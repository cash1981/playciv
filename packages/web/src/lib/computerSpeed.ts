/** How fast the computer plays in front of the person (issue #512). The choice is kept in this browser. */

import { useSyncExternalStore } from 'react'

export const COMPUTER_SPEEDS = [
  { id: 'very-slow', label: 'Very slow', pauseMs: 4000, toastMs: 10000 },
  { id: 'slow', label: 'Slow', pauseMs: 2500, toastMs: 7000 },
  { id: 'normal', label: 'Normal', pauseMs: 1500, toastMs: 5000 },
  { id: 'fast', label: 'Fast', pauseMs: 900, toastMs: 3000 },
  // Only the short pause there always was, and nothing is shown
  { id: 'instant', label: 'Instant', pauseMs: 500, toastMs: 0 },
] as const

export type ComputerSpeed = (typeof COMPUTER_SPEEDS)[number]

const KEY = 'playciv.computerSpeed'
const listeners = new Set<() => void>()

export function computerSpeed(): ComputerSpeed {
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem(KEY)
  } catch {
    // Storage that is turned off: the normal speed
  }
  return COMPUTER_SPEEDS.find((speed) => speed.id === stored) ?? COMPUTER_SPEEDS[2]
}

export function setComputerSpeed(id: string): void {
  try {
    window.localStorage.setItem(KEY, id)
  } catch {
    return
  }
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const useComputerSpeed = (): ComputerSpeed => useSyncExternalStore(subscribe, computerSpeed, computerSpeed)
