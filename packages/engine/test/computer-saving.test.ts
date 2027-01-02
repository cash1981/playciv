/** Trade is saved for a level III tech rather than spent on less (human, 2027-01-02). */

import { describe, expect, it } from 'vitest'

import { placePiece } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { findBoardAsset, mapTop, slotOrigin, SQUARE_SIZE } from '../src/board.js'
import { phaseMoves } from '../src/computer/candidates.js'
import { evaluate, readMap } from '../src/computer/evaluate.js'
import { computerStep } from '../src/computer/choose.js'
import { breaksSavings, waitsForSavings, worthBreakingSavings } from '../src/computer/strategy.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { unwrap } from '../src/result.js'
import { turnStatus } from '../src/turn.js'
import type { GameState, Playerhand } from '../src/state.js'
import { tradeAroundCitiesOf } from '../src/trade-collection.js'

import { player } from './assisted-fixture.js'
import { CASH1981, firstCivGame } from './fixture.js'

/** A capital on a map of real tiles, and the trade it has in hand. */
function game(trade: number, techs: readonly string[] = ['Pottery', 'Writing', 'Currency', 'Navy', 'Construction', 'Mathematics']): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  let state: GameState = {
    ...base,
    players: base.players.map((each, index) => ({
      ...each,
      color: colours[index] ?? 'Yellow',
      stats: { ...each.stats, trade },
      techsChosen: each.playerId !== CASH1981 ? each.techsChosen
        : techs.map((name) => ({ ...base.techs.find((tech) => tech.name === name)!, hidden: false, ownerId: CASH1981 })),
    })),
  }
  for (const slot of state.board.slots) {
    const [x, y] = slotOrigin(state.board, slot)
    state = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/tile05', x, y }))
  }
  const asset = findBoardAsset('cities/redcapital2')!
  state = unwrap(placePiece(state, {
    playerId: CASH1981,
    assetId: asset.id,
    x: Math.round(5 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + 5 * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }))
  return unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
}

const me = (state: GameState): Playerhand => player(state)
const income = (() => {
  const probe = game(0)
  return tradeAroundCitiesOf(probe, me(probe))
})()
/** The game with `trade` in hand once the turn's collection is in. */
const holding = (trade: number, techs?: readonly string[]): GameState => game(trade - income, techs)
/** One collection short of a level III tech (16). */
const short = 16 - income
const banking = { name: 'Banking', level: 3 }

/** The same position with `spent` less trade. */
const without = (state: GameState, spent: number): GameState => ({
  ...state,
  players: state.players.map((each) => each.playerId !== CASH1981 ? each : { ...each, stats: { ...each.stats, trade: each.stats.trade - spent } }),
})

describe('saving for a level III tech', () => {
  it('scores the trade it keeps above spending it, on whatever', () => {
    const map = readMap(game(0).board)
    const score = (position: GameState): number => evaluate(position, CASH1981, DEFAULT_WEIGHTS, map)
    for (let trade = short; trade < 16; trade++) {
      const state = holding(trade)
      expect(score(state)).toBeGreaterThan(score(without(state, 3)))
      expect(score(state)).toBeGreaterThan(score(without(state, 6)))
      expect(score(without(state, -1))).toBeGreaterThan(score(state))
    }
  })

  it('buys nothing cheaper while one more collection reaches it', () => {
    const state = holding(short)
    expect(me(state).stats.trade).toBeLessThan(16)
    expect(waitsForSavings(state, me(state), { name: 'Agriculture', level: 1 })).toBe(true)
    expect(waitsForSavings(state, me(state), banking)).toBe(false)
    const researched = phaseMoves(unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' })), CASH1981, 'RESEARCH')
    // Only what the saving is for is left, and it cannot be paid for yet: the turn ends without research
    const offered = researched.flatMap((move) => (move.kind === 'research' ? [state.techs.find((tech) => tech.name === move.techName)!.level] : []))
    expect(offered.filter((level) => level < 3)).toEqual([])
  })

  it('saves nothing when it is further off, or the pyramid has no room for it', () => {
    expect(income).toBeGreaterThan(0)
    const far = holding(short - 1)
    expect(waitsForSavings(far, me(far), { name: 'Agriculture', level: 1 })).toBe(false)
    const narrow = holding(short, ['Pottery', 'Writing'])
    expect(waitsForSavings(narrow, me(narrow), { name: 'Agriculture', level: 1 })).toBe(false)
    expect(breaksSavings(narrow, me(narrow), 6)).toBe(false)
  })

  it('keeps the tech within reach through City Management, whether the trade pays for it already or one collection away', () => {
    for (let trade = short; trade <= 16 + 5; trade++) {
      // The others are through Trade as well, so City Management is everyone's
      let state = holding(trade)
      for (const each of state.players) state = unwrap(markPhasesDone(state, { playerId: each.playerId, turnNumber: 1, upToPhase: 'TRADE' }))
      for (let moves = 0; moves < 20; moves++) {
        const step = computerStep(state, CASH1981, undefined, DEFAULT_WEIGHTS, 'full')
        if (!step.ok) break
        state = step.value.state
        if (turnStatus(state).players.find((each) => each.playerId === CASH1981)!.phase !== 'CM') break
      }
      // What pays for it now still does; what is one collection away still is
      const needed = trade >= 16 ? 16 : short
      expect({ trade, enough: me(state).stats.trade >= needed }).toEqual({ trade, enough: true })
    }
  })

  it('lets the trade go only for what matters more than the tech', () => {
    const state = holding(short)
    const may = (position: GameState, action: string, risk: number): boolean => worthBreakingSavings(position, CASH1981, action, risk, DEFAULT_WEIGHTS)
    // A little safer is not enough; much safer is
    expect(may(state, 'build', -1)).toBe(false)
    expect(may(state, 'build', -DEFAULT_WEIGHTS.army! - 1)).toBe(true)
    // Culture waits for the first level III tech only
    expect(may(state, 'cultureAdvance', 0)).toBe(false)
    expect(may(holding(short, ['Pottery', 'Writing', 'Currency', 'Navy', 'Construction', 'Mathematics', 'Banking']), 'cultureAdvance', 0)).toBe(true)
    // A rival about to win its economic victory
    const rich: GameState = {
      ...state,
      players: state.players.map((each) => each.playerId === CASH1981 ? each
        : { ...each, stats: { ...each.stats, coinSources: { ...each.stats.coinSources, sheet: 14 } } }),
    }
    expect(may(rich, 'build', 0)).toBe(true)
  })

  it('counts as spending it only what puts the tech out of reach', () => {
    const state = holding(short)
    expect(breaksSavings(state, me(state), 6)).toBe(true)
    expect(breaksSavings(state, me(state), 0)).toBe(false)
    // One trade short of saving, the same amount is free to spend
    const far = holding(short - 1)
    expect(breaksSavings(far, me(far), 6)).toBe(false)
    // With the trade for it already, only what leaves enough may be hurried
    const ready = holding(20)
    expect(breaksSavings(ready, me(ready), 3)).toBe(false)
    expect(breaksSavings(ready, me(ready), 9)).toBe(true)
  })
})
