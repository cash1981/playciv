/**
 * Mail failover between Resend and Mailjet (issue #384).
 *
 * Resend's free plan sends 100 mails a day and Mailjet's 200. The admin picks a
 * default provider and a daily limit; mails go to the default until the limit of
 * the UTC day is used up, and the rest of that day to the other provider. The
 * counter lives in the repository (D1 or the JSON file), so it survives restarts
 * and a Worker's many isolates, and a new UTC day starts again at zero.
 *
 * Pure over an injected clock and repository: no environment, no network of its
 * own, so it is tested with fakes. `buildMail` is the one place that reads the
 * environment, shared by the Worker and the Node entry.
 */

import type { Mailer, OutgoingEmail } from './mail.js'
import {
  MailError,
  PartialSendError,
  createMailjetMailer,
  createResendMailer,
  noopMailer,
} from './mail.js'
import type { MailProvider, Repository } from './store/types.js'
import { DEFAULT_MAIL_SETTINGS, MAIL_PROVIDERS } from './store/types.js'

/** What the failover needs of a repository. */
export type MailStore = Pick<
  Repository,
  'mailState' | 'reserveMailSlots' | 'releaseMailSlots' | 'addMailUsage' | 'exhaustMailProvider'
>

export interface FailoverMailerOptions {
  readonly store: MailStore
  /** The mailers that are configured. A provider that is missing is never chosen. */
  readonly providers: Readonly<Partial<Record<MailProvider, Mailer>>>
  /** Injectable clock; its UTC date is the day the counter belongs to. */
  readonly now?: () => Date
}

const otherProvider = (provider: MailProvider): MailProvider =>
  provider === 'resend' ? 'mailjet' : 'resend'

/** The UTC calendar day, `YYYY-MM-DD`. The counter resets at 00:00 UTC. */
export function mailDay(now: Date): string {
  return now.toISOString().slice(0, 10)
}

/**
 * Whether a 429 says the provider's quota is used up, as opposed to a rate limit
 * (a request too soon after another, which passes in a second). Resend names them
 * `daily_quota_exceeded` / `monthly_quota_exceeded` versus `rate_limit_exceeded`;
 * Mailjet's 429 body is not documented, so an unrecognised body counts as a rate
 * limit and the provider is tried again on the next call.
 */
export function isQuotaExhausted(error: MailError): boolean {
  return /quota/i.test(`${error.detail} ${error.message}`)
}

/** One mail goes through `send`, several through `sendBatch`; a mailer without it is driven one at a time. */
async function deliver(mailer: Mailer, emails: readonly OutgoingEmail[]): Promise<void> {
  const [only] = emails
  if (emails.length === 1 && only !== undefined) return mailer.send(only)
  if (mailer.sendBatch !== undefined) return mailer.sendBatch(emails)
  let sent = 0
  for (const email of emails) {
    try {
      await mailer.send(email)
      sent += 1
    } catch (error) {
      if (sent === 0) throw error
      throw new PartialSendError(
        `Sent ${sent} of ${emails.length} emails: ${error instanceof Error ? error.message : String(error)}`,
        emails.length - sent,
        emails.length,
        { cause: error },
      )
    }
  }
}

/**
 * Counting is bookkeeping after the fact: when it fails the mails are already out
 * (or the send already failed), and an error here would make a caller resend them
 * or hide the real error. It is logged and the send goes on; the next 429 from
 * the default provider corrects an undercount.
 */
async function bookkeeping(action: () => Promise<void>, what: string): Promise<void> {
  try {
    await action()
  } catch (error) {
    console.error(`Mail counter: could not ${what}`, error instanceof Error ? error.message : error)
  }
}

/**
 * Chooses the provider per call:
 *
 * - none configured: a no-op; one configured: that one, with no counting;
 * - both: reads the settings, reserves the default provider's room for the day
 *   atomically, and sends what fits there and the rest, in the same call, with
 *   the other provider. A batch that crosses the limit is split, never repeated.
 * - a 429 from the default provider sends the whole call to the other provider.
 *   When it names a quota, the counter was behind: the count is raised to the
 *   limit and later calls skip the default. A rate limit does not do that.
 * - any other error is thrown as it came, after giving back the reservation, so
 *   a failed send leaves no trace in the count.
 *
 * Once part of a batch is out, a failure of the rest is a `PartialSendError`:
 * the caller must not resend what already left.
 */
export function createFailoverMailer(options: FailoverMailerOptions): Mailer {
  const configured = MAIL_PROVIDERS.filter((provider) => options.providers[provider] !== undefined)
  const [first] = configured
  if (first === undefined) return noopMailer
  if (configured.length === 1) return options.providers[first] ?? noopMailer

  const now = options.now ?? (() => new Date())
  const { store } = options

  async function dispatch(emails: readonly OutgoingEmail[]): Promise<void> {
    if (emails.length === 0) return
    const day = mailDay(now())
    let settings = DEFAULT_MAIL_SETTINGS
    let granted: number
    try {
      settings = (await store.mailState(day)).settings
      granted = await store.reserveMailSlots(day, settings.defaultProvider, emails.length, settings.dailyLimit)
    } catch (error) {
      // Without the counter (a database error, or a deploy that is ahead of its
      // migration) mail still goes out as it did before the failover: with the
      // default provider, uncounted. Nothing was sent yet, so this cannot repeat a mail.
      console.error('Mail counter unavailable; sending with the default provider', error instanceof Error ? error.message : error)
      const fallback = options.providers[DEFAULT_MAIL_SETTINGS.defaultProvider]
      if (fallback === undefined) throw error
      return deliver(fallback, emails)
    }
    const primary = settings.defaultProvider
    const secondary = otherProvider(primary)
    const primaryMailer = options.providers[primary]
    const secondaryMailer = options.providers[secondary]
    if (primaryMailer === undefined || secondaryMailer === undefined) return

    const head = emails.slice(0, granted)
    let rest: readonly OutgoingEmail[] = emails.slice(granted)
    let delivered = 0

    if (head.length > 0) {
      try {
        await deliver(primaryMailer, head)
        delivered = head.length
      } catch (error) {
        if (error instanceof MailError && error.status === 429) {
          // Nothing in `head` was sent, so the whole call can go to the other
          // provider. Only a 429 that names a quota says the day is used up; a
          // rate limit passes in a second and must not move the day to the other.
          if (isQuotaExhausted(error)) {
            await bookkeeping(
              () => store.exhaustMailProvider(day, primary, settings.dailyLimit),
              `mark ${primary} as used up`,
            )
          } else {
            await bookkeeping(() => store.releaseMailSlots(day, primary, head.length), `give back ${primary} slots`)
          }
          rest = emails
        } else {
          const unsent = error instanceof PartialSendError ? error.failed : head.length
          await bookkeeping(() => store.releaseMailSlots(day, primary, unsent), `give back ${primary} slots`)
          if (error instanceof PartialSendError && rest.length > 0) {
            // The part for the other provider is not tried: resending any of an
            // uncertain batch is unsafe. The error describes the whole call, not just the head.
            const accepted = head.length - error.failed
            throw new PartialSendError(
              `${accepted} of ${emails.length} emails were sent: ${error.message}`,
              emails.length - accepted,
              emails.length,
              { cause: error },
            )
          }
          throw error
        }
      }
    }

    if (rest.length === 0) return
    try {
      await deliver(secondaryMailer, rest)
    } catch (error) {
      const accepted = error instanceof PartialSendError ? rest.length - error.failed : 0
      await bookkeeping(() => store.addMailUsage(day, secondary, accepted), `count ${secondary} mails`)
      if (delivered + accepted === 0) throw error
      const reason = error instanceof Error ? error.message : String(error)
      throw new PartialSendError(
        `${delivered + accepted} of ${emails.length} emails were sent: ${reason}`,
        emails.length - delivered - accepted,
        emails.length,
        { cause: error },
      )
    }
    await bookkeeping(() => store.addMailUsage(day, secondary, rest.length), `count ${secondary} mails`)
  }

  return {
    send: (email) => dispatch([email]),
    sendBatch: (emails) => dispatch(emails),
  }
}

/** The environment variables the providers are built from; the Worker's `Env` and `process.env` both fit. */
export interface MailEnvironment {
  readonly RESEND_API_KEY?: string | undefined
  readonly MAILJET_API_KEY?: string | undefined
  readonly MAILJET_SECRET_KEY?: string | undefined
  readonly MAIL_FROM?: string | undefined
}

export interface BuiltMail {
  readonly mailer: Mailer
  /** The providers that have their keys set, for the admin card and the reminder switch. */
  readonly providers: readonly MailProvider[]
}

export interface BuildMailOptions {
  readonly now?: () => Date
  /** Injectable for tests; the providers' default is the global `fetch`. */
  readonly fetchImpl?: typeof fetch
}

const DEFAULT_MAIL_FROM = 'noreply@playciv.app'

const present = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

/**
 * Builds the mailer from the environment: Resend needs `RESEND_API_KEY`, Mailjet
 * needs both `MAILJET_API_KEY` and `MAILJET_SECRET_KEY`; `MAIL_FROM` is the sender
 * for both (it must be validated at each provider).
 */
export function buildMail(
  env: MailEnvironment,
  store: MailStore,
  options: BuildMailOptions = {},
): BuiltMail {
  const from = present(env.MAIL_FROM) ?? DEFAULT_MAIL_FROM
  const fetchImpl = options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }
  const providers: Partial<Record<MailProvider, Mailer>> = {}

  const resendKey = present(env.RESEND_API_KEY)
  if (resendKey !== undefined) {
    providers.resend = createResendMailer({ apiKey: resendKey, from, ...fetchImpl })
  }
  const mailjetKey = present(env.MAILJET_API_KEY)
  const mailjetSecret = present(env.MAILJET_SECRET_KEY)
  if (mailjetKey !== undefined && mailjetSecret !== undefined) {
    providers.mailjet = createMailjetMailer({
      apiKey: mailjetKey,
      secretKey: mailjetSecret,
      from,
      ...fetchImpl,
    })
  }

  return {
    mailer: createFailoverMailer({
      store,
      providers,
      ...(options.now === undefined ? {} : { now: options.now }),
    }),
    providers: MAIL_PROVIDERS.filter((provider) => providers[provider] !== undefined),
  }
}
