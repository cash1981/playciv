/**
 * Exchange of Ideas, Knowledge Shared and Think Tank: "Start of Turn: Choose another player. Learn a level I (I or II, III or
 * less) tech of your choice belonging to that player for free. That player then learns a level I (...) tech of their choice
 * belonging to you for free."
 *
 * Each side gets a free tech grant (as Thomas Edison's), limited to the other's revealed techs of the allowed levels: the giver's
 * hidden techs are private, so never offered; a tech the receiver holds hidden still is, so the lists reveal nothing about it.
 * The lists are taken when the card is played. A grant is spent by revealing a tech that fits in a Start of Turn of the same turn,
 * so a player who has left theirs by then has to reopen it, and the public line says so.
 */

import { playerOf, withPlayerHand } from './assisted-core.js'
import { printedTechLevel } from './civ-starting-tech.js'
import { pyramidNoRoomReason } from './tech-pyramid.js'
import { err, ok } from './result.js'
import { openPhaseOf } from './sot.js'
import type { Result } from './result.js'
import type { GameState, Playerhand, TechGrant } from './state.js'
import { turnStatus } from './turn.js'

/** Thomas Edison's free tech has no level limit: the highest level of any tech. */
export const EDISON_MAX_LEVEL = 5

/** The cards of this kind and the highest tech level each exchanges. */
export const TECH_EXCHANGE_CARDS: ReadonlyMap<string, 1 | 2 | 3> = new Map([
  ['Exchange of Ideas', 1],
  ['Knowledge Shared', 2],
  ['Think Tank', 3],
])

/**
 * The tech names `receiver` may learn from `giver`: revealed, at most `maxLevel` by the level printed on the card (a civ's starting
 * tech is listed as level 1 whatever it is, so the level comes from the game data), not already revealed by the receiver, and with
 * room on the receiver's tech pyramid (a level II tech needs two more level I techs than level II ones, and so on). A tech the
 * receiver holds hidden is still offered, by the same tests: leaving it out would tell everyone, through the log and the card's status,
 * that they hold it. Revealing it with the grant just spends a grant on a tech they had already paid for. Only the receiver's revealed
 * techs (and blank occupants, whose row is public) are counted for the room, so a hidden tech changes nothing of what is offered.
 */
export function exchangeableTechs(giver: Playerhand, receiver: Playerhand, maxLevel: number): readonly string[] {
  const known = new Set(receiver.techsChosen.filter((tech) => !tech.hidden).map((tech) => tech.name))
  const seen = [...receiver.techsChosen.filter((tech) => !tech.hidden), ...receiver.pyramidPlacements.map((placement) => ({ slot: placement.slot }))]
  return giver.techsChosen
    .filter((tech) => {
      if (tech.hidden || known.has(tech.name)) return false
      const level = printedTechLevel(tech.name) ?? tech.level
      return level <= maxLevel && pyramidNoRoomReason(seen, level) === undefined
    })
    .map((tech) => tech.name)
    .sort((a, b) => a.localeCompare(b))
}

/** Whether some other player can swap techs with the player, one each way, for the list of playable cards. */
export function techExchangeHasPartner(state: GameState, player: Playerhand, name: string): boolean {
  const maxLevel = TECH_EXCHANGE_CARDS.get(name)
  if (maxLevel === undefined) return true
  return state.players.some(
    (other) =>
      other.playerId !== player.playerId &&
      exchangeableTechs(other, player, maxLevel).length > 0 &&
      exchangeableTechs(player, other, maxLevel).length > 0,
  )
}

export interface AppliedTechExchange {
  readonly state: GameState
  /** The player's own grant (`null` when the other has nothing to give) and the other player's (`null` when the player has nothing to give). */
  readonly grantId: string | null
  readonly exchange: { readonly otherId: string; readonly grantId: string } | null
  readonly said: string
}

const wordsOf = (names: readonly string[]): string => (names.length === 0 ? 'nothing' : names.join(', '))

export function applyTechExchange(
  state: GameState,
  player: Playerhand,
  name: string,
  target: Playerhand | undefined,
  requestId: string,
): Result<AppliedTechExchange | null, string> {
  const maxLevel = TECH_EXCHANGE_CARDS.get(name)
  if (maxLevel === undefined) return ok(null)
  if (target === undefined || target.playerId === player.playerId) return err(`Choose the other player ${name} exchanges a tech with.`)
  const mine = exchangeableTechs(target, player, maxLevel)
  const theirs = exchangeableTechs(player, target, maxLevel)
  // The two techs are learned together: with nothing to learn on one side, nothing is learned on the other either (human 2026-12-11)
  if (mine.length === 0 || theirs.length === 0) {
    const without = mine.length === 0 ? player : target
    const from = mine.length === 0 ? target : player
    return err(`${without.username} has no tech to learn from ${from.username}: ${from.username} has no revealed tech of level ${maxLevel} or lower that ${without.username} has not revealed and has room for on their tech pyramid. The exchange needs one on both sides.`)
  }
  const turnNumber = turnStatus(state).currentTurn
  const grantFor = (id: string, source: string, names: readonly string[]): TechGrant => ({ id, source, level: null, turnNumber, allowedTechNames: names })
  let next = state
  const grantId = requestId
  next = withPlayerHand(next, { ...(playerOf(next, player.playerId) ?? player), techGrants: [...player.techGrants, grantFor(grantId, name, mine)] })
  const otherGrantId = `${requestId}:exchange`
  const other = playerOf(next, target.playerId) ?? target
  next = withPlayerHand(next, { ...other, techGrants: [...other.techGrants, grantFor(otherGrantId, `${name}, played by ${player.username}`, theirs)] })
  return ok({
    state: next,
    grantId,
    exchange: { otherId: target.playerId, grantId: otherGrantId },
    said:
      `, exchanging techs with ${target.username}: ${player.username} may learn ${wordsOf(mine)} and ${target.username} may learn ${wordsOf(theirs)}, for free` +
      // The grant ends with the turn, and is used in Start of Turn: one who has ended it takes it back first
      (openPhaseOf(state, target.playerId) !== 'SOT' ? ` (${target.username} has ended Start of Turn: reopen Start of Turn to learn it this turn)` : ''),
  })
}

/**
 * The hand holding the other player's grant, found by the grant's id: a player who withdrew keeps their hand, and a replacement takes it
 * over under a new player id, so the id stored with the play may no longer be anyone's.
 */
function holderOf(state: GameState, grantId: string): Playerhand | undefined {
  return [...state.players, ...state.withdrawnPlayers].find((candidate) => candidate.techGrants.some((grant) => grant.id === grantId))
}

/** Why the other player's grant stops an undo, or `undefined`: a tech learned with it has to be removed first. */
export function techExchangeUndoBlock(state: GameState, name: string, exchange: { readonly otherId: string; readonly grantId: string }): string | undefined {
  const other = holderOf(state, exchange.grantId)
  const grant = other?.techGrants.find((candidate) => candidate.id === exchange.grantId)
  if (other === undefined || grant === undefined) return undefined
  return grant.usedFor === undefined
    ? undefined
    : `${other.username} learned ${grant.usedFor} with the free tech from ${name}. Remove it first, then undo this.`
}

/** Takes the other player's grant away again, from whoever holds it now (a player who withdrew included). */
export function undoTechExchange(state: GameState, exchange: { readonly otherId: string; readonly grantId: string }): GameState {
  const without = (hand: Playerhand): Playerhand => ({ ...hand, techGrants: hand.techGrants.filter((grant) => grant.id !== exchange.grantId) })
  const holds = (hand: Playerhand): boolean => hand.techGrants.some((grant) => grant.id === exchange.grantId)
  return {
    ...state,
    players: state.players.map((hand) => (holds(hand) ? without(hand) : hand)),
    withdrawnPlayers: state.withdrawnPlayers.map((hand) => (holds(hand) ? without(hand) : hand)),
  }
}
