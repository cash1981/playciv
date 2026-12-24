/**
 * Communism's Spy resource ability (issue #302): choose a square; no figure may
 * leave it this turn. The lock is derived from the applied assisted action, so
 * the undo vote removes it and returns the Spy. It is played in any player's
 * Movement phase, also after a figure has walked on: that figure goes back to the
 * square (`communism-pull-back.ts`, human 2026-12-24).
 */

import { isMapCell } from './board.js'
import { squareLabel } from './build-options.js'
import { revealTech } from './actions/player.js'
import { pullBackTo } from './communism-pull-back.js'
import { COMMUNISM_USAGE_KEY } from './communism.js'
import { paymentFailureText, resourceAvailability, returnedText, returnResource, spendActionResource, joinList } from './assisted-resources.js'
import {
  REPEAT_NOTE,
  blocked,
  lastLogId,
  playerOf,
  rejected,
  techBlock,
  useTurnAction,
} from './assisted-core.js'
import type { AssistedActionDefinition } from './assisted-core.js'
import { appendLog } from './log.js'
import { err, ok } from './result.js'
import type { GameState, Playerhand } from './state.js'
import { createPlayerTurn, turnStatus } from './turn.js'

const PHASE_REASON = "Played in any player's movement. No player is in movement now."

const someoneMoves = (state: GameState): boolean => turnStatus(state).players.some((candidate) => candidate.phase === 'MOVEMENT')

const turnOf = (state: GameState, player: Playerhand) => {
  const turnNumber = turnStatus(state).currentTurn
  return player.playerTurns.find((turn) => turn.turnNumber === turnNumber) ?? createPlayerTurn(player.username, turnNumber)
}

export const communism: AssistedActionDefinition = {
  kind: 'communism',
  techName: 'Communism',
  label: 'Communism',
  button: true,
  usageKey: COMMUNISM_USAGE_KEY,
  phase: 'MOVEMENT',
  group: 'Resource abilities',
  cost: ['Spy'],

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    const tech = techBlock(player, 'Communism')
    if (tech !== undefined) return tech
    if (!someoneMoves(state)) return blocked('wrong-phase', PHASE_REASON)
    const turn = turnOf(state, player)
    if (turn.usedActions.includes(COMMUNISM_USAGE_KEY)) {
      return { ...blocked('used', 'Communism has already been used this turn.'), anyPlayersMovement: true }
    }
    // Listed under every phase tab: it is not the viewer's own Movement that matters
    return { ...resourceAvailability(state, playerId, 'Spy'), anyPlayersMovement: true }
  },

  apply(state, player, context) {
    const payload = context.payload
    const square =
      payload !== undefined &&
      'square' in payload &&
      typeof payload.square === 'object' &&
      payload.square !== null &&
      !Array.isArray(payload.square)
        ? payload.square
        : undefined
    if (square === undefined || !isMapCell(state.board, square.column, square.row)) {
      return err(rejected('communism', blocked('unavailable', 'Choose a square on the map.')))
    }
    if (!someoneMoves(state)) {
      return err(rejected('communism', blocked('wrong-phase', PHASE_REASON)))
    }
    // Figures that already walked on go back first: the Spy is then paid from the game as it was before their walk
    const pulled = pullBackTo(state, context.baseline, player.playerId, square, context.requestId, context.at)
    if (!pulled.ok) return err(rejected('communism', blocked('unavailable', pulled.error)))
    let current = pulled.value?.state ?? state
    if (pulled.value !== null) {
      // Revealing Communism to answer the walk is not undone with it; learning it afterwards is too late
      const restored = playerOf(current, player.playerId)?.techsChosen.find((tech) => tech.name === 'Communism')
      if (restored === undefined) {
        return err(rejected('communism', blocked('unavailable', 'You learnt Communism after that figure walked, so it cannot be moved back.')))
      }
      if (restored.hidden) {
        // Revealed again as any reveal is: the turn it was revealed in and a grant it used count, and the log says it
        const revealed = revealTech(current, { playerId: player.playerId, techName: 'Communism' })
        if (!revealed.ok) return revealed
        current = revealed.value
      }
    }
    const turn = turnOf(current, playerOf(current, player.playerId) ?? player)
    const spend = spendActionResource(current, player.playerId, 'Spy', context)
    if (!spend.ok) {
      const missing = pulled.value === null ? 'You need a Spy token.' : 'To move a figure back, you need a Spy that was already yours when it walked.'
      return err(rejected('communism', blocked('needs-resource', paymentFailureText(current, player.playerId, context.payload?.payments, missing, ['Spy']))))
    }
    const after = playerOf(spend.value.state, player.playerId) ?? player
    const figures = pulled.value?.figures ?? []
    const left = pulled.value?.left ?? []
    const names = (list: typeof figures): string => joinList(list.map((figure) => `${figure.username}'s ${figure.label}`))
    const back = figures.length === 0 ? '' : `. ${names(figures)} went back to ${squareLabel(square)}, and everything done since ${figures.length === 1 ? 'it' : 'the first of them'} walked on is undone` +
      (left.length === 0 ? '' : `; ${names(left)} could not be put there`)
    const marked = useTurnAction(spend.value.state, after, turn, COMMUNISM_USAGE_KEY, after.stats)
    const logged = appendLog(marked, {
      username: player.username,
      playerId: player.playerId,
      publicLog:
        `${player.username} used Communism: ${spend.value.said} and locked ${squareLabel(square)} this turn` + back +
        (context.confirmedRepeat ? REPEAT_NOTE : ''),
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: logged,
      effect: { kind: 'communism', square, spent: spend.value.spent, ...(figures.length === 0 ? {} : { pulledBack: figures.map((figure) => figure.pieceId) }) },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'communism') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const returned = returnResource(state, player, effect.spent, at, record.logId)
    if (!returned.ok) return returned
    return ok({
      state: returned.value,
      text: `${player.username}'s Communism was undone: ${effect.spent.kind === 'card' ? returnedText(effect.spent) : 'the Spy'} returned and the square is no longer locked${effect.pulledBack === undefined ? '' : '; the figures moved back stay where they are'}`,
    })
  },
}
