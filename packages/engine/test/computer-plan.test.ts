/** The computer looking further ahead than one move (issue #195, step 4). */
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { movePiece } from '../src/actions/board.js'
import { mapTop } from '../src/board.js'
import { mapCellOf } from '../src/blockade.js'
import { phaseMoves, phaseToPlay } from '../src/computer/candidates.js'
import { chooseComputerMove, computerStep } from '../src/computer/choose.js'
import { replyRisk } from '../src/computer/evaluate.js'
import { applyComputerMove } from '../src/computer/moves.js'
import type { ComputerMove } from '../src/computer/moves.js'
import { planAhead } from '../src/computer/plan.js'
import type { Planner, Tried } from '../src/computer/plan.js'
import { selfPlay } from '../src/computer/self-play.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { cultureMarkerOf } from '../src/culture-track.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

// Watched, to see that only `deep` plans
vi.mock('../src/computer/plan.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/computer/plan.js')>()
  return { ...actual, planAhead: vi.fn(actual.planAhead) }
})

const weights = { ...DEFAULT_WEIGHTS, civilizations: {} }
let moment: { readonly state: GameState; readonly playerId: string }

beforeAll(() => {
  let found: typeof moment | undefined
  selfPlay({
    seed: 'computer-plan',
    weights: [weights, weights],
    maxTurns: 1,
    step: (state, _seat, playerId) => {
      if (found === undefined && phaseToPlay(state, playerId) === 'CM') found = { state, playerId }
      return computerStep(state, playerId, undefined, weights)
    },
  })
  moment = found!
}, 60_000)

const stepOf = (state: GameState, playerId: string): number => cultureMarkerOf(state, findPlayer(state, playerId)!)!.step

describe('a plan of several moves', () => {
  /** Early on the culture track with exactly the culture that one devotion adds short of the first step. */
  const short = (): GameState => {
    const { state, playerId } = moment
    return { ...state, players: state.players.map((p) => (p.playerId === playerId ? { ...p, stats: { ...p.stats, culture: 2 } } : p)) }
  }
  const tried = (state: GameState, move: ComputerMove): Tried => ({ move, score: 0, next: unwrap(applyComputerMove(state, moment.playerId, move)) })
  const moveOf = (state: GameState, action: string): ComputerMove =>
    phaseMoves(state, moment.playerId, 'CM').find((move) => move.kind === 'action' && move.action === action)!
  /** A planner that is worth the culture steps at the end, and goes on to advance on the track when it can. */
  const planner = (root: GameState): Planner => ({
    playerId: moment.playerId,
    phase: 'CM',
    stay: 0,
    margin: 0.001,
    next: (at) => {
      const advance = phaseMoves(at, moment.playerId, 'CM').find((move) => move.kind === 'action' && move.action === 'cultureAdvance')
      return advance === undefined || !applyComputerMove(at, moment.playerId, advance).ok ? undefined : tried(at, advance)
    },
    worth: (end) => stepOf(end, moment.playerId) - stepOf(root, moment.playerId),
  })

  it('takes the move that only pays off with the one after it', () => {
    const root = short()
    const build = tried(root, moveOf(root, 'build'))
    const devote = tried(root, moveOf(root, 'devoteToTheArts'))
    expect(planAhead(root, [build, devote], [], planner(root))).toEqual(devote.move)
  })

  it('plays on every guess all that was tried together, as a boost and the build it is for', () => {
    const root = short()
    const devote = moveOf(root, 'devoteToTheArts')
    const devoted = unwrap(applyComputerMove(root, moment.playerId, devote))
    const advance = phaseMoves(devoted, moment.playerId, 'CM').find((move) => move.kind === 'action' && move.action === 'cultureAdvance')!
    const together: Tried = { move: devote, rest: [advance], score: 1, next: unwrap(applyComputerMove(devoted, moment.playerId, advance)) }
    // The first of the two alone is a loss, so a guess that left out the second would turn the line down
    const judged: Planner = {
      ...planner(root),
      next: () => undefined,
      worth: (end) => (stepOf(end, moment.playerId) - stepOf(root, moment.playerId)) * 10 - (findPlayer(end, moment.playerId)!.stats.culture > 2 ? 30 : 0),
    }
    expect(planAhead(root, [together], [root], judged)).toEqual(devote)
  })

  /** A guess on which the city has already acted, so nothing more can be built or devoted there. */
  const acted = (root: GameState): GameState => ({ ...unwrap(applyComputerMove(root, moment.playerId, moveOf(root, 'devoteToTheArts'))), name: 'acted' })

  it('ends the phase when no line ends better, and leaves out a guess on which the moves cannot be made', () => {
    const root = short()
    const build = tried(root, moveOf(root, 'build'))
    expect(planAhead(root, [build], [], planner(root))).toBeNull()
    const guess = acted(root)
    const devote = tried(root, moveOf(root, 'devoteToTheArts'))
    expect(applyComputerMove(guess, moment.playerId, devote.move).ok).toBe(false)
    expect(planAhead(root, [devote], [guess], planner(root))).toEqual(devote.move)
  })

  it('does not reward a line for being impossible on a guess that looks bad', () => {
    const root = short()
    const build = tried(root, moveOf(root, 'build'))
    const guess = acted(root)
    expect(applyComputerMove(guess, moment.playerId, build.move).ok).toBe(false)
    // Everything is worth 100 less on the other guess, and building there is not possible
    const judged: Planner = { ...planner(root), next: () => undefined, worth: (end) => (end.name === 'acted' ? -100 : 0) }
    expect(planAhead(root, [build], [guess], judged)).toBeNull()
  })

  it('makes a free move that gains nothing by itself only when it spends something', () => {
    const root = short()
    const devote = tried(root, moveOf(root, 'devoteToTheArts'))
    // The same position after it, so what follows is as good as before, but the move itself uses nothing up
    const free: Tried = { move: { kind: 'action', action: 'assignScout' }, score: 0, next: devote.next }
    expect(planAhead(root, [free], [], planner(root))).toBeNull()
    expect(planAhead(root, [{ ...free, score: 1 }], [], planner(root))).toEqual(free.move)
    expect(planAhead(root, [devote], [], planner(root))).toEqual(devote.move)
  })
})

describe('planning ahead', () => {
  it('is done at `deep` only, which no level uses', () => {
    const { state, playerId } = moment
    vi.mocked(planAhead).mockClear()
    chooseComputerMove(state, playerId, weights, 'full')
    chooseComputerMove(state, playerId, weights, 'little')
    expect(planAhead).not.toHaveBeenCalled()
    chooseComputerMove(state, playerId, weights, 'deep')
    expect(planAhead).toHaveBeenCalledTimes(1)
  }, 60_000)
})

describe('what the opponent may do in reply', () => {
  /** The state with a piece put on a square of the map. */
  const put = (state: GameState, pieceId: string, column: number, row: number): GameState => {
    const at = state.board.squareSize
    const owner = state.board.pieces.find((piece) => piece.id === pieceId)!.assetId.includes('blue') ? 'Blue' : 'Red'
    const playerId = state.players.find((player) => player.color === owner)!.playerId
    return unwrap(movePiece(state, { playerId, pieceId, x: column * at, y: mapTop(state.board) + row * at }))
  }

  it('counts a scout an enemy army can reach, and not one it cannot', () => {
    const { state, playerId } = moment
    const me = findPlayer(state, playerId)!
    const rival = state.players.find((player) => player.playerId !== playerId)!
    const mine = state.board.pieces.find((piece) => piece.assetId === `figures/${me.color!.toLowerCase()}scout` && mapCellOf(state.board, piece) !== null)!
    const theirs = state.board.pieces.find((piece) => piece.assetId === `figures/${rival.color!.toLowerCase()}army` && mapCellOf(state.board, piece) !== null)!
    const at = mapCellOf(state.board, mine)!
    const near = put(state, theirs.id, at.column + 1, at.row)
    const far = put(state, theirs.id, at.column + 8, at.row)
    expect(replyRisk(near, playerId, weights)).toBeGreaterThan(replyRisk(far, playerId, weights))
  })

  it('counts an escorted scout for less than a lone one, and two scouts alone as lone', () => {
    const { state, playerId } = moment
    const me = findPlayer(state, playerId)!
    const rival = state.players.find((player) => player.playerId !== playerId)!
    const figure = (color: string, kind: 'scout' | 'army') =>
      state.board.pieces.find((piece) => piece.assetId === `figures/${color.toLowerCase()}${kind}` && mapCellOf(state.board, piece) !== null)!
    const scout = figure(me.color!, 'scout')
    const at = mapCellOf(state.board, scout)!
    // Only the scouts count here
    const scoutsOnly = { ...weights, army: 0, unit: 0, fear: 0 }
    const lone = put(state, figure(rival.color!, 'army').id, at.column + 1, at.row)
    const risk = replyRisk(lone, playerId, scoutsOnly)
    expect(risk).toBeCloseTo(weights.scout)
    const escorted = put(lone, figure(me.color!, 'army').id, at.column, at.row)
    expect(replyRisk(escorted, playerId, scoutsOnly)).toBeLessThan(risk)
    const pair = { ...lone, board: { ...lone.board, pieces: [...lone.board.pieces, { ...lone.board.pieces.find((piece) => piece.id === scout.id)!, id: 'second-scout' }] } }
    expect(replyRisk(pair, playerId, scoutsOnly)).toBeCloseTo(2 * weights.scout)
  })
})

describe('the computer that plans ahead', () => {
  it('plays on without getting stuck, and decides the same from the same game', () => {
    const { winner, stuck } = selfPlay({
      seed: 'computer-deep',
      weights: [weights, weights],
      maxTurns: 3,
      step: (state, _seat, playerId) => computerStep(state, playerId, undefined, weights, 'deep'),
    })
    expect(stuck).toBeNull()
    expect(winner).toBeNull()
    const { state, playerId } = moment
    expect(chooseComputerMove(state, playerId, weights, 'deep')).toEqual(chooseComputerMove(state, playerId, weights, 'deep'))
  }, 120_000)
})

describe('a plan past the end of the phase', () => {
  it('takes a move for what it gives there', () => {
    const root = moment.state
    const moves = phaseMoves(root, moment.playerId, 'CM')
    const devote = moves.find((move) => move.kind === 'action' && move.action === 'devoteToTheArts')!
    const next = unwrap(applyComputerMove(root, moment.playerId, devote))
    const tried: Tried = { move: devote, score: 0, next }
    const culture = (state: GameState): number => findPlayer(state, moment.playerId)!.stats.culture
    const planner: Planner = {
      playerId: moment.playerId,
      phase: 'CM',
      stay: 0,
      margin: 0.001,
      next: () => undefined,
      worth: () => 0,
    }
    // Worth nothing in itself, and taken for what only comes of it after the phase is over
    const later: Planner = { ...planner, worth: (end) => (culture(end) > culture(root) && phaseToPlay(end, moment.playerId) !== 'CM' ? 1 : 0), follow: () => [] }
    expect(planAhead(root, [tried], [root], later)).toEqual(devote)
    expect(planAhead(root, [tried], [], planner)).toBeNull()
  })
})
