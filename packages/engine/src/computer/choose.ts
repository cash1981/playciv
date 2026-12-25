/**
 * The computer's next move (issue #195). It imagines the hidden part of the game, tries every move it may make there, scores
 * where each one leads and takes the best. What it returns is run on the real game by `applyComputerMove`.
 */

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
import type { Result } from '../result.js'
import { ok } from '../result.js'
import type { EngineError } from '../errors.js'
import { DEFAULT_WEIGHTS } from './weights.js'
import type { Weights } from './weights.js'

const WON = 1_000_000
/** A move has to gain more than this over leaving it, so rounding never makes one. */
const WORTH_DOING = 0.001
const BATTLE_GUESSES = 8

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

/** Every optional move of the phase with its score, the best first, and what leaving them all is worth. */
function weigh(state: GameState, phase: TurnPhase, mind: Mind): { readonly stay: number; readonly ranked: readonly Scored[] } {
  const moves = rank(state, phaseMoves(state, mind.playerId, phase), mind)
  const boosts = phase === 'CM' ? rankBoosts(state, mind) : []
  return { stay: scoreOf(state, state, mind), ranked: [...moves, ...boosts].sort((a, b) => b.score - a.score) }
}

/** How the computer weighs its moves now, in points gained over ending the phase: for finding out why it plays as it does. */
export function explainComputerMove(
  state: GameState,
  playerId: string,
  weights: Weights = DEFAULT_WEIGHTS,
): readonly { readonly move: ComputerMove; readonly gain: number }[] {
  const phase = phaseToPlay(state, playerId)
  if (phase === null || state.battle !== null) return []
  const imagined = imagine(state, playerId, publicSeed(state, playerId))
  const { stay, ranked } = weigh(imagined, phase, { playerId, weights, map: readMap(imagined.board) })
  return ranked.map(({ move, score }) => ({ move, gain: score - stay }))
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
    state.pendingTileOffer?.playerId === playerId ||
    phaseToPlay(state, playerId) !== null
  )
}

/** The first of the moves the game accepts. */
const firstLegal = (state: GameState, moves: readonly ComputerMove[], playerId: string): ComputerMove | null =>
  moves.find((move) => applyComputerMove(state, playerId, move).ok) ?? null

/**
 * A move that needs next to no thought, for when there is no time for a good one: the first legal answer where one is owed, and
 * otherwise the end of the phase.
 */
function quickMove(state: GameState, player: Playerhand, seed: number): ComputerMove | null {
  const { playerId } = player
  const answer = answersOf(state, player)
  if (answer !== null) return answer
  if (state.battle !== null) return chooseBattleMove([imagine(state, playerId, seed)], playerId, 0)
  if (holdsOldBarbarians(state, player)) return { kind: 'discardBarbarians' }
  const owed = [openChoices(state, player), setupMoves(state, player)].find((moves) => moves.length > 0)
  if (owed !== undefined) return firstLegal(state, owed, playerId)
  if (state.pendingTileOffer?.playerId === playerId) return { kind: 'chooseTile', offerId: state.pendingTileOffer.preview.offerId, choice: 0 }
  const phase = phaseToPlay(state, playerId)
  return phase === null ? null : { kind: 'endPhase', phase, turnNumber: turnStatus(state).currentTurn }
}

/**
 * The move the computer makes now, or `null` when the game waits for someone else. The same game gives the same move, and so
 * does a game that differs only in what the computer cannot see.
 */
export function chooseComputerMove(state: GameState, playerId: string, weights: Weights = DEFAULT_WEIGHTS, quick = false): ComputerMove | null {
  if (!state.active) return null
  const seed = publicSeed(state, playerId)
  if (quick) {
    const self = findPlayer(state, playerId)
    return self === undefined ? null : quickMove(state, self, seed)
  }
  const imagined = imagine(state, playerId, seed)
  const player = findPlayer(imagined, playerId)
  if (player === undefined) return null
  const mind: Mind = { playerId, weights, map: readMap(imagined.board) }

  const answer = answersOf(imagined, player)
  if (answer !== null) return answer

  if (imagined.battle !== null) {
    const guesses = [imagined, ...Array.from({ length: BATTLE_GUESSES - 1 }, (_, index) => imagine(state, playerId, seed + index + 1))]
    return chooseBattleMove(guesses, playerId)
  }
  if (holdsOldBarbarians(imagined, player)) return { kind: 'discardBarbarians' }

  const choices = openChoices(imagined, player)
  if (choices.length > 0) return (rank(imagined, choices, mind)[0]?.move ?? choices[0]) ?? null

  const setup = setupMoves(imagined, player)
  if (setup.length > 0) return rank(imagined, setup, mind)[0]?.move ?? null

  if (imagined.pendingTileOffer?.playerId === playerId) return { kind: 'chooseTile', offerId: imagined.pendingTileOffer.preview.offerId, choice: 0 }

  const phase = phaseToPlay(imagined, playerId)
  if (phase === null) return null
  const { stay, ranked } = weigh(imagined, phase, mind)
  const [best] = ranked
  if (best !== undefined && best.score > stay + WORTH_DOING) return best.move
  return { kind: 'endPhase', phase, turnNumber: turnStatus(imagined).currentTurn }
}

export interface ComputerStep {
  readonly state: GameState
  /** What was done, or `null` when the game waits for someone else. */
  readonly move: ComputerMove | null
}

/**
 * Makes one move for the computer. A choice the real game refuses (its guess was wrong) ends the phase instead, so the
 * computer never stands still. The victory check is part of it, as for a person's move. `quick` takes a simple move instead of a
 * good one, at a fraction of the work.
 */
export function computerStep(
  state: GameState,
  playerId: string,
  at?: string,
  weights: Weights = DEFAULT_WEIGHTS,
  quick = false,
): Result<ComputerStep, EngineError> {
  const move = chooseComputerMove(state, playerId, weights, quick)
  if (move === null) return ok({ state, move: null })
  const applied = applyComputerMove(state, playerId, move, at)
  if (applied.ok) return ok({ state: settleVictory(state, applied.value), move })
  const phase = phaseToPlay(state, playerId)
  if (phase === null || state.battle !== null) return applied
  const passed: ComputerMove = { kind: 'endPhase', phase, turnNumber: turnStatus(state).currentTurn }
  const ended = applyComputerMove(state, playerId, passed, at)
  return ended.ok ? ok({ state: settleVictory(state, ended.value), move: passed }) : applied
}
