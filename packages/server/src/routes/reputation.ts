/** Reputation (issue #473): anybody may look, an admin may remove what should not be there. */

import type { App } from '../app.js'
import { authenticateOptionallyWith, requireAdminWith } from '../context.js'
import type { AppContext } from '../context.js'
import { sendError } from '../errors.js'
import { reputationsOf } from '../reputation.js'

/** More than a live lobby shows, and within what D1 binds to one query. */
export const MAX_REPUTATION_NAMES = 50

export function registerReputationRoutes(app: App, context: AppContext): void {
  const optionalAuth = authenticateOptionallyWith(context)
  const admin = requireAdminWith(context)

  app.get('/api/reputation', optionalAuth, async (c) => {
    const names = [...new Set(c.req.queries('player') ?? [])].slice(0, MAX_REPUTATION_NAMES)
    try {
      return c.json(await reputationsOf(context.repo, names, context.now().toISOString()))
    } catch (error) {
      console.error('Reputation could not be read', error)
      return c.json({})
    }
  })

  app.get('/api/admin/reputation', admin, async (c) => {
    const username = c.req.query('player') ?? ''
    // Old accounts can differ only in letter case, and the lookup folds it: only this one's are listed
    const events = await context.repo.reputationEventsFor([username])
    return c.json(events.filter((event) => event.username === username))
  })

  app.delete('/api/admin/reputation/:eventId', admin, async (c) => {
    if (!await context.repo.deleteReputationEvent(c.req.param('eventId'))) {
      return sendError(c, 404, 'NOT_FOUND', 'No such reputation event')
    }
    return c.body(null, 204)
  })
}
