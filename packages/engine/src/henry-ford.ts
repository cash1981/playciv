/**
 * Henry Ford's +1 travel speed, kept in the Movement stat (human): while his card is faceup in a player's hand and his type
 * is not blockaded (an enemy figure standing on every Builder or Inventor token, FAQ 2.0), the typed Movement carries his
 * point, exactly as it carries Spain's +1 and Natural Religion's. `travelSpeedOf` adds nothing for him.
 *
 * `reconcileHenryFordMovement` brings Movement in line after an action. `stats.henryFordInMovement` says what it has done for
 * the player: `written` (his point is in Movement), `blockaded` (the card is faceup but blockaded, so the point is out) or
 * nothing. Each step moves the base of the typed Movement by one and logs it: the card is revealed or put back by an Undo
 * (+1), discarded or killed (-1), a blockade starts (-1) or ends (+1). It reads the resulting state rather than hooking each
 * action, so every way the card or the board can change is covered. A save from before the marker existed has a faceup card
 * and no marker: its typed Movement is left as typed, nothing is added or taken off for it.
 */

import { activeGreatPerson } from './great-person-effects.js'
import { appendPublicLog } from './log.js'
import type { GameState, Playerhand } from './state.js'
import { withPlayer } from './state.js'

const HENRY_FORD = 'Henry Ford'

/** Whether the player holds a faceup Henry Ford card, blockaded or not. */
export function holdsHenryFord(player: Pick<Playerhand, 'items'>): boolean {
  return player.items.some((item) => item.kind === 'greatperson' && item.name === HENRY_FORD && !item.hidden)
}

type Marker = NonNullable<Playerhand['stats']['henryFordInMovement']>

/** The Movement with one point more or less on its first term (`3+1` becomes `4+1`), or `null` when it has no number to change. */
function shiftBase(mvmt: string, by: 1 | -1): string | null {
  const [first = '', ...rest] = mvmt.split('+')
  const base = Number(first)
  if (first.trim() === '' || !Number.isFinite(base)) return null
  return [String(Math.max(0, base + by)), ...rest].join('+')
}

/** The state with Movement brought in line with each player's Henry Ford, given the state before the action. */
export function reconcileHenryFordMovement(before: GameState, after: GameState): GameState {
  if (before === after) return after
  let next = after
  for (const player of after.players) {
    const earlier = before.players.find((candidate) => candidate.playerId === player.playerId)
    if (earlier === undefined) continue
    const current: Marker | undefined = player.stats.henryFordInMovement
    const faceup = holdsHenryFord(player)
    if (!faceup && current === undefined) continue
    // Faceup before, no marker: a save from before the point was written, so what is typed stands
    if (current === undefined && holdsHenryFord(earlier)) continue
    const wanted: Marker | undefined = !faceup ? undefined : activeGreatPerson(next, player, HENRY_FORD) ? 'written' : 'blockaded'
    if (wanted === current) continue
    const delta = wanted === 'written' ? 1 : current === 'written' ? -1 : 0
    const shifted = delta === 0 ? player.stats.mvmt : shiftBase(player.stats.mvmt, delta)
    // A Movement with no number to change keeps its marker out of step on purpose: nothing was written, nothing is taken off
    if (shifted === null) continue
    const { henryFordInMovement: _old, ...rest } = player.stats
    const stats = { ...rest, mvmt: shifted, ...(wanted === undefined ? {} : { henryFordInMovement: wanted }) }
    next = withPlayer(next, { ...player, stats })
    if (delta !== 0) {
      next = appendPublicLog(
        next,
        player.username,
        player.playerId,
        wanted === 'written'
          ? `gets +1 travel speed from Henry Ford (movement ${shifted})`
          : faceup
            ? `loses +1 travel speed while Henry Ford is blockaded (movement ${shifted})`
            : `loses +1 travel speed as Henry Ford is gone (movement ${shifted})`,
      )
    }
  }
  return next
}
