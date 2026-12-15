/**
 * An army that ends its move on another player's figures is in a battle with them, started at once (human, 2026-12-09:
 * "when I attack another figure the system sets up the battle against the player who is attacked"). The loot is taken by the winner (`loot.ts`).
 */

import { describe, expect, it } from 'vitest'

import { endBattleAction, initiateBattle } from '../src/actions/arena.js'
import { placePiece, redoLastBoardChange, undoLastBoardChange } from '../src/actions/board.js'
import { withdrawFromGame } from '../src/actions/game.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { travelGroup } from '../src/actions/travel-group.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { toPlayerView } from '../src/state.js'

import { coverMap } from './cover-map.js'
import { CASH1981, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return {
    ...base,
    players: base.players.map((player, index) => ({ ...player, color: colours[index] ?? 'Yellow', stats: { ...player.stats, mvmt: '4', stacking: 3 } })),
  }
}

function place(state: GameState, assetId: string, column: number, row: number, playerId = CASH1981): GameState {
  state = coverMap(state)
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(
    placePiece(state, {
      playerId,
      assetId,
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
      y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
    }),
  )
}

const piece = (state: GameState, assetId: string): BoardPiece => {
  const found = state.board.pieces.find((candidate) => candidate.assetId === assetId)
  if (found === undefined) throw new Error(`no ${assetId}`)
  return found
}

const march = (state: GameState, assetId: string) =>
  unwrap(travelFigureCollecting(state, { playerId: CASH1981, pieceId: piece(state, assetId).id, column: 2, row: 1 }))

/** Red army on B2, a Blue army on C2. */
const scene = (): GameState => place(place(game(), 'figures/redarmy', 1, 1), 'figures/bluearmy', 2, 1, KARANDRAS1)

describe('an army that moves onto another player’s figures', () => {
  it('starts a battle against the owner of the figures, the mover attacking', () => {
    const moved = march(scene(), 'figures/redarmy')
    expect(moved.battle).toMatchObject({ attacker: { kind: 'player', playerId: CASH1981 }, defender: { kind: 'player', playerId: KARANDRAS1 } })
    expect(moved.log.some((entry) => entry.publicLog.includes('has initiated a battle against Karandras1'))).toBe(true)
  })

  it('does not let a scout move onto the figures at all, so no battle starts for one', () => {
    const state = place(place(game(), 'figures/redscout', 1, 1), 'figures/bluearmy', 2, 1, KARANDRAS1)
    const result = travelFigureCollecting(state, { playerId: CASH1981, pieceId: piece(state, 'figures/redscout').id, column: 2, row: 1 })
    expect(result.ok).toBe(false)
  })

  it('does not start one while a battle is on, and the move is still made', () => {
    const busy = unwrap(initiateBattle(scene(), { initiatorId: KARANDRAS1, opponentId: ITCHI }))
    const moved = march(busy, 'figures/redarmy')
    expect(moved.battle?.attacker.playerId).toBe(KARANDRAS1)
    expect(piece(moved, 'figures/redarmy').x).not.toBe(piece(busy, 'figures/redarmy').x)
  })

  it('does not start one onto an empty square or onto its own figures', () => {
    const empty = place(game(), 'figures/redarmy', 1, 1)
    expect(march(empty, 'figures/redarmy').battle).toBeNull()
    const own = place(place(game(), 'figures/redarmy', 1, 1), 'figures/redscout', 2, 1)
    expect(march(own, 'figures/redarmy').battle).toBeNull()
  })

  it('leaves the battle to the players when armies of two other players share the square', () => {
    const crowded = place(scene(), 'figures/greenarmy', 2, 1, ITCHI)
    expect(march(crowded, 'figures/redarmy').battle).toBeNull()
  })

  it('starts no battle for scouts alone: they are taken without one', () => {
    const scouts = place(place(game(), 'figures/redarmy', 1, 1), 'figures/bluescout', 2, 1, KARANDRAS1)
    const moved = march(scouts, 'figures/redarmy')
    expect(moved.battle).toBeNull()
    expect(piece(moved, 'figures/redarmy').x).not.toBe(piece(scouts, 'figures/redarmy').x)
  })

  it('fights the army, not the scouts, when scouts of another player share its square', () => {
    const mixed = place(place(scene(), 'figures/bluescout', 2, 1, KARANDRAS1), 'figures/greenscout', 2, 1, ITCHI)
    expect(march(mixed, 'figures/redarmy').battle).toMatchObject({ defender: { playerId: KARANDRAS1 } })
  })

  it('starts one battle for a group of two armies, when the lead army is on the square', () => {
    const twoArmies = place(scene(), 'figures/redarmy', 1, 1)
    const [first, second] = twoArmies.board.pieces.filter((candidate) => candidate.assetId === 'figures/redarmy')
    const moved = unwrap(
      travelGroup(twoArmies, {
        playerId: CASH1981,
        pieceIds: [(first as BoardPiece).id, (second as BoardPiece).id],
        column: 2,
        row: 1,
        route: [{ column: 2, row: 1 }],
      }),
    )
    expect(moved.battle).toMatchObject({ attacker: { playerId: CASH1981 }, defender: { playerId: KARANDRAS1 } })
    expect(moved.log.filter((entry) => entry.publicLog.includes('has initiated a battle'))).toHaveLength(1)
    // The group's one board entry still counts every line made since
    expect(moved.board.history.at(-1)?.logLength).toBe(moved.log.length)
  })

  it('starts no battle for a disbanding move', () => {
    const state = scene()
    const result = travelFigureCollecting(state, { playerId: CASH1981, pieceId: piece(state, 'figures/redarmy').id, column: 2, row: 1, disband: true })
    // Whether the rules let an army disband there or not, no battle starts
    expect(result.ok ? result.value.battle : null).toBeNull()
  })

  it('keeps the move and starts no battle when the owner has withdrawn', () => {
    const left = unwrap(withdrawFromGame(scene(), KARANDRAS1))
    const moved = march(left, 'figures/redarmy')
    expect(moved.battle).toBeNull()
    expect(piece(moved, 'figures/redarmy').x).not.toBe(piece(left, 'figures/redarmy').x)
  })

  it('does not count figures that belong to nobody as an opponent', () => {
    // No one plays the Russians, so a white army is nobody's (it is made from a blue one: only Russians may place it)
    const white = (state: GameState): GameState => {
      const first = state.board.pieces.find((candidate) => candidate.assetId === 'figures/bluearmy')
      return { ...state, board: { ...state.board, pieces: state.board.pieces.map((candidate) => (candidate === first ? { ...candidate, assetId: 'figures/whitearmy' } : candidate)) } }
    }
    const mixed = white(place(scene(), 'figures/bluearmy', 2, 1, KARANDRAS1))
    expect(march(mixed, 'figures/redarmy').battle).toMatchObject({ defender: { playerId: KARANDRAS1 } })
    expect(march(white(scene()), 'figures/redarmy').battle).toBeNull()
  })

  describe('the Undo of the move', () => {
    it('calls off the battle it started and puts the army back', () => {
      const moved = march(scene(), 'figures/redarmy')
      const undone = unwrap(undoLastBoardChange(moved, CASH1981))
      expect(undone.battle).toBeNull()
      expect(piece(undone, 'figures/redarmy').x).toBe(piece(scene(), 'figures/redarmy').x)
      expect(undone.log.at(-1)?.publicLog).toContain('the battle it started is called off')
    })

    it('is followed by a Redo that starts the battle again, which an Undo calls off once more', () => {
      const moved = march(scene(), 'figures/redarmy')
      const undone = unwrap(undoLastBoardChange(moved, CASH1981))
      const redone = unwrap(redoLastBoardChange(undone, CASH1981))
      expect(redone.battle).toMatchObject({ attacker: { playerId: CASH1981 }, defender: { playerId: KARANDRAS1 } })
      expect(redone.battle?.id).not.toBe(moved.battle?.id)
      expect(piece(redone, 'figures/redarmy').x).toBe(piece(moved, 'figures/redarmy').x)
      expect(unwrap(undoLastBoardChange(redone, CASH1981)).battle).toBeNull()
    })

    it('is followed by no battle at a Redo when the opponent’s army has left the square meanwhile', () => {
      const moved = march(scene(), 'figures/redarmy')
      const undone = unwrap(undoLastBoardChange(moved, CASH1981))
      const bluearmy = piece(undone, 'figures/bluearmy')
      // The board changes without a history entry of its own, as a Redo needs the stack to be left alone
      const away = { ...undone, board: { ...undone.board, pieces: undone.board.pieces.filter((candidate) => candidate.id !== bluearmy.id) } }
      const redone = unwrap(redoLastBoardChange(away, CASH1981))
      expect(redone.battle).toBeNull()
      expect(piece(redone, 'figures/redarmy').x).toBe(piece(moved, 'figures/redarmy').x)
    })

    it('is followed by no battle at a Redo when another player’s army now stands there too', () => {
      const moved = march(scene(), 'figures/redarmy')
      const undone = unwrap(undoLastBoardChange(moved, CASH1981))
      const blue = piece(undone, 'figures/bluearmy')
      const green: BoardPiece = { ...blue, id: 'green-visitor', assetId: 'figures/greenarmy' }
      const crowded = { ...undone, board: { ...undone.board, pieces: [...undone.board.pieces, green] } }
      expect(unwrap(redoLastBoardChange(crowded, CASH1981)).battle).toBeNull()
    })

    it('is followed by one battle at a Redo of a group move', () => {
      const twoArmies = place(scene(), 'figures/redarmy', 1, 1)
      const ids = twoArmies.board.pieces.filter((candidate) => candidate.assetId === 'figures/redarmy').map((candidate) => candidate.id)
      const moved = unwrap(travelGroup(twoArmies, { playerId: CASH1981, pieceIds: ids, column: 2, row: 1, route: [{ column: 2, row: 1 }] }))
      const undone = unwrap(undoLastBoardChange(moved, CASH1981))
      expect(undone.battle).toBeNull()
      const redone = unwrap(redoLastBoardChange(undone, CASH1981))
      expect(redone.battle).toMatchObject({ attacker: { playerId: CASH1981 }, defender: { playerId: KARANDRAS1 } })
      expect(redone.log.filter((entry) => entry.publicLog.includes('has initiated a battle'))).toHaveLength(2)
      expect(redone.board.history.length).toBe(moved.board.history.length)
    })

    it('is followed by no battle at a Redo when the first battle had begun and stayed on', () => {
      const moved = march(scene(), 'figures/redarmy')
      const begun = { ...moved, battle: { ...(moved.battle as NonNullable<typeof moved.battle>), techWounds: [{} as never] } }
      const undone = unwrap(undoLastBoardChange(begun, CASH1981))
      expect(undone.battle).not.toBeNull()
      expect(undone.startedBattles ?? []).toHaveLength(0)
    })

    it('brings back the window of the battle that had just ended', () => {
      const ended = unwrap(endBattleAction(unwrap(initiateBattle(scene(), { initiatorId: KARANDRAS1, opponentId: ITCHI })), { playerId: KARANDRAS1 }))
      expect(ended.endedBattle).not.toBeNull()
      const moved = march(ended, 'figures/redarmy')
      expect(moved.endedBattle).toBeNull()
      expect(unwrap(undoLastBoardChange(moved, CASH1981)).endedBattle).toEqual(ended.endedBattle)
    })

    it.each([
      ['a unit departed', { departedUnits: [{} as never] }],
      ['a battle card was played', { cardBonuses: [{} as never] }],
      ['a tech wound was paid', { techWounds: [{} as never] }],
      ['a heal was used', { heals: [{} as never] }],
      ['Sun Tzu passed', { sunTzu: [KARANDRAS1] }],
      ['Zhukov was played', { zhukov: [{} as never] }],
    ])('leaves the battle on once something has happened in it: %s', (_what, change) => {
      const moved = march(scene(), 'figures/redarmy')
      const begun = { ...moved, battle: { ...(moved.battle as NonNullable<typeof moved.battle>), ...change } }
      const undone = unwrap(undoLastBoardChange(begun, CASH1981))
      expect(undone.battle).not.toBeNull()
      // The army is back all the same
      expect(piece(undone, 'figures/redarmy').x).toBe(piece(scene(), 'figures/redarmy').x)
    })

    it('leaves the battle on once an assisted action was played after the move', () => {
      const moved = march(scene(), 'figures/redarmy')
      const played = { ...moved, log: [...moved.log, { ...moved.log.at(-1)!, assistedActionId: 'u1' }] }
      expect(unwrap(undoLastBoardChange(played, CASH1981)).battle).not.toBeNull()
    })

    it('keeps what it records about the battle before it out of every projection', () => {
      const ended = unwrap(endBattleAction(unwrap(initiateBattle(scene(), { initiatorId: KARANDRAS1, opponentId: ITCHI })), { playerId: KARANDRAS1 }))
      const moved = march(ended, 'figures/redarmy')
      expect(moved.startedBattles).toHaveLength(1)
      for (const viewer of [CASH1981, KARANDRAS1, ITCHI]) {
        const view = JSON.stringify(toPlayerView(moved, viewer))
        expect(view).not.toContain('startedBattles')
        expect(view).not.toContain('endedBefore')
      }
    })

    it('calls off the one battle of a group move', () => {
      const twoArmies = place(scene(), 'figures/redarmy', 1, 1)
      const ids = twoArmies.board.pieces.filter((candidate) => candidate.assetId === 'figures/redarmy').map((candidate) => candidate.id)
      const moved = unwrap(travelGroup(twoArmies, { playerId: CASH1981, pieceIds: ids, column: 2, row: 1, route: [{ column: 2, row: 1 }] }))
      const undone = unwrap(undoLastBoardChange(moved, CASH1981))
      expect(undone.battle).toBeNull()
      expect(undone.board.history.length).toBe(twoArmies.board.history.length)
    })
  })
})
