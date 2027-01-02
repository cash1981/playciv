/**
 * The computer's next move (issue #195). It imagines the hidden part of the game, tries every move it may make there, scores
 * where each one leads and takes the best. What it returns is run on the real game by `applyComputerMove`.
 */

import { figureBelongsTo, movementOf } from '../movement.js'
import { settleVictory, victoriesReached } from '../victory.js'
import { findPlayer } from '../state.js'
import type { GameState, Playerhand } from '../state.js'
import { turnStatus } from '../turn.js'
import type { TurnPhase } from '../turn.js'
import { battleWaitsFor, chooseBattleMove } from './battle.js'
import { answersOf, boostMoves, buildMoves, openChoices, pairedCardMoves, phaseMoves, phaseToPlay, setupMoves } from './candidates.js'
import { computerCancelOf } from './cancel.js'
import { outOfTurnStrike, strikeMove } from './card-strikes.js'
import { evaluate, racesOf, readMap, replyRisk } from './evaluate.js'
import { winningMove } from './finish.js'
import { planAhead, PLAN_BUDGET } from './plan.js'
import type { PlanBudget } from './plan.js'
import type { Follow, Tried } from './plan.js'
import type { MapKnowledge, Races } from './evaluate.js'
import { imagine } from './imagine.js'
import { publicSeed } from './seed.js'
import { applyComputerMove } from './moves.js'
import type { ComputerMove } from './moves.js'
import { citiesFirst, keptToOpening, openingMove, spendsSavings, withoutLaterRationalism, worthBreakingSavings } from './strategy.js'
import { shuffle } from '../random.js'
import type { Result } from '../result.js'
import { ok } from '../result.js'
import type { EngineError } from '../errors.js'
import { DEFAULT_WEIGHTS, weightsFor } from './weights.js'
import type { Weights } from './weights.js'

const WON = 1_000_000
/** A move has to gain more than this over leaving it, so rounding never makes one. */
const WORTH_DOING = 0.001
const BATTLE_GUESSES = 8

/**
 * How much the computer may think about a move. `deep` also follows its best moves to the end of the phase (`plan.ts`) and
 * `easy` looks at only some of the options. `little` looks at a few and `least` at none: for a server that has no time.
 */
export type Effort = 'deep' | 'full' | 'easy' | 'little' | 'least'
/** The options of a phase that `easy` and `little` look at. */
const EASY_OPTIONS = 24
const FEW_OPTIONS = 8
/** The guesses in a battle that both of them make, and the moves they try when they look for a way to win in several. */
const FEW_GUESSES = 2
const FEW_TRIES = 80

interface Mind {
  readonly playerId: string
  readonly weights: Weights
  /** Whether it counts what the opponent's next move could take from a figure it moves. */
  readonly wary: boolean
  map: MapKnowledge
  /** How near the others are to a victory, in the position the move is chosen in. */
  readonly races: Races
}

function scoreOf(before: GameState, after: GameState, mind: Mind): number {
  mind.map = readMap(after.board, mind.map)
  const { map, playerId, weights } = mind
  let score = evaluate(after, playerId, weights, map, mind.races)
  for (const player of after.players) {
    if (victoriesReached(before, after, player.playerId).length > 0) score += player.playerId === playerId ? WON : -WON
  }
  return score
}

function rank(state: GameState, moves: readonly ComputerMove[], mind: Mind): readonly Tried[] {
  const seen = mind.map
  let standing: number | undefined
  /**
   * How much more the opponent could take after a move than before it (`replyRisk`): for a figure's move, and for what is
   * built where something is at risk already, so that walls, units and an army in a threatened city count for what they stop.
   */
  const danger = (move: ComputerMove, next: GameState): number => {
    const builds = move.kind === 'action' && move.action === 'build'
    if (!mind.wary || (!builds && move.kind !== 'travel' && move.kind !== 'explore')) return 0
    standing ??= replyRisk(state, mind.playerId, mind.weights)
    if (builds && standing <= 0) return 0
    return replyRisk(next, mind.playerId, mind.weights) - standing
  }
  return moves
    .flatMap((move): readonly Tried[] => {
      const applied = applyComputerMove(state, mind.playerId, move)
      if (!applied.ok || applied.value === state) return []
      mind.map = seen
      const risk = danger(move, applied.value)
      // The trade a level III tech is being saved with goes on nothing else, unless there is something that matters more
      if (move.kind !== 'research' && spendsSavings(state, applied.value, mind.playerId) &&
        !worthBreakingSavings(state, mind.playerId, move.kind === 'action' ? move.action : undefined, risk, mind.weights)) return []
      const score = scoreOf(state, applied.value, mind) - risk
      mind.map = seen
      return [{ move, score, next: applied.value }]
    })
    .sort((a, b) => b.score - a.score)
}

/** A production boost is only worth its resource for what it lets the city build, so the two are scored as one. */
function rankBoosts(state: GameState, mind: Mind): readonly Tried[] {
  const player = findPlayer(state, mind.playerId)
  if (player === undefined) return []
  return boostMoves(state, player).flatMap(({ move, cityPieceId }): readonly Tried[] => {
    const boosted = applyComputerMove(state, mind.playerId, move)
    if (!boosted.ok) return []
    const owner = findPlayer(boosted.value, mind.playerId)
    const [best] = owner === undefined ? [] : rank(boosted.value, buildMoves(boosted.value, owner, cityPieceId), mind)
    return best === undefined ? [] : [{ move, rest: [best.move], score: best.score, next: best.next }]
  })
}

/** A card that only helps what follows it: scored with the best of that, as a boost is with its build. */
function rankPairs(state: GameState, mind: Mind): readonly Tried[] {
  const player = findPlayer(state, mind.playerId)
  if (player === undefined) return []
  return pairedCardMoves(state, player).flatMap(({ move, followers }): readonly Tried[] => {
    const applied = applyComputerMove(state, mind.playerId, move)
    if (!applied.ok) return []
    const [best] = rank(applied.value, followers(applied.value), mind)
    return best === undefined ? [] : [{ move, rest: [best.move], score: best.score, next: best.next }]
  })
}

const sortOf = (move: ComputerMove): string =>
  move.kind !== 'action' ? move.kind : move.action === 'build' ? `build ${JSON.stringify((move.payload as { readonly item?: unknown }).item)}` : move.action

/** `count` of the moves, of as many sorts as possible. `seed` differs from move to move, so the rest get their turn later. */
function fewOf(moves: readonly ComputerMove[], seed: number, count: number): readonly ComputerMove[] {
  const [mixed] = shuffle(moves, seed)
  const met = new Map<string, number>()
  return mixed
    .map((move) => {
      const sort = sortOf(move)
      const round = met.get(sort) ?? 0
      met.set(sort, round + 1)
      return { move, round }
    })
    .sort((a, b) => a.round - b.round)
    .slice(0, count)
    .map(({ move }) => move)
}

/** Every optional move of the phase with its score, the best first, and what leaving them all is worth. */
function weigh(state: GameState, phase: TurnPhase, mind: Mind, few?: { readonly seed: number; readonly count: number }): { readonly stay: number; readonly ranked: readonly Tried[] } {
  const all = withoutLaterRationalism(phaseMoves(state, mind.playerId, phase, mind.weights.policies), mind.weights.opening)
  const moves = rank(state, few === undefined ? all : fewOf(all, few.seed, few.count), mind)
  const boosts = phase === 'CM' && few === undefined ? rankBoosts(state, mind) : []
  const pairs = few === undefined ? rankPairs(state, mind) : []
  return { stay: scoreOf(state, state, mind), ranked: [...moves, ...boosts, ...pairs].sort((a, b) => b.score - a.score) }
}

/** The most moves of its following phase a plan looks at, and the most phases of the opponent it passes over to get there. */
const FOLLOWING = 2
const PASSED = 2

/**
 * What it would do in its next phase if the opponent did nothing before it, so that what is set up now is seen to pay off: an
 * army built to be moved, trade gathered to research with. What the opponent may do is judged by `replyRisk`.
 */
function followUp(ended: GameState, phase: TurnPhase, mind: Mind): readonly Follow[] {
  const steps: Follow[] = []
  let at = ended
  const take = (by: string, move: ComputerMove): boolean => {
    const applied = applyComputerMove(at, by, move)
    if (!applied.ok) return false
    at = applied.value
    steps.push({ by, move })
    return true
  }
  for (let passed = 0; passed < PASSED && at.active && phaseToPlay(at, mind.playerId) === null; passed++) {
    const other = at.players.find(({ playerId }) => playerId !== mind.playerId && phaseToPlay(at, playerId) !== null)?.playerId
    const theirs = other === undefined ? null : phaseToPlay(at, other)
    if (other === undefined || theirs === null || !take(other, { kind: 'endPhase', phase: theirs, turnNumber: turnStatus(at).currentTurn })) return steps
  }
  const next = phaseToPlay(at, mind.playerId)
  if (next === null || next === phase) return steps
  for (let further = 0; further < FOLLOWING && at.active; further++) {
    const { stay, ranked } = weigh(at, next, mind)
    const [step] = ranked
    if (step === undefined || step.score <= stay + WORTH_DOING) break
    if (![step.move, ...(step.rest ?? [])].every((move) => take(mind.playerId, move))) break
  }
  return steps
}

/** A figure moves in one go: what it has left is lost once another moves, so its worthwhile moves come before any other's. */
function goingOn(state: GameState, player: Playerhand, tried: readonly Tried[], bar: number): Tried | undefined {
  const turn = turnStatus(state).currentTurn
  const started = new Set(
    state.board.pieces
      .filter((piece) => figureBelongsTo(player, piece))
      .filter((piece) => {
        const movement = movementOf(piece, turn)
        return movement !== null && !movement.locked && movement.used > 0
      })
      .map((piece) => piece.id),
  )
  return tried.find(({ move, score }) => score > bar && (move.kind === 'travel' || move.kind === 'explore') && move.pieceIds.every((id) => started.has(id)))
}

/** The barbarians it fought with go back once their battle is over. */
const holdsOldBarbarians = (state: GameState, player: Playerhand): boolean => player.barbarians.length > 0 && state.endedBattle !== null

/**
 * Whether the game waits for the computer: its turn, its part of a battle, an answer it owes, or a card it plays out of turn (a
 * Defection, or a cancel card). Cheap enough to ask with every view. A yes is followed at once by a public act.
 */
export function computerToMove(state: GameState, playerId: string): boolean {
  const player = findPlayer(state, playerId)
  // The person has not said which civilizations to play: nothing starts until then
  if (!state.active || player === undefined || state.civChoiceOpen === true) return false
  if (answersOf(state, player) !== null || computerCancelOf(state, playerId) !== null) return true
  if (state.battle !== null) return battleWaitsFor(state, playerId)
  return (
    holdsOldBarbarians(state, player) ||
    openChoices(state, player).length > 0 ||
    setupMoves(state, player).length > 0 ||
    phaseToPlay(state, playerId) !== null ||
    outOfTurnStrike(state, playerId) !== null
  )
}

/** The first of the moves the game accepts. */
const firstLegal = (state: GameState, moves: readonly ComputerMove[], playerId: string): ComputerMove | null =>
  moves.find((move) => applyComputerMove(state, playerId, move).ok) ?? null

/**
 * A move that needs next to no thought, for when there is no time for a good one or the good one was refused: the first legal
 * choice where one is owed, and otherwise the end of the phase.
 */
function quickMove(state: GameState, playerId: string, seed: number): ComputerMove | null {
  const player = findPlayer(state, playerId)
  if (!state.active || player === undefined) return null
  const imagined = imagine(state, playerId, seed)
  if (state.battle !== null) return chooseBattleMove([imagined], playerId, 0)
  if (holdsOldBarbarians(state, player)) return { kind: 'discardBarbarians' }
  // Listed on a guess, as some choices look at what the other side holds, and tried on the game
  const guessed = findPlayer(imagined, playerId) ?? player
  const owed = [openChoices(imagined, guessed), setupMoves(imagined, guessed)].find((moves) => moves.length > 0)
  const legal = firstLegal(state, owed ?? [], playerId)
  if (legal !== null) return legal
  const phase = phaseToPlay(state, playerId)
  return phase === null ? outOfTurnStrike(state, playerId) : { kind: 'endPhase', phase, turnNumber: turnStatus(state).currentTurn }
}

/**
 * The move the computer makes now, or `null` when the game waits for someone else. The same game gives the same move, and so
 * does a game that differs only in what the computer cannot see.
 */
export function chooseComputerMove(
  state: GameState,
  playerId: string,
  weights: Weights = DEFAULT_WEIGHTS,
  effort: Effort = 'full',
  budget: PlanBudget = PLAN_BUDGET,
): ComputerMove | null {
  const self = findPlayer(state, playerId)
  if (!state.active || self === undefined || state.civChoiceOpen === true) return null
  const seed = publicSeed(state, playerId)
  if (effort === 'least') return answersOf(state, self) ?? quickMove(state, playerId, seed)
  const imagined = imagine(state, playerId, seed)
  const player = findPlayer(imagined, playerId)
  if (player === undefined) return null
  const mind: Mind = { playerId, weights: weightsFor(weights, player.civilization?.name), wary: effort === 'full' || effort === 'deep', map: readMap(imagined.board), races: racesOf(imagined, playerId) }

  const answer = answersOf(imagined, player)
  if (answer !== null) return answer

  // How many options it looks at, when it does not look at them all
  const options = effort === 'easy' ? EASY_OPTIONS : effort === 'little' ? FEW_OPTIONS : undefined
  if (imagined.battle !== null) {
    const guesses = [imagined, ...Array.from({ length: (options === undefined ? BATTLE_GUESSES : FEW_GUESSES) - 1 }, (_, index) => imagine(state, playerId, seed + index + 1))]
    return chooseBattleMove(guesses, playerId, options === undefined ? undefined : 1)
  }
  if (holdsOldBarbarians(imagined, player)) return { kind: 'discardBarbarians' }

  const { opening } = mind.weights
  const choices = keptToOpening(imagined, playerId, openChoices(imagined, player), opening)
  if (choices.length > 0) return (rank(imagined, choices, mind)[0]?.move ?? choices[0]) ?? null

  const [setup] = rank(imagined, keptToOpening(imagined, playerId, setupMoves(imagined, player), opening), mind)
  if (setup !== undefined) return setup.move

  const phase = phaseToPlay(imagined, playerId)
  if (phase === null) return outOfTurnStrike(state, playerId)
  const win = winningMove(imagined, playerId, phase, options === undefined ? undefined : FEW_TRIES)
  if (win !== null) return win
  const strike = strikeMove(imagined, playerId, mind.weights)
  if (strike !== null) return strike
  const first = phase === 'SOT' ? openingMove(imagined, playerId, opening) : null
  if (first !== null) return first
  const { stay, ranked } = weigh(imagined, phase, mind, options === undefined ? undefined : { seed, count: options })
  const cities = phase === 'MOVEMENT' ? citiesFirst(imagined, playerId, ranked, stay + WORTH_DOING, mind.weights) : { tried: ranked }
  const onwards = phase === 'MOVEMENT' ? goingOn(imagined, player, cities.tried, stay + WORTH_DOING) : undefined
  // Before a figure walks on: the army that stepped up to a tile opens it
  if (cities.urged?.move.kind === 'explore') return cities.urged.move
  if (onwards !== undefined) return onwards.move
  if (cities.urged !== undefined) return cities.urged.move
  if (effort === 'deep' && cities.tried.length > 0) {
    const planned = planAhead(imagined, cities.tried, Array.from({ length: budget.guesses }, (_, index) => imagine(state, playerId, seed + index + 1)), {
      playerId,
      phase,
      stay,
      margin: WORTH_DOING,
      lines: budget.lines,
      further: budget.further,
      next: (at) => {
        const further = weigh(at, phase, mind)
        const [step] = further.ranked
        return step !== undefined && step.score > further.stay + WORTH_DOING ? step : undefined
      },
      follow: (ended) => followUp(ended, phase, mind),
      risk: (ended) => replyRisk(ended, playerId, mind.weights),
      worth: (end) => {
        const seen = mind.map
        const worth = scoreOf(imagined, end, mind)
        mind.map = seen
        return worth
      },
    })
    return planned ?? { kind: 'endPhase', phase, turnNumber: turnStatus(imagined).currentTurn }
  }
  const [best] = cities.tried
  if (best !== undefined && best.score > stay + WORTH_DOING) return best.move
  return { kind: 'endPhase', phase, turnNumber: turnStatus(imagined).currentTurn }
}

export interface ComputerStep {
  readonly state: GameState
  /** What was done, or `null` when the game waits for someone else. */
  readonly move: ComputerMove | null
}

/** What to do when the game refuses `move`: the other answer if it was a yes, and otherwise the simplest thing there is. */
const insteadOf = (state: GameState, playerId: string, move: ComputerMove): readonly (ComputerMove | null)[] => [
  move.kind === 'voteUndo' ? { ...move, agree: false } : null,
  quickMove(state, playerId, publicSeed(state, playerId)),
]

/**
 * Makes one move for the computer. A move the real game refuses (the guess it was made on was wrong, or what it agreed to undo
 * cannot be undone any more) is replaced by a simple one, so the computer never stands still. The victory check is part of it,
 * as for a person's move.
 */
export function computerStep(
  state: GameState,
  playerId: string,
  at?: string,
  weights: Weights = DEFAULT_WEIGHTS,
  effort: Effort = 'full',
  budget: PlanBudget = PLAN_BUDGET,
): Result<ComputerStep, EngineError> {
  const move = chooseComputerMove(state, playerId, weights, effort, budget)
  if (move === null) return ok({ state, move: null })
  const applied = applyComputerMove(state, playerId, move, at)
  if (applied.ok) return ok({ state: settleVictory(state, applied.value), move })
  for (const other of insteadOf(state, playerId, move)) {
    const result = other === null ? null : applyComputerMove(state, playerId, other, at)
    if (other !== null && result?.ok === true) return ok({ state: settleVictory(state, result.value), move: other })
  }
  return applied
}
