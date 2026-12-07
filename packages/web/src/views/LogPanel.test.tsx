// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getCancelPick, startCancelPick, stopCancelPick } from '../lib/cancelPick.js'
import { startDefectionPick, stopDefectionPick } from '../lib/defectionPick.js'
import { api } from '../lib/api.js'
import type { LogEntryDto, PlayerView } from '../lib/api.js'
import { clearToasts } from '../lib/toasts.js'
import { ToastRegion } from './ToastRegion.js'
import { LogPanel } from './LogPanel.js'

beforeEach(() => localStorage.setItem('civ.panel.log', 'true'))
afterEach(() => {
  restoreScroll()
  stopCancelPick()
  clearToasts()
  cleanup()
  localStorage.removeItem('civ.panel.log')
  vi.restoreAllMocks()
})

const originalScroll = Element.prototype.scrollIntoView
const stubScroll = (fn: () => void): void => { Element.prototype.scrollIntoView = fn }
const restoreScroll = (): void => { Element.prototype.scrollIntoView = originalScroll }

const entry = (id: string, message: string, extra: Partial<LogEntryDto> = {}): LogEntryDto => ({
  id,
  username: 'Alice',
  logType: null,
  message,
  hasUndo: false,
  ...extra,
})

const run = async (action: () => Promise<PlayerView | unknown>): Promise<void> => {
  await action()
}

function renderLog(publicLog: readonly LogEntryDto[], privateLog: readonly LogEntryDto[] = []) {
  vi.spyOn(api, 'publicLog').mockResolvedValue([...publicLog])
  vi.spyOn(api, 'privateLog').mockResolvedValue([...privateLog])
  vi.spyOn(api, 'pendingUndos').mockResolvedValue([])
  return render(<LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} />)
}

describe('LogPanel undo on the public tab', () => {
  it('offers Ask for undo on a public line the server marks canUndo, and asks through the existing vote', async () => {
    const ask = vi.spyOn(api, 'initiateUndo').mockResolvedValue({} as PlayerView)
    renderLog([
      entry('line-1', 'Alice used Chivalry: spent 1 Incense and gained 5 culture', {
        assistedActionId: 'req-1',
        canUndo: true,
      }),
    ])

    fireEvent.click(await screen.findByRole('button', { name: 'Ask for undo' }))

    await waitFor(() => expect(ask).toHaveBeenCalledWith('game-1', 'line-1'))
  })

  it('offers no button on public lines the server did not mark, or that are already undone', async () => {
    renderLog([
      entry('line-1', 'Alice drew a card'),
      entry('line-2', "Alice's Chivalry was undone", { assistedActionId: 'req-1', canUndo: false }),
    ])

    await screen.findByText('Alice drew a card')

    expect(screen.queryByRole('button', { name: 'Ask for undo' })).toBeNull()
  })

  it('keeps the private tab as it was: the button there still follows canUndo', async () => {
    renderLog([], [entry('private-1', 'Alice drew Pottery', { canUndo: true })])

    fireEvent.click(screen.getByRole('button', { name: 'Private' }))

    expect(await screen.findByRole('button', { name: 'Ask for undo' })).toBeTruthy()
  })

  it('disables the button while another write runs', async () => {
    vi.spyOn(api, 'publicLog').mockResolvedValue([
      entry('line-1', 'Alice used Chivalry', { assistedActionId: 'req-1', canUndo: true }),
    ])
    vi.spyOn(api, 'privateLog').mockResolvedValue([])
    vi.spyOn(api, 'pendingUndos').mockResolvedValue([])
    render(<LogPanel gameId="game-1" busy={true} run={run} reloadCount={0} />)

    const button = (await screen.findByRole('button', { name: 'Ask for undo' })) as HTMLButtonElement

    expect(button.disabled).toBe(true)
  })
})

const cardsView = (cards: readonly { itemId: string; name: string; targets: readonly { logId: string; text: string; blocked: string | null }[] }[]) =>
  ({ id: 'game-1', rev: 12, you: { playerId: 'a' }, cancellations: { responseCards: cards } }) as unknown as PlayerView
const twainView = (targets: readonly { logId: string; text: string; blocked: string | null }[]) =>
  cardsView([{ itemId: 'twain', name: 'Mark Twain', targets }])

describe('LogPanel cancel mode', () => {
  const lines = [entry('a', 'Bob devoted a city'), entry('b', 'Bob drew a card'), entry('c', 'Bob built a wall')]
  const targets = [
    { logId: 'a', text: 'Bob devoted a city', blocked: null },
    { logId: 'c', text: 'Bob built a wall', blocked: 'Your own action' },
  ]

  function renderMode(view: PlayerView) {
    vi.spyOn(api, 'publicLog').mockResolvedValue([...lines])
    vi.spyOn(api, 'privateLog').mockResolvedValue([])
    vi.spyOn(api, 'pendingUndos').mockResolvedValue([])
    return render(<LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} view={view} />)
  }

  it('offers no Cancel button until a cancellation card started the mode', async () => {
    renderMode(twainView(targets))
    await screen.findByText('Bob devoted a city')
    expect(screen.queryByRole('button', { name: /^Cancel/ })).toBeNull()
  })

  it('puts a red Cancel button only on actions the card can cancel, and cancels at once from it', async () => {
    const send = vi.spyOn(api, 'cancellation').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderMode(twainView(targets))
    await screen.findByText('Bob devoted a city')
    act(() => startCancelPick({ itemId: 'twain', name: 'Mark Twain' }))
    expect(screen.getByText(/Cancel with Mark Twain/)).toBeTruthy()
    const buttons = screen.getAllByRole('button', { name: /^Cancel:/ })
    expect(buttons).toHaveLength(1)
    expect(buttons[0]?.className).toContain('danger')
    fireEvent.click(buttons[0] as HTMLElement)
    await waitFor(() => expect(send).toHaveBeenCalledWith(
      'game-1', { logId: 'a', itemId: 'twain' }, 12, expect.any(String),
    ))
    // One action, one cancellation: the mode is over
    expect(getCancelPick()).toBeNull()
  })

  it('brings the player to the public tab when the mode starts, so the Cancel buttons are there', async () => {
    renderMode(twainView(targets))
    await screen.findByText('Bob devoted a city')
    fireEvent.click(screen.getByRole('button', { name: 'Private' }))
    expect((screen.getByRole('button', { name: 'Public' }) as HTMLButtonElement).disabled).toBe(false)
    act(() => startCancelPick({ itemId: 'twain', name: 'Mark Twain' }))
    expect((screen.getByRole('button', { name: 'Public' }) as HTMLButtonElement).disabled).toBe(true)
    expect(await screen.findByText('Bob devoted a city')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^Cancel:/ })).toHaveLength(1)
  })

  it('cancels with a tech: the Cancel button sends the tech and the chosen Spy, not a card', async () => {
    const send = vi.spyOn(api, 'cancellation').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const spy = { resource: 'Spy', kind: 'hut', id: 'spy-1' } as const
    renderMode(({ id: 'game-1', rev: 12, you: { playerId: 'a' }, cancellations: { responseCards: [], techCancels: [{ tech: 'Writing', targets }] } }) as unknown as PlayerView)
    await screen.findByText('Bob devoted a city')
    act(() => startCancelPick({ name: 'Writing', tech: 'Writing', payment: spy }))
    expect(screen.getByText(/Cancel with Writing/)).toBeTruthy()
    const buttons = screen.getAllByRole('button', { name: /^Cancel:/ })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0] as HTMLElement)
    await waitFor(() => expect(send).toHaveBeenCalledWith(
      'game-1', { logId: 'a', tech: 'Writing', payment: spy }, 12, expect.any(String),
    ))
    expect(getCancelPick()).toBeNull()
  })

  it('ends the tech mode when the tech can no longer be used (used this turn, or no Spy left)', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderMode(({ id: 'game-1', rev: 12, you: { playerId: 'a' }, cancellations: { responseCards: [], techCancels: [] } }) as unknown as PlayerView)
    await screen.findByText('Bob devoted a city')
    act(() => startCancelPick({ name: 'Writing', tech: 'Writing', payment: { resource: 'Spy', kind: 'hut', id: 'spy-1' } }))
    await waitFor(() => expect(getCancelPick()).toBeNull())
  })

  it('does nothing when the player declines the confirmation', async () => {
    const send = vi.spyOn(api, 'cancellation').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderMode(twainView(targets))
    await screen.findByText('Bob devoted a city')
    act(() => startCancelPick({ itemId: 'twain', name: 'Mark Twain' }))
    fireEvent.click(screen.getByRole('button', { name: /^Cancel:/ }))
    expect(send).not.toHaveBeenCalled()
    expect(getCancelPick()).not.toBeNull()
  })

  it('stops the mode with Stop, and when the card is gone', async () => {
    const { rerender } = renderMode(twainView(targets))
    await screen.findByText('Bob devoted a city')
    act(() => startCancelPick({ itemId: 'twain', name: 'Mark Twain' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(getCancelPick()).toBeNull()
    act(() => startCancelPick({ itemId: 'twain', name: 'Mark Twain' }))
    rerender(<LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} view={cardsView([])} />)
    await waitFor(() => expect(getCancelPick()).toBeNull())
    expect(screen.queryByRole('button', { name: /^Cancel:/ })).toBeNull()
  })

  it('puts a Protect button for King straight on the cancellation line, without a mode', async () => {
    const send = vi.spyOn(api, 'cancellation').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderMode(cardsView([{ itemId: 'king', name: 'Dr. Martin Luther King', targets: [{ logId: 'c', text: 'Bob built a wall', blocked: null }] }]))
    await screen.findByText('Bob devoted a city')
    expect(screen.getAllByRole('button', { name: /^Protect with King:/ })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Protect with King: Bob built a wall' }))
    await waitFor(() => expect(send).toHaveBeenCalledWith(
      'game-1', { logId: 'c', itemId: 'king' }, 12, expect.any(String),
    ))
  })
})

describe('LogPanel undo vote', () => {
  const waiting = [{ id: 'u1', username: 'Bob', message: 'Bob built a wall', votesRequired: 2, votesCast: 1 }]

  it('reminds once per page load, with a link that scrolls to the vote', async () => {
    vi.spyOn(api, 'publicLog').mockResolvedValue([])
    vi.spyOn(api, 'privateLog').mockResolvedValue([])
    vi.spyOn(api, 'pendingUndos').mockResolvedValue(waiting)
    const scroll = vi.fn()
    stubScroll(scroll)
    const { rerender } = render(<><ToastRegion /><LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} /></>)
    expect(await screen.findByText('An undo is waiting for your vote.')).toBeTruthy()
    rerender(<><ToastRegion /><LogPanel gameId="game-1" busy={false} run={run} reloadCount={1} /></>)
    await waitFor(() => expect(api.pendingUndos).toHaveBeenCalledTimes(2))
    expect(screen.getAllByText('An undo is waiting for your vote.')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Go to vote' }))
    expect(scroll).toHaveBeenCalled()
    expect(screen.queryByText('An undo is waiting for your vote.')).toBeNull()
  })

  it('does not remind a spectator, who cannot vote', async () => {
    vi.spyOn(api, 'publicLog').mockResolvedValue([])
    vi.spyOn(api, 'privateLog').mockResolvedValue([])
    const pending = vi.spyOn(api, 'pendingUndos').mockResolvedValue(waiting)
    const spectator = { id: 'game-1', rev: 1, you: null } as unknown as PlayerView
    render(<><ToastRegion /><LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} view={spectator} /></>)
    await waitFor(() => expect(pending).toHaveBeenCalled())
    await screen.findByRole('button', { name: 'Yes' })
    expect(screen.queryByText('An undo is waiting for your vote.')).toBeNull()
  })

  it('does not remind when nothing waits, and colours the vote green when something does', async () => {
    vi.spyOn(api, 'publicLog').mockResolvedValue([])
    vi.spyOn(api, 'privateLog').mockResolvedValue([])
    const pending = vi.spyOn(api, 'pendingUndos').mockResolvedValue([])
    const { rerender } = render(<><ToastRegion /><LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} /></>)
    await waitFor(() => expect(pending).toHaveBeenCalled())
    expect(screen.queryByText(/waiting for your vote\./)).toBeNull()
    pending.mockResolvedValue(waiting)
    rerender(<><ToastRegion /><LogPanel gameId="game-1" busy={false} run={run} reloadCount={1} /></>)
    const yes = await screen.findByRole('button', { name: 'Yes' })
    expect(yes.className).toContain('success')
    expect(yes.closest('ul')?.className).toContain('vote-needed')
  })
})

describe('LogPanel Defection mode', () => {
  const lines = [entry('a', 'Bob moved Red army B7 → B6 → B5 (2 squares)'), entry('b', 'Bob drew a card')]
  const square = (label: string, column: number, inRange: boolean, distance: number) => ({ column, row: 6, label, inRange, distance })
  const move = {
    logId: 'a',
    text: lines[0]?.message ?? '',
    ownerId: 'bob',
    ownerName: 'Bob',
    pieceIds: ['army-1'],
    figures: ['Red army'],
    squares: [square('B7', 1, true, 2), square('B6', 1, true, 4), square('B5', 1, false, 5)],
  }
  const card = (extra: Record<string, unknown> = {}) => ({
    itemId: 'defection-1',
    name: 'Defection',
    status: 'ready',
    unitedNations: [],
    defection: { range: 4, kills: 1, moves: [move] },
    ...extra,
  })
  const viewWith = (playableCards: readonly unknown[]) =>
    ({ rev: 7, you: { playableCards } }) as unknown as PlayerView

  function renderMode(view: PlayerView) {
    vi.spyOn(api, 'publicLog').mockResolvedValue([...lines])
    vi.spyOn(api, 'privateLog').mockResolvedValue([])
    vi.spyOn(api, 'pendingUndos').mockResolvedValue([])
    return render(<LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} view={view} />)
  }
  afterEach(() => stopDefectionPick())

  it('offers Strike only on the moves the card lists, once the mode has started', async () => {
    renderMode(viewWith([card()]))
    await screen.findByText(/Bob moved Red army/)
    expect(screen.queryByRole('button', { name: /^Strike/ })).toBeNull()
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    expect(screen.getByText(/within 4 squares of one of your figures or cities/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^Strike:/ })).toHaveLength(1)
  })

  it('opens the squares of the route, start included, and disables the ones out of range', async () => {
    renderMode(viewWith([card()]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
    expect((screen.getByRole('button', { name: 'Strike on B7 (start)' }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: 'Strike on B6' }) as HTMLButtonElement).disabled).toBe(false)
    const far = screen.getByRole('button', { name: 'Strike on B5' }) as HTMLButtonElement
    expect(far.disabled).toBe(true)
    expect(far.title).toContain('5 squares from your nearest figure or city')
  })

  it('plays the card on the chosen square, naming the owner of the figure, and ends the mode', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderMode(viewWith([card()]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Strike on B6' }))
    expect(confirm.mock.calls[0]?.[0]).toContain('Play Defection on B6')
    await waitFor(() => expect(send).toHaveBeenCalledWith(
      'game-1', 'playCard', expect.any(String), 7,
      { itemId: 'defection-1', targets: ['bob'], defection: { logId: 'a', column: 1, row: 6 } },
    ))
    expect(screen.queryByText(/choose a move of another player below/)).toBeNull()
  })

  it('asks about the United Nations and sends the owner\'s consent', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderMode(viewWith([card({ unitedNations: ['bob'] })]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Strike on B7 (start)' }))
    expect(confirm.mock.calls[0]?.[0]).toContain('owns the United Nations')
    await waitFor(() => expect(send).toHaveBeenCalledWith(
      'game-1', 'playCard', expect.any(String), 7,
      expect.objectContaining({ consents: ['bob'] }),
    ))
  })

  it('sends nothing when the player declines, and keeps the mode', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderMode(viewWith([card()]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Strike on B6' }))
    expect(send).not.toHaveBeenCalled()
    expect(screen.getByText(/choose a move of another player below/)).toBeTruthy()
  })

  it('ends the mode when the card is gone or no move is left, and with Stop', async () => {
    const { rerender } = renderMode(viewWith([card()]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    expect(screen.getByText(/choose a move of another player below/)).toBeTruthy()
    rerender(<LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} view={viewWith([])} />)
    await waitFor(() => expect(screen.queryByText(/choose a move of another player below/)).toBeNull())
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    rerender(<LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} view={viewWith([card()])} />)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(screen.queryByText(/choose a move of another player below/)).toBeNull()
  })
  it('sends a new request id for the same strike once the revision has moved on, but keeps it for a retry', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { rerender } = renderMode(viewWith([card()]))
    await screen.findByText(/Bob moved Red army/)
    const strikeB6 = (): void => {
      act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
      fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
      fireEvent.click(screen.getByRole('button', { name: 'Strike on B6' }))
    }
    strikeB6()
    strikeB6()
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1]?.[2]).toBe(send.mock.calls[0]?.[2])
    // The card was undone: a later revision, the same strike
    rerender(<LogPanel gameId="game-1" busy={false} run={run} reloadCount={0} view={{ ...viewWith([card()]), rev: 9 } as PlayerView} />)
    strikeB6()
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    expect(send.mock.calls[2]?.[2]).not.toBe(send.mock.calls[0]?.[2])
  })
  it('asks which figure of a group move is killed, and sends the ones chosen', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const group = { ...move, pieceIds: ['army-1', 'scout-1', 'army-2'], figures: ['Red army', 'Red scout', 'Red army'] }
    renderMode(viewWith([card({ defection: { range: 4, kills: 1, moves: [group] } })]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
    expect(screen.getByText('Which figure is killed?')).toBeTruthy()
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.map((box) => box.checked)).toEqual([true, false, false])
    fireEvent.click(boxes[1] as HTMLElement)
    expect((screen.getAllByRole('checkbox') as HTMLInputElement[]).map((box) => box.checked)).toEqual([false, true, false])
    fireEvent.click(screen.getByRole('button', { name: 'Strike on B6' }))
    expect(confirm.mock.calls[0]?.[0]).toContain("Bob's Red scout will be taken off the board")
    await waitFor(() => expect(send).toHaveBeenCalledWith(
      'game-1', 'playCard', expect.any(String), 7,
      { itemId: 'defection-1', targets: ['bob'], defection: { logId: 'a', column: 1, row: 6, pieceIds: ['scout-1'] } },
    ))
  })

  it('lets Mass Defection pick two of three, and never more', async () => {
    const group = { ...move, pieceIds: ['a1', 'a2', 'a3'], figures: ['Red army', 'Red scout', 'Red army'] }
    renderMode(viewWith([card({ name: 'Mass Defection', defection: { range: 6, kills: 2, moves: [group] } })]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Mass Defection' }))
    fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
    expect(screen.getByText('Which figures are killed (up to 2)?')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('checkbox')[2] as HTMLElement)
    expect((screen.getAllByRole('checkbox') as HTMLInputElement[]).map((box) => box.checked)).toEqual([false, true, true])
  })

  it('lets the player untick the last figure, and then offers no square until one is ticked', async () => {
    const group = { ...move, pieceIds: ['army-1', 'scout-1'], figures: ['Red army', 'Red scout'] }
    renderMode(viewWith([card({ defection: { range: 4, kills: 1, moves: [group] } })]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
    fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement)
    expect((screen.getAllByRole('checkbox') as HTMLInputElement[]).map((box) => box.checked)).toEqual([false, false])
    expect((screen.getByRole('button', { name: 'Strike on B6' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getAllByRole('checkbox')[1] as HTMLElement)
    expect((screen.getByRole('button', { name: 'Strike on B6' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('asks nothing about figures when the move holds no more than the card kills', async () => {
    renderMode(viewWith([card()]))
    await screen.findByText(/Bob moved Red army/)
    act(() => startDefectionPick({ itemId: 'defection-1', name: 'Defection' }))
    fireEvent.click(screen.getByRole('button', { name: /^Strike:/ }))
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
