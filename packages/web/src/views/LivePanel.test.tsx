// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PlayerView } from '@civ/engine'

import { LivePanel } from './LivePanel.js'

const NOW = '2026-12-21T12:00:00.000Z'

const view = (over: Record<string, unknown>): PlayerView & { serverNow?: string } =>
  ({
    live: true, started: false, active: true, numOfPlayers: 2, readyCheck: null, endVote: null, serverNow: NOW,
    you: { username: 'anna' }, opponents: [{ username: 'bo' }], ...over,
  }) as unknown as PlayerView & { serverNow?: string }

const handlers = () => ({ skewMs: 0, onReady: vi.fn(), onExpired: vi.fn(), onAnswer: vi.fn(), onKick: vi.fn(), onKickExpired: vi.fn() })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('LivePanel (issue #473)', () => {
  it('shows nothing for a turn-based game', () => {
    const { container } = render(<LivePanel view={view({ live: undefined })} signedIn busy={false} {...handlers()} />)
    expect(container.textContent).toBe('')
  })

  it('counts down by the server clock and keeps asking to expire', () => {
    // The device is an hour ahead: the countdown must not care
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-21T13:00:00.000Z'))
    const calls = handlers()
    const readyCheck = { deadline: '2026-12-21T12:01:00.000Z', ready: ['bo'] }
    render(<LivePanel view={view({ readyCheck })} signedIn busy={false} {...calls} skewMs={-3_600_000} />)
    expect(screen.getByRole('timer').textContent).toContain('60 seconds left')
    fireEvent.click(screen.getByRole('button', { name: 'I am ready' }))
    expect(calls.onReady).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(61_000) })
    expect(screen.getByRole('timer').textContent).toBe('Time is up.')
    expect(screen.queryByRole('button', { name: 'I am ready' })).toBeNull()
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(calls.onExpired.mock.calls.length).toBeGreaterThan(1)
  })

  it('counts from the measured difference in clocks, however old the view is when it is shown', () => {
    // Back from a replay three minutes after the last change: the view still says when it was sent
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-21T12:03:00.000Z'))
    const running = { bankSeconds: 3600, incrementSeconds: 60, leftMs: { anna: 600_000, bo: 600_000 }, running: 'bo', since: NOW }
    render(<LivePanel view={view({ started: true, clock: running })} signedIn busy={false} {...handlers()} />)
    expect(screen.getByLabelText('Clocks').textContent).toContain('bo7:00')
  })

  it('asks a player who has not agreed, and lets one who has call it off', () => {
    const calls = handlers()
    const endVote = { proposedBy: 'bo', winner: 'bo', agreed: ['bo'] }
    const { rerender } = render(<LivePanel view={view({ started: true, endVote })} signedIn busy={false} {...calls} />)
    expect(screen.getByText('bo is named as the winner.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Agree to end' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep playing' }))
    expect(calls.onAnswer.mock.calls).toEqual([[true], [false]])
    rerender(<LivePanel view={view({ started: true, endVote: { ...endVote, agreed: ['bo', 'anna'] } })} signedIn busy={false} {...calls} />)
    expect(screen.queryByRole('button', { name: 'Agree to end' })).toBeNull()
  })

  const clock = (leftMs: Record<string, number>, running: string) =>
    ({ bankSeconds: 3600, incrementSeconds: 60, leftMs, running, since: NOW })

  it('counts the running clock down and offers a kick once it is out', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
    const calls = handlers()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<LivePanel view={view({ started: true, clock: clock({ anna: 90_000, bo: 2_000 }, 'bo') })} signedIn busy={false} {...calls} />)
    expect(screen.getByLabelText('Clocks').textContent).toContain('anna1:30bo0:02')
    expect(screen.queryByRole('button', { name: 'Kick bo' })).toBeNull()
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(screen.getByLabelText('Clocks').textContent).toContain('anna1:30bo-0:03')
    fireEvent.click(screen.getByRole('button', { name: 'Kick bo' }))
    expect(calls.onKick).toHaveBeenCalledTimes(1)
    confirm.mockRestore()
  })

  it('warns the player being kicked, and asks the server to finish an expired countdown', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
    const calls = handlers()
    const kick = { target: 'anna', by: 'bo', deadline: '2026-12-21T12:00:30.000Z' }
    render(<LivePanel view={view({ started: true, kick, clock: clock({ anna: -1_000, bo: 9_000 }, 'anna') })} signedIn busy={false} {...calls} />)
    expect(screen.getByRole('alert').textContent).toContain('bo is kicking you')
    expect(screen.queryByRole('button', { name: /^Kick / })).toBeNull()
    act(() => { vi.advanceTimersByTime(31_000) })
    expect(calls.onKickExpired).toHaveBeenCalled()
  })

  it('says how a lost game ended', () => {
    const forfeit = { reason: 'left', username: 'bo' }
    render(<LivePanel view={view({ active: false, started: true, forfeit })} signedIn busy={false} {...handlers()} />)
    expect(screen.getByLabelText('How the game ended').textContent).toBe('bo left the game. Everybody else won.')
  })
})
