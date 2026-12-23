/**
 * The civ cards dealt at the game start (human 2026-12-22): two to each player, hidden, to choose one of, in turn-based
 * and live games alike.
 */

import { describe, expect, it } from 'vitest'

import { createGame, draw, findPlayer, joinGame, markReady, revealItem, toPlayerView, unwrap } from '../src/index.js'
import type { GameState } from '../src/index.js'

const AT = '2026-12-22T12:00:00.000Z'
const NAMES = ['anna', 'bo', 'cleo', 'dan', 'eli']

const join = (state: GameState, name: string): GameState =>
  unwrap(joinGame(state, { playerId: `id-${name}`, username: name, gameCreator: state.players.length === 0, at: AT }))

const table = (seats: number, live = false): GameState =>
  NAMES.slice(0, seats).reduce(join, createGame({ name: 'Deal', numOfPlayers: seats, seed: 'deal', live }))

const civsOf = (state: GameState, name: string) =>
  (findPlayer(state, `id-${name}`)?.items ?? []).filter((item) => item.kind === 'civ')

describe('civ cards at the game start', () => {
  it('deals two different, hidden civ cards to each player when the last seat of a turn-based game is taken', () => {
    const state = table(5)
    const dealt = NAMES.flatMap((name) => civsOf(state, name))
    expect(NAMES.map((name) => civsOf(state, name).length)).toEqual([2, 2, 2, 2, 2])
    expect(new Set(dealt.map((item) => item.name)).size).toBe(10)
    expect(dealt.every((item) => item.hidden && item.kind === 'civ')).toBe(true)
    expect(state.items.filter((item) => item.kind === 'civ').map((item) => item.id)).not.toContain(dealt[0]?.id)
  })

  it('deals nothing before the table is full', () => {
    const state = join(createGame({ name: 'Deal', numOfPlayers: 2, seed: 'deal' }), 'anna')
    expect(civsOf(state, 'anna')).toEqual([])
  })

  it('deals a live game when everybody is ready, not before', () => {
    const full = table(2, true)
    expect(civsOf(full, 'anna')).toEqual([])
    const started = ['anna', 'bo'].reduce((state, name) => unwrap(markReady(state, { playerId: `id-${name}`, at: AT })), full)
    expect([civsOf(started, 'anna').length, civsOf(started, 'bo').length]).toEqual([2, 2])
  })

  it('shows a player their own cards only', () => {
    const state = table(2)
    const theirs = civsOf(state, 'bo').map((item) => item.name)
    const seen = JSON.stringify(toPlayerView(state, 'id-anna'))
    for (const name of theirs) expect(seen).not.toContain(name)
    for (const name of civsOf(state, 'anna').map((item) => item.name)) expect(seen).toContain(name)
    const spectator = JSON.stringify(toPlayerView(state, 'id-nobody'))
    for (const name of theirs) expect(spectator).not.toContain(name)
  })

  it('discards the other card when one is chosen', () => {
    const state = table(2)
    const starter = state.players.find((player) => player.yourTurn)
    const [chosen, other] = civsOf(state, starter?.username ?? '')
    const after = unwrap(revealItem(state, { playerId: starter?.playerId ?? '', sheetName: 'CIV', itemNumber: chosen?.itemNumber ?? 0 }))
    const player = findPlayer(after, starter?.playerId ?? '')
    expect(player?.civilization?.name).toBe(chosen?.name)
    expect(player?.items.filter((item) => item.kind === 'civ').map((item) => item.id)).toEqual([chosen?.id])
    expect(after.discardedItems.map((item) => item.id)).toContain(other?.id)
  })

  it('tops up a player who drew one before the start, and deals no third', () => {
    const half = join(createGame({ name: 'Deal', numOfPlayers: 2, seed: 'deal' }), 'anna')
    const drawn = unwrap(draw(half, { playerId: 'id-anna', sheetName: 'CIV', confirmedOutOfTurn: true }))
    expect(civsOf(join(drawn, 'bo'), 'anna')).toHaveLength(2)
  })
})
