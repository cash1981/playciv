/**
 * The cards aimed at something on the board (issue #195). Which square, figure or building each is for is decided by rule and not
 * weighed, after the game owner's advice of 2026-12-31. A card is kept until a target is worth it.
 */

import { cityFootprintsOf, mapCellOf } from '../blockade.js'
import type { Cell } from '../blockade.js'
import { isMapCell, mapTop } from '../board.js'
import type { BoardPiece } from '../board.js'
import { unbuiltArmies } from '../assisted-abilities.js'
import { NIGHTINGALE, playerSideOf } from '../battle-cards.js'
import { playableCardsOf } from '../assisted-cards.js'
import { cardMoveSources } from '../card-movement.js'
import { findResourceToken } from '../assisted-resources.js'
import type { PlayCardPayload } from '../assisted-core.js'
import type { PlayableCard } from '../card-timing.js'
import { cityLimitOf, foundCityCheck } from '../city-founding.js'
import { cultureCardsHeld, cultureHandSizeOf } from '../culture-hand.js'
import { figureKindOf } from '../disband.js'
import { figureBelongsTo, figuresAt, travelSpeedOf } from '../movement.js'
import { findPlayer } from '../state.js'
import type { GameState, Playerhand } from '../state.js'
import { pyramidNoRoomReason } from '../tech-pyramid.js'
import { disasterAt, terrainAt } from '../terrain.js'
import type { Terrain } from '../terrain.js'
import { squareIconsOfCell } from '../tile-icons.js'
import { turnStatus } from '../turn.js'
import { openPhaseOf } from '../sot.js'
import { printedTechLevel } from '../civ-starting-tech.js'
import { TECH_EXCHANGE_CARDS, exchangeableTechs } from '../culture-tech-exchange.js'
import { ZHENG_HE_NAME, mapTokensOf } from '../zheng-he.js'
import { WORTH_SAVING, winChance } from './battle.js'
import { buildingWorth } from './building-worth.js'
import { broughtBy, citiesOf, citySites, forceOf, gainsFromMovingFirst, readMap, techWorth } from './evaluate.js'
import { imagine } from './imagine.js'
import { publicSeed } from './seed.js'
import { DEFAULT_WEIGHTS } from './weights.js'
import type { MapKnowledge } from './evaluate.js'
import { applyComputerMove } from './moves.js'
import type { ComputerMove } from './moves.js'
import type { Weights } from './weights.js'

interface Strike {
  readonly move: ComputerMove
  readonly value: number
}

interface Table {
  readonly state: GameState
  readonly player: Playerhand
  readonly rivals: readonly Playerhand[]
  readonly turnNumber: number
  readonly map: MapKnowledge
  readonly w: Weights
  /** The culture hand is full: a lesser target will do, or the next card drawn pushes one out. */
  readonly crowded: boolean
}

/** What a target has to be worth for the card to be played on it, and what will do when the hand is full. */
const WANTED = { defection: 6, group: 7, disaster: 2, sabotage: 5, horde: 4 } as const
const CROWDED = 0.5
const wanted = (table: Table, kind: keyof typeof WANTED): number => WANTED[kind] * (table.crowded ? CROWDED : 1)

const cellKey = (cell: Cell): string => `${cell.column}:${cell.row}`
const steps = (a: Cell, b: Cell): number => Math.abs(a.column - b.column) + Math.abs(a.row - b.row)
const gap = (a: Cell, b: Cell): number => Math.max(Math.abs(a.column - b.column), Math.abs(a.row - b.row))

const play = (card: PlayableCard, value: number, targets: readonly string[], more: Omit<PlayCardPayload, 'itemId' | 'targets'>): Strike => ({
  value,
  move: { kind: 'action', action: 'playCard', payload: { itemId: card.itemId, targets, ...more } },
})

const figureCells = (state: GameState, player: Playerhand): readonly Cell[] =>
  state.board.pieces.flatMap((piece) => {
    if (piece.category !== 'figure' || !figureBelongsTo(player, piece)) return []
    const cell = mapCellOf(state.board, piece)
    return cell === null ? [] : [cell]
  })

/** How much a rival's figure is to be got rid of: a scout about to found a city most, then an army that can strike. */
function figureThreat(table: Table, owner: Playerhand, piece: BoardPiece, cell: Cell): number {
  const { state, player, map, w, turnNumber } = table
  if (figureKindOf(piece) === 'scout') {
    if (citiesOf(state, owner).length >= cityLimitOf(owner)) return 4
    if (foundCityCheck(state, owner, piece).ok) return 12
    return citySites(state.board, map, w).some((site) => steps(site.cell, cell) <= 3) ? 9 : 6
  }
  const speed = Math.max(1, travelSpeedOf(owner as Parameters<typeof travelSpeedOf>[0], piece, turnNumber))
  if (citiesOf(state, player).some((city) => steps(city.cell, cell) <= speed + 1)) return 9
  return figureCells(state, player).some((mine) => steps(mine, cell) <= speed) ? 7 : 4
}

/** Defection, Mass Defection and Wholesale Defection: the figure that stops an attack or a new city. */
function defection(table: Table, card: PlayableCard): readonly Strike[] {
  const found = card.defection
  if (found == null) return []
  return found.squares.flatMap((square): readonly Strike[] =>
    table.rivals.flatMap((rival): readonly Strike[] => {
      const there = square.figures.filter((figure) => figure.ownerId === rival.playerId && figure.passed !== true)
      const threats = there
        .flatMap((figure) => {
          const piece = table.state.board.pieces.find((candidate) => candidate.id === figure.id)
          if (piece === undefined) return []
          const value = figure.kind === 'greatperson' ? 7 : figureThreat(table, rival, piece, square)
          return [{ id: figure.id, kind: figure.kind, value }]
        })
        .sort((a, b) => b.value - a.value)
      const figures = threats.filter((threat) => threat.kind === 'figure').slice(0, found.kills)
      const together = figures.reduce((sum, threat, index) => sum + (index === 0 ? threat.value : threat.value / 2), 0)
      const [person] = threats.filter((threat) => threat.kind === 'greatperson')
      const chosen = person !== undefined && person.value > together ? { ids: [person.id], value: person.value } : { ids: figures.map(({ id }) => id), value: together }
      if (chosen.ids.length === 0 || chosen.value < wanted(table, 'defection')) return []
      return [play(card, chosen.value, [rival.playerId], { defection: { column: square.column, row: square.row, pieceIds: chosen.ids } })]
    }),
  )
}

/** Disoriented, Lost and Out of Position: an army is sent away from what it threatens, a scout from where it would found a city. */
function scatter(table: Table, card: PlayableCard): readonly Strike[] {
  const { state, player, map, w, turnNumber } = table
  const allowance = card.name === 'Disoriented' ? 2 : card.name === 'Lost' ? 3 : 4
  const mine = [...citiesOf(state, player).map((city) => city.cell), ...figureCells(state, player)]
  const sites = citySites(state.board, map, w)
  const nearest = (cells: readonly Cell[], from: Cell): number => Math.min(20, ...cells.map((cell) => steps(cell, from)))
  return table.rivals.flatMap((rival) =>
    cardMoveSources(state.board, rival, turnNumber, 'group').flatMap((from): readonly Strike[] => {
      const figures = figuresAt(state.board, rival, from)
      const value = Math.max(0, ...figures.map((piece) => figureThreat(table, rival, piece, from)))
      if (value < wanted(table, 'group')) return []
      // What the figures are to be taken away from: a scout from the sites, an army from what is the computer's
      const scouting = figures.every((piece) => figureKindOf(piece) === 'scout')
      const away = scouting ? sites.map((site) => site.cell) : mine
      const now = nearest(away, from)
      const squares: Cell[] = []
      for (let dr = -allowance; dr <= allowance; dr++) {
        for (let dc = -(allowance - Math.abs(dr)); dc <= allowance - Math.abs(dr); dc++) {
          const to = { column: from.column + dc, row: from.row + dr }
          if ((dc !== 0 || dr !== 0) && isMapCell(state.board, to.column, to.row) && nearest(away, to) > now) squares.push(to)
        }
      }
      return squares
        .sort((a, b) => nearest(away, b) - nearest(away, a))
        .map((to) => play(card, value + (nearest(away, to) - now) / 10, [], { from, to }))
    }),
  )
}

const HAMMERS: Readonly<Record<Terrain, number>> = { forest: 2, mountain: 1, desert: 0, grassland: 0, water: 0 }

/**
 * What a disaster token takes from the city beside the square: a resource (Incense and Silk above all), a coin, culture and trade,
 * and by the new terrain the production, or with water the room to build.
 */
function lossOf(state: GameState, name: string, cell: Cell): number {
  const x = (cell.column + 0.5) * state.board.squareSize
  const y = mapTop(state.board) + (cell.row + 0.5) * state.board.squareSize
  const terrain = terrainAt(state.board, x, y)
  if (terrain === null || disasterAt(state.board, x, y) !== undefined) return 0
  const icons = squareIconsOfCell(state.board, cell)
  const resource = icons?.resource === 'incense' || icons?.resource === 'silk' ? 10 : icons?.resource !== undefined ? 6 : 0
  const printed = resource + 8 * (icons?.coin ?? 0) + 3 * (icons?.culture ?? 0) + Math.max(0, (icons?.trade ?? 0) - 1)
  const production = name === 'Deforestation' ? 2 * HAMMERS.forest : 1.5 * HAMMERS[terrain]
  return printed + production + (name === 'Flooding' && terrain !== 'water' ? 2 : 0)
}

/** Drought, Deforestation and Flooding: on the square of a rival's city that gives it the most. */
function disaster(table: Table, card: PlayableCard): readonly Strike[] {
  const { state, player, rivals } = table
  const outskirtsOf = (owner: Playerhand): ReadonlySet<string> =>
    new Set(cityFootprintsOf(state, owner.color?.toLowerCase() ?? '').flatMap((city) => city.outskirts.map(cellKey)))
  const own = outskirtsOf(player)
  const theirs = new Set(rivals.flatMap((rival) => [...outskirtsOf(rival)]))
  return (card.squares ?? []).flatMap((square): readonly Strike[] => {
    if (!theirs.has(cellKey(square)) || own.has(cellKey(square))) return []
    const value = lossOf(state, card.name, square)
    return value < wanted(table, 'disaster') ? [] : [play(card, value, [], { disasterSquare: { column: square.column, row: square.row } })]
  })
}

/** Sabotage, Catastrophe and Disaster: the military buildings and the big ones. */
function sabotage(table: Table, card: PlayableCard): readonly Strike[] {
  const found = card.sabotage
  if (found == null) return []
  const buildings = found.squares
    .flatMap((square) => square.buildings)
    .map((building) => ({ ...building, value: buildingWorth(table.state.board.pieces.find((piece) => piece.id === building.id)?.assetId) }))
    .sort((a, b) => b.value - a.value)
  const chosen = buildings.slice(0, found.destroys)
  const value = chosen.reduce((sum, building) => sum + building.value, 0)
  if (chosen.length === 0 || value < wanted(table, 'sabotage')) return []
  return [play(card, value, [...new Set(chosen.map((building) => building.ownerId))], { sabotage: { pieceIds: chosen.map(({ id }) => id) } })]
}

/** Roaming Horde: it is there to kill units, so the largest army, and a city only without one. A wall helps them too much. */
function horde(table: Table, card: PlayableCard): readonly Strike[] {
  const { state } = table
  return (card.horde?.squares ?? []).flatMap((square) =>
    square.targets.flatMap((target): readonly Strike[] => {
      const owner = findPlayer(state, target.ownerId)
      const armies = owner === undefined ? 0 : figuresAt(state.board, owner, square).filter((piece) => figureKindOf(piece) === 'army').length
      const value = target.kind === 'army' ? 5 + 3 * armies : target.walled === true ? 1 : 4
      return value < wanted(table, 'horde') ? [] : [play(card, value, [], { horde: { column: square.column, row: square.row, ownerId: target.ownerId, kind: target.kind } })]
    }),
  )
}

/** The chance from which a village placed beside an army of its own counts as easy to take. */
const EASY_VILLAGE = 0.75

/**
 * Barbarian Encampment: a village beside the site a rival's scout is heading for stops the city there. Otherwise one beside an
 * army that beats it easily, above all with Code of Laws, which pays a coin for the battle won.
 */
function encampment(table: Table, card: PlayableCard): readonly Strike[] {
  const { state, player, rivals, map, w, turnNumber } = table
  const squares = card.squares ?? []
  const scoutCells = (owner: Playerhand): readonly Cell[] =>
    state.board.pieces.flatMap((piece) => {
      const cell = piece.category === 'figure' && figureKindOf(piece) === 'scout' && figureBelongsTo(owner, piece) ? mapCellOf(state.board, piece) : null
      return cell === null ? [] : [cell]
    })
  const own = scoutCells(player)
  const sites = citySites(state.board, map, w).filter((site) => site.blocked === 0)
  const blocking = rivals
    .filter((rival) => citiesOf(state, rival).length < cityLimitOf(rival))
    .flatMap((rival) =>
      sites.flatMap((site): readonly Strike[] => {
        const theirs = Math.min(20, ...scoutCells(rival).map((cell) => steps(cell, site.cell)))
        // Not a site its own scout is as near to
        if (theirs > 4 || own.some((cell) => steps(cell, site.cell) <= theirs)) return []
        return squares
          .filter((square) => gap(square, site.cell) === 1)
          .map((square) => play(card, 9 + site.worth / 10 - theirs, [], { disasterSquare: { column: square.column, row: square.row } }))
      }),
    )
  if (blocking.length > 0) return blocking
  const force = forceOf(state, player)
  const paid = player.techsChosen.some((tech) => !tech.hidden && tech.name === 'Code of Laws')
  return state.board.pieces.flatMap((piece): readonly Strike[] => {
    if (piece.category !== 'figure' || figureKindOf(piece) !== 'army' || !figureBelongsTo(player, piece)) return []
    const army = mapCellOf(state.board, piece)
    if (army === null) return []
    const stack = figuresAt(state.board, player, army).filter((other) => figureKindOf(other) === 'army').length
    if (winChance(broughtBy(state, force, stack), { units: 12, bonus: 0 }, true) < EASY_VILLAGE) return []
    const speed = Math.max(1, travelSpeedOf(player as Parameters<typeof travelSpeedOf>[0], piece, turnNumber))
    return squares
      .filter((square) => steps(square, army) <= speed)
      .map((square) => play(card, (paid ? 8 : 5) - steps(square, army) / 2, [], { disasterSquare: { column: square.column, row: square.row } }))
  })
}

const highestRoom = (player: Playerhand): number => {
  const occupants = [...player.techsChosen, ...player.pyramidPlacements] as Parameters<typeof pyramidNoRoomReason>[0]
  return Math.max(0, ...[1, 2, 3, 4, 5].filter((level) => pyramidNoRoomReason(occupants, level) === undefined))
}

/** Nikola Tesla: played when moving a tech down opens a higher level of the pyramid. */
function tesla(table: Table, card: PlayableCard): readonly Strike[] {
  const { state, player } = table
  return (card.tesla ?? []).flatMap((choice): readonly Strike[] => {
    const strike = play(card, 8, [], { tech: choice.name })
    const applied = applyComputerMove(state, player.playerId, strike.move)
    const after = applied.ok ? findPlayer(applied.value, player.playerId) : undefined
    return after !== undefined && highestRoom(after) > highestRoom(player) ? [strike] : []
  })
}

/** Marie Curie: armed when Atomic Theory waits for a Uranium that is not there, with a resource that is. */
function curie(table: Table, card: PlayableCard): readonly Strike[] {
  const { state, player } = table
  if (player.curieSubstitute !== null) return []
  if (!player.techsChosen.some((tech) => !tech.hidden && tech.name === 'Atomic Theory')) return []
  if (findResourceToken(state, player.playerId, 'Uranium') !== undefined) return []
  return card.substituteResources
    .filter((resource) => findResourceToken(state, player.playerId, resource) !== undefined)
    .map((resource) => play(card, 5, [], { substitute: resource }))
}

/**
 * Migrants, Colonists and Immigrants in City Management: Military Tradition pays when an army is built, so with none left to build
 * it is switched for another policy (the owner's advice: Organized Religion first).
 */
function policySwitch(table: Table, card: PlayableCard): readonly Strike[] {
  const { state, player } = table
  const held = card.policySwitch?.held.find((policy) => policy.name === 'Military Tradition')
  if (held === undefined) return []
  if (unbuiltArmies(state, player) > 0) return []
  return ['Organized Religion', 'Expansionism', 'Natural Religion']
    .filter((name) => held.replacements.includes(name))
    .map((to, index) => play(card, 8 - index, [], { policySwitches: [{ from: held.name, to }] }))
}

/** Florence Nightingale after a battle the other side ended: what it cost is taken back if it was enough. */
function nightingale(table: Table, card: PlayableCard): readonly Strike[] {
  const { state, player } = table
  const battle = state.endedBattle?.battle
  if (battle === undefined) return []
  const side = playerSideOf(battle, player.playerId)
  const fallen = [...battle.arena, ...battle.departedUnits].filter((unit) => unit.side === side && unit.killed && unit.saved !== true).length
  return fallen < WORTH_SAVING ? [] : [play(card, fallen, [], {})]
}

type Rule = (table: Table, card: PlayableCard) => readonly Strike[]

/** Zheng He, as soon as every tile is open, so that all the huts and villages there will be are seen (human 2026-12-31). */
const lookUnder: Rule = (table, card) => {
  const { board } = table.state
  const open = table.map.squares.size === 16 * board.slots.length
  return open && mapTokensOf(board).length > 0 ? [play(card, 1, [], {})] : []
}

/** Khalid ibn al-Walid, in City Management (the last phase before Movement), when a rival goes first and being first matters. */
const goFirst: Rule = (table, card) =>
  openPhaseOf(table.state, table.player.playerId) === 'CM' && gainsFromMovingFirst(table.state, table.player.playerId, table.map)
    ? [play(card, 1, [], {})]
    : []

/**
 * Exchange of Ideas, Knowledge Shared and Think Tank, where both learn a tech: only when the best the computer can take is
 * better than the best the other could take from it. A rival past its Start of Turn cannot use its half this turn, so then the
 * card costs nothing. Played by rule, so before Rationalism adds a tech to what they can choose from (human 2026-12-31).
 */
const exchange: Rule = (table, card) => {
  const maxLevel = TECH_EXCHANGE_CARDS.get(card.name)
  if (maxLevel === undefined) return []
  const best = (names: readonly string[]): number =>
    Math.max(0, ...names.map((name) => techWorth({ name, level: printedTechLevel(name) ?? maxLevel }, table.w)))
  return table.rivals.flatMap((rival) => {
    const gain = best(exchangeableTechs(rival, table.player, maxLevel))
    const loss = openPhaseOf(table.state, rival.playerId) === 'SOT' ? best(exchangeableTechs(table.player, rival, maxLevel)) : 0
    return gain > loss ? [play(card, gain, [rival.playerId], {})] : []
  })
}

const RULES: ReadonlyMap<string, Rule> = new Map<string, Rule>([
  ['Defection', defection],
  ['Mass Defection', defection],
  ['Wholesale Defection', defection],
  ['Disoriented', scatter],
  ['Lost', scatter],
  ['Out of Position', scatter],
  ['Drought', disaster],
  ['Deforestation', disaster],
  ['Flooding', disaster],
  ['Sabotage', sabotage],
  ['Catastrophe', sabotage],
  ['Disaster', sabotage],
  ['Roaming Horde', horde],
  ['Barbarian Encampment', encampment],
  ['Nikola Tesla', tesla],
  ['Marie Curie', curie],
  [ZHENG_HE_NAME, lookUnder],
  ['Khalid ibn al-Walid', goFirst],
  ...[...TECH_EXCHANGE_CARDS.keys()].map((name): [string, Rule] => [name, exchange]),
  ['Migrants', policySwitch],
  ['Colonists', policySwitch],
  ['Immigrants', policySwitch],
  [NIGHTINGALE, nightingale],
])

/** The cards that work while it is not the computer's turn. The others belong to its own, though the game would take them now. */
const ANY_TIME: ReadonlySet<string> = new Set(['Defection', 'Mass Defection', 'Wholesale Defection', NIGHTINGALE])

const holds = (player: Playerhand, names: (name: string) => boolean): boolean => player.items.some((item) => 'name' in item && names(item.name))

/**
 * The card to play now on a target worth it, or `null`. It is given a guess of the game, never the real one: the
 * other side's hidden cards are not read.
 */
export function strikeMove(state: GameState, playerId: string, w: Weights, only?: ReadonlySet<string>): ComputerMove | null {
  const player = findPlayer(state, playerId)
  if (player === undefined || state.battle !== null || !holds(player, (name) => RULES.has(name))) return null
  const table: Table = {
    state,
    player,
    rivals: state.players.filter((candidate) => candidate.playerId !== playerId),
    turnNumber: turnStatus(state).currentTurn,
    map: readMap(state.board),
    w,
    crowded: cultureCardsHeld(player) >= cultureHandSizeOf(state, player),
  }
  const strikes = playableCardsOf(state, player)
    .filter((card) => card.status === 'ready' && !card.inEffect && (only === undefined || only.has(card.name)))
    .flatMap((card) => RULES.get(card.name)?.(table, card) ?? [])
    .sort((a, b) => b.value - a.value)
  return strikes.find(({ move }) => applyComputerMove(state, playerId, move).ok)?.move ?? null
}

/**
 * The card to play while it is not the computer's turn: a Defection in the other side's movement, or Florence Nightingale after a
 * battle. Guessed and weighed the same way for every caller, so that what says the computer has something to do and what does it
 * agree.
 */
export function outOfTurnStrike(state: GameState, playerId: string): ComputerMove | null {
  const player = findPlayer(state, playerId)
  // Cheap to ask before the game is guessed at
  if (player === undefined || !holds(player, (name) => ANY_TIME.has(name))) return null
  const move = strikeMove(imagine(state, playerId, publicSeed(state, playerId)), playerId, DEFAULT_WEIGHTS, ANY_TIME)
  // Tried on the game too, so that what only the guess allows is not asked for again and again
  return move !== null && applyComputerMove(state, playerId, move).ok ? move : null
}
