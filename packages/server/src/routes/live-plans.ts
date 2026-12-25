import type { App } from '../app.js'
import { newId } from '../auth.js'
import type { AppContext } from '../context.js'
import { asRecord, authenticateWith, currentPlayer } from '../context.js'
import { sendError } from '../errors.js'
import type { LivePlan, PlayTime } from '../store/live-plans.js'

const HOUR = 3_600_000

function windowOf(body: Record<string, unknown>, now: number): PlayTime | null {
  const { start, end } = body
  // Quarter-hour offsets exist. All times travel as instants, including over a clock change.
  if (typeof start !== 'number' || typeof end !== 'number' ||
    start % (HOUR / 4) !== 0 || end % (HOUR / 4) !== 0 ||
    start <= now || end > now + 7 * 24 * HOUR || end - start < HOUR / 2 || end - start > 24 * HOUR) return null
  return { start, end }
}

export function registerLivePlans(app: App, context: AppContext): void {
  const auth = authenticateWith(context)
  const { repo } = context
  const path = '/api/live-plans'

  app.get(path, auth, async (c) => {
    const me = currentPlayer(c).id
    const now = context.now().getTime()
    const rows = (await repo.livePlans(now)).filter((p) => p.booking
      ? p.host === me || p.booking.player === me
      : p.end > now + HOUR / 2)
    const visible = rows.map((p) => ({
      ...p,
      replies: p.replies.filter((r) => r.start > now && (me === p.host || r.player === me)),
    }))
    const names = await repo.playerUsernames(visible.flatMap((p) =>
      [p.host, ...(p.booking ? [p.booking.player] : []), ...p.replies.map((r) => r.player)]))
    c.header('Cache-Control', 'private, no-store')
    return c.json(visible.map((p) => ({
      id: p.id, mine: p.host === me, host: names.get(p.host),
      start: p.start, end: p.end,
      replies: p.replies.filter((r) => names.has(r.player)).map(({ id, player, start, end }) => ({ id, username: names.get(player), start, end })),
      booking: p.booking && {
        id: p.booking.id, username: names.get(p.booking.player), start: p.booking.start, end: p.booking.end,
      },
    })).sort((a, b) => (a.booking ?? a).start - (b.booking ?? b).start))
  })

  app.post(path, auth, async (c) => {
    const now = context.now().getTime()
    const time = windowOf(asRecord(await c.req.json().catch(() => ({}))), now)
    if (!time) return sendError(c, 400, 'BAD_REQUEST', 'Choose 30 minutes to 24 hours within the next seven days.')
    const plan: LivePlan = {
      ...time, id: newId(), host: currentPlayer(c).id, replies: [], booking: null, reminded: false,
    }
    if (!await repo.addPlan(plan, now)) {
      return sendError(c, 409, 'CONFLICT', 'Check for overlapping times. You can post up to 14 windows.')
    }
    return c.json({ id: plan.id }, 201)
  })

  app.post('/api/live-plans/:id', auth, async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const { action, replyId } = body
    const me = currentPlayer(c).id
    const plan = await repo.livePlan(c.req.param('id'))
    const now = context.now().getTime()
    const conflict = () => sendError(c, 409, 'CONFLICT', 'Time no longer available. Check the latest schedule.')
    if (!plan || (plan.booking ?? plan).end <= now) return conflict()
    const host = me === plan.host
    const replies = plan.replies.filter((r) => r.start > now)
    const reply = replies.find((r) => r.id === replyId)
    let next: LivePlan | null
    if (plan.booking) {
      if (plan.booking.id !== replyId || (!host && plan.booking.player !== me)) return conflict()
      if (action === 'cancel') next = null
      else if (action === 'reopen' && host && plan.start > now) {
        next = { ...plan, replies: [], booking: null, reminded: false }
      } else return conflict()
    } else if (action === 'remove' && host) {
      next = null
    } else if (action === 'reply' && !host) {
      const owner = await repo.findPlayerById(plan.host)
      if (!owner || owner.disabled) return conflict()
      const time = windowOf(body, now)
      if (!time || time.start < plan.start || time.end > plan.end) {
        return sendError(c, 400, 'BAD_REQUEST', 'Choose a future time inside this window.')
      }
      if (replies.some((r) => r.player === me) || replies.length >= 100) return conflict()
      next = { ...plan, replies: [...replies, { ...time, player: me, id: newId() }] }
    } else if (action === 'withdraw' && reply?.player === me) {
      next = { ...plan, replies: replies.filter((r) => r.id !== replyId) }
    } else if (action === 'confirm' && host && reply) {
      const partner = await repo.findPlayerById(reply.player)
      if (!partner || partner.disabled) return conflict()
      next = { ...plan, replies: [], booking: reply }
    } else return conflict()
    if (!await repo.changePlan(plan, next)) return conflict()
    return c.body(null, 204)
  })
}
