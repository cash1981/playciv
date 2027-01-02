/**
 * The turn actions: marking phases done, taking one back, and posting an order.
 *
 * None of them require it to be the caller's turn: there is no baton, and
 * players work on their own turn independently. The email for a posted order is
 * not sent here; notification belongs in the server package.
 */

import type { EngineError } from '../errors.js'
import { appendLog } from '../log.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import type { GameState, LogType, Playerhand } from '../state.js'
import { findPlayer, hasUserAccess, withPlayer } from '../state.js'
import { figuresToPlaceGateOf } from '../build-reposition.js'
import { finishSetup, setupGateOf } from '../setup.js'
import { unrevealedPolicies } from '../social-policy-slots.js'
import { collectTradeForTurn, undoTradeCollection } from '../trade-collection.js'
import type { PlayerTurn, TurnPhase } from '../turn.js'
import {
  TURN_PHASES,
  createPlayerTurn,
  gameHasStarted,
  publicTurnKey,
  publicTurn,
  sameTurn,
  turnStatus,
  TURN_PHASE_LABEL,
} from '../turn.js'
import { revealLateResearch, startMissingTurns } from './new-turn.js'

type ActionResult = Result<GameState, EngineError>

/** The log type of each phase. */
const PHASE_LOG_TYPE: Readonly<Record<TurnPhase, LogType>> = {
  SOT: 'SOT',
  TRADE: 'TRADE',
  CM: 'CM',
  MOVEMENT: 'MOVEMENT',
  RESEARCH: 'RESEARCH',
}

/** The caller's own hand, once the game has started. */
function requireAccess(
  state: GameState,
  playerId: string,
): Result<Playerhand, EngineError> {
  if (!hasUserAccess(state, playerId)) return err({ kind: 'NO_ACCESS', playerId })
  const player = findPlayer(state, playerId)
  if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId })
  // A table that is not full has no turn to write orders for or to mark done
  if (!gameHasStarted(state)) return err({ kind: 'GAME_NOT_STARTED' })
  return ok(player)
}

/** Replaces one player's turn (creating it when missing) and keeps the public copy in step. */
function withPlayerTurn(state: GameState, player: Playerhand, updated: PlayerTurn): GameState {
  const exists = player.playerTurns.some((turn) => sameTurn(turn, updated))
  const playerTurns = exists
    ? player.playerTurns.map((turn) => (sameTurn(turn, updated) ? updated : turn))
    : [...player.playerTurns, updated]
  return {
    ...withPlayer(state, { ...player, playerTurns }),
    publicTurns: { ...state.publicTurns, [publicTurnKey(updated)]: publicTurn(updated) },
  }
}

const findOrCreateTurn = (player: Playerhand, turnNumber: number): PlayerTurn => {
  const existing = player.playerTurns.find((turn) => turn.turnNumber === turnNumber)
  // Java set the username again, in case the player had been replaced
  return { ...(existing ?? createPlayerTurn(player.username, turnNumber)), username: player.username }
}

/**
 * Adds the city trade to the player's stored trade once, when Start of Turn is
 * marked done (or, for a turn saved before this rule, when Trade is first marked
 * done). Marking Trade done after that changes nothing.
 */
function collectTradeAtTradeStart(
  state: GameState,
  player: Playerhand,
  turn: PlayerTurn,
  newlyDone: readonly TurnPhase[],
): { readonly player: Playerhand; readonly turn: PlayerTurn } {
  if (!newlyDone.includes('SOT') && !newlyDone.includes('TRADE')) return { player, turn }
  if (turn.turnNumber !== turnStatus(state).currentTurn) return { player, turn }
  return collectTradeForTurn(state, player, turn)
}

export interface MarkPhasesDoneInput {
  readonly playerId: string
  readonly turnNumber: number
  /** This phase and every phase before it are marked done. */
  readonly upToPhase: TurnPhase
  /** ISO timestamp for the board history when this starts a new turn. */
  readonly at?: string
}

/**
 * Marks every phase up to and including `upToPhase` done, so a player who has
 * played through Movement in one go says so once. Creates the turn when the
 * player has nothing saved for it. Marking what is already done changes and
 * logs nothing.
 *
 * Start of Turn is the one phase that needs setup to be finished first (issue #374),
 * whichever phase `upToPhase` names. When the gate lets it through, the setup record
 * says so, so a later board edit cannot close it again.
 *
 * No phase is ended while a chosen social policy is still face down.
 */
export function markPhasesDone(state: GameState, input: MarkPhasesDoneInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const first = access.value

  const turn = findOrCreateTurn(first, input.turnNumber)
  const phases = TURN_PHASES.slice(0, TURN_PHASES.indexOf(input.upToPhase) + 1)
  const newlyDone = phases.filter((phase) => turn.done[phase] !== true)
  if (newlyDone.length === 0) return ok(state)

  const endsStartOfTurn = newlyDone.includes('SOT')
  if (endsStartOfTurn) {
    const reason = setupGateOf(state, first)
    if (reason !== undefined) return err({ kind: 'SETUP_INCOMPLETE', reason })
    // A figure still on the centre of a city founded this turn has to be put in the outskirts first
    const unplaced = figuresToPlaceGateOf(state, first)
    if (unplaced !== undefined) return err({ kind: 'FIGURES_NOT_PLACED', reason: unplaced })
  }
  const hidden = unrevealedPolicies(first)
  if (hidden.length > 0) return err({ kind: 'SOCIAL_POLICY_HIDDEN', names: hidden })
  const opened = endsStartOfTurn ? finishSetup(state, input.playerId, input.at) : state
  const player = findPlayer(opened, input.playerId) ?? first

  const updated: PlayerTurn = {
    ...turn,
    done: {
      ...turn.done,
      ...Object.fromEntries(newlyDone.map((phase) => [phase, true])),
    },
  }
  const what =
    newlyDone.length === 1
      ? `${TURN_PHASE_LABEL[input.upToPhase]} phase`
      : `all phases up to ${TURN_PHASE_LABEL[input.upToPhase]}`
  const collected = collectTradeAtTradeStart(state, player, updated, newlyDone)
  // Ending Trade says what the turn's collection brought in (human, 2027-01-02); nothing when the number was set by hand
  const gained = newlyDone.includes('TRADE') ? collected.turn.tradeCollected : undefined
  const message = `Turn ${input.turnNumber} - ${player.username} marked ${what} done${gained === undefined ? '' : ` (${gained} trade)`}`
  const marked = appendLog(withPlayerTurn(opened, collected.player, collected.turn), {
    username: player.username,
    playerId: player.playerId,
    logType: PHASE_LOG_TYPE[input.upToPhase],
    privateLog: message,
    publicLog: message,
  })
  // Ending a phase seals what the player has done so far (#406): their Undo cannot take it back, and nothing undone
  // before it can be redone into the finished phase
  const sealed: GameState = {
    ...marked,
    board: {
      ...marked.board,
      history: marked.board.history.map((entry) => (entry.playerId === player.playerId && entry.phaseEnded !== true ? { ...entry, phaseEnded: true as const } : entry)),
      redo: [],
    },
  }
  const started = startMissingTurns(sealed, player.playerId, input.at)
  // Research that ends again after the next turn has started (it was reopened) still reveals its choices
  return ok(newlyDone.includes('RESEARCH') ? revealLateResearch(started, input.turnNumber, input.at) : started)
}

export interface MarkNoResearchInput {
  readonly playerId: string
  readonly turnNumber: number
  readonly at?: string
}

/**
 * "No research" (#414): the player says they research nothing this turn, which keeps their trade, and ends Research in
 * the same step. It is the Research phase's own End turn with a public line saying why, so nobody has to guess whether
 * a player skipped it. Refused once a tech is chosen in this turn's Research, and while an earlier phase is still open
 * (it would end those too). Pressing it again changes nothing.
 */
export function markNoResearch(state: GameState, input: MarkNoResearchInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const turn = findOrCreateTurn(player, input.turnNumber)
  if (turn.done.RESEARCH === true) return ok(state)
  if (Object.values(player.researchTurns).includes(input.turnNumber)) {
    return err({ kind: 'NO_RESEARCH_REFUSED', reason: 'You have already chosen a tech this turn. End turn instead, or remove it first.' })
  }
  if (TURN_PHASES.slice(0, -1).some((phase) => turn.done[phase] !== true)) {
    return err({ kind: 'NO_RESEARCH_REFUSED', reason: 'End your earlier phases first.' })
  }
  const message = `Turn ${input.turnNumber} - ${player.username} chose no research and retains ${player.stats.trade} trade`
  const logged = appendLog(state, {
    username: player.username,
    playerId: player.playerId,
    logType: PHASE_LOG_TYPE.RESEARCH,
    privateLog: message,
    publicLog: message,
  })
  return markPhasesDone(logged, { playerId: input.playerId, turnNumber: input.turnNumber, upToPhase: 'RESEARCH', ...(input.at === undefined ? {} : { at: input.at }) })
}

export interface UnmarkPhaseDoneInput {
  readonly playerId: string
  readonly turnNumber: number
  readonly phase: TurnPhase
}

/**
 * Takes one phase back to not done. There is no vote and later phases are left
 * as they are: the system only shows who is missing what, it does not enforce
 * an order.
 */
export function unmarkPhaseDone(state: GameState, input: UnmarkPhaseDoneInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const turn = player.playerTurns.find((candidate) => candidate.turnNumber === input.turnNumber)
  if (turn === undefined) return err({ kind: 'TURN_NOT_FOUND', turnNumber: input.turnNumber })
  if (turn.done[input.phase] !== true) return ok(state)

  const updated: PlayerTurn = { ...turn, done: { ...turn.done, [input.phase]: false } }
  const reverted =
    input.phase === 'SOT' &&
    input.turnNumber === turnStatus(state).currentTurn &&
    !Object.keys(state.turnStarters).some((turnNumber) => Number(turnNumber) > input.turnNumber)
      ? undoTradeCollection(player, updated)
      : { player, turn: updated }
  const message = `Turn ${input.turnNumber} - ${player.username} marked ${TURN_PHASE_LABEL[input.phase]} phase not done`
  return ok(
    appendLog(withPlayerTurn(state, reverted.player, reverted.turn), {
      username: player.username,
      playerId: player.playerId,
      logType: PHASE_LOG_TYPE[input.phase],
      privateLog: message,
      publicLog: message,
    }),
  )
}

export interface PostOrderInput {
  readonly playerId: string
  readonly turnNumber: number
  readonly phase: TurnPhase
  readonly markdown: string
  /** ISO timestamp for this order, supplied by the caller. */
  readonly at: string
}

/**
 * Writes the order for a phase and publishes it in one step: `orders[phase]` is
 * the newest text and `history` keeps every version. A phase can take several orders. It does not mark
 * the phase done.
 */
export function postOrder(state: GameState, input: PostOrderInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const turn = findOrCreateTurn(player, input.turnNumber)
  const revisionPhases = turn.revisionPhases?.filter((phase) => phase !== input.phase)
  const updated: PlayerTurn = {
    ...turn,
    ...(revisionPhases === undefined ? {} : { revisionPhases, needsRevision: revisionPhases.length > 0 }),
    orders: { ...turn.orders, [input.phase]: input.markdown },
    revealed: { ...turn.revealed, [input.phase]: true },
    history: {
      ...turn.history,
      [input.phase]: [...turn.history[input.phase], { markdown: input.markdown, at: input.at }],
    },
  }
  // The text stays out of the log, as with a reveal: it is in the published
  // history and in the timeline.
  const message = `Turn ${input.turnNumber} - ${player.username} posted an order for ${TURN_PHASE_LABEL[input.phase]} phase`
  return ok(
    appendLog(withPlayerTurn(state, player, updated), {
      username: player.username,
      playerId: player.playerId,
      logType: PHASE_LOG_TYPE[input.phase],
      privateLog: message,
      publicLog: message,
    }),
  )
}
