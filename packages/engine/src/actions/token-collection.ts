/**
 * A figure ends its move on a hut or village (issue #364): the token leaves the square for the player's
 * area and the card it gives goes into the hand.
 *
 * The player confirms first (the web asks), and the move is the ordinary `travelFigure`. The board then
 * holds two entries, in this order: the figure's move and the token's. The first board Undo puts the token
 * back and returns the card (`tokenCollections`), the second takes the move back, as the exploration does.
 * With Flight an army may fly over a hut or village, or land on it, which ends the move: a hut is collected and a
 * village fought for as usual. Which of them a scout may enter: `scoutForbiddenSquares`.
 *
 * An army that ends on a relic and is confirmed takes the marker off the board instead (`takeRelic`).
 */

import { performAssistedAction } from '../assisted.js'
import { IMMEDIATE_RELIC_CLAIMS } from '../assisted-relics.js'
import { mapCellOf } from '../blockade.js'
import { squareLabel } from '../build-options.js'
import type { EngineError } from '../errors.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import type { GameState } from '../state.js'
import { findPlayer, withPlayer } from '../state.js'
import { planSacrifice, sacrificeGrant } from '../russian-sacrifice.js'
import { appendPublicLog } from '../log.js'
import { figureBelongsTo } from '../movement.js'
import { mapTokensOf } from '../zheng-he.js'
import { armyContactOpponent, removePiece, tagStartedBattle, travelFigure } from './board.js'
import { collectMapToken } from './collect-token.js'
import { pendingConquestOf, withPendingConquest } from '../conquest.js'
import { enemyCityCentredAt, figureKindOf } from '../disband.js'
import { initiateBattle } from './arena.js'
import { killScoutsAlone } from '../loot-board.js'
import type { TravelFigureInput } from './board.js'

export interface TravelCollectingInput extends TravelFigureInput {
  /** The player agreed to draw the hut or village the figure ends on. Without it the token stays where it is. */
  readonly collectToken?: boolean
  /**
   * The player takes the fight for the village the army ends on: the battle starts after the move and the token is never
   * collected by the move (the village is got from the conquest offer after a won battle, `conquest.ts`). Such a move is
   * refused without it (`mustFightForVillage`). Ignored for a scout, a disbanding move, a square with another player's
   * figures, a square without a village and while a battle is active.
   */
  readonly fightVillage?: boolean
  /**
   * Do not start the battle an army's move onto another player's figures starts (`contactBattleOpponent`). A group move sets it
   * for every figure but the lead, so the one battle starts once, when the army that leads the group is on the square.
   */
  readonly noContactBattle?: boolean
  /**
   * The Russians' sacrifice (`russian-sacrifice.ts`): the figure moves onto the centre of another player's city and is sacrificed
   * there, for a free tech of the city's owner, instead of attacking. No battle starts. Only for a single figure, not a disbanding move.
   */
  readonly sacrifice?: boolean
}

/** What the owner gains by removing a relic marker (Fame and Fortune p. 9, Wisdom and Warfare). */
const RELIC_GAINS: Readonly<Record<string, string>> = {
  'relics/atlantis': 'a free tech of their choice from the Start of Turn tab',
  'relics/school_of_confucius': 'Great Persons',
  'relics/seven_cities_of_gold': 'two investment markers for free from the Start of Turn tab',
  'relics/ark_of_the_covenant': 'two free culture track advances',
  'relics/attilas_village': 'two free units they have unlocked',
}

/**
 * Another player's armies (or Great Persons) on the square: a battle comes first, so nothing is collected or taken until it is
 * settled. A scout is taken without a battle, so a lone enemy scout is no obstacle: the move may fight for the village or take the
 * token, and the scout is removed by hand.
 */
function contested(state: GameState, input: TravelCollectingInput): boolean {
  const player = findPlayer(state, input.playerId)
  if (player === undefined) return false
  return state.board.pieces.some((piece) => {
    if (piece.category !== 'figure' || figureBelongsTo(player, piece) || figureKindOf(piece) === 'scout') return false
    const cell = mapCellOf(state.board, piece)
    return cell !== null && cell.column === input.column && cell.row === input.row
  })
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

/** {@link travelAndSettle}, and the walk's own entry says so when arriving did something (`BoardHistoryEntry.eventful`). */
export function travelFigureCollecting(state: GameState, input: TravelCollectingInput): Result<GameState, EngineError> {
  const result = travelAndSettle(state, input)
  if (!result.ok) return result
  const next = result.value
  const moveAt = state.board.history.length
  // A token, a relic or a killed scout is a board entry of its own after the walk's
  const eventful = state.battle === null && next.battle !== null ? true as const : next.board.history[moveAt + 1]?.id
  if (eventful === undefined) return result
  const history = next.board.history.map((entry, index) => index === moveAt ? { ...entry, eventful } : entry)
  return ok({ ...next, board: { ...next.board, history } })
}

/**
 * A figure's move, with the hut or village it ends on collected when the player agreed. An army of a Roman or Chinese player
 * that ends on a village or (Romans) another player's city also records a pending conquest, which the next battle it wins
 * there may turn into an offer (`conquest.ts`).
 */
function travelAndSettle(state: GameState, input: TravelCollectingInput): Result<GameState, EngineError> {
  if (input.sacrifice === true) return sacrificeInCity(state, input)
  const scout = state.board.pieces.find((candidate) => candidate.id === input.pieceId)
  const owner = findPlayer(state, input.playerId)
  if (scout !== undefined && figureKindOf(scout) === 'scout' && owner?.color != null && enemyCityCentredAt(state.board, owner.color, { column: input.column, row: input.row }) !== undefined) {
    return err({ kind: 'FIGURE_MOVE_ILLEGAL', reason: "A scout does not enter another player's city: only a Russian scout does, to be sacrificed there for a tech." })
  }
  const fights = fightsForVillage(state, input)
  if (!fights && mustFightForVillage(state, input)) {
    return err({
      kind: 'FIGURE_MOVE_ILLEGAL',
      reason: state.battle === null
        ? 'An army that ends on a village must fight the barbarians for it.'
        : 'An army that ends on a village must fight the barbarians for it. End the battle that is on first.',
    })
  }
  const historyBefore = state.board.history.length
  const moved = travelAndCollect(state, fights ? { ...input, collectToken: false } : input)
  if (!moved.ok || input.disband === true) return moved
  // Judged on the board before the move: a village token that was collected on it is gone from the square now
  const conquest = pendingConquestOf(state, input.playerId, input.pieceId, { column: input.column, row: input.row })
  // A village drawn on the move (only the Zulu do that) leaves nothing to offer
  const drawn = conquest?.kind === 'village' && !villageTokenAt(moved.value, input)
  const recorded = conquest === undefined || drawn ? moved.value : withPendingConquest(moved.value, conquest)
  if (!fights) {
    // An army that has ended its move on another player's figures is in a battle with them, started at once
    const opponentId = input.noContactBattle === true ? undefined : contactBattleOpponent(state, recorded, input)
    // An army that ends alone with enemy scouts kills them at once, with no battle, and gets their loot (`loot-board.ts`). It
    // needs no battle, so a battle that is on (between anyone) does not stop it; a move of a group's other figures does not kill
    if (opponentId === undefined) {
      const lootable = input.noContactBattle !== true
      return ok(lootable ? killScoutsAlone(recorded, { playerId: input.playerId, pieceId: input.pieceId, historyBefore, at: input.at }) : recorded)
    }
    const started = initiateBattle(recorded, { initiatorId: input.playerId, opponentId })
    // A battle that cannot start (a player who has left) leaves the move as it was: the players settle it by hand
    return started.ok && started.value.battle !== null ? ok(tagStartedBattle(started.value, recorded.endedBattle, input.pieceId)) : ok(recorded)
  }
  // The army stands on the village: the fight for it starts at once, against the barbarians
  const fought = initiateBattle(recorded, { initiatorId: input.playerId, opponentId: 'barbarians' })
  return fought.ok ? ok(tagStartedBattle(fought.value, recorded.endedBattle, input.pieceId)) : fought
}

/**
 * The Russian sacrifice: the move, then the figure's removal as the next board entry, then the free tech. The entries are undone
 * one at a time (`undoSacrifice` in `board.ts` takes the removal and the tech back first). Refused before anything is changed.
 */
function sacrificeInCity(state: GameState, input: TravelCollectingInput): Result<GameState, EngineError> {
  const player = findPlayer(state, input.playerId)
  const piece = state.board.pieces.find((candidate) => candidate.id === input.pieceId)
  if (player === undefined || piece === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  if (input.disband === true || state.battle !== null) {
    return err({ kind: 'FIGURE_MOVE_ILLEGAL', reason: 'A figure cannot be sacrificed while disbanding or while a battle is on.' })
  }
  const plan = planSacrifice(state, player, piece, { column: input.column, row: input.row })
  if (!plan.ok) return err({ kind: 'FIGURE_MOVE_ILLEGAL', reason: plan.reason })
  const moved = travelFigure(state, input)
  if (!moved.ok) return moved
  const removed = removePiece(moved.value, { playerId: input.playerId, pieceId: input.pieceId, ...(input.at === undefined ? {} : { at: input.at }) })
  if (!removed.ok) return removed
  const historyId = removed.value.board.history.at(-1)?.id
  const holder = findPlayer(removed.value, input.playerId)
  if (historyId === undefined || holder === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.pieceId })
  const granted = withPlayer(removed.value, { ...holder, techGrants: [...holder.techGrants, sacrificeGrant(removed.value, holder, historyId, plan.techNames)] })
  const logged = appendPublicLog(
      granted,
      player.username,
      player.playerId,
      `sacrificed ${piece.label} in ${plan.owner.username}'s city on ${squareLabel({ column: input.column, row: input.row })} to research a tech of ${plan.owner.username}'s for free (${plan.techNames.join(', ')})`,
    )
  // The log is counted into the removal's entry, so the Undo can tell what has been done since
  const last = logged.board.history.at(-1)
  return ok(last === undefined ? logged : { ...logged, board: { ...logged.board, history: [...logged.board.history.slice(0, -1), { ...last, logLength: logged.log.length }] } })
}

const villageTokenAt = (state: GameState, input: TravelCollectingInput): boolean =>
  mapTokensOf(state.board).some(
    (token) => token.sheet === 'VILLAGES' && token.cell.column === input.column && token.cell.row === input.row,
  )

/**
 * The player an army has met by ending its move on their armies, or `undefined` when no battle starts: a scout never fights
 * and is taken without a battle, as is a square with only scouts on it, a disbanding move never fights, a battle may already
 * be on, and a square with armies of more than one other player is left to the players.
 */
function contactBattleOpponent(before: GameState, moved: GameState, input: TravelCollectingInput): string | undefined {
  if (input.disband === true || before.battle !== null) return undefined
  // Scouts are killed and taken without a battle (human, 2026-12-09), so they never start one
  return armyContactOpponent(moved, input.pieceId, input.playerId)
}

/**
 * Whether this move ends an army on a village it has to fight for (human, 2026-12-26): every army but the Zulu's, who
 * draw villages free (ruling 113). Not a disbanding move, nor a square with another player's figures. A move marked
 * `noContactBattle` starts no fight either: the other figures of a group, whose lead army answers for it, and a card that
 * makes a figure walk only as far as a square, which leaves a village where it is (`pull-back.ts`).
 */
function mustFightForVillage(state: GameState, input: TravelCollectingInput): boolean {
  if (input.disband === true || input.noContactBattle === true) return false
  const mover = state.board.pieces.find((piece) => piece.id === input.pieceId)
  if (mover === undefined || figureKindOf(mover) !== 'army') return false
  if (findPlayer(state, input.playerId)?.civilization?.name === 'Zulu') return false
  return villageTokenAt(state, input) && !contested(state, input)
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
