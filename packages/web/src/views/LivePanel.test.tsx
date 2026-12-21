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

const handlers = () => ({ onReady: vi.fn(), onExpired: vi.fn(), onAnswer: vi.fn() })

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
    render(<LivePanel view={view({ readyCheck })} signedIn busy={false} {...calls} />)
    expect(screen.getByRole('timer').textContent).toContain('60 seconds left')
    fireEvent.click(screen.getByRole('button', { name: 'I am ready' }))
    expect(calls.onReady).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(61_000) })
    expect(screen.getByRole('timer').textContent).toBe('Time is up.')
    expect(screen.queryByRole('button', { name: 'I am ready' })).toBeNull()
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(calls.onExpired.mock.calls.length).toBeGreaterThan(1)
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
})
