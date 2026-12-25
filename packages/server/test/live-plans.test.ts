import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from '../src/app.js'
import type { App } from '../src/app.js'
import { remindLivePlans } from '../src/live-plan-reminders.js'
import { D1Repository } from '../src/store/d1.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import type { Repository } from '../src/store/types.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'

const hour = 3_600_000
const now = Date.UTC(2026, 11, 25, 9)
const start = now + 24 * hour
const end = start + 4 * hour
const path = '/api/live-plans'
interface Row {
  readonly id: string
  readonly replies: readonly { readonly id: string }[]
  readonly booking: { readonly id: string } | null
}

describe.each(['JSON', 'D1'])('Live planner (%s)', (store) => {
  let close: () => void
  let repo: Repository
  let app: App
  let host: string
  let guest: string
  let other: string
  let id: string
  const post = (token: string, payload: unknown, plan?: string) => inject(app, {
    method: 'POST', url: plan ? path + '/' + plan : path, headers: bearer(token), payload,
  })
  const read = async (token: string) => (await inject(app, { url: path, headers: bearer(token) })).json<Row[]>()
  const count = async () => (await inject(app, { url: '/api/public/status' })).json<{ planningPlayers: number }>()
  async function register(username: string) {
    const result = await inject(app, {
      method: 'POST', url: '/api/auth/register',
      payload: { username, password: 'hemmelig', email: username + '@example.com', securityAnswer: 'writing' },
    })
    expect(result.status).toBe(201)
    return (await result.json<{ token: string }>()).token
  }
  async function add(token: string, from = start, to = end) {
    const result = await post(token, { start: from, end: to })
    expect(result.status).toBe(201)
    return (await result.json<{ id: string }>()).id
  }
  async function reply(token: string, plan = id) {
    expect((await post(token, { action: 'reply', start: start + hour, end }, plan)).status).toBe(204)
    const r = (await read(token)).find((row) => row.id === plan)?.replies[0]
    if (!r) throw new Error('Missing reply')
    return r.id
  }
  const confirm = (token: string, plan: string, replyId: string) => post(token, { action: 'confirm', replyId }, plan)

  beforeEach(async () => {
    if (store === 'D1') {
      const adapter = await createD1Adapter(readMigrations())
      close = adapter.close
      repo = new D1Repository(adapter.db)
    } else {
      repo = new JsonFileRepository({ filePath: null })
      close = () => {}
    }
    app = createApp({ repo, tokenSecret: 'test-only', now: () => new Date(now) })
    host = await register('anna')
    guest = await register('bruno')
    other = await register('carl')
    id = await add(host)
  })
  afterEach(() => close())

  it('counts distinct hosts but never shares a schedule with visitors or a reply with a bystander', async () => {
    await add(host, end, end + hour)
    expect((await count()).planningPlayers).toBe(1)
    expect((await inject(app, { url: path })).status).toBe(401)
    expect((await inject(app, { method: 'POST', url: path, payload: { start, end } })).status).toBe(401)
    const replyId = await reply(guest)
    const publicRow = JSON.stringify(await read(other))
    expect(publicRow).toContain('anna')
    expect(publicRow).not.toContain('bruno')
    expect(publicRow).not.toContain(replyId)
    expect(JSON.stringify(await read(host))).not.toContain('@example.com')
    expect((await confirm(other, id, replyId)).status).toBe(409)
    expect((await post(other, { action: 'remove' }, id)).status).toBe(409)
    expect((await confirm(host, id, replyId)).status).toBe(204)
    expect((await read(other)).map((p) => p.id)).not.toContain(id)
    expect((await read(guest))[0]?.booking).toMatchObject({ username: 'bruno', start: start + hour, end })
    expect((await post(other, { action: 'cancel', replyId }, id)).status).toBe(409)
    expect((await post(guest, { action: 'cancel', replyId }, id)).status).toBe(204)
    expect(await repo.livePlan(id)).toBeUndefined()
  })

  it('rejects past, oversized, malformed, overlapping and out-of-window proposals', async () => {
    for (const input of [{ start: now, end: now + hour }, { start, end: start }, { start, end: start + 25 * hour },
      { start: start + 1, end }, { start: end, end: now + 169 * hour }, { start: String(start), end }]) {
      expect((await post(other, input)).status).toBe(400)
    }
    expect((await post(host, { start, end })).status).toBe(409)
    expect((await post(host, { action: 'reply', start, end }, id)).status).toBe(409)
    expect((await post(guest, { action: 'reply', start: start - hour, end }, id)).status).toBe(400)
    const replyId = await reply(guest)
    expect((await post(other, { action: 'withdraw', replyId }, id)).status).toBe(409)
    expect((await post(guest, { action: 'withdraw', replyId }, id)).status).toBe(204)
    await reply(guest)
    expect((await confirm(host, id, replyId)).status).toBe(409)
  })

  it('allows only one simultaneous booking for a shared opponent, then supports reopening', async () => {
    const second = await add(other)
    const one = await reply(guest)
    const two = await reply(guest, second)
    const results = await Promise.all([confirm(host, id, one), confirm(other, second, two)])
    expect(results.map((r) => r.status).sort()).toEqual([204, 409])
    const [owner, key, replyId] = results[0].status === 204 ? [host, id, one] as const : [other, second, two] as const
    expect((await post(owner, { action: 'reopen', replyId }, key)).status).toBe(204)
    expect((await read(owner)).find((row) => row.id === key)).toMatchObject({ booking: null, replies: [] })
    expect((await count()).planningPlayers).toBe(2)
  })

  it('follows account renames, honours mail opt-out and drops meetings with deleted players', async () => {
    const replyId = await reply(guest)
    const partner = await repo.findPlayerByUsername('bruno')
    if (!partner) throw new Error('Missing player')
    await repo.updatePlayer(partner.id, { username: 'Ben', disableEmail: true })
    expect((await read(host))[0]?.replies[0]).toMatchObject({ username: 'Ben' })
    expect((await confirm(host, id, replyId)).status).toBe(204)
    const send = vi.fn(async () => {})
    await remindLivePlans(repo, { send }, start + 0.75 * hour)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'anna@example.com' }))
    expect(await repo.deletePlayer(partner.id)).toBe(true)
    expect(await read(host)).toEqual([])
  })

  it('reminds both players once at the 15-minute boundary, even with concurrent jobs, then expires the meeting', async () => {
    const replyId = await reply(guest)
    await confirm(host, id, replyId)
    const send = vi.fn(async () => {})
    const run = (time: number) => remindLivePlans(repo, { send }, time)
    const due = start + hour * 0.75
    await run(due - 1)
    expect(send).not.toHaveBeenCalled()
    await Promise.all([run(due), run(due)])
    expect(send).toHaveBeenCalledTimes(2)
    for (const to of ['anna@example.com', 'bruno@example.com']) {
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ to, text: expect.stringContaining('/live#plan') }))
    }
    await run(end)
    expect(await repo.livePlan(id)).toBeUndefined()
  })
})
