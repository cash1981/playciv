/**
 * An army put on another player's figures without walking there, by a city's production or by moving a figure just built:
 * "the battle takes place immediately" (FAQ; rulings 19 and 190), and lone scouts are destroyed and looted. The player who
 * put it there attacks. What it did is kept on the action's record (`fought`): such a figure stays, and nothing is refunded
 * once it has killed scouts or its battle has been fought.
 */
import { initiateBattle } from './actions/arena.js'
import { armyContactOpponent, battleHasBegun, endStartedBattle } from './actions/board.js'
import { countLinesIn } from './assisted-culture.js'
import { mapCellOf } from './blockade.js'
import { battleSquareOf, killScoutsAlone } from './loot-board.js'
import { figureBelongsTo } from './movement.js'
import type { AssistedActionRecord, BuiltArmyFight, GameState } from './state.js'

/** The other players who have an army on the cell. */
export function enemyArmiesOn(state: GameState, playerId: string, cell: { readonly column: number; readonly row: number }) {
  return state.players.filter((other) => other.playerId !== playerId && state.board.pieces.some((piece) => {
    const at = piece.category === 'figure' && !piece.assetId.endsWith('scout') ? mapCellOf(state.board, piece) : null
    return at !== null && at.column === cell.column && at.row === cell.row && figureBelongsTo(other, piece)
  }))
}

/** Why an army cannot be put on the cell now: it would fight at once, and another battle is still on. */
export function builtArmyRefusal(state: GameState, playerId: string, cell: { readonly column: number; readonly row: number }): string | undefined {
  const battle = state.battle
  if (battle === null) return undefined
  const enemies = enemyArmiesOn(state, playerId, cell)
  // An army that joins the builder's own battle on its square is one more in it (ruling 167, Engineering)
  const square = battle.attacker.kind === 'player' && battle.attacker.playerId === playerId ? battleSquareOf(state, battle)?.cell : undefined
  const joins = square !== undefined && square.column === cell.column && square.row === cell.row &&
    enemies.every((enemy) => battle.defender.kind === 'player' && enemy.playerId === battle.defender.playerId)
  return enemies.length === 0 || joins ? undefined : 'An army put on another army fights it at once. End the battle that is on first.'
}

/** The log lines written after the first `from` get the action's own time: a cancellation takes them as part of the action. */
const stamped = (state: GameState, from: number, at: string | undefined): GameState =>
  at === undefined ? state : { ...state, log: state.log.map((line, index) => (index < from || line.createdAt !== null ? line : { ...line, createdAt: at })) }

/** Starts the battle, or kills the lone scouts, that the army now on the board by `historyId` brings with it. */
export function settleBuiltArmy(
  state: GameState,
  input: { readonly playerId: string; readonly pieceId: string; readonly historyId: string; readonly at?: string },
): { readonly state: GameState; readonly fought?: BuiltArmyFight } {
  const { pieceId } = input
  const opponentId = armyContactOpponent(state, pieceId, input.playerId)
  if (opponentId === undefined) {
    const historyBefore = state.board.history.findIndex((entry) => entry.id === input.historyId)
    if (historyBefore < 0) return { state }
    const killed = killScoutsAlone(state, { playerId: input.playerId, pieceId, historyBefore, at: input.at })
    return killed === state ? { state } : { state: stamped(killed, state.log.length, input.at), fought: { pieceId, scouts: true } }
  }
  if (state.battle !== null) return { state, fought: { pieceId, battleId: state.battle.id, joined: true } }
  const started = initiateBattle(state, { initiatorId: input.playerId, opponentId })
  if (!started.ok || started.value.battle === null) return { state }
  const battleId = started.value.battle.id
  const record = { historyId: input.historyId, battleId, endedBefore: state.endedBattle, attackerId: input.playerId, opponentId, moverId: pieceId }
  const counted = countLinesIn({ ...stamped(started.value, state.log.length, input.at), startedBattles: [record] }, [input.historyId])
  return { state: counted, fought: { pieceId, battleId } }
}

const foughtOf = (record: AssistedActionRecord): readonly BuiltArmyFight[] =>
  record.effect.kind === 'build' || record.effect.kind === 'foundCity' ? (record.effect as { readonly fought?: readonly BuiltArmyFight[] }).fought ?? [] : []

/** Whether the figure has fought where an action of this turn put it: it then stays there. */
export function hasFoughtWherePut(state: GameState, pieceId: string, turnNumber: number): boolean {
  return state.assistedActions.some((record) =>
    record.status === 'applied' && record.turnNumber === turnNumber && foughtOf(record).some((fight) => fight.pieceId === pieceId))
}

/** Whether something has been played in the battle, by hand or by an action of either side, or it is over. */
function fightUnderWay(state: GameState, battleId: string): boolean {
  const battle = state.battle
  if (battle === null || battle.id !== battleId) return true
  return battleHasBegun(battle) || state.assistedActions.some((record) => {
    const effect = record.effect as { readonly battleId?: string; readonly battleCard?: { readonly battleId: string } }
    return record.status === 'applied' && (effect.battleId === battleId || effect.battleCard?.battleId === battleId)
  })
}

/** Why the record is never refunded: its army killed scouts, or its battle has been fought. */
export function builtArmyFoughtBlock(state: GameState, record: AssistedActionRecord): string | undefined {
  for (const fight of foughtOf(record)) {
    if (fight.scouts === true) return 'The army killed scouts where it was put, so this cannot be taken back.'
    if (fight.battleId !== undefined && fightUnderWay(state, fight.battleId)) return 'The army has fought where it was put, so this cannot be taken back.'
  }
  return undefined
}

/** Why the record cannot be taken back now: {@link builtArmyFoughtBlock}, or another army has joined its battle. */
export function builtArmyUndoBlock(state: GameState, record: AssistedActionRecord): string | undefined {
  const fought = builtArmyFoughtBlock(state, record)
  if (fought !== undefined) return fought
  for (const fight of foughtOf(record)) {
    if (fight.battleId === undefined) continue
    const joinedBy = fight.joined !== true && state.assistedActions.some((other) =>
      other.id !== record.id && other.status === 'applied' && foughtOf(other).some((each) => each.joined === true && each.battleId === fight.battleId))
    if (joinedBy) return 'Take back the army that joined the battle first.'
  }
  return undefined
}

/** Takes back the battle a record's army started, in `reversed`: {@link builtArmyUndoBlock} has found nothing played in it. */
export function callOffBuiltBattle(before: GameState, reversed: GameState, record: AssistedActionRecord): GameState {
  const fight = foughtOf(record).find((each) => each.battleId !== undefined && each.joined !== true)
  const started = (before.startedBattles ?? []).find((candidate) => candidate.battleId === fight?.battleId && candidate.calledOff !== true)
  if (started === undefined) return reversed
  const ended = endStartedBattle(reversed, started, false, 'took the build back')
  return ended.battle === null ? { ...ended, startedBattles: (ended.startedBattles ?? []).filter((candidate) => candidate !== started) } : ended
}
