/**
 * Friendly Workers (#421): a village token that gives one city +4 production, once. Same scene as `build-sources.test.ts`.
 */

import { describe, expect, it } from 'vitest'

import { placePiece, setCityProductionOverride } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { performAssistedAction, reverseAssistedAction, availableActionsFor } from '../src/assisted.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { buildOptionsOf } from '../src/build-options.js'
import { cityProductionsOf } from '../src/city-production.js'
import { describeError } from '../src/errors.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { player as playerOf, withPieceInArea, withVillageInHand } from './assisted-fixture.js'
import { CASH1981 as A, CHUL, ITCHI, KARANDRAS1 as B, firstCivGame } from './fixture.js'

const AT = '2026-12-14T10:00:00.000Z'
const NAME = 'Friendly Workers'

const cityOf = (state: GameState): BoardPiece => state.board.pieces.find((piece) => piece.category === 'city') as BoardPiece

/** Cash (Red) with a city, City Management open and a production of 3 set by hand. */
function ready(): GameState {
  let state = firstCivGame()
  const colors: Record<string, string> = { [A]: 'Red', [B]: 'Blue', [ITCHI]: 'Green', [CHUL]: 'Yellow' }
  state = { ...state, players: state.players.map((p) => ({ ...p, color: colors[p.playerId] ?? p.color })) }
  const slot = state.board.slots[0]
  if (slot === undefined) throw new Error('no slot')
  const [x, y] = slotOrigin(state.board, slot)
  state = unwrap(placePiece(state, { playerId: A, assetId: 'tiles/america', x, y }))
  const asset = findBoardAsset('cities/redcity2')
  if (asset === undefined) throw new Error('no city asset')
  state = unwrap(
    placePiece(state, {
      playerId: A,
      assetId: 'cities/redcity2',
      x: 1 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: mapTop(state.board) + 1 * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
      rotation: 0,
    }),
  )
  state = unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: 'TRADE' }))
  return unwrap(setCityProductionOverride(state, { playerId: A, pieceId: cityOf(state).id, value: 3 }))
}

const use = (state: GameState, cityPieceId: string | null = cityOf(state).id, requestId = 'fw1') =>
  performAssistedAction(state, { playerId: A, action: 'friendlyWorkers', requestId, at: AT, payload: cityPieceId === null ? {} : { cityPieceId } })
const effective = (state: GameState): number => cityProductionsOf(state, playerOf(state, A))[0]!.effective
const villages = (state: GameState): number => playerOf(state, A).items.filter((item) => item.kind === 'village' && item.name === NAME).length

describe('Friendly Workers', () => {
  it('discards the village and gives the chosen city +4 production this turn', () => {
    const { state } = withVillageInHand(ready(), NAME)
    expect(effective(state)).toBe(3)
    const used = unwrap(use(state))
    expect(effective(used)).toBe(7)
    expect(buildOptionsOf(used, findPlayer(used, A)!)[0]!.production).toBe(7)
    expect(villages(used)).toBe(0)
    expect(used.discardedItems.some((item) => item.kind === 'village' && item.name === NAME)).toBe(true)
    expect(used.log.at(-1)?.publicLog).toContain('Friendly Workers')
  })

  it('is offered as a button only to its holder, and is used up by one use', () => {
    const { state } = withVillageInHand(ready(), NAME)
    expect(availableActionsFor(state, A).find((a) => a.action === 'friendlyWorkers')?.status).toBe('ready')
    const used = unwrap(use(state))
    expect(availableActionsFor(used, A).find((a) => a.action === 'friendlyWorkers')?.status).toBe('not-owned')
    expect(describeError(unwrapErr(use(used, null, 'fw2')))).toMatch(/hold no Friendly Workers/)
    expect(availableActionsFor(state, B).find((a) => a.action === 'friendlyWorkers')?.status).toBe('not-owned')
  })

  it('needs a village in hand and a chosen own city, and spends nothing when refused', () => {
    expect(describeError(unwrapErr(use(ready())))).toMatch(/hold no Friendly Workers/)
    const { state } = withVillageInHand(ready(), NAME)
    expect(describeError(unwrapErr(use(state, 'no-such-city')))).toMatch(/Choose one of your cities/)
    expect(describeError(unwrapErr(use(state, null)))).toMatch(/Choose one of your cities/)
    expect(villages(state)).toBe(1)
  })

  it('is refused outside the open City Management phase', () => {
    const { state } = withVillageInHand(firstCivGame(), NAME)
    expect(unwrapErr(use(state, 'x'))).toBeDefined()
  })

  it('is not offered to a player who holds no village', () => {
    const state = ready()
    expect(availableActionsFor(state, A).find((a) => a.action === 'friendlyWorkers')?.status).toBe('not-owned')
  })

  it('undo puts the village back in the hand and takes the production off', () => {
    const { state } = withVillageInHand(ready(), NAME)
    const used = unwrap(use(state))
    const undone = unwrap(reverseAssistedAction(used, 'fw1', AT))
    expect(effective(undone)).toBe(3)
    expect(villages(undone)).toBe(1)
    expect(undone.discardedItems.some((item) => item.kind === 'village' && item.name === NAME)).toBe(false)
  })

  it('takes the village icon out of the player area, and undo puts it back', () => {
    const given = withVillageInHand(ready(), NAME)
    const state = withPieceInArea(given.state, 'resources/village').state
    const icons = (s: GameState): number => s.board.pieces.filter((piece) => piece.assetId === 'resources/village').length
    expect(icons(state)).toBe(1)
    const used = unwrap(use(state))
    expect(icons(used)).toBe(0)
    expect(icons(unwrap(reverseAssistedAction(used, 'fw1', AT)))).toBe(1)
  })
})
