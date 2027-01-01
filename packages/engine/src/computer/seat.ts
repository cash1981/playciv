/** The computer's seat in a game against it (issue #195). */

import type { GameState } from '../state.js'

/** The computer has no account. Account ids are long random strings, so this can never be one. */
export const COMPUTER_PLAYER_ID = 'computer'

/** What the computer is called at the table: never the name of a person there, as the names are what tells the players apart. */
export const computerNameAgainst = (...usernames: readonly string[]): string => {
  const taken = new Set(usernames.map((name) => name.trim().toLowerCase()))
  let name = ['Computer', 'The computer'].find((candidate) => !taken.has(candidate.toLowerCase()))
  for (let number = 2; name === undefined; number++) {
    if (!taken.has(`computer ${number}`)) name = `Computer ${number}`
  }
  return name
}

export const hasComputerSeat = (state: GameState): boolean =>
  state.vsComputer === true && state.players.some((player) => player.playerId === COMPUTER_PLAYER_ID)
