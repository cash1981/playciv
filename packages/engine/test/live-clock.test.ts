import { describe, expect, it } from 'vitest'

import {
  completeKick,
  createGame,
  DEFAULT_TIME_CONTROL,
  endGame,
  highscore,
  isTimeControl,
  joinGame,
  kickIsOverdue,
  leaveLiveGame,
  markPhasesDone,
  markReady,
  rankForfeit,
  startKick,
  tickClock,
  timeLeftMs,
  unmarkPhaseDone,
  toPlayerView,
  unwrap,
  unwrapErr,
  waitingOn,
} from '../src/index.js'
import type { GameState, TimeControl } from '../src/index.js'

const START = '2026-12-21T12:00:00.000Z'
/** `seconds` after the start of the clock. */
const at = (seconds: number): string => new Date(Date.parse(START) + seconds * 1000).toISOString()

const NAMES = ['anna', 'bo', 'cleo'] as const
const MINUTE: TimeControl = { bankSeconds: 60, incrementSeconds: 10 }

/** A started three-player live game whose clock began at `START`. */
function started(timeControl: TimeControl = MINUTE, live = true): GameState {
  let state = createGame({ name: 'Evening', numOfPlayers: 3, seed: 'clock', live, timeControl })
  for (const name of NAMES) {
    state = unwrap(joinGame(state, { playerId: `id-${name}`, username: name, gameCreator: name === 'anna', at: START }))
  }
  if (!live) return state
  for (const name of NAMES) state = unwrap(markReady(state, { playerId: `id-${name}`, at: START }))
  return tickClock(state, START)
}

const waited = (state: GameState): string => {
  const waiting = waitingOn(state)
  if (waiting === null) throw new Error('nobody is waited for')
  return waiting.playerId
}
const other = (state: GameState): string => {
  const id = state.players.find((player) => player.playerId !== waited(state))?.playerId
  if (id === undefined) throw new Error('no other player')
  return id
}
const left = (state: GameState, playerId: string, when: string): number => {
  if (state.clock === undefined) throw new Error('no clock')
  return timeLeftMs(state.clock, playerId, when) / 1000
}
const done = (state: GameState, playerId: string, when: string, upToPhase: 'SOT' | 'TRADE' = 'SOT'): GameState =>
  tickClock(unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase })), when)
const kickAt = (state: GameState, seconds: number): GameState =>
  tickClock(unwrap(startKick(state, { playerId: other(state), at: at(seconds) })), at(seconds))

describe('the clock', () => {
  it('is 60 minutes plus one per phase unless another is chosen', () => {
    const state = createGame({ name: 'x', numOfPlayers: 2, seed: 's', live: true })
    expect(state.clock).toMatchObject(DEFAULT_TIME_CONTROL)
  })

  it('is absent from a turn-based game and its view', () => {
    const state = started(MINUTE, false)
    expect(state).not.toHaveProperty('clock')
    expect(tickClock(state, at(500))).toBe(state)
    expect(toPlayerView(state, 'id-anna')).not.toHaveProperty('clock')
  })

  it('runs for the player the game waits for and nobody else', () => {
    const state = started()
    expect(state.clock?.running).toBe(waited(state))
    expect(left(state, waited(state), at(25))).toBe(35)
    expect(left(state, other(state), at(25))).toBe(60)
    const view = toPlayerView(state, '').clock
    expect(view?.since).toBe(START)
    expect(Object.keys(view?.leftMs ?? {}).sort()).toEqual([...NAMES])
  })

  it('adds the increment for a completed phase, and moves on to the next player', () => {
    const state = started()
    const first = waited(state)
    const next = done(state, first, at(20))
    expect(left(next, first, at(20))).toBe(50)
    expect(next.clock?.running).not.toBe(first)
    expect(next.clock?.running).toBe(waited(next))
  })

  it('never gives the same phase twice, and never gives time back', () => {
    const state = started()
    const first = waited(state)
    const once = done(state, first, at(20))
    const reopened = tickClock({
      ...once,
      players: once.players.map((player) => ({
        ...player,
        playerTurns: player.playerTurns.map((turn) => ({ ...turn, done: { ...turn.done, SOT: false } })),
      })),
    }, at(30))
    const again = done(reopened, first, at(30))
    expect(left(again, first, at(30))).toBeLessThanOrEqual(50)
  })

  it('charges the side that acts in a battle', () => {
    const state = started()
    const [a, b] = [waited(state), other(state)]
    const battle = {
      id: 'b1', turn: 'defender', attacker: { kind: 'player', playerId: a }, defender: { kind: 'player', playerId: b },
    } as unknown as GameState['battle']
    expect(waited({ ...state, battle })).toBe(b)
  })

  it('gives the time for a phase marked ahead only when the table gets there', () => {
    let state = started()
    const early = waited(state)
    state = tickClock(unwrap(markPhasesDone(state, { playerId: early, turnNumber: 2, upToPhase: 'RESEARCH' })), at(5))
    expect(left(state, early, at(5))).toBe(55)
    expect(state.clock?.credited).toEqual([])
    // Everybody finishes turn 1: the five phases of turn 2 count now, with the five of turn 1
    for (const name of NAMES) {
      state = tickClock(unwrap(markPhasesDone(state, { playerId: `id-${name}`, turnNumber: 1, upToPhase: 'RESEARCH' })), at(5))
    }
    expect(state.clock?.credited.filter((key) => key.startsWith(`${early}:2:`))).toHaveLength(5)
  })

  it('accepts only sensible time controls', () => {
    expect(isTimeControl(DEFAULT_TIME_CONTROL)).toBe(true)
    expect(isTimeControl({ bankSeconds: 59, incrementSeconds: 0 })).toBe(false)
    expect(isTimeControl({ bankSeconds: 60.5, incrementSeconds: 0 })).toBe(false)
    expect(isTimeControl({ bankSeconds: 60, incrementSeconds: 601 })).toBe(false)
    expect(isTimeControl({ bankSeconds: '60', incrementSeconds: 1 })).toBe(false)
  })
})

describe('a kick', () => {
  it('waits for the time to be used up, and cannot be started by the late player', () => {
    const state = started()
    expect(unwrapErr(startKick(state, { playerId: other(state), at: at(59) })).kind).toBe('LIVE_REFUSED')
    expect(unwrapErr(startKick(state, { playerId: waited(state), at: at(70) })).kind).toBe('LIVE_REFUSED')
    const kicking = kickAt(state, 60)
    expect(kicking.kick).toMatchObject({ targetId: waited(state), deadline: at(90) })
    expect(unwrapErr(startKick(kicking, { playerId: other(state), at: at(65) })).kind).toBe('LIVE_REFUSED')
  })

  it('is called off when the late player ends the phase in time', () => {
    const state = started()
    const next = done(kickAt(state, 70), waited(state), at(80))
    expect(next.kick).toBeNull()
    expect(next.log.at(-1)?.publicLog).toMatch(/kick against .* was called off/)
  })

  const reopened = (state: GameState, playerId: string, when: string, by: string): GameState =>
    tickClock(unwrap(unmarkPhaseDone(state, { playerId, turnNumber: 1, phase: 'SOT' })), when, by)

  it('goes on where it stopped when the late player takes the phase back', () => {
    // No increment, so the late player is still out of time after the phase
    const state = started({ bankSeconds: 60, incrementSeconds: 0 })
    const late = waited(state)
    const ended = done(kickAt(state, 70), late, at(95))
    expect(ended.kick).toBeNull()
    // 5 seconds were left of the countdown, and that is what is left now
    const back = reopened(ended, late, at(97), late)
    expect(back.kick).toMatchObject({ targetId: late, deadline: at(102) })
    expect(back.log.at(-1)?.publicLog).toMatch(/goes on/)
  })

  it('is not brought back by somebody else, or long afterwards', () => {
    const state = started({ bankSeconds: 60, incrementSeconds: 0 })
    const late = waited(state)
    const ended = done(kickAt(state, 70), late, at(95))
    expect(reopened(ended, late, at(97), other(state)).kick).toBeNull()
    expect(reopened(ended, late, at(95 + 121), late).kick).toBeNull()
  })

  it('goes on while others do something', () => {
    const state = started()
    const next = done(kickAt(state, 70), other(state), at(80))
    expect(next.kick).not.toBeNull()
  })

  it('is over with when the other side of a battle hands the turn back', () => {
    const state = started({ bankSeconds: 60, incrementSeconds: 0 })
    const [a, b] = [waited(state), other(state)]
    const battle = (turn: 'attacker' | 'defender') => ({
      id: 'b1', turn, attacker: { kind: 'player', playerId: a }, defender: { kind: 'player', playerId: b },
    } as unknown as GameState['battle'])
    const kicked = kickAt(tickClock({ ...state, battle: battle('attacker') }, at(0)), 70)
    const answered = tickClock({ ...kicked, battle: battle('defender') }, at(95), a)
    expect(answered.calledOffKick).toMatchObject({ targetId: a })
    // Taking the turn back themselves resumes it
    expect(tickClock({ ...answered, battle: battle('attacker') }, at(100), a).kick).toMatchObject({ targetId: a })
    // The other side handing it back does not, whatever the late player does next
    const back = tickClock({ ...answered, battle: battle('attacker') }, at(100), b)
    expect(back.calledOffKick).toBeNull()
    expect(tickClock(back, at(105), a).kick).toBeNull()
  })

  it('keeps the other side\'s countdown when the older one is dropped', () => {
    const state = started({ bankSeconds: 60, incrementSeconds: 0 })
    const [a, b] = [waited(state), other(state)]
    const battle = (turn: 'attacker' | 'defender') => ({
      id: 'b1', turn, attacker: { kind: 'player', playerId: a }, defender: { kind: 'player', playerId: b },
    } as unknown as GameState['battle'])
    const move = (from: GameState, turn: 'attacker' | 'defender', seconds: number, by: string): GameState =>
      tickClock({ ...from, battle: battle(turn) }, at(seconds), by)
    // Both sides run out of time: a is kicked and plays, then b is kicked and plays
    let next = move(kickAt(move(state, 'attacker', 0, a), 70), 'defender', 75, a)
    next = tickClock(next, at(140))
    next = tickClock(unwrap(startKick(next, { playerId: a, at: at(140) })), at(140), a)
    next = move(next, 'attacker', 145, b)
    expect(next.calledOffKick).toMatchObject({ targetId: b })
    // b takes that move back, so the countdown against b goes on
    expect(move(next, 'defender', 150, b).kick).toMatchObject({ targetId: b })
  })

  it('does nothing before the deadline', () => {
    const kicking = kickAt(started(), 70)
    expect(kickIsOverdue(kicking, at(99))).toBe(false)
    expect(unwrap(completeKick(kicking, { at: at(99) }))).toBe(kicking)
  })

  it('makes everybody else a winner once it runs out', () => {
    const state = started()
    const late = waited(state)
    const over = unwrap(completeKick(kickAt(state, 70), { at: at(100) }))
    const loser = state.players.find((player) => player.playerId === late)?.username
    const winners = state.players.filter((player) => player.playerId !== late).map((player) => player.username)
    expect(over.active).toBe(false)
    expect(over.winners).toEqual(winners)
    expect(over.winner).toBe(winners.join(', '))
    expect(over.forfeit).toMatchObject({ reason: 'kick', username: loser })
    expect(over.players).toHaveLength(3)
    expect(over.log.map((entry) => entry.publicLog)).toContain(`System: ${winners.join(', ')} won the game! Congratulations!`)
    expect(over.log.at(-1)?.publicLog).toBe('System: The kick Ended this game')
    expect(tickClock(over, at(100)).clock).toMatchObject({ running: null, since: null })
  })
})

describe('leaving a live game', () => {
  it('loses it for the leaver at any moment', () => {
    const state = started()
    const over = unwrap(leaveLiveGame(state, { playerId: other(state), at: at(5) }))
    expect(over.forfeit?.reason).toBe('left')
    expect(over.winners).toHaveLength(2)
    expect(over.winners).not.toContain(over.forfeit?.username)
  })

  it('is not how a table is left before the start', () => {
    const state = createGame({ name: 'x', numOfPlayers: 2, seed: 's', live: true })
    const seated = unwrap(joinGame(state, { playerId: 'id-anna', username: 'anna', gameCreator: true, at: START }))
    expect(unwrapErr(leaveLiveGame(seated, { playerId: 'id-anna', at: START })).kind).toBe('LIVE_REFUSED')
  })

  it('is replaced as an outcome when an admin names another winner', () => {
    const state = started()
    const over = unwrap(leaveLiveGame(state, { playerId: 'id-anna', at: at(5) }))
    const renamed = unwrap(endGame(over, { playerId: 'id-root', username: 'admin', admin: true, winner: 'anna' }))
    expect(renamed.winner).toBe('anna')
    expect(renamed).not.toHaveProperty('winners')
    expect(renamed).not.toHaveProperty('forfeit')
  })
})

describe('several winners', () => {
  it('each get a win in the highscore, and so do their civilizations', () => {
    const result = highscore([{
      numOfPlayers: 3,
      winner: 'bo, cleo',
      winners: ['bo', 'cleo'],
      players: [{ username: 'anna', civName: 'Rome' }, { username: 'bo', civName: 'Egypt' }, { username: 'cleo', civName: 'China' }],
    }])
    const wins = Object.fromEntries(result.players.winners.map((row) => [row.username, row.totalWins]))
    expect(wins).toEqual({ bo: 1, cleo: 1 })
    expect(result.civs.winners.map((row) => row.username).sort()).toEqual(['China', 'Egypt'])
  })

  it('share first place in the rating, with the loser behind them', () => {
    expect(rankForfeit(['bo', 'cleo'], 'anna')).toEqual([
      { username: 'bo', rank: 1 }, { username: 'cleo', rank: 1 }, { username: 'anna', rank: 3 },
    ])
  })
})
