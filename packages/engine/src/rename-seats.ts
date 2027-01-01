/**
 * Brings the usernames a game has stored up to date with the accounts (issue #124).
 *
 * A game stores names, not only player ids: the seats and their turns, the public turns and their keys, who started each
 * turn, the log's and the board history's actor, the lines a board Redo writes again, the last battle's sides, the owner
 * an Undo of an obsoleted wonder names, and the winner. All of them change together here, so a rename never leaves one
 * part of a game naming a player the rest of it does not know. The wording of log lines already written is history and is
 * left alone. The name a seat's hidden items are numbered under is kept (`numberName`).
 */

import type { BoardHistoryEntry } from './board.js'
import { COMPUTER_PLAYER_ID, computerNameAgainst, hasComputerSeat } from './computer/seat.js'
import type { AssistedActionRecord, GameState, Playerhand } from './state.js'
import { publicTurnKey } from './turn.js'

/** The computer has no account: it is renamed when the person it plays takes its name, as the names tell the two apart. */
function withComputerName(state: GameState, usernames: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
  if (!hasComputerSeat(state)) return usernames
  const people = [...state.players, ...state.withdrawnPlayers]
    .filter((player) => player.playerId !== COMPUTER_PLAYER_ID)
    .map((player) => usernames.get(player.playerId) ?? player.username)
  return new Map([...usernames, [COMPUTER_PLAYER_ID, computerNameAgainst(...people)]])
}

/** `accounts` maps player id to the account's current name. Returns `state` itself when every seat already has it. */
export function renameSeats(state: GameState, accounts: ReadonlyMap<string, string>): GameState {
  const usernames = withComputerName(state, accounts)
  const renamed = new Map<string, string>()
  for (const seat of [...state.players, ...state.withdrawnPlayers]) {
    const current = usernames.get(seat.playerId)
    if (current !== undefined && current !== seat.username && !renamed.has(seat.username)) {
      renamed.set(seat.username, current)
    }
  }
  if (renamed.size === 0) return state

  // Looked up once per value, so two players who swapped names do not end up with the same one
  const name = (old: string): string => renamed.get(old) ?? old
  const starting = (text: string): string => {
    const old = [...renamed.keys()].find((former) => text.startsWith(`${former} `))
    return old === undefined ? text : `${name(old)}${text.slice(old.length)}`
  }
  const seatOf = (seat: Playerhand): Playerhand => {
    const current = usernames.get(seat.playerId)
    if (current === undefined || current === seat.username) return seat
    return {
      ...seat,
      username: current,
      numberName: seat.numberName ?? seat.username,
      playerTurns: seat.playerTurns.map((turn) => ({ ...turn, username: current })),
    }
  }
  // The board history's sentence starts with its actor, and the Undo and Redo lines cut that name off again
  const entryOf = (entry: BoardHistoryEntry): BoardHistoryEntry => {
    const current = usernames.get(entry.playerId) ?? entry.username
    const actor = (text: string): string =>
      current !== entry.username && text.startsWith(`${entry.username} `) ? `${current}${text.slice(entry.username.length)}` : text
    return {
      ...entry,
      username: current,
      description: actor(entry.description),
      // A line the engine wrote for System can start with any seat's name ("Bob is now the start player")
      ...(entry.announced === undefined
        ? {}
        : {
            announced: entry.announced.map((item) => ({
              ...item,
              line: item.system === true ? starting(item.line) : actor(item.line),
            })),
          }),
    }
  }
  // The text an Undo of Monarchy or Gunpowder writes names the wonder's owner from the record
  const recordOf = (record: AssistedActionRecord): AssistedActionRecord => {
    const { effect } = record
    if (!('wonder' in effect) || effect.wonder === undefined || !('ownerUsername' in effect.wonder)) return record
    const current = usernames.get(effect.wonder.ownerId)
    if (current === undefined || current === effect.wonder.ownerUsername) return record
    return { ...record, effect: { ...effect, wonder: { ...effect.wonder, ownerUsername: current } } as typeof effect }
  }
  const { winner, winners, endVote, forfeit, board, endedBattle } = state

  return {
    ...state,
    players: state.players.map(seatOf),
    withdrawnPlayers: state.withdrawnPlayers.map(seatOf),
    board: { ...board, history: board.history.map(entryOf), redo: board.redo.map(entryOf) },
    publicTurns: Object.fromEntries(
      Object.values(state.publicTurns).map((turn) => {
        const current = { ...turn, username: name(turn.username) }
        return [publicTurnKey(current), current]
      }),
    ),
    turnStarters: Object.fromEntries(Object.entries(state.turnStarters).map(([turn, starter]) => [turn, name(starter)])),
    assistedActions: state.assistedActions.map(recordOf),
    ...(endedBattle == null || endedBattle.summary === null
      ? {}
      : {
          endedBattle: {
            ...endedBattle,
            summary: endedBattle.summary.map((side) =>
              side.kind === 'player' ? { ...side, label: usernames.get(side.playerId) ?? side.label } : side,
            ),
          },
        }),
    log: state.log.map((entry) =>
      entry.username !== 'System' && renamed.has(entry.username) ? { ...entry, username: name(entry.username) } : entry,
    ),
    winner:
      winner === null ? null : winners !== undefined && winner === winners.join(', ') ? winners.map(name).join(', ') : name(winner),
    ...(winners === undefined ? {} : { winners: winners.map(name) }),
    ...(endVote == null || endVote.winner === null ? {} : { endVote: { ...endVote, winner: name(endVote.winner) } }),
    ...(forfeit === undefined ? {} : { forfeit: { ...forfeit, username: usernames.get(forfeit.playerId) ?? forfeit.username } }),
  }
}
