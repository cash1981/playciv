/** Sending a request again when another player's got there first (issue #473). */

import { ApiError } from './api.js'

/** How often the same request is sent again after losing a write race. */
const CONFLICT_RETRIES = 4

/**
 * Everybody presses Ready at once, so losing a write race is normal there, also more than once in a row at a table of
 * five: the same request is sent again after a short wait that differs between players.
 */
export async function retryOnConflict<T>(action: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action()
    } catch (caught) {
      if (!(caught instanceof ApiError) || caught.code !== 'CONFLICT' || attempt > CONFLICT_RETRIES) throw caught
      await new Promise((resolve) => setTimeout(resolve, attempt * (50 + Math.random() * 200)))
    }
  }
}
