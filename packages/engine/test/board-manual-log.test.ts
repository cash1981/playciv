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
import { mapTop, playerAreas } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { appendLog } from '../src/log.js'
import { unwrap, unwrapErr } from '../src/result.js'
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

  it('deletes the line when the change is undone and writes it again on a Redo', () => {
    const undone = unwrap(undoLastBoardChange(placed, CASH1981))
    expect(undone.log).toHaveLength(placed.log.length - 1)
    expect(lines(undone).join('\n')).not.toContain('placed')
    const redone = unwrap(redoLastBoardChange(undone, CASH1981))
    expect(lines(redone).at(-1)).toBe(`${who} placed ${piece.label} at C4`)
    expect(redone.board.history.at(-1)?.announced?.[0]?.id).toBe(redone.log.at(-1)?.id)
    // Undo again after the Redo still deletes the new line
    expect(unwrap(undoLastBoardChange(redone, CASH1981)).log).toHaveLength(placed.log.length - 1)
  })

  it('deletes only its own line when other lines were written after it', () => {
    const later = appendLog(placed, { username: 'System', publicLog: 'something else' })
    const undone = unwrap(undoLastBoardChange(later, CASH1981))
    expect(lines(undone)).toEqual(['something else'])
  })

  it('refuses Undo of a change made in a phase the player has ended since', () => {
    const ended = unwrap(markPhasesDone(placed, { playerId: CASH1981, turnNumber: 1, upToPhase: 'SOT' }))
    expect(unwrapErr(undoLastBoardChange(ended, CASH1981)).kind).toBe('BOARD_UNDO_PHASE_ENDED')
    // A change made after that is still undoable, and the older one stays sealed
    const next = done(ended, (s) => rotatePiece(s, { playerId: CASH1981, pieceId: piece.id }))
    const undone = unwrap(undoLastBoardChange(next, CASH1981))
    expect(undone.board.history).toHaveLength(ended.board.history.length)
    expect(unwrapErr(undoLastBoardChange(undone, CASH1981)).kind).toBe('BOARD_UNDO_PHASE_ENDED')
  })

  it('asks for confirmation when the Undo would write to the log, and not when it only deletes', () => {
    expect(unwrap(undoLastBoardChange(placed, CASH1981, { requireConfirmation: true })).log).toHaveLength(placed.log.length - 1)
    // The drawn tile: its hut and village tokens come off first, then the tile itself goes back into the deck
    let drawn = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'TILES' }))
    while (drawn.board.history.length > 1) drawn = unwrap(undoLastBoardChange(drawn, CASH1981))
    const asked = undoLastBoardChange(drawn, CASH1981, { requireConfirmation: true })
    expect(asked.ok ? 'ok' : unwrapErr(asked).kind).toBe('BOARD_UNDO_LOGGED')
    expect(unwrap(undoLastBoardChange(drawn, CASH1981)).board.history).toHaveLength(0)
  })

  it('does not log a change that was not announced, nor delete anything when it is undone', () => {
    const quiet = unwrap(placePiece(firstCivGame(), { playerId: CASH1981, assetId: 'resources/hut', x: 200, y: top + 300 }))
    const undone = unwrap(undoLastBoardChange(quiet, CASH1981))
    expect(undone.log).toHaveLength(quiet.log.length)
  })

  it('does not give the hut and village tokens a tile brings a line of their own', () => {
    const before = firstCivGame()
    const drawn = unwrap(draw(before, { playerId: CASH1981, sheetName: 'TILES' }))
    const announced = announceManualBoardChange(before, drawn, CASH1981, undefined)
    expect(announced.board.history[0]?.announced).toHaveLength(1)
    expect(announced.board.history.slice(1).every((entry) => entry.announced === undefined && entry.logLength === announced.log.length)).toBe(true)
  })

  it('uses a given line for a wonder owner and deletes it when it is undone', () => {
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
    expect(lines(undone)).toEqual(lines(wonder))

    const cleared = done(assigned, (s) => setWonderOwner(s, { playerId: CASH1981, pieceId: wonderPiece.id, ownerId: null }))
    expect(lines(cleared).at(-1)).toMatch(new RegExp(`^${who} cleared the owner of `))
  })

  it('logs a typed city production, and nothing when it did not change', () => {
    const withCity = done(firstCivGame(), (s) => placePiece(s, { playerId: CASH1981, assetId: 'cities/redcity2', x: 200, y: top + 300 }))
    const city = withCity.board.pieces.find((candidate) => candidate.category === 'city')
    if (city === undefined) throw new Error('the city should be on the board')
    const typed = done(withCity, (s) => setCityProductionOverride(s, { playerId: CASH1981, pieceId: city.id, value: 7 }))
    expect(lines(typed).at(-1)).toMatch(new RegExp(`^${who} set the production of .* to 7$`))
    const same = done(typed, (s) => setCityProductionOverride(s, { playerId: CASH1981, pieceId: city.id, value: 7 }))
    expect(same.log).toHaveLength(typed.log.length)
  })

  it('does not bring an undone change back into a phase the player has ended', () => {
    const undone = unwrap(undoLastBoardChange(placed, CASH1981))
    expect(undone.board.redo).toHaveLength(1)
    const ended = unwrap(markPhasesDone(undone, { playerId: CASH1981, turnNumber: 1, upToPhase: 'SOT' }))
    expect(ended.board.redo).toHaveLength(0)
    expect(unwrapErr(redoLastBoardChange(ended, CASH1981)).kind).toBe('NOTHING_TO_REDO_ON_BOARD')
  })

  it('keeps Undo working for a player when another player Undo made the history shorter', () => {
    const other = placed.players.find((player) => player.playerId !== CASH1981)
    if (other === undefined) throw new Error('the game should have a second player')
    // The other player has a change of their own at the bottom, then Cash ends a phase on top of it
    const theirs = unwrap(placePiece(firstCivGame(), { playerId: other.playerId, assetId: 'resources/hut', x: 400, y: top + 300 }))
    const ended = unwrap(markPhasesDone(theirs, { playerId: CASH1981, turnNumber: 1, upToPhase: 'SOT' }))
    const shorter = unwrap(undoLastBoardChange(ended, other.playerId))
    const mine = done(shorter, (s) => placePiece(s, { playerId: CASH1981, assetId: 'resources/hut', x: 200, y: top + 300 }))
    expect(unwrap(undoLastBoardChange(mine, CASH1981)).board.history).toHaveLength(0)
  })

  it('takes the start player line away with an Undo of the marker move', () => {
    const marker = done(firstCivGame(), (s) => placePiece(s, { playerId: CASH1981, assetId: 'markers/startplayer', x: 200, y: top + 300 }))
    const startLines = (state: GameState): number => lines(state).filter((line) => line.includes('is now the start player')).length
    const moved = marker.board.pieces.find((candidate) => candidate.assetId === 'markers/startplayer')
    if (moved === undefined) throw new Error('the marker should be on the board')
    const other = marker.players.find((player) => player.playerId !== CASH1981)
    const area = other === undefined ? undefined : playerAreas(marker.board, marker.players).find((candidate) => candidate.playerId === other.playerId)
    if (area === undefined) throw new Error('the other player should have an area')
    const dragged = done(marker, (s) => movePiece(s, { playerId: CASH1981, pieceId: moved.id, x: area.x + 20, y: area.y + 40 }))
    expect(startLines(dragged)).toBeGreaterThan(startLines(marker))
    expect(startLines(unwrap(undoLastBoardChange(dragged, CASH1981)))).toBe(startLines(marker))
  })
})
