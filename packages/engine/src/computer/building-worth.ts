/** What a building on the board is worth to destroy (issue #195): the military ones and the big ones first. */

import { sabotageSquaresOf } from '../culture-sabotage.js'
import { buildingDataOf } from '../building-data.js'
import { itemName } from '../item.js'
import { turnStatus } from '../turn.js'
import type { GameState, Playerhand } from '../state.js'

export function buildingWorth(assetId: string | undefined): number {
  const data = assetId === undefined ? undefined : buildingDataOf(assetId)
  if (data === undefined) return 0
  return 3 * data.combatBonus + 1.5 * data.production + data.trade + 1.5 * data.culture + 6 * data.coin
}

/** The best building a Sabotage or Catastrophe in hand reaches from where the figures and cities are now. */
export function targetInReach(state: GameState, player: Playerhand): number {
  const held = player.items
    .filter((item) => item.kind === 'cultureI' || item.kind === 'cultureII')
    .map(itemName)
    .filter((name) => name === 'Sabotage' || name === 'Catastrophe')
  const values = held.flatMap((name) =>
    sabotageSquaresOf(state, player, name).flatMap((square) =>
      square.buildings.map((building) => buildingWorth(state.board.pieces.find((piece) => piece.id === building.id)?.assetId))))
  return Math.max(0, ...values)
}

/**
 * `targetInReach` once every rival has moved this turn: the strike then comes at the next Start of Turn, before anyone can move
 * on the figure that came within reach (human 2026-12-31).
 */
export function strikeAwaiting(state: GameState, player: Playerhand): number {
  const moved = turnStatus(state).players.every(
    (status) => status.playerId === player.playerId || status.phase === null || status.phase === 'RESEARCH')
  return moved ? targetInReach(state, player) : 0
}
