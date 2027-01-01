// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useIsBusy } from '../lib/activity.js'
import { ApiError, NetworkError } from '../lib/api.js'
import type { PlayerDto } from '../lib/api.js'
import { LandingView } from './LandingView.js'

const apiMocks = vi.hoisted(() => ({
  publicGames: vi.fn(async () => []),
  status: vi.fn(async () => ({ liveGames: [], serverNow: '2026-12-22T12:00:00.000Z' })),
  lobbyChat: vi.fn(async () => []),
  sendLobbyChat: vi.fn(),
  highscore: vi.fn(async () => ({ players: [] })),
  createGame: vi.fn(async () => ({ id: 'created' })),
  createLocalGame: vi.fn(async () => ({ id: 'against-computer' })),
  houseRuleCatalog: vi.fn(async () => [
    { id: 'c1', title: 'No Relics', description: 'Map tiles with relics are not used.' },
    { id: 'c2', title: 'Nerf Spain', description: 'Spain only gets free buildings in its capital.' },
  ]),
  searchPlayers: vi.fn(async (query: string) =>
    ['anna', 'annika', 'bob'].filter((name) => name.includes(query)).map((username) => ({ username }))),
}))

vi.mock('../lib/api.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/api.js')>()), api: apiMocks }))
const gameListProps = vi.hoisted(() => ({ games: [] as unknown[] }))
vi.mock('./GameList.js', () => ({
  GameList: (props: { games: unknown[] }) => {
    gameListProps.games = props.games
    return null
  },
}))
vi.mock('./HighscoreView.js', () => ({ HighscoreView: () => null }))
const chat = vi.hoisted(() => ({
  messages: [] as readonly { message: string }[],
  send: (_text: string): Promise<void> => Promise.resolve(),
}))
vi.mock('./LobbyChat.js', () => ({
  LobbyChat: (props: { messages: readonly { message: string }[]; onSend: (text: string) => Promise<void> }) => {
    chat.messages = props.messages
    chat.send = props.onSend
    return null
  },
}))

const player: PlayerDto = {
  id: 'creator', username: 'Creator', email: null, role: 'user', disabled: false,
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('the live lobby chat (issue #473)', () => {
  it('keeps the draft when the session has run out: sending fails, and sign-in is asked for', async () => {
    apiMocks.sendLobbyChat.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Sign in'))
    const onSignIn = vi.fn()
    render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={onSignIn} />)
    // The chat box clears its text only when this resolves
    await act(async () => { await expect(chat.send('hello')).rejects.toThrow('Sign in') })
    expect(onSignIn).toHaveBeenCalledTimes(1)
  })

  it('is fetched with the tables, so those waiting see each other', async () => {
    vi.useFakeTimers()
    try {
      apiMocks.lobbyChat.mockResolvedValueOnce([])
      apiMocks.lobbyChat.mockResolvedValue([{ id: 'c1', username: 'bo', message: 'anyone?', createdAt: null }] as never)
      render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(chat.messages).toHaveLength(0)
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
      expect(chat.messages.map((entry) => entry.message)).toEqual(['anyone?'])
    } finally {
      vi.useRealTimers()
      apiMocks.lobbyChat.mockImplementation(async () => [])
    }
  })
})

describe('LandingView house rules (issue #402)', () => {
  const rulesButton = (): HTMLElement => screen.getByRole('button', { name: /^House rules:/ })

  it('shows None until rules are chosen, then how many', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    expect(rulesButton().textContent).toBe('House rules: None')

    fireEvent.click(rulesButton())
    expect(screen.queryByRole('checkbox', { name: /Every exploration/ })).toBeNull()
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: 'Mine' } })
    fireEvent.change(screen.getByLabelText('Description for rule 1'), { target: { value: 'My text' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done (2)' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(rulesButton().textContent).toBe('House rules: 2 rules selected')
    // Focus is back on the button that opened the dialog
    expect(document.activeElement).toBe(rulesButton())
  })

  it('sends the chosen catalog rules and the own rules with the new game', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Ruled' } })
    fireEvent.click(rulesButton())
    fireEvent.click(await screen.findByRole('checkbox', { name: /Nerf Spain/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: ' Mine ' } })
    fireEvent.change(screen.getByLabelText('Description for rule 1'), { target: { value: 'My text' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done (2)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(apiMocks.createGame).toHaveBeenCalledWith('Ruled', 4, 'Green', undefined, [
        { catalogId: 'c2' },
        { title: 'Mine', description: 'My text' },
      ]),
    )
    // The next game starts without them
    await waitFor(() => expect(rulesButton().textContent).toBe('House rules: None'))
  })

  it('sends the rules of a private game after the invitees', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Secret' } })
    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText('Private game'))
    fireEvent.change(screen.getByLabelText('Invite player'), { target: { value: 'bo' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'bob' }))
    fireEvent.click(rulesButton())
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Done (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(apiMocks.createGame).toHaveBeenCalledWith('Secret', 2, 'Green', ['bob'], [{ catalogId: 'c1' }]),
    )
  })

  it('discards the draft on Cancel: nothing is selected and the game is created without rules', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Plain' } })
    fireEvent.click(rulesButton())
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(rulesButton().textContent).toBe('House rules: None')
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith('Plain', 4, 'Green'))
  })

  it('is not offered to a signed-out visitor', () => {
    render(<LandingView player={null} onOpenGame={() => {}} onSignIn={() => {}} />)
    expect(screen.queryByRole('button', { name: /^House rules:/ })).toBeNull()
  })
})

describe('playing against the computer (issue #195)', () => {
  const button = () => screen.queryByRole('button', { name: 'Start game' })

  it('starts a game with one press, without a name, in the chosen colour', async () => {
    const onOpenGame = vi.fn()
    render(<LandingView player={player} onOpenGame={onOpenGame} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Your color against the computer'), { target: { value: 'Red' } })
    fireEvent.click(button() as HTMLElement)
    await waitFor(() => expect(onOpenGame).toHaveBeenCalledWith('against-computer'))
    expect(apiMocks.createLocalGame).toHaveBeenCalledWith('', 'Red', undefined, 'normal')
    expect(apiMocks.createGame).not.toHaveBeenCalled()
  })

  it('starts it at the chosen difficulty', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Difficulty of the computer'), { target: { value: 'easy' } })
    fireEvent.click(button() as HTMLElement)
    await waitFor(() => expect(apiMocks.createLocalGame).toHaveBeenLastCalledWith('', 'Green', undefined, 'easy'))
  })

  it('sends its chosen house rules with the game', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /^Computer house rules:/ }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /Nerf Spain/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Done (1)' }))
    fireEvent.click(button() as HTMLElement)
    await waitFor(() => expect(apiMocks.createLocalGame).toHaveBeenLastCalledWith('', 'Green', [{ catalogId: 'c2' }], 'normal'))
  })

  it('has its own house rules, apart from those of a new game', () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    expect(screen.getByRole('button', { name: 'Computer house rules: None' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'House rules: None' })).toBeDefined()
  })

  it('is offered among the turn-based games only, and to those signed in', () => {
    const { rerender } = render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    expect(button()).toBeNull()
    rerender(<LandingView player={null} onOpenGame={() => {}} onSignIn={() => {}} />)
    expect(button()).toBeNull()
  })
})

describe('LandingView expected pace (issue #448)', () => {
  it('defaults to unspecified and sends the selected pace as the 6th argument, then resets', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    const paceSelect = screen.getByLabelText('Expected pace') as HTMLSelectElement
    expect(paceSelect.value).toBe('')
    expect(Array.from(paceSelect.options).map((option) => option.textContent)).toEqual([
      'Not specified',
      'Relaxed',
      'Moderate',
      'Fast',
    ])

    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Plain' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith('Plain', 4, 'Green'))

    apiMocks.createGame.mockClear()
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Express' } })
    fireEvent.change(paceSelect, { target: { value: 'fast' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(apiMocks.createGame).toHaveBeenCalledWith('Express', 4, 'Green', undefined, undefined, 'fast'),
    )
    await waitFor(() => expect(paceSelect.value).toBe(''))
  })

  it('is not offered to a signed-out visitor', () => {
    render(<LandingView player={null} onOpenGame={() => {}} onSignIn={() => {}} />)
    expect(screen.queryByLabelText('Expected pace')).toBeNull()
  })

  it('opens a help dialog explaining all expected pace tiers from the ? button', () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Help: Expected pace' }))

    const dialog = screen.getByRole('dialog', { name: 'Expected pace' })
    expect(dialog.textContent).toContain('It does not enforce timers or clocks.')
    expect(dialog.textContent).toContain('Relaxed')
    expect(dialog.textContent).toContain('Moderate')
    expect(dialog.textContent).toContain('Fast')
    expect(dialog.textContent).toContain('Not specified')

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Expected pace' })).toBeNull()
  })

  it('sends pace together with invitees and house rules when all are set', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'All set' } })
    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText('Private game'))
    fireEvent.change(screen.getByLabelText('Invite player'), { target: { value: 'bo' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'bob' }))
    fireEvent.change(screen.getByLabelText('Expected pace'), { target: { value: 'fast' } })
    fireEvent.click(screen.getByRole('button', { name: /^House rules:/ }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Done (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(apiMocks.createGame).toHaveBeenCalledWith(
        'All set',
        2,
        'Green',
        ['bob'],
        [{ catalogId: 'c1' }],
        'fast',
      ),
    )
  })
})

describe('LandingView', () => {
  it('shows the selected creator color and submits it with the game', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    const color = screen.getByLabelText('Player color') as HTMLSelectElement
    expect(Array.from(color.options).map((option) => option.value)).toEqual([
      'Green', 'Yellow', 'Purple', 'Red', 'Blue',
    ])
    fireEvent.change(color, { target: { value: 'Red' } })
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'My game' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith('My game', 4, 'Red'))
  })

  it('creates a private game with invitees chosen from the autocomplete (issue #348)', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Secret' } })
    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '3' } })
    expect(screen.queryByLabelText('Invite player')).toBeNull()
    fireEvent.click(screen.getByLabelText('Private game'))
    expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true)

    const input = screen.getByLabelText('Invite player')
    fireEvent.change(input, { target: { value: 'ann' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'annika' }))
    expect(screen.getByRole('button', { name: 'Remove annika' })).toBeTruthy()

    fireEvent.change(input, { target: { value: 'bo' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'bob' }))

    // Two of two seats are chosen, so the field closes. Removing a chip reopens it.
    expect((input as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Remove bob' }))
    expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true)

    // A chosen name is not offered again.
    fireEvent.change(input, { target: { value: 'ann' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'anna' }))
    expect(screen.queryByRole('option', { name: 'annika' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() =>
      expect(apiMocks.createGame).toHaveBeenCalledWith('Secret', 3, 'Green', ['annika', 'anna']),
    )
  })

  it('trims the invitees when the player count drops, and Enter chooses without submitting', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Trim' } })
    fireEvent.click(screen.getByLabelText('Private game'))
    const input = screen.getByLabelText('Invite player')
    for (const [query, name] of [['an', 'anna'], ['ann', 'annika'], ['bo', 'bob']] as const) {
      fireEvent.change(input, { target: { value: query } })
      await screen.findByRole('option', { name })
      if (name === 'annika') fireEvent.keyDown(input, { key: 'ArrowDown' })
      fireEvent.keyDown(input, { key: 'Enter' })
    }
    // Enter picked anna, then the highlighted annika, then bob; nothing was submitted.
    expect(apiMocks.createGame).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Remove bob' })).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '2' } })
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(1)
    expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('stops offering names once every invite seat is taken', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText('Private game'))
    fireEvent.change(screen.getByLabelText('Invite player'), { target: { value: 'bo' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'bob' }))
    expect((screen.getByLabelText('Invite player') as HTMLInputElement).disabled).toBe(true)
  })

  it('drops the previous viewer\'s games and ignores their late response on sign-out (issue #348)', async () => {
    const privateGame = { id: 'g1', name: 'Private table' }
    let lateResponse: (games: never[]) => void = () => {}
    apiMocks.publicGames.mockImplementationOnce(async () => [privateGame] as never[])
    const { rerender } = render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    await waitFor(() => expect(gameListProps.games).toHaveLength(1))

    // Signing out: the old rows go at once, and the slow answer for the signed-in viewer must not bring them back.
    apiMocks.publicGames.mockImplementationOnce(() => new Promise<never[]>((resolve) => { lateResponse = resolve }))
    rerender(<LandingView player={null} onOpenGame={() => {}} onSignIn={() => {}} />)
    await waitFor(() => expect(gameListProps.games).toHaveLength(0))
    await act(async () => { lateResponse([]) })
    expect(gameListProps.games).toHaveLength(0)
  })

  it('keeps the global spinner busy through the reload after a write (issue #225)', async () => {
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    await waitFor(() => expect(apiMocks.publicGames).toHaveBeenCalled())
    const busy = renderHook(() => useIsBusy())

    // The write is instant; the reload that follows it is the slow part.
    let finishReload: (games: never[]) => void = () => {}
    apiMocks.publicGames.mockImplementationOnce(
      () => new Promise<never[]>((resolve) => { finishReload = resolve }),
    )
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Slow game' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalled())
    await waitFor(() => expect(busy.result.current).toBe(true))

    await act(async () => { finishReload([]) })
    await waitFor(() => expect(busy.result.current).toBe(false))
  })

  it('does not render the removed Sign in to create, join or chat button when signed out', async () => {
    render(<LandingView player={null} onOpenGame={() => {}} onSignIn={() => {}} />)
    await waitFor(() => expect(apiMocks.publicGames).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: /Sign in to create, join or chat/i })).toBeNull()
  })
})

describe('LandingView live mode (issue #473)', () => {
  it('asks for a reputation when the host chooses one', async () => {
    apiMocks.createGame.mockClear()
    render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Reputation needed'), { target: { value: '80' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith(
      '', 4, 'Green', undefined, undefined, null, true, expect.anything(), false, 80))
  })

  it('lists only live games and creates a live one without a pace', async () => {
    apiMocks.publicGames.mockResolvedValueOnce([{ id: 'slow' }, { id: 'fast', live: true }] as never)
    render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Live games' })).toBeTruthy()
    await waitFor(() => expect(gameListProps.games).toEqual([{ id: 'fast', live: true }]))
    expect(screen.queryByLabelText('Expected pace')).toBeNull()
    expect(screen.queryByLabelText('Game name')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith(
      '', 4, 'Green', undefined, undefined, null, true, { bankSeconds: 3600, incrementSeconds: 60 }))
  })

  it('takes a custom time per player and will not create with a silly one (issue #473)', async () => {
    apiMocks.publicGames.mockResolvedValueOnce([])
    apiMocks.createGame.mockClear()
    render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Time per player'), { target: { value: 'custom' } })
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '0' } })
    expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('Extra seconds per phase'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith(
      '', 4, 'Green', undefined, undefined, null, true, { bankSeconds: 600, incrementSeconds: 5 }))
  })

  it('looks for new tables every 10 seconds, not while hidden, and at once when shown', async () => {
    const setHidden = (hidden: boolean): void => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    vi.useFakeTimers()
    try {
      apiMocks.status.mockClear()
      render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
      const after = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
      await after(9_999)
      expect(apiMocks.status).not.toHaveBeenCalled()
      await after(1)
      expect(apiMocks.status).toHaveBeenCalledTimes(1)
      setHidden(true)
      await after(30_000)
      expect(apiMocks.status).toHaveBeenCalledTimes(1)
      await act(async () => { setHidden(false) })
      expect(apiMocks.status).toHaveBeenCalledTimes(2)
    } finally {
      setHidden(false)
      vi.useRealTimers()
    }
  })

  it('keeps a live game that finishes while the lobby is open, by fetching the whole list', async () => {
    const running = { id: 'g1', live: true, active: true }
    apiMocks.publicGames
      .mockReset()
      .mockResolvedValue([])
      .mockResolvedValueOnce([running] as never)
      .mockResolvedValueOnce([{ ...running, active: false }] as never)
    vi.useFakeTimers()
    try {
      render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
      // The list is on the page before the first look for news
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(gameListProps.games).toEqual([running])
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
      expect(gameListProps.games).toEqual([{ ...running, active: false }])
      expect(apiMocks.publicGames).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['live', 'turn'] as const)('creates an unrated %s game when chosen', async (mode) => {
    apiMocks.publicGames.mockResolvedValueOnce([])
    render(<LandingView mode={mode} player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    if (mode === 'turn') fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Trial' } })
    fireEvent.click(screen.getByLabelText('Unrated game'))
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith(
      mode === 'live' ? '' : 'Trial', 4, 'Green', undefined, undefined, null, mode === 'live',
      mode === 'live' ? { bankSeconds: 3600, incrementSeconds: 60 } : undefined, true))
  })

  it('keeps the invitees, house rules and pace of an unrated private game', async () => {
    apiMocks.publicGames.mockResolvedValueOnce([])
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Trial' } })
    fireEvent.change(screen.getByLabelText('Number of players'), { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText('Unrated game'))
    fireEvent.click(screen.getByLabelText('Private game'))
    fireEvent.change(screen.getByLabelText('Invite player'), { target: { value: 'bo' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'bob' }))
    fireEvent.change(screen.getByLabelText('Expected pace'), { target: { value: 'fast' } })
    fireEvent.click(screen.getByRole('button', { name: /^House rules:/ }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Done (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith(
      'Trial', 2, 'Green', ['bob'], [{ catalogId: 'c1' }], 'fast', false, undefined, true))
  })

  it('keeps live games out of the turn-based list', async () => {
    apiMocks.publicGames.mockResolvedValueOnce([{ id: 'slow' }, { id: 'fast', live: true }] as never)
    render(<LandingView player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
    await waitFor(() => expect(gameListProps.games).toEqual([{ id: 'slow' }]))
  })
})

it('keeps the automated Live rule in the house rules draft until Done and submits it with catalog rules', async () => {
  apiMocks.createGame.mockClear()
  render(<LandingView mode="live" player={player} onOpenGame={() => {}} onSignIn={() => {}} />)
  const rules = () => screen.getByRole('button', { name: /^House rules:/ })
  const option = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /Every exploration/ })
  expect(screen.queryByText(/Every exploration/)).toBeNull()
  fireEvent.click(rules())
  expect(option().checked).toBe(false)
  fireEvent.click(option())
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(rules().textContent).toBe('House rules: None')
  fireEvent.click(rules())
  expect(option().checked).toBe(false)
  fireEvent.click(option())
  fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Done (2)' }))
  expect(rules().textContent).toBe('House rules: 2 rules selected')
  fireEvent.click(rules())
  expect(option().checked).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Done (2)' }))
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() => expect(apiMocks.createGame).toHaveBeenCalledWith(
    '', 4, 'Green', undefined, [{ automation: 'tileChoice' }, { catalogId: 'c1' }], null, true,
    { bankSeconds: 3600, incrementSeconds: 60 }))
  await waitFor(() => expect(rules().textContent).toBe('House rules: None'))
})

describe('a lobby that cannot load', () => {
  it('says there is no connection only when the request did not get through', async () => {
    apiMocks.publicGames.mockRejectedValueOnce(new NetworkError('Failed to fetch'))
    render(<LandingView player={player} onOpenGame={vi.fn()} onSignIn={vi.fn()} />)
    expect(await screen.findByText('No connection. Games on this device can still be played.')).toBeDefined()
    cleanup()

    apiMocks.publicGames.mockRejectedValueOnce(new TypeError('games is not iterable'))
    render(<LandingView player={player} onOpenGame={vi.fn()} onSignIn={vi.fn()} />)
    expect(await screen.findByText('games is not iterable')).toBeDefined()
    expect(screen.queryByText('No connection. Games on this device can still be played.')).toBeNull()
  })
})
