import { execFile, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { inspect, parseArgs } from 'node:util'

import { computerStep } from '../src/computer/choose.js'
import type { Effort } from '../src/computer/choose.js'
import { mirrorCivilization, mirrored, mirrorSteps } from './mirror.js'
import type { MirrorPlan } from './mirror.js'
import { raiderStep } from './sparring.js'
import { searchStep } from './search-step.js'
import { PLAN_BUDGET } from '../src/computer/plan.js'
import type { PlanBudget } from '../src/computer/plan.js'
import { selfPlay } from '../src/computer/self-play.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { Weights } from '../src/computer/weights.js'
import type { GameState } from '../src/state.js'
import { turnStatus } from '../src/turn.js'
import { victoriesReached } from '../src/victory.js'
import type { VictoryKind } from '../src/victory.js'

type Seat = 0 | 1
type SeatOrder = 'ab' | 'ba'
type Match<T> = readonly [T, T]

interface Strategy {
  readonly effort: Effort
  readonly weights: Weights
  readonly step?: typeof computerStep
  /** How far `deep` looks, when not as far as the levels do. */
  readonly budget?: PlanBudget
}

/** Both seats the same civilization on a mirrored map (`mirror.ts`): the one named, or one the seed settles. */
interface Mirror {
  readonly civilization?: string
}

interface GameSpec {
  readonly seed: string
  readonly seats: SeatOrder
}

type Outcome =
  | { readonly kind: 'win'; readonly strategy: 'a' | 'b'; readonly victoryKinds: readonly VictoryKind[] }
  | { readonly kind: 'draw' }
  | { readonly kind: 'stall'; readonly reason: string; readonly failedSeat: Seat | null }

interface Timing {
  calls: number
  totalMs: number
  maxMs: number
}

class DecisionFailure extends Error {
  constructor(readonly seat: Seat, readonly state: GameState, cause: unknown) {
    super(`decision threw: ${cause instanceof Error ? String(cause) : inspect(cause, { customInspect: false })}`, { cause })
  }
}

const newTiming = (): Timing => ({ calls: 0, totalMs: 0, maxMs: 0 })
const seatAssignment = (order: SeatOrder): Match<'a' | 'b'> => order === 'ab' ? ['a', 'b'] : ['b', 'a']

function recordTiming(stats: Timing, elapsed: number): void {
  stats.calls++
  stats.totalMs += elapsed
  stats.maxMs = Math.max(stats.maxMs, elapsed)
}

export function playBenchmarkGame(spec: GameSpec, strategies: Match<Strategy>, maxTurns: number, mirror?: Mirror) {
  const seated = spec.seats === 'ab' ? strategies : [strategies[1], strategies[0]] as const
  const timing = { a: newTiming(), b: newTiming() }
  const assignment = seatAssignment(spec.seats)
  const report = (state: GameState, turns: number, moves: number, outcome: Outcome) => {
    const civilizations: Match<string | null> = [state.players[0]?.civilization?.name ?? null, state.players[1]?.civilization?.name ?? null]
    return { ...spec, civilizations, turns, moves, outcome, timing }
  }
  let failedSeat: Seat | null = null
  let victoryKinds: readonly VictoryKind[] = []
  let acceptedMoves = 0
  let game: ReturnType<typeof selfPlay>
  let plan: MirrorPlan | undefined
  const own = [seated[0].step ?? computerStep, seated[1].step ?? computerStep] as const
  const steps = mirror === undefined ? own : mirrorSteps(() => plan!, own)
  try {
    game = selfPlay({
      seed: spec.seed,
      weights: [seated[0].weights, seated[1].weights],
      maxTurns,
      ...(mirror === undefined ? {} : {
        prepare: (dealt: GameState) => {
          const set = mirrored(dealt, mirrorCivilization(spec.seed, mirror.civilization))
          plan = set.plan
          return set.state
        },
      }),
      onMove: () => { acceptedMoves++ },
      step: (before, index, playerId) => {
        const seat = index === 0 ? 0 : 1
        const { weights, effort, budget } = seated[seat]
        const step = steps[seat]
        const stats = timing[assignment[seat]]
        const start = performance.now()
        let result: ReturnType<typeof computerStep>
        try {
          result = step(before, playerId, undefined, weights, effort, budget)
        } catch (error) {
          recordTiming(stats, performance.now() - start)
          throw new DecisionFailure(seat, before, error)
        }
        const elapsed = performance.now() - start
        if (result.ok && result.value.move === null) return result
        recordTiming(stats, elapsed)
        if (!result.ok) failedSeat = seat
        else if (before.active && !result.value.state.active) {
          const after = result.value.state
          const victor = after.players.find(({ username }) => username === after.winner)
          // Most were reached in an earlier action of the turn that just ended
          if (victor !== undefined) {
            victoryKinds = [...new Set([
              ...(after.reachedVictories ?? []).filter((entry) => entry.playerId === victor.playerId).map((entry) => entry.kind),
              ...victoriesReached(before, after, victor.playerId),
            ])]
          }
        }
        return result
      },
    })
  } catch (error) {
    if (!(error instanceof DecisionFailure)) throw error
    return report(error.state, turnStatus(error.state).currentTurn, acceptedMoves, {
      kind: 'stall', reason: error.message, failedSeat: error.seat,
    })
  }
  const { state, winner, stuck, turns, moves } = game
  const outcome: Outcome = stuck !== null
    ? { kind: 'stall', reason: stuck, failedSeat }
    : winner !== null
      ? { kind: 'win', strategy: assignment[winner as 0 | 1], victoryKinds }
      : (state.active && turns > maxTurns) || state.winners !== undefined
        ? { kind: 'draw' }
        : { kind: 'stall', reason: 'game ended without a recognized winner', failedSeat: null }
  return report(state, turns, moves, outcome)
}

export function summarize(games: readonly ReturnType<typeof playBenchmarkGame>[]) {
  const wins = { a: 0, b: 0 }
  const timing = { a: newTiming(), b: newTiming() }
  let draws = 0
  let stalls = 0
  /** By civilization name: the games a strategy played with it, and the ones it won. */
  const civilizations: { a: Record<string, { games: number; wins: number }>; b: Record<string, { games: number; wins: number }> } = { a: {}, b: {} }
  for (const { seats, civilizations: seated, outcome, timing: gameTiming } of games) {
    seatAssignment(seats).forEach((strategy, seat) => {
      const name = seated[seat]
      if (name === null || name === undefined) return
      const row = (civilizations[strategy][name] ??= { games: 0, wins: 0 })
      row.games++
      if (outcome.kind === 'win' && outcome.strategy === strategy) row.wins++
    })
    switch (outcome.kind) {
      case 'win': wins[outcome.strategy]++; break
      case 'draw': draws++; break
      case 'stall': stalls++; break
    }
    for (const strategy of ['a', 'b'] as const) {
      const stats = timing[strategy]
      const game = gameTiming[strategy]
      stats.calls += game.calls
      stats.totalMs += game.totalMs
      stats.maxMs = Math.max(stats.maxMs, game.maxMs)
    }
  }
  const withMean = (stats: Timing) => ({ ...stats, meanMs: stats.calls === 0 ? null : stats.totalMs / stats.calls })
  // Of the games somebody won, a's part, and how far luck alone may have moved it (95 %, normal approximation)
  const decided = wins.a + wins.b
  const share = decided === 0 ? null : wins.a / decided
  const margin = share === null ? null : 1.96 * Math.sqrt((share * (1 - share)) / decided)
  return { wins, share, margin, draws, stalls, civilizations, timing: { a: withMean(timing.a), b: withMean(timing.b) } }
}

function positiveInteger(value: string, flag: string): number {
  const number = Number(value)
  if (!/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(number)) throw new Error(`${flag} requires a positive integer`)
  return number
}

/** What plays a side: an effort of the computer, or one of the opponents made to measure it against. */
type Player = Effort | 'raider' | 'search'

function effortOf(value: string): Player {
  if (value === 'raider' || value === 'search' || value === 'deep' || value === 'full' || value === 'easy' || value === 'little' || value === 'least') return value
  throw new Error(`Unknown effort ${JSON.stringify(value)}; use deep, full, easy, little, least, raider or search`)
}

/** `lines,further,guesses`, as `--a-plan 6,4,4`: how far `deep` looks. */
function budgetOf(value: string | undefined, flag: string): PlanBudget {
  if (value === undefined) return PLAN_BUDGET
  const parts = value.split(',')
  if (parts.length !== 3) throw new Error(`${flag} requires lines,further,guesses`)
  const [lines, further, guesses] = parts.map((part) => positiveInteger(part, flag))
  return { lines: lines!, further: further!, guesses: guesses! }
}

export function parseBenchmarkArgs(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      a: { type: 'string', default: 'full' },
      b: { type: 'string', default: 'little' },
      'a-weights': { type: 'string' },
      'b-weights': { type: 'string' },
      'max-turns': { type: 'string', default: '30' },
      'seed': { type: 'string', multiple: true },
      'seed-prefix': { type: 'string' },
      'pairs': { type: 'string' },
      'seats': { type: 'string' },
      'mirror': { type: 'boolean', default: false },
      'civilization': { type: 'string' },
      'a-plan': { type: 'string' },
      'b-plan': { type: 'string' },
      'jobs': { type: 'string', default: '1' },
    },
  })
  const order = values.seats
  if (order !== undefined && order !== 'ab' && order !== 'ba') throw new Error('--seats must be ab or ba')
  if (values.seed !== undefined && (values.pairs !== undefined || values['seed-prefix'] !== undefined)) {
    throw new Error('--seed cannot be used with --pairs or --seed-prefix')
  }
  if (order !== undefined && values.seed?.length !== 1) throw new Error('--seats requires one explicit --seed')
  const prefix = values['seed-prefix'] ?? 'computer-benchmark'
  const seeds = values.seed ?? Array.from({ length: positiveInteger(values.pairs ?? '4', '--pairs') }, (_, index) => `${prefix}-${index}`)
  if (seeds.some((seed) => seed.length === 0) || new Set(seeds).size !== seeds.length) throw new Error('Seeds must be nonempty and distinct')
  const games = seeds.flatMap((seed): GameSpec[] => order === undefined
    ? [{ seed, seats: 'ab' }, { seed, seats: 'ba' }]
    : [{ seed, seats: order }])
  const mirror = values.mirror ? { ...(values.civilization === undefined ? {} : { civilization: values.civilization }) } : undefined
  if (mirror === undefined && values.civilization !== undefined) throw new Error('--civilization is for --mirror')
  if (mirror?.civilization !== undefined) mirrorCivilization('', mirror.civilization)
  for (const side of ['a', 'b'] as const) {
    if (values[`${side}-plan`] !== undefined && values[side] !== 'deep') throw new Error(`--${side}-plan is for --${side} deep`)
  }
  return {
    games,
    jobs: positiveInteger(values.jobs, '--jobs'),
    ...(mirror === undefined ? {} : { mirror }),
    budgets: [budgetOf(values['a-plan'], '--a-plan'), budgetOf(values['b-plan'], '--b-plan')] as const,
    maxTurns: positiveInteger(values['max-turns'], '--max-turns'),
    efforts: [effortOf(values.a), effortOf(values.b)] as const,
    weightFiles: [values['a-weights'], values['b-weights']] as const,
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value)

function isWeights(value: unknown): value is Weights {
  const keys = Object.entries(DEFAULT_WEIGHTS)
  // The adjustments by civilization are the one part a profile may leave out
  const own = isRecord(value) ? Object.keys(value).filter((key) => key !== 'civilizations') : []
  return isRecord(value) && own.length === keys.length && (value['civilizations'] === undefined || isRecord(value['civilizations'])) && keys.every(([key, example]) => {
    if (!Object.hasOwn(value, key)) return false
    const field = value[key]
    return typeof example === 'number' ? finite(field) : isRecord(field) && Object.values(field).every(finite)
  })
}

function profile(wanted: Player, file: string | undefined) {
  const weights: unknown = file === undefined ? DEFAULT_WEIGHTS : JSON.parse(readFileSync(file, 'utf8'))
  if (!isWeights(weights)) throw new Error(`Invalid weight profile: ${file ?? 'bundled weights'}`)
  const source = { weightSource: file ?? 'bundled', weights }
  if (wanted === 'search') return { decision: 'searchStep', effort: 'full' as const, step: searchStep, ...source }
  return wanted === 'raider'
    ? { decision: 'raiderStep', effort: 'full' as const, step: raiderStep, ...source }
    : { decision: 'computerStep', effort: wanted, ...source }
}

type Games = readonly ReturnType<typeof playBenchmarkGame>[]

/** The same arguments with other seeds, for one of the processes `--jobs` splits the games over. */
export function argsFor(args: readonly string[], seeds: readonly string[]): string[] {
  const replaced = new Set(['--seed', '--seed-prefix', '--pairs', '--jobs'])
  const kept = args.filter((arg, index) => !replaced.has(arg.split('=')[0]!) && !replaced.has(args[index - 1] ?? ''))
  // Joined with `=`, so that a seed that starts with a dash is not read as a flag
  return [...kept, ...seeds.map((seed) => `--seed=${seed}`)]
}

/** The games of one process of its own, which prints them as this one would. It exits with 1 after a stall. */
const playedApart = (args: string[], signal: AbortSignal): Promise<Games> =>
  new Promise((done, fail) => {
    execFile(process.execPath, [import.meta.filename, ...args], { maxBuffer: 1 << 30, signal }, (error, stdout, stderr) => {
      try {
        done((JSON.parse(stdout) as { games: Games }).games)
      } catch {
        fail(new Error(stderr.trim() || error?.message || 'a process printed no result'))
      }
    })
  })

async function main(args: string[]) {
  const { games: specs, maxTurns, efforts, weightFiles, budgets, mirror, jobs } = parseBenchmarkArgs(args)
  const a = { ...profile(efforts[0], weightFiles[0]), budget: budgets[0] }
  const b = { ...profile(efforts[1], weightFiles[1]), budget: budgets[1] }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: new URL('../../../../', import.meta.url), encoding: 'utf8' }).trim()
  const revision = git('rev-parse', 'HEAD')
  const dirty = git('status', '--porcelain') !== ''
  const seeds = [...new Set(specs.map(({ seed }) => seed))]
  const shares = Array.from({ length: Math.min(jobs, seeds.length) }, (_, job) => seeds.filter((_, index) => index % jobs === job))
  // When one process fails, the others are stopped
  const stop = new AbortController()
  const apart = async (): Promise<Games> => {
    try {
      const played = (await Promise.all(shares.map((share) => playedApart(argsFor(args, share), stop.signal)))).flat()
      // In the order they were asked for, whichever process played them
      return specs.map((spec) => played.find((game) => game.seed === spec.seed && game.seats === spec.seats)!)
    } finally {
      stop.abort()
    }
  }
  const games = shares.length < 2 ? specs.map((spec) => playBenchmarkGame(spec, [a, b], maxTurns, mirror)) : await apart()
  const summary = summarize(games)
  console.log(JSON.stringify({ revision, dirty, node: process.version, maxTurns, ...(mirror === undefined ? {} : { mirror }), strategies: { a, b }, summary, games }, null, 2))
  if (summary.stalls > 0) process.exitCode = 1
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) await main(process.argv.slice(2))
