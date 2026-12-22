/**
 * The clock of a live game (issue #473): a starting bank per player plus an increment for every phase they complete for
 * the first time. Only the player the game waits for spends time. Nothing happens by itself when it runs out; the others
 * may then start a kick (`actions/live.ts`). The time is always passed in by the caller.
 */

import { pendingAnswerOf } from './cancellation.js'
import { appendInfoLog } from './log.js'
import type { CalledOffKick, GameState, PendingKick } from './state.js'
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
  /** Who has ever used up their time, even if increments have since given them some back. */
  readonly ranOut?: readonly string[]
}

/** 60 minutes and one minute per phase: "Express 60+1" from #433. */
export const DEFAULT_TIME_CONTROL: TimeControl = { bankSeconds: 3600, incrementSeconds: 60 }
export const MIN_BANK_SECONDS = 60
export const MAX_BANK_SECONDS = 36_000
export const MAX_INCREMENT_SECONDS = 600
/** How long the late player has once a kick has been started. */
export const KICK_SECONDS = 30
/** How long after a kick was called off the late player's own take-back still brings it back. */
export const KICK_MEMORY_SECONDS = 120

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
 * The kick after a change: called off once the game stops waiting for what it waited for when the countdown began. When
 * the late player takes that back themselves (reopens the phase, hands the battle turn back) while still out of time, the
 * same countdown goes on where it stopped, so it cannot be shaken off that way.
 */
function followKick(state: GameState, waiting: Waiting | null, at: string, actorId: string | undefined): GameState {
  const remembered = state.calledOffKick ?? null
  let next = state

  const kick = next.kick ?? null
  if (kick !== null && (waiting === null || waiting.key !== kick.waitingKey)) {
    const remainingMs = Math.max(0, Date.parse(kick.deadline) - Date.parse(at))
    next = { ...next, kick: null, calledOffKick: { ...kick, remainingMs, calledOffAt: at } }
    const target = findPlayer(next, kick.targetId)
    if (next.active && target !== undefined) next = appendInfoLog(next, `The kick against ${target.username} was called off`)
  }

  // The sides of a battle take turns, so the same thing is waited for again and again. When somebody else's move brings
  // it back round, the late player took nothing back, and the old countdown is over with
  if (next.kick == null && remembered !== null && next.calledOffKick === remembered &&
    remembered.waitingKey.startsWith('battle:') && waiting?.key === remembered.waitingKey &&
    actorId !== remembered.targetId) {
    return { ...next, calledOffKick: null }
  }

  if (next.kick != null || !takenBack(next, remembered, waiting, at, actorId)) return next
  const { remainingMs, calledOffAt: _calledOffAt, ...resumed } = remembered
  void _calledOffAt
  const again: PendingKick = { ...resumed, deadline: new Date(Date.parse(at) + remainingMs).toISOString() }
  const target = findPlayer(next, again.targetId)
  return appendInfoLog(
    { ...next, kick: again, calledOffKick: null },
    `The kick against ${target?.username ?? 'the late player'} goes on: they took back what had called it off`,
  )
}

function takenBack(
  state: GameState,
  remembered: CalledOffKick | null,
  waiting: Waiting | null,
  at: string,
  actorId: string | undefined,
): remembered is CalledOffKick {
  return remembered !== null && waiting !== null && waiting.key === remembered.waitingKey &&
    actorId === remembered.targetId &&
    Date.parse(at) - Date.parse(remembered.calledOffAt) <= KICK_MEMORY_SECONDS * 1000 &&
    state.clock !== undefined && timeLeftMs(state.clock, remembered.targetId, at) <= 0
}

/**
 * Charges the time that has passed, adds the increments for newly completed phases, moves the clock to whoever is waited
 * for now, and follows a kick (`followKick`). `actorId` is who made the change. A game without a clock is returned
 * unchanged.
 */
export function tickClock(state: GameState, at: string, actorId?: string): GameState {
  const clock = state.clock
  if (state.live !== true || clock === undefined) return state

  const leftMs: Record<string, number> = { ...clock.leftMs }
  let ranOut = clock.ranOut
  if (clock.running !== null) {
    const left = timeLeftMs(clock, clock.running, at)
    leftMs[clock.running] = left
    if (left <= 0 && ranOut?.includes(clock.running) !== true) ranOut = [...(ranOut ?? []), clock.running]
  }

  const credited = new Set(clock.credited)
  // A phase can be marked done ahead of the table. It gives its time when the table gets there, not before
  const reached = turnStatus(state).currentTurn
  for (const player of state.players) {
    for (const turn of player.playerTurns) {
      if (turn.turnNumber > reached) continue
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
      ...(ranOut === undefined ? {} : { ranOut }),
    },
  }

  return followKick(next, waiting, at, actorId)
}
