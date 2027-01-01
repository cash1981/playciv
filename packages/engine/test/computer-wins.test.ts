/** The computer takes a win that needs more than one move, and holds back an opponent who is about to win (issue #195). */
import { beforeAll, describe, expect, it } from 'vitest'

import { movePiece } from '../src/actions/board.js'
import { CULTURE_VICTORY_STEP, cultureCellCenter } from '../src/board.js'
import { computerStep } from '../src/computer/choose.js'
import { evaluate, nearnessToVictory, readMap } from '../src/computer/evaluate.js'
import { winningMove } from '../src/computer/finish.js'
import { phaseToPlay } from '../src/computer/candidates.js'
import { selfPlay } from '../src/computer/self-play.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { cultureMarkerOf } from '../src/culture-track.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { turnHolder, turnStatus } from '../src/turn.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'

const weights = { ...DEFAULT_WEIGHTS, civilizations: {} }
let moment: { readonly state: GameState; readonly playerId: string }

beforeAll(() => {
  let found: typeof moment | undefined
  selfPlay({
    seed: 'computer-wins',
    weights: [weights, weights],
    maxTurns: 1,
    step: (state, _seat, playerId) => {
      if (found === undefined && phaseToPlay(state, playerId) === 'CM') found = { state, playerId }
      return computerStep(state, playerId, undefined, weights)
    },
  })
  moment = found!
}, 60_000)

const changed = (state: GameState, playerId: string, change: (player: Playerhand) => Partial<Playerhand>): GameState => ({
  ...state,
  players: state.players.map((player) => (player.playerId === playerId ? { ...player, ...change(player) } : player)),
})

const onStep = (state: GameState, playerId: string, step: number): GameState => {
  const marker = cultureMarkerOf(state, findPlayer(state, playerId)!)!.piece
  const { x } = cultureCellCenter(state.board, step)
  return unwrap(movePiece(state, { playerId, pieceId: marker.id, x: x - marker.width / 2, y: marker.y }))
}

const withCoins = (state: GameState, playerId: string, coins: number): GameState =>
  changed(state, playerId, (player) => ({ stats: { ...player.stats, coinSources: { ...player.stats.coinSources, sheet: coins } } }))

describe('a win that takes two moves', () => {
  /** One step from the Culture Victory, one culture short of it, with the trade it costs. */
  const almost = (): GameState => {
    const { state, playerId } = moment
    return changed(onStep(state, playerId, CULTURE_VICTORY_STEP - 1), playerId, (player) => ({ stats: { ...player.stats, culture: 6, trade: 6 } }))
  }

  it('devotes a city to the arts to pay for the last step, and takes it', () => {
    const { playerId } = moment
    const first = winningMove(almost(), playerId, 'CM')
    expect(first).toMatchObject({ kind: 'action', action: 'devoteToTheArts' })
    const devoted = unwrap(computerStep(almost(), playerId, undefined, weights))
    expect(devoted.move).toEqual(first)
    const done = unwrap(computerStep(devoted.state, playerId, undefined, weights))
    expect(done.move).toMatchObject({ kind: 'action', action: 'cultureAdvance' })
    // Reached: the game is decided when the turn is over
    expect(done.state.active).toBe(true)
    expect(done.state.reachedVictories).toMatchObject([{ playerId, kind: 'culture' }])
  }, 60_000)

  it('researches Space Flight as soon as it may', () => {
    const { state, playerId } = moment
    const turnNumber = turnStatus(state).currentTurn
    const ready = changed(state, playerId, (player) => ({
      techsChosen: [1, 2, 3, 4].flatMap((level) => state.techs.filter((tech) => tech.level === level).slice(0, 6 - level)),
      stats: { ...player.stats, trade: 60 },
    }))
    const research = state.players.reduce((at, player) => unwrap(markPhasesDone(at, { playerId: player.playerId, turnNumber, upToPhase: 'MOVEMENT' })), ready)
    const holder = turnHolder(research)!.playerId
    const theirs = changed(research, holder, () => ({ techsChosen: findPlayer(ready, playerId)!.techsChosen, stats: findPlayer(ready, playerId)!.stats }))
    expect(winningMove(theirs, holder, 'RESEARCH')).toEqual({ kind: 'research', techName: 'Space Flight' })
    expect(winningMove(changed(theirs, holder, () => ({ techsChosen: [] })), holder, 'RESEARCH')).toBeNull()
  })

  it('finds nothing when the win is out of reach', () => {
    const { state, playerId } = moment
    expect(winningMove(state, playerId, 'CM')).toBeNull()
    expect(winningMove(changed(almost(), playerId, (player) => ({ stats: { ...player.stats, culture: 0, trade: 0 } })), playerId, 'CM')).toBeNull()
  }, 60_000)
})

describe('an opponent who is about to win', () => {
  const rivalOf = (state: GameState, playerId: string): string => state.players.find((player) => player.playerId !== playerId)!.playerId

  it('is nearer the more coins they have, steeply at the end', () => {
    const { state, playerId } = moment
    const rival = rivalOf(state, playerId)
    const at = (coins: number): number => {
      const rich = withCoins(state, rival, coins)
      return nearnessToVictory(rich, findPlayer(rich, rival)!)
    }
    expect(at(5)).toBe(0)
    expect(at(12)).toBeGreaterThan(0)
    expect(at(14) - at(13)).toBeGreaterThan(at(11) - at(10))
  })

  it('is nearer the further their culture marker is and the more level 4 techs they have', () => {
    const { state, playerId } = moment
    const rival = rivalOf(state, playerId)
    const nearness = (at: GameState): number => nearnessToVictory(at, findPlayer(at, rival)!)
    expect(nearness(onStep(state, rival, CULTURE_VICTORY_STEP - 1))).toBeGreaterThan(nearness(onStep(state, rival, CULTURE_VICTORY_STEP - 4)))
    const late = (count: number): GameState =>
      changed(state, rival, () => ({ techsChosen: findPlayer(state, rival)!.techsChosen.concat(state.techs.filter((tech) => tech.level === 4).slice(0, count)) }))
    expect(nearness(late(0))).toBe(0)
    expect(nearness(late(2))).toBeGreaterThan(nearness(late(1)))
  })

  it('makes their capital worth more to reach', () => {
    const { state, playerId } = moment
    const rival = rivalOf(state, playerId)
    const rich = withCoins(state, rival, 14)
    // Nothing but the danger to their capital and their standing tells the two apart
    const worth = (at: GameState, conquest: number): number => evaluate(at, playerId, { ...weights, threat: 0, conquest }, readMap(at.board))
    const gain = (at: GameState): number => worth(at, weights.conquest * 2) - worth(at, weights.conquest)
    expect(gain(rich)).toBeGreaterThan(gain(state))
  })

  it('counts against the computer on top of their standing', () => {
    const { state, playerId } = moment
    const rich = withCoins(state, rivalOf(state, playerId), 13)
    const worth = (threat: number): number => evaluate(rich, playerId, { ...weights, threat }, readMap(rich.board))
    const nearness = nearnessToVictory(rich, findPlayer(rich, rivalOf(rich, playerId))!)
    expect(worth(0) - worth(100)).toBeCloseTo(100 * nearness)
  })
})
