import { describe, expect, it } from 'vitest'

import { placePiece } from '../src/actions/board.js'
import { chooseSocialPolicy, removeSocialPolicy, revealSocialPolicy } from '../src/actions/player.js'
import { SQUARE_SIZE, mapTop } from '../src/board.js'
import { travelSpeedOf } from '../src/movement.js'
import { unwrap } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'
import { findPlayer, withPlayer } from '../src/state.js'

import { CASH1981, firstCivGame } from './fixture.js'

const me = (state: GameState): Playerhand => {
  const found = findPlayer(state, CASH1981)
  if (found === undefined) throw new Error('no player')
  return found
}

const chosen = (patch: Partial<Playerhand['stats']> = {}, government?: Playerhand['government']): GameState => {
  const base = firstCivGame()
  const player = me(base)
  const prepared = withPlayer(base, {
    ...player,
    color: 'Red',
    ...(government === undefined ? {} : { government }),
    stats: { ...player.stats, ...patch },
  })
  return unwrap(chooseSocialPolicy(prepared, { playerId: CASH1981, name: 'Natural Religion' }))
}

const reveal = (state: GameState): GameState => unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Natural Religion' }))

function speeds(state: GameState): { army: number; scout: number } {
  const y = mapTop(state.board)
  let s = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'figures/redarmy', x: 0, y }))
  s = unwrap(placePiece(s, { playerId: CASH1981, assetId: 'figures/redscout', x: SQUARE_SIZE * 2, y }))
  const army = s.board.pieces.find((piece) => piece.assetId === 'figures/redarmy')
  const scout = s.board.pieces.find((piece) => piece.assetId === 'figures/redscout')
  if (army === undefined || scout === undefined) throw new Error('missing figure')
  return { army: travelSpeedOf(me(s), army, 1), scout: travelSpeedOf(me(s), scout, 1) }
}

describe('revealing Natural Religion', () => {
  it('writes the army bonus into Movement (2 becomes 2+1): the army moves 3, the scout 2', () => {
    const before = chosen()
    expect(me(before).stats.mvmt).toBe('2')
    const revealed = reveal(before)
    expect(me(revealed).stats.mvmt).toBe('2+1')
    expect(speeds(revealed)).toEqual({ army: 3, scout: 2 })
    expect(revealed.log.at(-1)?.publicLog).toContain('Natural Religion (movement 2+1)')
  })

  it('adds the bonus to what is typed, and leaves a typed bonus alone', () => {
    expect(me(reveal(chosen({ mvmt: '3' }))).stats.mvmt).toBe('3+1')
    expect(me(reveal(chosen({ mvmt: '3+1' }))).stats.mvmt).toBe('3+1')
  })

  it('changes nothing under Anarchy, where social policies have no effect', () => {
    expect(me(reveal(chosen({}, 'Anarchy'))).stats.mvmt).toBe('2')
  })

  it('only counts the first reveal', () => {
    const once = reveal(chosen())
    const twice = reveal(once)
    expect(me(twice).stats.mvmt).toBe('2+1')
  })

  it('stops applying under Anarchy: army and scout both keep the plain speed', () => {
    const revealed = reveal(chosen())
    const anarchy = withPlayer(revealed, { ...me(revealed), government: 'Anarchy' })
    expect(speeds(anarchy)).toEqual({ army: 2, scout: 2 })
  })

  it('takes the written bonus back when the policy is removed', () => {
    const removed = unwrap(removeSocialPolicy(reveal(chosen()), { playerId: CASH1981, name: 'Natural Religion' }))
    expect(me(removed).stats.mvmt).toBe('2')
    expect(speeds(removed)).toEqual({ army: 2, scout: 2 })
  })

  it('leaves Movement alone when a hidden Natural Religion is removed', () => {
    const removed = unwrap(removeSocialPolicy(chosen(), { playerId: CASH1981, name: 'Natural Religion' }))
    expect(me(removed).stats.mvmt).toBe('2')
  })
})
