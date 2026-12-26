/**
 * Every victory is announced, and the first one ends a game against the computer (human, 2026-12-25). `settleVictory`
 * compares the state before and after an action; the server runs it after every one
 * (`packages/server/test/victory-api.test.ts`). The capital that falls is tested with its battle in `loot-board.test.ts`.
 */

import { describe, expect, it } from 'vitest'

import { chooseTech, revealTech, setCoinSource } from '../src/actions/player.js'
import { removePiece } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { performAssistedAction } from '../src/assisted.js'
import { CULTURE_VICTORY_STEP } from '../src/board.js'
import { coinSourcesOf, totalCoins } from '../src/coins.js'
import { unwrap } from '../src/result.js'
import { findPlayer, withPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'
import { turnOrderOf } from '../src/turn.js'
import { COINS_FOR_ECONOMIC_VICTORY, settleVictory, victoriesReached } from '../src/victory.js'

import { CASH1981, CHUL, ITCHI, KARANDRAS1 } from './fixture.js'
import { chooseAnyway } from './research-fixture.js'
import { me, put, sotTurn } from './sot-fixture.js'
import type { SotOptions } from './sot-fixture.js'

/** A game against the computer, the kind that ends at the first victory. */
const computerGame = (options?: SotOptions): GameState => ({ ...sotTurn(options), vsComputer: true })
const lines = (state: GameState): string[] => state.log.map((entry) => entry.publicLog)
const added = (before: GameState, after: GameState): string[] => lines(after).slice(before.log.length)
const coins = (state: GameState, playerId = CASH1981): number => totalCoins(coinSourcesOf(state, me(state, playerId)))
const sheet = (state: GameState, value: number, playerId = CASH1981): GameState =>
  unwrap(setCoinSource(state, { editorPlayerId: playerId, targetPlayerId: playerId, source: 'sheet', value }))
const hide = (state: GameState, playerId: string, techName: string): GameState => unwrap(chooseTech(state, { playerId, techName }))

describe('the economic victory', () => {
  it('ends the game at 15 coins, names the winner and says why', () => {
    const before = sheet(computerGame(), 14)
    const acted = sheet(before, 15)
    const after = settleVictory(before, acted)
    expect(COINS_FOR_ECONOMIC_VICTORY).toBe(15)
    expect(after).toMatchObject({ active: false, winner: 'cash1981' })
    expect(added(acted, after)).toEqual([
      'System: cash1981 has 15 coins: an Economic victory',
      'System: cash1981 won the game! Congratulations!',
      'System: cash1981 has 15 coins: the economic victory Ended this game',
    ])
  })

  it('does nothing at 14 coins: the very same state comes back', () => {
    const before = sheet(computerGame(), 13)
    const acted = sheet(before, 14)
    expect(settleVictory(before, acted)).toBe(acted)
  })

  it('counts a coin another player frees by leaving the square of a blockaded Bank', () => {
    let state = put(computerGame(), CASH1981, 'cities/redcity2', 5, 5)
    state = put(state, CASH1981, 'buildings/bank', 4, 5)
    state = put(state, KARANDRAS1, 'figures/bluearmy', 4, 5)
    const before = sheet(state, 14)
    expect(coins(before)).toBe(14)
    const army = before.board.pieces.find((piece) => piece.assetId === 'figures/bluearmy')
    const acted = unwrap(removePiece(before, { playerId: KARANDRAS1, pieceId: army?.id ?? '' }))
    expect(coins(acted)).toBe(15)
    expect(settleVictory(before, acted).winner).toBe('cash1981')
  })

  it('does not count an invested coin: investing at 14 leaves 13 and no victory', () => {
    const before = sheet(computerGame(), 14)
    const acted = unwrap(
      performAssistedAction(before, { playerId: CASH1981, action: 'invest', requestId: 'req-1', payload: { source: 'sheet', card: 'infra' } }),
    )
    expect(coins(acted)).toBe(13)
    expect(settleVictory(before, acted)).toBe(acted)
  })
})

describe('the other victories', () => {
  it('ends the game when Space Flight is revealed, and tells nobody while it is face down', () => {
    const start = computerGame()
    const hidden = hide(start, CASH1981, 'Space Flight')
    expect(settleVictory(start, hidden)).toBe(hidden)
    const revealed = unwrap(revealTech(hidden, { playerId: CASH1981, techName: 'Space Flight' }))
    expect(settleVictory(hidden, revealed)).toMatchObject({ active: false, winner: 'cash1981' })
  })

  it('ends the game when the marker reaches the Culture Victory space, not on the space before', () => {
    const [at19, at20, at21] = [2, 1, 0].map((left) => computerGame({ step: CULTURE_VICTORY_STEP - left })) as [GameState, GameState, GameState]
    expect(settleVictory(at19, at20)).toBe(at20)
    expect(settleVictory(at20, at21)).toMatchObject({ active: false, winner: 'cash1981' })
    expect(lines(settleVictory(at20, at21)).at(-1)).toBe('System: cash1981 reached the Culture Victory space: the culture victory Ended this game')
  })
})

describe('several winners in one action', () => {
  /** Every seat has chosen, and only `last` still has to end Research. */
  function researchTurn(starter: string, winners: readonly string[]): { readonly before: GameState; readonly after: GameState } {
    let state: GameState = { ...computerGame(), turnStarters: {}, startPlayerId: starter }
    state = { ...state, board: { ...state.board, pieces: state.board.pieces.filter((piece) => piece.assetId !== 'markers/startplayer') } }
    for (const { playerId } of state.players) state = unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    for (const playerId of winners) state = chooseAnyway(state, playerId, 'Space Flight')
    const order = turnOrderOf(state).map((player) => player.playerId)
    expect(order[0]).toBe(starter)
    for (const playerId of order.slice(0, -1)) state = unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase: 'RESEARCH' }))
    const last = order.at(-1) ?? ''
    return { before: state, after: unwrap(markPhasesDone(state, { playerId: last, turnNumber: 1, upToPhase: 'RESEARCH' })) }
  }

  it.each([
    [CASH1981, [KARANDRAS1, CHUL], 'Karandras1'],
    [ITCHI, [KARANDRAS1, CHUL], 'Chul'],
    // The start player goes first in the turn that ended and last in the one that begins with the same action
    [CASH1981, [CASH1981, KARANDRAS1], 'cash1981'],
    [ITCHI, [CASH1981, ITCHI], 'Itchi'],
  ])('gives techs revealed together to the first in the order of the turn that ended (start player %s, %j)', (starter, winners, winner) => {
    const { before, after } = researchTurn(starter, winners)
    for (const playerId of winners) expect(victoriesReached(before, after, playerId)).toEqual(['tech'])
    const won = settleVictory(before, after)
    expect(won.winner).toBe(winner)
    expect(added(after, won)).toEqual([
      `System: ${winner} won the game! Congratulations!`,
      `System: ${winner} researched Space Flight: the tech victory Ended this game`,
    ])
  })
})

describe('a game between people', () => {
  it('announces the economic victory and goes on, once per time 15 is reached', () => {
    const before = sheet(sotTurn(), 14)
    const acted = sheet(before, 15)
    const after = settleVictory(before, acted)
    expect(added(acted, after)).toEqual(['System: cash1981 has 15 coins: an Economic victory'])
    expect(after).toMatchObject({ active: true, winner: null })
    const more = sheet(after, 16)
    expect(settleVictory(after, more)).toBe(more)
  })

  it('leaves the lines of the other victories to the actions that write them', () => {
    const hidden = hide(sotTurn(), CASH1981, 'Space Flight')
    const revealed = unwrap(revealTech(hidden, { playerId: CASH1981, techName: 'Space Flight' }))
    expect(settleVictory(hidden, revealed)).toBe(revealed)
    const [at20, at21] = [1, 0].map((left) => sotTurn({ step: CULTURE_VICTORY_STEP - left })) as [GameState, GameState]
    expect(settleVictory(at20, at21)).toBe(at21)
  })
})

describe('when nothing is settled', () => {
  it('leaves a game that was already past a victory to go on', () => {
    const before = sheet(computerGame(), 16)
    const acted = sheet(before, 17)
    expect(settleVictory(before, acted)).toBe(acted)
  })

  it('leaves an ended game as it is', () => {
    const before = { ...sheet(computerGame(), 14), active: false }
    const acted = { ...sheet({ ...before, active: true }, 15), active: false }
    expect(settleVictory(before, acted)).toBe(acted)
  })

  it('closes what was open in a live game', () => {
    const live = (state: GameState): GameState => ({
      ...state,
      live: true,
      endVote: { proposedBy: KARANDRAS1, winner: null, agreedPlayerIds: [KARANDRAS1] },
      kick: { targetId: CASH1981, byId: KARANDRAS1, deadline: '2026-12-25T12:00:00.000Z', waitingKey: 'x' },
    })
    const before = live(sheet(computerGame(), 14))
    const player = findPlayer(before, CASH1981)
    if (player === undefined) throw new Error('no player')
    const acted = withPlayer(before, { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, sheet: 15 } } })
    expect(settleVictory(before, acted)).toMatchObject({ active: false, winner: 'cash1981', endVote: null, kick: null, readyCheck: null })
  })
})
