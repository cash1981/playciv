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
 * A civilization may also have an opening (`keptToOpening`, `openingMove`), named in `data/computer-civilizations.json`.
 *
 * Only the computer's own standing is judged by it, never the opponent's. All but the openings and three other pieces are values:
 * the order the figures move in while a city is missing (`citiesFirst`), which no value can see, when Irrigation is bought
 * (`waitsForIrrigation`), and saving trade for a level III tech (`waitsForSavings`).
 */

import { availableActionsFor } from '../assisted.js'
import { brandenburgForbiddenFor } from '../brandenburg.js'
import { mapCellOf } from '../blockade.js'
import type { Cell } from '../blockade.js'
import { communismLocksOf } from '../communism.js'
import { cityLimitOf, foundCityCheck, foundingFiguresOf, ownCityPieces } from '../city-founding.js'
import { CULTURE_LADDER } from '../culture-track.js'
import { stackingLimitOf } from '../great-person-effects.js'
import { figureMovementOptions } from '../movement.js'
import type { MovementPlayer } from '../movement.js'
import { findPlayer } from '../state.js'
import type { GameState, Playerhand } from '../state.js'
import { pyramidNoRoomReason } from '../tech-pyramid.js'
import { tradeCeilingOf } from '../limits.js'
import { researchTradeCostOf } from '../research-cost.js'
import { PORCELAIN_TOWER_ASSET_ID, ownsActiveWonder } from '../wonder-effects.js'
import { tradeAroundCitiesOf } from '../trade-collection.js'
import { turnStatus } from '../turn.js'
import { citySites, readMap, victoryInReach } from './evaluate.js'
import { DEFAULT_WEIGHTS } from './weights.js'
import { applyComputerMove } from './moves.js'
import type { ComputerMove } from './moves.js'
import type { Opening, Weights } from './weights.js'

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
  const helps = trade < SETUP_TRADE && policies.some((name) => name === 'Expansionism' || name === 'Organized Religion')
  return opening(turn) * w.openingTrade * (counted + (helps ? SETUP_TRADE - 1 : 0))
}

/** Cities that are founded early. */
export function earlyCityWorth(turn: number, cities: number, w: Weights): number {
  const early = turn <= 3 ? 1 : turn <= 5 ? 0.5 : 0
  return early * w.earlyCity * Math.min(cities, WANTED_CITIES)
}

const IRRIGATION = 'Irrigation'

/** `player` as they would be with Irrigation revealed. */
const irrigated = (player: Playerhand): Playerhand =>
  ({ ...player, techsChosen: [...player.techsChosen, { name: IRRIGATION, level: 2, hidden: false } as Playerhand['techsChosen'][number]] })

/** Cities may not share their outskirts: three squares or more apart, diagonals included (base rulebook p. 13). */
const apart = (a: Cell, b: Cell): boolean => Math.max(Math.abs(a.column - b.column), Math.abs(a.row - b.row)) >= 3

/**
 * The cities the computer sends its figures out for. With two standing, the third is planned for ahead of the Irrigation it
 * takes, so that a figure is on the place before the tech is bought.
 */
export function plannedCityLimit(state: GameState, player: Playerhand): number {
  const limit = cityLimitOf(player)
  return limit < WANTED_CITIES && ownCityPieces(state, player).length >= limit ? WANTED_CITIES : limit
}

/** Whether Irrigation bought now would be used in the next Start of Turn: figures stand where the third city can be founded. */
export function irrigationReady(state: GameState, player: Playerhand): boolean {
  const owner = irrigated(player)
  const taken: Cell[] = []
  for (const figure of foundingFiguresOf(state, owner)) {
    const cell = mapCellOf(state.board, figure)
    if (cell !== null && foundCityCheck(state, owner, figure).ok && taken.every((other) => apart(cell, other))) taken.push(cell)
  }
  return ownCityPieces(state, player).length + taken.length >= WANTED_CITIES
}

/** What fills the tech pyramid: the techs, and the cards placed in it (Sir Isaac Newton). */
export const occupantsOf = (player: Playerhand): Parameters<typeof pyramidNoRoomReason>[0] =>
  [...player.techsChosen, ...player.pyramidPlacements] as Parameters<typeof pyramidNoRoomReason>[0]

/** The level II row holds four: once three are in it, the last room is left to no one tech. */
const RESERVED_BELOW = 3

const landOf = new WeakMap<GameState['board'], { readonly site: boolean; readonly unknown: boolean }>()

/** Whether the explored map has a place for another city, and whether there is still something beside the unknown. */
function landFor(board: GameState['board']): { readonly site: boolean; readonly unknown: boolean } {
  let land = landOf.get(board)
  if (land === undefined) {
    const map = readMap(board)
    land = { site: citySites(board, map, DEFAULT_WEIGHTS).length > 0, unknown: map.frontier.length > 0 }
    landOf.set(board, land)
  }
  return land
}

/**
 * Whether this tech is to wait (human, 2027-01-02): Irrigation until its city can be founded, while there can be a place for
 * one. While there is such a place, another level II tech also leaves the only free level II room of the pyramid, so that a
 * level I tech the computer can use is bought meanwhile. Never the row's last room: a city it cannot reach would close it.
 */
export function waitsForIrrigation(state: GameState, player: Playerhand, tech: { readonly name: string; readonly level: number }): boolean {
  if (tech.name !== IRRIGATION && tech.level !== 2) return false
  if (player.techsChosen.some((owned) => owned.name === IRRIGATION)) return false
  if (tech.name === IRRIGATION) {
    if (irrigationReady(state, player)) return false
    const land = landFor(state.board)
    return land.site || land.unknown
  }
  const occupants = occupantsOf(player)
  const onlyRoom = occupants.filter((each) => each.level === 2).length < RESERVED_BELOW &&
    pyramidNoRoomReason([...occupants, { level: 2 } as (typeof occupants)[number]], 2) !== undefined
  return onlyRoom && landFor(state.board).site
}

/** The level of tech worth waiting a turn's trade for. */
export const SAVED_FOR = 3

/**
 * The level III tech the computer is saving its trade for (human, 2027-01-02: it matters much more than a building hurried
 * now): the pyramid has room, Research is still to come, and the trade it has, or will have with one more turn's collection,
 * pays for it. `trade` counts the collection still coming in this Start of Turn.
 */
function savingOf(state: GameState, player: Playerhand): { readonly cost: number; readonly trade: number; readonly income: number } | undefined {
  const turn = turnStatus(state)
  if (player.techsChosen.some((tech) => player.researchTurns[tech.name] === turn.currentTurn)) return undefined
  if (pyramidNoRoomReason(occupantsOf(player), SAVED_FOR) !== undefined) return undefined
  const cost = researchTradeCostOf(SAVED_FOR, player.civilization?.name, ownsActiveWonder(state, player.playerId, PORCELAIN_TOWER_ASSET_ID))
  if (cost === null || !state.techs.some((tech) => tech.level === SAVED_FOR && !player.techsChosen.some((owned) => owned.name === tech.name))) return undefined
  const income = tradeAroundCitiesOf(state, player)
  const collecting = turn.players.find((each) => each.playerId === player.playerId)?.phase === 'SOT'
  const trade = Math.min(tradeCeilingOf(player.civilization?.name), player.stats.trade + (collecting ? income : 0))
  return trade + income >= cost ? { cost, trade, income } : undefined
}

/** The trade a level III tech one collection away can be counted with, while it is being saved for. */
export function savedTrade(state: GameState, player: Playerhand): number | undefined {
  const saving = savingOf(state, player)
  return saving === undefined || saving.trade >= saving.cost ? undefined : saving.trade + saving.income
}

/** A cheaper tech is not bought while one more collection reaches level III; Irrigation with its city ready is. */
export function waitsForSavings(state: GameState, player: Playerhand, tech: { readonly name: string; readonly level: number }): boolean {
  if (tech.level >= SAVED_FOR) return false
  if (tech.name === IRRIGATION && irrigationReady(state, player)) return false
  const saving = savingOf(state, player)
  return saving !== undefined && saving.trade < saving.cost
}

/** Whether paying `trade` would put the level III tech out of reach, now or at the next collection. */
export function breaksSavings(state: GameState, player: Playerhand, trade: number): boolean {
  const saving = savingOf(state, player)
  if (saving === undefined || trade <= 0) return false
  const left = saving.trade - trade
  return saving.trade >= saving.cost ? left < saving.cost : left + saving.income < saving.cost
}

/** Whether what led from `before` to `after` spent trade the player is saving for a level III tech (`breaksSavings`). */
export function spendsSavings(before: GameState, after: GameState, playerId: string): boolean {
  const player = findPlayer(before, playerId)
  const left = findPlayer(after, playerId)?.stats.trade
  return player !== undefined && left !== undefined && breaksSavings(before, player, player.stats.trade - left)
}

/**
 * Whether a move may spend the saved trade after all: someone is about to win (then the tech can wait, or never comes), it
 * is a culture step and a level III tech is owned already, or it makes the player much safer, by more than an army is worth
 * (`risk` is how much more a rival could take after the move, `replyRisk`).
 */
export function worthBreakingSavings(state: GameState, playerId: string, action: string | undefined, risk: number, w: Weights): boolean {
  const player = findPlayer(state, playerId)
  if (player === undefined) return true
  if (risk < -(w.army ?? 0)) return true
  if (action === 'cultureAdvance' && player.techsChosen.some((tech) => tech.level === SAVED_FOR)) return true
  return state.players.some((each) => victoryInReach(state, each))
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

/** The culture these techs give for one Incense, once a turn each (card text). Currency gives too little to aim for. */
const INCENSE_CULTURE: Readonly<Record<string, number>> = { 'Metal Casting': 7, Chivalry: 5 }

/** How much the first Incense of a turn counts: Feudalism harvests it free, or else it costs a city its action. */
const FIRST_UNDER_FEUDALISM = 2
const FIRST_OTHERWISE = 0.7
/** A second tech needs a second Incense, which always costs a city its action. */
const SECOND = 0.4

/** The city squares with incense, the government, and the turns left to use them in. */
export interface Incense {
  readonly sources: number
  readonly feudalism: boolean
  readonly turnsLeft: number
}

/** The culture still to come from turning Incense into it, turn after turn: one tech for each source of Incense. */
export function incenseCultureWorth(techs: readonly { readonly name: string }[], incense: Incense, w: Weights): number {
  const cultures = techs.flatMap((tech) => INCENSE_CULTURE[tech.name] ?? []).sort((a, b) => b - a).slice(0, incense.sources)
  const first = incense.feudalism ? FIRST_UNDER_FEUDALISM : FIRST_OTHERWISE
  return incense.turnsLeft * w.cultureIncome * cultures.reduce((sum, culture, index) => sum + culture * (index === 0 ? first : SECOND), 0)
}

/** The part of the coin race that is left when the opponent may beat the computer and loot its coins. */
export const coinSafety = (chanceOfLosing: number, w: Weights): number => 1 - w.lootRisk * chanceOfLosing

/** The culture steps that count: those that cost trade are held back until there is a level 3 tech to pay for both. */
export function cultureStepsWorth(step: number, hasLevelThree: boolean, w: Weights): number {
  return hasLevelThree || step <= FREE_STEPS ? step : FREE_STEPS + (step - FREE_STEPS) * (1 - w.techFirst)
}

/** How much more an attack is to be feared, the further the computer is on the way to a victory it has to sit out. */
export const guardedFear = (cultureStep: number, w: Weights): number => w.fear * (1 + w.guard * (cultureStep / CULTURE_LADDER.length))

/** The turns an opening is kept to. */
const OPENING_TURNS = 3

/** The opening still being played by `playerId`: over once they hold one of its techs, or the first turns are past. */
function underWay(state: GameState, playerId: string, opening: Opening | undefined): Opening | undefined {
  const player = findPlayer(state, playerId)
  if (opening === undefined || player === undefined || turnStatus(state).currentTurn > OPENING_TURNS) return undefined
  return player.techsChosen.some((tech) => opening.techs.includes(tech.name)) ? undefined : opening
}

/**
 * The choices an opening leaves, of those on offer: a capital with its trade, its policy, and its tech as the free one. All of
 * them where it has nothing to say.
 */
export function keptToOpening(state: GameState, playerId: string, moves: readonly ComputerMove[], opening: Opening | undefined): readonly ComputerMove[] {
  const kept = underWay(state, playerId, opening)
  if (kept === undefined || moves.length === 0) return moves
  const policy = moves.filter((move) => move.kind === 'choosePolicy' && move.name === kept.policy)
  if (policy.length > 0) return policy
  if (moves.every((move) => move.kind === 'setCapital')) {
    const trade = moves.map((move) => {
      const placed = applyComputerMove(state, playerId, move)
      const player = placed.ok ? findPlayer(placed.value, playerId) : undefined
      return placed.ok && player !== undefined ? tradeAroundCitiesOf(placed.value, player) : 0
    })
    const enough = Math.min(kept.capitalTrade, Math.max(...trade))
    return moves.filter((_, index) => (trade[index] ?? 0) >= enough)
  }
  for (const name of kept.techs) {
    const wanted = moves.filter((move) => move.kind === 'research' && move.techName === name)
    if (wanted.length > 0) return wanted
  }
  return moves
}

/** What an opening does at once in Start of Turn: the trade the government adds, and then the tech Rationalism buys. */
export function openingMove(state: GameState, playerId: string, opening: Opening | undefined): ComputerMove | null {
  if (underWay(state, playerId, opening) === undefined) return null
  const ready = new Set(availableActionsFor(state, playerId).filter((each) => each.status === 'ready').map((each) => each.action))
  const kind = (['democracyTrade', 'rationalismI'] as const).find((each) => ready.has(each))
  return kind === undefined ? null : { kind: 'action', action: kind }
}

/**
 * A civilization with an opening buys only the opening's tech with Rationalism: buying more with it, whenever the values liked
 * it or by saving up for a level I and a level II tech together, made the computer weaker.
 */
export function withoutLaterRationalism(moves: readonly ComputerMove[], opening: Opening | undefined): readonly ComputerMove[] {
  if (opening === undefined) return moves
  return moves.filter((move) => !(move.kind === 'action' && (move.action === 'rationalismI' || move.action === 'rationalismII')))
}

/** A move the computer has tried: what it leads to and what that is worth. */
export interface TriedMove {
  readonly move: ComputerMove
  readonly score: number
  readonly next: GameState
}

/** Whether this figure can still explore from where it stands. */
function canExplore(state: GameState, playerId: string, pieceId: string): boolean {
  const player = findPlayer(state, playerId)
  const figure = state.board.pieces.find((piece) => piece.id === pieceId)
  if (player === undefined || figure === undefined) return false
  const mover = { ...player, stackingLimit: stackingLimitOf(state, player) } as unknown as MovementPlayer
  const options = figureMovementOptions(state.board, mover, figure, turnStatus(state).currentTurn, communismLocksOf(state), brandenburgForbiddenFor(state, playerId))
  return (options?.explore.length ?? 0) > 0
}

/**
 * "Explore with the army, so that the scout can build a new city." While a city is missing in the opening, what an army can uncover
 * comes first (the human, 2026-12-30): there may be a better place under it, and opening it costs no scout anything. An army that
 * can open a tile does, and else one steps to where it can (`urged`). Then a scout that can get to a place for a city goes there
 * and stays, and otherwise the armies move before any scout does: a scout that has walked can no longer reach what they find. A
 * move is urged without its own worth only for an exploration and the step to one; the others have to be worth more than `bar`.
 */
export function citiesFirst<T extends TriedMove>(
  state: GameState,
  playerId: string,
  tried: readonly T[],
  bar: number,
  w: Weights,
): { readonly urged?: T; readonly tried: readonly T[] } {
  const player = findPlayer(state, playerId)
  if (player === undefined || w.earlyCity <= 0 || turnStatus(state).currentTurn > 3) return { tried }
  const missing = Math.min(plannedCityLimit(state, player), WANTED_CITIES) - ownCityPieces(state, player).length
  // Scouts before armies: under the Republic an army can found a city too, and it is the one with other things to do
  const isArmy = (assetId: string): boolean => assetId.endsWith('army')
  const settlers = [...foundingFiguresOf(state, player)].sort((a, b) => Number(isArmy(a.assetId)) - Number(isArmy(b.assetId)))
  if (missing <= 0 || settlers.length === 0) return { tried }
  const ids = new Set(settlers.map((figure) => figure.id))

  /** Where this figure could found a city after all that has been done, or `null`. */
  const siteOf = (after: GameState, pieceId: string): Cell | null => {
    const figure = after.board.pieces.find((piece) => piece.id === pieceId)
    const owner = findPlayer(after, playerId)
    // The place counts before the Irrigation that the third city takes is bought
    const settled = owner !== undefined && plannedCityLimit(after, owner) > cityLimitOf(owner) ? irrigated(owner) : owner
    if (figure === undefined || settled === undefined || !foundCityCheck(after, settled, figure).ok) return null
    return mapCellOf(after.board, figure)
  }
  // Only as many wait as cities are missing, each on a place that leaves room for the others
  const waiting = new Set<string>()
  const taken: Cell[] = []
  for (const figure of settlers) {
    const site = waiting.size < missing ? siteOf(state, figure.id) : null
    if (site === null || !taken.every((other) => apart(site, other))) continue
    waiting.add(figure.id)
    taken.push(site)
  }

  const moved = (move: ComputerMove): readonly string[] => (move.kind === 'travel' || move.kind === 'explore' ? move.pieceIds : [])
  const free = tried.filter(({ move }) => !moved(move).some((id) => waiting.has(id)))
  if (waiting.size >= missing) return { tried: free }

  const armies = new Set(state.board.pieces.filter((piece) => isArmy(piece.assetId)).map((piece) => piece.id))
  const byArmies = free.filter(({ move }) => moved(move).length > 0 && moved(move).every((id) => armies.has(id)))
  // Exploring is worth doing for what it shows, whatever the guess of the tile under it was worth
  const open = byArmies.find(({ move }) => move.kind === 'explore')
  if (open !== undefined) return { urged: open, tried: free }
  // One army is enough to open a tile, so the others stay where they are
  const stepping = byArmies.find(({ move, next }) => move.kind === 'travel' && move.pieceIds.length === 1 && canExplore(next, playerId, move.pieceIds[0]!))
  if (stepping !== undefined) return { urged: stepping, tried: free }

  const reaches = (after: GameState, id: string): boolean => {
    const site = ids.has(id) ? siteOf(after, id) : null
    return site !== null && taken.every((other) => apart(site, other))
  }
  const there = free.find(({ move, next, score }) => score > bar && move.kind === 'travel' && move.pieceIds.some((id) => reaches(next, id)))
  if (there !== undefined) return { urged: there, tried: free }
  const urged = byArmies.find(({ score }) => score > bar)
  return { ...(urged === undefined ? {} : { urged }), tried: free }
}
