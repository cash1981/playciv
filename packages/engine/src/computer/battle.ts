/**
 * How the computer fights (issue #195): which unit to play on which front. The battle is copied into plain numbers and played
 * out from there, each side choosing its best reply, as far as the number of units left allows. The opponent's units come from
 * an imagined hand (`imagine.ts`), so the answer is averaged over several.
 */

import { TRUMPS, barbarianLevelBonus, sunTzuPass, unitTechBonus, zhukovWound } from '../actions/arena.js'
import { availableActionsFor, performAssistedAction } from '../assisted.js'
import { playableCardsOf } from '../assisted-cards.js'
import {
  BATTLE_CARDS, GUSTAVUS, JOAN_OF_ARC, LEONIDAS, NIGHTINGALE, ZHUKOV, battleCardBlock, healOwed, techWoundsOwed, zhukovOwed,
} from '../battle-cards.js'
import { gustavusForceOf } from '../gustavus.js'
import type { PlayableCard } from '../card-timing.js'
import { FREE_UNIT_CARDS } from '../culture-unit-cards.js'
import type { ArenaUnit, Battle, BattleSideId } from '../battle.js'
import { isUnit } from '../item.js'
import type { UnitItem } from '../item.js'
import { mapCellOf } from '../blockade.js'
import type { Cell } from '../blockade.js'
import { cityDefenceOf } from '../city-defence.js'
import { civilizationAttackBonus } from '../civ-strength.js'
import { coinSourcesOf, totalCoins } from '../coins.js'
import { figureKindOf } from '../disband.js'
import { HIMEJI_ASSET_ID, PENTAGON_ASSET_ID, ownsActiveWonder } from '../wonder-effects.js'
import { battleSquareOf } from '../loot-board.js'
import { figureBelongsTo } from '../movement.js'
import { battleSummaries, findPlayer } from '../state.js'
import type { GameState, Playerhand } from '../state.js'
import type { ComputerMove } from './moves.js'

/** One unit as the battle sees it. */
export interface Fighter {
  readonly id: string
  readonly kind: UnitItem['kind']
  readonly attack: number
  readonly health: number
  readonly untrumpable: boolean
}

/** One front: who stands there now. A killed unit is `null`, since it does not hold the front. */
interface Front {
  readonly mine: Fighter | null
  readonly theirs: Fighter | null
}

export interface Fight {
  readonly fronts: readonly Front[]
  readonly mine: readonly Fighter[]
  readonly theirs: readonly Fighter[]
  /** My combat bonus less theirs. */
  readonly bonus: number
  /** Whether a tie is mine: it is the defender's. */
  readonly tieWins: boolean
}

export const BASE_BATTLE_HAND = 3

export const strengthOf = (unit: Fighter): number => unit.attack + unit.health

/** The units as `placeUnitInArena` would stand them in the arena for `player`. */
export function fightersOf(state: GameState, player: Playerhand, units: readonly UnitItem[]): readonly Fighter[] {
  const himeji = ownsActiveWonder(state, player.playerId, HIMEJI_ASSET_ID) ? 1 : 0
  const untrumpable = ownsActiveWonder(state, player.playerId, PENTAGON_ASSET_ID)
  return units.map((unit) => {
    const level = unitTechBonus(player, unit)
    return {
      id: unit.id,
      kind: unit.kind,
      attack: unit.attack + level + civilizationAttackBonus(player, unit) + himeji,
      health: unit.health + level,
      untrumpable,
    }
  })
}

const barbarianFighter = (battle: Battle, unit: UnitItem): Fighter => {
  const level = barbarianLevelBonus(battle, unit)
  return { id: unit.id, kind: unit.kind, attack: unit.attack + level, health: unit.health + level, untrumpable: false }
}

const standing = (unit: ArenaUnit): Fighter => ({
  id: unit.id,
  kind: unit.unit.kind,
  attack: unit.attack,
  health: unit.health,
  untrumpable: unit.untrumpable === true,
})

/**
 * How many units a player draws for a battle (base rules p. 23): 3, 2 more for each friendly army beyond the first on the
 * square, 3 more to defend a city, 1 under Fundamentalism, and 1 for every 5 coins with Computers.
 */
export function battleHandSize(state: GameState, player: Playerhand, armies: number, defendsCity: boolean): number {
  const computers = player.techsChosen.some((tech) => !tech.hidden && tech.name === 'Computers')
  return (
    BASE_BATTLE_HAND +
    2 * Math.max(0, armies - 1) +
    (defendsCity ? 3 : 0) +
    (player.government === 'Fundamentalism' ? 1 : 0) +
    (computers ? Math.floor(totalCoins(coinSourcesOf(state, player)) / 5) : 0)
  )
}

/**
 * The armies of `player` that fight a village's barbarians: those on the village their last move went for, which the game keeps
 * as their pending conquest. A battle started by hand has none, and the smallest stack of theirs on a village is counted then,
 * so the hand is never larger than the fight allows.
 */
function armiesAtVillage(state: GameState, player: Playerhand, armiesOn: (square: Cell) => number): number {
  const { board } = state
  const moved = state.pendingConquests?.find((entry) => entry.playerId === player.playerId && entry.kind === 'village')
  const there = moved === undefined ? 0 : armiesOn(moved)
  if (there > 0) return there
  const stacks = board.pieces
    .filter((piece) => piece.assetId === 'resources/village')
    .map((piece) => mapCellOf(board, piece))
    .map((cell) => (cell === null ? 0 : armiesOn(cell)))
    .filter((armies) => armies > 0)
  return stacks.length === 0 ? 0 : Math.min(...stacks)
}

/** The hand size of `playerId` in the battle that is on: their armies are counted on the battle square. */
export function battleHandSizeNow(state: GameState, battle: Battle, playerId: string): number {
  const player = findPlayer(state, playerId)
  if (player === undefined) return BASE_BATTLE_HAND
  const { board } = state
  const armiesOn = (square: Cell): number => board.pieces.filter((piece) => {
    if (figureKindOf(piece) !== 'army' || !figureBelongsTo(player, piece)) return false
    const cell = mapCellOf(board, piece)
    return cell !== null && cell.column === square.column && cell.row === square.row
  }).length
  // A village has no side on the board, so the square is found from the move that started the fight
  const square = battleSquareOf(state, battle)?.cell
  const fighting = battle.attacker.playerId === playerId && battle.defender.kind === 'barbarians'
    ? armiesAtVillage(state, player, armiesOn)
    : square === undefined ? 0 : armiesOn(square)
  const armies = Math.max(1, fighting)
  const defends = battle.defender.kind === 'player' && battle.defender.playerId === playerId && cityDefenceOf(state, battle) !== null
  return battleHandSize(state, player, armies, defends)
}

/** One round between two facing units, as `faceOffDamage` in `actions/arena.ts`. */
function clash(a: Fighter, b: Fighter): readonly [Fighter | null, Fighter | null] {
  const hit = (unit: Fighter, damage: number): Fighter | null => (unit.health > damage ? { ...unit, health: unit.health - damage } : null)
  if (TRUMPS[a.kind] === b.kind && !b.untrumpable && a.attack >= b.health) return [a, null]
  if (TRUMPS[b.kind] === a.kind && !a.untrumpable && b.attack >= a.health) return [null, b]
  return [hit(a, b.attack), hit(b, a.attack)]
}

/** The same fight seen by the other side. */
const flipped = (fight: Fight): Fight => ({
  fronts: fight.fronts.map(({ mine, theirs }) => ({ mine: theirs, theirs: mine })),
  mine: fight.theirs,
  theirs: fight.mine,
  bonus: -fight.bonus,
  tieWins: !fight.tieWins,
})

interface Placement {
  readonly unit: Fighter
  /** An index into `fronts`, or its length for a new front. */
  readonly front: number
}

function placementsOf(fight: Fight): readonly Placement[] {
  const seen = new Set<string>()
  const placements: Placement[] = []
  for (const unit of fight.mine) {
    const type = `${unit.kind}${unit.attack}/${unit.health}`
    if (seen.has(type)) continue
    seen.add(type)
    fight.fronts.forEach((front, index) => {
      if (front.mine === null && front.theirs !== null) placements.push({ unit, front: index })
    })
    placements.push({ unit, front: fight.fronts.length })
  }
  return placements
}

function placed(fight: Fight, { unit, front }: Placement): Fight {
  const mine = fight.mine.filter((candidate) => candidate !== unit)
  const facing = fight.fronts[front]
  if (facing === undefined || facing.theirs === null) return { ...fight, mine, fronts: [...fight.fronts, { mine: unit, theirs: null }] }
  const [left, right] = clash(unit, facing.theirs)
  return { ...fight, mine, fronts: fight.fronts.map((candidate, index) => (index === front ? { mine: left, theirs: right } : candidate)) }
}

/** How far ahead the result is: health standing and what the units in hand are expected to add, less the same for them. */
function leadOf(fight: Fight): number {
  let lead = fight.bonus
  for (const { mine, theirs } of fight.fronts) lead += (mine?.health ?? 0) - (theirs?.health ?? 0)
  for (const unit of fight.mine) lead += strengthOf(unit) * 0.75
  for (const unit of fight.theirs) lead -= strengthOf(unit) * 0.75
  return lead
}

/** The worth of a lead: mostly whether it wins, a little how large it is. */
function worthOf(fight: Fight): number {
  const lead = leadOf(fight)
  if (fight.mine.length === 0 && fight.theirs.length === 0) return (lead > 0 || (lead === 0 && fight.tieWins) ? 100 : -100) + lead
  return 100 * Math.tanh((lead + (fight.tieWins ? 0.5 : -0.5)) / 6) + lead
}

function search(fight: Fight, depth: number, alpha: number, beta: number): number {
  if (depth === 0 || (fight.mine.length === 0 && fight.theirs.length === 0)) return worthOf(fight)
  if (fight.mine.length === 0) return -search(flipped(fight), depth, -beta, -alpha)
  let best = -Infinity
  for (const placement of placementsOf(fight)) {
    const value = -search(flipped(placed(fight, placement)), depth - 1, -beta, -Math.max(alpha, best))
    if (value > best) best = value
    if (best >= beta) break
  }
  return best
}

/** Deep enough to play small battles to the end, shallow enough to answer at once with a full hand on both sides. */
const depthFor = (fight: Fight): number => {
  const units = fight.mine.length + fight.theirs.length
  return units <= 5 ? units : units <= 8 ? 3 : 2
}

/** The mean worth of each placement over the imagined hands, best first. `fights` differ only in the opponent's hand. */
export function rankPlacements(fights: readonly Fight[], depth?: number): readonly { readonly unitId: string; readonly front: number; readonly worth: number }[] {
  const [first] = fights
  if (first === undefined) return []
  return placementsOf(first)
    .map((placement) => {
      const worth = fights.reduce((sum, fight) => {
        const unit = fight.mine.find((candidate) => candidate.id === placement.unit.id) ?? placement.unit
        const next = flipped(placed(fight, { unit, front: placement.front }))
        return sum - search(next, depth ?? depthFor(next), -Infinity, Infinity)
      }, 0)
      return { unitId: placement.unit.id, front: placement.front, worth: worth / fights.length }
    })
    .sort((a, b) => b.worth - a.worth)
}

const other = (side: BattleSideId): BattleSideId => (side === 'attacker' ? 'defender' : 'attacker')

const unplaced = (units: readonly UnitItem[]): readonly UnitItem[] => units.filter((unit) => !unit.inBattle)

/** The units a side may still play: the barbarians of whoever controls them, or the player's battlehand. */
function handOf(state: GameState, battle: Battle, side: BattleSideId): readonly UnitItem[] {
  const player = findPlayer(state, battle[side].playerId)
  if (player === undefined) return []
  return unplaced(battle[side].kind === 'barbarians' ? player.barbarians : player.battlehand)
}

/** Whether the side has drawn its hand: it holds units for the battle or has played some. */
function hasDrawn(state: GameState, battle: Battle, side: BattleSideId): boolean {
  if (battle[side].kind === 'barbarians') return true
  return (
    (findPlayer(state, battle[side].playerId)?.battlehand.length ?? 0) > 0 ||
    [...battle.arena, ...battle.departedUnits].some((unit) => unit.side === side)
  )
}

function fightOf(state: GameState, battle: Battle, side: BattleSideId, seed: number): { readonly fight: Fight; readonly positions: readonly number[] } {
  const summary = battleSummaries(state)
  const bonusOf = (id: BattleSideId): number => summary.find((entry) => entry.side === id)?.combatBonus ?? 0
  const sideOf = (id: BattleSideId): readonly Fighter[] => {
    const player = findPlayer(state, battle[id].playerId)
    if (player === undefined) return []
    if (battle[id].kind === 'barbarians') return handOf(state, battle, id).map((unit) => barbarianFighter(battle, unit))
    if (hasDrawn(state, battle, id)) return fightersOf(state, player, handOf(state, battle, id))
    // Not drawn yet: any of their units may come
    const units = player.items.filter(isUnit)
    const from = units.length === 0 ? 0 : seed % units.length
    const drawn = [...units.slice(from), ...units.slice(0, from)].slice(0, battleHandSizeNow(state, battle, player.playerId))
    return fightersOf(state, player, drawn)
  }
  const alive = battle.arena.filter((unit) => !unit.killed)
  const positions = [...new Set(alive.map((unit) => unit.position))].sort((a, b) => a - b)
  const at = (position: number, id: BattleSideId): Fighter | null => {
    const unit = alive.find((candidate) => candidate.position === position && candidate.side === id)
    return unit === undefined ? null : standing(unit)
  }
  return {
    positions,
    fight: {
      fronts: positions.map((position) => ({ mine: at(position, side), theirs: at(position, other(side)) })),
      mine: sideOf(side),
      theirs: sideOf(other(side)),
      bonus: bonusOf(side) - bonusOf(other(side)),
      tieWins: side === 'defender',
    },
  }
}

/**
 * Whether `playerId` has no more to do in the battle: every unit they drew is played, and they hold no card, Great Person or
 * tech ability that does something in it now. The computer then plays on without waiting for their End turn.
 */
export function nothingLeftInBattle(state: GameState, playerId: string): boolean {
  const { battle } = state
  const player = findPlayer(state, playerId)
  if (battle === null || player === undefined) return false
  const side = (['attacker', 'defender'] as const).find((id) => battle[id].kind === 'player' && battle[id].playerId === playerId)
  if (side === undefined) return false
  if (handOf(state, battle, side).length > 0 || (!hasDrawn(state, battle, side) && player.items.some(isUnit))) return false
  const owed = zhukovOwed(battle, playerId) + ['Mathematics', 'Ballistics'].reduce((sum, tech) => sum + techWoundsOwed(battle, playerId, tech), 0) +
    ['Animal Husbandry', 'Biology'].reduce((sum, tech) => sum + healOwed(battle, playerId, tech), 0)
  if (owed > 0) return false
  if (player.items.some((item) => item.kind === 'greatperson' && BATTLE_CARDS.has(item.name) && battleCardBlock(state, player, item.name) === undefined)) return false
  // A card that builds units is of no use once the units are drawn
  if (playableCardsOf(state, player).some((card) => card.status === 'ready' && card.timings.includes('BATTLE') && !FREE_UNIT_CARDS.has(card.name))) return false
  // An ability of the battle is one that is ready now and would not be with no battle on
  const without = new Set(availableActionsFor({ ...state, battle: null }, playerId).filter((entry) => entry.status === 'ready').map((entry) => entry.action))
  return availableActionsFor(state, playerId).every((entry) => entry.status !== 'ready' || without.has(entry.action))
}

/** The card that builds free units, if the computer holds one: played before it draws, so the new units may be drawn. */
function freeUnitsMove(state: GameState, player: Playerhand): ComputerMove | null {
  const card = playableCardsOf(state, player).find((candidate) => candidate.status === 'ready' && candidate.freeUnits != null)
  const free = card?.freeUnits
  if (card === undefined || free == null || free.sheets.length === 0) return null
  const level = (sheet: string): number => unitTechBonus(player, { kind: sheet.toLowerCase() as UnitItem['kind'] })
  // The types its techs have raised first, and one of each in turn when the card builds more than one
  const sheets = [...free.sheets].sort((a, b) => level(b) - level(a))
  const units = Array.from({ length: free.max }, (_, index) => sheets[index % sheets.length] as string)
  return { kind: 'action', action: 'playCard', payload: { itemId: card.itemId, targets: [], units } }
}

const cardPlay = (card: PlayableCard, units?: readonly string[]): ComputerMove => ({
  kind: 'action',
  action: 'playCard',
  payload: { itemId: card.itemId, targets: [], ...(units === undefined ? {} : { units }) },
})

/** Whether the game takes the card as it is offered: one it refuses must not be asked for again and again. */
const takes = (state: GameState, playerId: string, move: ComputerMove): boolean =>
  move.kind === 'action' &&
  performAssistedAction(state, { playerId, action: move.action, requestId: 'computer-check', ...(move.payload === undefined ? {} : { payload: move.payload }) }).ok

/** A wound Georgy Zhukov owes: on a unit it kills, the strongest of them, else on the strongest there is. */
function woundMove(state: GameState, battle: Battle, playerId: string, side: BattleSideId): ComputerMove | null {
  if (zhukovOwed(battle, playerId) <= 0) return null
  const [target] = battle.arena
    .filter((unit) => !unit.killed && unit.side !== side)
    .sort((a, b) => Number(b.health === 1) - Number(a.health === 1) || b.attack - a.attack)
  return target !== undefined && zhukovWound(state, { playerId, arenaUnitId: target.id }).ok
    ? { kind: 'zhukovWound', arenaUnitId: target.id }
    : null
}

/** The units of the computer's side that are dead and not saved. */
const fallen = (battle: Battle, side: BattleSideId): number =>
  [...battle.arena, ...battle.departedUnits].filter((unit) => unit.side === side && unit.killed && unit.saved !== true).length

/** The losses from which Florence Nightingale is worth using up. */
export const WORTH_SAVING = 2

/**
 * Gustavus Adolphus: the units drawn are thrown away for the types the computer's techs have raised, when the drawn ones are
 * that much weaker.
 */
function gustavusUnits(player: Playerhand, card: PlayableCard): readonly string[] | null {
  const sheets = card.gustavus?.sheets ?? []
  const level = (sheet: string): number => unitTechBonus(player, { kind: sheet.toLowerCase() as UnitItem['kind'] })
  const best = Math.max(0, ...sheets.map(level))
  const short = gustavusForceOf(player).reduce((sum, unit) => sum + best - unitTechBonus(player, unit), 0)
  const top = sheets.filter((sheet) => level(sheet) === best)
  if (short < 2 || top.length === 0) return null
  return Array.from({ length: card.gustavus?.count ?? 0 }, (_, index) => top[index % top.length] as string)
}

/**
 * The Great Person to play in the battle now. Leonidas and Zhukov as soon as they may be, Joan of Arc when the culture turns a
 * lost battle or a city is being lost, Nightingale once enough of the computer's units have fallen and it has no more to play.
 */
function battleCardMove(state: GameState, player: Playerhand, battle: Battle, side: BattleSideId, lead: number): ComputerMove | null {
  const ready = playableCardsOf(state, player).filter((card) => card.status === 'ready' && BATTLE_CARDS.has(card.name))
  for (const card of ready) {
    const move = ((): ComputerMove | null => {
      switch (card.name) {
        case LEONIDAS:
        case ZHUKOV:
          return cardPlay(card)
        case JOAN_OF_ARC:
          return lead <= 0 && (lead + player.stats.culture > 0 || cityDefenceOf(state, battle) !== null) ? cardPlay(card) : null
        case NIGHTINGALE:
          return handOf(state, battle, side).length === 0 && fallen(battle, side) >= WORTH_SAVING ? cardPlay(card) : null
        case GUSTAVUS: {
          const units = gustavusUnits(player, card)
          return units === null ? null : cardPlay(card, units)
        }
        default:
          return null
      }
    })()
    if (move !== null && takes(state, player.playerId, move)) return move
  }
  return null
}

/** How much better passing has to look than the best unit to be worth Sun Tzu's 3 trade. */
const PASS_MARGIN = 15

/** Sun Tzu: the turn is passed when the other side having to place next is worth more than any unit of the computer's. */
function passes(state: GameState, playerId: string, fights: readonly Fight[], best: number, depth: number | undefined): boolean {
  if (fights.some((fight) => fight.theirs.length === 0) || !sunTzuPass(state, { playerId }).ok) return false
  const worth = fights.reduce((sum, fight) => sum - search(flipped(fight), depth ?? depthFor(fight), -Infinity, Infinity), 0) / fights.length
  return worth > best + PASS_MARGIN
}

/** Whether the battle waits for `playerId` to draw or to take their turn. */
export function battleWaitsFor(state: GameState, playerId: string): boolean {
  const { battle } = state
  if (battle === null) return false
  const side = (['attacker', 'defender'] as const).find((id) => battle[id].playerId === playerId)
  if (side === undefined) return false
  return (
    battle.turn === side ||
    (!hasDrawn(state, battle, side) && (findPlayer(state, playerId)?.items.some(isUnit) ?? false)) ||
    woundMove(state, battle, playerId, side) !== null
  )
}

/**
 * The computer's move in the battle that is on, or `null` when the battle does not wait for it. `imagined` are guesses of the
 * same game: they agree on everything the computer can see. `depth` is how many replies to look ahead; as many as there is time
 * for when absent.
 */
export function chooseBattleMove(imagined: readonly GameState[], playerId: string, depth?: number): ComputerMove | null {
  const [state] = imagined
  const battle = state?.battle ?? null
  if (state === undefined || battle === null) return null
  const side = (['attacker', 'defender'] as const).find((id) => battle[id].playerId === playerId)
  if (side === undefined) return null
  const player = findPlayer(state, playerId)
  if (player === undefined) return null

  const wound = woundMove(state, battle, playerId, side)
  if (wound !== null) return wound
  if (!hasDrawn(state, battle, side)) {
    const free = freeUnitsMove(state, player)
    if (free !== null) return free
  }
  if (!hasDrawn(state, battle, side) && player.items.some(isUnit)) {
    return { kind: 'drawBattlehand', units: battleHandSizeNow(state, battle, playerId) }
  }
  if (battle.turn !== side) return null

  const fights = imagined.map((guess, index) => fightOf(guess, battle, side, index))
  const lead = fights.reduce((sum, { fight }) => sum + leadOf(fight), 0) / fights.length
  const great = battleCardMove(state, player, battle, side, lead)
  if (great !== null) return great

  const hand = handOf(state, battle, side)
  if (hand.length === 0) {
    const rival = other(side)
    const rivalUnits = findPlayer(state, battle[rival].playerId)?.items.some(isUnit) ?? false
    const rivalWaits = handOf(state, battle, rival).length > 0 || (!hasDrawn(state, battle, rival) && rivalUnits)
    return rivalWaits ? { kind: 'endBattleTurn' } : { kind: 'endBattle' }
  }
  // One unit each turn: what it has just played is not announced before the turn ends
  const playedThisTurn = battle.arena.some((unit) => unit.placedBy === playerId && unit.side === side && unit.announced === false)
  if (playedThisTurn) return { kind: 'endBattleTurn' }

  const [best] = rankPlacements(fights.map(({ fight }) => fight), depth)
  const unit = hand.find((candidate) => candidate.id === best?.unitId)
  if (best === undefined || unit === undefined) return { kind: 'endBattleTurn' }
  if (passes(state, playerId, fights.map(({ fight }) => fight), best.worth, depth)) return { kind: 'sunTzuPass' }
  const positions = fights[0]?.positions ?? []
  const taken = new Set(battle.arena.map((candidate) => candidate.position))
  let free = 0
  while (taken.has(free)) free++
  return { kind: 'placeUnit', unitId: unit.id, side, position: positions[best.front] ?? free, attack: unit.attack, health: unit.health }
}

/** What a side is expected to bring to a battle: the attack and health of its units together, and its combat bonus. */
export interface Brought {
  readonly units: number
  readonly bonus: number
}

/**
 * The attacker's chance against a player, or against the barbarians of a village. Fitted (logistic regression) to 178,000 battles
 * played out by `rankPlacements` on both sides, with 3 to 7 units of rank 1 to 3 and a bonus of -8 to 12. The attacker starts
 * behind, as it places first and loses a tie; a point of combat bonus decides more than a point of attack or health.
 */
export function winChance(attacker: Brought, defender: Brought, barbarians = false): number {
  const units = attacker.units - defender.units
  const bonus = attacker.bonus - defender.bonus
  return 1 / (1 + Math.exp(-(barbarians ? -2.4 + 0.67 * units + 1.22 * bonus : -1.5 + 0.36 * units + 0.57 * bonus)))
}
