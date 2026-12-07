/**
 * The trade icons printed on the Japan start tile (issue #393). The tile has 8 trade icons; the one on
 * the bottom row, third square, was missing from `tile-icons.json`, so a capital whose outskirts held it
 * counted one trade too few.
 */

import { describe, expect, it } from 'vitest'

import { placePiece } from '../src/actions/board.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import type { Rotation } from '../src/board.js'
import { cityProductionsOf } from '../src/city-production.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { CASH1981, firstCivGame } from './fixture.js'

/** The Japan tile in the first slot, turned by `rotation`, with a red capital on C2 (column 2, row 1). */
function japanWithCapitalOnC2(rotation: Rotation): GameState {
  const base = firstCivGame()
  const slot = base.board.slots[0]
  if (slot === undefined) throw new Error('board has no slots')
  const [x, y] = slotOrigin(base.board, slot)
  const tiled = unwrap(placePiece(base, { playerId: CASH1981, assetId: 'tiles/japan', x, y, rotation }))
  const city = findBoardAsset('cities/redcity2')
  if (city === undefined) throw new Error('no city asset')
  return unwrap(
    placePiece(tiled, {
      playerId: CASH1981,
      assetId: 'cities/redcity2',
      x: 2 * SQUARE_SIZE + (SQUARE_SIZE - city.width) / 2,
      y: mapTop(tiled.board) + SQUARE_SIZE + (SQUARE_SIZE - city.height) / 2,
    }),
  )
}

function tradeAround(state: GameState): number {
  const player = findPlayer(state, CASH1981)
  if (player === undefined) throw new Error('no Cash')
  return cityProductionsOf(state, player).reduce((sum, city) => sum + city.trade.outskirts, 0)
}

describe('Japan start tile trade icons', () => {
  it('counts 3 trade around a capital on C2 when the tile is turned 180 degrees', () => {
    expect(tradeAround(japanWithCapitalOnC2(180))).toBe(3)
  })

  it('still counts 3 trade around a capital on C2 as printed', () => {
    expect(tradeAround(japanWithCapitalOnC2(0))).toBe(3)
  })
})
