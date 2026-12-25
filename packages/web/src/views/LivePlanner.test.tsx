// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api, ApiError, storeToken } from '../lib/api.js'
import type { LivePlan, PlayerDto } from '../lib/api.js'
import { LandingView } from './LandingView.js'
import { LivePlanner } from './LivePlanner.js'
import { makeClock } from './PlayTimePicker.js'

vi.mock('./HighscoreView.js', () => ({ HighscoreView: () => null }))
vi.mock('./LobbyChat.js', () => ({ LobbyChat: () => null }))

const now = Date.UTC(2026, 11, 25, 9)
vi.mock('../lib/serverClock.js', () => ({ serverNow: () => now }))
const start = now + 86_400_000
const end = start + 14_400_000
const reply = { id: 'r', username: 'North', start: start + 3_600_000, end }
const plan: LivePlan = { id: 'p', host: 'Anna', start, end, mine: true, replies: [reply], booking: null }
const player: PlayerDto = { id: 'a', username: 'Anna', email: null, role: 'user', disabled: false }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

function show(row: LivePlan) {
  vi.spyOn(api, 'livePlans').mockResolvedValue([row])
  const change = vi.spyOn(api, 'changeLivePlan').mockResolvedValue(undefined)
  render(<LivePlanner onInvite={vi.fn()} onShowTables={vi.fn()} />)
  return change
}

describe('Live planner', () => {
  it('offers a three-hour subset of a four-hour window and preserves instants when changing zones', async () => {
    const change = show({ ...plan, mine: false, replies: [] })
    await screen.findByText('I can play')
    fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'Europe/Moscow' } })
    expect(screen.getByText(/12:00–16:00/)).toBeTruthy()
    fireEvent.click(screen.getByText('I can play'))
    fireEvent.change(screen.getByLabelText('From'), { target: { value: String(reply.start) } })
    fireEvent.click(screen.getByText('Send reply'))
    await waitFor(() => expect(change).toHaveBeenCalledWith('p', { action: 'reply', start: reply.start, end }))
  })

  it.each([401, 403])('drops private replies on a %i refresh', async (status) => {
    const onUnauthorized = vi.fn()
    const rows = vi.spyOn(api, 'livePlans').mockResolvedValue([plan])
    render(<LivePlanner onInvite={vi.fn()} onShowTables={vi.fn()} onUnauthorized={onUnauthorized} />)
    await screen.findByText('North')
    rows.mockRejectedValue(new ApiError(status, 'AUTH', 'Access lost'))
    fireEvent(document, new Event('visibilitychange'))
    await screen.findByText('Access lost')
    expect(screen.queryByText('North')).toBeNull()
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('hides a live schedule when the account changes in a different tab', async () => {
    vi.spyOn(api, 'publicGames').mockResolvedValue([])
    vi.spyOn(api, 'lobbyChat').mockResolvedValue([])
    vi.spyOn(api, 'reputation').mockResolvedValue({})
    vi.spyOn(api, 'livePlans').mockResolvedValue([plan])
    window.history.replaceState(null, '', '/live#plan')
    render(<LandingView mode="live" player={player} onOpenGame={vi.fn()} onSignIn={vi.fn()} />)
    await screen.findByText('North')
    try {
      storeToken('different-test-session')
      fireEvent(window, new Event('storage'))
      expect(screen.queryByText('North')).toBeNull()
      expect(screen.getByText('Reload Live games')).toBeTruthy()
    } finally {
      storeToken(null)
    }
  })

  it('requires a separate confirmation of a specific reply', async () => {
    const change = show(plan)
    fireEvent.click(await screen.findByText('Choose'))
    expect(change).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Confirm game'))
    await waitFor(() => expect(change).toHaveBeenCalledWith('p', { action: 'confirm', replyId: 'r' }))
  })

  it('posts the selected time and distinguishes both occurrences of a repeated hour', async () => {
    const clock = makeClock('America/New_York')
    const first = Date.UTC(2026, 10, 1, 5, 30)
    expect(clock.range({ start: first, end: first + 3_600_000 })).toBe('01:30 GMT-4–01:30 GMT-5')
    const add = vi.spyOn(api, 'addLivePlan').mockResolvedValue({ id: 'new' })
    show(plan)
    fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'Europe/Moscow' } })
    fireEvent.click(screen.getByText('+ Add my time'))
    fireEvent.click(screen.getByText('Post time'))
    await waitFor(() => expect(add).toHaveBeenCalledWith({ start, end }))
  })

  it('offers a private duel with the confirmed opponent only near the start and waits for Create', async () => {
    vi.spyOn(api, 'publicGames').mockResolvedValue([])
    vi.spyOn(api, 'lobbyChat').mockResolvedValue([])
    vi.spyOn(api, 'reputation').mockResolvedValue({})
    const create = vi.spyOn(api, 'createGame').mockRejectedValue(new Error('test'))
    const plans = vi.spyOn(api, 'livePlans').mockResolvedValue([{ ...plan, booking: reply, replies: [] }])
    const props = { player, onOpenGame: vi.fn(), onSignIn: vi.fn() }
    const turn = render(<LandingView {...props} />)
    expect(screen.queryByText('Plan a game')).toBeNull()
    turn.unmount()
    window.history.replaceState(null, '', '/live#plan')
    const lobby = render(<LandingView {...props} mode="live" />)
    await screen.findByText(/Confirmed/)
    expect(screen.queryByText('Set up private table')).toBeNull()
    fireEvent.click(screen.getByText('Active games'))
    plans.mockResolvedValue([{ ...plan, booking: { ...reply, start: now + 900_000 }, replies: [] }])
    fireEvent.click(screen.getByText('Plan a game'))
    fireEvent.click(await screen.findByText('Set up private table'))
    expect(create).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Create'))
    expect(create).toHaveBeenCalledWith('', 2, 'Green', ['North'], undefined, null, true, expect.any(Object))
    await screen.findByText('test')
    plans.mockResolvedValue([])
    lobby.rerender(<LandingView {...props} mode="live" player={{ ...player, id: 'new', username: 'Cara' }} />)
    await screen.findByText(/No times posted/)
    expect(screen.queryByText('North')).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Invite player' })).toBeNull()
  })
})
