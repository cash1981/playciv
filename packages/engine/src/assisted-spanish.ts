/**
 * The Spanish civilization ability: "when they discover an unexplored map tile, may immediately build a basic
 * (non-upgraded) building in any city for free, even if not unlocked". Each tile explored gives one credit
 * (`exploreSquare`, kept as in `spanish-credit.ts`); this action spends it on a basic building the player picks
 * with the same city, square and building choice as A. P. Giannini's free building.
 *
 * Differences from Giannini: the building need not be unlocked, only a basic form is offered, and nothing is
 * paid, produced or counted as a city action. The normal limit of one limited (star) building per city applies,
 * as Build does it (a second one stands only on the first one's square and replaces it).
 *
 * Undo: the building comes off and what it replaced goes back; the credit comes back with it, because a credit
 * is a grant minus the applied records. Only the vote on the log line undoes it (the board Undo skips it), and
 * the board Undo of the exploration is refused while the credit is spent.
 */

import { blocked, lastLogId, playerOf } from './assisted-core.js'
import type { AssistedActionDefinition, AssistedAvailability } from './assisted-core.js'
import { countLinesIn } from './assisted-culture.js'
import { placeFreeBuilding, reverseFreeBuilding, withArticle } from './assisted-free-building.js'
import { replacingText } from './assisted-replace.js'
import { SPANISH } from './actions/player.js'
import { basicBuildingChoicesOf } from './build-options.js'
import { hasHouseRule } from './house-rules.js'
import { capitalOf } from './sot.js'
import { appendLog } from './log.js'
import { ok } from './result.js'
import { SPANISH_BUILDING_KIND, spanishCreditsOf, spanishUsedBy } from './spanish-credit.js'
import type { FreeBuildingChoice, GameState, Playerhand } from './state.js'

const ABILITY = 'the Spanish'

/**
 * The basic buildings and squares the Spanish free building may use. With the house rule "Nerf Spain" (issue #477)
 * only the capital's squares count.
 */
export function spanishChoicesOf(state: GameState, player: Playerhand): readonly FreeBuildingChoice[] {
  const basic = basicBuildingChoicesOf(state, player)
  if (!hasHouseRule(state, 'nerfSpain')) return basic
  const capital = capitalOf(state, player)?.id
  return basic
    .map((choice) => ({ ...choice, squares: choice.squares.filter((square) => square.cityPieceId === capital) }))
    .filter((choice) => choice.squares.length > 0)
}

const citiesOf = (state: GameState): string => (hasHouseRule(state, 'nerfSpain') ? 'your capital' : 'your cities')
const oneCityOf = (state: GameState): string => (hasHouseRule(state, 'nerfSpain') ? 'your capital' : 'one of your cities')

/** Why the free building cannot be built now, or `undefined` when it can. The player's own credit and squares only. */
export function spanishBuildBlock(state: GameState, player: Playerhand) {
  if (player.civilization?.name !== SPANISH) return blocked('not-owned', 'Only the Spanish build a free building for a tile they explore.')
  if (spanishCreditsOf(state, player.playerId) <= 0) {
    return blocked('unavailable', 'You have no free building left. Every map tile you explore gives one.')
  }
  return undefined
}

/**
 * The availability once the player's credit is known to exist, for the basic building choices the caller has computed
 * (the Start of Turn view needs them as well, so it computes them once).
 */
export function spanishAvailabilityWith(state: GameState, player: Playerhand, choices: readonly unknown[]): AssistedAvailability {
  const left = spanishCreditsOf(state, player.playerId)
  if (choices.length === 0) {
    return blocked(
      'unavailable',
      `No basic building has an empty legal square in the outskirts of ${citiesOf(state)}. Your free building is kept (${left} left).`,
    )
  }
  const total = left + spanishUsedBy(state, player.playerId)
  return { status: 'ready', reason: `Build one basic building in ${oneCityOf(state)} for free, unlocked or not (${left} of ${total} left).` }
}

export const spanishBuild: AssistedActionDefinition = {
  kind: SPANISH_BUILDING_KIND,
  techName: null,
  label: 'Free building (Spanish)',
  button: false,
  usageKey: null,
  phase: 'ANY',
  group: 'Civilization',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    const refused = spanishBuildBlock(state, player)
    if (refused !== undefined) return refused
    return spanishAvailabilityWith(state, player, spanishChoicesOf(state, player))
  },

  apply(state, player, context) {
    const placed = placeFreeBuilding(
      state,
      player,
      context,
      SPANISH_BUILDING_KIND,
      spanishChoicesOf,
      () => spanishBuildBlock(state, player),
      `it must be a basic building (not an upgraded one), on an empty legal square in the outskirts of ${oneCityOf(state)}, with some left in the supply.`,
    )
    if (!placed.ok) return placed
    const { name, where } = placed.value
    const logged = appendLog(placed.value.state, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} built ${withArticle(name)} on ${where} for free as ${ABILITY}${replacingText(placed.value.replaces)}`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    const logId = lastLogId(logged)
    // This record is not in the list yet: it will have used one more credit
    const left = spanishCreditsOf(logged, player.playerId) - 1
    const withPrivate = appendLog(logged, {
      username: player.username,
      playerId: player.playerId,
      privateLog: `${player.username} uses 1 (${Math.max(0, left)} left) free building as ${ABILITY}`,
      createdAt: context.at ?? null,
    })
    return ok({ state: countLinesIn(withPrivate, placed.value.historyIds), effect: placed.value.effect, logId })
  },

  reverse(state, player, record, at) {
    const reversed = reverseFreeBuilding(state, player, record, at ?? null, {
      source: ABILITY,
      again: 'the free building was given back',
    })
    if (!reversed.ok) return reversed
    // The record is still applied while `reverse` runs, so the credit is counted back with a + 1 below: only the owner sees the total
    return ok({
      ...reversed.value,
      state: appendLog(reversed.value.state, {
        username: player.username,
        playerId: player.playerId,
        privateLog: `${player.username} regains 1 (${spanishCreditsOf(reversed.value.state, player.playerId) + 1}) free building as ${ABILITY}`,
        createdAt: at ?? null,
      }),
    })
  },
}

export const SPANISH_ACTIONS: readonly AssistedActionDefinition[] = [spanishBuild]
