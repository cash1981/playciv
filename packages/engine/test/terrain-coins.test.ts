/**
 * The Terrain coin counter reads the printed coin icons a player controls: the squares in the outskirts of their
 * cities and the squares their scouts stand in, none under an enemy figure (base rules p. 26, "Coins on the Map").
 * The civilization tiles with a coin: Aztec (row 1, column 1 as printed), Germany (3, 0), Japan (2, 0), Spain (3, 3).
 */

import { describe, expect, it } from 'vitest'

import { placePiece } from '../src/actions/board.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import type { Rotation } from '../src/board.js'
import { coinSourcesOf, terrainCoinsOf } from '../src/coins.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'

/** A tile in the first slot, turned by `rotation`. */
function withTile(tile: string, rotation: Rotation = 0): GameState {
  const base = firstCivGame()
  const slot = base.board.slots[0]
  if (slot === undefined) throw new Error('board has no slots')
  const [x, y] = slotOrigin(base.board, slot)
  return unwrap(placePiece(base, { playerId: CASH1981, assetId: 'tiles/' + tile, x, y, rotation }))
}

/** A piece centred on map square (column, row), both from 0. */
function put(state: GameState, playerId: string, assetId: string, column: number, row: number): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`no asset ${assetId}`)
  return unwrap(
    placePiece(state, {
      playerId,
      assetId,
      x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
    }),
  )
}

const cash = (state: GameState) => {
  const found = findPlayer(state, CASH1981)
  if (found === undefined) throw new Error('no Cash')
  return found
}

const CITY = 'cities/redcity2'

describe('terrain coins', () => {
  it.each([
    ['Aztec', 2, 1],
    ['germany', 1, 2],
    ['japan', 1, 1],
    ['spain', 2, 2],
  ])('counts the %s coin for a city beside it', (tile, column, row) => {
    const state = put(withTile(tile), CASH1981, CITY, column, row)
    expect(terrainCoinsOf(state, cash(state))).toBe(1)
    expect(coinSourcesOf(state, cash(state)).terrain).toBe(1)
  })

  it('counts the Japan coin on D2 for a capital on C2 when the tile is turned 180 degrees', () => {
    const state = put(withTile('japan', 180), CASH1981, CITY, 2, 1)
    expect(terrainCoinsOf(state, cash(state))).toBe(1)
  })

  it('counts nothing when the coin is outside the outskirts', () => {
    // Japan's coin is on A3; a city on D1 is far from it
    const state = put(withTile('japan'), CASH1981, CITY, 3, 0)
    expect(terrainCoinsOf(state, cash(state))).toBe(0)
  })

  it('counts the coin of a square a scout stands in', () => {
    const state = put(put(withTile('japan'), CASH1981, CITY, 3, 3), CASH1981, 'figures/redscout', 0, 2)
    expect(terrainCoinsOf(state, cash(state))).toBe(1)
  })

  it('loses the coin while an enemy figure is in the square', () => {
    const near = put(withTile('japan'), CASH1981, CITY, 1, 1)
    const blockaded = put(near, KARANDRAS1, 'figures/bluearmy', 0, 2)
    expect(terrainCoinsOf(blockaded, cash(blockaded))).toBe(0)
  })

  it('loses the coin of a scout square while an enemy figure shares it, with no city on the map', () => {
    // No city, so there is no footprint to ask: the blockade has to be read off the square itself
    const scouted = put(withTile('japan'), CASH1981, 'figures/redscout', 0, 2)
    const blockaded = put(scouted, KARANDRAS1, 'figures/bluearmy', 0, 2)
    expect(terrainCoinsOf(scouted, cash(scouted))).toBe(1)
    expect(terrainCoinsOf(blockaded, cash(blockaded))).toBe(0)
  })

  it('keeps a number set by hand as a floor', () => {
    const state = put(withTile('japan'), CASH1981, CITY, 3, 0)
    const player = cash(state)
    const byHand = { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, terrain: 1 } } }
    expect(coinSourcesOf(state, byHand).terrain).toBe(1)
  })
})
