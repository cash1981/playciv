/**
 * Angkor Wat: a second harvest with the same city, once a turn, as part of the city's one action.
 *
 * The scene is the one of `assisted-gather.test.ts`: America, a red city on B2 (iron on A1 and incense on C3 in its
 * outskirts) and City Management open. The wonder stands far from the city; Angkor Wat does not depend on its square.
 */

import { describe, expect, it } from 'vitest'

import { placePiece, setWonderOwner, undoLastBoardChange } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { assistedAvailability, performAssistedAction } from '../src/assisted.js'
import { applyCancellation } from '../src/cancellation.js'
import { appendLog } from '../src/log.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import { cityActionsOf } from '../src/city-actions.js'
import { describeError } from '../src/errors.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { AssistedActionKind, GameState, Playerhand } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2026-10-31T10:00:00.000Z'
const OTHERS = [KARANDRAS1, ITCHI, CHUL]
const ANGKOR = 'wonders/angkorwat'

function put(state: GameState, assetId: string, column: number, row: number): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`no asset ${assetId}`)
  return unwrap(
    placePiece(state, {
      playerId: CASH1981,
      assetId,
      x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
    }),
  )
}

function scene(): GameState {
  const colors: Record<string, string> = { [CASH1981]: 'Red', [KARANDRAS1]: 'Blue', [ITCHI]: 'Green', [CHUL]: 'Yellow' }
  const base = firstCivGame()
  let state: GameState = { ...base, players: base.players.map((p) => ({ ...p, color: colors[p.playerId] ?? p.color })) }
  const slot = state.board.slots[0]
  if (slot === undefined) throw new Error('no slot')
  const [x, y] = slotOrigin(state.board, slot)
  state = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/america', x, y }))
  state = put(state, 'cities/redcity2', 1, 1)
  return unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
}

function withAngkor(state: GameState): GameState {
  const placed = put(state, ANGKOR, 8, 8)
  const piece = placed.board.pieces.at(-1)
  if (piece === undefined || piece.assetId !== ANGKOR) throw new Error('the wonder was not placed')
  return unwrap(setWonderOwner(placed, { playerId: CASH1981, pieceId: piece.id, ownerId: CASH1981 }))
}

const me = (state: GameState): Playerhand => {
  const found = findPlayer(state, CASH1981)
  if (found === undefined) throw new Error('no player')
  return found
}

const cityId = (state: GameState): string => state.board.pieces.find((piece) => piece.category === 'city')?.id ?? 'none'

const act = (state: GameState, action: AssistedActionKind, resource: string, requestId: string) =>
  performAssistedAction(state, {
    playerId: CASH1981,
    action,
    requestId,
    at: AT,
    payload: { cityPieceId: cityId(state), resource } as never,
  })

const harvest = (state: GameState, resource: string, requestId = 'h-1') => act(state, 'harvest', resource, requestId)
const second = (state: GameState, resource: string, requestId = 'h-2') => act(state, 'angkorWatHarvest', resource, requestId)
const tokens = (state: GameState, resource: string): number => state.board.pieces.filter((piece) => piece.assetId === `resources/${resource}`).length
const option = (state: GameState) => cityActionsOf(state, me(state))[0]?.harvest.angkorWat

function undoByVote(state: GameState, requestId: string): GameState {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  for (const playerId of OTHERS) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  return next
}

describe('Angkor Wat', () => {
  it('offers nothing without the wonder', () => {
    const state = scene()
    expect(option(state)).toBeUndefined()
    expect(assistedAvailability(state, CASH1981, 'angkorWatHarvest').status).toBe('not-owned')
    expect(unwrapErr(second(harvestOf(state), 'iron'))).toBeDefined()
  })

  it('needs a first harvest with the same city, then gives a second token even from the same square', () => {
    const state = withAngkor(scene())
    expect(option(state)).toMatchObject({ status: 'unavailable' })
    expect(describeError(unwrapErr(second(state, 'iron')))).toContain('Harvest with')

    const once = unwrap(harvest(state, 'iron'))
    expect(option(once)).toMatchObject({ status: 'ready' })
    const twice = unwrap(second(once, 'iron'))
    expect(tokens(twice, 'iron')).toBe(2)
    expect(twice.log.at(-1)?.publicLog).toContain('harvested iron a second time with')
    expect(option(twice)).toMatchObject({ status: 'used' })
    expect(describeError(unwrapErr(second(twice, 'incense', 'h-3')))).toContain('already been used')
  })

  it('is not another city action, so the city needs no confirmation after the pair', () => {
    const state = withAngkor(scene())
    const twice = unwrap(second(unwrap(harvest(state, 'iron')), 'incense'))
    expect(cityActionsOf(twice, me(twice))[0]?.actedThisTurn).toEqual(['Harvest'])
  })

  it('refuses a resource the city cannot harvest', () => {
    const once = unwrap(harvest(withAngkor(scene()), 'iron'))
    expect(describeError(unwrapErr(second(once, 'wheat')))).toContain('no wheat icon')
  })

  it('takes the second token back with an undo vote and frees the use; the board Undo leaves it', () => {
    const once = unwrap(harvest(withAngkor(scene()), 'iron'))
    const twice = unwrap(second(once, 'incense'))
    expect(undoLastBoardChange(twice, CASH1981).ok).toBe(false)
    const undone = undoByVote(twice, 'h-2')
    expect(tokens(undone, 'incense')).toBe(0)
    expect(tokens(undone, 'iron')).toBe(1)
    expect(option(undone)).toMatchObject({ status: 'ready' })
  })

  it('shows an opponent no city action options', () => {
    const state = withAngkor(scene())
    expect(toPlayerView(state, KARANDRAS1).you?.cityActions ?? []).toEqual([])
  })
})

describe('Angkor Wat and Mark Twain (ruling 201: the double harvest is one city action)', () => {
  /** B holds Mark Twain; each request gets its own revision, as the server gives it. */
  function pair() {
    const twain = withCardInHand(withAngkor(scene()), 'Mark Twain', KARANDRAS1)
    const before = { ...twain.state, rev: 40 }
    const once = { ...unwrap(harvest(before, 'iron')), rev: 41 }
    const twice = { ...unwrap(second(once, 'incense')), rev: 42 }
    const cancelFirst = (state: GameState) => {
      const record = state.assistedActions.find((candidate) => candidate.kind === 'harvest')
      if (record === undefined) throw new Error('no harvest')
      return applyCancellation(state, { playerId: KARANDRAS1, requestId: 'tw', command: { logId: record.logId, itemId: twain.itemId } }, before)
    }
    return { before, once, twice, cancelFirst }
  }

  it('cancelling the harvest before the second leaves Angkor Wat free for another city', () => {
    const { once, cancelFirst } = pair()
    const cancelled = unwrap(cancelFirst(once))
    expect(tokens(cancelled, 'iron')).toBe(0)
    expect(cityActionsOf(cancelled, me(cancelled))[0]?.actedThisTurn).toEqual(['Harvest (cancelled by Mark Twain)'])
    expect(option(cancelled)).toMatchObject({ status: 'unavailable' })
    expect(me(cancelled).playerTurns.some((turn) => turn.usedActions.includes('wonder:angkorwat'))).toBe(false)
  })

  it('cancelling the harvest after the second takes both back and gives Angkor Wat back', () => {
    const { twice, cancelFirst } = pair()
    const cancelled = unwrap(cancelFirst(twice))
    expect(tokens(cancelled, 'iron')).toBe(0)
    expect(tokens(cancelled, 'incense')).toBe(0)
    expect(cancelled.assistedActions.map((record) => `${record.kind}:${record.status}`)).toEqual(['harvest:cancelled', 'angkorWatHarvest:superseded'])
    expect(me(cancelled).playerTurns.some((turn) => turn.usedActions.includes('wonder:angkorwat'))).toBe(false)
    // Nothing else was played after the pair, so there is nothing to ask its owner about
    expect(cancelled.cancellations?.pending ?? null).toBeNull()
  })

  it('takes the pair back alone when other play followed, and keeps that play', () => {
    const { twice, cancelFirst } = pair()
    const later = { ...appendLog(twice, { username: 'cash1981', playerId: CASH1981, publicLog: 'cash1981 moved a figure', createdAt: '2026-10-31T10:05:00.000Z' }), rev: 43 }
    const cancelled = unwrap(cancelFirst(later))
    expect(tokens(cancelled, 'iron')).toBe(0)
    expect(tokens(cancelled, 'incense')).toBe(0)
    expect(cancelled.assistedActions.map((record) => `${record.kind}:${record.status}`)).toEqual(['harvest:cancelled', 'angkorWatHarvest:superseded'])
    expect(me(cancelled).playerTurns.some((turn) => turn.usedActions.includes('wonder:angkorwat'))).toBe(false)
    expect(cancelled.log.some((entry) => entry.publicLog === 'cash1981 moved a figure' && entry.superseded !== true)).toBe(true)
    const second = cancelled.log.find((entry) => entry.assistedActionId === 'h-2')
    expect(second?.publicLog).toMatch(/^Cancelled: /)
    expect(second?.undo).toBeNull()
  })

  it('pairs the second harvest with the harvest it was taken after when the city harvested twice (a confirmed extra action, as Atomic Theory gives)', () => {
    const twain = withCardInHand(withAngkor(scene()), 'Mark Twain', KARANDRAS1)
    const before = { ...twain.state, rev: 40 }
    const h1 = { ...unwrap(harvest(before, 'iron')), rev: 41 }
    const h2 = { ...unwrap(performAssistedAction(h1, { playerId: CASH1981, action: 'harvest', requestId: 'h-1b', at: AT, confirmedRepeat: true,
      payload: { cityPieceId: cityId(h1), resource: 'incense' } as never })), rev: 42 }
    const both = { ...unwrap(second(h2, 'iron')), rev: 43 }
    expect(both.assistedActions.at(-1)?.effect).toMatchObject({ pairedWith: 'h-1b' })
    const cancel = (requestId: string) => {
      const record = both.assistedActions.find((candidate) => candidate.id === requestId)
      if (record === undefined) throw new Error('no harvest')
      return unwrap(applyCancellation(both, { playerId: KARANDRAS1, requestId: 'tw', command: { logId: record.logId, itemId: twain.itemId } },
        requestId === 'h-1' ? before : h1))
    }
    // Twain on the earlier harvest leaves the pair standing
    const first = cancel('h-1')
    expect(first.assistedActions.find((record) => record.id === 'h-2')?.status).toBe('applied')
    // Twain on the harvest Angkor Wat followed takes the second back with it
    const paired = cancel('h-1b')
    expect(paired.assistedActions.find((record) => record.id === 'h-2')?.status).toBe('superseded')
    expect(me(paired).playerTurns.some((turn) => turn.usedActions.includes('wonder:angkorwat'))).toBe(false)
  })

  it('refuses to undo the first harvest while the second stands', () => {
    const { twice } = pair()
    const entry = twice.log.find((candidate) => candidate.assistedActionId === 'h-1')
    if (entry === undefined) throw new Error('no log line for the harvest')
    let next = twice
    let refusal: string | undefined
    const steps = [() => initiateUndo(next, { logId: entry.id, playerId: CASH1981 }),
      ...OTHERS.map((playerId) => () => vote(next, { logId: entry.id, playerId, vote: true, at: AT }))]
    for (const step of steps) {
      const result = step()
      if (!result.ok) { refusal = describeError(result.error); break }
      next = result.value
    }
    expect(tokens(next, 'iron')).toBe(1)
    expect(tokens(next, 'incense')).toBe(1)
    expect(refusal ?? next.log.at(-1)?.publicLog ?? '').toContain('Undo the second harvest first')
  })
})

function harvestOf(state: GameState): GameState {
  return unwrap(harvest(state, 'iron'))
}
