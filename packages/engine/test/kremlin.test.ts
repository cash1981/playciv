/** The Kremlin: once per turn, two resources of the owner's choice pay a Spy. */

import { describe, expect, it } from 'vitest'

import { setWonderOwner } from '../src/actions/board.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { assistedAvailability, availableActionsFor, performAssistedAction } from '../src/assisted.js'
import { parseResourcePayments, resourcePaymentOptions } from '../src/assisted-resources.js'
import type { ResourcePaymentChoice } from '../src/assisted-resources.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { KREMLIN_ASSET_ID } from '../src/wonder-effects.js'

import { coverMap } from './cover-map.js'
import { withHutInHand, withOwnedWonder, withPieceInArea } from './assisted-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2026-10-28T12:00:00.000Z'

const movementTurn = (): GameState => {
  let state = firstCivGame()
  state = unwrap(chooseTech(state, { playerId: CASH1981, techName: 'Communism' }))
  state = unwrap(revealTech(state, { playerId: CASH1981, techName: 'Communism' }))
  return coverMap(unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' })))
}

/** Movement with the Kremlin, an Iron hut and a Wheat hut, and no Spy. */
const setup = (): { readonly state: GameState; readonly iron: string; readonly wheat: string } => {
  const iron = withHutInHand(withOwnedWonder(movementTurn(), KREMLIN_ASSET_ID), 'Iron')
  const wheat = withHutInHand(iron.state, 'Wheat')
  return { state: wheat.state, iron: iron.hutId, wheat: wheat.hutId }
}

const kremlinPayment = (id: string, second: string): ResourcePaymentChoice => ({ resource: 'Spy', kind: 'kremlin', id, second })

const communism = (state: GameState, payments: readonly ResourcePaymentChoice[] | undefined, requestId = 'req-1', column = 3, row = 3) =>
  performAssistedAction(state, {
    playerId: CASH1981,
    action: 'communism',
    requestId,
    at: AT,
    payload: { square: { column, row }, ...(payments === undefined ? {} : { payments }) },
  })

const heldNames = (state: GameState): readonly string[] =>
  (findPlayer(state, CASH1981)?.items ?? []).flatMap((item) => (item.kind === 'hut' || item.kind === 'village' ? [item.name] : []))

const spyOptions = (state: GameState) => resourcePaymentOptions(state, CASH1981, ['Spy'])

describe('The Kremlin', () => {
  it('offers each pair of resources as the Spy, only to its owner and only once a turn', () => {
    const { state, iron, wheat } = setup()
    expect(spyOptions(state).map((option) => option.choice)).toEqual([kremlinPayment(iron, wheat)])
    expect(spyOptions(state)[0]?.label).toContain('The Kremlin')
    // Without the wonder there is nothing to offer
    expect(spyOptions(withHutInHand(withHutInHand(movementTurn(), 'Iron').state, 'Wheat').state)).toEqual([])
    // An Any slot and a cost without a Spy never list it
    expect(resourcePaymentOptions(state, CASH1981, [null, null]).some((option) => option.choice.kind === 'kremlin')).toBe(false)
    expect(resourcePaymentOptions(state, CASH1981, ['Iron']).some((option) => option.choice.kind === 'kremlin')).toBe(false)
  })

  it('stops offering the pair once the wonder is made obsolete', () => {
    const { state } = setup()
    const piece = state.board.pieces.find((candidate) => candidate.assetId === KREMLIN_ASSET_ID)
    if (piece === undefined) throw new Error('no wonder')
    const obsolete = unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: piece.id, ownerId: null, disable: true }))
    expect(spyOptions(obsolete)).toEqual([])
    expect(assistedAvailability(obsolete, CASH1981, 'communism').status).toBe('needs-resource')
  })

  it('makes an action that needs a Spy ready when the owner holds two other resources', () => {
    const { state } = setup()
    const ready = assistedAvailability(state, CASH1981, 'communism')
    expect(ready).toMatchObject({ status: 'ready', warning: expect.stringContaining('The Kremlin') as string })
    const one = withHutInHand(withOwnedWonder(movementTurn(), KREMLIN_ASSET_ID), 'Iron').state
    expect(assistedAvailability(one, CASH1981, 'communism').status).toBe('needs-resource')
    expect(availableActionsFor(state, CASH1981).find((action) => action.action === 'communism')?.payment?.options.some((option) => option.choice.kind === 'kremlin')).toBe(true)
  })

  it('pays the Spy with the two chosen resources, names them in the line and takes the turn’s use', () => {
    const { state, iron, wheat } = setup()
    const used = unwrap(communism(state, [kremlinPayment(iron, wheat)]))
    expect(heldNames(used)).toEqual([])
    const line = used.log.at(-1)?.publicLog ?? ''
    expect(line).toContain('Iron')
    expect(line).toContain('Wheat')
    expect(line).toContain('instead of a Spy with The Kremlin')
    expect(spyOptions(used)).toEqual([])
  })

  it('is used once a turn: a second Spy cannot be paid with two more resources', () => {
    const { state, iron, wheat } = setup()
    const silk = withHutInHand(state, 'Silk')
    const incense = withHutInHand(silk.state, 'Incense')
    const used = unwrap(communism(incense.state, [kremlinPayment(iron, wheat)]))
    expect(spyOptions(used)).toEqual([])
    const again = unwrapErr(communism(used, [kremlinPayment(silk.hutId, incense.hutId)], 'req-2', 4, 4))
    expect(again.kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('is refused when a chosen resource is not held, is the same twice, or the wonder is not the player’s', () => {
    const { state, iron } = setup()
    expect(unwrapErr(communism(state, [kremlinPayment(iron, 'nope')])).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(unwrapErr(communism(state, [kremlinPayment(iron, iron)])).kind).toBe('ASSISTED_ACTION_REJECTED')
    const without = withHutInHand(withHutInHand(movementTurn(), 'Iron').state, 'Wheat')
    const ids = without.state.players.find((player) => player.playerId === CASH1981)?.items.map((item) => item.id) ?? []
    expect(unwrapErr(communism(without.state, [kremlinPayment(ids[0] ?? '', ids[1] ?? '')])).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('goes back on an undo: both resources return and the use is free again', () => {
    const { state, iron, wheat } = setup()
    const used = unwrap(communism(state, [kremlinPayment(iron, wheat)]))
    const record = used.assistedActions.at(-1)
    if (record === undefined) throw new Error('missing record')
    let undone = unwrap(initiateUndo(used, { logId: record.logId, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) undone = unwrap(vote(undone, { logId: record.logId, playerId, vote: true, at: AT }))
    expect([...heldNames(undone)].sort()).toEqual(['Iron', 'Wheat'])
    expect(spyOptions(undone).map((option) => option.choice)).toEqual([kremlinPayment(iron, wheat)])
  })

  it('takes a resource piece in the player area as one of the two', () => {
    const withPiece = withPieceInArea(withHutInHand(withOwnedWonder(movementTurn(), KREMLIN_ASSET_ID), 'Iron').state, 'resources/silk').state
    const options = spyOptions(withPiece)
    expect(options).toHaveLength(1)
    expect(options[0]?.usesPiece).toBe(true)
    const used = unwrap(communism(withPiece, options.map((option) => option.choice)))
    expect(used.board.pieces.some((piece) => piece.assetId === 'resources/silk')).toBe(false)
  })
})

describe('parsing a Kremlin payment', () => {
  it('needs a second resource, a Spy slot and no gift', () => {
    expect(parseResourcePayments([kremlinPayment('a', 'b')], ['Spy']).ok).toBe(true)
    expect(parseResourcePayments([{ resource: 'Spy', kind: 'kremlin', id: 'a' }], ['Spy']).ok).toBe(false)
    expect(parseResourcePayments([kremlinPayment('a', 'a')], ['Spy']).ok).toBe(false)
    expect(parseResourcePayments([kremlinPayment('a', 'b')], [null]).ok).toBe(false)
    expect(parseResourcePayments([{ resource: 'Spy', kind: 'hut', id: 'a', second: 'b' }], ['Spy']).ok).toBe(false)
    expect(parseResourcePayments([kremlinPayment('a', 'b'), { resource: 'Iron', kind: 'hut', id: 'b' }], ['Spy', 'Iron']).ok).toBe(false)
  })
})
