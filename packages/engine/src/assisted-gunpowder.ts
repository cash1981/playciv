/**
 * Gunpowder (issue #327): "Any 2 — City Management: obsolete an ancient or medieval wonder, or destroy a building of your
 * choice."
 *
 * The payment is the first "Any N" (`spendAnyResources`): the player names the resources to pay, as a preference: one it does
 * not hold is paid by any other token, and only what tokens cannot cover by a culture card. Then one of two modes (human,
 * 2026-11-13), both through the board actions so the board history records them and the undo vote takes them back:
 * - `obsolete` (`wonderPieceId`): an ANCIENT or MEDIEVAL wonder that ANOTHER player owns and that is not disabled is marked
 *   disabled, as Monarchy does (`disableWonder`); modern wonders are not eligible.
 * - `destroy` (`buildingPieceId`): a building on a map square that is not the player's own (human, 2026-12-26) is removed
 *   from the board. The undo puts it back exactly, unless the piece is on the board again or another building, wonder, city or city-state
 *   now stands on its square.
 * Nothing is spent when the chosen target is not eligible.
 */

import { removePiece } from './actions/board.js'
import { blocked } from './assisted-core.js'
import { disableWonder, enableWonder, techAbility } from './assisted-tech-abilities.js'
import { destroyableBuildingsOf, restoreDestroyedBuilding } from './destroy-buildings.js'
import type { BuildingOwner, DestroyableBuilding } from './destroy-buildings.js'
import { obsoletableWondersOf } from './obsolete-wonders.js'
import type { ObsoletableWonder, WonderOwner } from './obsolete-wonders.js'
import { err, ok } from './result.js'
import type { GameState } from './state.js'
import type { WonderEra } from './wonder-data.js'

export const GUNPOWDER_NAME = 'Gunpowder'
export const GUNPOWDER_COST = 2

/** The eras whose wonders Gunpowder may obsolete. */
export const GUNPOWDER_ERAS: readonly WonderEra[] = ['Ancient', 'Medieval']

const NOTHING_TO_DO = 'No other player owns an ancient or medieval wonder and no building but your own stands on the map, so Gunpowder has nothing to do.'
const NO_WONDER = 'No other player owns an ancient or medieval wonder, so there is none to obsolete.'
const NO_BUILDING = 'No building but your own stands on the map, so there is none to destroy.'

/**
 * What the player's Gunpowder may be used on, from the public board, so the browser lists what the engine accepts: never the
 * player's own wonder or building. A building in no single player's outskirts is nobody's, so it may be chosen.
 */
export function gunpowderTargetsOf(
  state: Pick<GameState, 'board' | 'players'>,
  players: readonly (WonderOwner & BuildingOwner)[],
  userId: string,
): { readonly wonders: readonly ObsoletableWonder[]; readonly buildings: readonly DestroyableBuilding[] } {
  const own = players.find((player) => player.playerId === userId)?.username
  return {
    wonders: obsoletableWondersOf(state.board, players, GUNPOWDER_ERAS).filter((wonder) => wonder.ownerId !== userId),
    buildings: destroyableBuildingsOf(state, players).filter((building) => building.ownerUsername === null || building.ownerUsername !== own),
  }
}

type Plan =
  | { readonly mode: 'obsolete'; readonly wonder: ObsoletableWonder }
  | { readonly mode: 'destroy'; readonly building: DestroyableBuilding }

export const gunpowder = techAbility<'gunpowder', Plan>({
  kind: 'gunpowder',
  techName: GUNPOWDER_NAME,
  effectKind: 'gunpowder',
  phase: 'CM',
  buttonText: `Use ${GUNPOWDER_NAME} (any ${GUNPOWDER_COST} resources)`,
  payment: { kind: 'any', count: GUNPOWDER_COST },

  // Not usable with nothing to obsolete and nothing to destroy; with only one of them the warning says which
  block(state, player) {
    const { wonders, buildings } = gunpowderTargetsOf(state, state.players, player.playerId)
    return wonders.length === 0 && buildings.length === 0 ? blocked('unavailable', NOTHING_TO_DO) : undefined
  },

  warn(state, player) {
    const { wonders, buildings } = gunpowderTargetsOf(state, state.players, player.playerId)
    const cautions = [...(wonders.length === 0 ? [NO_WONDER] : []), ...(buildings.length === 0 ? [NO_BUILDING] : [])]
    return cautions.length === 0 ? undefined : cautions.join(' ')
  },

  plan(state, player, payload) {
    const targets = gunpowderTargetsOf(state, state.players, player.playerId)
    const mode = payload['mode']
    if (mode === 'obsolete') {
      const id = payload['wonderPieceId']
      const wonder = typeof id === 'string' ? targets.wonders.find((candidate) => candidate.pieceId === id) : undefined
      return wonder === undefined
        ? err('Choose an ancient or medieval wonder that another player owns and that is not disabled yet. Nothing was spent.')
        : ok({ mode, wonder })
    }
    if (mode !== 'destroy') return err('Choose obsolete or destroy.')
    const id = payload['buildingPieceId']
    const building = typeof id === 'string' ? targets.buildings.find((candidate) => candidate.pieceId === id) : undefined
    return building === undefined ? err('Choose a building on the map that is not yours. Nothing was spent.') : ok({ mode, building })
  },

  act(state, player, plan, spent, context) {
    if (plan.mode === 'obsolete') {
      const disabled = disableWonder(state, player, plan.wonder, context.at)
      if (!disabled.ok) return err(disabled.error)
      return ok({
        state: disabled.value.state,
        said: `, obsoleting ${plan.wonder.label} of ${plan.wonder.ownerUsername}: the wonder is disabled${disabled.value.said}`,
        historyIds: [disabled.value.disabled.historyId],
        effect: { kind: 'gunpowder', spent, mode: 'obsolete', wonder: disabled.value.disabled },
      })
    }
    const { building } = plan
    const piece = state.board.pieces.find((candidate) => candidate.id === building.pieceId)
    if (piece === undefined) return err('The building is no longer on the board.')
    const removed = removePiece(state, { playerId: player.playerId, pieceId: piece.id, ...(context.at === undefined ? {} : { at: context.at }) })
    const entry = removed.ok ? removed.value.board.history.at(-1) : undefined
    if (!removed.ok || entry === undefined) return err(`${building.label} could not be taken off the board.`)
    return ok({
      state: removed.value,
      said:
        `, destroying ${building.label} on ${building.square}` +
        (building.ownerUsername === null ? ' (in no single player\'s outskirts)' : ` (in ${building.ownerUsername}'s outskirts)`),
      historyIds: [entry.id],
      effect: { kind: 'gunpowder', spent, mode: 'destroy', building: { piece, label: building.label, square: building.square, historyId: entry.id } },
    })
  },

  undo(state, player, effect, _record, at) {
    if (effect.mode === 'obsolete') {
      if (effect.wonder === undefined) return ok({ state, said: '; no wonder was recorded, so nothing is changed' })
      const enabled = enableWonder(state, player, effect.wonder, at)
      return enabled.ok ? ok({ state: enabled.value.state, said: ` and ${enabled.value.said}` }) : err(enabled.error)
    }
    const building = effect.building
    if (building === undefined) return ok({ state, said: '; no building was recorded, so nothing is changed' })
    const restored = restoreDestroyedBuilding(state, player, building, at)
    return restored.ok ? ok({ state: restored.value, said: ` and ${building.label} was put back on ${building.square}` }) : err(restored.error)
  },
})
