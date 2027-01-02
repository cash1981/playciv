/**
 * How good a position is for the computer (issue #195), in points. It reads an imagined game, never the real one, and is
 * called for the game after each move it considers, so it stays cheap.
 */

import { cityCenterCells, cityFootprintsOf, mapCellOf } from '../blockade.js'
import type { Cell } from '../blockade.js'
import { CULTURE_VICTORY_STEP, isMapCell, mapTop } from '../board.js'
import type { Board, BoardPiece } from '../board.js'
import { cityGatheringOf } from '../city-gather.js'
import { cityProductionsOf } from '../city-production.js'
import { coinSourcesOf, totalCoins } from '../coins.js'
import { upgradeBuildingsOnReveal } from '../assisted.js'
import { combatBonusOf } from '../combat-bonus.js'
import { obsoletableWondersOf } from '../obsolete-wonders.js'
import { figureKindOf } from '../disband.js'
import { explorationSlotFor } from '../explore.js'
import { isCapital, isWalled } from '../city-defence.js'
import { MIC_BONUS_PER_MARKER, MIC_FULL } from '../combat-bonus.js'
import { isLootSettled } from '../loot.js'
import { isUnit } from '../item.js'
import { figureBelongsTo, loneSpeedOf, cardWaterRulesOf } from '../movement.js'
import type { WaterAllowed } from '../movement.js'
import { researchTradeCostOf } from '../research-cost.js'
import { PORCELAIN_TOWER_ASSET_ID, ownsActiveWonder } from '../wonder-effects.js'
import { INVESTMENT_CARDS, gathersForCity, scoutDestinationsOf } from '../sot.js'
import { findPlayer } from '../state.js'
import type { GameState, Playerhand } from '../state.js'
import { pyramidNoRoomReason } from '../tech-pyramid.js'
import { terrainAt } from '../terrain.js'
import type { Terrain } from '../terrain.js'
import { findResourceToken } from '../assisted-resources.js'
import { stackingLimitOf } from '../great-person-effects.js'
import { RESOURCE_KINDS, resourceName, squareIconsOfCell } from '../tile-icons.js'
import { tradeCeilingOf } from '../limits.js'
import { strikeAwaiting } from './building-worth.js'
import { tokensSeen } from './imagine.js'
import { autoVillageOf } from '../actions/village-reward.js'
import { bySeat, seatAfter, turnOrderOf, turnStatus } from '../turn.js'
import { cultureMarkerOf } from '../culture-track.js'
import { COINS_FOR_ECONOMIC_VICTORY, hasVictory, victoryScore } from '../victory.js'
import { grantedTechs, openGrants } from './candidates.js'
import { battleHandSize, battleHandSizeNow, fightersOf, strengthOf, winChance } from './battle.js'
import type { Brought } from './battle.js'
import { SAVED_FOR, coinSafety, cultureStepsWorth, earlyCityWorth, guardedFear, incenseCultureWorth, occupantsOf, openingWorth, plannedCityLimit, techPathWorth, savedTrade, waitsForIrrigation } from './strategy.js'
import type { Incense } from './strategy.js'
import type { Weights } from './weights.js'

/** The markers past which Endowment for the Arts gives no more. */
const EFTA_FULL = Math.max(...(INVESTMENT_CARDS.find((card) => card.key === 'efta')?.thresholds ?? [0]))

/** The three rank I barbarians of a village: 2 attack and 2 health each on average. */
const BARBARIANS: Brought = { units: 12, bonus: 0 }

const cellKey = (cell: Cell): string => `${cell.column}:${cell.row}`

/** A city with less production in its outskirts than this is a weak one. */
const STRONG_HAMMERS = 4

const HAMMERS: Readonly<Record<Terrain, number>> = { forest: 2, mountain: 1, desert: 0, grassland: 0, water: 0 }

export interface MapSquare {
  readonly cell: Cell
  readonly terrain: Terrain
  /** What the square gives the city it lies beside. */
  readonly trade: number
  readonly hammers: number
  /** Coins, culture and resources, in trade. */
  readonly extras: number
  readonly incense: boolean
}

/** What the map tiles say, read once for each set of tiles: no move but an exploration changes it. */
export interface MapKnowledge {
  readonly tiles: string
  readonly squares: ReadonlyMap<string, MapSquare>
  /** Explored squares beside the unknown. */
  readonly frontier: readonly Cell[]
}

const tilesOf = (board: Board): string =>
  board.pieces.filter((piece) => piece.category === 'tile' || piece.category === 'civtile').map((piece) => `${piece.id}${piece.x},${piece.y}`).join()

export function readMap(board: Board, known?: MapKnowledge): MapKnowledge {
  const tiles = tilesOf(board)
  if (known?.tiles === tiles) return known
  const squares = new Map<string, MapSquare>()
  const frontier: Cell[] = []
  for (const slot of board.slots) {
    for (let index = 0; index < 16; index++) {
      const cell = { column: slot.x + (index % 4), row: slot.y + Math.floor(index / 4) }
      const terrain = terrainAt(board, (cell.column + 0.5) * board.squareSize, mapTop(board) + (cell.row + 0.5) * board.squareSize)
      if (terrain === null) continue
      const icons = squareIconsOfCell(board, cell)
      const extras = 4 * (icons?.coin ?? 0) + (icons?.culture ?? 0) + (icons?.resource === undefined ? 0 : 0.5)
      squares.set(cellKey(cell), { cell, terrain, trade: icons?.trade ?? 0, hammers: HAMMERS[terrain], extras, incense: icons?.resource === 'incense' })
      const unknownBeside = [[0, -1], [-1, 0], [1, 0], [0, 1]].some(
        ([dc = 0, dr = 0]) => explorationSlotFor(board, { column: cell.column + dc, row: cell.row + dr }) !== undefined,
      )
      if (unknownBeside && terrain !== 'water') frontier.push(cell)
    }
  }
  return { tiles, squares, frontier }
}

const around = (cell: Cell): readonly Cell[] =>
  [-1, 0, 1].flatMap((dr) => [-1, 0, 1].flatMap((dc) => (dc === 0 && dr === 0 ? [] : [{ column: cell.column + dc, row: cell.row + dr }])))

const steps = (a: Cell, b: Cell): number => Math.abs(a.column - b.column) + Math.abs(a.row - b.row)
const gap = (a: Cell, b: Cell): number => Math.max(Math.abs(a.column - b.column), Math.abs(a.row - b.row))

/** What an income of so much trade and production is worth in one turn. */
const incomeOf = (trade: number, hammers: number, w: Weights): number => w.tradeIncome * trade + w.production * Math.min(hammers, 15)

/** How much of a city's worth one with this much production in its outskirts has. */
const cityQuality = (hammers: number, w: Weights): number => (hammers >= STRONG_HAMMERS ? 1 : 1 - (w.weakCity ?? 0))

/** The player's cities, a weak one counting as less than one. */
function citiesWorth(state: GameState, player: Playerhand, map: MapKnowledge, w: Weights): number {
  return cityFootprintsOf(state, player.color?.toLowerCase() ?? '').reduce(
    (sum, city) => sum + cityQuality(city.outskirts.reduce((total, cell) => total + (map.squares.get(cellKey(cell))?.hammers ?? 0), 0), w),
    0,
  )
}

/** The squares where a city could stand, by the terrain and the cities already there, with the income of the outskirts. */
export function citySites(
  board: Board,
  map: MapKnowledge,
  w: Weights,
): readonly { readonly cell: Cell; readonly worth: number; readonly blocked: number; readonly quality: number }[] {
  const cities: Cell[] = []
  const tokens = new Set<string>()
  const relics = new Set<string>()
  const settled = new Set<string>()
  for (const piece of board.pieces) {
    const cell = mapCellOf(board, piece)
    if (cell === null) continue
    // A metropolis covers two squares
    if (piece.category === 'city') cities.push(...(cityCenterCells(board, piece) ?? []))
    else if (piece.category === 'relic' || piece.category === 'citystate') {
      tokens.add(cellKey(cell))
      if (piece.category === 'relic') relics.add(cellKey(cell))
    }
    else if (piece.assetId === 'resources/hut' || piece.assetId === 'resources/village') settled.add(cellKey(cell))
  }
  const sites: { cell: Cell; worth: number; blocked: number; quality: number }[] = []
  for (const { cell, terrain } of map.squares.values()) {
    if (terrain === 'water' || relics.has(cellKey(cell)) || cities.some((city) => gap(city, cell) < 3)) continue
    const outskirts = around(cell)
    if (outskirts.some((square) => !isMapCell(board, square.column, square.row) || !map.squares.has(cellKey(square)) || tokens.has(cellKey(square)))) continue
    // A hut or village beside it has to be taken first: a goal only while there is nothing better
    const blocked = [cell, ...outskirts].filter((square) => settled.has(cellKey(square))).length
    const near = outskirts.flatMap((square) => map.squares.get(cellKey(square)) ?? [])
    const sum = (of: (square: MapSquare) => number): number => near.reduce((total, square) => total + of(square), 0)
    const hammers = sum((square) => square.hammers)
    const quality = cityQuality(hammers, w)
    sites.push({ cell, worth: incomeOf(sum((square) => square.trade), hammers, w) * 0.3 ** blocked * quality, blocked, quality })
  }
  return sites.sort((a, b) => b.worth - a.worth).slice(0, 12)
}

/** How good a tech is to have, with its level: what the computer picks its research by. */
export const techWorth = (tech: { readonly name: string; readonly level: number }, w: Weights): number =>
  w.techLevel * tech.level + (w.techs[tech.name] ?? 0)

/** A thing the computer could still do, or is on its way to, is worth less than having done it, or it would never do it. */
const PROMISED = 0.8
const GRANTED = 0.95

/**
 * How many squares with incense its cities have beside them. A token in hand does not count: the value of the techs that use incense would then drop
 * when the token is spent, and the computer would not spend it.
 */
function incenseSquares(state: GameState, player: Playerhand, map: MapKnowledge): number {
  const outskirts = cityFootprintsOf(state, player.color?.toLowerCase() ?? '').flatMap((city) => city.outskirts.map(cellKey))
  return new Set(outskirts.filter((key) => map.squares.get(key)?.incense === true)).size
}

/** The combat bonus Military Science adds the moment it is revealed, by turning Barracks and Shipyards into their upgrades. */
function upgradeBonus(state: GameState, player: Playerhand, techName: string): number {
  const tech = state.techs.find((candidate) => candidate.name === techName)
  if (techName !== 'Military Science' || tech === undefined) return 0
  const revealed = { ...player, techsChosen: [...player.techsChosen, { ...tech, hidden: false }] }
  const holding = { ...state, players: state.players.map((candidate) => (candidate.playerId === player.playerId ? revealed : candidate)) }
  return combatBonusOf(upgradeBuildingsOnReveal(holding, player.playerId, techName), revealed) - combatBonusOf(state, player)
}

/** What learning `tech` adds: the tech itself, its place on the advised path and the culture it makes of Incense. */
function gainOfTech(state: GameState, player: Playerhand, tech: { readonly name: string; readonly level: number }, incense: Incense, w: Weights): number {
  const after = [...player.techsChosen, tech]
  return w.tech + w.techRace * player.techsChosen.length + techWorth(tech, w) +
    techPathWorth(after, incense.sources > 0, w) - techPathWorth(player.techsChosen, incense.sources > 0, w) +
    incenseCultureWorth(after, incense, w) - incenseCultureWorth(player.techsChosen, incense, w) +
    w.combat * upgradeBonus(state, player, tech.name)
}

/** The best tech `trade` would buy now, in points. */
function researchPromise(state: GameState, player: Playerhand, trade: number, incense: Incense, w: Weights): number {
  const known = new Set(player.techsChosen.map((tech) => tech.name))
  const occupants = occupantsOf(player)
  const room = [1, 2, 3, 4, 5].map((level) => pyramidNoRoomReason(occupants, level) === undefined)
  // While saving, the level III tech one collection away is what the trade is for: spending it any other way loses that
  const saved = savedTrade(state, player)
  const porcelainTower = ownsActiveWonder(state, player.playerId, PORCELAIN_TOWER_ASSET_ID)
  let best = 0
  for (const tech of state.techs) {
    if (known.has(tech.name) || room[tech.level - 1] !== true) continue
    const cost = researchTradeCostOf(tech.level, player.civilization?.name, porcelainTower)
    const reach = tech.level === SAVED_FOR && saved !== undefined ? saved : trade
    // Trade is not worth saving for a tech that is to wait
    if (cost === null || cost > reach || waitsForIrrigation(state, player, tech)) continue
    best = Math.max(best, gainOfTech(state, player, tech, incense, w))
  }
  return PROMISED * best
}

/** The free techs still to be chosen, each worth nearly what the best it can be is: what gives one is worth doing for it. */
function grantsWorth(state: GameState, player: Playerhand, incense: Incense, w: Weights): number {
  if (!player.techGrants.some((grant) => grant.usedFor === undefined)) return 0
  return openGrants(state, player).reduce((sum, grant) => {
    const worths = grantedTechs(state, player, [grant]).map((tech) => gainOfTech(state, player, tech, incense, w))
    return sum + GRANTED * Math.max(0, ...worths)
  }, 0)
}

interface Force {
  readonly player: Playerhand
  /** The mean strength of a unit in the standing forces, and how many there are. */
  readonly mean: number
  readonly units: number
  readonly bonus: number
}

export function forceOf(state: GameState, player: Playerhand): Force {
  const units = player.items.filter(isUnit)
  // What an opponent holds is imagined unit by unit; their level is public
  const total = fightersOf(state, player, units).reduce((sum, unit) => sum + strengthOf(unit), 0)
  return { player, units: units.length, mean: units.length === 0 ? 0 : total / units.length, bonus: combatBonusOf(state, player) }
}

const brought = (force: Force, handSize: number): Brought => ({ units: Math.min(force.units, handSize) * force.mean, bonus: force.bonus })

export const broughtBy = (state: GameState, force: Force, armies: number): Brought => brought(force, battleHandSize(state, force.player, armies, false))

interface Figure {
  readonly piece: BoardPiece
  readonly cell: Cell
  readonly speed: number
  readonly stack: number
}

function figuresOf(state: GameState, player: Playerhand, kind: 'army' | 'scout', turnNumber: number): readonly Figure[] {
  const figures = state.board.pieces.flatMap((piece) => {
    if (piece.category !== 'figure' || figureKindOf(piece) !== kind || !figureBelongsTo(player, piece)) return []
    const cell = mapCellOf(state.board, piece)
    return cell === null ? [] : [{ piece, cell, speed: Math.max(1, loneSpeedOf(player as Parameters<typeof loneSpeedOf>[0], piece, turnNumber)) }]
  })
  return figures.map((figure) => ({ ...figure, stack: figures.filter((other) => cellKey(other.cell) === cellKey(figure.cell)).length }))
}

interface City {
  readonly cell: Cell
  readonly capital: boolean
  readonly walled: boolean
}

export function citiesOf(state: GameState, player: Playerhand): readonly City[] {
  const colour = player.color?.toLowerCase()
  return state.board.pieces.flatMap((piece) => {
    if (piece.category !== 'city' || colour === undefined || !piece.assetId.toLowerCase().includes(colour)) return []
    const cell = mapCellOf(state.board, piece)
    return cell === null ? [] : [{ cell, capital: isCapital(piece), walled: isWalled(piece) }]
  })
}

const defenceOf = (city: City): number => (city.capital ? 12 : 6) + (city.walled ? 4 : 0)

/** What the owner is expected to defend the city with. */
export function defendedBy(state: GameState, force: Force, city: City, handSize = battleHandSize(state, force.player, 1, true)): Brought {
  const { units, bonus } = brought(force, handSize)
  return { units, bonus: bonus + defenceOf(city) }
}

/** What the attacker's armies promise against the other side's cities and lone figures, by how near they are and their chance. */
function menaceOf(state: GameState, attacker: Force, defender: Force, w: Weights, turnNumber: number): number {
  const armies = figuresOf(state, attacker.player, 'army', turnNumber)
  if (armies.length === 0) return 0
  const cities = citiesOf(state, defender.player).map((city) => ({ ...city, defence: defendedBy(state, defender, city) }))
  let most = 0
  for (const army of armies) {
    const strength = broughtBy(state, attacker, army.stack)
    for (const city of cities) {
      const chance = winChance(strength, city.defence)
      const turns = steps(army.cell, city.cell) / army.speed
      most = Math.max(most, (city.capital ? 1 : 0.3) * chance * w.patience ** turns)
    }
  }
  return most
}

/**
 * How many squares it is from `from` to every square a figure can walk to: over land that is explored, not through the squares in
 * `closed`, which it can still walk up to and onto.
 */
function walk(map: MapKnowledge, from: Cell, water: WaterAllowed, closed: ReadonlySet<string>): ReadonlyMap<string, number> {
  const known = WALKS.get(map) ?? new Map<string, ReadonlyMap<string, number>>()
  WALKS.set(map, known)
  const question = `${cellKey(from)} ${water.cross} ${[...closed].join()}`
  const answer = known.get(question) ?? walkOut(map, from, water, closed)
  known.set(question, answer)
  return answer
}

/** The walks that were worked out already: most moves leave most figures where they were. */
const WALKS = new WeakMap<MapKnowledge, Map<string, ReadonlyMap<string, number>>>()

function walkOut(map: MapKnowledge, from: Cell, water: WaterAllowed, closed: ReadonlySet<string>): ReadonlyMap<string, number> {
  const reached = new Map<string, number>([[cellKey(from), 0]])
  const queue: Cell[] = [from]
  for (let index = 0; index < queue.length; index++) {
    const cell = queue[index] as Cell
    const distance = reached.get(cellKey(cell)) ?? 0
    if (distance > 0 && closed.has(cellKey(cell))) continue
    for (const [dc = 0, dr = 0] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
      const next = { column: cell.column + dc, row: cell.row + dr }
      const key = cellKey(next)
      const square = map.squares.get(key)
      if (square === undefined || reached.has(key) || (square.terrain === 'water' && !water.cross)) continue
      reached.set(key, distance + 1)
      queue.push(next)
    }
  }
  return reached
}

interface Goal {
  readonly cell: Cell
  readonly worth: number
  /** A place for a city: a player may only found so many. */
  readonly site?: true
}

/** What a square gives in one turn, whether a city lies beside it or a scout sends it. */
const squareIncome = (square: MapSquare | undefined, w: Weights): number => (square === undefined ? 0 : incomeOf(square.trade, square.hammers, w))

/**
 * What the figures are on their way to. Each figure has one goal and each goal one figure, the most valuable pair first. A
 * scout that gathers already has that income, so only what a goal is worth beyond it counts: it leaves its square for a new
 * city, and not for nothing.
 */
function promiseOf(state: GameState, force: Force, w: Weights, map: MapKnowledge, turnNumber: number, turnsLeft: number): number {
  const { board } = state
  const { player } = force
  const water = cardWaterRulesOf(player)
  const fresh = freshness(turnsLeft)
  const frontier: readonly Goal[] = map.frontier.map((cell) => ({ cell, worth: w.explore * fresh }))
  const huts: Goal[] = []
  const villages: { readonly cell: Cell; readonly person: number }[] = []
  const tokens = new Set<string>()
  const persons = greatPersonTokens(state, player.playerId)
  for (const piece of board.pieces) {
    const hut = piece.assetId === 'resources/hut' || piece.category === 'relic'
    if (!hut && piece.assetId !== 'resources/village') continue
    const cell = mapCellOf(board, piece)
    if (cell === null) continue
    tokens.add(cellKey(cell))
    if (hut) huts.push({ cell, worth: w.hut })
    else villages.push({ cell, person: persons.has(piece.id) ? w.greatPerson : 0 })
  }

  const plans: { readonly figure: string; readonly goal: string; readonly site: boolean; readonly gain: number }[] = []
  const consider = (figure: Figure, goals: readonly Goal[], has: number): void => {
    const distances = walk(map, figure.cell, water, tokens)
    for (const goal of goals) {
      const distance = distances.get(cellKey(goal.cell))
      // Water a figure may only cross, such as with Navigation, is a way somewhere and never the goal
      if (distance === undefined || (!water.end && map.squares.get(cellKey(goal.cell))?.terrain === 'water')) continue
      const gain = PROMISED * goal.worth * w.patience ** (distance / figure.speed) - has
      if (gain > 0) plans.push({ figure: figure.piece.id, goal: cellKey(goal.cell), site: goal.site === true, gain })
    }
  }
  for (const army of figuresOf(state, player, 'army', turnNumber)) {
    const chance = winChance(broughtBy(state, force, army.stack), BARBARIANS, true)
    const lost = (1 - chance) * (w.army + 2 * w.unit * force.mean)
    consider(army, [...huts, ...frontier, ...villages.map(({ cell, person }) => ({ cell, worth: chance * (w.village + person) - lost }))], 0)
  }
  const cities = citiesOf(state, player)
  let open = plannedCityLimit(state, player) - cities.length
  const scouts = figuresOf(state, player, 'scout', turnNumber)
  if (scouts.length > 0) {
    const sites: readonly Goal[] =
      open > 0
        ? citySites(board, map, w).map(({ cell, worth, quality }) => ({ cell, worth: w.site * (worth * turnsLeft + w.city * quality * fresh), site: true }))
        : []
    const gathers: readonly Goal[] = [...map.squares.values()]
      .filter(({ cell }) => cities.every((city) => gap(city.cell, cell) > 1))
      .map((square) => ({ cell: square.cell, worth: w.gather * squareIncome(square, w) * turnsLeft }))
    const sent = new Map(scoutDestinationsOf(state, player).map((sending) => [sending.scoutPieceId, sending]))
    for (const scout of scouts) {
      const square = sent.get(scout.piece.id)
      const has = square === undefined ? 0 : squareIncome(map.squares.get(cellKey(square)), w) * turnsLeft
      consider(scout, [...sites, ...gathers, ...frontier], has)
    }
  }

  let promise = 0
  const busy = new Set<string>()
  const taken = new Set<string>()
  for (const plan of plans.sort((x, y) => y.gain - x.gain)) {
    if (busy.has(plan.figure) || taken.has(plan.goal) || (plan.site && open <= 0)) continue
    if (plan.site) open--
    busy.add(plan.figure)
    taken.add(plan.goal)
    promise += plan.gain
  }
  return promise
}

/** New land and new cities are worth less when the game is about to end. */
const freshness = (turnsLeft: number): number => Math.min(1, turnsLeft / 6)

/** What a player's cities and scouts bring in, and the coins, of which some are printed on the map. */
interface Economy {
  readonly trade: number
  readonly hammers: readonly number[]
  readonly coins: number
  /** The culture of the best city to devote to the arts. */
  readonly devoted: number
}

function readEconomy(state: GameState, player: Playerhand): Economy {
  const cities = cityProductionsOf(state, player)
  const footprints = cityFootprintsOf(state, player.color?.toLowerCase() ?? '')
  return {
    trade: cities.reduce((sum, city) => sum + city.trade.outskirts, 0),
    hammers: cities.map((city) => city.estimate),
    coins: totalCoins(coinSourcesOf(state, player)),
    devoted: footprints.reduce((best, city) => Math.max(best, cityGatheringOf(state, player, city).devote.culture), 0),
  }
}

/** The economies that were read already, by the actions taken, the player and then everything on the map that has a say in them. */
const ECONOMIES = new WeakMap<GameState['assistedActions'], WeakMap<Playerhand, Map<string, Economy>>>()

/**
 * The economy of a player, read once for each map that differs in something it depends on. Most moves the computer considers move
 * a figure that stands in nobody's way, and leave both economies as they were.
 */
function economyOf(state: GameState, player: Playerhand): Economy {
  const { board } = state
  const near = new Set<string>()
  for (const footprint of cityFootprintsOf(state, player.color?.toLowerCase() ?? '')) {
    for (const cell of [...footprint.centers, ...footprint.outskirts]) near.add(cellKey(cell))
  }
  for (const piece of board.pieces) {
    const cell = piece.category === 'citystate' ? mapCellOf(board, piece) : null
    if (cell !== null) near.add(cellKey(cell))
  }
  // An enemy on the square of a scout can take what it brings in
  for (const piece of board.pieces) {
    const cell = piece.category === 'figure' && gathersForCity(player, piece) ? mapCellOf(board, piece) : null
    if (cell !== null) near.add(cellKey(cell))
  }
  let question = `${turnStatus(state).currentTurn}`
  for (const piece of board.pieces) {
    if (piece.category === 'figure') {
      const cell = mapCellOf(board, piece)
      if (cell === null || !near.has(cellKey(cell))) continue
    }
    question += `|${piece.id},${piece.assetId},${piece.x},${piece.y},${piece.rotation},${piece.ownerId ?? ''},${piece.coinTokens ?? ''},${piece.productionOverride ?? ''}`
  }
  const players = ECONOMIES.get(state.assistedActions) ?? new WeakMap<Playerhand, Map<string, Economy>>()
  ECONOMIES.set(state.assistedActions, players)
  const known = players.get(player) ?? new Map<string, Economy>()
  players.set(player, known)
  const economy = known.get(question) ?? readEconomy(state, player)
  known.set(question, economy)
  return economy
}

/** The chance that the strongest opponent wins a battle against one of this player's armies. */
function chanceOfLosing(state: GameState, player: Playerhand): number {
  const mine = brought(forceOf(state, player), 3)
  return Math.max(0, ...state.players.filter((rival) => rival.playerId !== player.playerId).map((rival) => winChance(brought(forceOf(state, rival), 3), mine)))
}

/** What each point of a building within reach of a held Sabotage is worth. */
const IN_REACH = 0.3

/** What a player has, without looking at the other side. */
function standingOf(state: GameState, player: Playerhand, w: Weights, map: MapKnowledge, own: boolean, races: Races = new Map()): number {
  const status = turnStatus(state)
  const turnsLeft = Math.max(1, w.horizon - status.currentTurn)
  const economy = economyOf(state, player)
  const { coins } = economy
  const culture = cultureMarkerOf(state, player)?.step ?? 0
  const techs = player.techsChosen.length

  const incense: Incense = { sources: own ? incenseSquares(state, player, map) : 0, feudalism: player.government === 'Feudalism', turnsLeft }
  const counted = own ? cultureStepsWorth(culture, player.techsChosen.some((tech) => tech.level >= 3), w) : culture
  const safety = own ? coinSafety(chanceOfLosing(state, player), w) : 1

  let points = coins * (w.coin + (safety * w.coinRace * coins) / 2)
  points += counted * (w.step + (w.stepRace * counted) / 2)
  points += techs * (w.tech + (w.techRace * techs) / 2)
  for (const tech of player.techsChosen) points += techWorth(tech, w)
  points += w.culture * player.stats.culture
  // A weights file saved before this number existed valued no resource
  points += (w.resource ?? 0) * RESOURCE_KINDS.filter((kind) => findResourceToken(state, player.playerId, resourceName(kind))?.kind === 'piece').length

  // Income: trade past what the dearest tech costs is worth little, and so is production past the dearest thing to build
  const tradeIncome = economy.trade
  points += turnsLeft * w.tradeIncome * (Math.min(tradeIncome, 26) + 0.25 * Math.max(0, tradeIncome - 26))
  for (const hammers of economy.hammers) points += turnsLeft * w.production * (Math.min(hammers, 15) + 0.25 * Math.max(0, hammers - 15))
  const cityCount = citiesWorth(state, player, map, w)
  points += cityCount * w.city * freshness(turnsLeft)
  if (own) points += grantsWorth(state, player, incense, w)
  if (own) {
    points += openingWorth(status.currentTurn, tradeIncome, player.socialPolicies.map((policy) => policy.name), w)
    points += earlyCityWorth(status.currentTurn, cityCount, w)
    points += techPathWorth(player.techsChosen, incense.sources > 0, w)
    points += incenseCultureWorth(player.techsChosen, incense, w)
  }
  if (own) points += (map.squares.size / 16) * w.explore * freshness(turnsLeft)
  if (own) points += turnsLeft * w.cultureIncome * economy.devoted

  const phase = status.players.find((candidate) => candidate.playerId === player.playerId)?.phase ?? null
  const ceiling = tradeCeilingOf(player.civilization?.name)
  const researched = player.techsChosen.some((tech) => player.researchTurns[tech.name] === status.currentTurn)
  if (own && !researched) {
    const trade = Math.min(ceiling, player.stats.trade + (phase === 'SOT' ? tradeIncome : 0))
    const promise = researchPromise(state, player, trade, incense, w)
    points += promise
    // Research sets the trade to the number of coins, so what is left over is lost; without research it is kept
    points += (promise > 0 ? w.spareTrade : w.trade) * trade
  }
  for (const policy of player.socialPolicies) points += w.policies[policy.name] ?? 0
  points += w.governments[player.government] ?? 0

  const force = forceOf(state, player)
  const useful = Math.min(force.units, 6) + 0.3 * Math.max(0, force.units - 6)
  // Somebody racing to a victory is to be fought: what fights is worth more then
  const arming = 1 + (own ? (w.arm ?? 0) * Math.max(0, ...races.values()) : 0)
  // A marker on the Military-Industrial Complex counts before the second one makes it work, or it would never be begun
  const halfway = own && player.stats.mic % 2 === 1 && player.stats.mic < MIC_FULL ? MIC_BONUS_PER_MARKER : 0
  points += arming * (w.unit * useful * force.mean + w.combat * (force.bonus + halfway))
  // Endowment for the Arts makes culture cheaper, which nothing here would see before it is paid
  if (own) points += (w.arts ?? 0) * Math.min(player.stats.efta, EFTA_FULL) * (1 + culture / CULTURE_VICTORY_STEP)

  const armies = figuresOf(state, player, 'army', status.currentTurn).length
  const scouts = figuresOf(state, player, 'scout', status.currentTurn).length
  points += w.army * (Math.min(armies, 2) + 0.5 * Math.max(0, Math.min(armies, 6) - 2)) + w.scout * Math.min(scouts, 2)

  for (const item of player.items) {
    if (item.kind === 'hut') points += w.hut
    else if (item.kind === 'village') points += w.village
    else if (item.kind === 'greatperson') points += w.greatPerson * (item.hidden ? 0.8 : 1)
    else if (item.kind === 'cultureI' || item.kind === 'cultureII' || item.kind === 'cultureIII') points += w.card
    else if (item.kind === 'wonder') points += w.wonder
  }
  if (own) points += promiseOf(state, force, w, map, status.currentTurn, turnsLeft)
  // A building it could sabotage from where it ends its movement, when it moves last. Getting away again is the reply's risk
  if (own) points += IN_REACH * strikeAwaiting(state, player)
  return points
}

/** The coins and culture steps from which a player is on the way to winning, and the level of the techs that lead to Space Flight. */
const COINS_AHEAD = 6
const STEPS_AHEAD = 7
const LATE_TECH = 4

/**
 * How close a player is to one of the victories that can be seen coming, from 0 to 1, rising faster the nearer they are: the
 * coins, the culture track, or level 4 techs, which are the last step before Space Flight.
 */
export function nearnessToVictory(state: GameState, player: Playerhand): number {
  const coins = economyOf(state, player).coins
  const step = cultureMarkerOf(state, player)?.step ?? 0
  const late = player.techsChosen.filter((tech) => tech.level >= LATE_TECH).length
  const near = (at: number, end: number, from: number): number => Math.min(1, Math.max(0, at - (end - from)) / from) ** 2
  return Math.max(
    near(coins, COINS_FOR_ECONOMIC_VICTORY, COINS_AHEAD),
    near(step, CULTURE_VICTORY_STEP, STEPS_AHEAD),
    near(late, 3, 3),
  )
}

/** The culture steps and coins from which a player is racing to a victory, long before it is near. */
const RACING_FROM = 7

/** How far `player` is on the way to a culture or economic victory, from 0 to 1. */
export function raceOf(state: GameState, player: Playerhand): number {
  const way = (at: number, end: number): number => Math.min(1, Math.max(0, at - RACING_FROM) / (end - RACING_FROM))
  return Math.max(way(cultureMarkerOf(state, player)?.step ?? 0, CULTURE_VICTORY_STEP), way(economyOf(state, player).coins, COINS_FOR_ECONOMIC_VICTORY))
}

/** How far each player's rivals are on the way to a victory, by player id. */
export type Races = ReadonlyMap<string, number>

/**
 * The rivals' races in the position moves are weighed from. Read there once: read after each move, taking a rival's coin would
 * make the computer's own units worth less, and it would rather not.
 */
export const racesOf = (state: GameState, playerId: string): Races =>
  new Map(state.players.filter((rival) => rival.playerId !== playerId).map((rival) => [rival.playerId, raceOf(state, rival)]))

/** Every square a player's cities stand on: a metropolis covers two. */
const centresOf = (state: GameState, owner: Playerhand): ReadonlySet<string> => {
  const colour = owner.color?.toLowerCase() ?? ''
  return new Set(state.board.pieces
    .filter((piece) => piece.category === 'city' && colour !== '' && piece.assetId.toLowerCase().includes(colour))
    .flatMap((piece) => (cityCenterCells(state.board, piece) ?? []).map(cellKey)))
}

/**
 * What the attacker's armies promise against the defender's figures outside their cities, where beating them lets the winner
 * loot what a victory is paid with. Loot won from them this turn counts in full, taken or not: or killing would look like losing
 * the target, and an effect that uses the loot up would look worse than one that leaves some.
 */
function raidOn(state: GameState, attacker: Force, defender: Force, w: Weights, turnNumber: number): number {
  const won = (state.lootClaims ?? []).some(
    (claim) => claim.winnerId === attacker.player.playerId && claim.loserId === defender.player.playerId && !isLootSettled(state, claim),
  )
  if (won) return 1
  // Armies on one square fight as one
  const armies = [...new Map(figuresOf(state, attacker.player, 'army', turnNumber).map((army) => [cellKey(army.cell), army])).values()]
  const theirs = figuresOf(state, defender.player, 'army', turnNumber)
  const home = centresOf(state, defender.player)
  let most = 0
  for (const target of [...theirs, ...figuresOf(state, defender.player, 'scout', turnNumber)]) {
    if (home.has(cellKey(target.cell))) continue
    const guards = theirs.filter((army) => cellKey(army.cell) === cellKey(target.cell)).length
    for (const army of armies) {
      const chance = guards === 0 ? 1 : winChance(broughtBy(state, attacker, army.stack), broughtBy(state, defender, guards))
      most = Math.max(most, chance * w.patience ** (steps(army.cell, target.cell) / army.speed))
    }
  }
  return most
}

/** A player this few coins or culture steps short of winning can do it before anyone moves again. */
const COINS_IN_REACH = 2
const STEPS_IN_REACH = 2
const SPACE_FLIGHT_LEVEL = 5

/**
 * Whether `player` can be expected to win within their next turn: by the coins or the culture track, or by having room in
 * the pyramid and the trade for Space Flight.
 */
export function victoryInReach(state: GameState, player: Playerhand): boolean {
  const economy = economyOf(state, player)
  if (economy.coins >= COINS_FOR_ECONOMIC_VICTORY - COINS_IN_REACH) return true
  if ((cultureMarkerOf(state, player)?.step ?? 0) >= CULTURE_VICTORY_STEP - STEPS_IN_REACH) return true
  const cost = researchTradeCostOf(SPACE_FLIGHT_LEVEL, player.civilization?.name)
  const occupants = player.techsChosen as Parameters<typeof pyramidNoRoomReason>[0]
  return cost !== null && pyramidNoRoomReason(occupants, SPACE_FLIGHT_LEVEL) === undefined && player.stats.trade + economy.trade >= cost
}

/**
 * How many times `rival` moves its figures before `playerId` can move theirs again: once if it has not finished Movement this
 * turn, and once if it goes before them in the next one (the start player passes clockwise).
 */
export function movesBeforeReply(state: GameState, playerId: string, rival: Playerhand): number {
  const { currentTurn, players } = turnStatus(state)
  const phase = players.find((status) => status.playerId === rival.playerId)?.phase
  const thisTurn = phase !== null && phase !== 'RESEARCH' ? 1 : 0
  const seats = bySeat(state.players)
  const starter = turnOrderOf(state)[0]
  const next = starter === undefined ? undefined : seatAfter(seats, starter.playernumber)
  const order = turnOrderOf(state, next?.playernumber).map((player) => player.playerId)
  return currentTurn > 0 && order.indexOf(rival.playerId) < order.indexOf(playerId) ? thisTurn + 1 : thisTurn
}

/** A capital likelier than not to fall is the game, not a city: its fear counts up to this many times more. */
const DOOMED = 3

/** A threat the computer still has a move to get out of counts this much of one it has none against. */
const AVOIDABLE = 0.5

/**
 * What the opponent may cost before the computer can move again (`movesBeforeReply`): a figure of the player's that an enemy
 * army can reach is at risk of it, a scout alone is simply lost, and so may a city be. With two moves their armies first
 * gather and then attack together, up to their stacking limit; with one, only those already on a square do.
 */
export function replyRisk(state: GameState, playerId: string, w: Weights): number {
  const player = findPlayer(state, playerId)
  if (player === undefined) return 0
  const turnNumber = turnStatus(state).currentTurn
  const force = forceOf(state, player)
  const cities = citiesOf(state, player)
  const safe = new Set(cities.map((city) => cellKey(city.cell)))
  const armies = figuresOf(state, player, 'army', turnNumber)
  const armiesOn = (cell: Cell): number => armies.filter((army) => cellKey(army.cell) === cellKey(cell)).length
  const mine = [
    // Who fights for a figure: the armies on its square. A scout without one has nobody, however many scouts stand there
    ...armies.map((figure) => ({ figure, army: true, fighting: figure.stack })),
    ...figuresOf(state, player, 'scout', turnNumber).map((figure) => ({ figure, army: false, fighting: armiesOn(figure.cell) })),
  ].filter(({ figure }) => !safe.has(cellKey(figure.cell)))

  let risk = 0
  for (const rival of state.players) {
    if (rival.playerId === playerId) continue
    const theirs = forceOf(state, rival)
    const attackers = figuresOf(state, rival, 'army', turnNumber + 1)
    const moves = movesBeforeReply(state, playerId, rival)
    const weight = moves === 0 ? AVOIDABLE : 1
    const limit = stackingLimitOf(state, rival)
    /** What they can bring to `cell`, or `null` when none of their armies gets there in time. */
    const attackOn = (cell: Cell): Brought | null => {
      const there = attackers.filter((attacker) => steps(attacker.cell, cell) <= attacker.speed * Math.max(1, moves))
      if (there.length === 0) return null
      const together = moves >= 2 ? Math.min(limit, there.length) : Math.max(...there.map((attacker) => attacker.stack))
      return broughtBy(state, theirs, together)
    }
    for (const { figure, army, fighting } of mine) {
      const attack = attackOn(figure.cell)
      if (attack === null) continue
      const chance = fighting > 0 ? winChance(attack, broughtBy(state, force, fighting)) : 1
      risk += weight * chance * (army ? w.army + 2 * w.unit * force.mean : w.scout)
    }
    let worst = 0
    for (const city of cities) {
      const attack = attackOn(city.cell)
      if (attack === null) continue
      const handSize = battleHandSize(state, player, armiesOn(city.cell), true)
      const chance = winChance(attack, defendedBy(state, force, city, handSize))
      worst = Math.max(worst, city.capital ? chance * (1 + DOOMED * Math.max(0, 2 * chance - 1)) : 0.3 * chance)
    }
    risk += weight * w.fear * worst
  }
  return risk
}

/** An attack likely enough to be worth taking the first move for. */
const WORTH_ATTACKING = 0.6

/**
 * Whether being first in this turn's Movement would let the player strike, or get away, before a rival who now goes before it:
 * one of its armies reaches a figure or city it would likely beat, or a rival army that would likely beat it reaches one of its
 * figures (human 2026-12-31: Khalid ibn al-Walid to attack first or retreat first).
 */
export function gainsFromMovingFirst(state: GameState, playerId: string, map: MapKnowledge): boolean {
  const player = findPlayer(state, playerId)
  if (player === undefined) return false
  const { currentTurn, players } = turnStatus(state)
  const order = turnOrderOf(state).map((seated) => seated.playerId)
  const ahead = state.players.filter((rival) => {
    const phase = players.find((status) => status.playerId === rival.playerId)?.phase
    return order.indexOf(rival.playerId) < order.indexOf(playerId) && phase !== null && phase !== 'RESEARCH'
  })
  const force = forceOf(state, player)
  const armies = figuresOf(state, player, 'army', currentTurn)
  const scouts = figuresOf(state, player, 'scout', currentTurn)
  // A figure in its own city is defended with it, and is attacked only as the city
  const home = centresOf(state, player)
  const tokens = new Set(state.board.pieces.flatMap((piece) => {
    const cell = piece.assetId === 'resources/hut' || piece.assetId === 'resources/village' ? mapCellOf(state.board, piece) : null
    return cell === null ? [] : [cellKey(cell)]
  }))
  const reaches = (owner: Playerhand, figure: Figure, cell: Cell): boolean =>
    (walk(map, figure.cell, cardWaterRulesOf(owner), tokens).get(cellKey(cell)) ?? Infinity) <= figure.speed
  const on = (figures: readonly Figure[], cell: Cell): number => figures.filter((figure) => cellKey(figure.cell) === cellKey(cell)).length
  return ahead.some((rival) => {
    const theirs = forceOf(state, rival)
    const theirArmies = figuresOf(state, rival, 'army', currentTurn)
    const theirHome = centresOf(state, rival)
    const open = (figure: Figure): boolean => !theirHome.has(cellKey(figure.cell))
    const strikes = armies.some((army) => {
      const within = (cell: Cell): boolean => reaches(player, army, cell)
      const mine = broughtBy(state, force, army.stack)
      return (
        figuresOf(state, rival, 'scout', currentTurn).some((scout) => open(scout) && within(scout.cell) && on(theirArmies, scout.cell) === 0) ||
        theirArmies.some((other) => open(other) && within(other.cell) && winChance(mine, broughtBy(state, theirs, other.stack)) >= WORTH_ATTACKING) ||
        citiesOf(state, rival).some((city) =>
          within(city.cell) && winChance(mine, defendedBy(state, theirs, city, battleHandSize(state, rival, on(theirArmies, city.cell), true))) >= WORTH_ATTACKING)
      )
    })
    if (strikes) return true
    return [...armies, ...scouts].filter((figure) => !home.has(cellKey(figure.cell))).some((figure) => {
      const fighting = on(armies, figure.cell)
      return theirArmies.some((attacker) =>
        reaches(rival, attacker, figure.cell) &&
        (fighting === 0 || winChance(broughtBy(state, theirs, attacker.stack), broughtBy(state, force, fighting)) >= 0.5))
    })
  })
}

const LAST_CHANCE = 3
/** A victory that is decided when the turn is over: beyond anything a position is worth, and more with a higher score. */
const VICTORY_REACHED = 100_000
const PER_SCORE = 100

/** The position as `playerId` sees it: their standing, the dangers between the two, and part of the opponent's standing against it. */
export function evaluate(state: GameState, playerId: string, w: Weights, map: MapKnowledge, races = racesOf(state, playerId)): number {
  const player = findPlayer(state, playerId)
  if (player === undefined) return 0
  const turnNumber = turnStatus(state).currentTurn
  let points = standingOf(state, player, w, map, true, races)
  const decided = (seat: Playerhand): number =>
    state.vsComputer === true && hasVictory(state, seat) ? VICTORY_REACHED + PER_SCORE * victoryScore(state, seat) : 0
  points += decided(player)
  const force = forceOf(state, player)
  for (const rival of state.players) {
    if (rival.playerId === playerId) continue
    const theirs = forceOf(state, rival)
    // One who is about to win is to be held back: by their coins and culture, and above all by taking their capital
    const nearness = nearnessToVictory(state, rival)
    points -= w.rival * standingOf(state, rival, w, map, false)
    points -= w.threat * nearness
    points -= decided(rival)
    // A wonder they hold works for them: taking it out of the game is worth something in itself
    points -= w.wonder * obsoletableWondersOf(state.board, [rival], ['Ancient', 'Medieval', 'Modern']).length
    // Where the next turn may be the last one, whatever can reach them is what there is left to do
    const urgency = decided(rival) > 0 || victoryInReach(state, rival) ? LAST_CHANCE : 0
    points += w.conquest * (1 + nearness + urgency) * menaceOf(state, force, theirs, w, turnNumber)
    // Worth it against anyone, for the units it costs them, and most against one racing to a victory, for the loot
    const hunt = (w.attrit ?? 0) + (w.raid ?? 0) * (races.get(rival.playerId) ?? 0)
    if (hunt > 0) points += hunt * w.conquest * raidOn(state, force, theirs, w, turnNumber)
    points -= guardedFear(cultureMarkerOf(state, player)?.step ?? 0, w) * menaceOf(state, theirs, force, w, turnNumber)
  }
  points += battleWorth(state, playerId, w)
  return points
}

/** What each side is expected to bring to the battle `playerId` has just started, or `null` when it started none. */
function battleStrengths(state: GameState, playerId: string): {
  readonly mine: Brought
  readonly theirs: Brought
  readonly stack: number
  /** The city under attack; `null` for a village or a figure outside a city. */
  readonly attacked: City | null
} | null {
  const { battle } = state
  const player = findPlayer(state, playerId)
  if (player === undefined || battle === null || battle.attacker.playerId !== playerId || battle.attacker.kind !== 'player') return null
  // An army built or put onto theirs has not moved, so it is named by the battle's record and not by a locked move
  const putThere = state.startedBattles?.find((started) => started.battleId === battle.id)?.moverId
  const army = state.board.pieces.find((piece) => piece.category === 'figure' && figureBelongsTo(player, piece) && (piece.movement?.locked ?? false)) ??
    state.board.pieces.find((piece) => piece.id === putThere)
  const armies = figuresOf(state, player, 'army', 0)
  const stack = army === undefined ? 1 : armies.find(({ piece }) => piece.id === army.id)?.stack ?? 1
  const mine = brought(forceOf(state, player), battleHandSizeNow(state, battle, playerId))
  if (battle.defender.kind === 'barbarians') return { mine, theirs: BARBARIANS, stack, attacked: null }
  const rival = findPlayer(state, battle.defender.playerId)
  if (rival === undefined) return null
  const attacked = citiesOf(state, rival).find((city) => armies.some(({ cell }) => cellKey(cell) === cellKey(city.cell))) ?? null
  const force = forceOf(state, rival)
  const handSize = battleHandSizeNow(state, battle, rival.playerId)
  return { mine, theirs: attacked === null ? brought(force, handSize) : defendedBy(state, force, attacked, handSize), stack, attacked }
}

/** The village pieces the player has seen a Great Person under (its Zheng He). */
const greatPersonTokens = (state: GameState, playerId: string): ReadonlySet<string> =>
  new Set(tokensSeen(state, playerId).filter(({ item }) => autoVillageOf(item) === 'greatperson').map(({ pieceId }) => pieceId))

/** Whether the village the player is fighting for is one of those. */
function fightsForPerson(state: GameState, playerId: string): boolean {
  const persons = greatPersonTokens(state, playerId)
  const player = findPlayer(state, playerId)
  if (player === undefined || persons.size === 0) return false
  const cellsOf = (pieces: readonly BoardPiece[]): readonly string[] => pieces.flatMap((piece) => {
    const cell = mapCellOf(state.board, piece)
    return cell === null ? [] : [cellKey(cell)]
  })
  // Any of its armies held by a fight: one stopped earlier in the turn is held too
  const held = new Set(cellsOf(state.board.pieces.filter(
    (piece) => piece.category === 'figure' && figureBelongsTo(player, piece) && (piece.movement?.locked ?? false))))
  return cellsOf(state.board.pieces.filter((piece) => persons.has(piece.id))).some((cell) => held.has(cell))
}

/** What a battle the computer has just started is expected to bring. */
function battleWorth(state: GameState, playerId: string, w: Weights): number {
  const player = findPlayer(state, playerId)
  const strengths = battleStrengths(state, playerId)
  if (player === undefined || strengths === null) return 0
  const { mine, theirs, stack, attacked } = strengths
  const barbarians = state.battle?.defender.kind === 'barbarians'
  const chance = winChance(mine, theirs, barbarians)
  const lossOfUnits = 2 * w.unit * forceOf(state, player).mean
  if (barbarians) {
    return chance * (w.village + (fightsForPerson(state, playerId) ? w.greatPerson : 0)) - (1 - chance) * (w.army * stack + lossOfUnits) - lossOfUnits / 4
  }
  const prize = attacked === null ? w.army + 8 : attacked.capital ? 1000 : w.city * 2 + 12
  return chance * prize - (1 - chance) * (w.army * stack + lossOfUnits + 8)
}
