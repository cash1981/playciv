/** Irrigation waits until its city can be founded, and the figure goes there first (human, 2027-01-02). */

import { describe, expect, it } from 'vitest'

import { placePiece } from '../src/actions/board.js'
import { findBoardAsset, mapTop, slotOrigin, SQUARE_SIZE } from '../src/board.js'
import { foundCityCheck, ownCityPieces } from '../src/city-founding.js'
import { phaseMoves } from '../src/computer/candidates.js'
import { citiesFirst, irrigationReady, plannedCityLimit, waitsForIrrigation } from '../src/computer/strategy.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { unwrap } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'

import { player } from './assisted-fixture.js'
import { CASH1981, firstCivGame } from './fixture.js'

type Cell = { readonly column: number; readonly row: number }

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  const dealt: GameState = {
    ...base,
    players: base.players.map((each, index) => ({ ...each, color: colours[index] ?? 'Yellow', stats: { ...each.stats, trade: 20 } })),
  }
  // The whole map explored, with real terrain: the same land tile on every slot
  return dealt.board.slots.reduce((state, slot) => {
    const [x, y] = slotOrigin(state.board, slot)
    return unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/tile05', x, y }))
  }, dealt)
}

function place(state: GameState, assetId: string, cell: Cell): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(placePiece(state, {
    playerId: CASH1981,
    assetId,
    x: Math.round(cell.column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + cell.row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }))
}

const apart = (a: Cell, b: Cell): boolean => Math.max(Math.abs(a.column - b.column), Math.abs(a.row - b.row)) >= 3

/** Three places for cities, three squares or more apart, and a square beside the first where none can be. */
function places(state: GameState): readonly [Cell, Cell, Cell] {
  const found: Cell[] = []
  for (let row = 1; row < 7 && found.length < 3; row++) {
    for (let column = 1; column < 15 && found.length < 3; column++) {
      const cell = { column, row }
      if (!found.every((other) => apart(other, cell))) continue
      const tried = place(state, 'figures/redscout', cell)
      const scout = tried.board.pieces.at(-1)!
      if (foundCityCheck(tried, player(tried), scout).ok) found.push(cell)
    }
  }
  if (found.length < 3) throw new Error('the covered map has no three places for cities')
  return [found[0]!, found[1]!, found[2]!]
}

const base = game()
const [first, second, third] = places(base)
const beside: Cell = { column: first.column + 1, row: first.row }
/** A capital and a second city, and the scout wherever the test puts it. */
const twoCities = place(place(base, 'cities/redcapital2', first), 'cities/redcity2', second)
const ready = place(twoCities, 'figures/redscout', third)
const notReady = place(twoCities, 'figures/redscout', beside)

const knowing = (state: GameState, names: readonly string[]): GameState => ({
  ...state,
  players: state.players.map((each) => each.playerId !== CASH1981 ? each : {
    ...each,
    techsChosen: names.map((name) => ({ ...state.techs.find((tech) => tech.name === name)!, hidden: false, ownerId: CASH1981 })),
  }),
})
const me = (state: GameState): Playerhand => player(state)
const irrigation = { name: 'Irrigation', level: 2 }
const chivalry = { name: 'Chivalry', level: 2 }

describe('the third city and its Irrigation', () => {
  it('plans for the third city once two stand, before it has Irrigation', () => {
    const one = place(base, 'cities/redcapital2', first)
    expect(plannedCityLimit(one, me(one))).toBe(2)
    expect(ownCityPieces(twoCities, me(twoCities))).toHaveLength(2)
    expect(plannedCityLimit(twoCities, me(twoCities))).toBe(3)
  })

  it('is ready only with figures where the third city can be founded', () => {
    expect(irrigationReady(ready, me(ready))).toBe(true)
    expect(irrigationReady(notReady, me(notReady))).toBe(false)
    const one = place(place(base, 'cities/redcapital2', first), 'figures/redscout', second)
    expect(irrigationReady(one, me(one))).toBe(false)
    // The second city and the third can both be founded in one Start of Turn
    const both = place(one, 'figures/redscout', third)
    expect(irrigationReady(both, me(both))).toBe(true)
  })

  it('holds Irrigation back until then, and the only level II room with it', () => {
    const oneRoom = knowing(notReady, ['Pottery', 'Writing'])
    expect(waitsForIrrigation(oneRoom, me(oneRoom), irrigation)).toBe(true)
    expect(waitsForIrrigation(oneRoom, me(oneRoom), chivalry)).toBe(true)
    expect(waitsForIrrigation(oneRoom, me(oneRoom), { name: 'Currency', level: 1 })).toBe(false)
    const twoRooms = knowing(notReady, ['Pottery', 'Writing', 'Currency'])
    expect(waitsForIrrigation(twoRooms, me(twoRooms), irrigation)).toBe(true)
    expect(waitsForIrrigation(twoRooms, me(twoRooms), chivalry)).toBe(false)
    // Ready: Irrigation is bought, and no other tech takes its room first
    const standing = knowing(ready, ['Pottery', 'Writing'])
    expect(waitsForIrrigation(standing, me(standing), irrigation)).toBe(false)
    expect(waitsForIrrigation(standing, me(standing), chivalry)).toBe(true)
    const owned = knowing(notReady, ['Pottery', 'Writing', 'Currency', 'Irrigation'])
    expect(waitsForIrrigation(owned, me(owned), chivalry)).toBe(false)
  })

  it('never keeps the last room of the level II row', () => {
    const full = knowing(notReady, ['Pottery', 'Writing', 'Currency', 'Navy', 'Masonry', 'Chivalry', 'Mathematics', 'Construction'])
    expect(waitsForIrrigation(full, me(full), { name: 'Logistics', level: 2 })).toBe(false)
  })

  it('counts a card placed in the pyramid, as Research does', () => {
    const one = knowing(notReady, ['Pottery', 'Writing'])
    const placed: GameState = {
      ...one,
      players: one.players.map((each) => each.playerId !== CASH1981 ? each : { ...each, pyramidPlacements: [{ level: 1 } as unknown as Playerhand['pyramidPlacements'][number]] }),
    }
    expect(waitsForIrrigation(placed, me(placed), chivalry)).toBe(false)
  })

  it('waits for nothing once no third city can be founded anywhere', () => {
    // Another player's cities all over the map leave no square three from every city, and nothing is left to uncover
    let full = base
    for (let row = 1; row < base.board.rows; row += 4) {
      for (let column = 1; column < base.board.columns; column += 4) full = place(full, 'cities/bluecity2', { column, row })
    }
    const walled = knowing(place(place(full, 'cities/redcapital2', first), 'cities/redcity2', second), ['Pottery', 'Writing'])
    expect(waitsForIrrigation(walled, me(walled), irrigation)).toBe(false)
    expect(waitsForIrrigation(walled, me(walled), chivalry)).toBe(false)
  })

  it('offers the computer Irrigation to research only when it is ready', () => {
    const researched = (state: GameState): readonly string[] => {
      const open = unwrap(markPhasesDone(knowing(state, ['Pottery', 'Writing']), { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' }))
      return phaseMoves(open, CASH1981, 'RESEARCH').flatMap((move) => (move.kind === 'research' ? [move.techName] : []))
    }
    expect(researched(ready)).toContain('Irrigation')
    expect(researched(notReady)).not.toContain('Irrigation')
    expect(researched(notReady)).toContain('Currency')
  })

  it('keeps the scout on the place for the third city before it has Irrigation', () => {
    const away = { move: { kind: 'travel' as const, pieceIds: [ready.board.pieces.at(-1)!.id], column: third.column, row: third.row, route: [] }, score: 1, next: ready }
    const { tried } = citiesFirst(ready, CASH1981, [away], 0, { ...DEFAULT_WEIGHTS, earlyCity: 9 })
    expect(tried).toEqual([])
  })
})
