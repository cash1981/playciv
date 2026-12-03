import { useEffect, useRef } from 'react'

import type { PlayerView } from '../lib/api.js'

/** How long, once the page is idle, the button may still appear (the phase tab renders after the view refresh). */
const WAIT_MS = 4000

/** How often a missing button is looked for again: a tab switch re-renders only the tabs, not the page that runs the hook. */
const RETRY_MS = 250

/** The attribute the Agriculture button carries, so the reveal can press it as the player would. */
export const AUTO_OPEN_ATTRIBUTE = 'data-auto-open'

export interface AgricultureAutoOpenState {
  /** False while a past revision is shown: it says nothing about the live game. */
  readonly enabled: boolean
  /** True while a request is on its way: the buttons are disabled until it is done, so the press waits. */
  readonly busy: boolean
  /** True while a map pick (a card's or a Build) is open: the press would cancel it, so it is dropped. */
  readonly picking: boolean
}

const agricultureRevealed = (view: PlayerView | null): boolean =>
  (view?.you?.techsChosen ?? []).some((tech) => tech.name === 'Agriculture' && !tech.hidden)

/**
 * Revealing Agriculture opens the capital's side pick on the map at once, as if the "Grow your capital into a metropolis"
 * button had been pressed (the board scrolls to the map when a pick opens). The button and its box stay, so a player who
 * closes the browser before choosing still sees what is left to do.
 *
 * Only a reveal seen here counts: the first view of a game (also after switching games), a reload and a replayed revision
 * open nothing. A reveal made with the Reveal button lands while the page is busy, so the press waits for it to be idle.
 * The press is the button's own, so a disabled button (not ready, read-only) or a capital with no legal side behaves as when
 * the player presses it: nothing opens, and the button names the reason.
 */
export function useAgricultureAutoOpen(gameId: string, view: PlayerView | null, state: AgricultureAutoOpenState): void {
  const { enabled, busy, picking } = state
  const seen = useRef<{ readonly gameId: string; readonly revealed: boolean } | null>(null)
  // Set by a reveal; the deadline starts when the page is idle, so a slow request does not use the wait up
  const pending = useRef<{ deadline: number | null } | null>(null)
  const revealed = agricultureRevealed(view)
  const loaded = view !== null

  useEffect(() => {
    if (!loaded) {
      // The next view is another game's, or the first of this one: it has no earlier state to compare with
      seen.current = null
      pending.current = null
      return undefined
    }
    if (!enabled) {
      // A past revision is shown. The first live view after it is a new baseline, so a reveal that happened meanwhile
      // (and arrives with the return to live) is not pressed.
      seen.current = null
      pending.current = null
      return undefined
    }
    const before = seen.current
    seen.current = { gameId, revealed }
    if (before === null || before.gameId !== gameId) {
      pending.current = null
      return undefined
    }
    if (!before.revealed && revealed) pending.current = { deadline: null }
    const waiting = pending.current
    if (waiting === null) return undefined
    if (!revealed || picking) {
      pending.current = null
      return undefined
    }
    if (busy) return undefined
    waiting.deadline ??= Date.now() + WAIT_MS
    const deadline = waiting.deadline
    let timer: ReturnType<typeof setTimeout> | undefined
    // Looks for the button now and, while it is not in the page (another phase tab is open), again a little later until the
    // wait is over. Any render runs this effect again and clears the timer, so the values read here are the current ones.
    const look = (): void => {
      if (pending.current === null) return
      // Too late: the press belongs to the reveal, not to whatever the player does a minute later
      if (Date.now() > deadline) {
        pending.current = null
        return
      }
      const button = document.querySelector<HTMLButtonElement>(`button[${AUTO_OPEN_ATTRIBUTE}="agriculture"]`)
      if (button === null) {
        timer = setTimeout(look, RETRY_MS)
        return
      }
      pending.current = null
      if (!button.disabled) button.click()
    }
    look()
    return () => clearTimeout(timer)
  })
}
