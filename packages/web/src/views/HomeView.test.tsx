// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../lib/api.js'
import type { PlayerDto, PublicGameSummary, SiteStatusDto } from '../lib/api.js'
import { HomeView } from './HomeView.js'

const apiMocks = vi.hoisted(() => ({ status: vi.fn(), lobbyChat: vi.fn(async () => []), sendLobbyChat: vi.fn(), news: vi.fn(async () => []) }))
vi.mock('../lib/api.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/api.js')>()), api: apiMocks }))
const chat = vi.hoisted(() => ({ send: (_text: string): Promise<void> => Promise.resolve() }))
vi.mock('./LobbyChat.js', () => ({
  LobbyChat: (props: { onSend: (text: string) => Promise<void> }) => {
    chat.send = props.onSend
    return null
  },
}))

const player: PlayerDto = { id: 'p1', username: 'anna', email: null, role: 'user', disabled: false }

const table = (over: Partial<PublicGameSummary>): PublicGameSummary => ({
  id: 'g1', name: 'Evening', gameType: 'WAW', createdAt: null, numOfPlayers: 3, active: true, winner: null,
  players: [{ username: 'bo', color: 'Green' }], nameOfUsersTurn: '', youAreIn: false, availableColors: ['Red'],
  placements: [], houseRules: [], live: true, started: false, readyDeadline: null, ...over,
})

const status = (over: Partial<SiteStatusDto>): SiteStatusDto => ({
  serverNow: '2026-12-21T12:00:00.000Z', online: 3, inLiveLobby: 1, turnBasedGames: 12, liveGames: [], ...over,
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const show = (value: SiteStatusDto, viewer: PlayerDto | null = player) => {
  apiMocks.status.mockResolvedValue(value)
  const onNavigate = vi.fn()
  const onOpenGame = vi.fn()
  render(<HomeView player={viewer} onOpenGame={onOpenGame} onNavigate={onNavigate} onSignIn={() => {}} />)
  return { onNavigate, onOpenGame }
}

describe('HomeView (issue #473)', () => {
  it('says how long ago a live table was created', async () => {
    const createdAt = new Date(Date.now() - 2 * 60_000).toISOString()
    show(status({ liveGames: [table({ createdAt })] }))

    expect((await screen.findByText('2 min ago')).getAttribute('datetime')).toBe(createdAt)
  })

  it('keeps the chat draft when the session has run out: sending fails, and sign-in is asked for', async () => {
    apiMocks.status.mockResolvedValue(status({}))
    apiMocks.sendLobbyChat.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Sign in'))
    const onSignIn = vi.fn()
    render(<HomeView player={player} onOpenGame={() => {}} onNavigate={() => {}} onSignIn={onSignIn} />)
    // The chat box clears its text only when this resolves
    await expect(chat.send('hello')).rejects.toThrow('Sign in')
    expect(onSignIn).toHaveBeenCalledTimes(1)
  })

  it('offers the two ways to play, with who is around', async () => {
    const { onNavigate } = show(status({ liveGames: [table({}), table({ id: 'g2', name: 'Late', started: true })] }))
    expect(await screen.findByText('3 players online now')).toBeTruthy()
    const live = screen.getByRole('button', { name: /^Live games/ })
    expect(live.textContent).toContain('1 player in the lobby')
    expect(live.textContent).toContain('1 open table')
    expect(live.textContent).toContain('1 game being played')
    fireEvent.click(live)
    fireEvent.click(screen.getByRole('button', { name: /^Turn-based games/ }))
    expect(onNavigate.mock.calls).toEqual([['/live'], ['/turn-based']])
  })

  it('links the planning count to the Live schedule', async () => {
    const { onNavigate } = show(status({ planningPlayers: 3 }))
    expect(await screen.findByText('3 players planning a game')).toBeTruthy()
    fireEvent.click(screen.getByText('Plan a game'))
    expect(onNavigate).toHaveBeenCalledWith('/live#plan')
  })

  it('says which live games are unrated', async () => {
    show(status({ liveGames: [table({ unrated: true }), table({ id: 'g2', name: 'Match' })] }))
    expect((await screen.findByText(/Unrated/)).closest('li')?.textContent).toContain('Evening')
  })

  it('lists the running live games with the step each one allows', async () => {
    const { onOpenGame } = show(status({
      liveGames: [table({}), table({ id: 'g2', name: 'Late', started: true }), table({ id: 'g3', name: 'Mine', youAreIn: true })],
    }))
    fireEvent.click(await screen.findByRole('button', { name: 'Join Evening' }))
    expect(screen.getByRole('button', { name: 'Watch Late' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open Mine' })).toBeTruthy()
    expect(onOpenGame).toHaveBeenCalledWith('g1')
  })

  it('leaves out counts the server does not have, and says when nothing is on', async () => {
    show(status({ online: null, inLiveLobby: null }), null)
    expect(await screen.findByText(/No live games at the moment/)).toBeTruthy()
    expect(screen.queryByText(/online now/)).toBeNull()
    expect(screen.getByRole('button', { name: /^Live games/ }).textContent).not.toContain('in the lobby')
  })
})
