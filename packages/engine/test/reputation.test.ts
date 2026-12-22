/** Reputation in live games (issue #473). */

import { describe, expect, it } from 'vitest'

import { tickClock } from '../src/clock.js'
import {
  answerEndGame,
  createGame,
  expireReadyCheck,
  joinGame,
  leaveLiveGame,
  markReady,
  proposeEndGame,
  reputationEventsFrom,
  reputationLevel,
  reputationScore,
  unwrap,
} from '../src/index.js'
import type { EarnedReputation, GameState, ReputationEvent, ReputationKind } from '../src/index.js'

const NOW = '2026-12-22T12:00:00.000Z'
const daysAgo = (days: number): string => new Date(Date.parse(NOW) - days * 86_400_000).toISOString()
const event = (kind: ReputationKind, days: number): ReputationEvent => ({ kind, at: daysAgo(days) })
const score = (...events: ReputationEvent[]): number => reputationScore(events, NOW)

describe('reputationScore', () => {
  it('starts at 75, gains a point a finished game and stops at 100', () => {
    expect(score()).toBe(75)
    expect(score(event('finished', 1), event('overtime', 1))).toBe(76)
    expect(score(...Array.from({ length: 40 }, () => event('finished', 1)))).toBe(100)
  })

  it('takes 4 for a missed ready check', () => {
    expect(score(event('missedReady', 1))).toBe(71)
  })

  it('only warns the first time somebody leaves, then takes 10, and 20 within a month of the last', () => {
    expect(score(event('left', 100))).toBe(75)
    expect(score(event('left', 100), event('kicked', 50))).toBe(65)
    expect(score(event('left', 100), event('kicked', 80))).toBe(55)
    // The order they are stored in does not matter
    expect(score(event('kicked', 80), event('left', 100))).toBe(55)
  })

  it('halves a penalty after half a year and drops it after a year', () => {
    expect(score(event('missedReady', 200))).toBe(73)
    expect(score(event('missedReady', 366))).toBe(75)
    // A finished game keeps counting
    expect(score(event('finished', 400))).toBe(76)
  })

  it('names the levels', () => {
    expect([100, 99, 90, 89, 80, 75, 74, 65, 50, 25, 24, 0].map(reputationLevel)).toEqual([
      'Perfect', 'Excellent', 'Excellent', 'Very good', 'Very good', 'Good', 'Average', 'Average', 'Not good', 'Bad',
      'Very bad', 'Very bad',
    ])
  })
})

const START = '2026-12-22T10:00:00.000Z'
const at = (seconds: number): string => new Date(Date.parse(START) + seconds * 1000).toISOString()
const NAMES = ['anna', 'bo'] as const

const table = (options: { live?: boolean; unrated?: boolean } = {}): GameState => NAMES.reduce(
  (state, name) => unwrap(joinGame(state, { playerId: name, username: name, gameCreator: name === 'anna', at: START })),
  createGame({
    name: 'Evening', numOfPlayers: 2, seed: 'rep', live: options.live ?? true,
    timeControl: { bankSeconds: 60, incrementSeconds: 0 },
    ...(options.unrated === true ? { unrated: true } : {}),
  }),
)
const playing = (options: { unrated?: boolean } = {}): GameState => tickClock(
  NAMES.reduce((state, name) => unwrap(markReady(state, { playerId: name, at: START })), table(options)), START)

const kinds = (earned: readonly EarnedReputation[]): string[] =>
  earned.map(({ playerId, kind }) => `${playerId}:${kind}`).sort()
const agreed = (state: GameState, winner?: string): GameState => unwrap(answerEndGame(
  unwrap(proposeEndGame(state, { playerId: 'anna', ...(winner === undefined ? {} : { winner }) })),
  { playerId: 'bo', agree: true, winner: winner ?? null }))

describe('reputationEventsFrom', () => {
  it('gives everybody a finished game when a winner is agreed, and nothing without one', () => {
    const state = playing()
    expect(kinds(reputationEventsFrom(state, agreed(state, 'anna'), at(5)))).toEqual(['anna:finished', 'bo:finished'])
    expect(reputationEventsFrom(state, agreed(state), at(5))).toEqual([])
    // A move that ends nothing says nothing
    expect(reputationEventsFrom(state, state, at(5))).toEqual([])
  })

  it('tells who had run out of time', () => {
    const state = playing()
    const late = tickClock(state, at(120))
    const waited = state.clock?.running ?? ''
    expect(late.clock?.ranOut).toEqual([waited])
    const earned = reputationEventsFrom(late, agreed(late, 'anna'), at(130))
    expect(earned.find((entry) => entry.playerId === waited)?.kind).toBe('overtime')
    expect(earned.filter((entry) => entry.kind === 'finished')).toHaveLength(1)
  })

  it('counts the leaver as gone and the others as finished', () => {
    const state = playing()
    const over = unwrap(leaveLiveGame(state, { playerId: 'bo', at: at(5) }))
    expect(kinds(reputationEventsFrom(state, over, at(5)))).toEqual(['anna:finished', 'bo:left'])
    const kicked = { ...over, forfeit: { ...over.forfeit, reason: 'kick' as const } } as GameState
    expect(kinds(reputationEventsFrom(state, kicked, at(5)))).toEqual(['anna:finished', 'bo:kicked'])
  })

  it('counts a missed ready check for those who did not answer in time', () => {
    const waiting = unwrap(markReady(table(), { playerId: 'anna', at: START }))
    const expired = unwrap(expireReadyCheck(waiting, { at: at(61) }))
    expect(kinds(reputationEventsFrom(waiting, expired, at(61)))).toEqual(['bo:missedReady'])

    // Replaced by the next check, as when a join expires one and fills the seat at once
    const again = { ...expired, readyCheck: { deadline: at(121), readyPlayerIds: [] } }
    expect(reputationEventsFrom(waiting, again, at(61))).toEqual([{ playerId: 'bo', kind: 'missedReady', check: at(60) }])

    // Not before the deadline, and not for a game that everybody's answer has started
    expect(reputationEventsFrom(waiting, expired, at(59))).toEqual([])
    expect(reputationEventsFrom(waiting, playing(), at(61))).toEqual([])
  })

  it('keeps a table’s minimum for a live game only', () => {
    const options = { name: 'x', numOfPlayers: 2, seed: 's', minReputation: 80 }
    expect(createGame({ ...options, live: true }).minReputation).toBe(80)
    expect(createGame(options)).not.toHaveProperty('minReputation')
  })

  it('says nothing about turn-based or unrated games', () => {
    const state = playing({ unrated: true })
    expect(reputationEventsFrom(state, agreed(state, 'anna'), at(5))).toEqual([])
    const turns = table({ live: false })
    expect(reputationEventsFrom(turns, { ...turns, active: false, winner: 'anna' }, at(5))).toEqual([])
  })
})
