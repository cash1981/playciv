/**
 * House rules (issue #402): text the creator attaches to a game. The engine only stores and projects them; no
 * reducer reads or writes them, so they cannot change after creation.
 */

import { describe, expect, it } from 'vitest'

import { endGame, joinGame } from '../src/actions/game.js'
import { createGame } from '../src/create-game.js'
import { migrateGameState } from '../src/migrate.js'
import { unwrap } from '../src/result.js'
import type { GameState, HouseRule } from '../src/state.js'
import { toPlayerView } from '../src/state.js'

const RULES: readonly HouseRule[] = [
  { id: 'rule-1', title: 'No Tile 13', description: 'Tile 13 is banned.', catalogId: 'hr-no-tile-13' },
  { id: 'rule-2', title: 'Own rule', description: 'Nobody attacks before turn 5.', catalogId: null },
]

const base = (houseRules?: readonly HouseRule[]): GameState =>
  createGame({
    name: 'house',
    numOfPlayers: 2,
    seed: 'house',
    players: [{ playerId: 'a', username: 'A' }],
    ...(houseRules === undefined ? {} : { houseRules }),
  })

describe('house rules', () => {
  it('a game made without rules has none', () => {
    expect(base().houseRules).toEqual([])
  })

  it('createGame stores the rules it is given, ids included', () => {
    expect(base(RULES).houseRules).toEqual(RULES)
  })

  it('a game saved before house rules existed migrates to none', () => {
    const { houseRules: _dropped, ...older } = base(RULES)
    expect(migrateGameState(older as unknown as GameState).houseRules).toEqual([])
  })

  it('migration keeps the rules a game already has', () => {
    expect(migrateGameState(base(RULES)).houseRules).toEqual(RULES)
  })

  it('every viewer, a stranger included, sees the rules in the player view', () => {
    const state = base(RULES)
    expect(toPlayerView(state, 'a').houseRules).toEqual(RULES)
    expect(toPlayerView(state, 'stranger').houseRules).toEqual(RULES)
    expect(toPlayerView(base(), 'a').houseRules).toEqual([])
  })

  it('joining and ending the game leave the rules as they were', () => {
    const joined = unwrap(joinGame(base(RULES), { playerId: 'b', username: 'B' }))
    expect(joined.houseRules).toEqual(RULES)
    expect(unwrap(endGame(joined, { playerId: 'a', username: 'admin', admin: true })).houseRules).toEqual(RULES)
  })
})
