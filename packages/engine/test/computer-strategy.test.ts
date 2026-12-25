/** What a player who knows the game advised the computer (human, 2026-12-26), one test for each piece. */

import { describe, expect, it } from 'vitest'

import { computerStep } from '../src/computer/choose.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { selfPlay } from '../src/computer/self-play.js'
import {
  cityHurry, coinSafety, cultureStepsWorth, earlyCityWorth, guardedFear, openingWorth, techPathWorth,
} from '../src/computer/strategy.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { Weights } from '../src/computer/weights.js'
import { cityProductionsOf } from '../src/city-production.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'
import { setupViewOf } from '../src/setup.js'

const tech = (name: string, level: number) => ({ name, level })
const weights: Weights = { ...DEFAULT_WEIGHTS, openingTrade: 2, earlyCity: 9, techPath: 5, lootRisk: 0.5, techFirst: 0.6, guard: 0.5 }

describe('the advice, piece by piece', () => {
  it('wants trade in the opening, double up to what setup should give, and then no longer', () => {
    const at = (trade: number, turn = 1) => openingWorth(turn, trade, [], weights)
    expect(at(3) - at(2)).toBe(2 * (at(4) - at(3)))
    expect(at(6)).toBeGreaterThan(at(3))
    expect(at(7)).toBe(at(6))
    expect(at(6, 4)).toBe(0)
  })

  it('makes up for a weak start with a policy that brings trade or coins', () => {
    for (const name of ['Expansionsim', 'Organized Religion']) {
      expect(openingWorth(1, 2, [name], weights)).toBeGreaterThan(openingWorth(1, 2, [], weights))
      expect(openingWorth(1, 3, [name], weights)).toBe(openingWorth(1, 3, [], weights))
    }
  })

  it('wants cities early, up to three, and hurries to them', () => {
    expect(earlyCityWorth(2, 2, weights)).toBeGreaterThan(earlyCityWorth(2, 1, weights))
    expect(earlyCityWorth(2, 4, weights)).toBe(earlyCityWorth(2, 3, weights))
    expect(earlyCityWorth(9, 3, weights)).toBe(0)
    expect(cityHurry(2, 1, weights)).toBeGreaterThan(1)
    expect(cityHurry(2, 3, weights)).toBe(1)
    expect(cityHurry(8, 1, weights)).toBe(1)
  })

  it('takes Irrigation as the first level 2 tech, and values incense with Chivalry and Metal Casting', () => {
    const base = [tech('Pottery', 1), tech('Currency', 1), tech('Writing', 1)]
    const worth = (name: string, level: number, incense = false) => techPathWorth([...base, tech(name, level)], incense, weights) - techPathWorth(base, incense, weights)
    expect(worth('Irrigation', 2)).toBeGreaterThan(0)
    expect(worth('Democracy', 2)).toBeLessThan(0)
    expect(worth('Metalworking', 1)).toBeGreaterThan(0)
    const withIrrigation = [...base, tech('Irrigation', 2)]
    expect(techPathWorth([...withIrrigation, tech('Democracy', 2)], false, weights)).toBe(techPathWorth(withIrrigation, false, weights))
    expect(worth('Chivalry', 2, true)).toBeGreaterThan(worth('Chivalry', 2, false))
    expect(worth('Metal Casting', 3, true)).toBeGreaterThan(worth('Metal Casting', 3, false))
  })

  it('counts on its coins less the likelier they are to be looted', () => {
    expect(coinSafety(0, weights)).toBe(1)
    expect(coinSafety(0.8, weights)).toBeLessThan(coinSafety(0.2, weights))
  })

  it('holds the costly culture steps back until it has a level 3 tech', () => {
    expect(cultureStepsWorth(3, false, weights)).toBe(3)
    expect(cultureStepsWorth(12, false, weights)).toBeLessThan(12)
    expect(cultureStepsWorth(12, true, weights)).toBe(12)
  })

  it('fears an attack more the nearer it is to a culture victory', () => {
    expect(guardedFear(0, weights)).toBe(weights.fear)
    expect(guardedFear(18, weights)).toBeGreaterThan(guardedFear(9, weights))
  })

  it('switches off completely with its numbers at 0', () => {
    const off = { ...weights, openingTrade: 0, earlyCity: 0, techPath: 0, lootRisk: 0, techFirst: 0, guard: 0 }
    expect(openingWorth(1, 6, ['Expansionsim'], off)).toBe(0)
    expect(earlyCityWorth(1, 3, off)).toBe(0)
    expect(cityHurry(1, 1, off)).toBe(1)
    expect(techPathWorth([tech('Irrigation', 2)], true, off)).toBe(0)
    expect(coinSafety(1, off)).toBe(1)
    expect(cultureStepsWorth(12, false, off)).toBe(12)
    expect(guardedFear(18, off)).toBe(off.fear)
  })
})

describe('the computer following the advice', () => {
  /** The trade of a player's cities, as setup counts it. */
  const tradeOf = (state: GameState, playerId: string): number => {
    const player = findPlayer(state, playerId)
    return player === undefined ? 0 : cityProductionsOf(state, player).reduce((sum, city) => sum + city.trade.outskirts, 0)
  }

  it('puts its capital where setup gives 3 trade, whenever some square does', () => {
    let chosen = 0
    for (let game = 0; game < 4; game++) {
      selfPlay({
        seed: `advice-capital-${game}`,
        weights: [weights, weights],
        maxTurns: 1,
        step: (state, _seat, playerId) => {
          const step = computerStep(state, playerId, undefined, weights)
          if (step.ok && step.value.move?.kind === 'setCapital') {
            const player = findPlayer(state, playerId)
            const squares = player === undefined ? [] : setupViewOf(state, player)?.steps.find((candidate) => candidate.id === 'capital')?.squares ?? []
            const best = Math.max(...squares.map(({ column, row, direction }) => tradeOf(unwrap(
              applyComputerMove(state, playerId, { kind: 'setCapital', column, row, ...(direction === undefined ? {} : { direction }) }),
            ), playerId)))
            expect(tradeOf(step.value.state, playerId)).toBeGreaterThanOrEqual(Math.min(3, best))
            chosen++
          }
          return step
        },
      })
    }
    expect(chosen).toBe(8)
  }, 120_000)
})
