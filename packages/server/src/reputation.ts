/**
 * Reputation in live games (issue #473): what a change to a game says about its players is stored, and the score is
 * worked out when asked. The rules are the engine's (`reputation.ts`). Nothing here may fail a game action.
 */

import { reputationEventsFrom, reputationScore, summarizeReputation } from '@civ/engine'
import type { GameState, Reputation } from '@civ/engine'

import type { Repository } from './store/types.js'

export async function recordReputation(repo: Repository, before: GameState, after: GameState, at: string): Promise<void> {
  const earned = reputationEventsFrom(before, after, at)
  if (earned.length === 0) return
  try {
    await repo.addReputationEvents(earned.map(({ playerId, kind, check }) => ({
      // A game ends for a player once; a ready check can be missed at the same table again
      id: `${after.id}:${playerId}:${check === undefined ? 'end' : `missedReady:${check}`}`,
      playerId,
      gameId: after.id,
      gameName: after.name,
      kind,
      // A missed ready check counts from its deadline, however much later somebody came by and saw it
      at: check ?? at,
    })))
  } catch (error) {
    // Before migration 0011 is applied there is no table
    console.error('Reputation could not be recorded', error)
  }
}

/** By username; a name with nothing known about it is "New". */
export async function reputationsOf(
  repo: Repository,
  usernames: readonly string[],
  now: string,
): Promise<Record<string, Reputation>> {
  const events = await repo.reputationEventsFor(usernames)
  return Object.fromEntries(usernames.map((username) =>
    [username, summarizeReputation(events.filter((event) => event.username === username), now)]))
}

/**
 * Why `username` may not join a table that asks for `minimum`, or `null`. A new player counts as the starting score.
 * `missedAt`: the deadline of a ready check they are letting run out in this very request, which already counts.
 */
export async function reputationRefusal(
  repo: Repository,
  username: string,
  minimum: number,
  now: string,
  missedAt: string | null,
): Promise<string | null> {
  let score: number
  try {
    const known = (await repo.reputationEventsFor([username])).filter((event) => event.username === username)
    score = reputationScore(missedAt === null ? known : [...known, { kind: 'missedReady', at: missedAt }], now)
  } catch (error) {
    console.error('Reputation could not be read', error)
    return null
  }
  return score >= minimum ? null : `This table asks for a reputation of ${minimum}% or more. Yours is ${score}%.`
}
