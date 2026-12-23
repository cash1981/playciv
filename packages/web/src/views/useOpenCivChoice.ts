import { useEffect, useRef } from 'react'

import type { PlayerView } from '../lib/api.js'
import { goToHandItem } from './PhaseSummary.js'

/**
 * A player who has civ cards to choose from is taken to them: the hand is opened and scrolled to the first one. The game
 * deals the cards when it starts, far below the board on a phone. Once for each game that is opened, so a player who
 * scrolls away to look at the map is left there.
 */
export function useOpenCivChoice(gameId: string, view: PlayerView | null, enabled: boolean): void {
  const done = useRef<string | null>(null)
  const you = view?.you
  const card = view?.active === true && you != null && you.civilization == null
    ? (you.items ?? []).find((item) => item.kind === 'civ')?.id
    : undefined

  useEffect(() => {
    if (!enabled || card === undefined || done.current === gameId) return
    done.current = gameId
    goToHandItem(card)
  }, [enabled, card, gameId])
}
