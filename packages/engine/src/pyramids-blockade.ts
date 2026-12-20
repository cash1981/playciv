/**
 * The Pyramids under blockade (unofficial ruling 236). While an enemy figure blockades them, their owner loses them: with a
 * government no revealed tech unlocks, they go into Anarchy at once (a revealed Dr. Martin Luther King keeps them out, with a
 * note). When the blockade lifts they may take any government at once (`pyramidsGovernment`), and if the move that made the
 * blockade is taken back they simply get their government back.
 *
 * `reconcilePyramidsBlockade` is run by the server after every action, like the Great Person blockades. It reads the resulting
 * state and the mark it left on the player, so it does not matter how the figure got there or left.
 */

import { blocked, lastLogId, playerOf, rejected } from './assisted-core.js'
import type { AssistedActionDefinition, AssistedPayload, GovernmentPayload } from './assisted-core.js'
import { withCoinSource } from './coins.js'
import { err, ok } from './result.js'
import { appendLog } from './log.js'
import {
  PYRAMIDS_ASSET_ID, enterAnarchy, hasUsablePyramids, isImmuneToAnarchy, leaveAnarchy, statsAfterGovernmentChange,
  unlockedGovernments,
} from './sot.js'
import type { GameState, Playerhand, PyramidsBlockade } from './state.js'
import { withPlayer } from './state.js'

const ownsPyramids = (state: GameState, player: Playerhand): boolean =>
  state.board.pieces.some((piece) => piece.assetId === PYRAMIDS_ASSET_ID && piece.ownerId === player.playerId && piece.disabled !== true)

const withMark = (state: GameState, playerId: string, mark: PyramidsBlockade | undefined): GameState => {
  const player = playerOf(state, playerId)
  if (player === undefined) return state
  const { pyramidsBlockade: _old, ...rest } = player
  return withPlayer(state, mark === undefined ? rest : { ...rest, pyramidsBlockade: mark })
}

/**
 * A System line, so it never reads as the owner playing on, with the time of the action that caused it, so a cancellation
 * counts it as that action's own line and not as later play.
 */
function say(state: GameState, before: GameState, player: Playerhand, message: string): GameState {
  const at = state.log.slice(before.log.length).at(-1)?.createdAt ?? undefined
  return appendLog(state, {
    username: 'System',
    publicLog: `System: ${player.username} ${message}`,
    privateLog: '',
    ...(at === undefined ? {} : { createdAt: at }),
  })
}

/** `before` is the game before the action that was just made: it tells which board change, if any, made the blockade. */
export function reconcilePyramidsBlockade(state: GameState, before: GameState = state): GameState {
  return state.players.reduce((next, player) => reconcilePlayer(next, before, player.playerId), state)
}

function reconcilePlayer(state: GameState, before: GameState, playerId: string): GameState {
  const player = playerOf(state, playerId)
  if (player === undefined) return state
  const mark = player.pyramidsBlockade
  const owns = ownsPyramids(state, player)
  // The mark of an Anarchy stays while the owner is in it, also without the wonder: undoing what took the wonder brings the
  // choice back with it. A King's note means nothing without the wonder.
  if (mark !== undefined && (mark.loss === null ? !owns : player.government !== 'Anarchy')) {
    return reconcilePlayer(withMark(state, playerId, undefined), before, playerId)
  }
  if (!owns) return state

  if (!hasUsablePyramids(state, player)) {
    // Blockaded again before a government was chosen: the choice waits, and what was lost is still remembered
    if (mark !== undefined) {
      // The move that made the blockade was taken back but another figure keeps it: its leaving is no longer that undo
      const causedBy = mark.causedBy !== null && state.board.history.some((entry) => entry.id === mark.causedBy) ? mark.causedBy : null
      return mark.lifted || causedBy !== mark.causedBy ? withMark(state, playerId, { ...mark, causedBy, lifted: false }) : state
    }
    if (player.government === 'Anarchy' || unlockedGovernments(state, player).includes(player.government)) return state
    if (isImmuneToAnarchy(state, player)) {
      const marked = withMark(state, playerId, { loss: null, causedBy: null, lifted: false })
      return say(marked, before, player, `no longer knows ${player.government} while the Pyramids are blockaded and must take a government they unlocked (Dr. Martin Luther King keeps them out of Anarchy)`)
    }
    const entered = enterAnarchy(state, player)
    // The first board change of the action: it is gone only when the whole action's changes are
    const causedBy = state.board.history.find((entry) => !before.board.history.some((old) => old.id === entry.id))?.id ?? null
    const marked = withMark(entered.state, playerId, { loss: entered.loss, causedBy, lifted: false })
    return say(marked, before, player, `does not know ${player.government} without the Pyramids, which are blockaded, and goes into Anarchy`)
  }

  if (mark === undefined || mark.lifted) return state
  if (mark.loss === null) return withMark(state, playerId, undefined)
  // The move that made the blockade was taken back: it never happened, so the government stands
  if (mark.causedBy !== null && !state.board.history.some((entry) => entry.id === mark.causedBy)) {
    const restored = leaveAnarchy(state, mark.loss)
    if (restored !== undefined) {
      return say(withMark(restored, playerId, undefined), before, player, `is back in ${mark.loss.from}: the blockade of the Pyramids was taken back`)
    }
  }
  return say(withMark(state, playerId, { ...mark, lifted: true }), before, player, 'has the Pyramids back and may take any government at once')
}

/** The governments the viewer may take now that the blockade has lifted, or `null` when there is nothing to choose. */
export function pyramidsChoiceOf(state: GameState, player: Playerhand): readonly GovernmentPayload['government'][] | null {
  if (player.pyramidsBlockade?.lifted !== true || player.government !== 'Anarchy' || !hasUsablePyramids(state, player)) return null
  return unlockedGovernments(state, player)
}

const governmentOf = (payload: AssistedPayload | undefined): GovernmentPayload | undefined =>
  payload !== undefined && 'government' in payload ? { government: payload.government } : undefined

export const pyramidsGovernment: AssistedActionDefinition = {
  kind: 'pyramidsGovernment',
  techName: null,
  label: 'Take a government (Pyramids)',
  button: false,
  usageKey: null,
  phase: 'ANY',
  group: 'Government',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    return pyramidsChoiceOf(state, player) === null
      ? blocked('unavailable', 'The Pyramids give no government choice right now.')
      : { status: 'ready', reason: 'The blockade of the Pyramids has lifted: take any government.' }
  },

  apply(state, player, context) {
    const fail = (reason: string) => err(rejected('pyramidsGovernment', blocked('unavailable', reason)))
    const target = governmentOf(context.payload)?.government
    if (target === undefined) return fail('Choose the government.')
    const choices = pyramidsChoiceOf(state, player)
    if (choices === null) return fail('The Pyramids give no government choice right now.')
    if (!choices.includes(target)) return fail(`You cannot take ${target}.`)
    const mark = player.pyramidsBlockade
    if (mark === undefined) return fail('The Pyramids give no government choice right now.')
    const stats = statsAfterGovernmentChange(player, target)
    const { pyramidsBlockade: _used, ...rest } = player
    const changed = withPlayer(state, { ...rest, government: target, stats })
    const logged = appendLog(changed, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} took ${target} when the blockade of the Pyramids lifted`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: logged,
      effect: {
        kind: 'switchGovernment',
        from: player.government,
        to: target,
        democracyCoin: player.stats.coinSources.democracyGovernment,
        religionCoin: player.stats.coinSources.organizedReligion,
        pyramids: mark,
      },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record) {
    const effect = record.effect
    if (effect.kind !== 'switchGovernment') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    if (player.government !== effect.to) {
      return err({
        kind: 'ASSISTED_UNDO_BLOCKED',
        logId: record.logId,
        reason: `The government is ${player.government} now, not ${effect.to}. Set it back by hand first.`,
      })
    }
    const stats = statsAfterGovernmentChange(player, effect.from)
    const coinSources = withCoinSource(
      withCoinSource(stats.coinSources, 'democracyGovernment', effect.democracyCoin),
      'organizedReligion',
      effect.religionCoin,
    )
    const restored = withPlayer(state, {
      ...player,
      government: effect.from,
      stats: { ...stats, coinSources },
      ...(effect.pyramids === undefined ? {} : { pyramidsBlockade: effect.pyramids }),
    })
    return ok({ state: restored, text: `${player.username}'s choice of ${effect.to} was undone: back to ${effect.from}` })
  },
}
