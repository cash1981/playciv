/** The computer takes a wonder out of the game with Monarchy (issue #195). */
import { describe, expect, it } from 'vitest'

// The engine's entry first: `candidates` on its own walks into an import cycle
import '../src/index.js'
import { placePiece, setWonderOwner } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { findBoardAsset, mapTop } from '../src/board.js'
import { phaseMoves } from '../src/computer/candidates.js'
import { evaluate, readMap } from '../src/computer/evaluate.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { turnStatus } from '../src/turn.js'

import { withPieceInArea } from './assisted-fixture.js'
import { CASH1981, KARANDRAS1 } from './fixture.js'
import { put, sotTurn, withAmerica } from './sot-fixture.js'

const w = { ...DEFAULT_WEIGHTS, civilizations: {} }

/** City Management with Monarchy, a Silk in hand, and an ancient wonder of the rival's on the board. */
function scene(): { readonly state: GameState; readonly wonderPieceId: string } {
  const base = put(withAmerica(sotTurn()), CASH1981, 'cities/redcapital2', 1, 1)
  const monarchy = base.techs.find((tech) => tech.name === 'Monarchy')
  if (monarchy === undefined) throw new Error('no Monarchy')
  const holding = withPieceInArea({
    ...base,
    players: base.players.map((player) =>
      player.playerId !== CASH1981 ? player : { ...player, techsChosen: [{ ...monarchy, hidden: false }] }),
  }, 'resources/silk').state
  const asset = findBoardAsset('wonders/pyramids')
  if (asset === undefined) throw new Error('no wonder')
  const placed = unwrap(placePiece(holding, { playerId: CASH1981, assetId: asset.id, x: 40, y: mapTop(holding.board) + 40 }))
  const wonderPieceId = placed.board.pieces.at(-1)?.id ?? ''
  const owned = unwrap(setWonderOwner(placed, { playerId: CASH1981, pieceId: wonderPieceId, ownerId: KARANDRAS1 }))
  return { state: unwrap(markPhasesDone(owned, { playerId: CASH1981, turnNumber: turnStatus(owned).currentTurn, upToPhase: 'TRADE' })), wonderPieceId }
}

describe('the computer with Monarchy and Silk', () => {
  it('can obsolete the rival\'s ancient wonder, and counts that as worth doing', () => {
    const { state, wonderPieceId } = scene()
    const move = phaseMoves(state, CASH1981, 'CM').find((candidate) =>
      candidate.kind === 'action' && candidate.action === 'monarchy' && JSON.stringify(candidate.payload).includes(wonderPieceId))
    expect(move).toBeDefined()
    const after = unwrap(applyComputerMove(state, CASH1981, move!))
    const map = readMap(state.board)
    expect(evaluate(after, CASH1981, w, map)).toBeGreaterThan(evaluate(state, CASH1981, w, map))
  })
})

describe('the computer with Barracks and no Military Science', () => {
  it('values the tech higher the more Barracks it would upgrade', () => {
    const withBarracks = (count: number): number => {
      let state = put(withAmerica(sotTurn()), CASH1981, 'cities/redcapital2', 1, 1)
      for (const [column, row] of [[0, 0], [1, 0], [2, 0]].slice(0, count)) {
        state = put(state, CASH1981, 'buildings/barracks', column!, row!)
      }
      const science = state.techs.find((tech) => tech.name === 'Military Science')
      if (science === undefined) throw new Error('no Military Science')
      // A free tech that can only be Military Science: the score counts what choosing it would add
      const granted: GameState = {
        ...state,
        players: state.players.map((player) =>
          player.playerId !== CASH1981 ? player : { ...player, techGrants: [{ id: 'g1', source: 'test', sourceName: 'test', level: 3, turnNumber: 1 }] } as unknown as typeof player),
        techs: [science],
      }
      const map = readMap(granted.board)
      return evaluate(granted, CASH1981, w, map) - evaluate(state, CASH1981, w, map)
    }
    expect(withBarracks(3)).toBeGreaterThan(withBarracks(0))
  })
})
