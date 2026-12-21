/**
 * The clock of a live game (issue #473): a starting bank per player plus an increment for every phase they complete for
 * the first time. Only the player the game waits for spends time. Nothing happens by itself when it runs out; the others
 * may then start a kick (`actions/live.ts`). The time is always passed in by the caller.
 */

import { pendingAnswerOf } from './cancellation.js'
import { appendInfoLog } from './log.js'
import type { GameState } from './state.js'
import { findPlayer } from './state.js'
import { gameHasStarted, TURN_PHASES, turnHolderStage, turnStatus } from './turn.js'

export interface TimeControl {
  readonly bankSeconds: number
  readonly incrementSeconds: number
}

export interface GameClock extends TimeControl {
  /** Time left per playerId, as it was at `since`. A player who is missing has the full bank. */
  readonly leftMs: Readonly<Record<string, number>>
  /** The playerId whose clock runs, and since when. Both `null` while nobody's does. */
  readonly running: string | null
  readonly since: string | null
  /** The phases that have given their increment, so reopening one never gives it twice. */
  readonly credited: readonly string[]
}

/** 60 minutes and one minute per phase: "Express 60+1" from #433. */
export const DEFAULT_TIME_CONTROL: TimeControl = { bankSeconds: 3600, incrementSeconds: 60 }
export const MIN_BANK_SECONDS = 60
export const MAX_BANK_SECONDS = 36_000
export const MAX_INCREMENT_SECONDS = 600
/** How long the late player has once a kick has been started. */
export const KICK_SECONDS = 30

const wholeWithin = (value: unknown, min: number, max: number): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

export function isTimeControl(value: unknown): value is TimeControl {
  if (typeof value !== 'object' || value === null) return false
  const control = value as Partial<Record<keyof TimeControl, unknown>>
  return wholeWithin(control.bankSeconds, MIN_BANK_SECONDS, MAX_BANK_SECONDS) &&
    wholeWithin(control.incrementSeconds, 0, MAX_INCREMENT_SECONDS)
}

export const newClock = (control: TimeControl): GameClock => ({
  bankSeconds: control.bankSeconds,
  incrementSeconds: control.incrementSeconds,
  leftMs: {},
  running: null,
  since: null,
  credited: [],
})

export interface Waiting {
  readonly playerId: string
  /** Changes when the player has done what was waited for. */
  readonly key: string
}

/**
 * Whom the game waits for: the player asked about a cancelled action, else the side to act in a battle (whoever controls
 * the barbarians acts for them), else the turn holder.
 */
export function waitingOn(state: GameState): Waiting | null {
  if (!state.active || !gameHasStarted(state)) return null
  const asked = pendingAnswerOf(state)
  if (asked !== null) return { playerId: asked.playerId, key: `answer:${asked.eventId}` }

  const battle = state.battle
  if (battle !== null) {
    const playerId = battle[battle.turn].playerId
    if (findPlayer(state, playerId) !== undefined) return { playerId, key: `battle:${battle.id}:${battle.turn}` }
  }

  const picked = turnHolderStage(state)
  if (picked === undefined) return null
  const { currentTurn, players } = turnStatus(state)
  const phase = players.find((player) => player.playerId === picked.holder.playerId)?.phase
  return {
    playerId: picked.holder.playerId,
    key: `turn:${currentTurn}:${picked.stage ?? phase ?? ''}:${picked.holder.playerId}`,
  }
}

/** What the player has left at `at`; negative once the time is used up. */
export function timeLeftMs(clock: GameClock, playerId: string, at: string): number {
  const left = clock.leftMs[playerId] ?? clock.bankSeconds * 1000
  if (clock.running !== playerId || clock.since === null) return left
  return left - Math.max(0, Date.parse(at) - Date.parse(clock.since))
}

/**
 * Charges the time that has passed, adds the increments for newly completed phases, moves the clock to whoever is waited
 * for now, and calls off a kick whose target has done what was waited for. A game without a clock is returned unchanged.
 */
export function tickClock(state: GameState, at: string): GameState {
  const clock = state.clock
  if (state.live !== true || clock === undefined) return state

  const leftMs: Record<string, number> = { ...clock.leftMs }
  if (clock.running !== null) leftMs[clock.running] = timeLeftMs(clock, clock.running, at)

  const credited = new Set(clock.credited)
  for (const player of state.players) {
    for (const turn of player.playerTurns) {
      for (const phase of TURN_PHASES) {
        const key = `${player.playerId}:${turn.turnNumber}:${phase}`
        if (turn.done?.[phase] !== true || credited.has(key)) continue
        credited.add(key)
        leftMs[player.playerId] = (leftMs[player.playerId] ?? clock.bankSeconds * 1000) + clock.incrementSeconds * 1000
      }
    }
  }

  const waiting = waitingOn(state)
  const next: GameState = {
    ...state,
    clock: {
      ...clock,
      leftMs,
      running: waiting?.playerId ?? null,
      since: waiting === null ? null : at,
      credited: [...credited],
    },
  }

  const kick = next.kick
  if (kick == null || (waiting !== null && waiting.key === kick.waitingKey)) return next
  const called = { ...next, kick: null }
  const target = findPlayer(state, kick.targetId)
  return state.active && target !== undefined
    ? appendInfoLog(called, `The kick against ${target.username} was called off`)
    : called
}
