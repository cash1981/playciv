/** What a player who knows the game advised the computer (human, 2026-12-26), one test for each piece. */

import { describe, expect, it } from 'vitest'

import { computerStep } from '../src/computer/choose.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { selfPlay } from '../src/computer/self-play.js'
import {
  citiesFirst, cityHurry, coinSafety, cultureStepsWorth, earlyCityWorth, guardedFear, openingWorth, techPathWorth,
} from '../src/computer/strategy.js'
import type { TriedMove } from '../src/computer/strategy.js'
import { phaseMoves, phaseToPlay } from '../src/computer/candidates.js'
import { foundCityCheck, foundingFiguresOf } from '../src/city-founding.js'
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

describe('the order the figures move in while a city is missing', () => {
  /** The first movement moment of some game where `wanted` picks a move out of those the computer could make. */
  const momentWhere = (wanted: (state: GameState, playerId: string, tried: readonly TriedMove[]) => boolean) => {
    for (let game = 0; game < 40; game++) {
      let found: { state: GameState; playerId: string; tried: readonly TriedMove[] } | undefined
      selfPlay({
        seed: `advice-order-${game}`,
        weights: [weights, weights],
        maxTurns: 3,
        step: (state, _seat, playerId) => {
          if (found === undefined && phaseToPlay(state, playerId) === 'MOVEMENT') {
            const tried = phaseMoves(state, playerId, 'MOVEMENT').flatMap((move): TriedMove[] => {
              const next = applyComputerMove(state, playerId, move)
              return next.ok ? [{ move, score: 1, next: next.value }] : []
            })
            if (wanted(state, playerId, tried)) found = { state, playerId, tried }
          }
          return computerStep(state, playerId, undefined, weights)
        },
      })
      if (found !== undefined) return found
    }
    throw new Error('No game had such a moment')
  }

  const pieceOf = (state: GameState, id: string): string => state.board.pieces.find((piece) => piece.id === id)?.assetId ?? ''
  const movedBy = (state: GameState, move: TriedMove['move']): readonly string[] =>
    move.kind === 'travel' || move.kind === 'explore' ? move.pieceIds.map((id) => pieceOf(state, id)) : []
  const canFound = (state: GameState, playerId: string): boolean => {
    const player = findPlayer(state, playerId)
    return player !== undefined && foundingFiguresOf(state, player).some((figure) => foundCityCheck(state, player, figure).ok)
  }
  const reaches = ({ move, next }: TriedMove, playerId: string): boolean => move.kind === 'travel' && canFound(next, playerId)

  it('explores with the army before the scout moves, even when the scout move looks better', () => {
    const { state, playerId, tried } = momentWhere((state, playerId, tried) =>
      !canFound(state, playerId) && !tried.some((option) => reaches(option, playerId)) &&
      tried.some(({ move }) => move.kind === 'explore' && movedBy(state, move).every((asset) => asset.endsWith('army'))))
    const liked = tried.map((option) => ({ ...option, score: movedBy(state, option.move).some((asset) => asset.endsWith('scout')) ? 100 : -1 }))
    const { urged } = citiesFirst(state, playerId, liked, 0, weights)
    expect(urged?.move.kind).toBe('explore')
    expect(movedBy(state, urged!.move).every((asset) => asset.endsWith('army'))).toBe(true)
    expect(citiesFirst(state, playerId, liked, 0, { ...weights, earlyCity: 0 })).toEqual({ tried: liked })
  }, 120_000)

  it('takes the scout to a place for a city as soon as one is within reach, and leaves it there', () => {
    const { state, playerId, tried } = momentWhere((state, playerId, tried) =>
      !canFound(state, playerId) && tried.some((option) => reaches(option, playerId)))
    const { urged } = citiesFirst(state, playerId, tried, 0, weights)
    expect(urged && reaches(urged, playerId)).toBe(true)

    const there = urged!.next
    const scout = foundingFiguresOf(there, findPlayer(there, playerId)!).find((figure) => foundCityCheck(there, findPlayer(there, playerId)!, figure).ok)!
    const onwards = phaseMoves(there, playerId, 'MOVEMENT').map((move): TriedMove => ({ move, score: 1, next: there }))
    for (const { move } of citiesFirst(there, playerId, onwards, 0, weights).tried) {
      expect(move.kind === 'travel' || move.kind === 'explore' ? move.pieceIds : []).not.toContain(scout.id)
    }
  }, 120_000)
})
