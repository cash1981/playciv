import type { PublicGameSummary } from '../lib/api.js'

/** Where a running live table stands, in a word or two. */
export function liveStatusLabel(game: Pick<PublicGameSummary, 'started' | 'players' | 'numOfPlayers'>): string {
  if (game.started === true) return 'Playing'
  return game.players.length < game.numOfPlayers ? 'Open' : 'Getting ready'
}
