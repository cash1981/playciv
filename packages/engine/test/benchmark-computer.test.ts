import { describe, expect, it, vi } from 'vitest'
import { parseBenchmarkArgs, playBenchmarkGame, summarize } from '../scripts/benchmark-computer.js'
import { computerStep } from '../src/computer/choose.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { err, ok } from '../src/result.js'
import { turnStatus } from '../src/turn.js'

const full = { effort: 'full', weights: DEFAULT_WEIGHTS } as const
const least = { effort: 'least', weights: DEFAULT_WEIGHTS } as const

describe('the computer strategy benchmark', () => {
  it('generates reproducible indexed pairs and swaps both the effort and the weights', () => {
    const { games } = parseBenchmarkArgs(['--seed-prefix', 'next', '--pairs', '2'])
    expect(games).toEqual([
      { seed: 'next-0', seats: 'ab' }, { seed: 'next-0', seats: 'ba' },
      { seed: 'next-1', seats: 'ab' }, { seed: 'next-1', seats: 'ba' },
    ])
    const a = vi.fn<typeof computerStep>((state) => ok({ state, move: null }))
    const b = vi.fn<typeof computerStep>((state) => ok({ state, move: null }))
    const bWeights = { ...DEFAULT_WEIGHTS, coin: 100 }
    const strategies = [{ ...full, step: a }, { ...least, weights: bWeights, step: b }] as const
    for (const game of games.slice(0, 2)) playBenchmarkGame(game, strategies, 1)

    expect(a.mock.calls.map(([state, id, , weights, effort]) => [state.id, id, weights, effort])).toEqual([
      [a.mock.calls[0]?.[0].id, 'computer-a', DEFAULT_WEIGHTS, 'full'],
      [a.mock.calls[0]?.[0].id, 'computer-b', DEFAULT_WEIGHTS, 'full'],
    ])
    expect(b.mock.calls.map(([state, id, , weights, effort]) => [state.id, id, weights, effort])).toEqual([
      [a.mock.calls[0]?.[0].id, 'computer-b', bWeights, 'least'],
      [a.mock.calls[0]?.[0].id, 'computer-a', bWeights, 'least'],
    ])
  })

  it('reports and replays the failing seat from a matched seed', () => {
    const a: typeof computerStep = (state, id) => id === 'computer-b'
      ? err({ kind: 'PLAYER_NOT_FOUND', playerId: id })
      : ok({ state, move: null })
    const b: typeof computerStep = (state) => ok({ state, move: null })
    const strategies = [{ ...full, step: a }, { ...least, step: b }] as const
    const { games } = parseBenchmarkArgs(['--seed', 'failed-7'])
    const [ab, ba] = games.map((game) => playBenchmarkGame(game, strategies, 30))
    expect(ab?.outcome).toMatchObject({ kind: 'stall', failedSeat: null, reason: expect.stringContaining('nobody can move') })
    expect(ba?.outcome).toMatchObject({ kind: 'stall', failedSeat: 1, reason: expect.stringContaining('PLAYER_NOT_FOUND') })
    const { games: replay } = parseBenchmarkArgs(['--seed', 'failed-7', '--seats', 'ba'])
    expect(replay.map((game) => playBenchmarkGame(game, strategies, 30)).map(({ timing, ...game }) => ({
      ...game,
      measuredCalls: timing.a.calls,
    }))).toEqual([{
      seed: 'failed-7',
      seats: 'ba',
      civilizations: [null, null],
      turns: expect.any(Number),
      moves: 0,
      outcome: ba?.outcome,
      measuredCalls: 1,
    }])
  })

  it('reports a thrown decision without losing other games and replays the stall', () => {
    const seed = 'computer-quick'
    const beforeFailure = playBenchmarkGame({ seed, seats: 'ba' }, [least, least], 1)
    expect(beforeFailure.outcome.kind).toBe('draw')
    expect(beforeFailure.civilizations).toEqual([expect.any(String), expect.any(String)])
    const step: typeof computerStep = (state, id, at, weights, effort) => {
      if (state.name === seed && id === 'computer-a' && turnStatus(state).currentTurn === 2) {
        throw new Error('strategy failed')
      }
      return computerStep(state, id, at, weights, effort)
    }
    const strategies = [least, { ...least, step }] as const
    const run = (game: Parameters<typeof playBenchmarkGame>[0]) => playBenchmarkGame(game, strategies, 2)
    const { games } = parseBenchmarkArgs(['--seed', seed, '--seed', 'another-game'])
    const reports = games.map(run)
    const expectedStall = {
      seed,
      seats: 'ba',
      civilizations: beforeFailure.civilizations,
      turns: 2,
      moves: beforeFailure.moves,
      outcome: { kind: 'stall', failedSeat: 0, reason: expect.stringContaining('Error: strategy failed') },
      timing: { a: { calls: beforeFailure.timing.a.calls }, b: { calls: beforeFailure.timing.b.calls + 1 } },
    }
    expect(reports[0]).toMatchObject({ seed, seats: 'ab', outcome: { kind: 'draw' } })
    expect(reports[1]).toMatchObject(expectedStall)
    expect(reports[2]).toMatchObject({ seed: 'another-game', seats: 'ab', outcome: { kind: 'draw' } })
    expect(summarize(reports)).toMatchObject({ draws: 3, stalls: 1 })
    const { games: replay } = parseBenchmarkArgs(['--seed', seed, '--seats', 'ba'])
    expect(replay.map(run)).toMatchObject([expectedStall])
  })

  it('attributes wins by strategy, records civilizations and victory types, and does not score stalls as draws', () => {
    const win = playBenchmarkGame({ seed: 'computer-quick', seats: 'ba' }, [least, full], 30)
    expect(win.outcome).toEqual({ kind: 'win', strategy: 'b', victoryKinds: [expect.stringMatching(/^(economic|military|tech|culture)$/)] })
    expect(win.civilizations).toEqual([expect.any(String), expect.any(String)])
    const draw = playBenchmarkGame({ seed: 'computer-quick', seats: 'ba' }, [least, full], 1)
    const noMove: typeof computerStep = (state) => ok({ state, move: null })
    const stall = playBenchmarkGame({ seed: 'computer-quick', seats: 'ba' }, [{ ...least, step: noMove }, { ...full, step: noMove }], 1)
    const report = summarize([win, draw, stall])
    expect(report).toMatchObject({ wins: { a: 0, b: 1 }, share: 0, margin: 0, draws: 1, stalls: 1 })
    // The game that stalls in setup has no civilizations to count; b won one of the other two
    const rows = (strategy: 'a' | 'b') => Object.values(report.civilizations[strategy])
    expect(rows('a')).toEqual([{ games: 2, wins: 0 }])
    expect(rows('b')).toEqual([{ games: 2, wins: 1 }])
    expect(report.timing.a.calls).toBeGreaterThan(0)
    expect(report.timing.b.calls).toBeGreaterThan(0)
    expect(report.timing.a.calls + report.timing.b.calls).toBe(win.moves + draw.moves)
  }, 30_000)

  it('rejects ambiguous pair and replay requests', () => {
    expect(() => parseBenchmarkArgs(['--pairs', '1', '--seed', 'match'])).toThrow('--seed cannot be used')
    expect(() => parseBenchmarkArgs(['--seats', 'ba'])).toThrow('--seats requires one explicit --seed')
    expect(() => parseBenchmarkArgs(['--max-turns', '0'])).toThrow('--max-turns requires a positive integer')
  })
})
