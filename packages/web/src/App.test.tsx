// @vitest-environment jsdom

import { useEffect, useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { App } from './App.js'
import { api, storeToken, storedToken } from './lib/api.js'
import type { PlayerDto } from './lib/api.js'

vi.mock('./lib/api.js', () => ({
  ApiError: class extends Error {
    readonly status = 0
  },
  api: {
    me: vi.fn(),
  },
  storeToken: vi.fn(),
  storedToken: vi.fn(() => null),
}))

vi.mock('./views/LandingView.js', () => ({
  LandingView: ({ player, onSignIn }: { readonly player: PlayerDto | null; readonly onSignIn: () => void }) => (
    <div>
      <span>{player === null ? 'Lobby screen' : `Lobby screen for ${player.username}`}</span>
      {player === null && (
        <button type="button" onClick={onSignIn}>
          Sign in to play
        </button>
      )}
    </div>
  ),
}))

vi.mock('./views/HighscoreView.js', () => ({
  HighscoreView: () => <div>Highscore screen</div>,
}))

vi.mock('./views/AdminView.js', () => ({
  AdminView: () => <div>Admin screen</div>,
}))

vi.mock('./views/ProfileView.js', () => ({
  ProfileView: ({
    player,
    onUpdated,
  }: {
    readonly player: PlayerDto
    readonly onUpdated: (next: PlayerDto) => void
  }) => (
    <div>
      <span>{`Profile screen for ${player.username}`}</span>
      <button
        type="button"
        onClick={() =>
          onUpdated({
            ...player,
            username: 'renamedCash',
            avatarUrl: '/api/players/p1/avatar?v=9',
          })
        }
      >
        Simulate profile update
      </button>
    </div>
  ),
}))

let gameMountSequence = 0

vi.mock('./views/GameView.js', () => ({
  GameView: ({
    gameId,
    player,
    onUnauthorized,
    onSignIn,
  }: {
    readonly gameId: string
    readonly player: PlayerDto | null
    readonly onUnauthorized: () => void
    readonly onSignIn?: () => void
  }) => {
    const [mountId, setMountId] = useState(0)
    useEffect(() => {
      gameMountSequence += 1
      setMountId(gameMountSequence)
    }, [])
    return (
      <div>
        <span>{`game:${gameId}:${player?.username ?? 'anon'}:mount-${mountId}`}</span>
        {player === null && onSignIn !== undefined && (
          <button type="button" onClick={onSignIn}>
            Sign in to join
          </button>
        )}
        <button type="button" onClick={onUnauthorized}>
          Trigger unauthorized
        </button>
      </div>
    )
  },
}))

const signedInPlayer: PlayerDto = { id: 'p1', username: 'cash1981', email: null, role: 'user', disabled: false }
const adminPlayer: PlayerDto = { id: 'p2', username: 'admin1', email: null, role: 'admin', disabled: false }
let loginResultPlayer: PlayerDto = signedInPlayer

vi.mock('./views/LoginView.js', () => ({
  LoginView: ({ onSignedIn, onClose }: { readonly onSignedIn: (player: PlayerDto) => void; readonly onClose: () => void }) => (
    <div role="dialog" aria-label="Sign in">
      <button type="button" onClick={() => onSignedIn(loginResultPlayer)}>
        Complete sign in
      </button>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}))

vi.mock('./views/Footer.js', () => ({
  Footer: () => null,
}))

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  gameMountSequence = 0
  loginResultPlayer = signedInPlayer
  vi.mocked(storedToken).mockReturnValue(null)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function clickHeaderSignIn(): void {
  const header = document.querySelector('header.topbar') as HTMLElement
  fireEvent.click(within(header).getByRole('button', { name: 'Sign in' }))
}

function openHeaderAccount(username = 'cash1981'): HTMLElement {
  const header = document.querySelector('header.topbar') as HTMLElement
  fireEvent.click(within(header).getByRole('button', { name: username }))
  return within(header).getByRole('group', { name: 'Account' })
}

function clickHeaderSignOut(username = 'cash1981'): void {
  const accountMenu = openHeaderAccount(username)
  fireEvent.click(within(accountMenu).getByRole('button', { name: 'Sign out' }))
}

async function renderSignedIn(path: string, player: PlayerDto = signedInPlayer): Promise<void> {
  window.history.replaceState(null, '', path)
  vi.mocked(storedToken).mockReturnValue('token')
  vi.mocked(api.me).mockResolvedValue(player)
  render(<App />)
  await screen.findByRole('button', { name: 'Menu' })
}

describe('App sign-in dialog', () => {
  it('opens over the lobby from the header button', () => {
    render(<App />)

    expect(screen.getByText('Lobby screen')).not.toBeNull()
    clickHeaderSignIn()

    expect(screen.getByRole('dialog', { name: 'Sign in' })).not.toBeNull()
    expect(screen.getByText('Lobby screen')).not.toBeNull()
    expect(window.location.pathname).toBe('/')
    expect(document.querySelector('.nav-sheet')).toBeNull()
  })

  it('opens over the lobby from the lobby button without changing the URL', () => {
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Sign in to play' }))

    expect(screen.getByRole('dialog', { name: 'Sign in' })).not.toBeNull()
    expect(screen.getByText('Lobby screen')).not.toBeNull()
    expect(window.location.pathname).toBe('/')
  })

  it('opens over a non-lobby page without changing the URL', () => {
    window.history.replaceState(null, '', '/highscore')
    render(<App />)

    clickHeaderSignIn()

    expect(window.location.pathname).toBe('/highscore')
    expect(screen.getByText('Highscore screen')).not.toBeNull()
    expect(screen.getByRole('dialog', { name: 'Sign in' })).not.toBeNull()
  })

  it('keeps the visitor on the same page after signing in, now signed in', () => {
    window.history.replaceState(null, '', '/highscore')
    render(<App />)

    clickHeaderSignIn()
    fireEvent.click(screen.getByRole('button', { name: 'Complete sign in' }))

    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull()
    expect(window.location.pathname).toBe('/highscore')
    expect(screen.getByText('Highscore screen')).not.toBeNull()

    const header = document.querySelector('header.topbar') as HTMLElement
    expect(within(header).getByRole('button', { name: 'cash1981' })).not.toBeNull()
    expect(within(header).queryByRole('button', { name: 'Sign out' })).toBeNull()

    const accountMenu = openHeaderAccount('cash1981')
    expect(accountMenu.querySelector('.account-menu-header')?.textContent).toBe('cash1981')
    expect(within(accountMenu).getByRole('link', { name: 'Profile' })).not.toBeNull()
    expect(within(accountMenu).getByRole('button', { name: 'Sign out' })).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    const sheet = document.querySelector('#main-menu-sheet') as HTMLElement
    expect(document.querySelector('.nav-footer')).toBeNull()
    expect(within(sheet).queryByText('cash1981')).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Sign out' })).toBeNull()
  })

  it('re-renders the lobby for the signed-in player', () => {
    render(<App />)

    clickHeaderSignIn()
    fireEvent.click(screen.getByRole('button', { name: 'Complete sign in' }))

    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull()
    expect(window.location.pathname).toBe('/')
    expect(screen.getByText('Lobby screen for cash1981')).not.toBeNull()
  })

  it('stays on the game page and remounts GameView as the signed-in player on sign-in', () => {
    window.history.replaceState(null, '', '/game/g1')
    render(<App />)

    expect(screen.getByText('game:g1:anon:mount-1')).not.toBeNull()
    clickHeaderSignIn()
    fireEvent.click(screen.getByRole('button', { name: 'Complete sign in' }))

    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull()
    expect(window.location.pathname).toBe('/game/g1')
    expect(screen.getByText('game:g1:cash1981:mount-2')).not.toBeNull()
  })

  it('opens the Sign in modal from GameView without leaving the game page', () => {
    window.history.replaceState(null, '', '/game/g1')
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Sign in to join' }))
    expect(screen.getByRole('dialog', { name: 'Sign in' })).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Complete sign in' }))
    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull()
    expect(window.location.pathname).toBe('/game/g1')
    expect(screen.getByText('game:g1:cash1981:mount-2')).not.toBeNull()
  })

  it('closes without signing in', () => {
    window.history.replaceState(null, '', '/highscore')
    render(<App />)

    clickHeaderSignIn()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull()
    expect(window.location.pathname).toBe('/highscore')
    const header = document.querySelector('header.topbar') as HTMLElement
    expect(within(header).getByRole('button', { name: 'Sign in' })).not.toBeNull()
  })
})

describe('App profile navigation', () => {
  it('navigates to /profile when clicking Profile in the account submenu', async () => {
    await renderSignedIn('/')

    const accountMenu = openHeaderAccount('cash1981')
    fireEvent.click(within(accountMenu).getByRole('link', { name: 'Profile' }))

    expect(window.location.pathname).toBe('/profile')
    expect(screen.getByText('Profile screen for cash1981')).not.toBeNull()
    expect(document.querySelector('.app > .app-main')).not.toBeNull()
  })

  it('shows the lobby for signed-out /profile and updates header avatar/username on save', async () => {
    window.history.replaceState(null, '', '/profile')
    render(<App />)

    expect(screen.getByText('Lobby screen')).not.toBeNull()
    expect(screen.queryByText(/Profile screen/)).toBeNull()

    clickHeaderSignIn()
    fireEvent.click(screen.getByRole('button', { name: 'Complete sign in' }))
    expect(screen.getByText('Profile screen for cash1981')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Simulate profile update' }))
    const header = document.querySelector('header.topbar') as HTMLElement
    const avatarTrigger = within(header).getByRole('button', { name: 'renamedCash' })
    expect(avatarTrigger).not.toBeNull()
    expect(avatarTrigger.querySelector('img')?.getAttribute('src')).toBe('/api/players/p1/avatar?v=9')
  })
})

describe('App sign-out keeps current page', () => {
  it('stays on a non-lobby page after signing out from the header', async () => {
    await renderSignedIn('/highscore')
    expect(screen.getByText('Highscore screen')).not.toBeNull()

    clickHeaderSignOut()

    expect(storeToken).toHaveBeenCalledWith(null)
    expect(window.location.pathname).toBe('/highscore')
    expect(screen.getByText('Highscore screen')).not.toBeNull()

    const header = document.querySelector('header.topbar') as HTMLElement
    expect(within(header).getByRole('button', { name: 'Sign in' })).not.toBeNull()
    expect(within(header).queryByRole('button', { name: 'Sign out' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    const sheet = document.querySelector('#main-menu-sheet') as HTMLElement
    expect(document.querySelector('.nav-footer')).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Sign in' })).toBeNull()
  })

  it('stays on the game page and remounts GameView as anonymous on sign-out', async () => {
    await renderSignedIn('/game/g1')
    expect(await screen.findByText('game:g1:cash1981:mount-1')).not.toBeNull()

    clickHeaderSignOut()

    expect(storeToken).toHaveBeenCalledWith(null)
    expect(window.location.pathname).toBe('/game/g1')
    expect(await screen.findByText('game:g1:anon:mount-2')).not.toBeNull()

    const header = document.querySelector('header.topbar') as HTMLElement
    expect(within(header).getByRole('button', { name: 'Sign in' })).not.toBeNull()
  })

  it('stays on the game page and remounts GameView as anonymous on onUnauthorized', async () => {
    await renderSignedIn('/game/g1')
    expect(await screen.findByText('game:g1:cash1981:mount-1')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Trigger unauthorized' }))

    expect(storeToken).toHaveBeenCalledWith(null)
    expect(window.location.pathname).toBe('/game/g1')
    expect(await screen.findByText('game:g1:anon:mount-2')).not.toBeNull()
  })

  it('leaves /admin for the lobby on sign-out, since a signed-out visitor cannot see Admin', async () => {
    await renderSignedIn('/admin', adminPlayer)
    expect(screen.getByText('Admin screen')).not.toBeNull()

    clickHeaderSignOut('admin1')

    expect(window.location.pathname).toBe('/')
    expect(screen.queryByText('Admin screen')).toBeNull()
    expect(screen.getByText('Lobby screen')).not.toBeNull()

    loginResultPlayer = adminPlayer
    clickHeaderSignIn()
    fireEvent.click(screen.getByRole('button', { name: 'Complete sign in' }))

    expect(window.location.pathname).toBe('/')
    expect(screen.getByText('Lobby screen for admin1')).not.toBeNull()
  })

  it('leaves /profile for the lobby on sign-out, since a signed-out visitor cannot see Profile', async () => {
    await renderSignedIn('/profile')
    expect(screen.getByText('Profile screen for cash1981')).not.toBeNull()

    clickHeaderSignOut()

    expect(window.location.pathname).toBe('/')
    expect(screen.queryByText('Profile screen for cash1981')).toBeNull()
    expect(screen.getByText('Lobby screen')).not.toBeNull()
  })

  it('aborts sign-out when the navigation guard vetoes it', async () => {
    await renderSignedIn('/game/g1')
    const veto = (event: Event) => {
      ;(event as CustomEvent<{ allowed: boolean }>).detail.allowed = false
    }
    window.addEventListener('civ:navigation-attempt', veto)
    try {
      clickHeaderSignOut()

      expect(storeToken).not.toHaveBeenCalled()
      expect(screen.getByText('game:g1:cash1981:mount-1')).not.toBeNull()
      const header = document.querySelector('header.topbar') as HTMLElement
      expect(within(header).getByRole('button', { name: 'cash1981' })).not.toBeNull()
    } finally {
      window.removeEventListener('civ:navigation-attempt', veto)
    }
  })
})
