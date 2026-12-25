// @vitest-environment jsdom

import { forwardRef, useImperativeHandle } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  AdminHouseRuleDto,
  AdminUserDto,
  BroadcastQueueDto,
  CleanupPreviewDto,
  HouseRuleUsageDto,
  MailSettingsDto,
  PlayerDto,
} from '../lib/api.js'
import { ApiError, api } from '../lib/api.js'
import type { MarkdownEditorHandle, MarkdownEditorProps } from './MarkdownEditor.js'
import { AdminView } from './AdminView.js'

vi.mock('../lib/api.js', async (importOriginal) => ({
  // Keep the real ApiError: the view's error handling checks for it.
  ...(await importOriginal<typeof import('../lib/api.js')>()),
  api: {
    adminUsers: vi.fn(),
    adminHouseRules: vi.fn(),
    createAdminHouseRule: vi.fn(),
    updateAdminHouseRule: vi.fn(),
    reorderAdminHouseRules: vi.fn(),
    houseRuleUsage: vi.fn(),
    updateAdminUser: vi.fn(),
    deleteAdminUser: vi.fn(),
    broadcastEmail: vi.fn(),
    queueBroadcast: vi.fn(),
    broadcastQueue: vi.fn(),
    runBroadcastQueue: vi.fn(),
    cancelBroadcastQueue: vi.fn(),
    releaseStuckBroadcastQueue: vi.fn(),
    cleanupPreview: vi.fn(),
    cleanFinishedGames: vi.fn(),
    mailSettings: vi.fn(),
    saveMailSettings: vi.fn(),
    adminReputation: vi.fn(),
    adminRemoveReputation: vi.fn(),
  },
}))

/** The editor as a plain textarea, so the test never loads Milkdown Crepe. */
const FakeEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(
  function FakeEditor({ value, onChange, readOnly, ariaLabel }, ref) {
    useImperativeHandle(ref, () => ({ getMarkdown: () => value }))
    return (
      <textarea
        aria-label={ariaLabel}
        readOnly={readOnly}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    )
  },
)

const admin: PlayerDto = {
  id: 'admin-1',
  username: 'cash',
  email: 'cash@playciv.app',
  role: 'admin',
  disabled: false,
}

const mailSettings = (overrides: Partial<MailSettingsDto> = {}): MailSettingsDto => ({
  defaultProvider: 'resend',
  dailyLimit: 100,
  day: '2026-11-02',
  usage: { resend: 42, mailjet: 3 },
  configured: { resend: true, mailjet: true },
  ...overrides,
})

function renderView(): void {
  render(
    <AdminView
      player={admin}
      onUnauthorized={vi.fn()}
      onBack={vi.fn()}
      editorComponent={FakeEditor}
    />,
  )
}

/** Sections load when first opened, so a test opens the one it is about. */
function openTab(...names: string[]): void {
  for (const name of names) fireEvent.click(screen.getByRole('tab', { name }))
}

function renderEmail(delivery: 'Now' | 'Over several days' = 'Now'): void {
  renderView()
  openTab('Email')
  fireEvent.click(screen.getByRole('radio', { name: delivery }))
}

const subjectField = (): HTMLInputElement =>
  screen.getByLabelText('Subject') as HTMLInputElement
const bodyField = (): HTMLTextAreaElement =>
  screen.getByLabelText('Email body') as HTMLTextAreaElement
const sendButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: 'Send email' }) as HTMLButtonElement

beforeEach(() => {
  vi.mocked(api.adminUsers).mockResolvedValue([])
  vi.mocked(api.adminHouseRules).mockResolvedValue([])
  vi.mocked(api.houseRuleUsage).mockResolvedValue([])
  vi.mocked(api.broadcastQueue).mockResolvedValue({ queue: null })
  vi.mocked(api.mailSettings).mockResolvedValue(mailSettings())
  vi.mocked(api.broadcastEmail).mockResolvedValue({
    sent: 2,
    sentTo: ['a@example.com', 'b@example.com'],
    skipped: { noAddress: 1, unsubscribed: 3, excluded: 4 },
    failed: [],
    deferred: 0,
    stopReason: null,
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('admin reputation panel (issue #473)', () => {
  it('keeps the player chosen since a removal was asked for', async () => {
    const account = (id: string, username: string) =>
      ({ id, username, email: null, role: 'user', disabled: false }) as unknown as AdminUserDto
    vi.mocked(api.adminUsers).mockResolvedValue([account('1', 'anna'), account('2', 'bo')])
    vi.mocked(api.adminReputation).mockImplementation(async (name: string) =>
      [{ id: `${name}-1`, kind: 'left', gameName: `${name}'s game`, at: '2026-12-22T12:00:00.000Z' }] as never)
    let removed = (): void => {}
    vi.mocked(api.adminRemoveReputation).mockImplementation(() => new Promise<void>((resolve) => { removed = () => resolve() }) as never)

    renderView()
    openTab('Reputation')
    const chooser = screen.getByLabelText('Reputation of player')
    await waitFor(() => expect(within(chooser).getByRole('option', { name: 'bo' })).toBeTruthy())
    fireEvent.change(chooser, { target: { value: 'anna' } })
    const panel = chooser.closest('section') as HTMLElement
    fireEvent.click(await within(panel).findByRole('button', { name: 'Remove' }))
    fireEvent.change(chooser, { target: { value: 'bo' } })
    await within(panel).findByText(/bo's game/)
    removed()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(within(panel).queryByText(/anna's game/)).toBeNull()
    expect(within(panel).getByText(/bo's game/)).toBeTruthy()
    expect(api.adminReputation).toHaveBeenCalledTimes(2)
  })
})

describe('admin revision tools', () => {
  it('does not expose revision compaction controls', () => {
    renderView()

    expect(screen.queryByRole('heading', { name: 'Compact revision history' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show what can be compacted' })).toBeNull()
  })
})

describe('admin email broadcast form (issue #92)', () => {
  it('sends the subject, body and checkbox and shows the result', async () => {
    renderEmail()

    // Padded subject: the trim is what reaches the API.
    fireEvent.change(subjectField(), { target: { value: '  A message  ' } })
    fireEvent.change(bodyField(), { target: { value: 'Hello **everyone**' } })
    fireEvent.click(screen.getByLabelText('Also send to players who have unsubscribed'))
    fireEvent.click(sendButton())

    await waitFor(
      () => {
        expect(vi.mocked(api.broadcastEmail)).toHaveBeenCalledWith(
          'A message',
          'Hello **everyone**',
          true,
          { exclude: [], publish: true },
        )
      },
      // The suite runs alongside the other packages; give the async send room.
      { timeout: 5_000 },
    )
    expect(await screen.findByText('Sent to 2 players.', undefined, { timeout: 5_000 })).toBeTruthy()
    // The body is cleared on success, ready for the next message.
    expect(bodyField().value).toBe('')
  })

  it('does not publish a send that skips addresses unless the box is ticked', () => {
    renderEmail()
    const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Publish on the News page' })
    expect(box().checked).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: /Skip these addresses/ }), { target: { value: 'a@b.no' } })
    expect(box().checked).toBe(false)
    fireEvent.click(box())
    expect(box().checked).toBe(true)
  })

  it('defaults the subject to the old wording with the current domain', () => {
    renderEmail()
    expect(subjectField().value).toBe('Message from cash at playciv.app')
  })

  it('keeps the send button disabled until there is a subject and a body', () => {
    renderEmail()

    // Default subject, empty body.
    expect(sendButton().disabled).toBe(true)

    fireEvent.change(bodyField(), { target: { value: 'Body' } })
    expect(sendButton().disabled).toBe(false)

    fireEvent.change(subjectField(), { target: { value: '   ' } })
    expect(sendButton().disabled).toBe(true)
  })

  it('does not send when the confirmation is declined', () => {
    vi.mocked(window.confirm).mockReturnValue(false)
    renderEmail()

    fireEvent.change(bodyField(), { target: { value: 'Body' } })
    fireEvent.click(sendButton())

    expect(vi.mocked(api.broadcastEmail)).not.toHaveBeenCalled()
  })

  it('sends the skip list split on newlines, commas and spaces', async () => {
    renderEmail()

    fireEvent.change(bodyField(), { target: { value: 'Body' } })
    fireEvent.change(screen.getByLabelText('Skip these addresses'), {
      target: { value: ' a@example.com,b@example.com\n\n  c@example.com d@example.com ,\n' },
    })
    fireEvent.click(sendButton())

    await waitFor(
      () => {
        expect(vi.mocked(api.broadcastEmail)).toHaveBeenCalledWith(
          'Message from cash at playciv.app',
          'Body',
          false,
          {
            exclude: ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com'],
            publish: false,
          },
        )
      },
      { timeout: 5_000 },
    )
  })

  it('keeps the message body when the run did not finish, and clears it when it did', async () => {
    vi.mocked(api.broadcastEmail).mockResolvedValueOnce({
      sent: 100,
      sentTo: ['a@example.com'],
      skipped: { noAddress: 0, unsubscribed: 0, excluded: 0 },
      failed: [],
      deferred: 50,
      stopReason: 'Stopped after 45 seconds',
    })
    renderEmail()

    fireEvent.change(bodyField(), { target: { value: 'Body' } })
    fireEvent.click(sendButton())
    expect(await screen.findByText('Sent to 100 players.', undefined, { timeout: 5_000 })).toBeTruthy()
    expect(bodyField().value).toBe('Body')

    // The rerun finishes everything (the default mock), so the body goes.
    fireEvent.click(sendButton())
    expect(await screen.findByText('Sent to 2 players.', undefined, { timeout: 5_000 })).toBeTruthy()
    expect(bodyField().value).toBe('')
  })

  it('clears the body when nothing is deferred, even if an address failed', async () => {
    vi.mocked(api.broadcastEmail).mockResolvedValueOnce({
      sent: 5,
      sentTo: ['a@example.com'],
      skipped: { noAddress: 0, unsubscribed: 0, excluded: 0 },
      failed: [{ email: 'bad', reason: 'Not a valid email address' }],
      deferred: 0,
      stopReason: null,
    })
    renderEmail()

    fireEvent.change(bodyField(), { target: { value: 'Body' } })
    fireEvent.click(sendButton())

    expect(await screen.findByText('Sent to 5 players.', undefined, { timeout: 5_000 })).toBeTruthy()
    expect(bodyField().value).toBe('')
  })

  it('summarises every count, each failure, the stop reason and the sent addresses', async () => {
    vi.mocked(api.broadcastEmail).mockResolvedValue({
      sent: 2,
      sentTo: ['a@example.com', 'b@example.com'],
      skipped: { noAddress: 11, unsubscribed: 12, excluded: 13 },
      failed: [{ email: 'bad@example.com', reason: 'Invalid `to` field.' }],
      deferred: 14,
      stopReason: 'Daily email quota exceeded',
    })
    renderEmail()

    fireEvent.change(bodyField(), { target: { value: 'Body' } })
    fireEvent.click(sendButton())

    expect(await screen.findByText('Sent to 2 players.', undefined, { timeout: 5_000 })).toBeTruthy()
    const text = document.body.textContent ?? ''
    expect(text).toContain('11 without an address')
    expect(text).toContain('12 unsubscribed')
    expect(text).toContain('13 on the skip list')
    expect(text).toContain('Not attempted yet: 14')
    expect(text).toContain('bad@example.com: Invalid `to` field.')
    expect(text).toContain('Daily email quota exceeded')
    const sentBox = screen.getByLabelText('Addresses sent in this run') as HTMLTextAreaElement
    expect(sentBox.readOnly).toBe(true)
    expect(sentBox.value).toBe('a@example.com\nb@example.com')
    expect(text).toContain('Paste these into the skip box')
  })
})

const queueDto = (overrides: Partial<BroadcastQueueDto> = {}): BroadcastQueueDto => ({
  id: 'q1',
  subject: 'News',
  status: 'active',
  perRun: 50,
  includeUnsubscribed: false,
  createdAt: '2026-10-04T10:00:00.000Z',
  lastRunAt: null,
  counts: { pending: 100, sending: 0, sent: 0, failed: 0 },
  failed: [],
  stuck: [],
  ...overrides,
})

const user = (id: string, overrides: Partial<AdminUserDto> = {}): AdminUserDto => ({
  id,
  username: id,
  email: `${id}@example.com`,
  role: 'user',
  disabled: false,
  createdAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
})

const queueButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: 'Queue it' }) as HTMLButtonElement
const perDayField = (): HTMLInputElement => screen.getByLabelText('Per day') as HTMLInputElement

describe('admin email per player', () => {
  it('turns mail on again only after a confirmation', async () => {
    const out = user('out', { disableEmail: true })
    vi.mocked(api.adminUsers).mockResolvedValue([out])
    vi.mocked(api.updateAdminUser).mockResolvedValue({ ...out, disableEmail: false })
    renderView()
    const box = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Receives email' })
    expect(box.checked).toBe(false)

    vi.mocked(window.confirm).mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(box)
    expect(api.updateAdminUser).not.toHaveBeenCalled()
    fireEvent.click(box)
    expect(api.updateAdminUser).toHaveBeenCalledWith('out', { disableEmail: false })
    await waitFor(() => expect(box.checked).toBe(true))
  })
})

describe('admin broadcast queue panel', () => {
  it('queues the composer message with the per-day number and the skip list', async () => {
    vi.mocked(api.queueBroadcast).mockResolvedValue({
      queue: queueDto(),
      skipped: { noAddress: 1, unsubscribed: 2, excluded: 3 },
      rejected: [{ email: 'bad', reason: 'Not a valid email address' }],
    })
    renderEmail('Over several days')

    fireEvent.change(subjectField(), { target: { value: '  Queued  ' } })
    fireEvent.change(bodyField(), { target: { value: 'Hello' } })
    fireEvent.click(screen.getByLabelText('Also send to players who have unsubscribed'))
    fireEvent.change(screen.getByLabelText('Skip these addresses'), {
      target: { value: 'a@example.com, b@example.com\nc@example.com' },
    })
    fireEvent.change(perDayField(), { target: { value: '25' } })
    fireEvent.click(queueButton())

    await waitFor(
      () => {
        expect(vi.mocked(api.queueBroadcast)).toHaveBeenCalledWith('Queued', 'Hello', true, {
          perRun: 25,
          exclude: ['a@example.com', 'b@example.com', 'c@example.com'],
        })
      },
      { timeout: 5_000 },
    )
    expect(await screen.findByText(/Queued for 100 players/, undefined, { timeout: 5_000 })).toBeTruthy()
    expect(document.body.textContent).toContain('1 with an invalid address (bad)')
    // The message is stored on the server now, so the composer lets go of it.
    expect(bodyField().value).toBe('')
  })

  it('defaults to 50 a day', () => {
    renderEmail('Over several days')
    expect(perDayField().value).toBe('50')
  })

  it('names the recipients and the days in the confirmation', async () => {
    vi.mocked(api.adminUsers).mockResolvedValue([
      ...Array.from({ length: 120 }, (_, index) => user(`u${index}`)),
      user('quiet', { email: null }),
      user('out', { disableEmail: true }),
      user('skipped', { email: 'skipped@example.com' }),
    ])
    renderEmail('Over several days')
    // Wait for the user list to load before counting from it.
    await screen.findByText(/Page 1/, undefined, { timeout: 5_000 })

    fireEvent.change(bodyField(), { target: { value: 'Body' } })
    fireEvent.change(screen.getByLabelText('Skip these addresses'), {
      target: { value: 'SKIPPED@example.com' },
    })
    fireEvent.click(queueButton())

    const question = String(vi.mocked(window.confirm).mock.calls[0]?.[0])
    // 120 with an address, not the one without, the unsubscribed or the skipped.
    expect(question).toContain('about 120 players')
    expect(question).toContain('50 a day')
    expect(question).toContain('about 3 days')
  })

  it('does not queue when the confirmation is declined, or per day is out of range', () => {
    vi.mocked(window.confirm).mockReturnValue(false)
    renderEmail('Over several days')
    fireEvent.change(bodyField(), { target: { value: 'Body' } })

    fireEvent.click(queueButton())
    expect(vi.mocked(api.queueBroadcast)).not.toHaveBeenCalled()

    for (const bad of ['0', '301', '2.5', '']) {
      fireEvent.change(perDayField(), { target: { value: bad } })
      expect(queueButton().disabled).toBe(true)
    }
    fireEvent.change(perDayField(), { target: { value: '300' } })
    expect(queueButton().disabled).toBe(false)
  })

  it('shows the counts, last run, next run, failed rows and stuck rows of an active queue', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({
      queue: queueDto({
        counts: { pending: 40, sending: 2, sent: 50, failed: 1 },
        lastRunAt: '2026-10-04T17:00:00.000Z',
        failed: [{ email: 'bad@example.com', reason: 'Invalid `to` field.' }],
        stuck: ['stuck1@example.com', 'stuck2@example.com'],
      }),
    })
    renderEmail('Over several days')

    expect(await screen.findByText('Sent: 50', undefined, { timeout: 5_000 })).toBeTruthy()
    const text = document.body.textContent ?? ''
    expect(text).toContain('Pending: 40')
    expect(text).toContain('Failed: 1')
    expect(text).toContain('Stuck: 2')
    expect(text).toContain('Next run: 17:00 UTC')
    expect(text).toContain('bad@example.com: Invalid `to` field.')
    expect(text).toContain('stuck1@example.com')
    expect(text).toContain('not sent again by themselves')
    expect(screen.getByRole('button', { name: 'Send next batch now' })).toBeTruthy()
    // One queue at a time: queueing another is not offered.
    fireEvent.change(bodyField(), { target: { value: 'Body' } })
    expect(queueButton().disabled).toBe(true)
  })

  it('shows a finished queue without the run and cancel buttons', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({
      queue: queueDto({ status: 'done', counts: { pending: 0, sending: 0, sent: 100, failed: 0 } }),
    })
    renderEmail('Over several days')

    expect(await screen.findByText('Sent: 100', undefined, { timeout: 5_000 })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send next batch now' })).toBeNull()
    expect(document.body.textContent).not.toContain('Next run')
  })

  it('sends the next batch now and shows what it did', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({ queue: queueDto() })
    vi.mocked(api.runBroadcastQueue).mockResolvedValue({
      run: {
        ran: true,
        sent: 50,
        failed: 0,
        released: 0,
        indeterminate: 0,
        stopReason: null,
        finished: false,
      },
      queue: queueDto({ counts: { pending: 50, sending: 0, sent: 50, failed: 0 } }),
    })
    renderEmail('Over several days')

    fireEvent.click(await screen.findByRole('button', { name: 'Send next batch now' }, { timeout: 5_000 }))

    expect(await screen.findByText('Sent 50, failed 0.', undefined, { timeout: 5_000 })).toBeTruthy()
    expect(vi.mocked(api.runBroadcastQueue)).toHaveBeenCalledTimes(1)
    // The confirmation said how many would go out: perRun 50 of the 100 pending.
    expect(String(vi.mocked(window.confirm).mock.calls[0]?.[0])).toContain('Up to 50 of the 100 pending')
    expect(await screen.findByText('Pending: 50', undefined, { timeout: 5_000 })).toBeTruthy()
  })

  it('cancels the queue after a confirmation', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({ queue: queueDto() })
    vi.mocked(api.cancelBroadcastQueue).mockResolvedValue({ queue: queueDto({ status: 'cancelled' }) })
    renderEmail('Over several days')

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }, { timeout: 5_000 }))

    expect(await screen.findByText('The queue was cancelled.', undefined, { timeout: 5_000 })).toBeTruthy()
    expect(vi.mocked(api.cancelBroadcastQueue)).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Send next batch now' })).toBeNull()
  })

  it('does not cancel when the confirmation is declined', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({ queue: queueDto() })
    vi.mocked(window.confirm).mockReturnValue(false)
    renderEmail('Over several days')

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }, { timeout: 5_000 }))

    expect(vi.mocked(api.cancelBroadcastQueue)).not.toHaveBeenCalled()
  })

  it('does not send the next batch when the confirmation is declined', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({ queue: queueDto() })
    vi.mocked(window.confirm).mockReturnValue(false)
    renderEmail('Over several days')

    fireEvent.click(await screen.findByRole('button', { name: 'Send next batch now' }, { timeout: 5_000 }))

    expect(vi.mocked(api.runBroadcastQueue)).not.toHaveBeenCalled()
  })

  it('releases stuck rows only after a warning to check the Resend log', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({
      queue: queueDto({ counts: { pending: 0, sending: 2, sent: 98, failed: 0 }, stuck: ['a@example.com', 'b@example.com'] }),
    })
    vi.mocked(api.releaseStuckBroadcastQueue).mockResolvedValue({
      released: 2,
      queue: queueDto({ counts: { pending: 2, sending: 0, sent: 98, failed: 0 }, stuck: [] }),
    })
    renderEmail('Over several days')

    fireEvent.click(await screen.findByRole('button', { name: 'Release stuck rows' }, { timeout: 5_000 }))

    const question = String(vi.mocked(window.confirm).mock.calls[0]?.[0])
    expect(question).toContain("Check Resend's email log first")
    expect(question).toContain('send them twice')
    expect(question).toContain('Do not use this while a run may be in progress')
    expect(await screen.findByText(/Released 2 stuck rows/, undefined, { timeout: 5_000 })).toBeTruthy()
    expect(vi.mocked(api.releaseStuckBroadcastQueue)).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Release stuck rows' })).toBeNull()
  })

  it('shows the server message when a release is refused because a run just started', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({
      queue: queueDto({ counts: { pending: 0, sending: 1, sent: 99, failed: 0 }, stuck: ['a@example.com'] }),
    })
    vi.mocked(api.releaseStuckBroadcastQueue).mockRejectedValue(
      new ApiError(409, 'RUN_IN_PROGRESS', 'A run started less than five minutes ago; wait and try again'),
    )
    renderEmail('Over several days')

    fireEvent.click(await screen.findByRole('button', { name: 'Release stuck rows' }, { timeout: 5_000 }))

    expect(
      await screen.findByText('A run started less than five minutes ago; wait and try again', undefined, {
        timeout: 5_000,
      }),
    ).toBeTruthy()
    // The stuck row is still listed.
    expect(document.body.textContent).toContain('a@example.com')
  })

  it('says when a run could not confirm some mails instead of reading as nothing happened', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({ queue: queueDto() })
    vi.mocked(api.runBroadcastQueue).mockResolvedValue({
      run: {
        ran: true,
        sent: 0,
        failed: 0,
        released: 0,
        indeterminate: 50,
        stopReason: 'Could not get an answer from the mail provider: fetch failed.',
        finished: false,
      },
      queue: queueDto({ counts: { pending: 50, sending: 50, sent: 0, failed: 0 }, stuck: ['a@example.com'] }),
    })
    renderEmail('Over several days')

    fireEvent.click(await screen.findByRole('button', { name: 'Send next batch now' }, { timeout: 5_000 }))

    expect(await screen.findByText(/50 not confirmed/, undefined, { timeout: 5_000 })).toBeTruthy()
    expect(document.body.textContent).toContain('Could not get an answer from the mail provider')
  })

  it('does not release stuck rows when the warning is declined', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({
      queue: queueDto({ counts: { pending: 0, sending: 1, sent: 99, failed: 0 }, stuck: ['a@example.com'] }),
    })
    vi.mocked(window.confirm).mockReturnValue(false)
    renderEmail('Over several days')

    fireEvent.click(await screen.findByRole('button', { name: 'Release stuck rows' }, { timeout: 5_000 }))

    expect(vi.mocked(api.releaseStuckBroadcastQueue)).not.toHaveBeenCalled()
  })

  it('offers no release button on a queue that is no longer active', async () => {
    vi.mocked(api.broadcastQueue).mockResolvedValue({
      queue: queueDto({ status: 'cancelled', counts: { pending: 0, sending: 1, sent: 99, failed: 0 }, stuck: ['a@example.com'] }),
    })
    renderEmail('Over several days')

    expect(await screen.findByText('Stuck: 1', undefined, { timeout: 5_000 })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Release stuck rows' })).toBeNull()
  })

  it('reads the status when the panel opens and not again however long it stays open', async () => {
    // Fake timers before the first render, so a polling interval or a timeout
    // chain started on mount would fire inside the advance below.
    vi.useFakeTimers()
    try {
      renderEmail('Over several days')
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.mocked(api.broadcastQueue)).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(60 * 60 * 1000)

      expect(vi.mocked(api.broadcastQueue)).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('clean up finished games panel', () => {
  const MB = 1024 * 1024
  const preview = (): CleanupPreviewDto => ({
    games: [
      { id: 'g-big', name: 'Big game', revisions: 120, removableRevisions: 119, removableBytes: 25 * MB },
      { id: 'g-small', name: 'Small game', revisions: 10, removableRevisions: 9, removableBytes: 2 * MB },
    ],
    totalRevisions: 128,
    totalBytes: 27 * MB,
  })
  const emptyPreview: CleanupPreviewDto = { games: [], totalRevisions: 0, totalBytes: 0 }

  async function openList(): Promise<void> {
    fireEvent.click(await screen.findByRole('button', { name: 'Show what can be cleaned' }, { timeout: 5_000 }))
    await screen.findByText('Big game', undefined, { timeout: 5_000 })
  }

  it('reads nothing until asked, then shows each game, its size and the total', async () => {
    vi.mocked(api.cleanupPreview).mockResolvedValue(preview())
    renderView()
    openTab('Games', 'Clean up')
    await screen.findByText('Clean up finished games', undefined, { timeout: 5_000 })
    expect(vi.mocked(api.cleanupPreview)).not.toHaveBeenCalled()

    await openList()

    expect(vi.mocked(api.cleanupPreview)).toHaveBeenCalledTimes(1)
    expect(screen.getByText('119 of 120')).toBeTruthy()
    expect(screen.getByText('25.0 MB')).toBeTruthy()
    expect(screen.getByText('2.0 MB')).toBeTruthy()
    // The total row.
    expect(screen.getByText('128')).toBeTruthy()
    expect(screen.getByText('27.0 MB')).toBeTruthy()
  })

  it('says what is kept and what is lost, how the size may not drop, and how to undo', async () => {
    renderView()
    openTab('Games', 'Clean up')
    const panel = (await screen.findByText('Clean up finished games', undefined, { timeout: 5_000 })).closest('section')
    const text = panel?.textContent ?? ''
    expect(text).toContain('final board, the log and the chat stay')
    expect(text).toContain('may not report a smaller size at once')
    expect(text).toContain('wrangler d1 time-travel info playciv')
  })

  it('names the game and the size in the confirmation, and cleans just that game', async () => {
    vi.mocked(api.cleanupPreview).mockResolvedValueOnce(preview()).mockResolvedValueOnce({
      games: [preview().games[1] as CleanupPreviewDto['games'][number]],
      totalRevisions: 9,
      totalBytes: 2 * MB,
    })
    vi.mocked(api.cleanFinishedGames).mockResolvedValue({
      games: [{ id: 'g-big', name: 'Big game', removedRevisions: 119, removedBytes: 25 * MB }],
      totalRevisions: 119,
      totalBytes: 25 * MB,
      remaining: 0,
    })
    renderView()
    openTab('Games', 'Clean up')
    await openList()

    fireEvent.click(screen.getByRole('button', { name: 'Clean up Big game' }))

    const question = String(vi.mocked(window.confirm).mock.calls[0]?.[0])
    expect(question).toContain('Big game')
    expect(question).toContain('119 of its 120')
    expect(question).toContain('25.0 MB')
    expect(question).toContain('replay of the game is lost')
    expect(question).toContain('final board, the log and the chat stay')
    expect(await screen.findByText(/Removed 119 saved states \(about 25.0 MB\) from 1 game\./, undefined, { timeout: 5_000 })).toBeTruthy()
    expect(vi.mocked(api.cleanFinishedGames)).toHaveBeenCalledWith('g-big')
    // The list is read again, and the cleaned game is gone from it.
    await waitFor(() => expect(screen.queryByText('Big game')).toBeNull(), { timeout: 5_000 })
    expect(vi.mocked(api.cleanupPreview)).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Small game')).toBeTruthy()
  })

  it('cleans every game with one request and tells when more are left', async () => {
    vi.mocked(api.cleanupPreview).mockResolvedValueOnce(preview()).mockResolvedValueOnce(preview())
    vi.mocked(api.cleanFinishedGames).mockResolvedValue({
      games: [{ id: 'g-big', name: 'Big game', removedRevisions: 119, removedBytes: 25 * MB }],
      totalRevisions: 119,
      totalBytes: 25 * MB,
      remaining: 1,
    })
    renderView()
    openTab('Games', 'Clean up')
    await openList()

    fireEvent.click(screen.getByRole('button', { name: 'Clean up all' }))

    const question = String(vi.mocked(window.confirm).mock.calls[0]?.[0])
    expect(question).toContain('2 finished games')
    expect(question).toContain('128 saved states')
    expect(question).toContain('27.0 MB')
    expect(question).toContain('limited number of games')
    expect(question).not.toMatch(/at most \d+/)
    expect(question).toContain('replay of the game is lost')
    expect(await screen.findByText(/1 more game is left; press "Clean up all" again/, undefined, { timeout: 5_000 })).toBeTruthy()
    // No game id: the server takes the largest finished games.
    expect(vi.mocked(api.cleanFinishedGames)).toHaveBeenCalledWith(undefined)
    expect(vi.mocked(api.cleanupPreview)).toHaveBeenCalledTimes(2)
  })

  it('cleans nothing when the confirmation is declined', async () => {
    vi.mocked(api.cleanupPreview).mockResolvedValue(preview())
    vi.mocked(window.confirm).mockReturnValue(false)
    renderView()
    openTab('Games', 'Clean up')
    await openList()

    fireEvent.click(screen.getByRole('button', { name: 'Clean up Big game' }))
    fireEvent.click(screen.getByRole('button', { name: 'Clean up all' }))

    expect(vi.mocked(window.confirm)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(api.cleanFinishedGames)).not.toHaveBeenCalled()
  })

  it('shows the server message when the game turns out to be running, and keeps the list', async () => {
    vi.mocked(api.cleanupPreview).mockResolvedValue(preview())
    vi.mocked(api.cleanFinishedGames).mockRejectedValue(
      new ApiError(409, 'GAME_ACTIVE', 'The game is still running; only finished games can be cleaned up'),
    )
    renderView()
    openTab('Games', 'Clean up')
    await openList()

    fireEvent.click(screen.getByRole('button', { name: 'Clean up Small game' }))

    expect(
      await screen.findByText('The game is still running; only finished games can be cleaned up', undefined, {
        timeout: 5_000,
      }),
    ).toBeTruthy()
    expect(screen.getByText('Small game')).toBeTruthy()
  })

  it('says so when no finished game has anything to clean', async () => {
    vi.mocked(api.cleanupPreview).mockResolvedValue(emptyPreview)
    renderView()
    openTab('Games', 'Clean up')

    fireEvent.click(await screen.findByRole('button', { name: 'Show what can be cleaned' }, { timeout: 5_000 }))

    expect(await screen.findByText('No finished game has anything to clean up.', undefined, { timeout: 5_000 })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Clean up all' })).toBeNull()
  })
})

describe('mail provider card (issue #384)', () => {
  const providerSelect = async (): Promise<HTMLSelectElement> =>
    (await screen.findByLabelText('Default provider', undefined, { timeout: 5_000 })) as HTMLSelectElement
  const limitInput = (): HTMLInputElement =>
    screen.getByLabelText('Daily limit for the default provider') as HTMLInputElement
  const saveButton = (): HTMLButtonElement => {
    const card = screen.getByRole('heading', { name: 'Mail provider' }).closest('section') as HTMLElement
    return within(card).getByRole('button', { name: 'Save' }) as HTMLButtonElement
  }

  it('shows the default provider, the limit and today\'s counts', async () => {
    renderView()
    openTab('Email', 'Mail provider')

    expect((await providerSelect()).value).toBe('resend')
    expect(limitInput().value).toBe('100')
    const card = screen.getByRole('heading', { name: 'Mail provider' }).closest('section') as HTMLElement
    expect(card.textContent).toContain('Sent today (UTC 2026-11-02)')
    expect(card.textContent).toContain('42 of 100')
    expect(card.textContent).toContain('Mailjet')
  })

  it('saves a new provider and limit, then shows what the server answered', async () => {
    vi.mocked(api.saveMailSettings).mockResolvedValue(
      mailSettings({ defaultProvider: 'mailjet', dailyLimit: 200, usage: { resend: 42, mailjet: 3 } }),
    )
    renderView()
    openTab('Email', 'Mail provider')
    const select = await providerSelect()

    fireEvent.change(select, { target: { value: 'mailjet' } })
    fireEvent.change(limitInput(), { target: { value: '200' } })
    fireEvent.click(saveButton())

    await waitFor(() =>
      expect(vi.mocked(api.saveMailSettings)).toHaveBeenCalledWith({
        defaultProvider: 'mailjet',
        dailyLimit: 200,
      }),
    )
    expect(await screen.findByText('Saved. The next mail uses the new settings.')).toBeTruthy()
    expect(screen.getByText('3 of 200')).toBeTruthy()
  })

  it('keeps Save off until something changed, and when the limit is not a whole number from 1 to 10000', async () => {
    renderView()
    openTab('Email', 'Mail provider')
    await providerSelect()
    expect(saveButton().disabled).toBe(true)

    fireEvent.change(limitInput(), { target: { value: '150' } })
    expect(saveButton().disabled).toBe(false)

    for (const bad of ['0', '10001', '12.5', '', '-3']) {
      fireEvent.change(limitInput(), { target: { value: bad } })
      expect(saveButton().disabled).toBe(true)
    }
    expect(screen.getByText('The daily limit must be a whole number from 1 to 10000.')).toBeTruthy()
    expect(vi.mocked(api.saveMailSettings)).not.toHaveBeenCalled()
  })

  it('shows the server\'s refusal and keeps what was typed', async () => {
    vi.mocked(api.saveMailSettings).mockRejectedValue(
      new ApiError(400, 'BAD_REQUEST', 'dailyLimit must be an integer from 1 to 10000'),
    )
    renderView()
    openTab('Email', 'Mail provider')
    await providerSelect()

    fireEvent.change(limitInput(), { target: { value: '150' } })
    fireEvent.click(saveButton())

    expect(await screen.findByText('dailyLimit must be an integer from 1 to 10000')).toBeTruthy()
    expect(limitInput().value).toBe('150')
  })

  it('says when a provider has no keys on the server', async () => {
    vi.mocked(api.mailSettings).mockResolvedValue(
      mailSettings({ configured: { resend: true, mailjet: false } }),
    )
    renderView()
    openTab('Email', 'Mail provider')
    await providerSelect()

    const card = screen.getByRole('heading', { name: 'Mail provider' }).closest('section') as HTMLElement
    expect(card.textContent).toContain('Mailjet has no keys on the server')
    expect(within(card).getByRole('option', { name: 'Mailjet (not configured)' })).toBeTruthy()
  })

  it('uses full-width stacked fields with touch-sized controls, so a phone needs no sideways scrolling', async () => {
    renderView()
    openTab('Email', 'Mail provider')
    const select = await providerSelect()

    // Stacked labels (not `inline-label`, which is a no-wrap row) and a 44px-or-more target.
    expect(select.closest('label')?.className).not.toContain('inline-label')
    expect(select.style.minHeight).toBe('2.75rem')
    expect(limitInput().style.minHeight).toBe('2.75rem')
    expect(saveButton().style.minHeight).toBe('2.75rem')
  })
})

describe('admin house rules (issue #402)', () => {
  const rule = (overrides: Partial<AdminHouseRuleDto> & { readonly id: string }): AdminHouseRuleDto => ({
    title: `Rule ${overrides.id}`,
    description: `About ${overrides.id}.`,
    enabled: true,
    position: 1,
    useCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  })
  const catalog = (): AdminHouseRuleDto[] => [
    rule({ id: 'a', title: 'No Relics', description: 'Map tiles with relics are not used.', position: 1, useCount: 3 }),
    rule({ id: 'b', title: 'Nerf Spain', position: 2, enabled: false, useCount: 1 }),
    rule({ id: 'c', title: 'No Tile 13', position: 3 }),
  ]
  const usageRow = (overrides: Partial<HouseRuleUsageDto> & { readonly normalizedKey: string }): HouseRuleUsageDto => ({
    title: 'T',
    description: 'D',
    catalogId: null,
    clusterId: null,
    count: 1,
    firstUsedAt: '2026-12-01T00:00:00.000Z',
    lastUsedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  })

  async function panel(): Promise<HTMLElement> {
    renderView()
    openTab('Games')
    await screen.findByRole('list', { name: 'House rule catalog' })
    return screen.getByRole('region', { name: 'House rules' })
  }

  it('lists every rule with its use count, disabled ones too', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    const section = await panel()

    const items = within(within(section).getByRole('list', { name: 'House rule catalog' })).getAllByRole('listitem')
    expect(items.map((item) => item.querySelector('strong')?.textContent)).toEqual(['No Relics', 'Nerf Spain', 'No Tile 13'])
    expect(items[0]?.textContent).toContain('Used 3 times')
    expect(items[1]?.textContent).toContain('Used 1 time')
    expect(items[1]?.textContent).toContain('Hidden from creators')
    expect((within(section).getByLabelText('Enabled: Nerf Spain') as HTMLInputElement).checked).toBe(false)
  })

  it('offers no Edit for a rule the game enforces, and still lets it be hidden or moved', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue([rule({ id: 'e', title: 'Nerf Arabs', automation: 'nerfArabs' })])
    const section = await panel()

    expect(section.textContent).toContain('Automated by the game')
    expect(screen.queryByRole('button', { name: 'Edit Nerf Arabs' })).toBeNull()
    expect(screen.getByLabelText('Enabled: Nerf Arabs')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Move Nerf Arabs up' })).toBeTruthy()
  })

  it('switches a rule on or off', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    vi.mocked(api.updateAdminHouseRule).mockResolvedValue(rule({ id: 'b', enabled: true }))
    await panel()

    fireEvent.click(screen.getByLabelText('Enabled: Nerf Spain'))

    await waitFor(() => expect(api.updateAdminHouseRule).toHaveBeenCalledWith('b', { enabled: true }))
  })

  it('edits the title and the description and saves them trimmed', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    vi.mocked(api.updateAdminHouseRule).mockResolvedValue(rule({ id: 'a' }))
    await panel()

    fireEvent.click(screen.getByRole('button', { name: 'Edit No Relics' }))
    const form = screen.getByRole('form', { name: 'Edit No Relics' })
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: '  No relic tiles ' } })
    fireEvent.change(within(form).getByLabelText('Description'), { target: { value: 'Relic tiles are removed.' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(api.updateAdminHouseRule).toHaveBeenCalledWith('a', {
        title: 'No relic tiles',
        description: 'Relic tiles are removed.',
      }),
    )
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit No Relics' })).toBeNull())
  })

  it('will not save an empty title', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    await panel()

    fireEvent.click(screen.getByRole('button', { name: 'Edit No Relics' }))
    const form = screen.getByRole('form', { name: 'Edit No Relics' })
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: '   ' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))

    expect(within(form).getByRole('alert').textContent).toBe('The title is required.')
    expect(api.updateAdminHouseRule).not.toHaveBeenCalled()
  })

  it('moves a rule down by sending the whole new order in one request', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    vi.mocked(api.reorderAdminHouseRules).mockResolvedValue(catalog())
    await panel()

    fireEvent.click(screen.getByRole('button', { name: 'Move No Relics down' }))

    await waitFor(() => expect(api.reorderAdminHouseRules).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.reorderAdminHouseRules).mock.calls).toEqual([[['b', 'a', 'c']]])
    expect(api.updateAdminHouseRule).not.toHaveBeenCalled()
  })

  it('sends the order of the whole list when positions had gaps or ties', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue([
      rule({ id: 'a', position: 4 }),
      rule({ id: 'b', position: 4, createdAt: '2026-12-02T00:00:00.000Z' }),
      rule({ id: 'c', position: 9 }),
    ])
    vi.mocked(api.reorderAdminHouseRules).mockResolvedValue([])
    await panel()

    // Order is a, b, c (the tie goes to the lower id, as on the server); moving c up gives a, c, b
    fireEvent.click(screen.getByRole('button', { name: 'Move Rule c up' }))

    await waitFor(() => expect(api.reorderAdminHouseRules).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.reorderAdminHouseRules).mock.calls).toEqual([[['a', 'c', 'b']]])
  })

  it('settles equal positions by id, as the server does, not by creation time', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue([
      rule({ id: 'b', position: 2, createdAt: '2026-12-01T00:00:00.000Z' }),
      rule({ id: 'a', position: 2, createdAt: '2026-12-09T00:00:00.000Z' }),
    ])
    const section = await panel()
    const titles = within(within(section).getByRole('list', { name: 'House rule catalog' }))
      .getAllByRole('listitem')
      .map((item) => item.querySelector('strong')?.textContent)
    expect(titles).toEqual(['Rule a', 'Rule b'])
  })

  it('says a reorder failed, with the server message, and shows the order the server has', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    vi.mocked(api.reorderAdminHouseRules).mockRejectedValue(new ApiError(500, 'INTERNAL', 'Database busy'))
    await panel()

    fireEvent.click(screen.getByRole('button', { name: 'Move No Relics down' }))

    const alert = await screen.findByText(/Reorder failed/)
    expect(alert.textContent).toBe('Reorder failed, the list shows the current order. Database busy')
    await waitFor(() => expect(api.adminHouseRules).toHaveBeenCalledTimes(2))
    expect(alert.isConnected).toBe(true)
  })

  it('shows the catalog even when the usage list cannot be loaded, and says so next to the usage list', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    vi.mocked(api.houseRuleUsage).mockRejectedValue(new ApiError(500, 'INTERNAL', 'Usage table missing'))
    const section = await panel()

    expect(within(section).getByText('No Relics')).toBeTruthy()
    expect((await within(section).findByText(/The usage list could not be loaded: Usage table missing/)).getAttribute('role')).toBe('alert')
  })

  it('cannot move the first rule up or the last rule down', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    await panel()

    expect((screen.getByRole('button', { name: 'Move No Relics up' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Move No Tile 13 down' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('adds a rule', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    vi.mocked(api.createAdminHouseRule).mockResolvedValue(rule({ id: 'd' }))
    await panel()

    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
    const form = screen.getByRole('form', { name: 'Add rule' })
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: 'Free building' } })
    fireEvent.change(within(form).getByLabelText('Description'), { target: { value: 'Built for free.' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Create rule' }))

    await waitFor(() =>
      expect(api.createAdminHouseRule).toHaveBeenCalledWith({ title: 'Free building', description: 'Built for free.' }),
    )
  })

  it('lists the most used rules by text, with the raw wording and counts', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    vi.mocked(api.houseRuleUsage).mockResolvedValue([
      usageRow({ normalizedKey: 'k1', title: 'Rare', description: 'Seldom.', count: 1 }),
      usageRow({ normalizedKey: 'k2', title: 'No relics!!', description: 'No  Relics please', count: 7 }),
      usageRow({ normalizedKey: 'k3', title: 'No Tile 13', description: 'Ban it.', count: 4, catalogId: 'c' }),
    ])
    const section = await panel()

    const list = await within(section).findByRole('list', { name: 'Most used house rules' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'No relics!!: No  Relics please (7 times)',
      'No Tile 13: Ban it. (4 times, from the list)',
      'Rare: Seldom. (1 time)',
    ])
  })

  it('shows a failed change inline and reads the list again', async () => {
    vi.mocked(api.adminHouseRules).mockResolvedValue(catalog())
    vi.mocked(api.updateAdminHouseRule).mockRejectedValue(new ApiError(400, 'BAD_REQUEST', 'title must be 1-60 characters'))
    await panel()

    fireEvent.click(screen.getByLabelText('Enabled: Nerf Spain'))

    const alert = await screen.findByText('title must be 1-60 characters')
    expect(alert.closest('section')?.querySelector('h2')?.textContent).toBe('House rules')
    await waitFor(() => expect(api.adminHouseRules).toHaveBeenCalledTimes(2))
  })
})

describe('admin tabs (issue #484)', () => {
  const selected = (): (string | null)[] =>
    screen.getAllByRole('tab', { selected: true }).map((tab) => tab.textContent)

  it('shows one section at a time and loads each when it is first opened', async () => {
    renderView()
    expect(selected()).toEqual(['Users', 'Accounts'])
    for (const read of [api.broadcastQueue, api.mailSettings, api.adminHouseRules, api.houseRuleUsage]) {
      expect(read).not.toHaveBeenCalled()
    }

    openTab('Email')
    expect(selected()).toEqual(['Email', 'Write'])
    expect(api.broadcastQueue).toHaveBeenCalledTimes(1)
    expect(api.mailSettings).not.toHaveBeenCalled()
    expect(screen.queryByRole('searchbox')).toBeNull()

    openTab('Mail provider')
    expect(api.mailSettings).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Queue it' })).toBeNull()

    openTab('Games')
    expect(api.adminHouseRules).toHaveBeenCalledTimes(1)
  })

  it('keeps the draft, and the section chosen in an area, across tab changes', () => {
    renderEmail()
    fireEvent.change(bodyField(), { target: { value: 'Draft' } })
    openTab('Mail provider', 'Users', 'Email')
    expect(selected()).toEqual(['Email', 'Mail provider'])
    openTab('Write')

    expect(bodyField().value).toBe('Draft')
    expect(api.broadcastQueue).toHaveBeenCalledTimes(1)
    expect((screen.getByRole('radio', { name: 'Now' }) as HTMLInputElement).checked).toBe(true)
  })

  it('offers one email form that queues unless "Now" is chosen', () => {
    renderView()
    openTab('Email')

    expect(screen.getByRole('button', { name: 'Queue it' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send email' })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Now' }))
    expect(screen.getByRole('button', { name: 'Send email' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Queue it' })).toBeNull()
    expect(screen.queryByLabelText('Per day')).toBeNull()
  })

  it('queues what was typed for "Now", and drops that send\'s summary only once queued', async () => {
    vi.mocked(api.broadcastEmail).mockResolvedValue({
      sent: 100,
      sentTo: ['a@example.com'],
      skipped: { noAddress: 0, unsubscribed: 0, excluded: 0 },
      failed: [],
      deferred: 50,
      stopReason: 'Daily email quota exceeded',
    })
    vi.mocked(api.queueBroadcast)
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Database busy'))
      .mockResolvedValue({ queue: queueDto(), skipped: { noAddress: 0, unsubscribed: 0, excluded: 1 }, rejected: [] })
    renderEmail()
    fireEvent.change(subjectField(), { target: { value: 'News' } })
    fireEvent.change(bodyField(), { target: { value: 'Hello' } })
    fireEvent.click(sendButton())
    await screen.findByText('Sent to 100 players.')

    fireEvent.change(screen.getByLabelText('Skip these addresses'), { target: { value: 'a@example.com' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Over several days' }))
    fireEvent.click(queueButton())
    await screen.findByText('Database busy')
    expect(screen.getByText('Sent to 100 players.')).toBeTruthy()

    fireEvent.click(queueButton())
    await screen.findByText(/Queued for 100 players/)
    expect(api.queueBroadcast).toHaveBeenLastCalledWith('News', 'Hello', false, {
      perRun: 50,
      exclude: ['a@example.com'],
    })
    expect(screen.queryByText('Sent to 100 players.')).toBeNull()
  })

  it('moves between tabs with the arrow keys', () => {
    renderView()
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Users' }), { key: 'ArrowRight' })
    expect(selected()).toEqual(['Email', 'Write'])
  })
})
