/**
 * The Germans' free resource: owed on the first reveal of a unit tech, taken from the market with a button.
 */

import { describe, expect, it } from 'vitest'

import { placePiece, undoLastBoardChange } from '../src/actions/board.js'
import { removeTech, revealTech } from '../src/actions/player.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { marketCount } from '../src/market-resources.js'
import { unwrap } from '../src/result.js'
import { toPlayerView } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { withCivilization } from './culture-advance-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'
import { chooseAnyway } from './research-fixture.js'

const germans = (): GameState => withCivilization(firstCivGame(), 'Germans')
const learn = (state: GameState, techName: string): GameState =>
  unwrap(revealTech(chooseAnyway(state, CASH1981, techName), { playerId: CASH1981, techName }))
const offered = (state: GameState, playerId = CASH1981) =>
  toPlayerView(state, playerId).you?.availableActions.find((action) => action.action === 'germanResource')
let requests = 0
const take = (state: GameState, resource: string, playerId = CASH1981) =>
  performAssistedAction(state, { playerId, action: 'germanResource', payload: { marketResource: resource }, requestId: `german-${++requests}` })
const tokens = (state: GameState) => state.board.pieces.filter((piece) => piece.assetId.startsWith('resources/'))
const undoTake = (state: GameState): GameState => {
  const entry = [...state.log].reverse().find((line) => line.publicLog.includes('from the market as the Germans'))
  if (entry === undefined) throw new Error('no line')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  for (const playerId of [KARANDRAS1, ITCHI, CHUL]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true }))
  return next
}

describe('the Germans’ free resource', () => {
  it('is offered from the reveal, to the Germans only, in every phase', () => {
    expect(offered(germans())?.status).toBe('not-owned')
    const revealed = learn(germans(), 'Chivalry')
    expect(offered(revealed)).toMatchObject({ status: 'ready', phase: 'ANY', buttonText: 'Take a free resource' })
    expect(offered(revealed, KARANDRAS1)?.status).toBe('not-owned')
  })

  it('takes the chosen token from the market once, and says so publicly', () => {
    const revealed = learn(germans(), 'Chivalry')
    const taken = unwrap(take(revealed, 'iron'))
    expect(tokens(taken)).toHaveLength(tokens(revealed).length + 1)
    expect(marketCount(taken, 'iron')).toBe(marketCount(revealed, 'iron') - 1)
    expect(taken.log.map((entry) => entry.publicLog)).toContain('cash1981 took Iron from the market as the Germans (Chivalry)')
    expect(offered(taken)?.status).toBe('not-owned')
    expect(take(taken, 'iron').ok).toBe(false)
  })

  it('is owed once for each unit tech', () => {
    const both = learn(learn(germans(), 'Chivalry'), 'Flight')
    const once = unwrap(take(both, 'iron'))
    expect(offered(once)?.status).toBe('ready')
    expect(offered(unwrap(take(once, 'wheat')))?.status).toBe('not-owned')
  })

  const owed = (state: GameState) => (state.techRevealEffects ?? []).reduce((sum, effect) => sum + (effect.resourcesOwed ?? 0), 0)
  const said = (state: GameState) => state.log.map((entry) => entry.publicLog)

  it('is one for each unit type the tech upgrades: 3 for Logistics alone, 2 after Chivalry', () => {
    const alone = learn(germans(), 'Logistics')
    expect(owed(alone)).toBe(3)
    expect(said(alone)).toContain('cash1981 may take 3 resources of their choice from the market as the Germans (Logistics)')
    const after = learn(unwrap(take(learn(germans(), 'Chivalry'), 'iron')), 'Logistics')
    expect(owed(after)).toBe(2)
    expect(said(after)).toContain('cash1981 may take 2 resources of their choice from the market as the Germans (Logistics)')
    // A tech that raises nothing any further gives none
    expect(owed(learn(learn(germans(), 'Logistics'), 'Chivalry'))).toBe(3)
  })

  it('takes several one at a time, gets one back on an undo, and returns them all with the tech', () => {
    const revealed = learn(germans(), 'Logistics')
    const two = unwrap(take(unwrap(take(revealed, 'iron')), 'wheat'))
    expect(owed(two)).toBe(1)
    expect(owed(undoTake(two))).toBe(2)
    expect(tokens(undoTake(two))).toHaveLength(tokens(revealed).length + 1)
    const removed = unwrap(removeTech(two, { playerId: CASH1981, techName: 'Logistics' }))
    expect(tokens(removed)).toHaveLength(tokens(revealed).length)
    expect(offered(removed)?.status).toBe('not-owned')
  })

  it('refuses a resource that is not named, or that no one else may take', () => {
    const revealed = learn(germans(), 'Chivalry')
    expect(take(revealed, 'gold').ok).toBe(false)
    expect(take(revealed, 'iron', KARANDRAS1).ok).toBe(false)
  })

  it('is owed again after the taking is undone', () => {
    const revealed = learn(germans(), 'Chivalry')
    const undone = undoTake(unwrap(take(revealed, 'iron')))
    expect(tokens(undone)).toHaveLength(tokens(revealed).length)
    expect(offered(undone)?.status).toBe('ready')
  })

  it('goes with the tech: the token goes back, and an untaken one is no longer owed', () => {
    const revealed = learn(germans(), 'Chivalry')
    const taken = unwrap(take(revealed, 'iron'))
    const removed = unwrap(removeTech(taken, { playerId: CASH1981, techName: 'Chivalry' }))
    expect(tokens(removed)).toHaveLength(tokens(revealed).length)
    expect(marketCount(removed, 'iron')).toBe(marketCount(revealed, 'iron'))
    expect(offered(removed)?.status).toBe('not-owned')
    expect(offered(unwrap(removeTech(revealed, { playerId: CASH1981, techName: 'Chivalry' })))?.status).toBe('not-owned')
  })

  /** The reveal, then a move of the player's own on the board, before any token is taken. */
  const afterAMove = (): GameState =>
    unwrap(placePiece(learn(germans(), 'Chivalry'), { playerId: CASH1981, assetId: 'figures/redarmy', x: 100, y: 100 }))
  const armies = (state: GameState) => state.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy')
  /** The board's Undo takes back the move made before the token, and leaves the token where it went. */
  const expectMoveUndone = (state: GameState) => {
    const undone = unwrap(undoLastBoardChange(state, CASH1981))
    expect(armies(undone)).toHaveLength(armies(state).length - 1)
    expect(tokens(undone)).toHaveLength(tokens(state).length)
  }

  it('lets the board’s Undo pass a token the tech took back, without bringing it home', () => {
    expectMoveUndone(unwrap(removeTech(unwrap(take(afterAMove(), 'iron')), { playerId: CASH1981, techName: 'Chivalry' })))
  })

  it('lets the board’s Undo pass a token a vote took back, without bringing it home', () => {
    expectMoveUndone(undoTake(unwrap(take(afterAMove(), 'iron'))))
  })

  it('keeps the record of what is owed out of the other players’ views', () => {
    const revealed = learn(germans(), 'Chivalry')
    expect(JSON.stringify(toPlayerView(revealed, KARANDRAS1))).not.toContain('resourcesOwed')
    expect(JSON.stringify(toPlayerView(revealed, CASH1981))).not.toContain('resourcesOwed')
  })
})

describe('the Germans’ resources they never took', () => {
  it('wait for the next reveal when the tech is taken back and a taken one is spent', () => {
    const owed = (state: GameState) => (state.techRevealEffects ?? []).reduce((sum, effect) => sum + (effect.resourcesOwed ?? 0), 0)
    const first = learn(germans(), 'Logistics')
    const before = owed(first)
    const taken = unwrap(take(first, 'Wheat'))
    // The token is gone, so not all of the ability can be taken back
    const spent: GameState = { ...taken, board: { ...taken.board, pieces: taken.board.pieces.filter((piece) => !tokens(taken).includes(piece)) } }
    const removed = unwrap(removeTech(spent, { playerId: CASH1981, techName: 'Logistics' }))
    expect(offered(removed)?.status).toBe('not-owned')
    expect(take(removed, 'Wheat').ok).toBe(false)

    const again = learn(removed, 'Logistics')
    expect(owed(again)).toBe(before - 1)
    expect(offered(again)?.status).toBe('ready')
    // Taken back and revealed once more without taking any: still the same number to come
    const third = learn(unwrap(removeTech(again, { playerId: CASH1981, techName: 'Logistics' })), 'Logistics')
    expect(owed(third)).toBe(before - 1)
    // One taken after that and given back with the tech is not lost
    const more = unwrap(take(third, 'Iron'))
    const fourth = learn(unwrap(removeTech(more, { playerId: CASH1981, techName: 'Logistics' })), 'Logistics')
    expect(owed(fourth)).toBe(before - 1)
  })

  it('include those given back when the tech is first taken back', () => {
    const first = learn(germans(), 'Logistics')
    const before = first.techRevealEffects?.[0]?.resourcesOwed ?? 0
    const two = unwrap(take(unwrap(take(first, 'Wheat')), 'Iron'))
    const gone = tokens(two)[0]
    const spent: GameState = { ...two, board: { ...two.board, pieces: two.board.pieces.filter((piece) => piece !== gone) } }
    const again = learn(unwrap(removeTech(spent, { playerId: CASH1981, techName: 'Logistics' })), 'Logistics')
    expect((again.techRevealEffects ?? []).reduce((sum, effect) => sum + (effect.resourcesOwed ?? 0), 0)).toBe(before - 1)
  })
})
