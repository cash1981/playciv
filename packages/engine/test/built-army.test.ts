/** An army put on another player's figures by a build fights them at once (FAQ; rulings 19 and 190). */

import { describe, expect, it } from 'vitest'

import { placePiece, undoLastBoardChange } from '../src/actions/board.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction, takeBackOpenBuild } from '../src/assisted.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import { repositionBuiltFigure } from '../src/build-reposition.js'
import { builtArmyRefusal } from '../src/built-army.js'
import { buildOptionsOf } from '../src/build-options.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { AssistedActionKind, GameState } from '../src/state.js'
import type { TurnPhase } from '../src/turn.js'

import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2027-01-02T10:00:00.000Z'

function put(state: GameState, assetId: string, column: number, row: number, playerId = CASH1981): GameState {
  const asset = findBoardAsset(assetId)!
  return unwrap(placePiece(state, {
    playerId,
    assetId,
    x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
    y: mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
  }))
}

/** Cash is Red with a capital on B2 of the America tile; `phase` is the phase Cash is in. */
function scene(phase: TurnPhase = 'CM'): GameState {
  const colors: Record<string, string> = { [CASH1981]: 'Red', [KARANDRAS1]: 'Blue', [ITCHI]: 'Green', [CHUL]: 'Yellow' }
  const base = firstCivGame()
  let state: GameState = { ...base, players: base.players.map((p) => ({ ...p, color: colors[p.playerId] ?? p.color })) }
  const [x, y] = slotOrigin(state.board, state.board.slots[0]!)
  state = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/america', x, y }))
  state = put(state, 'cities/redcapital2', 1, 1)
  for (const techName of ['Writing', 'Pottery']) {
    state = unwrap(chooseTech(state, { playerId: CASH1981, techName }))
    state = unwrap(revealTech(state, { playerId: CASH1981, techName }))
  }
  state = { ...state, players: state.players.map((p) => (p.playerId === CASH1981 ? { ...p, stats: { ...p.stats, trade: 20 } } : p)) }
  return phase === 'SOT' ? state : unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
}

const me = (state: GameState) => findPlayer(state, CASH1981)!
const act = (state: GameState, action: AssistedActionKind, payload: Record<string, unknown>, requestId = 'req-1') =>
  performAssistedAction(state, { playerId: CASH1981, action, requestId, at: AT, payload: payload as never })

const armySquares = (state: GameState) => {
  const city = buildOptionsOf(state, me(state))[0]!
  const choice = city.choices.find((candidate) => candidate.item.kind === 'army')!
  return { cityPieceId: city.cityPieceId, squares: choice.squares }
}
const buildArmy = (state: GameState, column: number, row: number, requestId = 'req-1') =>
  act(state, 'build', { cityPieceId: armySquares(state).cityPieceId, item: { kind: 'army' }, target: { column, row }, rush: true }, requestId)

/** The first square a built army may go on, and one more. */
const [first, second] = armySquares(scene()).squares
const withEnemy = (kind: 'army' | 'scout', at = first!, state = scene()): GameState => put(state, `figures/blue${kind}`, at.column, at.row, KARANDRAS1)
const ours = (state: GameState) => state.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy')
const theirScouts = (state: GameState) => state.board.pieces.filter((piece) => piece.assetId === 'figures/bluescout')

function undoByVote(state: GameState, requestId: string) {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)!
  const asked = initiateUndo(state, { logId: entry.id, playerId: CASH1981 })
  if (!asked.ok) return asked
  let next = asked.value
  for (const playerId of [KARANDRAS1, ITCHI]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  return vote(next, { logId: entry.id, playerId: CHUL, vote: true, at: AT })
}

describe('an army built onto another army', () => {
  it('starts the battle at once, with the builder attacking', () => {
    const built = unwrap(buildArmy(withEnemy('army'), first!.column, first!.row))
    expect(built.battle?.attacker).toEqual({ kind: 'player', playerId: CASH1981 })
    expect(built.battle?.defender).toEqual({ kind: 'player', playerId: KARANDRAS1 })
    expect(built.log.at(-1)?.publicLog).toContain('has initiated a battle against')
  })

  it('is called off with the build, by taking the army back or by a vote', () => {
    const built = unwrap(buildArmy(withEnemy('army'), first!.column, first!.row))
    const taken = unwrap(takeBackOpenBuild(built, { playerId: CASH1981, pieceId: ours(built)[0]!.id, at: AT })!)
    expect(taken.battle).toBeNull()
    expect(ours(taken)).toHaveLength(0)
    const voted = unwrap(undoByVote(built, 'req-1'))
    expect(voted.battle).toBeNull()
    expect(ours(voted)).toHaveLength(0)
  })

  it('is not refunded once the battle has been played in, or is over', () => {
    const built = unwrap(buildArmy(withEnemy('army'), first!.column, first!.row))
    const begun: GameState = { ...built, battle: { ...built.battle!, cardBonuses: [{}] as never } }
    for (const state of [begun, { ...built, battle: null }]) {
      // No vote is opened that could never pass
      const entry = state.log.find((candidate) => candidate.assistedActionId === 'req-1')!
      expect(unwrapErr(initiateUndo(state, { logId: entry.id, playerId: CASH1981 })).kind).toBe('ASSISTED_UNDO_BLOCKED')
      // The army is removed by hand as any other piece, with nothing refunded
      expect(takeBackOpenBuild(state, { playerId: CASH1981, pieceId: ours(state)[0]!.id, at: AT })).toBeUndefined()
    }
    expect(undoLastBoardChange(built, CASH1981).ok).toBe(false)
  })

  it('takes a second army only on the square of the battle', () => {
    const built = unwrap(buildArmy(withEnemy('army', second, withEnemy('army')), first!.column, first!.row))
    expect(builtArmyRefusal(built, CASH1981, first!)).toBeUndefined()
    expect(builtArmyRefusal(built, CASH1981, second!)).toContain('End the battle that is on first')
    // The action's own time, so that a cancellation takes the battle's line as part of it
    expect(built.log.at(-1)?.createdAt).toBe(AT)
  })

  it('says that no battle starts by itself when two other players have armies there', () => {
    const state = put(withEnemy('army'), 'figures/greenarmy', first!.column, first!.row, ITCHI)
    const note = armySquares(state).squares.find((square) => square.column === first!.column && square.row === first!.row)?.note
    expect(note).toContain('no battle starts by itself')
    expect(unwrap(buildArmy(state, first!.column, first!.row)).battle).toBeNull()
  })

  it('asks for a joining army back first, by hand as by vote', () => {
    const one = unwrap(buildArmy(withEnemy('army'), first!.column, first!.row))
    const firstId = ours(one)[0]!.id
    // A second city's army on the same square: its record is what the refusal reads
    const record = one.assistedActions.find((each) => each.id === 'req-1')!
    const joining = { ...record, id: 'req-2', effect: { ...record.effect, pieceId: 'other', fought: [{ pieceId: 'other', battleId: one.battle!.id, joined: true }] } } as unknown as typeof record
    const both: GameState = { ...one, assistedActions: [...one.assistedActions, joining] }
    const refused = takeBackOpenBuild(both, { playerId: CASH1981, pieceId: firstId, at: AT })!
    expect(JSON.stringify(unwrapErr(refused))).toContain('joined the battle first')
  })

  it('is refused while another battle is on', () => {
    const state = withEnemy('army')
    const busy: GameState = { ...state, battle: { id: 'other', attacker: { kind: 'player', playerId: ITCHI }, defender: { kind: 'player', playerId: CHUL }, turn: 'defender', arena: [], departedUnits: [] } }
    expect(JSON.stringify(unwrapErr(buildArmy(busy, first!.column, first!.row)))).toContain('End the battle that is on first')
    expect(buildArmy(busy, second!.column, second!.row).ok).toBe(true)
  })

  it('starts it when a built figure is moved there afterwards, and that figure then stays', () => {
    const state = withEnemy('army', second)
    const built = unwrap(buildArmy(state, first!.column, first!.row))
    expect(built.battle).toBeNull()
    const pieceId = ours(built)[0]!.id
    const moved = unwrap(repositionBuiltFigure(built, { playerId: CASH1981, pieceId, column: second!.column, row: second!.row, at: AT }))
    expect(moved.battle?.defender).toEqual({ kind: 'player', playerId: KARANDRAS1 })
    expect(repositionBuiltFigure(moved, { playerId: CASH1981, pieceId, column: first!.column, row: first!.row }).ok).toBe(false)
    expect(unwrap(undoByVote(moved, 'req-1')).battle).toBeNull()
  })
})

describe('an army built onto a lone scout', () => {
  it('destroys it without a battle, and the build then stands', () => {
    const built = unwrap(buildArmy(withEnemy('scout'), first!.column, first!.row))
    expect(built.battle).toBeNull()
    expect(theirScouts(built)).toHaveLength(0)
    expect(built.log.some((line) => line.publicLog.includes('killed 1 scout of'))).toBe(true)
    expect(unwrapErr(undoByVote(built, 'req-1'))).toBeDefined()
    expect(repositionBuiltFigure(built, { playerId: CASH1981, pieceId: ours(built)[0]!.id, column: second!.column, row: second!.row }).ok).toBe(false)
  })
})
