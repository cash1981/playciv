/**
 * What the computer can do, as plain data (issue #195). Every kind names a function a person's own request runs too, so the
 * computer has no power of its own and every rule check applies to it.
 */

import { placeUnitInArena, endBattleAction, endBattleTurn, sunTzuPass, zhukovWound } from '../actions/arena.js'
import { movePiece } from '../actions/board.js'
import { discardBarbarians, drawUnitsForBattle } from '../actions/draw.js'
import { nothingLeftInBattle } from './battle.js'
import { chooseSocialPolicy, chooseTech, discardItem, removeSocialPolicy, revealItem, revealSocialPolicy, revealTech } from '../actions/player.js'
import { beginExploration, chooseTile } from '../actions/tile-choice.js'
import { travelGroup } from '../actions/travel-group.js'
import { travelFigureCollecting } from '../actions/token-collection.js'
import { markNoResearch, markPhasesDone, unmarkPhaseDone } from '../actions/turn.js'
import { vote } from '../actions/undo.js'
import { performAssistedAction } from '../assisted.js'
import type { AssistedPayload } from '../assisted-core.js'
import type { BattleSideId } from '../battle.js'
import type { Cell } from '../blockade.js'
import { repositionBuiltFigure } from '../build-reposition.js'
import { squareCentre } from '../build-options.js'
import type { EngineError } from '../errors.js'
import { passKillCancel } from '../great-person-kill.js'
import { dismissLoot, takeLoot } from '../loot.js'
import type { LootEffect } from '../loot.js'
import { err } from '../result.js'
import type { Result } from '../result.js'
import { countSetupTrade, placeSetupFigure, placeSetupWonder, setCapital } from '../setup.js'
import type { SetCapitalInput } from '../setup.js'
import type { AssistedActionKind, GameState } from '../state.js'
import { transitionTradeOffer } from '../trade-offers.js'
import type { TurnPhase } from '../turn.js'
import type { SheetName } from '../sheet-name.js'

type Square = { readonly column: number; readonly row: number }

export type ComputerMove =
  | { readonly kind: 'revealCivilization'; readonly itemNumber: number }
  | { readonly kind: 'revealPerson'; readonly itemNumber: number }
  | ({ readonly kind: 'setCapital' } & Pick<SetCapitalInput, 'column' | 'row' | 'direction'>)
  | ({ readonly kind: 'setupFigure'; readonly figure: 'army' | 'scout' | 'white' } & Square)
  | ({ readonly kind: 'setupWonder' } & Square)
  | { readonly kind: 'setupTrade' }
  | { readonly kind: 'choosePolicy'; readonly name: string }
  | { readonly kind: 'revealPolicy'; readonly name: string }
  | { readonly kind: 'returnPolicy'; readonly name: string }
  /** Bureaucracy: its button and the switch it allows, as one move, so that the switch is what is weighed. */
  | { readonly kind: 'switchPolicy'; readonly from: string; readonly to: string }
  | { readonly kind: 'action'; readonly action: AssistedActionKind; readonly payload?: AssistedPayload }
  | ({ readonly kind: 'reposition'; readonly pieceId: string } & Square)
  | ({ readonly kind: 'placeGreatPerson'; readonly pieceId: string } & Square)
  | ({ readonly kind: 'explore'; readonly pieceIds: readonly string[] } & Square)
  | ({ readonly kind: 'travel'; readonly pieceIds: readonly string[]; readonly route: readonly Cell[] } & Square)
  | { readonly kind: 'chooseTile'; readonly offerId: number; readonly choice: 0 | 1 }
  | { readonly kind: 'research'; readonly techName: string }
  | { readonly kind: 'revealTech'; readonly techName: string }
  | { readonly kind: 'endPhase'; readonly phase: TurnPhase; readonly turnNumber: number }
  | { readonly kind: 'drawBattlehand'; readonly units: number }
  | { readonly kind: 'placeUnit'; readonly unitId: string; readonly side: BattleSideId; readonly position: number; readonly attack: number; readonly health: number }
  | { readonly kind: 'endBattleTurn' }
  | { readonly kind: 'endBattle' }
  | { readonly kind: 'sunTzuPass' }
  | { readonly kind: 'zhukovWound'; readonly arenaUnitId: string }
  | { readonly kind: 'discardBarbarians' }
  /** Takes Start of Turn back, as a person's Reopen does: to learn a free tech another player gave after it was ended. */
  | { readonly kind: 'reopenStart'; readonly turnNumber: number }
  | { readonly kind: 'takeLoot'; readonly claimId: string; readonly effect: LootEffect }
  | { readonly kind: 'dismissLoot'; readonly claimId: string }
  | { readonly kind: 'discardCard'; readonly sheetName: SheetName; readonly itemNumber: number; readonly name: string }
  | { readonly kind: 'voteUndo'; readonly logId: string; readonly agree: boolean }
  | { readonly kind: 'declineTrade'; readonly offerId: string }
  | { readonly kind: 'passKill'; readonly recordId: string }

/** A marker is put on a square as a building is: centred on it. */
function placeGreatPerson(state: GameState, who: { readonly playerId: string; readonly at?: string }, pieceId: string, cell: Cell): Result<GameState, EngineError> {
  const marker = state.board.pieces.find((piece) => piece.id === pieceId)
  if (marker === undefined) return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId })
  const centre = squareCentre(state.board, cell)
  return movePiece(state, { ...who, pieceId, x: centre.x - marker.width / 2, y: centre.y - marker.height / 2 })
}

const requestIdOf = (state: GameState): string => `computer-${state.log.length}-${state.assistedActions.length}`

/** Runs `move` for `playerId`. The request id is made from the game itself, so the same move on the same game is the same request. */
export function applyComputerMove(state: GameState, playerId: string, move: ComputerMove, at?: string): Result<GameState, EngineError> {
  const who = { playerId, ...(at === undefined ? {} : { at }) }
  switch (move.kind) {
    case 'revealCivilization':
      return revealItem(state, { playerId, sheetName: 'CIV', itemNumber: move.itemNumber })
    case 'revealPerson':
      return revealItem(state, { playerId, sheetName: 'GREAT_PERSON', itemNumber: move.itemNumber })
    case 'setCapital':
      return setCapital(state, { ...who, column: move.column, row: move.row, ...(move.direction === undefined ? {} : { direction: move.direction }) })
    case 'setupFigure':
      return placeSetupFigure(state, { ...who, figure: move.figure, column: move.column, row: move.row })
    case 'setupWonder':
      return placeSetupWonder(state, { ...who, column: move.column, row: move.row })
    case 'setupTrade':
      return countSetupTrade(state, who)
    // Chosen and revealed as one move: no phase ends while one is face down, and what revealing does is part of what it weighs
    case 'choosePolicy': {
      const chosen = chooseSocialPolicy(state, { playerId, name: move.name })
      return chosen.ok ? revealSocialPolicy(chosen.value, { playerId, name: move.name }) : chosen
    }
    case 'revealPolicy':
      return revealSocialPolicy(state, { playerId, name: move.name })
    case 'returnPolicy':
      return removeSocialPolicy(state, { playerId, name: move.name })
    case 'switchPolicy': {
      const used = performAssistedAction(state, { ...who, action: 'bureaucracy', requestId: requestIdOf(state) })
      if (!used.ok) return used
      const removed = removeSocialPolicy(used.value, { playerId, name: move.from })
      if (!removed.ok) return removed
      const chosen = chooseSocialPolicy(removed.value, { playerId, name: move.to })
      return chosen.ok ? revealSocialPolicy(chosen.value, { playerId, name: move.to }) : chosen
    }
    case 'action':
      return performAssistedAction(state, {
        ...who,
        action: move.action,
        requestId: requestIdOf(state),
        ...(move.payload === undefined ? {} : { payload: move.payload }),
      })
    case 'placeGreatPerson':
      return placeGreatPerson(state, who, move.pieceId, move)
    case 'reposition':
      return repositionBuiltFigure(state, { ...who, pieceId: move.pieceId, column: move.column, row: move.row })
    case 'chooseTile':
      return chooseTile(state, playerId, move.offerId, move.choice)
    case 'explore':
      return beginExploration(state, { ...who, pieceIds: move.pieceIds, column: move.column, row: move.row })
    case 'travel': {
      const [pieceId] = move.pieceIds
      const how = { ...who, column: move.column, row: move.row, route: move.route, collectToken: true, fightVillage: true }
      return move.pieceIds.length === 1 && pieceId !== undefined
        ? travelFigureCollecting(state, { ...how, pieceId })
        : travelGroup(state, { ...how, pieceIds: move.pieceIds })
    }
    case 'research':
      return chooseTech(state, { playerId, techName: move.techName })
    case 'revealTech':
      return revealTech(state, { ...who, techName: move.techName })
    case 'endPhase':
      if (move.phase === 'RESEARCH') {
        // Says so in the log as a person's "No research" does; refused where a tech was chosen
        const none = markNoResearch(state, { ...who, turnNumber: move.turnNumber })
        if (none.ok) return none
      }
      return markPhasesDone(state, { ...who, turnNumber: move.turnNumber, upToPhase: move.phase })
    case 'drawBattlehand':
      return drawUnitsForBattle(state, { playerId, numberOfDraws: move.units })
    case 'placeUnit':
      return placeUnitInArena(state, { playerId, unitId: move.unitId, side: move.side, position: move.position, attack: move.attack, health: move.health })
    case 'endBattleTurn': {
      const ended = endBattleTurn(state, { playerId })
      const battle = state.battle
      if (!ended.ok || battle === null || ended.value.battle === null) return ended
      // An opponent with nothing left to do is not waited for: the turn stays with the computer
      const rival = battle.attacker.playerId === playerId ? battle.defender : battle.attacker
      if (rival.kind !== 'player' || !nothingLeftInBattle(ended.value, rival.playerId)) return ended
      return { ...ended, value: { ...ended.value, battle: { ...ended.value.battle, turn: battle.turn } } }
    }
    case 'endBattle':
      return endBattleAction(state, who)
    case 'sunTzuPass':
      return sunTzuPass(state, { playerId })
    case 'zhukovWound':
      return zhukovWound(state, { playerId, arenaUnitId: move.arenaUnitId })
    case 'reopenStart':
      return unmarkPhaseDone(state, { playerId, turnNumber: move.turnNumber, phase: 'SOT' })
    case 'discardBarbarians':
      return discardBarbarians(state, playerId)
    case 'takeLoot':
      return takeLoot(state, { playerId, claimId: move.claimId, effect: move.effect })
    case 'dismissLoot':
      return dismissLoot(state, { playerId, claimId: move.claimId })
    case 'discardCard':
      return discardItem(state, { playerId, sheetName: move.sheetName, itemNumber: move.itemNumber, name: move.name })
    case 'voteUndo':
      return vote(state, { ...who, logId: move.logId, vote: move.agree })
    case 'declineTrade':
      return transitionTradeOffer(state, { actorId: playerId, offerId: move.offerId, action: 'decline', requestId: `computer-${move.offerId}`, ...(at === undefined ? {} : { at }) })
    case 'passKill':
      return passKillCancel(state, { ...who, recordId: move.recordId })
  }
}
