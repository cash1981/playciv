/**
 * A social policy is revealed when it is chosen: no phase is ended, and setup is neither finished nor passed, while one is
 * face down. The page asks before it sends the press, and reveals for the player when they say yes.
 */

import { unrevealedPolicies } from '@civ/engine'
import type { PlayerView } from '@civ/engine'

import { api } from './api.js'

/**
 * The viewer's face-down policies to reveal before they `doing` (say "end your turn"): none when there are none, `null` when
 * they are asked and say no.
 */
export function askToReveal(view: PlayerView, doing: string): readonly string[] | null {
  const hidden = view.you === null ? [] : unrevealedPolicies(view.you)
  if (hidden.length === 0) return hidden
  const names = hidden.join(' and ')
  return window.confirm(`You have not revealed your social policy ${names}. You have to reveal it before you can ${doing}.\n\nOK reveals it for you and goes on.`)
    ? hidden
    : null
}

/** Reveals them one by one and returns the view after the last, or `undefined` when there was none. */
export async function revealPolicies(gameId: string, names: readonly string[]): Promise<PlayerView | undefined> {
  let view: PlayerView | undefined
  for (const name of names) view = await api.revealSocialPolicy(gameId, name)
  return view
}
