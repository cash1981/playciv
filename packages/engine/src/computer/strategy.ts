/**
 * What a player who knows the game advised the computer to do (human, 2026-12-26), as things it values. Each piece has its own
 * number in the weights: 0 switches it off, which is how it is measured, and training tunes how hard it is pushed.
 *
 * 1. Tech early: a capital with 3 trade, then Agriculture and its metropolis for 6, or else a policy that helps.
 * 2. A second city in turn 2 and a third in turn 3, the army exploring ahead of the scout.
 * 3. Metalworking; Irrigation as the first level 2 tech; then Chivalry and Metal Casting, most of all with incense.
 * 4. Coins can be looted, so an economic victory is the hardest.
 * 5. A level 3 tech before culture, which costs trade from level 2; then defend until the culture victory.
 *
 * Only the computer's own standing is judged by it, never the opponent's. All but one piece are values; the exception is the order
 * the figures move in while a city is missing (`citiesFirst`), which no value can see.
 */

import { cityLimitOf, foundCityCheck, foundingFiguresOf, ownCityPieces } from '../city-founding.js'
import { CULTURE_LADDER } from '../culture-track.js'
import { findPlayer } from '../state.js'
import type { GameState } from '../state.js'
import { turnStatus } from '../turn.js'
import type { ComputerMove } from './moves.js'
import type { Weights } from './weights.js'

/** The cities the advice aims for. */
export const WANTED_CITIES = 3
/** The trade that buys a level 1 tech at once, and the trade that setup has to give for it. */
const OPENING_TRADE = 6
const SETUP_TRADE = 3
/** The culture steps that cost no trade. */
const FREE_STEPS = CULTURE_LADDER.filter((space) => space.level === 1).length

/** 1 while the opening lasts, then less, then nothing. */
const opening = (turn: number): number => (turn <= 2 ? 1 : turn === 3 ? 0.5 : 0)

/**
 * Trade in the first turns, on top of what trade is always worth: the trade up to what setup should give counts double. A weak
 * start is partly made up by a social policy that brings trade or coins.
 */
export function openingWorth(turn: number, trade: number, policies: readonly string[], w: Weights): number {
  const counted = Math.min(trade, SETUP_TRADE) + Math.min(trade, OPENING_TRADE)
  const helps = trade < SETUP_TRADE && policies.some((name) => name === 'Expansionsim' || name === 'Organized Religion')
  return opening(turn) * w.openingTrade * (counted + (helps ? SETUP_TRADE - 1 : 0))
}

/** Cities that are founded early. */
export function earlyCityWorth(turn: number, cities: number, w: Weights): number {
  const early = turn <= 3 ? 1 : turn <= 5 ? 0.5 : 0
  return early * w.earlyCity * Math.min(cities, WANTED_CITIES)
}

/** How much more a site for a city, and the land that may hold one, is worth while cities are missing. */
export function cityHurry(turn: number, cities: number, w: Weights): number {
  return turn > 3 || cities >= WANTED_CITIES ? 1 : 1 + w.earlyCity / Math.max(1, w.city)
}

/** The techs of the advised path as a whole, so that each is judged by what it adds to those already owned. */
export function techPathWorth(techs: readonly { readonly name: string; readonly level: number }[], incense: boolean, w: Weights): number {
  const owns = (name: string): boolean => techs.some((tech) => tech.name === name)
  // Chivalry and Metal Casting turn incense into culture: without it they are only half as good a choice
  const forCulture = incense ? 1 : 0.5
  let points = 0
  if (owns('Agriculture')) points += 1
  if (owns('Metalworking')) points += 1
  if (owns('Irrigation')) points += 1.5
  // Irrigation first: another level 2 tech without it is the wrong order
  else if (techs.some((tech) => tech.level === 2)) points -= 1
  if (owns('Chivalry')) points += forCulture
  if (owns('Metal Casting')) points += forCulture
  return w.techPath * points
}

/** The part of the coin race that is left when the opponent may beat the computer and loot its coins. */
export const coinSafety = (chanceOfLosing: number, w: Weights): number => 1 - w.lootRisk * chanceOfLosing

/** The culture steps that count: those that cost trade are held back until there is a level 3 tech to pay for both. */
export function cultureStepsWorth(step: number, hasLevelThree: boolean, w: Weights): number {
  return hasLevelThree || step <= FREE_STEPS ? step : FREE_STEPS + (step - FREE_STEPS) * (1 - w.techFirst)
}

/** How much more an attack is to be feared, the further the computer is on the way to a victory it has to sit out. */
export const guardedFear = (cultureStep: number, w: Weights): number => w.fear * (1 + w.guard * (cultureStep / CULTURE_LADDER.length))

/** A move the computer has tried: what it leads to and what that is worth. */
export interface TriedMove {
  readonly move: ComputerMove
  readonly score: number
  readonly next: GameState
}

/**
 * "Explore with the army, so that the scout can build a new city." While a city is missing in the opening, a scout that can get to
 * a place for one goes there (`urged`) and stays. Otherwise the armies explore, and then move, before any scout does: what they
 * uncover may be such a place, and a scout that has walked can no longer reach it.
 */
export function citiesFirst<T extends TriedMove>(
  state: GameState,
  playerId: string,
  tried: readonly T[],
  stay: number,
  w: Weights,
): { readonly urged?: T; readonly tried: readonly T[] } {
  const player = findPlayer(state, playerId)
  if (player === undefined || w.earlyCity <= 0 || turnStatus(state).currentTurn > 3) return { tried }
  const missing = Math.min(cityLimitOf(player), WANTED_CITIES) - ownCityPieces(state, player).length
  const settlers = new Set(foundingFiguresOf(state, player).map((figure) => figure.id))
  if (missing <= 0 || settlers.size === 0) return { tried }

  const canFound = (after: GameState, pieceId: string): boolean => {
    const figure = after.board.pieces.find((piece) => piece.id === pieceId)
    const owner = findPlayer(after, playerId)
    return figure !== undefined && owner !== undefined && foundCityCheck(after, owner, figure).ok
  }
  const moved = (move: ComputerMove): readonly string[] => (move.kind === 'travel' || move.kind === 'explore' ? move.pieceIds : [])
  const waiting = new Set([...settlers].filter((id) => canFound(state, id)))
  const free = tried.filter(({ move }) => !moved(move).some((id) => waiting.has(id)))
  if (waiting.size >= missing) return { tried: free }

  const there = free.find(({ move, next, score }) => score > stay && move.kind === 'travel' && move.pieceIds.some((id) => settlers.has(id) && canFound(next, id)))
  if (there !== undefined) return { urged: there, tried: free }
  const armies = new Set(state.board.pieces.filter((piece) => piece.assetId.endsWith('army')).map((piece) => piece.id))
  const byArmies = free.filter(({ move }) => moved(move).length > 0 && moved(move).every((id) => armies.has(id)))
  // Exploring is worth doing for what it shows, whatever the guess of the tile under it was worth
  const urged = byArmies.find(({ move }) => move.kind === 'explore') ?? byArmies.find(({ score }) => score > stay)
  return { ...(urged === undefined ? {} : { urged }), tried: free }
}
