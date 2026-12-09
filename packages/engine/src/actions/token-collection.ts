/**
 * A figure ends its move on a hut or village (issue #364): the token leaves the square for the player's
 * area and the card it gives goes into the hand.
 *
 * The player confirms first (the web asks), and the move is the ordinary `travelFigure`. The board then
 * holds two entries, in this order: the figure's move and the token's. The first board Undo puts the token
 * back and returns the card (`tokenCollections`), the second takes the move back, as the exploration does.
 * Flight cannot end on a hut or village, so it never collects one.
 *
 * An army that ends on a relic and is confirmed takes the marker off the board instead (`takeRelic`).
 */

import { performAssistedAction } from '../assisted.js'
import { IMMEDIATE_RELIC_CLAIMS } from '../assisted-relics.js'
import { mapCellOf } from '../blockade.js'
import { squareLabel } from '../build-options.js'
import type { EngineError } from '../errors.js'
import type { Result } from '../result.js'
import { ok } from '../result.js'
import type { EndedBattle, GameState } from '../state.js'
import { findPlayer } from '../state.js'
import { appendPublicLog } from '../log.js'
import { figureBelongsTo, occupancyOf } from '../movement.js'
import { mapTokensOf } from '../zheng-he.js'
import { removePiece, travelFigure } from './board.js'
import { collectMapToken } from './collect-token.js'
import { conquestCivOf, pendingConquestOf, withPendingConquest } from '../conquest.js'
import { figureKindOf } from '../disband.js'
import { initiateBattle } from './arena.js'
import type { TravelFigureInput } from './board.js'

export interface TravelCollectingInput extends TravelFigureInput {
  /** The player agreed to draw the hut or village the figure ends on. Without it the token stays where it is. */
  readonly collectToken?: boolean
  /**
   * An army that ends on a village fights the barbarians for it: the battle starts after the move and the token is never
   * collected by the move (the village is got from the conquest offer after a won battle, `conquest.ts`). Ignored for a scout,
   * a disbanding move, a square with another player's figures, a square without a village and while a battle is active.
   */
  readonly fightVillage?: boolean
  /**
   * Do not start the battle an army's move onto another player's figures starts (`contactBattleOpponent`). A group move sets it
   * for every figure but the lead, so the one battle starts once, when the army that leads the group is on the square.
   */
  readonly noContactBattle?: boolean
}

/** What the owner gains by removing a relic marker (Fame and Fortune p. 9, Wisdom and Warfare). */
const RELIC_GAINS: Readonly<Record<string, string>> = {
  'relics/atlantis': 'a free tech of their choice from the Start of Turn tab',
  'relics/school_of_confucius': 'Great Persons',
  'relics/seven_cities_of_gold': 'two investment markers for free from the Start of Turn tab',
  'relics/ark_of_the_covenant': 'two free culture track advances',
  'relics/attilas_village': 'two free units they have unlocked',
}

/** Another player's figures on the square: a battle comes first, so nothing is collected or taken until it is settled. */
function contested(state: GameState, input: TravelCollectingInput): boolean {
  const player = findPlayer(state, input.playerId)
  return player !== undefined && occupancyOf(state.board, player).foreign.has(`${input.column},${input.row}`)
}

/** The relic marker on the map square an army moves to, or `undefined` for a scout or a square without one. */
function relicForArmyAt(state: GameState, input: TravelCollectingInput) {
  const mover = state.board.pieces.find((piece) => piece.id === input.pieceId)
  if (mover === undefined || !mover.assetId.endsWith('army')) return undefined
  return state.board.pieces.find((piece) => {
    const cell = piece.category === 'relic' ? mapCellOf(state.board, piece) : null
    return cell !== null && cell.column === input.column && cell.row === input.row
  })
}

/**
 * A figure's move, with the hut or village it ends on collected when the player agreed. An army of a Roman or Chinese player
 * that ends on a village or (Romans) another player's city also records a pending conquest, which the next battle it wins
 * there may turn into an offer (`conquest.ts`).
 */
export function travelFigureCollecting(state: GameState, input: TravelCollectingInput): Result<GameState, EngineError> {
  const fights = fightsForVillage(state, input)
  const moved = travelAndCollect(state, fights ? { ...input, collectToken: false } : input)
  if (!moved.ok || input.disband === true) return moved
  // Judged on the board before the move: a village token that was collected on it is gone from the square now
  const conquest = pendingConquestOf(state, input.playerId, input.pieceId, { column: input.column, row: input.row })
  // A village drawn on the move is nothing left to offer, unless the civ has an extra reward (Roman advance, Chinese culture)
  const drawn = conquest?.kind === 'village' && !villageTokenAt(moved.value, input)
  const recorded =
    conquest === undefined || (drawn && conquestCivOf(findPlayer(state, input.playerId)) === undefined)
      ? moved.value
      : withPendingConquest(moved.value, conquest)
  if (!fights) {
    // An army that has ended its move on another player's figures is in a battle with them, started at once
    const opponentId = input.noContactBattle === true ? undefined : contactBattleOpponent(state, recorded, input)
    if (opponentId === undefined) return ok(recorded)
    const started = initiateBattle(recorded, { initiatorId: input.playerId, opponentId })
    // A battle that cannot start (a player who has left) leaves the move as it was: the players settle it by hand
    return started.ok && started.value.battle !== null ? ok(tagStartedBattle(started.value, recorded.endedBattle)) : ok(recorded)
  }
  // The army stands on the village: the fight for it starts at once, against the barbarians
  return initiateBattle(recorded, { initiatorId: input.playerId, opponentId: 'barbarians' })
}

const villageTokenAt = (state: GameState, input: TravelCollectingInput): boolean =>
  mapTokensOf(state.board).some(
    (token) => token.sheet === 'VILLAGES' && token.cell.column === input.column && token.cell.row === input.row,
  )

/**
 * Records the battle a move started (server only, `startedBattles`) and counts the log through the battle's line on the move's
 * board entry, so the board Undo of the move can end the battle again (`undoOneBoardChange`).
 */
function tagStartedBattle(state: GameState, endedBefore: EndedBattle | null): GameState {
  const last = state.board.history.at(-1)
  if (last === undefined || state.battle === null) return state
  const entry = { ...last, logLength: state.log.length }
  return {
    ...state,
    board: { ...state.board, history: [...state.board.history.slice(0, -1), entry] },
    // Only one battle is on at a time, so the record of an earlier one can never be used again
    startedBattles: [{ historyId: last.id, battleId: state.battle.id, endedBefore }],
  }
}

/**
 * The player an army has met by ending its move on their figures, or `undefined` when no battle starts: a scout and a disbanding
 * move never fight, a battle may already be on, and a square with figures of more than one other player is left to the players.
 */
function contactBattleOpponent(before: GameState, moved: GameState, input: TravelCollectingInput): string | undefined {
  if (input.disband === true || before.battle !== null) return undefined
  const mover = before.board.pieces.find((piece) => piece.id === input.pieceId)
  if (mover === undefined || figureKindOf(mover) !== 'army') return undefined
  const owners = new Set<string>()
  for (const piece of moved.board.pieces) {
    if (piece.category !== 'figure' || piece.id === mover.id) continue
    const cell = mapCellOf(moved.board, piece)
    if (cell === null || cell.column !== input.column || cell.row !== input.row) continue
    const owner = moved.players.find((candidate) => figureBelongsTo(candidate, piece))
    // Figures that are nobody's (or the mover's own) are no opponent
    if (owner !== undefined && owner.playerId !== input.playerId) owners.add(owner.playerId)
  }
  return owners.size === 1 ? [...owners][0] : undefined
}

/** Whether this move is an army's fight for the village it ends on (`fightVillage`). */
function fightsForVillage(state: GameState, input: TravelCollectingInput): boolean {
  if (input.fightVillage !== true || input.disband === true || state.battle !== null) return false
  const mover = state.board.pieces.find((piece) => piece.id === input.pieceId)
  if (mover === undefined || figureKindOf(mover) !== 'army') return false
  return villageTokenAt(state, input) && !contested(state, input)
}

function travelAndCollect(state: GameState, input: TravelCollectingInput): Result<GameState, EngineError> {
  const collecting = input.collectToken === true && input.disband !== true && !contested(state, input)
  const relic = collecting ? relicForArmyAt(state, input) : undefined
  const travelled = travelFigure(state, relic === undefined ? input : { ...input, endsMove: true })
  if (relic !== undefined) return travelled.ok ? takeRelic(travelled.value, input, relic.id) : travelled
  if (!travelled.ok || !collecting) return travelled
  const moved = travelled.value
  const token = mapTokensOf(moved.board).find(
    (candidate) => candidate.cell.column === input.column && candidate.cell.row === input.row,
  )
  if (token === undefined) return travelled
  const collected = collectMapToken(moved, input.playerId, token, { at: input.at, chineseCulture: true })
  return collected === undefined ? travelled : ok(collected)
}

/**
 * An army ended its move on a relic: the marker leaves the board as the next history entry, credited to the
 * player (`relicTakenBlock` reads that), so the first board Undo puts it back. Atlantis and the Seven Cities of
 * Gold are claimed from the Start of Turn tab; the others are claimed from a button in any tab, and the one that
 * needs no choice (the Ark's first advance, the School of Confucius) is claimed here, at once. A claim that is
 * stopped, a hand over its size say, leaves its button with the reason.
 */
function takeRelic(moved: GameState, input: TravelCollectingInput, relicId: string): Result<GameState, EngineError> {
  const relic = moved.board.pieces.find((piece) => piece.id === relicId)
  const player = findPlayer(moved, input.playerId)
  if (relic === undefined || player === undefined) return ok(moved)
  const removed = removePiece(moved, { playerId: input.playerId, pieceId: relicId, ...(input.at === undefined ? {} : { at: input.at }) })
  if (!removed.ok) return ok(moved)
  const gain = RELIC_GAINS[relic.assetId]
  const said = `took the ${relic.label} relic on ${squareLabel({ column: input.column, row: input.row })}` + (gain === undefined ? '' : `, gaining ${gain}`)
  const logged = appendPublicLog(removed.value, player.username, player.playerId, said)
  const claim = IMMEDIATE_RELIC_CLAIMS[relic.assetId]
  const takenAt = removed.value.board.history.at(-1)?.id
  if (claim === undefined || takenAt === undefined) return ok(logged)
  const claimed = performAssistedAction(logged, {
    playerId: input.playerId,
    action: claim,
    requestId: `relic:${takenAt}`,
    ...(input.at === undefined ? {} : { at: input.at }),
  })
  return ok(claimed.ok ? claimed.value : logged)
}
