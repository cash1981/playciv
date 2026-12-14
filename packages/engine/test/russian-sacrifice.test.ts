/**
 * The Russians' sacrifice (issue #368): a Russian army or scout that enters another player's city may be sacrificed there for a
 * free tech of the city's owner, in place of attacking. The move, the removal and the grant are undone one after the other.
 */

import { describe, expect, it } from 'vitest'

import { undoLastBoardChange } from '../src/actions/board.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { travelFigure } from '../src/actions/board.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { mapCellOf } from '../src/blockade.js'
import { figureMovementOptions } from '../src/movement.js'
import { describeError } from '../src/errors.js'
import { enemyCityCentredAt } from '../src/disband.js'
import { sacrificedThisTurn } from '../src/russian-sacrifice.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { BoardPiece } from '../src/board.js'
import type { GameState } from '../src/state.js'
import { findPlayer, toPlayerView } from '../src/state.js'

import { CASH1981, KARANDRAS1 } from './fixture.js'
import { me, put, sotTurn, withAmerica } from './sot-fixture.js'

const C2 = { column: 2, row: 1 }
const C3 = { column: 2, row: 2 }

/** Blue (karandras1) has revealed `techs`; cash1981 is a Russian in the Movement phase with an army on C3 and a scout on D3. */
function scene(options: { readonly civ?: string; readonly techs?: readonly string[]; readonly defended?: boolean; readonly phase?: 'SOT' | 'MOVEMENT' } = {}): GameState {
  let state = withAmerica(sotTurn({ civ: options.civ ?? 'Russians', step: 9 }))
  for (const techName of options.techs ?? ['Pottery']) {
    state = unwrap(chooseTech(state, { playerId: KARANDRAS1, techName }))
    state = unwrap(revealTech(state, { playerId: KARANDRAS1, techName }))
  }
  state = put(state, KARANDRAS1, 'cities/bluecity2', C2.column, C2.row)
  if (options.defended === true) state = put(state, KARANDRAS1, 'figures/bluearmy', C2.column, C2.row)
  state = put(state, CASH1981, 'figures/redarmy', C3.column, C3.row)
  return options.phase === 'SOT' ? state : unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' }))
}

const army = (state: GameState): BoardPiece | undefined => state.board.pieces.find((piece) => piece.assetId === 'figures/redarmy')

const sacrifice = (state: GameState, sacrificeIt = true) => {
  const piece = army(state)
  if (piece === undefined) throw new Error('no army')
  return travelFigureCollecting(state, { playerId: CASH1981, pieceId: piece.id, column: C2.column, row: C2.row, ...(sacrificeIt ? { sacrifice: true } : {}) })
}

describe('the Russian sacrifice', () => {
  it('removes the figure in an enemy city, without a battle, and grants a tech of the city owner', () => {
    const done = unwrap(sacrifice(scene({ defended: true })))
    expect(army(done)).toBeUndefined()
    expect(done.battle).toBeNull()
    expect(me(done).techGrants).toMatchObject([{ source: 'Russian sacrifice', allowedTechNames: ['Pottery'], phase: 'MOVEMENT', level: null }])
    expect(sacrificedThisTurn(done, me(done))).toBe(true)
    expect(done.log.at(-1)?.publicLog).toContain("sacrificed Red army in Karandras1's city on C2")
  })

  it('a free tech is learned with the grant in the Movement phase, and the grant then shows as used', () => {
    const done = unwrap(sacrifice(scene()))
    const view = toPlayerView(done, CASH1981)
    expect(view.you?.startOfTurn?.techGrants).toMatchObject([{ source: 'Russian sacrifice', usableNow: true, allowedTechNames: ['Pottery'], phase: 'MOVEMENT' }])
    const chosen = unwrap(chooseTech(done, { playerId: CASH1981, techName: 'Pottery' }))
    const learned = unwrap(revealTech(chosen, { playerId: CASH1981, techName: 'Pottery' }))
    expect(me(learned).techGrants[0]?.usedFor).toBe('Pottery')
    expect(toPlayerView(learned, CASH1981).you?.startOfTurn?.techGrants).toEqual([])
  })

  it('works for a scout too, and the plain move of an army into a defended city still starts the battle', () => {
    const base = scene({ defended: true })
    const fought = unwrap(sacrifice(base, false))
    expect(fought.battle).not.toBeNull()
    expect(army(fought)).toBeDefined()
    const withScout = put(scene(), CASH1981, 'figures/redscout', C3.column, C3.row)
    const scout = withScout.board.pieces.find((piece) => piece.assetId === 'figures/redscout') as BoardPiece
    const done = unwrap(travelFigureCollecting(withScout, { playerId: CASH1981, pieceId: scout.id, column: C2.column, row: C2.row, sacrifice: true }))
    expect(done.board.pieces.some((piece) => piece.id === scout.id)).toBe(false)
    expect(me(done).techGrants).toHaveLength(1)
  })

  it('is allowed once per turn', () => {
    const second = put(unwrap(sacrifice(scene())), CASH1981, 'figures/redarmy', C3.column, C3.row)
    const refused = unwrapErr(sacrifice(second))
    expect(describeError(refused)).toContain('only once per turn')
  })

  it('is refused for other civs, outside an enemy city, with nothing to learn, and in the player’s own city', () => {
    expect(describeError(unwrapErr(sacrifice(scene({ civ: 'Romans' }))))).toContain('Only the Russians')
    expect(describeError(unwrapErr(sacrifice(scene({ techs: [] }))))).toContain('nothing to learn')
    const own = put(scene(), CASH1981, 'cities/redcity2', 1, 2)
    const piece = army(own) as BoardPiece
    const refused = unwrapErr(travelFigureCollecting(own, { playerId: CASH1981, pieceId: piece.id, column: 1, row: 2, sacrifice: true }))
    expect(describeError(refused)).toMatch(/another player's city/)
    // Pottery is a tech the Russian has already revealed: nothing new to learn
    const known = unwrap(revealTech(unwrap(chooseTech(scene(), { playerId: CASH1981, techName: 'Pottery' })), { playerId: CASH1981, techName: 'Pottery' }))
    expect(describeError(unwrapErr(sacrifice(known)))).toContain('nothing to learn')
    // Nothing changed by a refusal
    expect(army(scene())).toBeDefined()
  })

  it('is undone in two steps: the removal with its grant, then the move', () => {
    const start = scene({ defended: true })
    const done = unwrap(sacrifice(start))
    const first = unwrap(undoLastBoardChange(done, CASH1981))
    const back = army(first) as BoardPiece
    expect(mapCellOf(first.board, back)).toMatchObject(C2)
    expect(me(first).techGrants).toEqual([])
    expect(sacrificedThisTurn(first, me(first))).toBe(false)
    const second = unwrap(undoLastBoardChange(first, CASH1981))
    expect(mapCellOf(second.board, army(second) as BoardPiece)).toMatchObject(C3)
  })

  it('takes the learned tech back too with the Undo, while the player is still in Movement', () => {
    const done = unwrap(sacrifice(scene()))
    const learned = unwrap(revealTech(unwrap(chooseTech(done, { playerId: CASH1981, techName: 'Pottery' })), { playerId: CASH1981, techName: 'Pottery' }))
    const undone = unwrap(undoLastBoardChange(learned, CASH1981))
    expect(me(undone).techsChosen.some((tech) => tech.name === 'Pottery')).toBe(false)
    expect(me(undone).techGrants).toEqual([])
    expect(mapCellOf(undone.board, army(undone) as BoardPiece)).toMatchObject(C2)
    // The player may then act otherwise: sacrifice again, with a fresh grant
    expect(sacrificedThisTurn(undone, me(undone))).toBe(false)
  })

  it('cannot be undone with the tech once the player has left Movement, and the grant cannot be used in Research', () => {
    const done = unwrap(sacrifice(scene()))
    const learned = unwrap(revealTech(unwrap(chooseTech(done, { playerId: CASH1981, techName: 'Pottery' })), { playerId: CASH1981, techName: 'Pottery' }))
    const research = unwrap(markPhasesDone(learned, { playerId: CASH1981, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    expect(unwrapErr(undoLastBoardChange(research, CASH1981)).kind).toMatch(/BOARD_UNDO_(SACRIFICE_TECH_LEARNED|PHASE_ENDED)/)
    const later = unwrap(markPhasesDone(done, { playerId: CASH1981, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    expect(toPlayerView(later, CASH1981).you?.startOfTurn?.techGrants[0]?.usableNow).toBe(false)
    const unused = unwrap(revealTech(unwrap(chooseTech(later, { playerId: CASH1981, techName: 'Pottery' })), { playerId: CASH1981, techName: 'Pottery' }))
    expect(me(unused).techGrants[0]?.usedFor).toBeUndefined()
  })

  it('is refused outside the Movement phase and changes nothing', () => {
    const early = scene({ phase: 'SOT' })
    expect(describeError(unwrapErr(sacrifice(early)))).toContain('Movement phase')
    expect(army(early)).toBeDefined()
  })

  it('lets a Russian scout into a defended enemy city only to be sacrificed, and no other civ’s scout into any enemy city', () => {
    const russian = put(scene({ defended: true }), CASH1981, 'figures/redscout', C3.column, C3.row)
    const scout = russian.board.pieces.find((piece) => piece.assetId === 'figures/redscout') as BoardPiece
    const plain = unwrapErr(travelFigureCollecting(russian, { playerId: CASH1981, pieceId: scout.id, column: C2.column, row: C2.row }))
    expect(describeError(plain)).toContain('only a Russian scout')
    const stolen = unwrap(travelFigureCollecting(russian, { playerId: CASH1981, pieceId: scout.id, column: C2.column, row: C2.row, sacrifice: true }))
    expect(me(stolen).techGrants).toHaveLength(1)
    const roman = put(scene({ civ: 'Romans', defended: true }), CASH1981, 'figures/redscout', C3.column, C3.row)
    const romanScout = roman.board.pieces.find((piece) => piece.assetId === 'figures/redscout') as BoardPiece
    expect(unwrapErr(travelFigure(roman, { playerId: CASH1981, pieceId: romanScout.id, column: C2.column, row: C2.row })).kind).toBe('FIGURE_MOVE_ILLEGAL')
    const undefended = put(scene({ civ: 'Romans' }), CASH1981, 'figures/redscout', C3.column, C3.row)
    const other = undefended.board.pieces.find((piece) => piece.assetId === 'figures/redscout') as BoardPiece
    expect(unwrapErr(travelFigure(undefended, { playerId: CASH1981, pieceId: other.id, column: C2.column, row: C2.row })).kind).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('does not take the learned tech back once something else was done, and hides a tech held hidden again', () => {
    const held = unwrap(chooseTech(scene(), { playerId: CASH1981, techName: 'Pottery' }))
    const done = unwrap(sacrifice(held))
    expect(me(done).techGrants[0]?.heldHidden).toEqual(['Pottery'])
    const learned = unwrap(revealTech(done, { playerId: CASH1981, techName: 'Pottery' }))
    const undone = unwrap(undoLastBoardChange(learned, CASH1981))
    expect(me(undone).techsChosen.find((tech) => tech.name === 'Pottery')?.hidden).toBe(true)
    // An action that is not the tech's own choice or reveal stops the Undo
    const acted = { ...learned, log: [...learned.log, { ...learned.log.at(-1)!, id: 'later', assistedActionId: 'x' }] }
    expect(unwrapErr(undoLastBoardChange(acted, CASH1981)).kind).toBe('BOARD_UNDO_SACRIFICE_TECH_LEARNED')
  })

  it('finds the other player’s city from the public board for the question the web asks', () => {
    const state = scene()
    expect(enemyCityCentredAt(state.board, 'Red', C2)?.assetId).toBe('cities/bluecity2')
    expect(enemyCityCentredAt(state.board, 'Blue', C2)).toBeUndefined()
    expect(enemyCityCentredAt(state.board, 'Red', C3)).toBeUndefined()
    expect(findPlayer(state, KARANDRAS1)?.techsChosen.some((tech) => tech.name === 'Pottery' && !tech.hidden)).toBe(true)
  })

  it('makes an army that enters another player’s city attack it: the move ends and the owner fights, with nobody inside', () => {
    const undefended = scene({ civ: 'Romans' })
    const piece = army(undefended) as BoardPiece
    const options = figureMovementOptions(undefended.board, { ...me(undefended), stackingLimit: 1 }, piece, 1, [], [])
    expect(options?.destinations.find((cell) => cell.column === C2.column && cell.row === C2.row)).toMatchObject({ contact: true, ends: true })
    // Not crossed either: the squares behind the city are out of reach for the army
    expect(options?.destinations.some((cell) => cell.column === C2.column && cell.row === C2.row - 1)).toBe(false)
    const moved = unwrap(travelFigureCollecting(undefended, { playerId: CASH1981, pieceId: piece.id, column: C2.column, row: C2.row }))
    expect(moved.battle).toMatchObject({ attacker: { kind: 'player', playerId: CASH1981 }, defender: { kind: 'player', playerId: KARANDRAS1 } })
  })
})
