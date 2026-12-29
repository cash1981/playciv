import type { App } from '../app.js'
import type { AppContext } from '../context.js'
import { asRecord, authenticateWith, currentPlayer, requireString } from '../context.js'
import { sendError } from '../errors.js'
import { MESSAGE_PAGE } from '../store/types.js'

export function registerMessageRoutes(app: App, context: AppContext): void {
  const auth = authenticateWith(context)
  const { repo } = context

  app.use('/api/messages/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })

  app.get('/api/messages', auth, async (c) => c.json(await repo.conversations(currentPlayer(c).id)))
  app.get('/api/messages/unread', auth, async (c) => c.json(await repo.unreadMessages(currentPlayer(c).id)))

  app.get('/api/messages/thread/:thread', auth, async (c) => {
    const viewer = currentPlayer(c).id
    const before = Number(c.req.query('before') ?? Number.MAX_SAFE_INTEGER)
    if (!Number.isSafeInteger(before) || before < 1) return sendError(c, 400, 'BAD_REQUEST', 'Invalid cursor')
    const rows = await repo.directMessages(viewer, c.req.param('thread'), before)
    return c.json({
      messages: rows.slice(0, MESSAGE_PAGE).map(({ id, sender, body, sentAt, unread }) => ({
        id, mine: sender === viewer, body, sentAt, unread: sender !== viewer && unread === 1,
      })),
      more: rows.length > MESSAGE_PAGE,
    })
  })

  app.post('/api/messages/thread/:thread/read', auth, async (c) => {
    const { through } = asRecord(await c.req.json().catch(() => null))
    if (typeof through !== 'number' || !Number.isSafeInteger(through) || through < 1) {
      return sendError(c, 400, 'BAD_REQUEST', 'Invalid cursor')
    }
    await repo.markMessagesRead(currentPlayer(c).id, c.req.param('thread'), through)
    return c.body(null, 204)
  })

  app.post('/api/messages', auth, async (c) => {
    const me = currentPlayer(c)
    const data = asRecord(await c.req.json().catch(() => null))
    const body = requireString(data, 'body')?.trim()
    if (!body || body.length > 2000) return sendError(c, 400, 'BAD_REQUEST', 'Write between 1 and 2000 characters.')
    const thread = requireString(data, 'thread')
    const username = requireString(data, 'username')
    if ((thread === undefined) === (username === undefined)) {
      return sendError(c, 400, 'BAD_REQUEST', 'Choose a player or a conversation.')
    }

    // Replies stay with the same account across renames. Never accept a player id from the client.
    let peer
    if (thread !== undefined) {
      const [row] = await repo.directMessages(me.id, thread, Number.MAX_SAFE_INTEGER)
      if (row) peer = await repo.findPlayerById(row.sender === me.id ? row.recipient : row.sender)
    } else if (username !== undefined) {
      const account = await repo.findPlayerByUsername(username)
      // Legacy accounts can differ only in case. Never redirect a private message to a different spelling.
      if (account?.username === username) peer = account
    }
    if (!peer || peer.disabled || peer.id === me.id) {
      return sendError(c, 404, 'NOT_FOUND', 'This player is unavailable.')
    }
    const row = await repo.sendMessage(me.id, peer.id, body, context.now())
    if (!row) return sendError(c, 429, 'RATE_LIMITED', 'Too many messages. Please try again later.')
    if (row.notify) {
      await context.notifications.directMessage(peer.id, me, row.thread)
    }
    return c.json({ thread: row.thread }, 201)
  })
}
