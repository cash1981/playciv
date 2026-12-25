/** The computer's seat in a game against it (issue #195). */

import type { GameState } from '../state.js'

/** The computer has no account. Account ids are long random strings, so this can never be one. */
export const COMPUTER_PLAYER_ID = 'computer'

/** What the computer is called at the table: never the same as the person it plays, whose name the log tells them apart by. */
export const computerNameAgainst = (username: string): string => (username.trim().toLowerCase() === 'computer' ? 'The computer' : 'Computer')

export const hasComputerSeat = (state: GameState): boolean =>
  state.vsComputer === true && state.players.some((player) => player.playerId === COMPUTER_PLAYER_ID)
