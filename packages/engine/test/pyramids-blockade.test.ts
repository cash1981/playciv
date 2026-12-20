/**
 * Ruling 236 under blockade: an enemy figure on the Pyramids takes them from their owner until it leaves. The server runs
 * `reconcilePyramidsBlockade` after every action with the game before it.
 */

import { describe, expect, it } from 'vitest'

import { placePiece, removePiece, setWonderOwner, undoLastBoardChange } from '../src/actions/board.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import type { Government } from '../src/government.js'
import { reconcilePyramidsBlockade } from '../src/pyramids-blockade.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { toPlayerView } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { player, withCardInHand } from './assisted-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2026-12-20T12:00:00.000Z'

function put(state: GameState, playerId: string, assetId: string, column: number, row: number): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`no asset ${assetId}`)
  return unwrap(placePiece(state, {
    playerId, assetId,
    x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
    y: mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
  }))
}
const last = (state: GameState) => state.board.pieces.at(-1)!

/** Karandras (Blue) owns the Pyramids and is in Monarchy without the tech; Cash (Red) has an army beside them. */
function scene(government: Government = 'Monarchy') {
  const colors: Record<string, string> = { [CASH1981]: 'Red', [KARANDRAS1]: 'Blue', [ITCHI]: 'Green', [CHUL]: 'Yellow' }
  const base = firstCivGame()
  let state: GameState = { ...base, players: base.players.map((p) => ({ ...p, color: colors[p.playerId] ?? p.color })) }
  state = put(state, CASH1981, 'wonders/pyramids', 14, 2)
  state = unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: last(state).id, ownerId: KARANDRAS1 }))
  state = { ...state, players: state.players.map((p) => (p.playerId === KARANDRAS1 ? { ...p, government } : p)) }
  return { state }
}

/** An enemy army arrives on the Pyramids, reconciled as the server does. */
const blockade = (state: GameState): GameState => reconcilePyramidsBlockade(put(state, CASH1981, 'figures/redarmy', 14, 2), state)
/** The army leaves them again. */
function lift(state: GameState): GameState {
  const army = state.board.pieces.find((piece) => piece.assetId === 'figures/redarmy')!
  return reconcilePyramidsBlockade(unwrap(removePiece(state, { playerId: CASH1981, pieceId: army.id })), state)
}
const karandras = (state: GameState) => player(state, KARANDRAS1)
const take = (state: GameState, government: Government, requestId = 'req-1') =>
  performAssistedAction(state, { playerId: KARANDRAS1, action: 'pyramidsGovernment', requestId, at: AT, payload: { government } })

describe('the Pyramids under blockade (ruling 236)', () => {
  it('puts the owner in Anarchy, once, and offers any government when the figure leaves', () => {
    const { state } = scene()
    const blockaded = blockade(state)
    expect(karandras(blockaded).government).toBe('Anarchy')
    expect(blockaded.log.at(-1)?.publicLog).toBe('System: Karandras1 does not know Monarchy without the Pyramids, which are blockaded, and goes into Anarchy')
    expect(reconcilePyramidsBlockade(blockaded)).toBe(blockaded)
    expect(toPlayerView(blockaded, KARANDRAS1).you?.pyramidsChoice).toBeNull()
    expect(unwrapErr(take(blockaded, 'Monarchy')).kind).toBe('ASSISTED_ACTION_REJECTED')

    const lifted = lift(blockaded)
    expect(karandras(lifted).government).toBe('Anarchy')
    expect(toPlayerView(lifted, KARANDRAS1).you?.pyramidsChoice).toContain('Republic')
    expect(toPlayerView(lifted, CASH1981).you?.pyramidsChoice).toBeNull()

    const chosen = unwrap(take(lifted, 'Republic'))
    expect(karandras(chosen).government).toBe('Republic')
    expect(karandras(chosen).pyramidsBlockade).toBeUndefined()

    // The vote undo gives the choice back
    const entry = chosen.log.find((candidate) => candidate.assistedActionId === 'req-1')!
    let undone = unwrap(initiateUndo(chosen, { logId: entry.id, playerId: KARANDRAS1 }))
    for (const playerId of [CASH1981, ITCHI, CHUL]) undone = unwrap(vote(undone, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(karandras(undone).government).toBe('Anarchy')
    expect(toPlayerView(undone, KARANDRAS1).you?.pyramidsChoice).toContain('Republic')
  })

  it('gives the government back when the blockading move is taken back', () => {
    const { state } = scene()
    const blockaded = blockade(state)
    const back = reconcilePyramidsBlockade(unwrap(undoLastBoardChange(blockaded, CASH1981)), blockaded)
    expect(karandras(back).government).toBe('Monarchy')
    expect(karandras(back).pyramidsBlockade).toBeUndefined()
    expect(back.log.at(-1)?.publicLog).toContain('is back in Monarchy')
  })

  it('leaves a government the owner unlocked with a revealed tech', () => {
    const { state } = scene()
    const learned = unwrap(revealTech(unwrap(chooseTech(state, { playerId: KARANDRAS1, techName: 'Monarchy' })), { playerId: KARANDRAS1, techName: 'Monarchy' }))
    expect(karandras(blockade(learned)).government).toBe('Monarchy')
  })

  it('keeps a revealed Dr. Martin Luther King\'s holder out of Anarchy and says so once', () => {
    const { state } = scene()
    const king = withCardInHand(state, 'Dr. Martin Luther King', KARANDRAS1)
    const revealed: GameState = { ...king.state, players: king.state.players.map((p) => p.playerId !== KARANDRAS1 ? p
      : { ...p, items: p.items.map((item) => (item.id === king.itemId ? { ...item, hidden: false } : item)) }) }
    const blockaded = blockade(revealed)
    expect(karandras(blockaded).government).toBe('Monarchy')
    expect(blockaded.log.at(-1)?.publicLog).toContain('must take a government they unlocked')
    expect(reconcilePyramidsBlockade(blockaded)).toBe(blockaded)
    const lifted = lift(blockaded)
    expect(karandras(lifted).pyramidsBlockade).toBeUndefined()
  })

  it('forgets the mark when the owner leaves Anarchy another way', () => {
    const { state } = scene()
    const blockaded = blockade(state)
    const left = reconcilePyramidsBlockade({ ...blockaded, players: blockaded.players.map((p) => (p.playerId === KARANDRAS1 ? { ...p, government: 'Despotism' as const } : p)) })
    expect(karandras(left).pyramidsBlockade).toBeUndefined()
  })

  it('still offers the choice when the wonder was taken from the owner and given back while the blockade lifted', () => {
    const { state } = scene()
    const blockaded = blockade(state)
    const wonder = blockaded.board.pieces.find((piece) => piece.assetId === 'wonders/pyramids')!
    const gone = reconcilePyramidsBlockade(unwrap(setWonderOwner(blockaded, { playerId: CASH1981, pieceId: wonder.id, ownerId: null, disable: true })), blockaded)
    expect(toPlayerView(gone, KARANDRAS1).you?.pyramidsChoice).toBeNull()
    const free = lift(gone)
    const back = reconcilePyramidsBlockade(unwrap(setWonderOwner(free, { playerId: CASH1981, pieceId: wonder.id, ownerId: KARANDRAS1 })), free)
    expect(toPlayerView(back, KARANDRAS1).you?.pyramidsChoice).toContain('Monarchy')
  })

  it('writes its line at the time of the action, not as the owner playing', () => {
    const { state } = scene()
    const army = put(state, CASH1981, 'figures/redarmy', 14, 2)
    const stamped = { ...army, log: [...army.log, { ...army.log.at(-1)!, id: 'cause', createdAt: AT }] }
    const line = reconcilePyramidsBlockade(stamped, state).log.at(-1)
    expect(line).toMatchObject({ createdAt: AT, username: 'System' })
    expect(line?.playerId).not.toBe(KARANDRAS1)
  })
})
