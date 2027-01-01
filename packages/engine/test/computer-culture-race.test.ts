/** What a game a person won on culture showed the computer to lack (human, 2027-01-01), one test for each piece. */
import { beforeAll, describe, expect, it } from 'vitest'

import { cityCenterCells, mapCellOf } from '../src/blockade.js'
import type { Cell } from '../src/blockade.js'
import { CULTURE_VICTORY_STEP, cultureCellCenter, findBoardAsset } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { squareCentre } from '../src/build-options.js'
import { phaseMoves, phaseToPlay } from '../src/computer/candidates.js'
import { computerStep } from '../src/computer/choose.js'
import { citySites, evaluate, raceOf, racesOf, readMap } from '../src/computer/evaluate.js'
import { selfPlay } from '../src/computer/self-play.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { Weights } from '../src/computer/weights.js'
import { cultureMarkerOf } from '../src/culture-track.js'
import { figureKindOf } from '../src/disband.js'
import { figureBelongsTo } from '../src/movement.js'
import { findPlayer } from '../src/state.js'
import type { GameState, InvestmentCard, Playerhand } from '../src/state.js'
import { turnStatus } from '../src/turn.js'

import { CASH1981 } from './fixture.js'
import { me, sotTurn } from './sot-fixture.js'

const weights: Weights = { ...DEFAULT_WEIGHTS, civilizations: {}, raid: 0.6, arm: 1, weakCity: 0.5, attrit: 0.15, arts: 4.5 }

/** The first city phase of a game: both have a capital, an army and a scout. */
let early: { state: GameState; playerId: string; rivalId: string }
beforeAll(() => {
  selfPlay({
    seed: 'culture-race',
    weights: [weights, weights],
    maxTurns: 1,
    step: (state, _seat, playerId) => {
      if (early === undefined && phaseToPlay(state, playerId) === 'CM') {
        early = { state, playerId, rivalId: state.players.find((player) => player.playerId !== playerId)!.playerId }
      }
      return computerStep(state, playerId, undefined, weights)
    },
  })
}, 120_000)

const changed = (state: GameState, playerId: string, change: (player: Playerhand) => Partial<Playerhand>): GameState => ({
  ...state,
  players: state.players.map((player) => (player.playerId === playerId ? { ...player, ...change(player) } : player)),
})
const moved = (state: GameState, pieceId: string, x: number, y: number): GameState => ({
  ...state,
  board: { ...state.board, pieces: state.board.pieces.map((piece) => (piece.id === pieceId ? { ...piece, x: x - piece.width / 2, y: y - piece.height / 2 } : piece)) },
})
const onStep = (state: GameState, playerId: string, step: number): GameState => {
  const marker = cultureMarkerOf(state, findPlayer(state, playerId)!)!.piece
  const { x, y } = cultureCellCenter(state.board, step)
  return moved(state, marker.id, x, y)
}
const armyOf = (state: GameState, playerId: string): BoardPiece =>
  state.board.pieces.find(
    (piece) => piece.category === 'figure' && figureKindOf(piece) === 'army' && figureBelongsTo(findPlayer(state, playerId)!, piece) && mapCellOf(state.board, piece) !== null,
  )!
const on = (state: GameState, pieceId: string, cell: Cell): GameState => {
  const { x, y } = squareCentre(state.board, cell)
  return moved(state, pieceId, x, y)
}
const added = (state: GameState, off: Partial<Weights>): number => {
  const map = readMap(state.board)
  return evaluate(state, early.playerId, weights, map) - evaluate(state, early.playerId, { ...weights, ...off }, map)
}

describe('an opponent on the way to a culture victory', () => {
  it('counts as racing long before the victory is near', () => {
    const race = (step: number) => raceOf(onStep(early.state, early.rivalId, step), findPlayer(early.state, early.rivalId)!)
    expect(race(7)).toBe(0)
    expect(race(10)).toBeGreaterThan(0)
    expect(race(14)).toBeGreaterThan(race(10))
    expect(race(CULTURE_VICTORY_STEP)).toBe(1)
  })

  /** The rival's army in the open, `away` squares to the side of the computer's. */
  const apart = (step: number, away: number): GameState => {
    const { state, playerId, rivalId } = early
    const mine = mapCellOf(state.board, armyOf(state, playerId))!
    const theirs = { column: mine.column + (mine.column >= away ? -away : away), row: mine.row }
    return on(onStep(state, rivalId, step), armyOf(state, rivalId).id, theirs)
  }

  it('is hunted for its units even when it is not racing, the more the nearer it is', () => {
    const hunt = (away: number) => added(apart(3, away), { attrit: 0 })
    expect(hunt(2)).toBeGreaterThan(hunt(5))
    expect(hunt(5)).toBeGreaterThan(0)
  })

  it('is gone after, the more the nearer its figure is', () => {
    expect(added(apart(3, 2), { raid: 0 })).toBe(0)
    expect(added(apart(14, 2), { raid: 0 })).toBeGreaterThan(added(apart(14, 5), { raid: 0 }))
    expect(added(apart(18, 2), { raid: 0 })).toBeGreaterThan(added(apart(14, 2), { raid: 0 }))
  })

  /** What going after them adds to the position. */
  const pull = (state: GameState): number => added(state, { raid: 0, attrit: 0 })
  /** Loot of the computer's from the rival, with `remaining` still to take and its last taking in `turn`. */
  const withClaim = (state: GameState, remaining: number, turn?: number): GameState => ({
    ...state,
    lootClaims: [{
      id: 'claim', winnerId: early.playerId, loserId: early.rivalId, total: 2, remaining, source: 'battle', square: '', mongolBonus: false,
      taken: turn === undefined ? [] : [{ effect: 'trade', amount: 3, cost: 1, logId: 'log', turnNumber: turn }], rng: state.rng,
    }],
  } as unknown as GameState)

  it('counts loot won this turn the same, taken or not, and lets go of it the turn after', () => {
    const state = apart(14, 5)
    const turn = turnStatus(state).currentTurn
    const open = pull(withClaim(state, 2))
    expect(open).toBeGreaterThan(pull(state))
    expect(pull(withClaim(state, 1, turn))).toBe(open)
    expect(pull(withClaim(state, 0, turn))).toBe(open)
    expect(pull(withClaim(state, 0, turn - 1))).toBe(pull(state))
  })

  it('never likes a rival better for having one coin more', () => {
    const rich = (coins: number) => changed(apart(3, 2), early.rivalId, (player) => ({
      stats: { ...player.stats, coinSources: { ...player.stats.coinSources, bank: coins } },
    }))
    const races = racesOf(rich(9), early.playerId)
    const worth = (coins: number) => evaluate(rich(coins), early.playerId, weights, readMap(rich(coins).board), races)
    expect(worth(8)).toBeGreaterThanOrEqual(worth(9))
  })

  const without = (state: GameState, pieceId: string): GameState => ({
    ...state,
    board: { ...state.board, pieces: state.board.pieces.filter((piece) => piece.id !== pieceId) },
  })
  const rivalScout = (): BoardPiece => early.state.board.pieces.find(
    (piece) => piece.category === 'figure' && figureKindOf(piece) === 'scout' &&
      figureBelongsTo(findPlayer(early.state, early.rivalId)!, piece) && mapCellOf(early.state.board, piece) !== null,
  )!

  it('goes after a scout with no army beside it, and less after an army it would likely lose to', () => {
    const { state, playerId, rivalId } = early
    const mine = mapCellOf(state.board, armyOf(state, playerId))!
    const beside = { column: mine.column, row: mine.row + (mine.row >= 2 ? -2 : 2) }
    const guarded = without(apart(14, 2), rivalScout().id)
    const strong = changed(guarded, rivalId, (player) => ({
      items: [...player.items, ...state.items.flatMap((item) => (item.kind === 'artillery' ? [{ ...item, attack: 9, health: 9, ownerId: rivalId }] : [])).slice(0, 6)],
    }))
    expect(pull(strong)).toBeLessThan(pull(guarded))
    const scouted = on({ ...strong, board: { ...strong.board, pieces: [...strong.board.pieces, rivalScout()] } }, rivalScout().id, beside)
    expect(pull(scouted)).toBeGreaterThan(pull(strong))
  })

  it('does not take an army on the second square of a metropolis for one in the open', () => {
    const { state, rivalId } = early
    const colour = findPlayer(state, rivalId)!.color!.toLowerCase()
    const asset = findBoardAsset(`cities/${colour}metropolis2`)!
    const capital = state.board.pieces.find((piece) => piece.category === 'city' && piece.assetId.includes(colour))!
    const alone = onStep(without(state, rivalScout().id), rivalId, 14)
    const grown: GameState = {
      ...alone,
      board: { ...alone.board, pieces: alone.board.pieces.map((piece) => (piece.id === capital.id
        ? { ...piece, assetId: asset.id, path: asset.path, width: asset.width, height: asset.height }
        : piece)) },
    }
    const cells = cityCenterCells(grown.board, grown.board.pieces.find((piece) => piece.id === capital.id)!)!
    expect(cells).toHaveLength(2)
    for (const cell of cells) expect(pull(on(grown, armyOf(grown, rivalId).id, cell))).toBe(0)
  })

  it('makes units worth more', () => {
    expect(added(apart(3, 4), { arm: 0 })).toBe(0)
    expect(added(apart(14, 4), { arm: 0 })).toBeGreaterThan(0)
  })
})

describe('investing', () => {
  const cards = (stats: Partial<Record<InvestmentCard, number>>): readonly string[] => {
    const state = sotTurn({ stats: { coinSources: { ...me(sotTurn()).stats.coinSources, sheet: 2 }, ...stats } })
    const chosen = phaseMoves(state, CASH1981, 'SOT').flatMap((move) =>
      move.kind === 'action' && move.action === 'invest' ? [(move.payload as { card: string }).card] : [])
    return [...new Set(chosen)].sort()
  }

  it('takes the best cards that can still use a marker: arms and arts, then education, then infrastructure', () => {
    expect(cards({})).toEqual(['efta', 'mic'])
    expect(cards({ mic: 6 })).toEqual(['efta'])
    expect(cards({ mic: 6, efta: 4 })).toEqual(['pe'])
    expect(cards({ mic: 6, efta: 4, pe: 9 })).toEqual(['infra'])
    expect(cards({ infra: 3, mic: 6, efta: 4, pe: 9 })).toEqual(['efta', 'infra', 'mic', 'pe'])
  })

  it('counts Endowment for the Arts for more the further it is on the culture track', () => {
    const at = (step: number, efta: number) => {
      const state = changed(onStep(early.state, early.playerId, step), early.playerId, (player) => ({ stats: { ...player.stats, efta } }))
      return added(state, { arts: 0 })
    }
    expect(at(0, 0)).toBe(0)
    expect(at(0, 1)).toBeGreaterThan(0)
    expect(at(10, 1)).toBeGreaterThan(at(0, 1))
    expect(at(0, 5)).toBe(at(0, 4))
  })

  it('counts the first of the two markers the Military-Industrial Complex needs', () => {
    const at = (mic: number) => {
      const state = changed(early.state, early.playerId, (player) => ({ stats: { ...player.stats, mic } }))
      return evaluate(state, early.playerId, weights, readMap(state.board))
    }
    expect(at(1)).toBeGreaterThan(at(0))
    expect(at(2)).toBeGreaterThan(at(1))
  })
})

describe('a city with little production', () => {
  it('is worth less to found', () => {
    const { board } = early.state
    const known = readMap(board)
    const poor = { ...known, squares: new Map([...known.squares].map(([key, square]) => [key, { ...square, hammers: 0 }])) }
    for (const site of citySites(board, poor, weights)) expect(site.quality).toBe(0.5)
    for (const site of citySites(board, poor, { ...weights, weakCity: 0 })) expect(site.quality).toBe(1)
    const rich = { ...known, squares: new Map([...known.squares].map(([key, square]) => [key, { ...square, hammers: 2 }])) }
    for (const site of citySites(board, rich, weights)) expect(site.quality).toBe(1)
  })

  it('counts for less once it stands', () => {
    const { board } = early.state
    const known = readMap(board)
    const poor = { ...known, squares: new Map([...known.squares].map(([key, square]) => [key, { ...square, hammers: 0 }])) }
    expect(evaluate(early.state, early.playerId, weights, poor)).toBeLessThan(evaluate(early.state, early.playerId, { ...weights, weakCity: 0 }, poor))
  })
})
