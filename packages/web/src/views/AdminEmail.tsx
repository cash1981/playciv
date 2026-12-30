/**
 * Admin: the one form that emails all players (issues #92, #484), either over several days through the queue or at
 * once. Both ways share the subject, message, unsubscribe box and skip list.
 */

import { useEffect, useState } from 'react'

import { errorMessage, isUnauthorized } from '../App.js'
import { useT } from '../i18n/index.js'
import { api } from '../lib/api.js'
import type { AdminUserDto, BroadcastQueueDto, BroadcastResultDto } from '../lib/api.js'
import type { MarkdownEditorComponent } from './MarkdownEditor.js'

/** Java's subject was "Message from cash at playciv.com"; the domain moved. */
const DEFAULT_SUBJECT = 'Message from cash at playciv.app'

/**
 * The skip box takes addresses separated by newlines, commas or spaces, so a
 * list copied from a spreadsheet or from the last run's result both work.
 */
function parseAddressList(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((address) => address.trim())
    .filter((address) => address !== '')
}

const PER_DAY_DEFAULT = '50'
const PER_DAY_MAX = 300

/** The "Per day" field: a whole number from 1 to 300, or `'invalid'`. */
function parsePerDay(text: string): number | 'invalid' {
  const trimmed = text.trim()
  return /^[0-9]+$/.test(trimmed) && Number(trimmed) >= 1 && Number(trimmed) <= PER_DAY_MAX
    ? Number(trimmed)
    : 'invalid'
}

interface Props {
  /** For the estimate of how many the queue would mail. */
  readonly users: readonly AdminUserDto[]
  readonly onUnauthorized: () => void
  readonly editorComponent: MarkdownEditorComponent
}

/**
 * The queue is sent by a daily job (17:00 UTC), `perDay` recipients at a time. Its status is read when the panel
 * opens and after each action, never on a timer.
 */
export function AdminEmailPanel({ users, onUnauthorized, editorComponent: EditorComponent }: Props): React.JSX.Element {
  const t = useT()
  const [delivery, setDelivery] = useState<'queue' | 'now'>('queue')
  const [subject, setSubject] = useState(DEFAULT_SUBJECT)
  const [body, setBody] = useState('')
  const [includeUnsubscribed, setIncludeUnsubscribed] = useState(false)
  const [skipAddresses, setSkipAddresses] = useState('')
  // Unset follows the skip list: a mail that leaves people out is often a trial run, so it is not published
  const [publishChoice, setPublishChoice] = useState<boolean | null>(null)
  const [broadcastResult, setBroadcastResult] = useState<BroadcastResultDto | null>(null)
  const [perDayText, setPerDayText] = useState(PER_DAY_DEFAULT)
  const [queue, setQueue] = useState<BroadcastQueueDto | null>(null)
  /** The direct send is running. */
  const [sending, setSending] = useState(false)
  /** A queue action is running. */
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const publish = publishChoice ?? parseAddressList(skipAddresses).length === 0
  const perDay = parsePerDay(perDayText)
  const active = queue?.status === 'active'
  const busy = sending || working
  const empty = subject.trim() === '' || body.trim() === ''

  useEffect(() => {
    let current = true
    api
      .broadcastQueue()
      .then((answer) => {
        if (current) setQueue(answer.queue)
      })
      .catch((caught: unknown) => {
        if (isUnauthorized(caught)) return onUnauthorized()
        if (current) setError(errorMessage(caught))
      })
    return () => {
      current = false
    }
  }, [onUnauthorized])

  /** Runs one queue action, reporting a failure here and a lapsed session to the app. */
  async function act(action: () => Promise<void>): Promise<void> {
    setWorking(true)
    setError(null)
    setNotice(null)
    try {
      await action()
    } catch (caught) {
      if (isUnauthorized(caught)) return onUnauthorized()
      setError(errorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function sendNow(): Promise<void> {
    if (busy || empty) return
    const exclude = parseAddressList(skipAddresses)
    const audience = includeUnsubscribed
      ? 'every player, including those who unsubscribed'
      : 'every player with an email address'
    const question =
      `Send this email to ${audience}` +
      (exclude.length === 0 ? '' : `, skipping ${exclude.length} listed addresses`) +
      '. This sends everything now and skips the queue; Resend\'s free plan allows only ' +
      '100 mails a day. Choose "Over several days" for a normal announcement. Send now?'
    if (!window.confirm(`${question}${publish ? ' It will also be public on the News page.' : ''}`)) return
    setSending(true)
    setError(null)
    setNotice(null)
    setBroadcastResult(null)
    try {
      const result = await api.broadcastEmail(subject.trim(), body, includeUnsubscribed, { exclude, publish })
      setBroadcastResult(result)
      // Keep the message while the run is unfinished, so it can be sent again
      // for the rest without being retyped. A failed address does not count as
      // unfinished: one malformed stored address would keep the old message in
      // the composer for good.
      if (result.deferred === 0 && result.stopReason === null) {
        setBody('')
      }
    } catch (caught) {
      if (isUnauthorized(caught)) return onUnauthorized()
      setError(errorMessage(caught))
    } finally {
      setSending(false)
    }
  }

  /** The accounts the queue would take, as far as the user list shows: the server decides. */
  function estimateRecipients(exclude: readonly string[]): number {
    const skipped = new Set(exclude.map((address) => address.toLowerCase()))
    return users.filter(
      (user) =>
        user.email !== null &&
        user.email.trim() !== '' &&
        (includeUnsubscribed || user.disableEmail !== true) &&
        !skipped.has(user.email.trim().toLowerCase()),
    ).length
  }

  async function queueIt(): Promise<void> {
    if (busy || active || perDay === 'invalid') return
    if (subject.trim() === '' || body.trim() === '') return
    const exclude = parseAddressList(skipAddresses)
    const recipients = estimateRecipients(exclude)
    const days = Math.max(1, Math.ceil(recipients / perDay))
    if (
      !window.confirm(
        `Queue this email for about ${recipients} players, ${perDay} a day? ` +
          `It will take about ${days} ${days === 1 ? 'day' : 'days'}, ` +
          'and the recipients are fixed now. It is public on the News page at once.',
      )
    ) {
      return
    }
    await act(async () => {
      const answer = await api.queueBroadcast(subject.trim(), body, includeUnsubscribed, {
        perRun: perDay,
        exclude,
      })
      setQueue(answer.queue)
      // The queue has taken over from the last direct send, so its advice on resuming no longer applies. Only after
      // success: until then that result holds the only list of who already has the mail
      setBroadcastResult(null)
      const total = answer.queue.counts.pending
      const left = answer.skipped
      setNotice(
        `Queued for ${total} players. Left out: ${left.noAddress} without an address, ` +
          `${left.unsubscribed} unsubscribed, ${left.excluded} on the skip list` +
          (answer.rejected.length === 0
            ? '.'
            : `, ${answer.rejected.length} with an invalid address (${answer.rejected
                .map((entry) => entry.email)
                .join(', ')}).`),
      )
      setBody('')
    })
  }

  async function runNow(): Promise<void> {
    if (queue === null) return
    const batch = Math.min(queue.perRun, queue.counts.pending)
    if (
      !window.confirm(
        `Send the next batch now? Up to ${batch} of the ${queue.counts.pending} pending ` +
          'recipients will be mailed.',
      )
    ) {
      return
    }
    await act(async () => {
      const answer = await api.runBroadcastQueue()
      setQueue(answer.queue)
      const { run } = answer
      setNotice(
        `Sent ${run.sent}, failed ${run.failed}` +
          (run.released > 0 ? `, ${run.released} put back for the next run` : '') +
          (run.indeterminate > 0
            ? `, ${run.indeterminate} not confirmed (they may have been delivered; see the stuck rows)`
            : '') +
          (run.finished ? '. The queue is finished.' : '.') +
          (run.stopReason === null ? '' : ` The run stopped early: ${run.stopReason}`),
      )
    })
  }

  async function releaseStuck(): Promise<void> {
    if (
      !window.confirm(
        "Check Resend's email log first. These mails may already have been delivered, " +
          'and releasing them can send them twice. Do not use this while a run may be in ' +
          'progress (the 17:00 UTC run, or "Send next batch now"). Release the stuck rows anyway?',
      )
    ) {
      return
    }
    await act(async () => {
      const answer = await api.releaseStuckBroadcastQueue()
      setQueue(answer.queue)
      setNotice(`Released ${answer.released} stuck rows; the next run will send them.`)
    })
  }

  async function cancel(): Promise<void> {
    if (!window.confirm('Cancel this queue? Recipients still pending will not be sent. If nothing has gone out, it is also removed from News.')) return
    await act(async () => {
      const answer = await api.cancelBroadcastQueue()
      setQueue(answer.queue)
      setNotice('The queue was cancelled.')
    })
  }

  return (
    <section className="panel">
      <h2>Email all players</h2>
      <p className="muted">
        The body is written in Markdown and sent as a formatted email, with the Markdown source as the plain-text
        fallback. Every account with an email address gets its own copy, greeted with its username and carrying the
        unsubscribe link.
      </p>
      <p className="muted">
        Mail can be published on the <a href="/news" target="_blank" rel="noopener">News</a> page, which anybody can
        read, and a post cannot be removed.
      </p>

      <label className="inline-label">
        Subject
        <input
          value={subject}
          disabled={busy}
          onChange={(event) => setSubject(event.target.value)}
          style={{ flex: 1, minWidth: 0 }}
        />
      </label>

      <EditorComponent
        value={body}
        onChange={setBody}
        readOnly={busy}
        ariaLabel="Email body"
        placeholder="Write the message in Markdown …"
      />

      <label className="admin-choice">
        <input
          type="checkbox"
          checked={includeUnsubscribed}
          disabled={busy}
          onChange={(event) => setIncludeUnsubscribed(event.target.checked)}
        />
        Also send to players who have unsubscribed
      </label>

      <label>
        Skip these addresses
        <textarea
          value={skipAddresses}
          disabled={busy}
          placeholder="One per line, or separated by commas or spaces"
          onChange={(event) => setSkipAddresses(event.target.value)}
        />
      </label>

      <fieldset className="admin-delivery">
        <legend>When to send</legend>
        <label className="admin-choice">
          <input
            type="radio"
            name="delivery"
            checked={delivery === 'queue'}
            disabled={busy}
            onChange={() => setDelivery('queue')}
          />
          Over several days
        </label>
        <label className="admin-choice">
          <input
            type="radio"
            name="delivery"
            checked={delivery === 'now'}
            disabled={busy}
            onChange={() => setDelivery('now')}
          />
          Now
        </label>
      </fieldset>

      {error !== null && <div className="error">{error}</div>}
      {notice !== null && <div className="notice">{notice}</div>}
      {broadcastResult !== null && <BroadcastSummary result={broadcastResult} />}

      {delivery === 'queue' ? (
        <>
          <p className="muted">
            The recipients are fixed when you queue it, and a daily job at 17:00 UTC sends the next batch until
            everyone has had it. A queued mail is always published. Resend&apos;s free plan allows 100 mails a day,
            shared with the game mails, so 50 a day is the default.
          </p>
          <label className="inline-label">
            Per day
            <input
              type="number"
              min={1}
              max={PER_DAY_MAX}
              step={1}
              value={perDayText}
              disabled={working || active}
              onChange={(event) => setPerDayText(event.target.value)}
              style={{ width: '7rem' }}
            />
          </label>
          {perDay === 'invalid' && (
            <div className="error">Per day must be a whole number from 1 to {PER_DAY_MAX}.</div>
          )}
          <div className="row">
            <button
              className="primary"
              disabled={busy || active || perDay === 'invalid' || empty}
              onClick={() => void queueIt()}
            >
              Queue it
            </button>
            {active && <span className="muted">A queue is already running.</span>}
          </div>
        </>
      ) : (
        <>
          <p className="muted">Sends everything immediately and skips the queue.</p>
          <label className="admin-choice">
            <input
              type="checkbox"
              checked={publish}
              disabled={busy}
              onChange={(event) => setPublishChoice(event.target.checked)}
            />
            Publish on the News page
          </label>
          <div className="row">
            <button className="primary" disabled={busy || empty} onClick={() => void sendNow()}>
              {sending ? 'Sending …' : 'Send email'}
            </button>
          </div>
        </>
      )}

      {queue !== null && (
        <>
          <h3>Queued email</h3>
          <QueueStatus queue={queue} disabled={working} onReleaseStuck={() => void releaseStuck()} />
        </>
      )}
      {active && (
        <div className="row">
          <button disabled={working} onClick={() => void runNow()}>
            Send next batch now
          </button>
          <button disabled={working} onClick={() => void cancel()}>
            {t('General.Button.Cancel')}
          </button>
        </div>
      )}
    </section>
  )
}

/** The readable outcome of one broadcast, with the addresses to skip next time. */
function BroadcastSummary({ result }: { readonly result: BroadcastResultDto }): React.JSX.Element {
  const { skipped } = result
  return (
    <div className="notice">
      <p>
        <strong>Sent to {result.sent} players.</strong>
      </p>
      <ul>
        <li>
          Skipped: {skipped.noAddress} without an address, {skipped.unsubscribed} unsubscribed,{' '}
          {skipped.excluded} on the skip list
        </li>
        <li>Failed: {result.failed.length}</li>
        <li>Not attempted yet: {result.deferred}</li>
      </ul>
      {result.failed.length > 0 && (
        <ul aria-label="Failed addresses">
          {result.failed.map((failure, index) => (
            // Two accounts may share an address, so the address is not a key.
            <li key={index}>
              {failure.email}: {failure.reason}
            </li>
          ))}
        </ul>
      )}
      {result.stopReason !== null && (
        <p>
          <strong>The run stopped early.</strong> {result.stopReason}
        </p>
      )}
      {result.sentTo.length > 0 && (
        <>
          <label>
            Addresses sent in this run
            <textarea readOnly value={result.sentTo.join('\n')} />
          </label>
          <p className="muted">
            Paste these into the skip box on the next run so nobody gets the mail twice, and
            leave the message as it is when you resume.
          </p>
        </>
      )}
    </div>
  )
}

function QueueStatus({
  queue,
  disabled,
  onReleaseStuck,
}: {
  readonly queue: BroadcastQueueDto
  readonly disabled: boolean
  readonly onReleaseStuck: () => void
}): React.JSX.Element {
  const { counts } = queue
  return (
    <div className="notice">
      <p>
        <strong>{queue.subject}</strong> ({queue.status}, {queue.perRun} a day)
      </p>
      <ul>
        <li>Sent: {counts.sent}</li>
        <li>Pending: {counts.pending}</li>
        <li>Failed: {counts.failed}</li>
        <li>Stuck: {queue.stuck.length}</li>
      </ul>
      <p>
        Last run: {queue.lastRunAt === null ? 'never' : new Date(queue.lastRunAt).toLocaleString()}
        {queue.status === 'active' && ' · Next run: 17:00 UTC'}
      </p>
      {queue.failed.length > 0 && (
        <ul aria-label="Failed queue addresses">
          {queue.failed.map((failure, index) => (
            // Two accounts may share an address, so the address is not a key.
            <li key={index}>
              {failure.email}: {failure.reason}
            </li>
          ))}
        </ul>
      )}
      {queue.stuck.length > 0 && (
        <>
          <p>
            These were taken by a run that never reported back, so they may have been mailed.
            They are not sent again by themselves, and the queue stays open until they are
            released or it is cancelled. Check Resend&apos;s log and decide.
          </p>
          <ul aria-label="Stuck queue addresses">
            {queue.stuck.map((email, index) => (
              <li key={index}>{email}</li>
            ))}
          </ul>
          {queue.status === 'active' && (
            <div className="row">
              <button disabled={disabled} onClick={onReleaseStuck}>
                Release stuck rows
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
