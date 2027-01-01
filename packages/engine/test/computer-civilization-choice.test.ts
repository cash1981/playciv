import { describe, expect, it } from 'vitest'

import { chooseCivilizations, draw } from '../src/actions/draw.js'
import { joinGame } from '../src/actions/game.js'
import { chooseComputerMove, computerToMove } from '../src/computer/choose.js'
import { COMPUTER_PLAYER_ID } from '../src/computer/seat.js'
import { createGame } from '../src/create-game.js'
import { toPlayerView } from '../src/state.js'
import type { GameState } from '../src/state.js'

/** A new game against the computer, asking which civilizations to play unless told not to. */
function started(askCivilizations = true): GameState {
  let state = createGame({ name: 'civs', numOfPlayers: 2, seed: 'civs', players: [], vsComputer: true, askCivilizations })
  for (const [playerId, username] of [['me', 'cash'], [COMPUTER_PLAYER_ID, 'Computer']] as const) {
    const joined = joinGame(state, { playerId, username, ...(playerId === 'me' ? { gameCreator: true } : {}) })
    if (!joined.ok) throw new Error(joined.error.kind)
    state = joined.value
  }
  return state
}

const civs = (state: GameState, playerId: string): string[] =>
  state.players.find((player) => player.playerId === playerId)!.items.flatMap((item) => (item.kind === 'civ' ? [item.name] : []))

function chosen(choice: { own?: string; computer?: string }): GameState {
  const result = chooseCivilizations(started(), { playerId: 'me', ...choice })
  if (!result.ok) throw new Error(result.error.kind)
  return result.value
}

describe('which civilizations to play against the computer', () => {
  it('deals no civilization card and keeps the computer waiting until the person has answered', () => {
    const state = started()
    expect(civs(state, 'me')).toEqual([])
    expect(civs(state, COMPUTER_PLAYER_ID)).toEqual([])
    expect(computerToMove(state, COMPUTER_PLAYER_ID)).toBe(false)
    expect(chooseComputerMove(state, COMPUTER_PLAYER_ID)).toBeNull()
  })

  it('deals two to each at once in a game that does not ask', () => {
    const state = started(false)
    expect(civs(state, 'me')).toHaveLength(2)
    expect(toPlayerView(state, 'me').civChoice).toBeUndefined()
    expect(computerToMove(state, COMPUTER_PLAYER_ID)).toBe(true)
  })

  it('asks the person, not anyone watching, with every civilization to choose from', () => {
    const state = started()
    const asked = toPlayerView(state, 'me').civChoice?.civilizations
    expect(asked).toContain('Spanish')
    expect(asked).toContain('England')
    expect(toPlayerView(state, 'someone-else').civChoice).toBeUndefined()
  })

  it('deals a named civilization alone, and the usual two to a side left open', () => {
    const both = chosen({ own: 'England', computer: 'Spanish' })
    expect(civs(both, 'me')).toEqual(['England'])
    expect(civs(both, COMPUTER_PLAYER_ID)).toEqual(['Spanish'])
    expect(computerToMove(both, COMPUTER_PLAYER_ID)).toBe(true)
    expect(toPlayerView(both, 'me').civChoice).toBeUndefined()

    const one = chosen({ computer: 'Spanish' })
    expect(civs(one, COMPUTER_PLAYER_ID)).toEqual(['Spanish'])
    expect(civs(one, 'me')).toHaveLength(2)
    expect(civs(one, 'me')).not.toContain('Spanish')

    const neither = chosen({})
    expect(civs(neither, 'me')).toHaveLength(2)
    expect(civs(neither, COMPUTER_PLAYER_ID)).toHaveLength(2)
  })

  it('refuses one civilization for both, one that is not in the game, a second answer and the computer', () => {
    const state = started()
    const answer = (playerId: string, choice: { own?: string; computer?: string }) => {
      const result = chooseCivilizations(state, { playerId, ...choice })
      return result.ok ? 'ok' : result.error.kind
    }
    expect(answer('me', { own: 'Spanish', computer: 'Spanish' })).toBe('CIVILIZATION_NOT_AVAILABLE')
    expect(answer('me', { own: 'Atlantis' })).toBe('CIVILIZATION_NOT_AVAILABLE')
    expect(answer(COMPUTER_PLAYER_ID, {})).toBe('PLAYER_NOT_FOUND')
    expect(answer('someone-else', {})).toBe('PLAYER_NOT_FOUND')
    const again = chooseCivilizations(chosen({}), { playerId: 'me' })
    expect(again.ok ? 'ok' : again.error.kind).toBe('CIVILIZATIONS_NOT_ASKED')
  })

  it('lets nobody draw a civilization card by hand while the question is open', () => {
    const state = started()
    const turn = state.players.find((player) => player.yourTurn)!.playerId
    const result = draw(state, { playerId: turn, sheetName: 'CIV' })
    expect(result.ok ? 'ok' : result.error.kind).toBe('CIVILIZATIONS_UNANSWERED')
  })

  it('does not tell the log anyone which civilization was named', () => {
    const view = toPlayerView(chosen({ own: 'England', computer: 'Spanish' }), COMPUTER_PLAYER_ID)
    expect(JSON.stringify(view)).not.toContain('England')
  })
})
