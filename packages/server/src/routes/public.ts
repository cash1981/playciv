/**
 * Routes that need no bearer token. The response types deliberately contain
 * only information the lobby already exposes to every visitor.
 */

import { renameSeats } from '@civ/engine'
import type { Context } from 'hono'

import type { App } from '../app.js'
import { sessionIsCurrent } from '../auth.js'
import type { AppContext, Variables } from '../context.js'
import { toPublicSummary } from './games.js'

async function optionalViewerId(
  c: Context<{ Variables: Variables }>,
  context: AppContext,
): Promise<string | undefined> {
  const header = c.req.header('authorization')
  if (header === undefined || !header.startsWith('Bearer ')) return undefined
  const payload = context.tokens.verify(header.slice('Bearer '.length))
  if (payload === undefined) return undefined
  const player = await context.repo.findPlayerById(payload.playerId)
  if (player === undefined || player.disabled === true || !sessionIsCurrent(payload, player)) return undefined
  return player.id
}

// The lobby chat window is ~3 months. The old client showed 14 days capped at
// 50 messages; the web pager now bounds what is displayed, so the route returns
// every message in the window, newest first.
const PUBLIC_CHAT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000

export function registerPublicRoutes(app: App, context: AppContext): void {
  app.get('/api/public/games', async (c) => {
    const [games, usernames, viewerId] = await Promise.all([
      context.repo.allGames(),
      context.repo.playerUsernames(),
      optionalViewerId(c, context),
    ])
    return c.json(
      [...games]
        .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
        .map((game) => toPublicSummary(renameSeats(game, usernames), viewerId)),
    )
  })

  app.get('/api/highscore', async (c) => {
    return c.json(await context.repo.cachedHighscore())
  })

  // The admin's emails to all players, as posts (the news page). Nothing about who received them
  app.get('/api/news', async (c) => {
    // Newest first. The same mail sent again, to reach the rest, is one post with its first date
    const posts = new Map<string, { id: string; title: string; markdown: string; publishedAt: string }>()
    for (const { id, subject, markdown, createdAt } of await context.repo.sentBroadcasts()) {
      posts.set(JSON.stringify([subject, markdown]), { id, title: subject, markdown, publishedAt: createdAt })
    }
    return c.json([...posts.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)))
  })

  app.get('/api/chat', async (c) => {
    const cutoff = Date.now() - PUBLIC_CHAT_MAX_AGE_MS
    const messages = await context.repo.chatFor(null)
    return c.json(
      messages
        .filter((message) => Date.parse(message.createdAt) >= cutoff)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    )
  })
}
