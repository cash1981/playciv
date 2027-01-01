/** Who was signed in the last time the server said so, for a start without a connection. It gives no access to anything. */

import type { PlayerDto } from './api.js'

const KEY = 'civ.player'

export function rememberPlayer(player: PlayerDto | null): void {
  try {
    if (player === null) window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, JSON.stringify(player))
  } catch {
    // Storage that is turned off: an offline start then shows nobody signed in
  }
}

export function rememberedPlayer(): PlayerDto | null {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as PlayerDto | null
  } catch {
    return null
  }
}
