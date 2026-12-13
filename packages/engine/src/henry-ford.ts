/**
 * Henry Ford's +1 travel speed, kept in the Movement stat (human): while his card is faceup in a player's hand, the typed
 * Movement carries his point, exactly as it carries Spain's +1 and Natural Religion's. `travelSpeedOf` adds nothing for him.
 *
 * `reconcileHenryFordMovement` compares two states and moves the base of the typed Movement by one for every player whose
 * faceup card appeared or went (the stat's `henryFordInMovement` marks that his point is in it, so only a point that was
 * written is taken off, and a save from before this has nothing taken off) (revealed, discarded, put back by an undo, killed). It reads the difference rather than
 * hooking each action, so every way a card can come and go is covered. A blockade does not take the point off: the stat only
 * follows the card.
 */

import { appendPublicLog } from './log.js'
import type { GameState, Playerhand } from './state.js'
import { withPlayer } from './state.js'

const HENRY_FORD = 'Henry Ford'

/** Whether the player holds a faceup Henry Ford card. */
export function holdsHenryFord(player: Pick<Playerhand, 'items'>): boolean {
  return player.items.some((item) => item.kind === 'greatperson' && item.name === HENRY_FORD && !item.hidden)
}

/** The Movement with one point more or less on its first term (`3+1` becomes `4+1`), or `null` when it has no number to change. */
function shiftBase(mvmt: string, by: 1 | -1): string | null {
  const [first = '', ...rest] = mvmt.split('+')
  const base = Number(first)
  if (first.trim() === '' || !Number.isFinite(base)) return null
  return [String(Math.max(0, base + by)), ...rest].join('+')
}

/** The state with Movement brought in line with each player's faceup Henry Ford, given the state before the action. */
export function reconcileHenryFordMovement(before: GameState, after: GameState): GameState {
  if (before === after) return after
  let next = after
  for (const player of after.players) {
    const earlier = before.players.find((candidate) => candidate.playerId === player.playerId)
    if (earlier === undefined) continue
    const had = holdsHenryFord(earlier)
    const has = holdsHenryFord(player)
    if (had === has) continue
    if (has && player.stats.henryFordInMovement === true) continue
    // A save from before the point was written: the player typed it or not, so there is nothing known to take off
    if (!has && player.stats.henryFordInMovement !== true) continue
    const shifted = shiftBase(player.stats.mvmt, has ? 1 : -1)
    if (shifted === null) continue
    const { henryFordInMovement: _written, ...rest } = player.stats
    next = withPlayer(next, { ...player, stats: has ? { ...rest, mvmt: shifted, henryFordInMovement: true } : { ...rest, mvmt: shifted } })
    next = appendPublicLog(
      next,
      player.username,
      player.playerId,
      has
        ? `gets +1 travel speed from Henry Ford (movement ${shifted})`
        : `loses +1 travel speed as Henry Ford is gone (movement ${shifted})`,
    )
  }
  return next
}
