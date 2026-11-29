/**
 * The failover mailer (issue #384), against both repositories: the in-memory
 * JSON one and `D1Repository` over a real SQLite engine. Providers are fakes and
 * the clock is injected, so nothing talks to a provider or depends on the date.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Mailer, OutgoingEmail } from '../src/mail.js'
import { MailError, PartialSendError, noopMailer } from '../src/mail.js'
import { buildMail, createFailoverMailer, mailDay } from '../src/mail-failover.js'
import { D1Repository } from '../src/store/d1.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import type { MailProvider, Repository } from '../src/store/types.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { readMigrations } from './migrations.js'

const schema = readMigrations()

/** A provider that records what it was asked to send, and can be told to fail. */
class FakeProvider implements Mailer {
  readonly sent: OutgoingEmail[] = []
  /** Every call, so a test can see how mails were grouped. */
  readonly calls: { readonly via: 'send' | 'sendBatch'; readonly to: string[] }[] = []
  failWith: Error | undefined

  async send(email: OutgoingEmail): Promise<void> {
    this.calls.push({ via: 'send', to: [email.to] })
    if (this.failWith !== undefined) throw this.failWith
    this.sent.push(email)
  }

  async sendBatch(emails: readonly OutgoingEmail[]): Promise<void> {
    this.calls.push({ via: 'sendBatch', to: emails.map((email) => email.to) })
    if (this.failWith !== undefined) throw this.failWith
    this.sent.push(...emails)
  }

  get recipients(): string[] {
    return this.sent.map((email) => email.to)
  }
}

const mails = (count: number, from = 0): OutgoingEmail[] =>
  Array.from({ length: count }, (_, index) => ({
    to: `p${from + index}@example.com`,
    subject: 'Hi',
    text: 'Body',
  }))

const quota = (): MailError => new MailError('Resend rejected the email (429)', 429, 'quota')
const rejected = (): MailError => new MailError('rejected (500)', 500, 'boom')

interface Fixture {
  readonly repo: Repository
  close(): void
}

const implementations: readonly [string, () => Promise<Fixture>][] = [
  [
    'JsonFileRepository',
    async () => ({ repo: new JsonFileRepository({ filePath: null }), close: () => undefined }),
  ],
  [
    'D1Repository',
    async () => {
      const adapter = await createD1Adapter(schema)
      return { repo: new D1Repository(adapter.db), close: () => adapter.close() }
    },
  ],
]

describe.each(implementations)('mail failover: %s', (_name, create) => {
  let fixture: Fixture
  let repo: Repository
  let resend: FakeProvider
  let mailjet: FakeProvider
  let clock: Date
  let mailer: Mailer

  const DAY_ONE = '2026-11-02T10:00:00.000Z'

  beforeEach(async () => {
    fixture = await create()
    repo = fixture.repo
    resend = new FakeProvider()
    mailjet = new FakeProvider()
    clock = new Date(DAY_ONE)
    mailer = createFailoverMailer({ store: repo, providers: { resend, mailjet }, now: () => clock })
  })

  afterEach(() => {
    fixture.close()
    vi.restoreAllMocks()
  })

  const usage = async (): Promise<Record<MailProvider, number>> => ({
    ...(await repo.mailState(mailDay(clock))).usage,
  })
  const configure = (defaultProvider: MailProvider, dailyLimit: number): Promise<void> =>
    repo.saveMailSettings({ defaultProvider, dailyLimit })

  describe('choosing the provider', () => {
    it('uses Resend, limit 100, before the admin has chosen anything', async () => {
      await mailer.send(mails(1)[0] as OutgoingEmail)

      expect(resend.recipients).toEqual(['p0@example.com'])
      expect(mailjet.sent).toEqual([])
      expect(await usage()).toEqual({ resend: 1, mailjet: 0 })
    })

    it('sends mail N+1 of the day with Mailjet when Resend is the default with limit N', async () => {
      await configure('resend', 2)

      for (const mail of mails(3)) await mailer.send(mail)

      expect(resend.recipients).toEqual(['p0@example.com', 'p1@example.com'])
      expect(mailjet.recipients).toEqual(['p2@example.com'])
      expect(await usage()).toEqual({ resend: 2, mailjet: 1 })
    })

    it('does the mirror image with Mailjet as the default', async () => {
      await configure('mailjet', 2)

      for (const mail of mails(3)) await mailer.send(mail)

      expect(mailjet.recipients).toEqual(['p0@example.com', 'p1@example.com'])
      expect(resend.recipients).toEqual(['p2@example.com'])
      expect(await usage()).toEqual({ resend: 1, mailjet: 2 })
    })

    it('starts the next UTC day on the default provider again, with a counter at zero', async () => {
      await configure('resend', 1)
      await mailer.send(mails(1)[0] as OutgoingEmail)
      await mailer.send(mails(1, 1)[0] as OutgoingEmail)
      expect([resend.sent.length, mailjet.sent.length]).toEqual([1, 1])

      // The first instant of the new UTC day.
      clock = new Date('2026-11-03T00:00:00.000Z')
      expect(await usage()).toEqual({ resend: 0, mailjet: 0 })
      await mailer.send(mails(1, 2)[0] as OutgoingEmail)

      expect(resend.recipients).toEqual(['p0@example.com', 'p2@example.com'])
      expect(mailjet.recipients).toEqual(['p1@example.com'])
    })

    it('still counts the previous day as the same day at 23:59:59 UTC', async () => {
      await configure('resend', 1)
      clock = new Date('2026-11-02T23:59:59.999Z')
      await mailer.send(mails(1)[0] as OutgoingEmail)
      await mailer.send(mails(1, 1)[0] as OutgoingEmail)

      expect(mailjet.recipients).toEqual(['p1@example.com'])
    })

    it('reads the settings on every call, so a change by the admin applies at once', async () => {
      await configure('resend', 10)
      await mailer.send(mails(1)[0] as OutgoingEmail)

      await configure('mailjet', 10)
      await mailer.send(mails(1, 1)[0] as OutgoingEmail)
      // A limit below what the default has already sent hands the day to the other provider.
      await configure('mailjet', 1)
      await mailer.send(mails(1, 2)[0] as OutgoingEmail)

      expect(resend.recipients).toEqual(['p0@example.com', 'p2@example.com'])
      expect(mailjet.recipients).toEqual(['p1@example.com'])
    })
  })

  describe('batches', () => {
    it('splits a batch that crosses the limit: nothing is sent twice and nothing is lost', async () => {
      await configure('resend', 3)

      await mailer.sendBatch?.(mails(5))

      expect(resend.recipients).toEqual(['p0@example.com', 'p1@example.com', 'p2@example.com'])
      expect(mailjet.recipients).toEqual(['p3@example.com', 'p4@example.com'])
      expect(await usage()).toEqual({ resend: 3, mailjet: 2 })
    })

    it('sends a whole batch to the default when it fits, and to the other when the default is used up', async () => {
      await configure('resend', 4)
      await mailer.sendBatch?.(mails(4))
      await mailer.sendBatch?.(mails(2, 4))

      expect(resend.calls).toEqual([{ via: 'sendBatch', to: mails(4).map((mail) => mail.to) }])
      expect(mailjet.calls).toEqual([{ via: 'sendBatch', to: mails(2, 4).map((mail) => mail.to) }])
    })

    it('takes the last slot for the head of a batch and sends a one-mail head as a single send', async () => {
      await configure('resend', 1)

      await mailer.sendBatch?.(mails(3))

      expect(resend.calls).toEqual([{ via: 'send', to: ['p0@example.com'] }])
      expect(mailjet.calls).toEqual([{ via: 'sendBatch', to: ['p1@example.com', 'p2@example.com'] }])
    })

    it('does nothing for an empty batch', async () => {
      await mailer.sendBatch?.([])

      expect(resend.calls).toEqual([])
      expect(mailjet.calls).toEqual([])
      expect(await usage()).toEqual({ resend: 0, mailjet: 0 })
    })

    it('never grants more than the limit to concurrent sends', async () => {
      await configure('resend', 3)

      await Promise.all([mailer.sendBatch?.(mails(2)), mailer.sendBatch?.(mails(2, 2))])

      expect(resend.sent).toHaveLength(3)
      expect(mailjet.sent).toHaveLength(1)
      expect(new Set([...resend.recipients, ...mailjet.recipients]).size).toBe(4)
      expect(await usage()).toEqual({ resend: 3, mailjet: 1 })
    })
  })

  describe('a 429 from the default provider', () => {
    it('falls back to the other provider and marks the default as used up for the day', async () => {
      await configure('resend', 100)
      resend.failWith = quota()

      await mailer.send(mails(1)[0] as OutgoingEmail)
      resend.failWith = undefined
      await mailer.send(mails(1, 1)[0] as OutgoingEmail)

      // The first mail went to Mailjet; the second never tried Resend again.
      expect(mailjet.recipients).toEqual(['p0@example.com', 'p1@example.com'])
      expect(resend.calls).toHaveLength(1)
      expect(await usage()).toEqual({ resend: 100, mailjet: 2 })
    })

    it('sends the whole of a split batch to the other provider, each mail once', async () => {
      await configure('resend', 3)
      resend.failWith = quota()

      await mailer.sendBatch?.(mails(5))

      expect(resend.sent).toEqual([])
      expect(mailjet.recipients).toEqual(mails(5).map((mail) => mail.to))
      expect(await usage()).toEqual({ resend: 3, mailjet: 5 })
    })

    it('works with Mailjet as the default too', async () => {
      await configure('mailjet', 100)
      mailjet.failWith = quota()

      await mailer.send(mails(1)[0] as OutgoingEmail)

      expect(resend.recipients).toEqual(['p0@example.com'])
      expect(await usage()).toEqual({ resend: 1, mailjet: 100 })
    })

    it.each([
      ['a rate limit', '{"name":"rate_limit_exceeded","message":"Too many requests"}'],
      ['a 429 body nobody documented', 'slow down'],
    ])('sends this call to the other provider on %s but tries the default again next time', async (_label, detail) => {
      await configure('resend', 100)
      resend.failWith = new MailError('Resend rejected the email (429)', 429, detail)

      await mailer.send(mails(1)[0] as OutgoingEmail)
      resend.failWith = undefined
      await mailer.send(mails(1, 1)[0] as OutgoingEmail)

      expect(mailjet.recipients).toEqual(['p0@example.com'])
      expect(resend.recipients).toEqual(['p1@example.com'])
      // The failed attempt left no trace on Resend's count.
      expect(await usage()).toEqual({ resend: 1, mailjet: 1 })
    })

    it.each([
      ['daily_quota_exceeded'],
      ['monthly_quota_exceeded'],
    ])('skips the default for the rest of the day when Resend names %s', async (name) => {
      await configure('resend', 100)
      resend.failWith = new MailError('Resend rejected the email (429)', 429, `{"name":"${name}"}`)

      await mailer.send(mails(1)[0] as OutgoingEmail)
      resend.failWith = undefined
      await mailer.send(mails(1, 1)[0] as OutgoingEmail)

      expect(mailjet.recipients).toEqual(['p0@example.com', 'p1@example.com'])
      expect(resend.calls).toHaveLength(1)
    })

    it('reads a rate limit the same way for Mailjet as the default', async () => {
      await configure('mailjet', 100)
      mailjet.failWith = new MailError('Mailjet rejected the email (429)', 429, 'Too many requests')

      await mailer.send(mails(1)[0] as OutgoingEmail)
      mailjet.failWith = undefined
      await mailer.send(mails(1, 1)[0] as OutgoingEmail)

      expect(resend.recipients).toEqual(['p0@example.com'])
      expect(mailjet.recipients).toEqual(['p1@example.com'])
    })

    it('is thrown when the other provider fails as well, with nothing counted for it', async () => {
      resend.failWith = quota()
      mailjet.failWith = rejected()

      await expect(mailer.send(mails(1)[0] as OutgoingEmail)).rejects.toBe(mailjet.failWith)

      expect((await usage()).mailjet).toBe(0)
    })
  })

  describe('other errors', () => {
    it('throws a MailError of the default provider as it is, and leaves the counter as it was', async () => {
      await configure('resend', 5)
      await mailer.sendBatch?.(mails(2))
      resend.failWith = rejected()

      await expect(mailer.sendBatch?.(mails(3, 2))).rejects.toBe(resend.failWith)

      expect(mailjet.calls).toEqual([])
      expect(await usage()).toEqual({ resend: 2, mailjet: 0 })
    })

    it('also gives the slot back when there was no answer at all (a timeout)', async () => {
      resend.failWith = new Error('aborted')

      await expect(mailer.send(mails(1)[0] as OutgoingEmail)).rejects.toThrow('aborted')

      expect(await usage()).toEqual({ resend: 0, mailjet: 0 })
    })

    it('does not fall back on a 400, which is about the mail and not about the quota', async () => {
      resend.failWith = new MailError('bad address', 422, 'bad address')

      await expect(mailer.send(mails(1)[0] as OutgoingEmail)).rejects.toMatchObject({ status: 422 })

      expect(mailjet.calls).toEqual([])
    })

    it('reports the head of a split batch as sent when the other provider then fails', async () => {
      await configure('resend', 2)
      mailjet.failWith = rejected()

      const error = await mailer.sendBatch?.(mails(5)).catch((caught: unknown) => caught)

      // Not a MailError: a caller must not resend the 2 that Resend already took.
      expect(error).toBeInstanceOf(PartialSendError)
      expect(error).not.toBeInstanceOf(MailError)
      expect(error).toMatchObject({ failed: 3, total: 5 })
      expect(resend.recipients).toEqual(['p0@example.com', 'p1@example.com'])
      expect(await usage()).toEqual({ resend: 2, mailjet: 0 })
    })

    it('reports a partly sent head of a split batch for the whole call and leaves the rest to the caller', async () => {
      await configure('resend', 3)
      resend.failWith = new PartialSendError('2 of 3 accepted', 1, 3)

      const error = await mailer.sendBatch?.(mails(5)).catch((caught: unknown) => caught)

      // 2 of the 5 went out; the other provider is not tried for p3 and p4, because
      // resending part of an uncertain batch is unsafe.
      expect(error).toBeInstanceOf(PartialSendError)
      expect(error).not.toBeInstanceOf(MailError)
      expect(error).toMatchObject({ failed: 3, total: 5 })
      expect(mailjet.calls).toEqual([])
      expect(await usage()).toEqual({ resend: 2, mailjet: 0 })
    })

    it('gives back only the unsent part of a partially sent batch', async () => {
      await configure('resend', 10)
      resend.failWith = new PartialSendError('2 of 5 accepted', 3, 5)

      await expect(mailer.sendBatch?.(mails(5))).rejects.toBeInstanceOf(PartialSendError)

      expect(await usage()).toEqual({ resend: 2, mailjet: 0 })
    })

    it('does not fail a send that went out because the counter could not be written', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      await configure('resend', 1)
      vi.spyOn(repo, 'addMailUsage').mockRejectedValue(new Error('database busy'))

      await expect(mailer.sendBatch?.(mails(3))).resolves.toBeUndefined()

      expect(mailjet.recipients).toEqual(['p1@example.com', 'p2@example.com'])
    })
  })
})

describe('when the counter cannot be read', () => {
  it('sends with Resend, uncounted, instead of losing the mail', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const repo = new JsonFileRepository({ filePath: null })
    vi.spyOn(repo, 'mailState').mockRejectedValue(new Error('no such table: mail_settings'))
    const resend = new FakeProvider()
    const mailjet = new FakeProvider()
    const mailer = createFailoverMailer({ store: repo, providers: { resend, mailjet } })

    await mailer.sendBatch?.(mails(3))

    expect(resend.recipients).toHaveLength(3)
    expect(mailjet.calls).toEqual([])
  })
})

describe('providers that are not both configured', () => {
  it('uses the one provider without reading or counting anything', async () => {
    const adapter = await createD1Adapter(schema)
    const repo = new D1Repository(adapter.db)
    const spy = vi.spyOn(repo, 'mailState')
    const mailjet = new FakeProvider()
    const mailer = createFailoverMailer({ store: repo, providers: { mailjet } })

    // More than any limit would allow: with one provider there is none to apply.
    await repo.saveMailSettings({ defaultProvider: 'resend', dailyLimit: 1 })
    await mailer.sendBatch?.(mails(3))
    await mailer.send(mails(1, 3)[0] as OutgoingEmail)

    expect(mailjet.recipients).toHaveLength(4)
    expect(spy).not.toHaveBeenCalled()
    adapter.close()
  })

  it('is the no-op mailer with none', async () => {
    const mailer = createFailoverMailer({ store: new JsonFileRepository({ filePath: null }), providers: {} })

    expect(mailer).toBe(noopMailer)
  })
})

describe('buildMail', () => {
  const store = new JsonFileRepository({ filePath: null })
  // Fake values: nothing here reaches a provider.
  const env = { RESEND_API_KEY: 'resend-test', MAILJET_API_KEY: 'mj-public', MAILJET_SECRET_KEY: 'mj-private' }

  it('reports which providers have their keys set', () => {
    expect(buildMail({}, store).providers).toEqual([])
    expect(buildMail({ RESEND_API_KEY: 'resend-test' }, store).providers).toEqual(['resend'])
    expect(buildMail(env, store).providers).toEqual(['resend', 'mailjet'])
  })

  it('needs both Mailjet keys, and ignores blank values', () => {
    expect(buildMail({ MAILJET_API_KEY: 'mj-public' }, store).providers).toEqual([])
    expect(buildMail({ MAILJET_SECRET_KEY: 'mj-private' }, store).providers).toEqual([])
    expect(buildMail({ RESEND_API_KEY: '  ', MAILJET_API_KEY: '', MAILJET_SECRET_KEY: '' }, store).providers).toEqual([])
  })

  it('sends through the provider the settings name, with the sender from MAIL_FROM', async () => {
    const requests: { url: string; body: string }[] = []
    const fetchImpl: typeof fetch = async (input, init) => {
      requests.push({ url: String(input), body: String(init?.body) })
      return Response.json({ id: 'x', Messages: [{ Status: 'success' }] })
    }
    const local = new JsonFileRepository({ filePath: null })
    await local.saveMailSettings({ defaultProvider: 'mailjet', dailyLimit: 1 })
    const { mailer } = buildMail({ ...env, MAIL_FROM: 'sender@playciv.app' }, local, {
      fetchImpl,
      now: () => new Date('2026-11-02T10:00:00.000Z'),
    })

    await mailer.send({ to: 'a@example.com', subject: 's', text: 't' })
    await mailer.send({ to: 'b@example.com', subject: 's', text: 't' })

    expect(requests.map((request) => request.url)).toEqual([
      'https://api.mailjet.com/v3.1/send',
      'https://api.resend.com/emails',
    ])
    expect(requests[0]?.body).toContain('sender@playciv.app')
    expect(requests[1]?.body).toContain('sender@playciv.app')
  })
})
