/**
 * Every victory is announced. Against the computer a military one ends the game at once (human, 2026-12-25), and the others
 * when their turn is over, the highest Victory Score winning (FAQ 2.0 p. 6; human, 2027-01-01). `settleVictory`
 * compares the state before and after an action; the server runs it after every one
 * (`packages/server/test/victory-api.test.ts`). The capital that falls is tested with its battle in `loot-board.test.ts`.
 */

import { describe, expect, it } from 'vitest'

import { chooseTech, revealTech, setCoinSource } from '../src/actions/player.js'
import { removePiece, setWonderOwner } from '../src/actions/board.js'
import { undoBoardChange } from '../src/actions/tile-choice.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { performAssistedAction } from '../src/assisted.js'
import { CULTURE_VICTORY_STEP } from '../src/board.js'
import { coinSourcesOf, totalCoins } from '../src/coins.js'
import { unwrap } from '../src/result.js'
import { findPlayer, withPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'
import { turnOrderOf, turnStatus } from '../src/turn.js'
import { COINS_FOR_ECONOMIC_VICTORY, settleVictory, victoriesReached, victoryScore } from '../src/victory.js'

import { CASH1981, CHUL, KARANDRAS1 } from './fixture.js'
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

/** Everybody ends the turn, as the server would settle each of those actions. */
function endTurn(state: GameState): GameState {
  const turnNumber = turnStatus(state).currentTurn
  return (['MOVEMENT', 'RESEARCH'] as const).reduce(
    (at, upToPhase) => at.players.reduce(
      (next, { playerId }) => (next.active ? settleVictory(next, unwrap(markPhasesDone(next, { playerId, turnNumber, upToPhase }))) : next),
      at),
    state)
}

const THE_END = 'The game ends when this turn is over'

describe('the economic victory', () => {
  it('ends the game at 15 coins once the turn is over, names the winner and says why', () => {
    const before = sheet(computerGame(), 14)
    const acted = sheet(before, 15)
    const after = settleVictory(before, acted)
    expect(COINS_FOR_ECONOMIC_VICTORY).toBe(15)
    expect(after).toMatchObject({ active: true, winner: null, reachedVictories: [{ playerId: CASH1981, kind: 'economic', turnNumber: 1 }] })
    expect(added(acted, after)).toEqual([`System: cash1981 has 15 coins: an Economic victory. ${THE_END}`])
    // The computer's move is settled by itself and again by the server: nothing is said twice
    expect(settleVictory(before, after)).toBe(after)

    const over = endTurn(after)
    expect(over).toMatchObject({ active: false, winner: 'cash1981' })
    expect(over).not.toHaveProperty('winners')
    expect(lines(over).slice(-2)).toEqual([
      'System: cash1981 won the game! Congratulations!',
      'System: cash1981 has 15 coins: the economic victory Ended this game',
    ])
  })

  it('still counts when the coin is spent again before the turn is over', () => {
    const before = sheet(computerGame(), 14)
    const reached = settleVictory(before, sheet(before, 15))
    const over = endTurn(settleVictory(reached, sheet(reached, 12)))
    expect(over).toMatchObject({ active: false, winner: 'cash1981' })
    expect(lines(over).at(-1)).toBe('System: cash1981 reached 15 coins during the turn: the economic victory Ended this game')
  })

  it('does nothing at 14 coins: the very same state comes back', () => {
    const before = sheet(computerGame(), 13)
    const acted = sheet(before, 14)
    expect(settleVictory(before, acted)).toBe(acted)
  })

  it('keeps a spent 15th coin when something unrelated is taken back', () => {
    const start = put(computerGame(), KARANDRAS1, 'figures/bluearmy', 5, 5)
    const before = sheet(start, 14)
    const reached = settleVictory(before, sheet(before, 15))
    const spent = settleVictory(reached, sheet(reached, 14))
    const undone = settleVictory(spent, unwrap(undoBoardChange(put(spent, KARANDRAS1, 'figures/bluescout', 6, 6), KARANDRAS1)))
    expect(undone.reachedVictories).toHaveLength(1)
  })

  it.each([
    ['a loot taking is taken back', (state: GameState, taken: boolean): GameState =>
      ({ ...state, lootClaims: [{ id: 'one', taken: taken ? [{}] : [] }] as never })],
    ['the action is cancelled', (state: GameState, taken: boolean): GameState =>
      ({ ...state, cancellations: { floorTurn: 1, sealedThrough: 0, requests: [], events: (taken ? [] : [{}]) as never } })],
  ])('takes the victory back with the 15th coin when %s', (_name, mark) => {
    const before = sheet(computerGame(), 14)
    const reached = mark(settleVictory(before, sheet(before, 15)), true)
    const back = mark(sheet(reached, 14), false)
    expect(settleVictory(reached, back).reachedVictories).toEqual([])
  })

  it('keeps the victory when a used-up loot claim is cleared away in the action that spends the coin', () => {
    const before = sheet(computerGame(), 14)
    const reached = { ...settleVictory(before, sheet(before, 15)), lootClaims: [{ id: 'old', taken: [{}] }] as never }
    const next = { ...sheet(reached, 14), lootClaims: [{ id: 'new', taken: [] }] as never }
    expect(settleVictory(reached, next).reachedVictories).toHaveLength(1)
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
    const reached = settleVictory(before, acted)
    expect(endTurn(reached).winner).toBe('cash1981')

    // Taking the move back takes the 15th coin, and the victory with it
    const undone = settleVictory(reached, unwrap(undoBoardChange(reached, KARANDRAS1)))
    expect(coins(undone)).toBe(14)
    expect(undone.reachedVictories).toEqual([])
    expect(endTurn(undone).active).toBe(true)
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
  it('counts Space Flight once it is revealed, and tells nobody while it is face down', () => {
    const start = computerGame()
    const hidden = hide(start, CASH1981, 'Space Flight')
    expect(settleVictory(start, hidden)).toBe(hidden)
    const revealed = unwrap(revealTech(hidden, { playerId: CASH1981, techName: 'Space Flight' }))
    const reached = settleVictory(hidden, revealed)
    expect(reached.active).toBe(true)
    expect(lines(reached).at(-1)).toBe(`System: cash1981 has reached a tech victory. ${THE_END}`)
    expect(endTurn(reached)).toMatchObject({ active: false, winner: 'cash1981' })
  })

  it('counts the Culture Victory space, not the space before', () => {
    const [at19, at20, at21] = [2, 1, 0].map((left) => computerGame({ step: CULTURE_VICTORY_STEP - left })) as [GameState, GameState, GameState]
    expect(settleVictory(at19, at20)).toBe(at20)
    const over = endTurn(settleVictory(at20, at21))
    expect(over).toMatchObject({ active: false, winner: 'cash1981' })
    expect(lines(over).at(-1)).toBe('System: cash1981 reached the Culture Victory space: the culture victory Ended this game')
  })
})

describe('several who reach a victory in one turn', () => {
  /** Both have chosen Space Flight, and the last seat still has to end Research. */
  function researchTurn(prepare: (state: GameState) => GameState = (state) => state): GameState {
    let state = prepare(computerGame())
    for (const { playerId } of state.players) state = unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    for (const playerId of [KARANDRAS1, CHUL]) state = chooseAnyway(state, playerId, 'Space Flight')
    return state
  }
  const end = (before: GameState): GameState =>
    turnOrderOf(before).reduce(
      (state, { playerId }) => settleVictory(state, unwrap(markPhasesDone(state, { playerId, turnNumber: 1, upToPhase: 'RESEARCH' }))),
      before)
  const score = (state: GameState, playerId: string): number => victoryScore(state, me(state, playerId))

  it('share it at the same Victory Score', () => {
    const won = end(researchTurn())
    expect(score(won, KARANDRAS1)).toBe(score(won, CHUL))
    expect(won.active).toBe(false)
    expect([...(won.winners ?? [])].sort()).toEqual(['Chul', 'Karandras1'])
    expect(won.winner).toBe(won.winners?.join(', '))
    expect(lines(won).at(-1)).toContain('share the victory Ended this game')
  })

  it('give it to the highest Victory Score, and say the scores', () => {
    const won = end(researchTurn((state) => sheet(state, 3, CHUL)))
    expect(score(won, CHUL)).toBe(score(won, KARANDRAS1) + 3)
    expect(won).toMatchObject({ active: false, winner: 'Chul' })
    expect(lines(won).some((line) => line.startsWith('System: Victory scores: '))).toBe(true)
    expect(lines(won).at(-1)).toBe('System: Chul researched Space Flight: the tech victory Ended this game')
  })

  it('counts wonders, an obsoleted one too, in the Victory Score', () => {
    const state = put(computerGame(), CASH1981, 'wonders/pyramids', 5, 5)
    const wonder = state.board.pieces.find((piece) => piece.assetId === 'wonders/pyramids')
    const owned = unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: wonder?.id ?? '', ownerId: CASH1981 }))
    const obsoleted = unwrap(setWonderOwner(owned, { playerId: CHUL, pieceId: wonder?.id ?? '', ownerId: null, disable: true }))
    expect(score(owned, CASH1981)).toBe(score(computerGame(), CASH1981) + 1)
    expect(score(obsoleted, CASH1981)).toBe(score(owned, CASH1981))
  })

  it('says nothing new of a victory from an earlier move when the next action is made', () => {
    const before = sheet(computerGame(), 14)
    const reached = settleVictory(before, sheet(before, 15))
    const next = sheet(reached, 16)
    expect(settleVictory(reached, next)).toBe(next)
    for (const playerId of [CASH1981]) expect(victoriesReached(reached, next, playerId)).toEqual([])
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
    expect(endTurn(settleVictory(before, acted))).toMatchObject({ active: false, winner: 'cash1981', endVote: null, kick: null, readyCheck: null })
  })
})
