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
import { answersOf, boostMoves, buildMoves, openChoices, phaseMoves, phaseToPlay, setupMoves } from './candidates.js'
import { evaluate, readMap } from './evaluate.js'
import type { MapKnowledge } from './evaluate.js'
import { imagine } from './imagine.js'
import { applyComputerMove } from './moves.js'
import type { ComputerMove } from './moves.js'
import { citiesFirst } from './strategy.js'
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
 * How much the computer may think about a move. `little` looks at a few of the options and `least` at none of them: for a server
 * that has no time for more.
 */
export type Effort = 'full' | 'little' | 'least'
/** The options of a phase, and the guesses in a battle, that `little` looks at. */
const FEW_OPTIONS = 8
const FEW_GUESSES = 2

/** A seed from what everyone can see: the same game gives the same decision. */
function publicSeed(state: GameState, playerId: string): number {
  let hash = 2166136261
  for (const char of `${state.id}|${playerId}|${turnStatus(state).currentTurn}|${state.log.length}|${state.board.history.length}`) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  }
  return hash | 0
}

interface Scored {
  readonly move: ComputerMove
  readonly score: number
  readonly next: GameState
}

interface Mind {
  readonly playerId: string
  readonly weights: Weights
  map: MapKnowledge
}

function scoreOf(before: GameState, after: GameState, mind: Mind): number {
  mind.map = readMap(after.board, mind.map)
  const { map, playerId, weights } = mind
  let score = evaluate(after, playerId, weights, map)
  for (const player of after.players) {
    if (victoriesReached(before, after, player.playerId).length > 0) score += player.playerId === playerId ? WON : -WON
  }
  return score
}

function rank(state: GameState, moves: readonly ComputerMove[], mind: Mind): readonly Scored[] {
  const seen = mind.map
  return moves
    .flatMap((move): readonly Scored[] => {
      const applied = applyComputerMove(state, mind.playerId, move)
      if (!applied.ok || applied.value === state) return []
      mind.map = seen
      const score = scoreOf(state, applied.value, mind)
      mind.map = seen
      return [{ move, score, next: applied.value }]
    })
    .sort((a, b) => b.score - a.score)
}

/** A production boost is only worth its resource for what it lets the city build, so the two are scored as one. */
function rankBoosts(state: GameState, mind: Mind): readonly Scored[] {
  const player = findPlayer(state, mind.playerId)
  if (player === undefined) return []
  return boostMoves(state, player).flatMap(({ move, cityPieceId }): readonly Scored[] => {
    const boosted = applyComputerMove(state, mind.playerId, move)
    if (!boosted.ok) return []
    const owner = findPlayer(boosted.value, mind.playerId)
    const [best] = owner === undefined ? [] : rank(boosted.value, buildMoves(boosted.value, owner, cityPieceId), mind)
    return best === undefined ? [] : [{ move, score: best.score, next: best.next }]
  })
}

const sortOf = (move: ComputerMove): string =>
  move.kind !== 'action' ? move.kind : move.action === 'build' ? `build ${JSON.stringify((move.payload as { readonly item?: unknown }).item)}` : move.action

/** A few of the moves, of as many sorts as possible. `seed` differs from move to move, so the rest get their turn later. */
function fewOf(moves: readonly ComputerMove[], seed: number): readonly ComputerMove[] {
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
    .slice(0, FEW_OPTIONS)
    .map(({ move }) => move)
}

/** Every optional move of the phase with its score, the best first, and what leaving them all is worth. */
function weigh(state: GameState, phase: TurnPhase, mind: Mind, few?: number): { readonly stay: number; readonly ranked: readonly Scored[] } {
  const all = phaseMoves(state, mind.playerId, phase)
  const moves = rank(state, few === undefined ? all : fewOf(all, few), mind)
  const boosts = phase === 'CM' && few === undefined ? rankBoosts(state, mind) : []
  return { stay: scoreOf(state, state, mind), ranked: [...moves, ...boosts].sort((a, b) => b.score - a.score) }
}

/** A figure moves in one go: what it has left is lost once another moves, so its worthwhile moves come before any other's. */
function goingOn(state: GameState, player: Playerhand, tried: readonly Scored[], bar: number): Scored | undefined {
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
 * Whether the game waits for the computer: its turn, its part of a battle, or an answer it owes. Cheap enough to ask with every
 * view, and nothing in it is secret, as everybody can see whom the game waits for.
 */
export function computerToMove(state: GameState, playerId: string): boolean {
  const player = findPlayer(state, playerId)
  if (!state.active || player === undefined) return false
  if (answersOf(state, player) !== null) return true
  if (state.battle !== null) return battleWaitsFor(state, playerId)
  return (
    holdsOldBarbarians(state, player) ||
    openChoices(state, player).length > 0 ||
    setupMoves(state, player).length > 0 ||
    phaseToPlay(state, playerId) !== null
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
  if (state.battle !== null) return chooseBattleMove([imagine(state, playerId, seed)], playerId, 0)
  if (holdsOldBarbarians(state, player)) return { kind: 'discardBarbarians' }
  const owed = [openChoices(state, player), setupMoves(state, player)].find((moves) => moves.length > 0)
  const legal = firstLegal(state, owed ?? [], playerId)
  if (legal !== null) return legal
  const phase = phaseToPlay(state, playerId)
  return phase === null ? null : { kind: 'endPhase', phase, turnNumber: turnStatus(state).currentTurn }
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
): ComputerMove | null {
  const self = findPlayer(state, playerId)
  if (!state.active || self === undefined) return null
  const seed = publicSeed(state, playerId)
  if (effort === 'least') return answersOf(state, self) ?? quickMove(state, playerId, seed)
  const imagined = imagine(state, playerId, seed)
  const player = findPlayer(imagined, playerId)
  if (player === undefined) return null
  const mind: Mind = { playerId, weights: weightsFor(weights, player.civilization?.name), map: readMap(imagined.board) }

  const answer = answersOf(imagined, player)
  if (answer !== null) return answer

  if (imagined.battle !== null) {
    const guesses = [imagined, ...Array.from({ length: (effort === 'full' ? BATTLE_GUESSES : FEW_GUESSES) - 1 }, (_, index) => imagine(state, playerId, seed + index + 1))]
    return chooseBattleMove(guesses, playerId, effort === 'full' ? undefined : 1)
  }
  if (holdsOldBarbarians(imagined, player)) return { kind: 'discardBarbarians' }

  const choices = openChoices(imagined, player)
  if (choices.length > 0) return (rank(imagined, choices, mind)[0]?.move ?? choices[0]) ?? null

  const [setup] = rank(imagined, setupMoves(imagined, player), mind)
  if (setup !== undefined) return setup.move

  const phase = phaseToPlay(imagined, playerId)
  if (phase === null) return null
  const { stay, ranked } = weigh(imagined, phase, mind, effort === 'full' ? undefined : seed)
  const cities = phase === 'MOVEMENT' ? citiesFirst(imagined, playerId, ranked, stay + WORTH_DOING, mind.weights) : { tried: ranked }
  const onwards = phase === 'MOVEMENT' ? goingOn(imagined, player, cities.tried, stay + WORTH_DOING) : undefined
  if (onwards !== undefined) return onwards.move
  if (cities.urged !== undefined) return cities.urged.move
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
): Result<ComputerStep, EngineError> {
  const move = chooseComputerMove(state, playerId, weights, effort)
  if (move === null) return ok({ state, move: null })
  const applied = applyComputerMove(state, playerId, move, at)
  if (applied.ok) return ok({ state: settleVictory(state, applied.value), move })
  for (const other of insteadOf(state, playerId, move)) {
    const result = other === null ? null : applyComputerMove(state, playerId, other, at)
    if (other !== null && result?.ok === true) return ok({ state: settleVictory(state, result.value), move: other })
  }
  return applied
}
