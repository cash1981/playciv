/**
 * Notre-Dame: "Research: When researching a tech, you may spend 6 extra trades to learn a second tech of the same level
 * or lower." Rulings 109, 226-228, 234 and 235 (the unofficial rulings compilation):
 *
 * - the second tech costs the 6 trades on top of the normal research, and only the normal research gets the Japanese and
 *   Porcelain Tower discounts, so the player needs the cost of the research (as discounted) plus 6 in trade;
 * - the second tech is of the same level or lower than the one researched;
 * - the trade is kept as coins as usual, which is how the engine already treats a research turn (`resetTradeToCoins`).
 *
 * Trade is checked, not spent, in research, so this checks the trade the player has now against that sum and then chooses
 * the second tech like a research of this turn (`researchTurns`), so Archimedes, the reveal and the trade reset treat it as
 * one. Once a turn; an undo of the line takes the tech off again while it is still hidden. A game saved with several techs chosen
 * in one Research phase (before #461) adds their costs and counts the highest level.
 */

import { chooseTech, openResearchTurnOf, removeTech } from './actions/player.js'
import { blocked, lastLogId, playerOf, rejected, useTurnAction } from './assisted-core.js'
import type { AssistedActionDefinition, AssistedAvailability, BlockedAvailability } from './assisted-core.js'
import { wonderBlock } from './assisted-wonder-free.js'
import type { EngineError } from './errors.js'
import { appendLog } from './log.js'
import { researchTradeCostOf } from './research-cost.js'
import { err, ok } from './result.js'
import type { GameState, Playerhand } from './state.js'
import type { PlayerTurn } from './turn.js'
import { PORCELAIN_TOWER_ASSET_ID, ownsActiveWonder } from './wonder-effects.js'

const ASSET_ID = 'wonders/notredame'
const LABEL = 'Notre-Dame'
export const NOTRE_DAME_KEY = 'wonder:notredame'
export const NOTRE_DAME_EXTRA_TRADE = 6

/** What the Research tab needs: whether a second research can be made now and up to which level. */
export interface NotreDameView {
  readonly status: 'ready' | 'used' | 'unavailable' | 'wrong-phase'
  readonly reason: string
  /** The highest level the second tech may have; `null` unless `ready`. */
  readonly maxLevel: number | null
  /** The trade the research of this turn and the 6 extra come to; `null` unless a tech was researched this turn. */
  readonly tradeNeeded: number | null
}

type Gate = { readonly researchTurn: number; readonly turn: PlayerTurn; readonly maxLevel: number; readonly tradeNeeded: number } | { readonly blocked: BlockedAvailability }

function gateOf(state: GameState, player: Playerhand): Gate {
  const missing = wonderBlock(ASSET_ID, LABEL)(state, player)
  if (missing !== undefined) return { blocked: missing }
  const researchTurn = openResearchTurnOf(state, player)
  const turn = researchTurn === null ? undefined : player.playerTurns.find((candidate) => candidate.turnNumber === researchTurn)
  if (researchTurn === null || turn === undefined) {
    return { blocked: blocked('wrong-phase', 'Only available during your open Research phase.') }
  }
  if (turn.usedActions.includes(NOTRE_DAME_KEY)) return { blocked: blocked('used', `${LABEL} has already been used this turn.`) }
  const researched = player.techsChosen.filter((tech) => player.researchTurns[tech.name] === researchTurn)
  if (researched.length === 0) {
    return { blocked: blocked('unavailable', 'Research a tech first; Notre-Dame gives a second tech of the same level or lower.') }
  }
  const porcelain = ownsActiveWonder(state, player.playerId, PORCELAIN_TOWER_ASSET_ID)
  const researchCost = researched.reduce((sum, tech) => sum + (researchTradeCostOf(tech.level, player.civilization?.name, porcelain) ?? 0), 0)
  const tradeNeeded = researchCost + NOTRE_DAME_EXTRA_TRADE
  if (player.stats.trade < tradeNeeded) {
    return {
      blocked: blocked('unavailable', `The research of this turn costs ${researchCost} trade and Notre-Dame needs ${NOTRE_DAME_EXTRA_TRADE} more: ${tradeNeeded} in all. You have ${player.stats.trade}.`),
    }
  }
  return { researchTurn, turn, maxLevel: Math.max(...researched.map((tech) => tech.level)), tradeNeeded }
}

/** `null` without an active Notre-Dame. */
export function notreDameViewOf(state: GameState, player: Playerhand): NotreDameView | null {
  if (wonderBlock(ASSET_ID, LABEL)(state, player) !== undefined) return null
  const gate = gateOf(state, player)
  if ('blocked' in gate) {
    const { status, reason } = gate.blocked
    return { status: status === 'used' || status === 'wrong-phase' ? status : 'unavailable', reason, maxLevel: null, tradeNeeded: null }
  }
  return {
    status: 'ready',
    reason: `Spend ${NOTRE_DAME_EXTRA_TRADE} extra trade to learn a second tech of level ${gate.maxLevel} or lower (Notre-Dame).`,
    maxLevel: gate.maxLevel,
    tradeNeeded: gate.tradeNeeded,
  }
}

export const notreDameResearch: AssistedActionDefinition = {
  kind: 'notreDameResearch',
  techName: null,
  label: 'Second research (Notre-Dame)',
  button: false,
  usageKey: NOTRE_DAME_KEY,
  phase: 'RESEARCH',
  group: 'Wonders',
  strictOnce: true,

  availability(state, playerId): AssistedAvailability {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    const gate = gateOf(state, player)
    if ('blocked' in gate) return gate.blocked
    return { status: 'ready', reason: 'Choose the second tech.' }
  },

  apply(state, player, context) {
    const failed = (reason: string): EngineError => rejected('notreDameResearch', blocked('unavailable', reason))
    const payload = context.payload
    const techName: unknown = payload !== undefined && 'techName' in payload ? payload.techName : undefined
    if (typeof techName !== 'string') return err(failed('Choose the second tech.'))
    const gate = gateOf(state, player)
    if ('blocked' in gate) return err(rejected('notreDameResearch', gate.blocked))
    const tech = state.techs.find((candidate) => candidate.name === techName)
    if (tech === undefined) return err(failed(`There is no tech called ${techName}.`))
    if (tech.level > gate.maxLevel) {
      return err(failed(`${techName} is a level ${tech.level} tech; the second tech must be of level ${gate.maxLevel} or lower.`))
    }
    if (player.techsChosen.some((chosen) => chosen.name === techName)) return err(failed(`You have already chosen ${techName}.`))

    const chosen = chooseTech(state, { playerId: player.playerId, techName }, true)
    if (!chosen.ok) return err(chosen.error)
    const holder = playerOf(chosen.value, player.playerId) ?? player
    const used = useTurnAction(chosen.value, holder, gate.turn, NOTRE_DAME_KEY, holder.stats)
    const logged = appendLog(used, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} spent ${NOTRE_DAME_EXTRA_TRADE} extra trade with Notre-Dame to research a second tech`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: logged,
      effect: { kind: 'notreDameResearch', techName, researchTurn: gate.researchTurn },
      logId: lastLogId(logged),
    })
  },

  reverse(state, player, record) {
    const effect = record.effect
    if (effect.kind !== 'notreDameResearch') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const refused = (reason: string): EngineError => ({ kind: 'ASSISTED_UNDO_BLOCKED', logId: record.logId, reason })
    const tech = player.techsChosen.find((candidate) => candidate.name === effect.techName)
    if (tech === undefined) return err(refused(`${effect.techName} has already been taken off your techs, so Notre-Dame cannot be undone.`))
    if (!tech.hidden) return err(refused(`${effect.techName} has been revealed, so Notre-Dame cannot be undone.`))
    const removed = removeTech(state, { playerId: player.playerId, techName: effect.techName })
    if (!removed.ok) return err(refused(`${effect.techName} could not be taken off your techs.`))
    return ok({
      state: removed.value,
      text: `${player.username}'s second research with Notre-Dame was undone: ${effect.techName} was taken off their techs`,
    })
  },
}
