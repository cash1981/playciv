/** Choices and counts the computer must get right: its battle hand, the Germans' free resource and Gunpowder (issue #195). */
import { describe, expect, it } from 'vitest'

import { initiateBattle } from '../src/actions/arena.js'
import { placePiece } from '../src/actions/board.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import { battleHandSizeNow } from '../src/computer/battle.js'
import { openChoices, phaseMoves } from '../src/computer/candidates.js'
import { computerStep } from '../src/computer/choose.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'

import { player, withHutInHand } from './assisted-fixture.js'
import { withCivilization } from './culture-advance-fixture.js'
import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'
import { chooseAnyway } from './research-fixture.js'

const put = (state: GameState, assetId: string, column: number, row: number, playerId = CASH1981): GameState => {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(placePiece(state, {
    playerId,
    assetId,
    x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }))
}

const coloured = (): GameState => {
  const base = firstCivGame()
  const colours: Record<string, string> = { [CASH1981]: 'Red', [KARANDRAS1]: 'Blue' }
  return {
    ...base,
    players: base.players.map((each): Playerhand => ({ ...each, color: colours[each.playerId] ?? each.color, stats: { ...each.stats, mvmt: '3', stacking: 2 } })),
  }
}

describe('the battle hand against a village', () => {
  /** One red army next to the village on (3,1), and two standing on another village. */
  const scene = (): GameState => {
    let state = put(coloured(), 'tiles/tile05', 0, 0)
    state = put(state, 'resources/village', 3, 1)
    state = put(state, 'resources/village', 1, 3)
    state = put(put(state, 'figures/redarmy', 1, 3), 'figures/redarmy', 1, 3)
    return put(state, 'figures/redarmy', 3, 2)
  }
  const handSize = (state: GameState): number => battleHandSizeNow(state, state.battle!, CASH1981)

  it('counts the armies on the village that is fought for, and no others', () => {
    const state = scene()
    const army = state.board.pieces.filter((piece) => piece.category === 'figure').at(-1)!
    const fighting = unwrap(travelFigureCollecting(state, { playerId: CASH1981, pieceId: army.id, column: 3, row: 1, fightVillage: true }))
    expect(fighting.battle?.defender.kind).toBe('barbarians')
    expect(handSize(fighting)).toBe(3)
  })

  it('counts the smallest stack on a village when the battle was started by hand', () => {
    const state = put(scene(), 'figures/redarmy', 3, 1)
    const fighting = unwrap(initiateBattle(state, { initiatorId: CASH1981, opponentId: 'barbarians' }))
    expect(handSize(fighting)).toBe(3)
  })
})

describe('the Germans’ free resource', () => {
  const owed = (): GameState => {
    const state = withCivilization(firstCivGame(), 'Germans')
    return unwrap(revealTech(chooseAnyway(state, CASH1981, 'Chivalry'), { playerId: CASH1981, techName: 'Chivalry' }))
  }

  it('is a choice the computer answers with a token the market has', () => {
    const state = owed()
    const choices = openChoices(state, findPlayer(state, CASH1981)!)
    expect(choices.map((move) => (move.kind === 'action' ? move.action : move.kind))).toEqual(Array(4).fill('germanResource'))
    const step = unwrap(computerStep(state, CASH1981, undefined, { ...DEFAULT_WEIGHTS, civilizations: {} }))
    expect(step.move).toMatchObject({ kind: 'action', action: 'germanResource' })
    expect(openChoices(step.state, findPlayer(step.state, CASH1981)!)).toEqual([])
  })
})

describe('the computer’s Gunpowder', () => {
  it('may destroy a building in the opponent\'s outskirts, paying two resources', () => {
    let state = put(coloured(), 'tiles/tile05', 0, 0)
    state = put(state, 'cities/bluecity2', 9, 9, KARANDRAS1)
    state = put(state, 'buildings/library', 10, 9, KARANDRAS1)
    state = unwrap(revealTech(unwrap(chooseTech(state, { playerId: CASH1981, techName: 'Gunpowder' })), { playerId: CASH1981, techName: 'Gunpowder' }))
    state = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
    state = withHutInHand(withHutInHand(state, 'Iron').state, 'Wheat').state
    const library = state.board.pieces.find((piece) => piece.assetId === 'buildings/library')!
    const destroy = phaseMoves(state, CASH1981, 'CM').find((move) => move.kind === 'action' && move.action === 'gunpowder')
    expect(destroy).toBeDefined()
    const done = unwrap(applyComputerMove(state, CASH1981, destroy!))
    expect(done.board.pieces.some((piece) => piece.id === library.id)).toBe(false)
    expect(player(done).items.filter((item) => item.kind === 'hut' && !item.used && (item.name === 'Iron' || item.name === 'Wheat'))).toEqual([])
  })
})
