/** The news: the admin's mails to all players, readable by anybody, without who received them. */

import { describe, expect, it } from 'vitest'

import { createTestApp } from '../src/app.js'
import { createNotifications } from '../src/notifications.js'
import { inject } from './helpers.js'

describe('GET /api/news', () => {
  it('lists a direct send and a queued mail, one post per message, and no address', async () => {
    let now = new Date('2026-12-01T10:00:00.000Z')
    const { app, repo } = await createTestApp({ mailer: { send: async () => undefined }, now: () => now })
    await inject(app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'reader', password: 'secret', email: 'reader@example.com', securityAnswer: 'writing' },
    })
    const news = async () => (await inject(app, { url: '/api/news' })).json<{ title: string; publishedAt: string }[]>()
    const broadcast = { includeUnsubscribed: false, perRun: 50, status: 'active' as const, lastRunAt: null }

    await repo.createBroadcast(
      { ...broadcast, id: 'queued', subject: 'Queued', markdown: 'q', createdAt: now.toISOString() },
      [{ playerId: 'p1', email: 'reader@example.com' }],
    )
    // Public as soon as it is queued
    expect((await news()).map((post) => post.title)).toEqual(['Queued'])

    // A direct send is stored as sent, also while a queue is active, and does not take the queue's place
    for (const [id, day] of [['first', '02'], ['again', '03']] as const) {
      now = new Date(`2026-12-${day}T10:00:00.000Z`)
      expect(await repo.createBroadcast(
        { ...broadcast, id, subject: 'Direct', markdown: 'd', perRun: 0, status: 'done', createdAt: now.toISOString() },
        [],
      )).toBe(true)
    }
    expect((await repo.currentBroadcast())?.id).toBe('queued')

    await repo.claimBroadcastRecipients('queued', 1)
    await repo.markBroadcastRecipientsSent('queued', ['p1'], now.toISOString())
    const posts = await news()
    expect(posts.map((post) => [post.title, post.publishedAt.slice(0, 10)]))
      .toEqual([['Direct', '2026-12-02'], ['Queued', '2026-12-01']])
    expect(JSON.stringify(posts)).not.toContain('reader@example.com')
  })

  it('keeps a direct send off the news when asked to', async () => {
    const { app, repo } = await createTestApp({ mailer: { send: async () => undefined } })
    await inject(app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'reader', password: 'secret', email: 'reader@example.com', securityAnswer: 'writing' },
    })
    const notifications = createNotifications({ repo, mailer: { send: async () => undefined } })
    const mail = { subject: 'S', markdown: 'm', includeUnsubscribed: false }

    expect((await notifications.broadcast({ ...mail, publish: false })).sent).toBe(1)
    expect(await repo.sentBroadcasts()).toEqual([])
    await notifications.broadcast(mail)
    expect(await repo.sentBroadcasts()).toHaveLength(1)
  })

  it('drops a queued mail cancelled before anything went out', async () => {
    const { repo } = await createTestApp()
    await repo.createBroadcast(
      {
        id: 'q', subject: 'S', markdown: 'm', includeUnsubscribed: false, perRun: 50, status: 'active',
        createdAt: '2026-12-01T10:00:00.000Z', lastRunAt: null,
      },
      [{ playerId: 'p1', email: 'reader@example.com' }],
    )
    expect(await repo.sentBroadcasts()).toHaveLength(1)
    await repo.finishBroadcast('q', 'cancelled')
    expect(await repo.sentBroadcasts()).toEqual([])
  })

  it('keeps a cancelled queue with an unanswered mail, and drops a finished one that reached nobody', async () => {
    const { repo } = await createTestApp()
    const queue = (id: string) => repo.createBroadcast(
      {
        id, subject: id, markdown: 'm', includeUnsubscribed: false, perRun: 50, status: 'active',
        createdAt: '2026-12-01T10:00:00.000Z', lastRunAt: null,
      },
      [{ playerId: 'p1', email: 'reader@example.com' }],
    )

    await queue('unanswered')
    await repo.claimBroadcastRecipients('unanswered', 1)
    await repo.finishBroadcast('unanswered', 'cancelled')
    await queue('nobody')
    await repo.claimBroadcastRecipients('nobody', 1)
    await repo.markBroadcastRecipientsFailed('nobody', [{ playerId: 'p1', error: 'refused' }])
    await repo.finishBroadcast('nobody', 'done')

    expect((await repo.sentBroadcasts()).map((sent) => sent.id)).toEqual(['unanswered'])
  })
})
