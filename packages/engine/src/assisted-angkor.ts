/**
 * Angkor Wat: "Once per turn, as a city action, you may harvest twice with that city (even from the same square
 * twice)." The first harvest is the ordinary `harvest` action; this is the second one of the same city action, so it
 * is not a city action of its own and needs an applied harvest of that city this turn. It writes the same effect as
 * a harvest (the token in the player's area) and an undo takes the token off again and frees the once-a-turn use.
 * A harvest that Mark Twain cancelled does not count, so the ability stays unused (the ruling on cancelled city actions).
 * The two harvests are one city action (ruling 201): the first cannot be undone while the second stands, and a
 * cancellation of the first takes the second back with it and gives Angkor Wat back.
 */

import { placeUnchecked, removePiece } from './actions/board.js'
import { blocked, lastLogId, openCityManagementTurn, playerOf, PHASE_REASON, rejected, useTurnAction } from './assisted-core.js'
import type { AssistedActionDefinition, AssistedAvailability, AssistedPayload, HarvestPayload } from './assisted-core.js'
import { countLinesIn } from './assisted-culture.js'
import { wonderBlock } from './assisted-wonder-free.js'
import { areaAt, areaSlotRegion, playerAreas } from './board.js'
import { cityActionsOf } from './city-actions.js'
import type { HarvestChoiceView } from './city-gather.js'
import type { EngineError } from './errors.js'
import { appendLog } from './log.js'
import { err, ok } from './result.js'
import type { AssistedActionRecord, GameState, Playerhand } from './state.js'
import { RESOURCE_KINDS } from './tile-icons.js'
import type { ResourceKind } from './tile-icons.js'
import { turnStatus } from './turn.js'

const ASSET_ID = 'wonders/angkorwat'
const LABEL = 'Angkor Wat'
export const ANGKOR_WAT_KEY = 'wonder:angkorwat'

/** What Angkor Wat offers a city: `null` without an active Angkor Wat, else whether the second harvest can be taken now. */
export interface AngkorWatOption {
  readonly status: 'ready' | 'used' | 'unavailable'
  readonly reason: string
  /** What the second harvest can take, after a first one this turn: it may share that one's square. */
  readonly choices?: readonly HarvestChoiceView[]
}

/** The latest applied harvest of the city this turn: the first of the two, or `undefined`. */
export function harvestOfThisTurn(state: GameState, player: Playerhand, cityPieceId: string): AssistedActionRecord | undefined {
  const turn = turnStatus(state).currentTurn
  return state.assistedActions.filter(
    (record) =>
      record.kind === 'harvest' &&
      record.status === 'applied' &&
      record.playerId === player.playerId &&
      record.turnNumber === turn &&
      record.effect.kind === 'harvest' &&
      record.effect.cityPieceId === cityPieceId,
  ).at(-1)
}

const harvestedThisTurn = (state: GameState, player: Playerhand, cityPieceId: string): boolean =>
  harvestOfThisTurn(state, player, cityPieceId) !== undefined

/** The applied second harvest that shares this harvest's city action through Angkor Wat, if there is one. */
export function angkorSecondOf(state: GameState, record: AssistedActionRecord): AssistedActionRecord | undefined {
  const first = record.effect
  if (record.kind !== 'harvest' || first.kind !== 'harvest') return undefined
  return state.assistedActions.find(
    (other) =>
      other.kind === 'angkorWatHarvest' &&
      other.status === 'applied' &&
      other.playerId === record.playerId &&
      other.turnNumber === record.turnNumber &&
      other.effect.kind === 'harvest' &&
      // A city with two harvests this turn (Atomic Theory) pairs only the one it was taken after; a record from before the
      // link was kept pairs by city
      (other.effect.pairedWith === undefined ? other.effect.cityPieceId === first.cityPieceId : other.effect.pairedWith === record.id),
  )
}

/** The Angkor Wat option of a city, `null` unless the player owns an active Angkor Wat. */
export function angkorWatOptionOf(state: GameState, player: Playerhand, cityPieceId: string): AngkorWatOption | null {
  if (wonderBlock(ASSET_ID, LABEL)(state, player) !== undefined) return null
  const turn = openCityManagementTurn(state, player)
  if (turn === undefined) return { status: 'unavailable', reason: PHASE_REASON }
  if (turn.usedActions.includes(ANGKOR_WAT_KEY)) return { status: 'used', reason: `${LABEL} has already been used this turn.` }
  if (!harvestedThisTurn(state, player, cityPieceId)) {
    return { status: 'unavailable', reason: 'Harvest with this city first; Angkor Wat gives it a second harvest in the same action.' }
  }
  return { status: 'ready', reason: 'Harvest a second time with this city (Angkor Wat).' }
}

const payloadOf = (payload: AssistedPayload | undefined): HarvestPayload | undefined =>
  payload !== undefined && 'cityPieceId' in payload && 'resource' in payload && !('item' in payload) ? payload : undefined

export const angkorWatHarvest: AssistedActionDefinition = {
  kind: 'angkorWatHarvest',
  techName: null,
  label: 'Second harvest (Angkor Wat)',
  button: false,
  usageKey: ANGKOR_WAT_KEY,
  phase: 'CM',
  group: 'Wonders',
  strictOnce: true,

  availability(state, playerId): AssistedAvailability {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    const missing = wonderBlock(ASSET_ID, LABEL)(state, player)
    if (missing !== undefined) return missing
    if (openCityManagementTurn(state, player) === undefined) return blocked('wrong-phase', PHASE_REASON)
    if (player.playerTurns.some((turn) => turn.turnNumber === turnStatus(state).currentTurn && turn.usedActions.includes(ANGKOR_WAT_KEY))) {
      return blocked('used', `${LABEL} has already been used this turn.`)
    }
    const cities = cityActionsOf(state, player).filter((city) => harvestedThisTurn(state, player, city.cityPieceId))
    if (cities.length === 0) return blocked('unavailable', 'Harvest with a city first; Angkor Wat gives it a second harvest in the same action.')
    return { status: 'ready', reason: 'Choose the resource of the second harvest.' }
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('angkorWatHarvest', blocked('unavailable', reason))
    const payload = payloadOf(context.payload)
    if (payload === undefined) return err(failed('Say which city and which resource.'))
    const resource: unknown = payload.resource
    if (typeof resource !== 'string' || !RESOURCE_KINDS.includes(resource as ResourceKind)) {
      return err(failed(`resource must be one of ${RESOURCE_KINDS.join(', ')}.`))
    }
    const scoutPieceId: unknown = payload.scoutPieceId
    if (scoutPieceId !== undefined && typeof scoutPieceId !== 'string') return err(failed('scoutPieceId must be a scout id.'))

    const missing = wonderBlock(ASSET_ID, LABEL)(state, player)
    if (missing !== undefined) return err(rejected('angkorWatHarvest', missing))
    const turn = openCityManagementTurn(state, player)
    if (turn === undefined) return err(rejected('angkorWatHarvest', blocked('wrong-phase', PHASE_REASON)))
    if (turn.usedActions.includes(ANGKOR_WAT_KEY)) {
      return err(rejected('angkorWatHarvest', blocked('used', `${LABEL} has already been used this turn.`)))
    }
    const city = cityActionsOf(state, player).find((candidate) => candidate.cityPieceId === payload.cityPieceId)
    if (city === undefined) return err(failed('That city is not yours, or it is no longer on the map.'))
    const first = harvestOfThisTurn(state, player, city.cityPieceId)
    if (first === undefined) {
      return err(failed(`Harvest with ${city.label} first; Angkor Wat gives it a second harvest in the same action.`))
    }
    const choice = (city.harvest.angkorWat?.choices ?? city.harvest.choices).find(
      (candidate) => candidate.resource === resource && candidate.scoutPieceId === (scoutPieceId ?? null),
    )
    if (choice === undefined) {
      return err(
        failed(
          scoutPieceId === undefined
            ? `${city.label} has no ${resource} icon in its outskirts.`
            : `That scout is not yours, stands inside ${city.label} or is not on a ${resource} square.`,
        ),
      )
    }
    if (!choice.available) return err(failed(choice.unavailableReason ?? `The market has no ${resource} token left.`))
    const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === player.playerId)
    if (area === undefined) return err(failed('You have no player area to put the token in.'))

    const region = areaSlotRegion(area)
    const placed = placeUnchecked(state, {
      playerId: player.playerId,
      assetId: `resources/${resource}`,
      x: region.x,
      y: region.y,
      ...(context.at === undefined ? {} : { at: context.at }),
    })
    const entry = placed?.board.history.at(-1)
    if (placed === undefined || entry === undefined || entry.change.kind !== 'place') {
      return err(failed(`The ${resource} token has no artwork to put on the board.`))
    }

    const holder = playerOf(placed, player.playerId) ?? player
    const used = useTurnAction(placed, holder, turn, ANGKOR_WAT_KEY, holder.stats)
    const logged = appendLog(used, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} harvested ${resource} a second time with ${city.label} (${choice.label}) with ${LABEL}`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: countLinesIn(logged, [entry.id]),
      effect: {
        kind: 'harvest',
        cityPieceId: city.cityPieceId,
        cityLabel: city.label,
        resource,
        pieceId: entry.change.piece.id,
        historyId: entry.id,
        squares: choice.squares,
        pairedWith: first.id,
      },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'harvest') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const refused = (reason: string): EngineError => ({ kind: 'ASSISTED_UNDO_BLOCKED', logId: record.logId, reason })
    const piece = state.board.pieces.find((candidate) => candidate.id === effect.pieceId)
    if (piece === undefined) {
      return err(refused(`The ${effect.resource} token from ${effect.cityLabel} is no longer on the board (it may have been spent), so this cannot be undone.`))
    }
    const inArea =
      areaAt(playerAreas(state.board, state.players), piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId ===
      player.playerId
    if (!inArea) return err(refused(`The ${effect.resource} token has left your player area. Move it back first.`))
    const removed = removePiece(state, { playerId: record.playerId, pieceId: effect.pieceId, ...(at === null ? {} : { at }) })
    if (!removed.ok) return err(refused(`The ${effect.resource} token could not be taken off the board.`))
    return ok({
      state: removed.value,
      text: `${player.username}'s second harvest of ${effect.resource} with ${effect.cityLabel} (Angkor Wat) was undone: the token was removed`,
    })
  },
}
