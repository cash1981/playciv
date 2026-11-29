/**
 * The Mailjet mailer (issue #384). No network: `fetchImpl` is injected. The
 * request and answer shapes follow Mailjet's Send API v3.1 documentation
 * (dev.mailjet.com, "Send in bulk" and "Send API errors").
 */

import { describe, expect, it } from 'vitest'

import type { OutgoingEmail } from '../src/mail.js'
import {
  MailError,
  MAILJET_BATCH_SIZE,
  PartialSendError,
  createMailjetMailer,
  splitSender,
} from '../src/mail.js'

// Obviously fake values: these are test inputs, not credentials.
const keys = { apiKey: 'public-test', secretKey: 'private-test' }

interface Captured {
  readonly url: string
  readonly init: RequestInit
  readonly body: { Messages: Record<string, unknown>[] }
}

function recordingFetch(answer: (call: Captured, index: number) => Response): {
  readonly fetchImpl: typeof fetch
  readonly calls: Captured[]
} {
  const calls: Captured[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const call: Captured = {
      url: String(input),
      init: init ?? {},
      body: JSON.parse(String(init?.body)) as Captured['body'],
    }
    calls.push(call)
    return answer(call, calls.length - 1)
  }
  return { fetchImpl, calls }
}

const succeeded = (call: Captured): Response =>
  Response.json({ Messages: call.body.Messages.map(() => ({ Status: 'success' })) })

const mails = (count: number): OutgoingEmail[] =>
  Array.from({ length: count }, (_, index) => ({
    to: `p${index}@example.com`,
    subject: 'Hi',
    text: `Body ${index}`,
  }))

const errorEntry = (message: string, statusCode = 400): object => ({
  Status: 'error',
  Errors: [{ ErrorCode: 'mj-0013', StatusCode: statusCode, ErrorMessage: message }],
})

describe('Mailjet mailer', () => {
  it('posts one message to the v3.1 endpoint with Basic auth', async () => {
    const { fetchImpl, calls } = recordingFetch(succeeded)
    const mailer = createMailjetMailer({ ...keys, from: 'noreply@playciv.app', fetchImpl })

    await mailer.send({ to: 'to@example.com', subject: 'Hi', text: 'Body' })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://api.mailjet.com/v3.1/send')
    expect(calls[0]?.init.method).toBe('POST')
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers['authorization']).toBe(`Basic ${btoa('public-test:private-test')}`)
    expect(headers['content-type']).toBe('application/json')
    expect(calls[0]?.body).toEqual({
      Messages: [
        {
          From: { Email: 'noreply@playciv.app' },
          To: [{ Email: 'to@example.com' }],
          Subject: 'Hi',
          TextPart: 'Body',
        },
      ],
    })
  })

  it('sends the html alternative as HTMLPart only when there is one', async () => {
    const { fetchImpl, calls } = recordingFetch(succeeded)
    const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

    await mailer.send({ to: 'x@y.z', subject: 's', text: 't', html: '<p>t</p>' })

    expect(calls[0]?.body.Messages[0]).toMatchObject({ TextPart: 't', HTMLPart: '<p>t</p>' })
  })

  it('splits a "Name <address>" sender into Name and Email', async () => {
    const { fetchImpl, calls } = recordingFetch(succeeded)
    const mailer = createMailjetMailer({ ...keys, from: 'Playciv <noreply@playciv.app>', fetchImpl })

    await mailer.send({ to: 'x@y.z', subject: 's', text: 't' })

    expect(calls[0]?.body.Messages[0]?.['From']).toEqual({
      Email: 'noreply@playciv.app',
      Name: 'Playciv',
    })
  })

  it.each([
    ['noreply@playciv.app', { Email: 'noreply@playciv.app' }],
    ['  noreply@playciv.app  ', { Email: 'noreply@playciv.app' }],
    ['<noreply@playciv.app>', { Email: 'noreply@playciv.app' }],
    ['Playciv <noreply@playciv.app>', { Email: 'noreply@playciv.app', Name: 'Playciv' }],
    ['  "Playciv Team"  <  noreply@playciv.app  >  ', { Email: 'noreply@playciv.app', Name: 'Playciv Team' }],
    ['"" <noreply@playciv.app>', { Email: 'noreply@playciv.app' }],
    ['Playciv <>', { Email: 'Playciv <>' }],
    ['Playciv <a>b>', { Email: 'Playciv <a>b>' }],
  ])('reads the sender %j', (from, expected) => {
    expect(splitSender(from)).toEqual(expected)
  })

  it('parses a sender made of very many spaces in linear time', () => {
    const hostile = `${' '.repeat(200_000)}x${' '.repeat(200_000)}<`
    const started = performance.now()
    expect(splitSender(hostile)).toEqual({ Email: hostile.trim() })
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('throws a MailError with the status and Mailjet\'s ErrorMessage on a 401', async () => {
    const { fetchImpl } = recordingFetch(
      () =>
        Response.json(
          { ErrorIdentifier: 'x', ErrorCode: 'mj-0015', ErrorMessage: 'Bad credentials', StatusCode: 401 },
          { status: 401 },
        ),
    )
    const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

    const error = await mailer
      .send({ to: 'x@y.z', subject: 's', text: 't' })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MailError)
    expect((error as MailError).status).toBe(401)
    expect((error as MailError).detail).toBe('Bad credentials')
  })

  it('keeps a 429 as a MailError with status 429, which is what the failover reacts to', async () => {
    const { fetchImpl } = recordingFetch(() => new Response('{"ErrorMessage":"Too many"}', { status: 429 }))
    const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

    const error = await mailer.sendBatch?.(mails(2)).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MailError)
    expect((error as MailError).status).toBe(429)
  })

  it('treats a message that failed in an otherwise ordinary answer as a rejection', async () => {
    const { fetchImpl } = recordingFetch(() =>
      Response.json({ Messages: [errorEntry('Email address is invalid')] }, { status: 200 }),
    )
    const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

    const error = await mailer
      .send({ to: 'not-an-address', subject: 's', text: 't' })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(MailError)
    expect((error as MailError).status).toBe(400)
    expect((error as MailError).detail).toBe('Email address is invalid')
  })

  it('aborts a send that exceeds the timeout', async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', timeoutMs: 5, fetchImpl })

    await expect(mailer.send({ to: 'x@y.z', subject: 's', text: 't' })).rejects.toThrow('aborted')
  })

  describe('sendBatch', () => {
    it('puts every mail in one request, in order, one message each', async () => {
      const { fetchImpl, calls } = recordingFetch(succeeded)
      const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

      await mailer.sendBatch?.(mails(3))

      expect(calls).toHaveLength(1)
      expect(calls[0]?.body.Messages.map((message) => message['To'])).toEqual([
        [{ Email: 'p0@example.com' }],
        [{ Email: 'p1@example.com' }],
        [{ Email: 'p2@example.com' }],
      ])
    })

    it('sends at most 50 messages per request, which is Mailjet\'s limit', async () => {
      const { fetchImpl, calls } = recordingFetch(succeeded)
      const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

      await mailer.sendBatch?.(mails(120))

      expect(MAILJET_BATCH_SIZE).toBe(50)
      expect(calls.map((call) => call.body.Messages.length)).toEqual([50, 50, 20])
      const recipients = calls.flatMap((call) => call.body.Messages.map((m) => (m['To'] as { Email: string }[])[0]?.Email))
      expect(recipients).toEqual(mails(120).map((mail) => mail.to))
    })

    it('rejects the whole batch with a MailError when every message failed', async () => {
      const { fetchImpl } = recordingFetch((call) =>
        Response.json(
          { Messages: call.body.Messages.map(() => errorEntry('Bad sender', 403)) },
          { status: 400 },
        ),
      )
      const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

      const error = await mailer.sendBatch?.(mails(2)).catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(MailError)
      expect((error as MailError).status).toBe(400)
      expect((error as MailError).detail).toBe('Bad sender')
    })

    it('reports a batch that went out in part as a PartialSendError, never as a plain rejection', async () => {
      // The caller must not resend the 2 that were accepted: that would mail them twice.
      const { fetchImpl } = recordingFetch(() =>
        Response.json({
          Messages: [{ Status: 'success' }, errorEntry('Email address is invalid'), { Status: 'success' }],
        }),
      )
      const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

      const error = await mailer.sendBatch?.(mails(3)).catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(PartialSendError)
      expect(error).not.toBeInstanceOf(MailError)
      expect(error).toMatchObject({ failed: 1, total: 3 })
    })

    it('reports a later chunk that fails as partial, because the first chunk is delivered', async () => {
      const { fetchImpl, calls } = recordingFetch((call, index) =>
        index === 0 ? succeeded(call) : new Response('{"ErrorMessage":"quota"}', { status: 429 }),
      )
      const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

      const error = await mailer.sendBatch?.(mails(70)).catch((caught: unknown) => caught)

      expect(calls).toHaveLength(2)
      expect(error).toBeInstanceOf(PartialSendError)
      expect(error).toMatchObject({ failed: 20, total: 70 })
      expect((error as PartialSendError).cause).toBeInstanceOf(MailError)
    })

    it('throws the first chunk\'s own error when nothing was sent yet', async () => {
      const { fetchImpl, calls } = recordingFetch(() => new Response('nope', { status: 401 }))
      const mailer = createMailjetMailer({ ...keys, from: 'a@b.c', fetchImpl })

      const error = await mailer.sendBatch?.(mails(70)).catch((caught: unknown) => caught)

      expect(calls).toHaveLength(1)
      expect(error).toBeInstanceOf(MailError)
      expect((error as MailError).status).toBe(401)
    })
  })
})
