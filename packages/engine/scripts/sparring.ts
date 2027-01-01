/**
 * The raider: a sparring opponent that plays as the computer does, except that conquest counts double for it and it attacks
 * whenever an army of its can, against fair odds. The computer playing itself rarely punishes a careless figure the way a
 * person does, so a change is measured against this too. It is a tool for the benchmark, not a level anyone can play.
 *
 * Marching its armies together first and building more of them were tried and made it far weaker (2026-12-26): it beat the
 * computer in 16 of 84 games with them, against about half without.
 */
// `choose` first: it loads the engine in an order that has no cycle
import { computerStep } from '../src/computer/choose.js'
import { phaseMoves, phaseToPlay } from '../src/computer/candidates.js'
import { winChance } from '../src/computer/battle.js'
import { broughtBy, citiesOf, defendedBy, forceOf } from '../src/computer/evaluate.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { imagine } from '../src/computer/imagine.js'
import { applyComputerMove } from '../src/computer/moves.js'
import type { ComputerMove } from '../src/computer/moves.js'
import { mapCellOf } from '../src/blockade.js'
import type { Cell } from '../src/blockade.js'
import { figureKindOf } from '../src/disband.js'
import { figureBelongsTo } from '../src/movement.js'
import { findPlayer } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'
import { settleVictory } from '../src/victory.js'

/** It attacks a figure or a city its armies win against at least this often. */
const DARE = 0.45
/** Any seed will do for guessing what it cannot see; the same one keeps a game repeatable. */
const GUESS = 1

const key = ({ column, row }: Cell): string => `${column}:${row}`
interface Target {
  readonly cell: Cell
  readonly owner: Playerhand
  readonly armies: number
  readonly city?: ReturnType<typeof citiesOf>[number]
  readonly prize: number
}

function figuresOf(state: GameState, player: Playerhand) {
  return state.board.pieces.flatMap((piece) => {
    const cell = piece.category === 'figure' && figureBelongsTo(player, piece) ? mapCellOf(state.board, piece) : null
    return cell === null ? [] : [{ id: piece.id, cell, army: figureKindOf(piece) === 'army' }]
  })
}

function targetsOf(state: GameState, playerId: string): readonly Target[] {
  return state.players.filter((rival) => rival.playerId !== playerId).flatMap((owner) => {
    const figures = figuresOf(state, owner)
    const armiesOn = (cell: Cell): number => figures.filter((figure) => figure.army && key(figure.cell) === key(cell)).length
    const cities: readonly Target[] = citiesOf(state, owner)
      .map((city) => ({ cell: city.cell, owner, armies: armiesOn(city.cell), city, prize: city.capital ? 30 : 10 }))
    const taken = new Set(cities.map((city) => key(city.cell)))
    const open = figures.filter((figure) => !taken.has(key(figure.cell)))
      .map(({ cell }) => ({ cell, owner, armies: armiesOn(cell), prize: 3 }))
    return [...cities, ...open]
  })
}

/** How likely `armies` of the player's are to take `target`; a figure with no army beside it cannot fight back. */
function odds(state: GameState, player: Playerhand, armies: number, target: Target): number {
  if (target.city === undefined && target.armies === 0) return 1
  const theirs = forceOf(state, target.owner)
  return winChance(
    broughtBy(state, forceOf(state, player), armies),
    target.city === undefined ? broughtBy(state, theirs, target.armies) : defendedBy(state, theirs, target.city),
  )
}

/** The best attack it can make with one move, or `null` when there is none it dares. */
function strike(state: GameState, playerId: string): ComputerMove | null {
  const player = findPlayer(state, playerId)
  if (player === undefined) return null
  const armies = figuresOf(state, player).filter((figure) => figure.army)
  const targets = targetsOf(state, playerId)
  let chosen: { readonly move: ComputerMove; readonly score: number } | null = null
  for (const move of phaseMoves(state, playerId, 'MOVEMENT')) {
    if (move.kind !== 'travel') continue
    const movers = armies.filter((army) => move.pieceIds.includes(army.id))
    const to = key({ column: move.column, row: move.row })
    const there = targets.find((target) => key(target.cell) === to)
    if (there === undefined || movers.length === 0) continue
    const chance = odds(state, player, movers.length + armies.filter((army) => key(army.cell) === to).length, there)
    const score = there.prize * chance
    if (chance >= DARE && (chosen === null || score > chosen.score)) chosen = { move, score }
  }
  return chosen?.move ?? null
}

/** `computerStep` with conquest counted double, and an attack put first. */
export const raiderStep: typeof computerStep = (state, playerId, at, weights = DEFAULT_WEIGHTS, effort) => {
  const usual = computerStep(state, playerId, at, { ...weights, conquest: 2 * weights.conquest }, effort)
  if (!usual.ok || usual.value.move === null || state.battle !== null || phaseToPlay(state, playerId) !== 'MOVEMENT') return usual
  // Only what is a choice of the phase is overruled: a pending answer is given first
  const { kind } = usual.value.move
  if (kind !== 'travel' && kind !== 'explore' && kind !== 'endPhase' && kind !== 'action') return usual
  const wish = strike(imagine(state, playerId, GUESS), playerId)
  if (wish === null) return usual
  const applied = applyComputerMove(state, playerId, wish, at)
  return applied.ok ? { ok: true, value: { state: settleVictory(state, applied.value), move: wish } } : usual
}
