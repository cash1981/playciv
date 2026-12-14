/**
 * Friendly Workers (issue #421): a village token that gives one of the player's cities +4 production, once. The player
 * uses it in their City Management phase before building; the village item is discarded and the bonus is derived into
 * the city's production from the action record (`city-production.ts`), like the tech production boosts, so the Build
 * options count it and the undo vote takes it off again. The village item goes back into the hand on undo.
 */

import { removePiece } from './actions/board.js'
import { blocked, lastLogId, openCityManagementTurn, playerOf, PHASE_REASON, rejected, waitingCardIds, withPlayerHand } from './assisted-core.js'
import { returnResource } from './assisted-resources.js'
import { areaAt, playerAreas } from './board.js'
import type { AssistedActionDefinition, FriendlyWorkersPayload } from './assisted-core.js'
import { cityProductionsOf } from './city-production.js'
import type { VillageItem } from './item.js'
import { appendLog, itemNumberText } from './log.js'
import { err, ok } from './result.js'
import type { GameState, Playerhand, SpentResource } from './state.js'

export const FRIENDLY_WORKERS = 'Friendly Workers'
export const FRIENDLY_WORKERS_PRODUCTION = 4

/** The player's own unspent Friendly Workers village in hand, not a candidate of a pending reward. */
export function friendlyWorkersOf(player: Playerhand, itemId?: string): VillageItem | undefined {
  const waiting = waitingCardIds(player)
  return player.items.find(
    (item): item is VillageItem =>
      item.kind === 'village' &&
      item.ownerId === player.playerId &&
      !item.used &&
      !waiting.has(item.id) &&
      (itemId === undefined || item.id === itemId) &&
      item.name.trim().toLowerCase() === FRIENDLY_WORKERS.toLowerCase(),
  )
}

export const friendlyWorkers: AssistedActionDefinition = {
  kind: 'friendlyWorkers',
  techName: null,
  label: FRIENDLY_WORKERS,
  button: true,
  // The village item is used up, so that is the limit and there is no once-per-turn key
  usageKey: null,
  phase: 'CM',
  group: 'Villages',
  buttonText: `Use ${FRIENDLY_WORKERS} (+${FRIENDLY_WORKERS_PRODUCTION} production)`,

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    if (friendlyWorkersOf(player) === undefined) return blocked('not-owned', `You hold no ${FRIENDLY_WORKERS} village.`)
    if (openCityManagementTurn(state, player) === undefined) return blocked('wrong-phase', PHASE_REASON)
    if (cityProductionsOf(state, player).length === 0) return blocked('unavailable', 'You have no city on the map to give production to.')
    return {
      status: 'ready',
      reason: `Discard the village: one city produces ${FRIENDLY_WORKERS_PRODUCTION} extra production this turn.`,
    }
  },

  apply(state, player, context) {
    const refuse = (status: 'wrong-phase' | 'not-owned' | 'unavailable', reason: string) => err(rejected('friendlyWorkers', blocked(status, reason)))
    if (openCityManagementTurn(state, player) === undefined) return refuse('wrong-phase', PHASE_REASON)
    // The route has parsed the payload (`parseFriendlyWorkers`); an embedded call from Build builds it itself. Anything else reads as absent
    const asked = context.payload as Partial<FriendlyWorkersPayload> | undefined
    const item = friendlyWorkersOf(player, typeof asked?.itemId === 'string' ? asked.itemId : undefined)
    if (item === undefined) return refuse('not-owned', `You hold no ${FRIENDLY_WORKERS} village.`)
    const pieceId = asked?.cityPieceId
    const city = typeof pieceId === 'string' ? cityProductionsOf(state, player).find((candidate) => candidate.pieceId === pieceId) : undefined
    if (city === undefined) return refuse('unavailable', 'Choose one of your cities on the map.')

    // The village icon collected into the player's area goes with the item, as when a village is spent as a resource
    const areas = playerAreas(state.board, state.players)
    const tokenPiece = state.board.pieces.find(
      (piece) =>
        piece.category === 'resource' &&
        piece.assetId === 'resources/village' &&
        areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId === player.playerId &&
        !(state.underTokens ?? []).some((bound) => bound.pieceId === piece.id),
    )
    let working = state
    if (tokenPiece !== undefined) {
      const removed = removePiece(state, { playerId: player.playerId, pieceId: tokenPiece.id, ...(context.at === undefined ? {} : { at: context.at }) })
      if (!removed.ok) return refuse('unavailable', 'The village icon could not be taken off the board.')
      working = removed.value
    }
    const spent: SpentResource = { kind: 'village', resource: FRIENDLY_WORKERS, itemId: item.id, ...(tokenPiece === undefined ? {} : { tokenPiece }) }
    const holding: Playerhand = { ...player, items: player.items.filter((candidate) => candidate.id !== item.id) }
    const taken: GameState = {
      ...withPlayerHand(working, holding),
      discardedItems: [...working.discardedItems, { ...item, hidden: true }],
    }
    const logged = appendLog(taken, {
      username: player.username,
      playerId: player.playerId,
      publicLog:
        `${player.username} used ${FRIENDLY_WORKERS} (village ${itemNumberText(state.logSecret, player.username, item)}): ` +
        `${city.label} produces ${FRIENDLY_WORKERS_PRODUCTION} extra production this turn`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: logged,
      // The bonus is not stored on the city: `cityProductionsOf` reads it from this record while it is applied
      effect: { kind: 'friendlyWorkers', cityPieceId: city.pieceId, cityLabel: city.label, amount: FRIENDLY_WORKERS_PRODUCTION, spent },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'friendlyWorkers') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const returned = returnResource(state, player, effect.spent, at, record.logId)
    if (!returned.ok) return returned
    return ok({
      state: returned.value,
      text:
        `${player.username}'s ${FRIENDLY_WORKERS} was undone: the extra ${effect.amount} production was taken off ${effect.cityLabel} ` +
        'and the village is in their hand again',
    })
  },
}
