/**
 * Hand-made board changes are said in the public log (issue #406), except small adjustments
 * that leave a piece where it was; an Undo and a Redo say so too.
 */

import { describe, expect, it } from 'vitest'

import {
  announceManualBoardChange,
  movePiece,
  placePiece,
  redoLastBoardChange,
  removePiece,
  rotatePiece,
  setCityProductionOverride,
  setWonderOwner,
  undoLastBoardChange,
} from '../src/actions/board.js'
import { draw } from '../src/actions/draw.js'
import { mapTop } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'

import { CASH1981, firstCivGame } from './fixture.js'

/** Runs a reducer and announces its change the way the board routes do. */
function done(before: GameState, run: (state: GameState) => ReturnType<typeof placePiece>): GameState {
  return announceManualBoardChange(before, unwrap(run(before)), CASH1981, undefined)
}

/** How the log names the player: name and civilization. */
const who = ((): string => {
  const player = firstCivGame().players.find((candidate) => candidate.playerId === CASH1981)
  return player?.civilization?.name === undefined ? 'cash1981' : `cash1981 - ${player.civilization.name}`
})()

const lines = (state: GameState): string[] => state.log.map((line) => line.publicLog ?? '')

describe('manual board changes in the public log', () => {
  const top = mapTop(firstCivGame().board)
  const placed = done(firstCivGame(), (s) => placePiece(s, { playerId: CASH1981, assetId: 'resources/hut', x: 200, y: top + 300 }))
  const piece = placed.board.pieces[0] as BoardPiece

  it('says what was placed and where', () => {
    expect(lines(placed).at(-1)).toBe(`${who} placed ${piece.label} at C4`)
    expect(placed.board.history.at(-1)?.logLength).toBe(placed.log.length)
  })

  it('logs a move to another square', () => {
    const moved = done(placed, (s) => movePiece(s, { playerId: CASH1981, pieceId: piece.id, x: 600, y: top + 600 }))
    expect(lines(moved).at(-1)).toMatch(new RegExp(`^${who} moved ${piece.label} from C4 to `))
  })

  it('leaves a nudge inside the same square out of the log', () => {
    const nudged = done(placed, (s) => movePiece(s, { playerId: CASH1981, pieceId: piece.id, x: piece.x + 2, y: piece.y, snap: false }))
    expect(nudged.log).toHaveLength(placed.log.length)
    expect(nudged.board.history).toHaveLength(placed.board.history.length + 1)
  })

  it('logs a turn and a removal', () => {
    const turned = done(placed, (s) => rotatePiece(s, { playerId: CASH1981, pieceId: piece.id }))
    expect(lines(turned).at(-1)).toBe(`${who} turned ${piece.label} to 90 degrees`)
    const removed = done(placed, (s) => removePiece(s, { playerId: CASH1981, pieceId: piece.id }))
    expect(lines(removed).at(-1)).toBe(`${who} removed ${piece.label} from C4`)
  })

  it('says it when the change is undone and when it is done again', () => {
    const undone = unwrap(undoLastBoardChange(placed, CASH1981))
    expect(lines(undone).at(-1)).toBe(`${who} took back: placed ${piece.label} at C4`)
    const redone = unwrap(redoLastBoardChange(undone, CASH1981))
    expect(lines(redone).at(-1)).toBe(`${who} did again, after the Undo: placed ${piece.label} at C4`)
  })

  it('does not log a change that was not announced', () => {
    const quiet = unwrap(placePiece(firstCivGame(), { playerId: CASH1981, assetId: 'resources/hut', x: 200, y: top + 300 }))
    const undone = unwrap(undoLastBoardChange(quiet, CASH1981))
    expect(undone.log).toHaveLength(quiet.log.length)
  })

  it('flags every entry one change made, so each Undo step says so', () => {
    // A drawn tile makes the tile entry and one entry per hut or village icon
    const before = firstCivGame()
    const drawn = unwrap(draw(before, { playerId: CASH1981, sheetName: 'TILES' }))
    const announced = announceManualBoardChange(before, drawn, CASH1981, undefined)
    expect(announced.board.history.length).toBeGreaterThan(0)
    expect(announced.board.history.every((entry) => entry.announced === true && entry.logLength === announced.log.length)).toBe(true)
  })

  it('uses a given line for a wonder owner and says so when it is undone', () => {
    const wonder = done(placed, (s) => placePiece(s, { playerId: CASH1981, assetId: 'wonders/internet', x: 1300, y: 1800 }))
    const wonderPiece = wonder.board.pieces.at(-1) as BoardPiece
    const assigned = announceManualBoardChange(
      wonder,
      unwrap(setWonderOwner(wonder, { playerId: CASH1981, pieceId: wonderPiece.id, ownerId: CASH1981 })),
      CASH1981,
      undefined,
      'Wonder The Internet is assigned to cash1981',
    )
    expect(lines(assigned).at(-1)).toBe('Wonder The Internet is assigned to cash1981')
    const undone = unwrap(undoLastBoardChange(assigned, CASH1981))
    expect(lines(undone).at(-1)).toMatch(new RegExp(`^${who} took back: assigned `))

    const cleared = done(assigned, (s) => setWonderOwner(s, { playerId: CASH1981, pieceId: wonderPiece.id, ownerId: null }))
    expect(lines(cleared).at(-1)).toMatch(new RegExp(`^${who} cleared the owner of `))
  })

  it('logs a typed city production, and nothing when it did not change', () => {
    const city = firstCivGame().board.pieces.find((piece) => piece.category === 'city')
    if (city === undefined) return
    const typed = done(firstCivGame(), (s) => setCityProductionOverride(s, { playerId: CASH1981, pieceId: city.id, value: 7 }))
    expect(lines(typed).at(-1)).toMatch(new RegExp(`^${who} set the production of .* to 7$`))
    const same = done(typed, (s) => setCityProductionOverride(s, { playerId: CASH1981, pieceId: city.id, value: 7 }))
    expect(same.log).toHaveLength(typed.log.length)
  })

  it('names whoever redoes the change, not its first author', () => {
    const undone = unwrap(undoLastBoardChange(placed, CASH1981))
    const other = placed.players.find((player) => player.playerId !== CASH1981)
    if (other === undefined) throw new Error('the game should have a second player')
    const redone = unwrap(redoLastBoardChange(undone, other.playerId))
    expect(lines(redone).at(-1)).toMatch(new RegExp(`^${other.username}( - [^ ]+)? did again, after the Undo: placed `))
  })
})
