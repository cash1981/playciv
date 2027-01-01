/**
 * The cards the computer weighs like any other move (issue #195): every choice a card needs is filled in here, and the
 * evaluation picks among them. The cards aimed at a target are in `card-strikes.ts`, the cancel cards in `cancel.ts`.
 */

import { playableCardsOf } from '../assisted-cards.js'
import { BATTLE_CARDS } from '../battle-cards.js'
import { isCancellationCard } from '../cancellation.js'
import { mapCellOf } from '../blockade.js'
import type { Cell } from '../blockade.js'
import { isMapCell } from '../board.js'
import { cardMoveSources } from '../card-movement.js'
import type { PlayCardPayload } from '../assisted-core.js'
import type { PlayableCard } from '../card-timing.js'
import { cityActionsOf } from '../city-actions.js'
import { GALILEO_NAME, galileoFiguresAt, isOuterEdgeCell } from '../galileo.js'
import { figureSources, figuresAt } from '../movement.js'
import type { GameState, Playerhand } from '../state.js'
import { turnStatus } from '../turn.js'
import type { ComputerMove } from './moves.js'

const play = (card: PlayableCard, targets: readonly string[], more: Omit<PlayCardPayload, 'itemId' | 'targets'> = {}): ComputerMove => ({
  kind: 'action',
  action: 'playCard',
  payload: { itemId: card.itemId, targets, ...more },
})

/** Cards not weighed as a plain play: the gifts (it pays with them instead) and those `card-strikes.ts` plays by rule. */
const NOT_WEIGHED: ReadonlySet<string> = new Set([
  'A Gift from Afar', 'A Generous Gift', 'A Princely Gift', 'Zheng He', 'Khalid ibn al-Walid', 'Exchange of Ideas', 'Knowledge Shared', 'Think Tank',
])

/** The cards `card-strikes.ts` aims by rule: a plain play of one is refused. */
const isAimed = (card: PlayableCard): boolean =>
  card.defection != null || card.sabotage != null || card.horde != null || card.squares != null || card.tesla != null || card.substituteResources.length > 0

const squares = (state: GameState): readonly Cell[] =>
  Array.from({ length: state.board.rows }, (_, row) => Array.from({ length: state.board.columns }, (_, column) => ({ column, row }))).flat()
    .filter(({ column, row }) => isMapCell(state.board, column, row))

const gapTo = (cells: readonly Cell[], from: Cell): number =>
  Math.min(99, ...cells.map((cell) => Math.abs(cell.column - from.column) + Math.abs(cell.row - from.row)))

/** What a figure may be on its way to: huts, villages, relics, and the cities and figures of the other side. */
function goalsOf(state: GameState, player: Playerhand): readonly Cell[] {
  const colour = player.color?.toLowerCase() ?? ''
  return state.board.pieces.flatMap((piece): readonly Cell[] => {
    const goal =
      piece.category === 'relic' || piece.category === 'citystate' || piece.assetId === 'resources/hut' || piece.assetId === 'resources/village' ||
      ((piece.category === 'city' || piece.category === 'figure') && !piece.assetId.toLowerCase().includes(colour))
    const cell = goal ? mapCellOf(state.board, piece) : null
    return cell === null ? [] : [cell]
  })
}

/** The squares tried for Galileo, and half those tried for each figure a card moves. */
const DESTINATIONS = 6

/** Migrants, Colonists and Immigrants in Movement: each figure to the squares within the card's reach that are nearest a goal. */
function oneFigureMoves(state: GameState, player: Playerhand, card: PlayableCard, allowance: number): readonly ComputerMove[] {
  const goals = goalsOf(state, player)
  return cardMoveSources(state.board, player, turnStatus(state).currentTurn, 'one').flatMap((from) =>
    figuresAt(state.board, player, from).flatMap((figure) =>
      squares(state)
        .filter((to) => gapTo([from], to) <= allowance && gapTo([from], to) > 0)
        .sort((a, b) => gapTo(goals, a) - gapTo(goals, b))
        .slice(0, DESTINATIONS * 2)
        .map((to) => play(card, [], { from, to, figureId: figure.id }))))
}

/** Hannibal: the figures of one square to another of its own. */
function gatherings(state: GameState, player: Playerhand, card: PlayableCard): readonly ComputerMove[] {
  const own = figureSources(state.board, player)
  return own.flatMap((from) => own.filter((to) => to !== from).map((to) => play(card, [], { from, to })))
}

/** Galileo: the figures of a square on the edge of the map to another square there. */
function acrossTheEdge(state: GameState, player: Playerhand, card: PlayableCard): readonly ComputerMove[] {
  const goals = goalsOf(state, player)
  const edge = squares(state).filter((cell) => isOuterEdgeCell(state.board, cell))
  return edge
    .filter((from) => galileoFiguresAt(state.board, player, from).length > 0)
    .flatMap((from) => [...edge].sort((a, b) => gapTo(goals, a) - gapTo(goals, b)).slice(0, DESTINATIONS).map((to) => play(card, [], { from, to })))
}

/** Migrants, Colonists and Immigrants in City Management: one switch, or as many as the card allows that the weights like better. */
function switches(card: PlayableCard, liked: Readonly<Record<string, number>>): readonly ComputerMove[] {
  const found = card.policySwitch
  if (found == null) return []
  const singles = found.held.flatMap((held) => held.replacements.map((to) => ({ from: held.name, to })))
  const best = [...singles]
    .filter(({ from, to }) => (liked[to] ?? 0) > (liked[from] ?? 0))
    .sort((a, b) => (liked[b.to] ?? 0) - (liked[b.from] ?? 0) - ((liked[a.to] ?? 0) - (liked[a.from] ?? 0)))
  const several = best.filter((entry, index) => best.findIndex((other) => other.from === entry.from || other.to === entry.to) === index).slice(0, found.max)
  return [...singles.map((entry) => play(card, [], { policySwitches: [entry] })), ...(several.length > 1 ? [play(card, [], { policySwitches: several })] : [])]
}

/** Jacques Cousteau: as many Harbors as the card gives, the cities in turn. */
function harbors(card: PlayableCard): readonly ComputerMove[] {
  const all = card.harbors ?? []
  const firsts = all.filter((choice, index) => all.findIndex((other) => other.cityPieceId === choice.cityPieceId) === index)
  const chosen = [...firsts, ...all.filter((choice) => !firsts.includes(choice))].slice(0, 3)
  return chosen.length === 0 ? [] : [play(card, [], { harbors: chosen.map(({ cityPieceId, column, row }) => ({ cityPieceId, column, row })) })]
}

function movesOf(state: GameState, player: Playerhand, card: PlayableCard, liked: Readonly<Record<string, number>>): readonly ComputerMove[] {
  const rivals = state.players.filter((candidate) => candidate.playerId !== player.playerId).map((candidate) => candidate.playerId)
  const targets = card.targets.kind === 'players' && card.targets.max > 0 ? rivals.slice(0, card.targets.max) : []
  if (card.policySwitch != null) return switches(card, liked)
  if (card.mapMove != null) {
    if (card.mapMove.kind === 'one') return oneFigureMoves(state, player, card, card.mapMove.allowance)
    // The group cards move another's figures and are aimed by rule
    if (card.mapMove.kind === 'group') return []
    return gatherings(state, player, card)
  }
  if (card.name === GALILEO_NAME) return acrossTheEdge(state, player, card)
  if (card.harbors != null) return harbors(card)
  if (card.name === 'Frida Kahlo') return [play(card, targets, { discard: [] })]
  if (card.name === 'Mother Teresa') return card.coinSources.flatMap(({ key }) => rivals.map((rival) => play(card, [rival], { coinSource: key })))
  if (card.coinTargets != null) {
    // For each rival with coins on several counters, the fullest
    const coinPicks = card.coinTargets
      .filter((target) => target.counters.length > 1)
      .map((target) => ({ targetId: target.playerId, source: [...target.counters].sort((a, b) => b.coins - a.coins)[0]?.key ?? '' }))
    const holding = card.coinTargets.map((target) => target.playerId)
    return [play(card, card.targets.kind === 'allOthers' ? [] : holding.slice(0, targets.length), coinPicks.length === 0 ? {} : { coinPicks })]
  }
  if (card.conversion != null) {
    return (['trade', 'culture'] as const).flatMap((from) => {
      const amount = card.conversion?.[from] ?? 0
      return amount > 0 ? [play(card, targets, { convert: { from, amount } })] : []
    })
  }
  if (card.freeUnits != null) {
    return card.freeUnits.sheets.map((sheet) => play(card, targets, { units: Array.from({ length: card.freeUnits?.max ?? 0 }, () => sheet) }))
  }
  if (/Day!$/.test(card.name)) return cityActionsOf(state, player).map(({ cityPieceId }) => play(card, targets, { hammerCityId: cityPieceId }))
  return [play(card, targets)]
}

/** Every weighed card play there is now. `liked` is what the weights make of each social policy. */
export function cardMoves(state: GameState, player: Playerhand, liked: Readonly<Record<string, number>> = {}): readonly ComputerMove[] {
  return playableCardsOf(state, player)
    .filter((card) => card.status === 'ready' && !card.inEffect && !NOT_WEIGHED.has(card.name) && !BATTLE_CARDS.has(card.name) && !isCancellationCard(card.name) && !isAimed(card))
    .flatMap((card) => movesOf(state, player, card, liked))
}
