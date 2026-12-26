import { describe, expect, it } from 'vitest'

import { COMPUTER_PLAYER_ID, createGame, joinGame, publicTurnKey, renameSeats, turnHolderStage } from '../src/index.js'
import type { BoardHistoryEntry, GameState } from '../src/index.js'
import { loggedItemNumber } from '../src/log.js'

/** Alice (seat 1) and Bob (seat 2), with names stored everywhere a game keeps one. */
function game(): GameState {
  const created = createGame({ name: 'Rename', numOfPlayers: 2, seed: 'rename' })
  const hosted = joinGame(created, { username: 'Alice', playerId: 'p1', gameCreator: true })
  if (!hosted.ok) throw new Error('join failed')
  const joined = joinGame(hosted.value, { username: 'Bob', playerId: 'p2' })
  if (!joined.ok) throw new Error('join failed')
  return joined.value
}

const names = (alice: string, bob: string): ReadonlyMap<string, string> => new Map([['p1', alice], ['p2', bob]])

describe('renameSeats', () => {
  it('returns the same state when every seat already has its name', () => {
    const state = game()
    expect(renameSeats(state, names('Alice', 'Bob'))).toBe(state)
  })

  it('renames the seats, turns, turn starters, log actors and winner together', () => {
    const base = game()
    const turn = {
      turnNumber: 1, username: 'Bob', disabled: false,
      orders: { SOT: '', TRADE: '', CM: '', MOVEMENT: '', RESEARCH: '' },
      revealed: { SOT: false, TRADE: false, CM: false, MOVEMENT: false, RESEARCH: false },
      done: { SOT: false, TRADE: false, CM: false, MOVEMENT: false, RESEARCH: false },
      history: { SOT: [], TRADE: [], CM: [], MOVEMENT: [], RESEARCH: [] },
      usedActions: [],
    }
    const state: GameState = {
      ...base,
      players: base.players.map((seat) => (seat.playerId === 'p2' ? { ...seat, playerTurns: [turn] } : seat)),
      publicTurns: { [publicTurnKey(turn)]: turn },
      turnStarters: { 1: 'Bob' },
      winner: 'Bob',
    }
    const renamed = renameSeats(state, names('Alice', 'Robert'))

    expect(renamed.players.map((seat) => seat.username).sort()).toEqual(['Alice', 'Robert'])
    expect(renamed.players.flatMap((seat) => seat.playerTurns.map((own) => own.username))).toEqual(['Robert'])
    expect(Object.keys(renamed.publicTurns)).toEqual(['1Robert'])
    expect(renamed.turnStarters).toEqual({ 1: 'Robert' })
    expect(renamed.winner).toBe('Robert')
    expect(renamed.log.some((entry) => entry.username === 'Bob')).toBe(false)
    // The starter is still found, so the turn does not fall back to the first seat
    expect(turnHolderStage(renamed)?.holder.playerId).toBe(turnHolderStage(state)?.holder.playerId)
    expect(state.turnStarters).toEqual({ 1: 'Bob' })
  })

  it('gives way when the person playing the computer takes its name, and takes it back afterwards', () => {
    const base = game()
    const versus: GameState = {
      ...base,
      vsComputer: true,
      players: base.players.map((seat) => (seat.playerId === 'p2' ? { ...seat, playerId: COMPUTER_PLAYER_ID } : seat)),
      log: base.log.map((entry) => (entry.playerId === 'p2' ? { ...entry, playerId: COMPUTER_PLAYER_ID } : entry)),
    }
    const nameOf = (state: GameState, playerId: string) => state.players.find((seat) => seat.playerId === playerId)?.username
    const taken = renameSeats(versus, new Map([['p1', 'computer']]))
    expect(nameOf(taken, 'p1')).toBe('computer')
    expect(nameOf(taken, COMPUTER_PLAYER_ID)).toBe('The computer')
    expect(nameOf(renameSeats(taken, new Map([['p1', 'Alice']])), COMPUTER_PLAYER_ID)).toBe('Computer')
  })

  it('keeps two players apart when they swapped names', () => {
    const renamed = renameSeats({ ...game(), turnStarters: { 1: 'Alice', 2: 'Bob' } }, names('Bob', 'Alice'))
    expect(renamed.players.map((seat) => [seat.playerId, seat.username]).sort()).toEqual([
      ['p1', 'Bob'],
      ['p2', 'Alice'],
    ])
    expect(renamed.turnStarters).toEqual({ 1: 'Bob', 2: 'Alice' })
  })

  it('renames what is read back later: the board history, its Redo lines and the last battle', () => {
    const placed = {
      id: 'h1', at: null, playerId: 'p2', username: 'Bob', description: 'Bob placed a Red army on E4',
      change: { kind: 'create', pieces: [] }, logLength: 0,
      announced: [{ id: 'l1', line: 'Bob - Aztecs placed a Red army on E4' }],
    } as unknown as BoardHistoryEntry
    const state = {
      ...game(),
      endedBattle: {
        battle: {}, endedBy: 'p1',
        summary: [
          { side: 'attacker', kind: 'player', playerId: 'p2', label: 'Bob' },
          { side: 'defender', kind: 'barbarians', playerId: 'p1', label: 'Barbarians' },
        ],
      },
    } as unknown as GameState
    const renamed = renameSeats(
      { ...state, board: { ...state.board, history: [placed], redo: [placed] } },
      names('Alicia', 'Robert'),
    )

    for (const entry of [...renamed.board.history, ...renamed.board.redo]) {
      expect(entry).toMatchObject({
        username: 'Robert',
        description: 'Robert placed a Red army on E4',
        announced: [{ id: 'l1', line: 'Robert - Aztecs placed a Red army on E4' }],
      })
    }
    expect(renamed.endedBattle?.summary?.map((side) => side.label)).toEqual(['Robert', 'Barbarians'])
  })

  it('renames the owner an Undo of an obsoleted wonder would name, and a System line that opens with a name', () => {
    const state = {
      ...game(),
      assistedActions: [{ id: 'a1', effect: { kind: 'gunpowder', wonder: { ownerId: 'p2', ownerUsername: 'Bob' } } }],
    } as unknown as GameState
    const placed = {
      id: 'h1', at: null, playerId: 'p1', username: 'Alice', description: 'Alice moved the marker',
      change: { kind: 'create', pieces: [] }, logLength: 0,
      announced: [{ id: 'l1', line: 'Bob is now the start player', system: true }],
    } as unknown as BoardHistoryEntry
    const renamed = renameSeats({ ...state, board: { ...state.board, history: [placed] } }, names('Alice', 'Robert'))

    expect(renamed.assistedActions[0]?.effect).toMatchObject({ wonder: { ownerUsername: 'Robert' } })
    expect(renamed.board.history[0]?.announced?.[0]?.line).toBe('Robert is now the start player')
    expect(renamed.board.history[0]?.description).toBe('Alice moved the marker')
  })

  it('keeps the number of a hidden tech through a rename', () => {
    const state = game()
    const tech = state.techs[0]!
    const numberOf = (from: GameState): number =>
      loggedItemNumber(from.logSecret, from.players.find((seat) => seat.playerId === 'p2')!, tech)
    const once = renameSeats(state, names('Alice', 'Robert'))
    const twice = renameSeats(once, names('Alice', 'Bobby'))

    expect(numberOf(once)).toBe(numberOf(state))
    expect(numberOf(twice)).toBe(numberOf(state))
  })
})
