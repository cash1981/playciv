/**
 * Reputation in live games (issue #473), after Board Game Arena's: a percentage where 100 is perfect. What is stored is
 * the events, never the score, so a mistake is corrected by removing one.
 */

import type { GameState } from './state.js'
import { gameHasStarted } from './turn.js'

export const REPUTATION_KINDS = ['finished', 'overtime', 'missedReady', 'left', 'kicked'] as const
export type ReputationKind = (typeof REPUTATION_KINDS)[number]

export interface ReputationEvent {
  readonly kind: ReputationKind
  readonly at: string
}

export const REPUTATION_START = 75
export const REPUTATION_CHANGE: Readonly<Record<ReputationKind, number>> = {
  finished: 1,
  overtime: 0,
  missedReady: -4,
  left: -10,
  kicked: -10,
}
/** Leaving or being kicked again this soon costs double. */
export const REPEAT_CHANGE = -20
export const REPEAT_DAYS = 30
/** A penalty counts in full this long, then half, and after a year not at all. */
export const PENALTY_FULL_DAYS = 180
export const PENALTY_GONE_DAYS = 365
/** The minimums a host can ask for. */
export const REPUTATION_MINIMUMS = [50, 65, 75, 80, 90] as const

const DAY_MS = 86_400_000

const LEVELS = [
  [100, 'Perfect'],
  [90, 'Excellent'],
  [80, 'Very good'],
  [75, 'Good'],
  [65, 'Average'],
  [50, 'Not good'],
  [25, 'Bad'],
  [0, 'Very bad'],
] as const

export type ReputationLevel = (typeof LEVELS)[number][1]

export const reputationLevel = (score: number): ReputationLevel =>
  LEVELS.find(([from]) => score >= from)?.[1] ?? 'Very bad'

/** How much of a penalty that old still counts. */
const weight = (ageMs: number): number =>
  ageMs < PENALTY_FULL_DAYS * DAY_MS ? 1 : ageMs < PENALTY_GONE_DAYS * DAY_MS ? 0.5 : 0

/** The score, in whole percent. The first time ever somebody leaves or is kicked is only a warning. */
export function reputationScore(events: readonly ReputationEvent[], now: string): number {
  const nowMs = Date.parse(now)
  let score = REPUTATION_START
  let lastQuit: number | null = null
  for (const event of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    const at = Date.parse(event.at)
    let change = REPUTATION_CHANGE[event.kind]
    if (event.kind === 'left' || event.kind === 'kicked') {
      if (lastQuit === null) change = 0
      else if (at - lastQuit < REPEAT_DAYS * DAY_MS) change = REPEAT_CHANGE
      lastQuit = at
    }
    if (change < 0) change *= weight(nowMs - at)
    score = Math.min(100, Math.max(0, score + change))
  }
  return Math.round(score)
}

/** What anybody may see of a player: the score, and what it is made of. */
export interface Reputation {
  /** Whole percent; `null` for a player nothing is known about yet, shown as "New". */
  readonly score: number | null
  readonly counts: Readonly<Record<ReputationKind, number>>
}

export function summarizeReputation(events: readonly ReputationEvent[], now: string): Reputation {
  const counts: Record<ReputationKind, number> = { finished: 0, overtime: 0, missedReady: 0, left: 0, kicked: 0 }
  for (const event of events) counts[event.kind] += 1
  return { score: events.length === 0 ? null : reputationScore(events, now), counts }
}

export interface EarnedReputation {
  readonly playerId: string
  readonly kind: ReputationKind
  /** Which ready check was missed, by its deadline, so one check counts once. */
  readonly check?: string
}

/**
 * What a change to a game, made at `at`, says about its players: a ready check that ran out on them, or how a started
 * game ended for them. Turn-based and unrated games say nothing, and neither does a game that all agreed to stop
 * without a winner.
 */
export function reputationEventsFrom(before: GameState, after: GameState, at: string): readonly EarnedReputation[] {
  if (after.live !== true || after.unrated === true) return []

  // A ready check that ran out is gone, or replaced: a join can expire one and fill the table again in the same change.
  // A game that started was confirmed by everybody, however late the clock is read
  const check = before.readyCheck
  if (check?.deadline != null && after.readyCheck?.deadline !== check.deadline && !gameHasStarted(after) &&
    Date.parse(at) >= Date.parse(check.deadline)) {
    const deadline = check.deadline
    return before.players
      .filter((player) => !check.readyPlayerIds.includes(player.playerId))
      .map((player) => ({ playerId: player.playerId, kind: 'missedReady', check: deadline }))
  }

  if (!before.active || after.active || !gameHasStarted(before)) return []
  const forfeit = after.forfeit
  if (forfeit === undefined && (after.winner === null || after.winner === '')) return []

  return after.players.map((player) => ({
    playerId: player.playerId,
    kind: forfeit?.playerId === player.playerId
      ? forfeit.reason === 'kick' ? 'kicked' : 'left'
      : after.clock?.ranOut?.includes(player.playerId) === true ? 'overtime' : 'finished',
  }))
}
