/**
 * The "Free building" house rule (issue #477): one action per tech that can give a free building, built on a square
 * the player picks, with the same city and square choice as the Spanish and A. P. Giannini's free buildings. Nothing
 * is paid, produced or counted as a city action. The credits are `house-free-building.ts`; only the vote on the log
 * line undoes a build (the board Undo skips it), and the credit comes back with it.
 */

import { blocked, lastLogId, playerOf } from './assisted-core.js'
import type { AssistedActionDefinition } from './assisted-core.js'
import { countLinesIn } from './assisted-culture.js'
import { placeFreeBuilding, reverseFreeBuilding, withArticle } from './assisted-free-building.js'
import { replacingText } from './assisted-replace.js'
import { freeBuildingChoicesFor } from './build-options.js'
import { buildingNameOf } from './building-data.js'
import { FREE_BUILDING_TECHS, freeBuildingAssetOf, freeBuildingTechsOf, houseFreeBuildKind } from './house-free-building.js'
import { appendLog } from './log.js'
import { ok } from './result.js'
import type { FreeBuildingChoice, GameState, Playerhand } from './state.js'

/** The building the credit of `techName` can be spent on now, with its legal squares. Empty without a credit. */
export function houseFreeBuildingChoicesOf(state: GameState, player: Playerhand, techName: string): readonly FreeBuildingChoice[] {
  if (!freeBuildingTechsOf(state, player).includes(techName)) return []
  const assetId = freeBuildingAssetOf(player, techName)
  return assetId === undefined ? [] : freeBuildingChoicesFor(state, player, assetId)
}

function definitionFor(techName: string): AssistedActionDefinition {
  const kind = houseFreeBuildKind(techName)
  const block = (state: GameState, player: Playerhand) =>
    freeBuildingTechsOf(state, player).includes(techName)
      ? undefined
      : blocked('not-owned', `You have no free building from ${techName}.`)

  return {
    kind,
    techName: null,
    label: `Free building (${techName})`,
    button: false,
    usageKey: null,
    phase: 'ANY',
    group: 'House rules',

    availability(state, playerId) {
      const player = playerOf(state, playerId)
      if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
      const refused = block(state, player)
      if (refused !== undefined) return refused
      const name = buildingNameOf(freeBuildingAssetOf(player, techName) ?? '') ?? 'building'
      return houseFreeBuildingChoicesOf(state, player, techName).length === 0
        ? blocked('unavailable', `No city has a legal square for ${withArticle(name)} now. Your free building is kept.`)
        : { status: 'ready', reason: `${techName} gives you ${withArticle(name)} for free in one of your cities.` }
    },

    apply(state, player, context) {
      const placed = placeFreeBuilding(
        state,
        player,
        context,
        kind,
        (current, holder) => houseFreeBuildingChoicesOf(current, holder, techName),
        () => block(state, player),
        'it must be on a legal square in the outskirts of one of your cities, with some left in the supply.',
      )
      if (!placed.ok) return placed
      const { name, where } = placed.value
      const logged = appendLog(placed.value.state, {
        username: player.username,
        playerId: player.playerId,
        publicLog: `${player.username} built ${withArticle(name)} on ${where} for free from ${techName} (house rule)${replacingText(placed.value.replaces)}`,
        privateLog: '',
        createdAt: context.at ?? null,
        assistedActionId: context.requestId,
      })
      return ok({
        state: countLinesIn(logged, placed.value.historyIds),
        effect: placed.value.effect,
        logId: lastLogId(logged),
      })
    },

    reverse(state, player, record, at) {
      return reverseFreeBuilding(state, player, record, at ?? null, {
        source: `${techName} (house rule)`,
        again: FREE_BUILDING_TECHS.includes(techName)
          ? 'the free building was given back'
          : 'no credit was returned because the building is starred',
      })
    },
  }
}

/** The viewer's free buildings still to be built, for their Start of Turn view. */
export function houseFreeBuildingViews(state: GameState, player: Playerhand) {
  return freeBuildingTechsOf(state, player).map((techName) => {
    const availability = definitionFor(techName).availability(state, player.playerId)
    return {
      techName,
      status: availability.status,
      reason: availability.reason,
      choices: availability.status === 'ready' ? houseFreeBuildingChoicesOf(state, player, techName) : [],
    }
  })
}

// Keep undo available for saved games from before the naval buildings were counted as starred.
export const HOUSE_FREE_BUILDING_ACTIONS: readonly AssistedActionDefinition[] = [
  ...FREE_BUILDING_TECHS, 'Navy', 'Military Science',
].map(definitionFor)
