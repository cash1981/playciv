/**
 * Outgoing email. Java: `email/SendEmail.java`, which used SendGrid and read
 * `SENDGRID_USERNAME`/`SENDGRID_PASSWORD` from the environment. This rewrite
 * uses Resend instead (issue #30).
 *
 * The engine never sends mail: it is pure and has no clock or I/O. The server
 * owns both, so a `Mailer` is built here and injected into the app.
 */

export interface OutgoingEmail {
  readonly to: string
  readonly subject: string
  readonly text: string
  /** Optional HTML alternative; set by the admin broadcast (issue #92). */
  readonly html?: string
}

export interface Mailer {
  send(email: OutgoingEmail): Promise<void>
  /**
   * Sends several mails in one provider request. Optional: a mailer without it
   * (the no-op mailer, test doubles) is driven one `send` at a time. Throws
   * `MailError` when the provider answers with a non-2xx status; the whole
   * batch is then treated as not sent.
   */
  sendBatch?(emails: readonly OutgoingEmail[]): Promise<void>
}

/**
 * The provider answered, but not with a 2xx. `status` and `detail` (the body,
 * which for Resend names the offending field) let a caller decide whether to
 * stop, split a batch or give up. A network error or a timeout is not a
 * `MailError`: no answer arrived.
 */
export class MailError extends Error {
  readonly status: number
  readonly detail: string

  constructor(message: string, status: number, detail: string) {
    super(message)
    this.name = 'MailError'
    this.status = status
    this.detail = detail
  }
}

/**
 * A batch that went out in part: some mails were accepted and the rest were not
 * (Mailjet reports each message of a request on its own, and a batch the mailer
 * had to chunk can fail after its first chunk). Deliberately not a `MailError`:
 * a caller must not treat the batch as unsent and resend it, because that would
 * mail the accepted recipients twice. `notifications.ts` treats any error that is
 * not a `MailError` as an uncertain send and does not retry it by itself, which
 * is the safe reading here.
 */
export class PartialSendError extends Error {
  /** How many of the mails were not accepted. */
  readonly failed: number
  readonly total: number

  constructor(message: string, failed: number, total: number, options?: { readonly cause?: unknown }) {
    super(message, options)
    this.name = 'PartialSendError'
    this.failed = failed
    this.total = total
  }
}

/**
 * Sends nothing. The default when no provider is configured, so local
 * development and tests never talk to a mail provider — Java behaved the same
 * way when the SendGrid environment variables were missing (it logged and
 * returned false rather than failing the request).
 */
export const noopMailer: Mailer = {
  async send() {
    // Intentionally empty.
  },
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails'
const RESEND_BATCH_ENDPOINT = 'https://api.resend.com/emails/batch'

/**
 * A send that hangs must not hold a game request open: the action is already
 * committed by the time we send, so a slow provider would otherwise make the
 * client time out on a request that in fact succeeded, and a retry could hit a
 * new state. Five seconds is far above Resend's normal latency.
 */
const DEFAULT_TIMEOUT_MS = 5_000

/** A batch of up to 100 mails takes Resend longer than a single one. */
const DEFAULT_BATCH_TIMEOUT_MS = 15_000

export interface ResendMailerOptions {
  readonly apiKey: string
  readonly from: string
  /** Milliseconds before the request is aborted; defaults to 5 seconds. */
  readonly timeoutMs?: number
  /** Milliseconds before a batch request is aborted; defaults to 15 seconds. */
  readonly batchTimeoutMs?: number
  /** Injectable for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch
}

/**
 * The Resend REST API the `resend` SDK wraps. Calling it directly keeps the
 * server free of a new dependency, and `fetch` is available on the Node
 * version the API runs on and on Cloudflare Workers.
 */
export function createResendMailer(options: ResendMailerOptions): Mailer {
  const doFetch = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const batchTimeoutMs = options.batchTimeoutMs ?? DEFAULT_BATCH_TIMEOUT_MS

  const payload = (email: OutgoingEmail): Record<string, string> => ({
    from: options.from,
    to: email.to,
    subject: email.subject,
    text: email.text,
    // Resend treats an absent `html` as a plain-text mail; only add it
    // when a caller supplied one, so the existing mails are unchanged.
    ...(email.html !== undefined ? { html: email.html } : {}),
  })

  async function post(url: string, body: unknown, timeout: number): Promise<Response> {
    return doFetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
  }

  return {
    async send(email: OutgoingEmail): Promise<void> {
      const response = await post(RESEND_ENDPOINT, payload(email), timeoutMs)
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new MailError(
          `Resend rejected the email (${response.status}): ${detail}`,
          response.status,
          detail,
        )
      }
    },

    /**
     * `POST /emails/batch`: a JSON array of up to 100 mails, each with its own
     * recipient. Resend rejects the whole request when one mail fails
     * validation, which is why the caller may need to split a failed batch.
     */
    async sendBatch(emails: readonly OutgoingEmail[]): Promise<void> {
      const response = await post(RESEND_BATCH_ENDPOINT, emails.map(payload), batchTimeoutMs)
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new MailError(
          `Resend rejected the email batch (${response.status}): ${detail}`,
          response.status,
          detail,
        )
      }
    },
  }
}

const MAILJET_ENDPOINT = 'https://api.mailjet.com/v3.1/send'

/** The most messages Mailjet accepts in one Send API v3.1 request (`mj-0008`). */
export const MAILJET_BATCH_SIZE = 50

export interface MailjetMailerOptions {
  /** The API key (public). */
  readonly apiKey: string
  /** The secret key (private). */
  readonly secretKey: string
  /** A validated sender: `address` or `Name <address>`. */
  readonly from: string
  /** Milliseconds before the request is aborted; defaults to 5 seconds. */
  readonly timeoutMs?: number
  /** Milliseconds before a batch request is aborted; defaults to 15 seconds. */
  readonly batchTimeoutMs?: number
  /** Injectable for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch
}

/** `Name <address>` is how `MAIL_FROM` may be written for Resend; Mailjet wants the parts apart. */
export function splitSender(from: string): { Email: string; Name?: string } {
  // Plain string parsing, not a regular expression: `\s*(.*?)\s*<` backtracks
  // polynomially on a long run of spaces (CodeQL js/polynomial-redos).
  const trimmed = from.trim()
  const open = trimmed.lastIndexOf('<')
  if (open === -1 || !trimmed.endsWith('>')) return { Email: trimmed }
  const address = trimmed.slice(open + 1, -1).trim()
  if (address === '' || address.includes('>')) return { Email: trimmed }
  let name = trimmed.slice(0, open).trim()
  if (name.length >= 2 && name.startsWith('"') && name.endsWith('"')) name = name.slice(1, -1).trim()
  return { Email: address, ...(name === '' ? {} : { Name: name }) }
}

interface MailjetMessageResult {
  readonly Status?: unknown
  readonly Errors?: unknown
}

/** The readable part of a Mailjet error body: `ErrorMessage`s, global or per message. */
function mailjetDetail(body: unknown, raw: string): string {
  if (typeof body === 'object' && body !== null) {
    const record = body as { ErrorMessage?: unknown; Messages?: unknown }
    const found: string[] = []
    if (typeof record.ErrorMessage === 'string') found.push(record.ErrorMessage)
    if (Array.isArray(record.Messages)) {
      for (const message of record.Messages as MailjetMessageResult[]) {
        if (!Array.isArray(message.Errors)) continue
        for (const error of message.Errors as { ErrorMessage?: unknown }[]) {
          if (typeof error.ErrorMessage === 'string' && !found.includes(error.ErrorMessage)) {
            found.push(error.ErrorMessage)
          }
        }
      }
    }
    if (found.length > 0) return found.join('; ').slice(0, 300)
  }
  return raw.slice(0, 300)
}

/** The `StatusCode` Mailjet gives a failed message, for the `MailError` status. */
function mailjetErrorStatus(body: unknown): number | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const messages = (body as { Messages?: unknown }).Messages
  if (!Array.isArray(messages)) return undefined
  for (const message of messages as MailjetMessageResult[]) {
    if (!Array.isArray(message.Errors)) continue
    for (const error of message.Errors as { StatusCode?: unknown }[]) {
      if (typeof error.StatusCode === 'number') return error.StatusCode
    }
  }
  return undefined
}

/**
 * Mailjet's Send API v3.1 (issue #384): `POST /v3.1/send` with HTTP Basic auth
 * (API key and secret key) and a `Messages` array of at most 50. Like the Resend
 * mailer it uses `fetch` directly, so there is no SDK to add.
 *
 * Mailjet processes the messages of a request one by one: the answer lists a
 * `Status` (`success` or `error`) for each, and a bad address fails only its own
 * message. A request in which every message failed is a `MailError`; one in
 * which only some did is a `PartialSendError`, because the others were sent.
 */
export function createMailjetMailer(options: MailjetMailerOptions): Mailer {
  const doFetch = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const batchTimeoutMs = options.batchTimeoutMs ?? DEFAULT_BATCH_TIMEOUT_MS
  const sender = splitSender(options.from)
  const authorization = `Basic ${btoa(`${options.apiKey}:${options.secretKey}`)}`

  const message = (email: OutgoingEmail): Record<string, unknown> => ({
    From: sender,
    To: [{ Email: email.to }],
    Subject: email.subject,
    TextPart: email.text,
    // Mailjet does not derive a text part from the HTML or the other way round,
    // so each is sent exactly as given; `HTMLPart` only when a caller set one.
    ...(email.html !== undefined ? { HTMLPart: email.html } : {}),
  })

  /** One request of at most `MAILJET_BATCH_SIZE` mails. Throws unless every one was accepted. */
  async function post(emails: readonly OutgoingEmail[], timeout: number): Promise<void> {
    const response = await doFetch(MAILJET_ENDPOINT, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ Messages: emails.map(message) }),
      signal: AbortSignal.timeout(timeout),
    })
    const raw = await response.text().catch(() => '')
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      body = undefined
    }
    const results = typeof body === 'object' && body !== null ? (body as { Messages?: unknown }).Messages : undefined
    const statuses = Array.isArray(results) ? (results as MailjetMessageResult[]).map((entry) => entry.Status) : []
    const accepted = statuses.filter((status) => status === 'success').length

    if (response.ok && statuses.length === 0) return
    if (response.ok && accepted === emails.length) return

    const detail = mailjetDetail(body, raw)
    if (accepted > 0) {
      throw new PartialSendError(
        `Mailjet accepted ${accepted} of ${emails.length} emails: ${detail}`,
        emails.length - accepted,
        emails.length,
      )
    }
    // Nothing was accepted: the provider's own status, or a failed message's when the request itself was 200.
    const status = response.ok ? (mailjetErrorStatus(body) ?? 400) : response.status
    throw new MailError(`Mailjet rejected the email (${status}): ${detail}`, status, detail)
  }

  return {
    send: (email) => post([email], timeoutMs),

    /**
     * Chunks of 50, one request each and in order. A failure of the first chunk
     * is that chunk's own error and nothing was sent. Once any mail was accepted
     * the batch is a `PartialSendError`, however the rest failed: a 429 on the
     * second request must not read as "the whole batch was refused".
     */
    async sendBatch(emails: readonly OutgoingEmail[]): Promise<void> {
      let accepted = 0
      for (let at = 0; at < emails.length; at += MAILJET_BATCH_SIZE) {
        const chunk = emails.slice(at, at + MAILJET_BATCH_SIZE)
        try {
          await post(chunk, batchTimeoutMs)
          accepted += chunk.length
        } catch (error) {
          const inChunk = error instanceof PartialSendError ? chunk.length - error.failed : 0
          if (accepted + inChunk === 0) throw error
          const detail = error instanceof Error ? error.message : String(error)
          throw new PartialSendError(
            `Mailjet accepted ${accepted + inChunk} of ${emails.length} emails: ${detail}`,
            emails.length - accepted - inChunk,
            emails.length,
            { cause: error },
          )
        }
      }
    },
  }
}
