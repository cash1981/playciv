// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { forwardRef, useImperativeHandle } from 'react'
import { TURN_PHASE_LABEL } from '@civ/engine'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TurnPhase } from '@civ/engine'

import { api } from '../lib/api.js'
import type { ChatPageDto, PlayerView, TimelineMessageDto } from '../lib/api.js'
import { DEFAULT_DISPLAY_SETTINGS, DISPLAY_SETTINGS_KEY, PHONE_QUERY, saveDisplaySettings } from '../lib/displaySettings.js'
import {
  CHAT_FLOATING_CORNER_KEY,
  CHAT_FLOATING_OPEN_KEY,
  ChatOrdersPanel,
  countUnreadChat,
  turnTitle,
  mergeTimeline,
  outOfTurnQuestion,
  replacedOrderIds,
  TurnStatusStrip,
} from './ChatOrdersPanel.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import type { MarkdownEditorHandle, MarkdownEditorProps } from './MarkdownEditor.js'
import { PanelStack } from './PanelStack.js'

// The real module stays for `ApiError`, which `errorMessage` tests with instanceof
vi.mock('../lib/api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api.js')>()),
  api: {
    chatPage: vi.fn(),
    sendChat: vi.fn(),
    saveNote: vi.fn(),
    sendTradeOffer: vi.fn(),
    transitionTradeOffer: vi.fn(),
    counterTradeOffer: vi.fn(),
  },
}))

const chatPage = vi.mocked(api.chatPage)
const sendChat = vi.mocked(api.sendChat)
const saveNote = vi.mocked(api.saveNote)
const sendTradeOffer = vi.mocked(api.sendTradeOffer)
const transitionTradeOffer = vi.mocked(api.transitionTradeOffer)
const counterTradeOffer = vi.mocked(api.counterTradeOffer)

/** A controlled textarea standing in for the Milkdown editor. */
const FakeEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(
  function FakeEditor({ value, onChange, readOnly, ariaLabel, toolbar }, ref) {
    useImperativeHandle(ref, () => ({ getMarkdown: () => value }))
    return (
      <textarea
        aria-label={ariaLabel}
        data-toolbar={toolbar}
        value={value}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value)}
      />
    )
  },
)

const run = async (action: () => Promise<unknown>): Promise<void> => {
  await action()
}

const PHASES: readonly TurnPhase[] = ['SOT', 'TRADE', 'CM', 'MOVEMENT', 'RESEARCH']

const doneUpTo = (last: TurnPhase | null): Record<TurnPhase, boolean> => {
  const count = last === null ? 0 : PHASES.indexOf(last) + 1
  return {
    SOT: count > 0,
    TRADE: count > 1,
    CM: count > 2,
    MOVEMENT: count > 3,
    RESEARCH: count > 4,
  }
}

const seat = (username: string, playernumber: number, overrides: Record<string, unknown> = {}) => ({
  playerId: `id-${username}`,
  username,
  color: null,
  civilization: null,
  playernumber,
  yourTurn: false,
  ...overrides,
})

interface ViewOptions {
  readonly you?: Record<string, unknown> | null
  readonly opponents?: readonly Record<string, unknown>[]
  readonly activeTurn?: Record<string, unknown> | null
  readonly tradeOffers?: readonly Record<string, unknown>[]
}

/**
 * Only the fields the panel reads. The viewer is on turn 4 with Start of turn
 * and Trade done, waiting on City management.
 */
function makeView(options: ViewOptions = {}): PlayerView {
  const you =
    options.you === undefined
      ? seat('Alice', 1, {
          gamenote: 'my private plan',
          playerTurns: [
            { turnNumber: 3, done: doneUpTo('RESEARCH') },
            { turnNumber: 4, done: doneUpTo('TRADE') },
          ],
        })
      : options.you
  return {
    rev: 17,
    you,
    opponents: options.opponents ?? [seat('Bob', 2, { color: 'Blue' })],
    activeTurn:
      options.activeTurn === undefined
        ? {
            playerId: 'id-Alice',
            username: 'Alice',
            turnNumber: 4,
            phase: 'CM',
            startPlayer: 'Bob',
            waitingFor: [
              { username: 'Alice', phase: 'CM' },
              { username: 'Bob', phase: 'SOT' },
          ],
        }
      : options.activeTurn,
    tradeOffers: options.tradeOffers ?? [],
  } as unknown as PlayerView
}

const message = (id: string, overrides: Partial<TimelineMessageDto> = {}): TimelineMessageDto => ({
  id,
  username: 'Bob',
  message: `text of ${id}`,
  createdAt: `2026-01-01T10:00:0${id.length}Z`,
  kind: 'chat',
  turnNumber: null,
  phase: null,
  ...overrides,
})

const page = (messages: readonly TimelineMessageDto[], hasMore = false): ChatPageDto => ({ messages, hasMore })

async function renderPanel(
  view: PlayerView,
  props: { readOnly?: boolean; autoRefresh?: boolean; isAdmin?: boolean; reloadCount?: number; run?: typeof run; refreshMs?: number } = {},
): Promise<ReturnType<typeof render>> {
  let result: ReturnType<typeof render> | undefined
  await act(async () => {
    result = render(
      <ChatOrdersPanel
        gameId="game"
        view={view}
        busy={false}
        readOnly={props.readOnly ?? false}
        run={props.run ?? run}
        reloadCount={props.reloadCount ?? 0}
        autoRefresh={props.autoRefresh ?? false}
        {...(props.refreshMs === undefined ? {} : { refreshMs: props.refreshMs })}
        isAdmin={props.isAdmin ?? false}
        editorComponent={FakeEditor}
        authors={
          new Map([
            ['Alice', { civilization: 'Romans', color: 'Red' }],
            ['Bob', { civilization: 'Greeks', color: 'Blue' }],
          ])
        }
      />,
    )
  })
  if (result === undefined) throw new Error('panel did not render')
  return result
}

const rows = (container: HTMLElement): string[] =>
  Array.from(container.querySelectorAll('.chat-orders-message')).map(
    (row) => row.querySelector('.chat-orders-body')?.textContent ?? row.textContent ?? '',
  )

const filterChip = (name: string): HTMLElement =>
  within(screen.getByRole('tablist', { name: 'Show' })).getByRole('tab', { name })

const click = async (element: HTMLElement): Promise<void> => {
  await act(async () => { fireEvent.click(element) })
}

const type = async (label: string, text: string): Promise<void> => {
  await act(async () => { fireEvent.change(screen.getByLabelText(label), { target: { value: text } }) })
}

beforeEach(() => {
  localStorage.setItem('civ.panel.chat-orders', 'true')
  chatPage.mockResolvedValue(page([]))
  sendChat.mockResolvedValue({ id: 'sent', username: 'Alice', message: '', createdAt: '' })
  saveNote.mockResolvedValue(makeView())
  sendTradeOffer.mockResolvedValue(makeView())
  transitionTradeOffer.mockResolvedValue(makeView())
  counterTradeOffer.mockResolvedValue(makeView())
})

afterEach(() => {
  cleanup()
  localStorage.removeItem('civ.panel.chat-orders')
  localStorage.removeItem(DISPLAY_SETTINGS_KEY)
  localStorage.removeItem(CHAT_FLOATING_OPEN_KEY)
  localStorage.removeItem(CHAT_FLOATING_CORNER_KEY)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('the timeline', () => {
  it('shows the oldest message first and the composer below the messages', async () => {
    chatPage.mockResolvedValue(page([message('a'), message('bb'), message('ccc')]))
    const { container } = await renderPanel(makeView())

    expect(rows(container)).toEqual(['text of a', 'text of bb', 'text of ccc'])
    const log = screen.getByRole('log', { name: 'Timeline' })
    const composer = container.querySelector('.chat-orders-composer')
    if (composer === null) throw new Error('composer missing')
    // The log comes before the composer in the document
    expect(log.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(chatPage).toHaveBeenCalledWith('game')
  })

  it('shows the civ, the coloured nickname and the time on a message', async () => {
    chatPage.mockResolvedValue(page([message('a')]))
    const { container } = await renderPanel(makeView())

    const row = container.querySelector('.chat-orders-message')
    // Read as "Greeks - Bob", in one box, civ and nickname both in the player's colour
    expect(row?.querySelector('.chat-orders-author')?.textContent).toBe('Greeks - Bob')
    // The civ is small, beside the coloured nickname
    expect(row?.querySelector('.chat-orders-author > small')?.className).toBe('player-blue')
    expect(row?.querySelector('strong')?.textContent).toBe('Bob')
    expect(row?.querySelector('strong')?.className).toBe('player-blue')
    expect(row?.className).toContain('player-blue')
    expect(row?.querySelector('time')).not.toBeNull()
  })

  it('tags an order with its turn and phase and shows a system row quietly', async () => {
    chatPage.mockResolvedValue(page([
      message('a', { kind: 'order', turnNumber: 4, phase: 'SOT', message: 'Build a city' }),
      message('bb', { kind: 'system', username: 'Bob', message: 'Bob marked SOT done' }),
    ]))
    const { container } = await renderPanel(makeView())

    const order = container.querySelector('[data-kind="order"]')
    expect(order?.querySelector('.tag.turn')?.textContent).toBe('T4 · SOT')
    const system = container.querySelector('.chat-orders-system')
    expect(system?.textContent).toContain('Bob marked SOT done')
    expect(system?.querySelector('strong')).toBeNull()
  })

  it('adds a refresh to what is held, by id, without duplicates', async () => {
    vi.useFakeTimers()
    chatPage
      .mockResolvedValueOnce(page([message('a'), message('bb')]))
      .mockResolvedValueOnce(page([message('a'), message('bb'), message('ccc')]))
    const { container } = await renderPanel(makeView(), { autoRefresh: true })
    expect(rows(container)).toEqual(['text of a', 'text of bb'])

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })

    expect(rows(container)).toEqual(['text of a', 'text of bb', 'text of ccc'])
  })

  it('does not ask while the page is hidden, and catches up when it is shown', async () => {
    vi.useFakeTimers()
    chatPage.mockResolvedValue(page([message('a')]))
    const setHidden = (hidden: boolean): void => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      await renderPanel(makeView(), { autoRefresh: true })
      setHidden(true)
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
      expect(chatPage).toHaveBeenCalledTimes(1)
      await act(async () => { setHidden(false) })
      expect(chatPage).toHaveBeenCalledTimes(2)
    } finally {
      setHidden(false)
    }
  })

  it('leaves a change to the board for later while hidden, also when auto refresh has stopped', async () => {
    chatPage.mockResolvedValue(page([message('a')]))
    const view = makeView()
    const panel = (reloadCount: number) => (
      <ChatOrdersPanel gameId="game" view={view} busy={false} readOnly={false} run={run} reloadCount={reloadCount}
        autoRefresh={false} editorComponent={FakeEditor} />
    )
    const setHidden = (hidden: boolean): void => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      let rerender: ((ui: React.JSX.Element) => void) | undefined
      await act(async () => { rerender = render(panel(0)).rerender })
      expect(chatPage).toHaveBeenCalledTimes(1)
      setHidden(true)
      await act(async () => { rerender?.(panel(1)) })
      await act(async () => { rerender?.(panel(2)) })
      expect(chatPage).toHaveBeenCalledTimes(1)
      await act(async () => { setHidden(false) })
      expect(chatPage).toHaveBeenCalledTimes(2)
      // Nothing is owed any more
      await act(async () => { setHidden(true) })
      await act(async () => { setHidden(false) })
      expect(chatPage).toHaveBeenCalledTimes(2)
    } finally {
      setHidden(false)
    }
  })

  it('asks at once for an announced line, but leaves it for later while hidden', async () => {
    vi.useFakeTimers()
    chatPage.mockResolvedValue(page([message('a')]))
    const view = makeView()
    const panel = (announced: number) => (
      <ChatOrdersPanel gameId="game" view={view} busy={false} readOnly={false} run={run} reloadCount={0}
        autoRefresh refreshMs={60_000} announced={announced} editorComponent={FakeEditor} />
    )
    const setHidden = (hidden: boolean): void => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      let rerender: ((ui: React.JSX.Element) => void) | undefined
      await act(async () => { rerender = render(panel(0)).rerender })
      expect(chatPage).toHaveBeenCalledTimes(1)
      await act(async () => { rerender?.(panel(1)) })
      expect(chatPage).toHaveBeenCalledTimes(2)
      setHidden(true)
      await act(async () => { rerender?.(panel(2)) })
      expect(chatPage).toHaveBeenCalledTimes(2)
      await act(async () => { setHidden(false) })
      expect(chatPage).toHaveBeenCalledTimes(3)
    } finally {
      setHidden(false)
    }
  })

  it('asks as rarely as it is told to, and soon again after a failure', async () => {
    vi.useFakeTimers()
    chatPage.mockResolvedValue(page([message('a')]))
    await renderPanel(makeView(), { autoRefresh: true, refreshMs: 60_000 })
    await act(async () => { await vi.advanceTimersByTimeAsync(59_000) })
    expect(chatPage).toHaveBeenCalledTimes(1)
    chatPage.mockRejectedValueOnce(new Error('offline'))
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(chatPage).toHaveBeenCalledTimes(2)
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(chatPage).toHaveBeenCalledTimes(3)
  })

  it('says in the panel whether auto-refresh is on', async () => {
    const on = await renderPanel(makeView(), { autoRefresh: true })
    expect(on.container.querySelector('.auto-refresh-status')?.textContent).toBe('Auto-refresh on')
    cleanup()
    const off = await renderPanel(makeView(), { autoRefresh: false })
    expect(off.container.querySelector('.auto-refresh-status')?.textContent).toBe('Auto-refresh off')
  })

  it('stops polling when auto-refresh is off', async () => {
    vi.useFakeTimers()
    chatPage.mockResolvedValue(page([message('a')]))
    await renderPanel(makeView(), { autoRefresh: false })

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })

    expect(chatPage).toHaveBeenCalledTimes(1)
  })

  it('drops the answer of an older request that completes after a newer one', async () => {
    let finishOld: ((first: ChatPageDto) => void) | undefined
    chatPage
      .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve }))
      .mockResolvedValueOnce(page([message('new', { message: 'new row' })]))
    const { container, rerender } = await renderPanel(makeView())

    await act(async () => {
      rerender(
        <ChatOrdersPanel
          gameId="game" view={makeView()} busy={false} readOnly={false} run={run}
          reloadCount={1} autoRefresh={false} editorComponent={FakeEditor}
        />,
      )
    })
    expect(rows(container)).toEqual(['new row'])

    await act(async () => { finishOld?.(page([message('old', { message: 'old row' })], true)) })

    expect(rows(container)).toEqual(['new row'])
    expect(chatPage).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('keeps older turns that were loaded when a refresh only carries the newest', async () => {
    chatPage
      .mockResolvedValueOnce(page([message('cc'), message('ddd')], true))
      .mockResolvedValueOnce(page([message('a'), message('bb')], false))
      .mockResolvedValueOnce(page([message('cc'), message('ddd'), message('eeee')], true))
    const { container, rerender } = await renderPanel(makeView())
    await click(screen.getByRole('button', { name: 'Load more' }))
    expect(rows(container)).toEqual(['text of a', 'text of bb', 'text of cc', 'text of ddd'])

    await act(async () => {
      rerender(
        <ChatOrdersPanel
          gameId="game" view={makeView()} busy={false} readOnly={false} run={run}
          reloadCount={1} autoRefresh={false} editorComponent={FakeEditor}
        />,
      )
    })

    expect(rows(container)).toEqual(['text of a', 'text of bb', 'text of cc', 'text of ddd', 'text of eeee'])
    // The refresh says there is more, but the older turn is already on screen
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })
})

describe('the row that starts a turn', () => {
  const divider = message('dd', {
    kind: 'system',
    turnNumber: 2,
    phase: 'SOT',
    message: 'Turn 2: Bob starts with the Start of turn phase',
  })

  it('is a divider, not an ordinary system line', async () => {
    chatPage.mockResolvedValue(page([
      message('a', { kind: 'system', turnNumber: 1, phase: 'RESEARCH', message: 'Turn 1 - Bob marked all phases up to research done' }),
      divider,
      message('ccc', { message: 'first talk of turn 2' }),
    ]))
    const { container } = await renderPanel(makeView())

    const dividers = container.querySelectorAll('.chat-orders-divider')
    expect(dividers).toHaveLength(1)
    expect(dividers[0]?.textContent).toBe('Turn 2: Bob starts with the Start of turn phase')
    // The done line beside it stays an ordinary quiet system row
    expect(container.querySelectorAll('.chat-orders-system')).toHaveLength(1)
    expect(rows(container)).toHaveLength(3)
  })

  it('needs the turn tag, the phase and the exact wording, so chat cannot forge one', async () => {
    chatPage.mockResolvedValue(page([
      message('a', { message: 'Turn 9: Bob starts with the Start of turn phase' }),
      message('bb', { kind: 'system', turnNumber: 3, phase: 'TRADE', message: 'Turn 3: Bob starts with the Start of turn phase' }),
      message('ccc', { kind: 'system', turnNumber: 2, phase: 'SOT', message: 'Turn 2 - Bob marked start of turn phase done' }),
    ]))
    const { container } = await renderPanel(makeView())
    expect(container.querySelector('.chat-orders-divider')).toBeNull()
  })

  it('shows under All but not under Chat', async () => {
    chatPage.mockResolvedValue(page([divider, message('ccc', { message: 'hello' })]))
    const { container } = await renderPanel(makeView())
    expect(container.querySelector('.chat-orders-divider')).not.toBeNull()
    await click(filterChip('Messages'))
    expect(container.querySelector('.chat-orders-divider')).toBeNull()
  })
})

describe('mergeTimeline', () => {
  const ids = (list: readonly TimelineMessageDto[]): string[] => list.map((row) => row.id)

  it('puts an older page in front and new rows at the end, whatever the timestamps say', () => {
    const held = [message('m2'), message('m3')]
    // Timestamps deliberately upside down: the server's order is the one kept
    const older = [
      message('m0', { createdAt: '2030-01-01T00:00:00Z' }),
      message('m1', { createdAt: '2000-01-01T00:00:00Z' }),
    ]
    expect(ids(mergeTimeline(held, older))).toEqual(['m0', 'm1', 'm2', 'm3'])
    expect(ids(mergeTimeline(held, [message('m3'), message('m4')]))).toEqual(['m2', 'm3', 'm4'])
  })

  it('refreshes a row it already holds and never mutates its input', () => {
    const held = [message('m1', { message: 'old' })]
    const merged = mergeTimeline(held, [message('m1', { message: 'new' })])
    expect(merged.map((row) => row.message)).toEqual(['new'])
    expect(held[0]?.message).toBe('old')
  })
})

describe('filter chips', () => {
  const mixed = [
    message('a', { message: 'just talking' }),
    message('bb', { kind: 'order', turnNumber: 4, phase: 'TRADE', message: 'trade order' }),
    message('ccc', { kind: 'system', message: 'Bob marked Trade done' }),
  ]

  it('shows everything under All, the orders written before and the system lines included', async () => {
    chatPage.mockResolvedValue(page(mixed))
    const { container } = await renderPanel(makeView())
    expect(rows(container)).toHaveLength(3)
    expect(container.textContent).toContain('trade order')
    expect(container.textContent).toContain('Bob marked Trade done')
  })

  it('has All, Chat, Trade deals and Private, and no Orders filter', async () => {
    await renderPanel(makeView())
    expect(within(screen.getByRole('tablist', { name: 'Show' })).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'All', 'Messages', 'Trade deals', 'Private',
    ])
  })

  it('shows only plain chat under Chat', async () => {
    chatPage.mockResolvedValue(page(mixed))
    const { container } = await renderPanel(makeView())

    await click(filterChip('Messages'))

    expect(rows(container)).toEqual(['just talking'])
    expect(filterChip('Messages').getAttribute('aria-selected')).toBe('true')
  })
})

describe('replaced orders', () => {
  const twice = [
    message('a', { username: 'Bob', kind: 'order', turnNumber: 4, phase: 'TRADE', message: 'first draft' }),
    message('bb', { username: 'Bob', kind: 'order', turnNumber: 4, phase: 'SOT', message: 'other phase' }),
    message('ccc', { username: 'Bob', kind: 'order', turnNumber: 4, phase: 'TRADE', message: 'second draft' }),
    message('dddd', { username: 'Alice', kind: 'order', turnNumber: 4, phase: 'TRADE', message: 'alice trade' }),
  ]

  it('marks an order replaced only by a newer one from the same player, turn and phase', async () => {
    chatPage.mockResolvedValue(page(twice))
    const { container } = await renderPanel(makeView())

    const tagOf = (text: string): string | null | undefined =>
      Array.from(container.querySelectorAll('.chat-orders-message'))
        .find((row) => row.textContent?.includes(text))
        ?.querySelector('.tag:not(.turn)')?.textContent
    expect(tagOf('first draft')).toBe('replaced')
    expect(tagOf('second draft')).toBeUndefined()
    expect(tagOf('other phase')).toBeUndefined()
    expect(tagOf('alice trade')).toBeUndefined()
  })

  it('treats migrated orders like any others: older versions replaced, the tag reads T2 · CM', async () => {
    chatPage.mockResolvedValue(page([
      message('legacy-g-2-Bob-CM-0', { username: 'Bob', kind: 'order', turnNumber: 2, phase: 'CM', message: 'migrated first' }),
      message('legacy-g-2-Bob-CM-1', { username: 'Bob', kind: 'order', turnNumber: 2, phase: 'CM', message: 'migrated second' }),
    ]))
    const { container } = await renderPanel(makeView())

    const [older, newer] = Array.from(container.querySelectorAll('.chat-orders-message'))
    expect(older?.querySelector('.tag:not(.turn)')?.textContent).toBe('replaced')
    expect(newer?.querySelector('.tag:not(.turn)')).toBeNull()
    expect(older?.querySelector('.tag.turn')?.textContent).toBe('T2 · CM')
    expect(newer?.querySelector('.tag.turn')?.textContent).toBe('T2 · CM')
  })

  it('does not count a turn or a chat message as a replacement', () => {
    const ids = replacedOrderIds([
      message('a', { kind: 'order', turnNumber: 3, phase: 'TRADE' }),
      message('bb', { kind: 'order', turnNumber: 4, phase: 'TRADE' }),
      message('ccc', { kind: 'chat' }),
    ])
    expect(ids.size).toBe(0)
  })
})

describe('the composer', () => {
  it('sends chat through the chat route and clears the field', async () => {
    await renderPanel(makeView())

    await type('Chat message', '  hello there  ')
    await click(screen.getByRole('button', { name: 'Send' }))

    expect(sendChat).toHaveBeenCalledExactlyOnceWith('game', 'hello there')
    expect((screen.getByLabelText('Chat message') as HTMLTextAreaElement).value).toBe('')
  })

  it('does not send an empty message', async () => {
    await renderPanel(makeView())
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('gives the composer the simple formatting bar, and the private log the default one', async () => {
    await renderPanel(makeView())

    expect(screen.getByLabelText('Chat message').getAttribute('data-toolbar')).toBe('simple')

    // The private log asks for nothing, so the editor's own default (the full bar) applies
    await click(filterChip('Private'))
    expect(screen.getByLabelText('Private log').hasAttribute('data-toolbar')).toBe(false)
  })

  it('is absent for a spectator and while the game is read-only', async () => {
    chatPage.mockResolvedValue(page([message('a')]))
    const spectator = await renderPanel(makeView({ you: null }))
    expect(spectator.container.querySelector('.chat-orders-composer')).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Private' })).toBeNull()
    cleanup()

    const replay = await renderPanel(makeView(), { readOnly: true })
    expect(replay.container.querySelector('.chat-orders-composer')).toBeNull()
    expect(screen.getByRole('log', { name: 'Timeline' })).not.toBeNull()
  })
})

describe('Admin without a seat', () => {
  it('can send chat without a seat', async () => {
    chatPage.mockResolvedValue(page([message('a')]))
    sendChat.mockResolvedValue(undefined as never)
    const { container } = await renderPanel(makeView({ you: null }), { isAdmin: true })
    expect(container.querySelector('.chat-orders-composer')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Order' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Private' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Chat message'), { target: { value: 'Is the game over?' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(sendChat).toHaveBeenCalledWith('game', 'Is the game over?')
  })
})

describe('Load more', () => {
  it('fetches the turn before the oldest loaded message and puts it above', async () => {
    chatPage
      .mockResolvedValueOnce(page([message('cc'), message('ddd')], true))
      .mockResolvedValueOnce(page([message('a'), message('bb')], false))
    const { container } = await renderPanel(makeView())

    await click(screen.getByRole('button', { name: 'Load more' }))

    expect(chatPage).toHaveBeenLastCalledWith('game', 'cc')
    expect(rows(container)).toEqual(['text of a', 'text of bb', 'text of cc', 'text of ddd'])
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('is not offered when the server says there is nothing older', async () => {
    chatPage.mockResolvedValue(page([message('a')], false))
    await renderPanel(makeView())
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('keeps the button and shows the error when the request fails', async () => {
    chatPage
      .mockResolvedValueOnce(page([message('a')], true))
      .mockRejectedValueOnce(new Error('boom'))
    await renderPanel(makeView())

    await click(screen.getByRole('button', { name: 'Load more' }))

    expect(screen.getByText('boom')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Load more' })).not.toBeNull()
  })
})

describe('a game change and unmounting', () => {
  const panelFor = (gameId: string): React.JSX.Element => (
    <ChatOrdersPanel
      gameId={gameId} view={makeView()} busy={false} readOnly={false} run={run}
      reloadCount={0} autoRefresh={false} editorComponent={FakeEditor}
    />
  )

  it('starts the next game empty and drops a Load more that was still in flight', async () => {
    let finishOlder: ((older: ChatPageDto) => void) | undefined
    chatPage
      .mockResolvedValueOnce(page([message('cc')], true))
      .mockImplementationOnce(() => new Promise((resolve) => { finishOlder = resolve }))
      .mockResolvedValueOnce(page([message('zzz', { message: 'other game' })], false))
    const { container, rerender } = await renderPanel(makeView())
    await click(screen.getByRole('button', { name: 'Load more' }))

    await act(async () => { rerender(panelFor('other')) })
    expect(rows(container)).toEqual(['other game'])
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()

    await act(async () => { finishOlder?.(page([message('old', { message: 'from the first game' })], true)) })

    expect(rows(container)).toEqual(['other game'])
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  // This cannot prove the guard: React 18 and later no longer warns about a state
  // update on an unmounted component, so the spy would stay quiet either way. It
  // does show that a late page after unmount does not throw.
  it('does not throw when a page arrives after the panel is gone', async () => {
    let finish: ((first: ChatPageDto) => void) | undefined
    chatPage.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { unmount } = await renderPanel(makeView())
    unmount()

    await act(async () => { finish?.(page([message('a')])) })

    expect(errors).not.toHaveBeenCalled()
  })
})

describe('the Trade deals tab', () => {
  const deal = {
    id: 'o1',
    senderId: 'id-Alice',
    senderUsername: 'Alice',
    recipientIds: ['id-Bob'],
    recipientUsernames: ['Bob'],
    open: false,
    responses: [],
    chosenId: null,
    chosenUsername: null,
    terms: 'two trade for a wheat',
    turnNumber: 4,
    phase: 'TRADE',
    status: 'pending',
    parentOfferId: null,
    createdAt: null,
    resolvedAt: null,
    logId: 'l1',
  }

  it('shows the deals of the turn, with a pager, in place of the timeline', async () => {
    await renderPanel(makeView({ tradeOffers: [deal] }))
    await click(filterChip('Trade deals'))
    expect(screen.getByText('Turn 4')).toBeTruthy()
    expect(screen.getByText('two trade for a wheat')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Previous turn' })).toBeTruthy()
    expect(screen.queryByRole('log', { name: 'Timeline' })).toBeNull()
    expect(filterChip('Trade deals').getAttribute('aria-controls')).toBe(screen.getByRole('tabpanel').id)
  })

  it('is there for a viewer who is not a player, since deals are public', async () => {
    await renderPanel(makeView({ you: null, tradeOffers: [deal] }))
    await click(filterChip('Trade deals'))
    expect(screen.getByText('two trade for a wheat')).toBeTruthy()
  })
})

describe('the filter tabs by keyboard', () => {
  const press = async (element: HTMLElement, key: string): Promise<void> => {
    await act(async () => { fireEvent.keyDown(element, { key }) })
  }
  const selected = (): string | undefined =>
    within(screen.getByRole('tablist', { name: 'Show' }))
      .getAllByRole('tab')
      .find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent ?? undefined

  it('has one tab stop, on the selected tab, and each tab names the panel it controls', async () => {
    await renderPanel(makeView())

    const tabs = within(screen.getByRole('tablist', { name: 'Show' })).getAllByRole('tab')
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1])
    const panel = screen.getByRole('tabpanel')
    expect(filterChip('All').getAttribute('aria-controls')).toBe(panel.id)
    expect(filterChip('Messages').getAttribute('aria-controls')).toBe(panel.id)
    // The Private tab controls the other panel, which exists once it is selected
    await click(filterChip('Private'))
    expect(filterChip('Private').getAttribute('aria-controls')).toBe(screen.getByRole('tabpanel').id)
    expect(within(screen.getByRole('tablist', { name: 'Show' })).getAllByRole('tab').map((tab) => tab.tabIndex)).toEqual([-1, -1, -1, 0])
  })

  it('moves with the arrow keys, wrapping at both ends, and with Home and End', async () => {
    await renderPanel(makeView())

    await press(filterChip('All'), 'ArrowRight')
    expect(selected()).toBe('Messages')
    await press(filterChip('Messages'), 'End')
    expect(selected()).toBe('Private')
    await press(filterChip('Private'), 'ArrowRight')
    expect(selected()).toBe('All')
    await press(filterChip('All'), 'ArrowLeft')
    expect(selected()).toBe('Private')
    await press(filterChip('Private'), 'Home')
    expect(selected()).toBe('All')
    // Any other key does nothing
    await press(filterChip('All'), 'a')
    expect(selected()).toBe('All')
  })
})

describe('the selected chip', () => {
  it('has a style of its own, which the stylesheet gives to aria-selected as well as aria-pressed', () => {
    const css = readFileSync('src/views/ChatOrdersPanel.css', 'utf8')
    expect(css).toContain(".chat-orders-chip[aria-selected='true']")
    expect(css).toContain(".chat-orders-chip[aria-pressed='true']")
  })

  it('does not rely on a class that no rule styles', async () => {
    await renderPanel(makeView())
    expect(filterChip('All').className).toBe('chat-orders-chip')
    expect(filterChip('Messages').className).toBe('chat-orders-chip')
  })
})

describe('the thread layout', () => {
  // The declaration blocks of every rule whose selector mentions `name`, wherever
  // they sit (inside a media query, in a selector list, in a later block).
  const bodies = (css: string, name: string): readonly string[] =>
    [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*)\{([^{}]*)\}/g)]
      .filter((match) => (match[1] ?? '').includes(name))
      .map((match) => match[2] ?? '')

  // jsdom has no layout, so the stylesheet is the contract. A height cap on the
  // thread let the composer overflow it (the trade offer form) and slide
  // under the next panel, hiding Send.
  it('caps the timeline only, so a tall composer lengthens the page instead of overflowing', () => {
    const css = readFileSync('src/views/ChatOrdersPanel.css', 'utf8').replaceAll('\r\n', '\n')
    const thread = [...bodies(css, 'chat-orders-thread'), ...bodies(css, 'chat-orders-timeline-panel')]
    expect(thread.length).toBeGreaterThan(0)
    for (const body of thread) expect(body).not.toMatch(/(^|[\s;])(max-)?(height|block-size):/)
    expect(bodies(css, 'chat-orders-scroll').join('\n')).toMatch(/max-height:/)
  })
})

describe('the Markdown renderer', () => {
  it('is loaded on demand, not imported by the panel, so the page does not carry it up front', () => {
    const source = readFileSync('src/views/ChatOrdersPanel.tsx', 'utf8')
    expect(source).not.toMatch(/^import .* from '\.\/SafeMarkdown\.js'/m)
    expect(source).toContain("import('./SafeMarkdown.js')")
  })
})

describe('tabs and replay', () => {
  it('labels the panel by the tab that is selected', async () => {
    chatPage.mockResolvedValue(page([message('a')]))
    await renderPanel(makeView())

    const panel = screen.getByRole('tabpanel')
    expect(panel.getAttribute('aria-labelledby')).toBe(filterChip('All').id)
    await click(filterChip('Messages'))
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(filterChip('Messages').id)
    await click(filterChip('Private'))
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(filterChip('Private').id)
  })

  it('says the private log is not part of the history while a revision is on screen', async () => {
    await act(async () => {
      render(
        <ChatOrdersPanel
          gameId="game" view={makeView()} busy={false} readOnly replaying run={run}
          reloadCount={0} autoRefresh={false} editorComponent={FakeEditor}
        />,
      )
    })

    await click(filterChip('Private'))

    expect(screen.getByText('Your private log is not part of the history.')).not.toBeNull()
    expect(screen.queryByLabelText('Private log')).toBeNull()
    expect(document.body.textContent).not.toContain('my private plan')
  })
})

describe('no Order mode (#279)', () => {
  it('has no way to write an order, choose a turn and phase or end a turn from the chat panel', async () => {
    await renderPanel(makeView())

    expect(screen.queryByRole('button', { name: 'Order' })).toBeNull()
    expect(screen.queryByLabelText('Turn')).toBeNull()
    expect(screen.queryByLabelText('Phase')).toBeNull()
    expect(screen.queryByRole('button', { name: /^End turn/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Not done/ })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Orders' })).toBeNull()
    // Chat is all that is left to send (the composer test above sends it)
    expect(screen.getByRole('button', { name: 'Send' })).not.toBeNull()
  })

  it('still shows the orders written before, in the whole timeline, with their turn and phase', async () => {
    chatPage.mockResolvedValue(page([
      message('a', { kind: 'order', turnNumber: 2, phase: 'MOVEMENT', message: 'old order' }),
      message('bb', { message: 'old chat' }),
    ]))
    const { container } = await renderPanel(makeView())

    expect(rows(container)).toEqual(['old order', 'old chat'])
    expect(container.querySelector('[data-kind="order"] .tag.turn')?.textContent).toBe('T2 · Movement')
  })
})

describe('the Private tab', () => {
  it('shows the viewer\'s own private log and saves it, and nothing of anyone else\'s', async () => {
    // A double of a leak: an opponent record that carries a note, which the
    // panel must never read.
    const view = makeView({
      opponents: [seat('Bob', 2, { gamenote: 'BOB-SECRET-PLAN', privateLog: 'BOB-PRIVATE-LOG' })],
    })
    const { container } = await renderPanel(view)

    await click(filterChip('Private'))

    expect((screen.getByLabelText('Private log') as HTMLTextAreaElement).value).toBe('my private plan')
    expect(container.textContent).not.toContain('BOB-SECRET-PLAN')
    expect(container.textContent).not.toContain('BOB-PRIVATE-LOG')
    // The composer belongs to the timeline
    expect(container.querySelector('.chat-orders-composer')).toBeNull()

    expect((screen.getByRole('button', { name: 'Save private log' }) as HTMLButtonElement).disabled).toBe(true)
    await type('Private log', 'a new plan')
    await click(screen.getByRole('button', { name: 'Save private log' }))
    expect(saveNote).toHaveBeenCalledExactlyOnceWith('game', 'a new plan')
  })

  it('never puts the note in the timeline, whatever the tab', async () => {
    chatPage.mockResolvedValue(page([message('a')]))
    const { container } = await renderPanel(makeView())
    expect(container.textContent).not.toContain('my private plan')
    await click(filterChip('Messages'))
    expect(container.textContent).not.toContain('my private plan')
  })

  it('asks before leaving with an unsaved private log', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await renderPanel(makeView())
    await click(filterChip('Private'))
    await type('Private log', 'unsaved words')

    const detail = { allowed: true }
    window.dispatchEvent(new CustomEvent('civ:navigation-attempt', { detail }))

    expect(confirm).toHaveBeenCalledOnce()
    expect(detail.allowed).toBe(false)
  })
})

describe('safe markdown in the timeline', () => {
  it('renders formatting but keeps script, onerror and javascript: links inert', async () => {
    chatPage.mockResolvedValue(page([
      message('a', { message: '**strong** <script>window.hacked = 1</script>' }),
      message('bb', { message: '<img src=x onerror="window.hacked = 2">' }),
      message('ccc', { message: '[click](javascript:alert(1)) and [fine](https://example.com)' }),
    ]))
    const { container } = await renderPanel(makeView())

    expect(container.querySelector('strong.player-blue')).not.toBeNull()
    expect(Array.from(container.querySelectorAll('.chat-orders-body strong')).map((node) => node.textContent))
      .toContain('strong')
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[onerror]')).toBeNull()
    expect(container.innerHTML).not.toContain('javascript:')
    const links = Array.from(container.querySelectorAll('.chat-orders-body a'))
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['https://example.com'])
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(links[0]?.getAttribute('target')).toBe('_blank')
  })
})

describe('header helpers', () => {
  it('names whose turn it is and which phase they are on, not everyone', () => {
    // Alice is on City management, Bob on Start of turn: Bob is furthest behind.
    const view = makeView()
    expect(turnTitle(view.activeTurn)).toBe(`Turn 4 · Bob's turn — ${TURN_PHASE_LABEL.SOT} phase`)
    expect(turnTitle(view.activeTurn)).not.toContain('waiting for')
    expect(turnTitle(view.activeTurn)).not.toContain('started')
  })

  it('says Your turn when the viewer is the player in focus', () => {
    const view = makeView({
      activeTurn: { playerId: 'p1', username: 'Alice', turnNumber: 2, phase: 'CM', startPlayer: 'Bob', waitingFor: [{ username: 'Alice', phase: 'CM' }] },
    })
    expect(turnTitle(view.activeTurn, 'Alice')).toBe('Turn 2 · Your turn — city management phase')
    expect(turnTitle(view.activeTurn, 'someone-else')).toBe("Turn 2 · Alice's turn — city management phase")
  })

  it('names the player furthest behind, with that player\'s phase, not the holder', () => {
    const active = {
      playerId: 'id-admin',
      username: 'admin',
      turnNumber: 1,
      phase: 'MOVEMENT' as const,
      startPlayer: 'admin',
      waitingFor: [
        { username: 'admin', phase: 'MOVEMENT' as const },
        { username: 'cash1981', phase: 'CM' as const },
      ],
    }
    expect(turnTitle(active, 'cash1981')).toBe('Turn 1 · Your turn — city management phase')
    expect(turnTitle(active, 'admin')).toBe("Turn 1 · cash1981's turn — city management phase")
    expect(turnTitle(active)).toBe("Turn 1 · cash1981's turn — city management phase")
  })

  it('names the turn holder in a tie, for the viewer too', () => {
    const active = {
      playerId: 'id-admin',
      username: 'admin',
      turnNumber: 1,
      phase: 'SOT' as const,
      startPlayer: 'admin',
      waitingFor: [
        { username: 'cash1981', phase: 'SOT' as const },
        { username: 'admin', phase: 'SOT' as const },
      ],
    }
    expect(turnTitle(active, 'cash1981')).toBe("Turn 1 · admin's turn — start of turn phase")
    expect(turnTitle(active, 'admin')).toBe('Turn 1 · Your turn — start of turn phase')
  })

  it('says the holder is choosing a civilization or doing setup in the setup stage, and the phase otherwise', () => {
    const active = {
      playerId: 'id-bob',
      username: 'Bob',
      turnNumber: 1,
      phase: 'SOT' as const,
      startPlayer: 'Alice',
      stage: 'setup' as const,
      waitingFor: [
        { username: 'Alice', phase: 'SOT' as const },
        { username: 'Bob', phase: 'SOT' as const },
      ],
    }
    expect(turnTitle(active, 'Alice')).toBe("Turn 1 · Bob's turn — choosing civilization / setup")
    expect(turnTitle(active, 'Bob')).toBe('Turn 1 · Your turn — choosing civilization / setup')
    expect(turnTitle(active)).not.toContain('start of turn phase')
    // Without the stage the same waiting list reads as before
    const { stage: _stage, ...plain } = active
    void _stage
    expect(turnTitle(plain, 'Alice')).toBe("Turn 1 · Bob's turn — start of turn phase")
  })

  it('says so when everyone is done, and when nobody is up', () => {
    const finished = { playerId: 'p', username: 'Alice', turnNumber: 5, phase: 'SOT', startPlayer: 'Cy', waitingFor: [] }
    expect(turnTitle(makeView({ activeTurn: finished }).activeTurn)).toBe('Turn 5 · everyone is done')
    expect(turnTitle(null)).toBe('Waiting for players')
  })

  it('lists every player with a colour dot and their phase, or Done', () => {
    const view = makeView({
      you: seat('Alice', 1, { color: 'Red' }),
      opponents: [seat('Bob', 2, { color: 'Blue' }), seat('Cy', 3, { color: 'Green' })],
      activeTurn: {
        playerId: 'id-Alice', username: 'Alice', turnNumber: 4, phase: 'CM',
        waitingFor: [{ username: 'Alice', phase: 'CM' }, { username: 'Bob', phase: 'TRADE' }],
      },
    })
    const { container } = render(<TurnStatusStrip view={view} />)

    expect(Array.from(container.querySelectorAll('li')).map((item) => item.textContent)).toEqual([
      'AliceCM',
      'BobTrade',
      'CyDone',
    ])
    expect(Array.from(container.querySelectorAll('.chat-orders-dot')).map((dot) => dot.className)).toEqual([
      'chat-orders-dot player-red',
      'chat-orders-dot player-blue',
      'chat-orders-dot player-green',
    ])
  })

  it('asks before an out-of-turn draw only when someone else is up', () => {
    const others = { playerId: 'id-Bob', username: 'Bob', turnNumber: 4, phase: 'SOT', waitingFor: [] }
    expect(outOfTurnQuestion(makeView({ activeTurn: others }))).toBe(
      'It is not your turn. Bob is up. Draw anyway?',
    )
    expect(outOfTurnQuestion(makeView())).toBeNull()
    expect(outOfTurnQuestion(makeView({ activeTurn: null }))).toBe(
      'It is not your turn. Nobody is up. Draw anyway?',
    )
    expect(outOfTurnQuestion(makeView({ you: null, activeTurn: others }))).toBeNull()
  })
})

describe('floating chat (#436)', () => {
  const stubViewport = (phone: boolean): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === PHONE_QUERY ? phone : false,
    }))
  }

  it('counts only unseen chat messages from other players', () => {
    const seen = new Set(['a'])
    const rowsList = [
      message('a', { username: 'Bob' }),
      message('b', { username: 'Bob' }),
      message('c', { username: 'Alice' }),
      message('d', { username: 'Bob', kind: 'system' }),
      message('e', { username: 'Bob', kind: 'order', turnNumber: 4, phase: 'CM' }),
    ]
    expect(countUnreadChat(rowsList, seen, 'Alice')).toBe(1)
    expect(countUnreadChat(rowsList, seen, null)).toBe(2)
  })

  it('renders docked by default with Pop out on desktop and phones', async () => {
    stubViewport(false)
    const { container } = await renderPanel(makeView())
    expect(container.querySelector('.chat-floating')).toBeNull()
    expect(screen.getByRole('button', { name: 'Pop out' })).toBeTruthy()

    cleanup()
    stubViewport(true)
    await renderPanel(makeView())
    expect(screen.getByRole('button', { name: 'Pop out' })).toBeTruthy()
  })

  it('pops out out of PanelStack tabs, preserves draft and private note, and docks back', async () => {
    stubViewport(false)
    localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_DISPLAY_SETTINGS, panelLayout: 'tabs' }))
    await act(async () => {
      render(
        <PanelStack>
          <CollapsiblePanel id="hand" title="Your cards">
            <p>Cards</p>
          </CollapsiblePanel>
          <ChatOrdersPanel
            gameId="game"
            view={makeView()}
            busy={false}
            readOnly={false}
            run={run}
            reloadCount={0}
            autoRefresh={false}
            editorComponent={FakeEditor}
          />
        </PanelStack>,
      )
    })

    const panelTabs = screen.getByRole('tablist', { name: 'Game panels' })
    expect(within(panelTabs).getByRole('tab', { name: 'Chat' })).toBeTruthy()
    await click(within(panelTabs).getByRole('tab', { name: 'Chat' }))

    await type('Chat message', 'draft surviving pop out')
    await click(filterChip('Private'))
    await type('Private log', 'unsaved private note')
    await click(filterChip('All'))

    await click(screen.getByRole('button', { name: 'Pop out' }))

    expect(within(panelTabs).queryByRole('tab', { name: 'Chat' })).toBeNull()
    const drawer = screen.getByRole('region', { name: 'Chat' })
    expect(drawer.hidden).toBe(false)
    expect(document.activeElement).toBe(drawer)
    expect((within(drawer).getByLabelText('Chat message') as HTMLTextAreaElement).value).toBe('draft surviving pop out')

    await click(within(drawer).getByRole('tab', { name: 'Private' }))
    expect((within(drawer).getByLabelText('Private log') as HTMLTextAreaElement).value).toBe('unsaved private note')

    await click(within(drawer).getByRole('button', { name: 'Dock' }))

    expect(within(panelTabs).getByRole('tab', { name: 'Chat' })).toBeTruthy()
    expect(document.querySelector('.chat-floating')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Pop out' }))
    expect((screen.getByLabelText('Private log') as HTMLTextAreaElement).value).toBe('unsaved private note')
    await click(filterChip('All'))
    expect((screen.getByLabelText('Chat message') as HTMLTextAreaElement).value).toBe('draft surviving pop out')
  })

  it('keeps the trade-deal turn being read across Pop out and Dock', async () => {
    stubViewport(false)
    await renderPanel(makeView())
    await click(filterChip('Trade deals'))
    await click(screen.getByRole('button', { name: 'Previous turn' }))
    expect(screen.getByText('Turn 3')).toBeTruthy()

    await click(screen.getByRole('button', { name: 'Pop out' }))
    expect(screen.getByText('Turn 3')).toBeTruthy()

    await click(screen.getByRole('button', { name: 'Dock' }))
    expect(screen.getByText('Turn 3')).toBeTruthy()

    // Clicking the chip already selected leaves the turn alone
    await click(filterChip('Trade deals'))
    expect(screen.getByText('Turn 3')).toBeTruthy()

    // Choosing another filter and coming back opens on the current turn
    await click(filterChip('All'))
    await click(filterChip('Trade deals'))
    expect(screen.getByText('Turn 4')).toBeTruthy()
  })

  it('re-observes the new scroll container after popping out and docking', async () => {
    const observed: Element[] = []
    const disconnected = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(target: Element): void {
          observed.push(target)
        }
        disconnect(): void {
          disconnected()
        }
        unobserve(): void {}
      },
    )
    stubViewport(false)
    await renderPanel(makeView())
    const dockedScroll = screen.getByRole('log', { name: 'Timeline' })
    expect(observed).toEqual([dockedScroll])

    await click(screen.getByRole('button', { name: 'Pop out' }))
    const floatingScroll = screen.getByRole('log', { name: 'Timeline' })
    expect(floatingScroll).not.toBe(dockedScroll)
    expect(disconnected).toHaveBeenCalledTimes(1)
    expect(observed.at(-1)).toBe(floatingScroll)

    await click(screen.getByRole('button', { name: 'Dock' }))
    const redockedScroll = screen.getByRole('log', { name: 'Timeline' })
    expect(disconnected).toHaveBeenCalledTimes(2)
    expect(observed.at(-1)).toBe(redockedScroll)
  })

  it('collapses with the minimize button or Escape, ignores Escape when handled or a modal/menu is open, and flips corner', async () => {
    stubViewport(false)
    saveDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, floatingChat: true })
    localStorage.setItem(CHAT_FLOATING_OPEN_KEY, '1')
    const { container } = await renderPanel(makeView())

    const wrapper = container.querySelector('.chat-floating') as HTMLElement
    const drawer = screen.getByRole('region', { name: 'Chat' })
    const launcher = container.querySelector('.chat-floating-launcher') as HTMLButtonElement
    expect(launcher).toBeTruthy()
    expect(wrapper.className).toContain('chat-floating-right')
    expect(drawer.hidden).toBe(false)
    expect(launcher.hidden).toBe(true)

    await click(screen.getByRole('button', { name: 'Move chat to left corner' }))
    expect(wrapper.className).toContain('chat-floating-left')
    expect(localStorage.getItem(CHAT_FLOATING_CORNER_KEY)).toBe('left')

    // Already-prevented Escape leaves floating chat open
    await act(async () => {
      const prevented = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
      prevented.preventDefault()
      window.dispatchEvent(prevented)
    })
    expect(drawer.hidden).toBe(false)

    // Escape while a modal dialog, site menu or Focus mode is open leaves floating chat open
    for (const marker of [{ role: 'dialog', ariaModal: 'true' }, { className: 'nav-sheet' }, { className: 'board-focus' }]) {
      const overlay = document.createElement('div')
      if (marker.role !== undefined) overlay.setAttribute('role', marker.role)
      if (marker.ariaModal !== undefined) overlay.setAttribute('aria-modal', marker.ariaModal)
      if (marker.className !== undefined) overlay.className = marker.className
      document.body.appendChild(overlay)
      try {
        await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }) })
        expect(drawer.hidden).toBe(false)
      } finally {
        overlay.remove()
      }
    }

    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }) })
    expect(drawer.hidden).toBe(true)
    expect(launcher.hidden).toBe(false)
    expect(document.activeElement).toBe(launcher)

    await click(launcher)
    expect(drawer.hidden).toBe(false)
    expect(document.activeElement).toBe(drawer)
    await click(screen.getByRole('button', { name: 'Collapse chat' }))
    expect(drawer.hidden).toBe(true)
    expect(document.activeElement).toBe(launcher)
  })

  it('shows unread count only for newly arrived chat messages from others while collapsed, and clears on expand', async () => {
    stubViewport(false)
    saveDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, floatingChat: true })
    localStorage.setItem(CHAT_FLOATING_OPEN_KEY, '0')
    chatPage.mockResolvedValueOnce(page([message('m1', { username: 'Bob' })], true))
    const rendered = await renderPanel(makeView())

    // Initial load never counts as unread
    expect(document.querySelector('.chat-floating-badge')).toBeNull()

    // A refresh adds a system row, an order, Alice's own message, and one chat message from Bob
    chatPage.mockResolvedValueOnce(
      page([
        message('m1', { username: 'Bob' }),
        message('m2', { username: 'Bob', kind: 'system' }),
        message('m3', { username: 'Bob', kind: 'order', turnNumber: 4, phase: 'CM' }),
        message('m4', { username: 'Alice' }),
        message('m5', { username: 'Bob' }),
      ]),
    )
    await act(async () => {
      rendered.rerender(
        <ChatOrdersPanel
          gameId="game"
          view={makeView()}
          busy={false}
          readOnly={false}
          run={run}
          reloadCount={1}
          autoRefresh={false}
          editorComponent={FakeEditor}
        />,
      )
    })
    expect(document.querySelector('.chat-floating-badge')?.textContent).toBe('1')
    expect(screen.getByRole('button', { name: 'Open chat (1 unread)' })).toBeTruthy()

    // Loading older messages does not bump unread
    chatPage.mockResolvedValueOnce(page([message('m0', { username: 'Bob' })], false))
    await click(screen.getByRole('button', { name: 'Load more', hidden: true }))
    expect(document.querySelector('.chat-floating-badge')?.textContent).toBe('1')

    // Expanding clears the badge
    await click(screen.getByRole('button', { name: 'Open chat (1 unread)' }))
    expect(document.querySelector('.chat-floating-badge')).toBeNull()
  })

  it('submits a message with Ctrl+Enter or Cmd+Enter, and ignores plain/Shift+Enter or busy state', async () => {
    const rendered = await renderPanel(makeView())
    await type('Chat message', 'hello shortcut')
    const box = screen.getByLabelText('Chat message')

    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', shiftKey: true }) })
    expect(sendChat).not.toHaveBeenCalled()

    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
    expect(sendChat).toHaveBeenCalledTimes(1)
    expect(sendChat).toHaveBeenLastCalledWith('game', 'hello shortcut')

    await type('Chat message', 'hello mac')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', metaKey: true }) })
    expect(sendChat).toHaveBeenCalledTimes(2)
    expect(sendChat).toHaveBeenLastCalledWith('game', 'hello mac')

    await act(async () => {
      rendered.rerender(
        <ChatOrdersPanel
          gameId="game"
          view={makeView()}
          busy={true}
          readOnly={false}
          run={run}
          reloadCount={0}
          autoRefresh={false}
          editorComponent={FakeEditor}
        />,
      )
    })
    await type('Chat message', 'blocked while busy')
    await act(async () => { fireEvent.keyDown(screen.getByLabelText('Chat message'), { key: 'Enter', ctrlKey: true }) })
    expect(sendChat).toHaveBeenCalledTimes(2)
  })

  it('sends with plain Enter in the floating chat, and keeps Shift+Enter for a new line', async () => {
    await renderPanel(makeView())
    await click(screen.getByRole('button', { name: 'Pop out' }))
    await type('Chat message', 'from the popup')
    const box = screen.getByLabelText('Chat message')

    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', shiftKey: true }) })
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 }) })
    await act(async () => { fireEvent.keyDown(screen.getByRole('button', { name: 'Send' }), { key: 'Enter' }) })
    expect(sendChat).not.toHaveBeenCalled()

    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(sendChat).toHaveBeenCalledExactlyOnceWith('game', 'from the popup')
  })

  it('keeps Return as a new line on a touch device, where there is no Shift+Enter', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }))
    await renderPanel(makeView())
    await click(screen.getByRole('button', { name: 'Pop out' }))
    await type('Chat message', 'first line')
    const box = screen.getByLabelText('Chat message')

    let kept = false
    await act(async () => { kept = fireEvent.keyDown(box, { key: 'Enter' }) })
    // Not prevented, so the box breaks the line itself
    expect(kept).toBe(true)
    expect(sendChat).not.toHaveBeenCalled()

    await click(screen.getByRole('button', { name: 'Send' }))
    expect(sendChat).toHaveBeenCalledExactlyOnceWith('game', 'first line')
  })

  it('clears the box after an Enter that beats the editor\'s own report of the typing', async () => {
    const values: string[] = []
    const LateEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(function LateEditor(props, ref) {
      useImperativeHandle(ref, () => ({ getMarkdown: () => 'not reported yet' }))
      values.push(props.value)
      return <textarea aria-label={props.ariaLabel} readOnly />
    })
    await act(async () => {
      render(
        <ChatOrdersPanel
          gameId="game"
          view={makeView()}
          busy={false}
          readOnly={false}
          run={run}
          reloadCount={0}
          autoRefresh={false}
          editorComponent={LateEditor}
        />,
      )
    })
    await click(screen.getByRole('button', { name: 'Pop out' }))
    await act(async () => { fireEvent.keyDown(screen.getByLabelText('Chat message'), { key: 'Enter' }) })
    expect(sendChat).toHaveBeenCalledExactlyOnceWith('game', 'not reported yet')
    expect(values).toContain('not reported yet')
    expect(values.at(-1)).toBe('')
  })

  it('gives the box its focus back after a send from the keyboard, and not after the Send button', async () => {
    const rendered = await renderPanel(makeView())
    await click(screen.getByRole('button', { name: 'Pop out' }))
    const box = (): HTMLElement => screen.getByLabelText('Chat message')
    const sendAndLoseFocus = async (press: () => void): Promise<void> => {
      await type('Chat message', 'next')
      box().focus()
      await act(async () => press())
      // What a browser does when the box turns read-only
      box().blur()
      for (const busy of [true, false]) {
        await act(async () => {
          rendered.rerender(
            <ChatOrdersPanel gameId="game" view={makeView()} busy={busy} readOnly={false} run={run} reloadCount={0} autoRefresh={false} editorComponent={FakeEditor} />,
          )
        })
      }
    }

    await sendAndLoseFocus(() => fireEvent.keyDown(box(), { key: 'Enter' }))
    expect(document.activeElement).toBe(box())

    await sendAndLoseFocus(() => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    expect(document.activeElement).not.toBe(box())
  })

  it('keeps floating chat behind Focus mode and modals, with dvh fallback, route-bar clearance, safe-area insets, and coarse targets after mobile rules', () => {
    const css = readFileSync('src/views/FloatingChat.css', 'utf8')
    expect(css).toContain('body:has(.board-focus, .ds-backdrop, .reference-backdrop) .chat-floating')
    expect(css).toContain('z-index: 15;')
    expect(css).toContain('body:has(.route-bar) .chat-floating')
    expect(css).toContain('@supports (height: 100dvh)')
    const phoneIndex = css.indexOf('@media (max-width: 700px)')
    const landscapeIndex = css.indexOf('@media (max-height: 500px) and (orientation: landscape)')
    const coarseIndex = css.indexOf('@media (pointer: coarse)')
    expect(phoneIndex).toBeGreaterThan(-1)
    expect(landscapeIndex).toBeGreaterThan(phoneIndex)
    // Coarse pointer 44px touch targets must follow both mobile blocks so they are never shrunk.
    expect(coarseIndex).toBeGreaterThan(landscapeIndex)
    const phoneBlock = css.slice(phoneIndex, landscapeIndex)
    const landscapeBlock = css.slice(landscapeIndex, coarseIndex)
    const coarseBlock = css.slice(coarseIndex)
    expect(phoneBlock).toContain('env(safe-area-inset-left, 0px)')
    expect(phoneBlock).toContain('env(safe-area-inset-right, 0px)')
    expect(phoneBlock).toContain('env(safe-area-inset-bottom, 0px)')
    expect(phoneBlock).toContain('.chat-floating:has(.panel.chat-floating-drawer:not([hidden]))')
    expect(landscapeBlock).toContain('env(safe-area-inset-left, 0px)')
    expect(landscapeBlock).toContain('env(safe-area-inset-right, 0px)')
    expect(landscapeBlock).toContain('overflow-y: auto')
    // Both sheets stand on the route bar, after their own `bottom: 0`, so Move and Cancel stay visible
    const routeRules = css.slice(css.indexOf('@media (max-width: 700px), (max-height: 500px)'), coarseIndex)
    expect(css.indexOf('@media (max-width: 700px), (max-height: 500px)')).toBeGreaterThan(landscapeIndex)
    expect(routeRules).toContain('body:has(.route-bar) .chat-floating:has(.panel.chat-floating-drawer:not([hidden]))')
    expect(routeRules).toContain('bottom: var(--route-bar-height, 10rem)')
    expect(routeRules).toContain('100dvh - var(--route-bar-height, 10rem)')
    expect(routeRules).toContain('overflow-y: auto')
    expect(routeRules).toContain('padding-bottom: 0.55rem')
    // The collapsed pill stands on the measured bar too, not on a fixed 10rem
    expect(css).toContain('bottom: calc(var(--route-bar-height, calc(10rem + env(safe-area-inset-bottom, 0px))) + 0.5rem)')
    expect(coarseBlock).toContain('.chat-floating-launcher')
    expect(coarseBlock).toContain('min-height: 2.75rem')
  })
})
