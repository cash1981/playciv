// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, api } from '../lib/api.js'
import type { PlayerDto } from '../lib/api.js'
import {
  DEFAULT_DISPLAY_SETTINGS,
  DISPLAY_SETTINGS_KEY,
  parseDisplaySettings,
  saveDisplaySettings,
} from '../lib/displaySettings.js'
import { ProfileView } from './ProfileView.js'

vi.mock('../lib/api.js', () => {
  class MockApiError extends Error {
    readonly status: number
    readonly code: string
    constructor(status: number, code: string, message: string) {
      super(message)
      this.status = status
      this.code = code
    }
  }
  return {
    ApiError: MockApiError,
    api: {
      updateProfile: vi.fn(),
      uploadAvatar: vi.fn(),
      deleteAvatar: vi.fn(),
      updateUsername: vi.fn(),
      updateEmail: vi.fn(),
      updatePassword: vi.fn(),
    },
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  localStorage.removeItem(DISPLAY_SETTINGS_KEY)
  document.documentElement.style.removeProperty('--app-max-width')
})

const basePlayer: PlayerDto = {
  id: 'p1',
  username: 'cash1981',
  email: 'cash@example.com',
  role: 'user',
  disabled: false,
}

function openSection(name: 'Public' | 'Settings' | 'Notifications' | 'Credentials'): void {
  const nav = screen.getByRole('navigation', { name: 'Profile sections' })
  fireEvent.click(within(nav).getByRole('button', { name }))
}

describe('ProfileView — Public', () => {
  it('opens on Public with avatar, name defaulted to username, and empty bio', () => {
    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    const nav = screen.getByRole('navigation', { name: 'Profile sections' })
    expect(within(nav).getByRole('button', { name: 'Public' }).getAttribute('aria-current')).toBe('page')
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('cash1981')
    expect((screen.getByLabelText('Bio') as HTMLTextAreaElement).value).toBe('')
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows existing name and bio from the player record', () => {
    render(
      <ProfileView
        player={{ ...basePlayer, name: 'Shervin', bio: 'Board game fan' }}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Shervin')
    expect((screen.getByLabelText('Bio') as HTMLTextAreaElement).value).toBe('Board game fan')
    expect(screen.getByText('14 / 500')).not.toBeNull()
  })

  it('saves updated name and bio, notifies parent, and shows confirmation', async () => {
    const onUpdated = vi.fn()
    const updated: PlayerDto = { ...basePlayer, name: 'Cash', bio: 'Plays Rome' }
    vi.mocked(api.updateProfile).mockResolvedValue(updated)

    render(
      <ProfileView
        player={basePlayer}
        onUpdated={onUpdated}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Cash' } })
    fireEvent.change(screen.getByLabelText('Bio'), { target: { value: 'Plays Rome' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(api.updateProfile).toHaveBeenCalledWith({ name: 'Cash', bio: 'Plays Rome' })
      expect(onUpdated).toHaveBeenCalledWith(updated)
      expect(screen.getByRole('status').textContent).toBe('Public profile saved.')
    })
  })

  it('calls onBack when Back to games is clicked', () => {
    const onBack = vi.fn()
    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={onBack}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Back to games/ }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('saves only changed text fields and uploads avatar together when both are dirty', async () => {
    const onUpdated = vi.fn()
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
    const prepareAvatar = vi.fn().mockResolvedValue(dataUrl)
    const afterText: PlayerDto = { ...basePlayer, bio: 'Updated bio' }
    const afterAvatar: PlayerDto = { ...afterText, avatarUrl: '/api/players/p1/avatar?v=3' }
    vi.mocked(api.updateProfile).mockResolvedValue(afterText)
    vi.mocked(api.uploadAvatar).mockResolvedValue(afterAvatar)

    render(
      <ProfileView
        player={basePlayer}
        onUpdated={onUpdated}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
        prepareAvatar={prepareAvatar}
      />,
    )

    fireEvent.change(screen.getByLabelText('Bio'), { target: { value: 'Updated bio' } })
    const input = document.querySelector('#profile-avatar-input') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['png'], 'me.png', { type: 'image/png' })] } })
    await waitFor(() => expect(prepareAvatar).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(api.updateProfile).toHaveBeenCalledWith({ bio: 'Updated bio' })
      expect(api.uploadAvatar).toHaveBeenCalledWith(dataUrl)
      expect(onUpdated).toHaveBeenNthCalledWith(1, afterText)
      expect(onUpdated).toHaveBeenNthCalledWith(2, afterAvatar)
      expect(screen.getByRole('status').textContent).toBe('Public profile saved.')
    })
  })

  it('syncs returned default name when name is cleared', async () => {
    const reset: PlayerDto = { ...basePlayer, name: 'cash1981', bio: '' }
    vi.mocked(api.updateProfile).mockResolvedValue(reset)

    render(
      <ProfileView
        player={{ ...basePlayer, name: 'Custom', bio: 'Old bio' }}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Bio'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(api.updateProfile).toHaveBeenCalledWith({ name: '', bio: '' })
      expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('cash1981')
      expect((screen.getByLabelText('Bio') as HTMLTextAreaElement).value).toBe('')
    })
  })

  it('shows an error when saving fails and calls onUnauthorized on 401', async () => {
    const onUnauthorized = vi.fn()
    vi.mocked(api.updateProfile).mockRejectedValueOnce(new Error('Network down'))

    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByLabelText('Bio'), { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Network down')

    vi.mocked(api.updateProfile).mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'Expired'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())
  })

  it('shows Spy.png by default, previews avatarUrl, and falls back to Spy.png on load error', () => {
    const { rerender } = render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    expect(document.querySelector('img.profile-avatar-img')?.getAttribute('src')).toBe('/items/Spy.png')
    expect(screen.queryByRole('button', { name: 'Remove avatar' })).toBeNull()

    rerender(
      <ProfileView
        player={{ ...basePlayer, avatarUrl: '/api/players/p1/avatar?v=1' }}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    const img = document.querySelector('img.profile-avatar-img') as HTMLImageElement
    expect(img.getAttribute('src')).toBe('/api/players/p1/avatar?v=1')
    expect(screen.getByRole('button', { name: 'Remove avatar' })).not.toBeNull()
    fireEvent.error(img)
    expect(img.getAttribute('src')).toBe('/items/Spy.png')
  })

  it('previews and uploads a selected avatar without calling updateProfile when text is unchanged', async () => {
    const onUpdated = vi.fn()
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
    const prepareAvatar = vi.fn().mockResolvedValue(dataUrl)
    const updated: PlayerDto = { ...basePlayer, avatarUrl: '/api/players/p1/avatar?v=2' }
    vi.mocked(api.uploadAvatar).mockResolvedValue(updated)

    render(
      <ProfileView
        player={basePlayer}
        onUpdated={onUpdated}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
        prepareAvatar={prepareAvatar}
      />,
    )

    const file = new File(['png'], 'me.png', { type: 'image/png' })
    const input = document.querySelector('#profile-avatar-input') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => {
      expect(prepareAvatar).toHaveBeenCalledWith(file)
      expect(document.querySelector('img.profile-avatar-img')?.getAttribute('src')).toBe(dataUrl)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(api.updateProfile).not.toHaveBeenCalled()
      expect(api.uploadAvatar).toHaveBeenCalledWith(dataUrl)
      expect(onUpdated).toHaveBeenCalledWith(updated)
      expect(screen.getByRole('status').textContent).toBe('Public profile saved.')
    })
  })

  it('deletes the avatar when Remove avatar is clicked and saved', async () => {
    const onUpdated = vi.fn()
    const updated: PlayerDto = { ...basePlayer, avatarUrl: null }
    vi.mocked(api.deleteAvatar).mockResolvedValue(updated)

    render(
      <ProfileView
        player={{ ...basePlayer, avatarUrl: '/api/players/p1/avatar?v=1' }}
        onUpdated={onUpdated}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Remove avatar' }))
    expect(document.querySelector('img.profile-avatar-img')?.getAttribute('src')).toBe('/items/Spy.png')

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(api.updateProfile).not.toHaveBeenCalled()
      expect(api.deleteAvatar).toHaveBeenCalledOnce()
      expect(onUpdated).toHaveBeenCalledWith(updated)
      expect(screen.getByRole('status').textContent).toBe('Public profile saved.')
    })
  })

  it('reports avatar preparation and partial-save errors cleanly', async () => {
    const onUpdated = vi.fn()
    const prepareAvatar = vi
      .fn()
      .mockRejectedValueOnce(new Error('Please choose a PNG, JPEG or WebP image.'))
      .mockResolvedValueOnce('data:image/png;base64,iVBORw0KGgo=')
    const updatedProfile: PlayerDto = { ...basePlayer, name: 'Cash' }
    vi.mocked(api.updateProfile).mockResolvedValue(updatedProfile)
    vi.mocked(api.uploadAvatar).mockRejectedValue(new Error('Upload rejected'))

    render(
      <ProfileView
        player={basePlayer}
        onUpdated={onUpdated}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
        prepareAvatar={prepareAvatar}
      />,
    )

    const input = document.querySelector('#profile-avatar-input') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['gif'], 'me.gif', { type: 'image/gif' })] } })
    expect((await screen.findByRole('alert')).textContent).toBe('Please choose a PNG, JPEG or WebP image.')

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Cash' } })
    fireEvent.change(input, { target: { files: [new File(['png'], 'me.png', { type: 'image/png' })] } })
    await waitFor(() => expect(prepareAvatar).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Your profile details were saved, but updating the avatar failed: Upload rejected',
    )
    expect(onUpdated).toHaveBeenCalledWith(updatedProfile)
  })

  it('cancels a picked draft cleanly when no saved avatar exists without calling deleteAvatar', async () => {
    const prepareAvatar = vi.fn().mockResolvedValue('data:image/png;base64,iVBORw0KGgo=')
    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
        prepareAvatar={prepareAvatar}
      />,
    )

    const input = document.querySelector('#profile-avatar-input') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['png'], 'me.png', { type: 'image/png' })] } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove avatar' })).not.toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Remove avatar' }))
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
    expect(api.deleteAvatar).not.toHaveBeenCalled()
  })

  it('calls onUnauthorized on 401 from uploadAvatar and deleteAvatar', async () => {
    const onUnauthorized = vi.fn()
    const prepareAvatar = vi.fn().mockResolvedValue('data:image/png;base64,iVBORw0KGgo=')
    vi.mocked(api.uploadAvatar).mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Expired'))

    const first = render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
        prepareAvatar={prepareAvatar}
      />,
    )
    const input = document.querySelector('#profile-avatar-input') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['png'], 'me.png', { type: 'image/png' })] } })
    await waitFor(() => expect(prepareAvatar).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1))
    first.unmount()

    vi.mocked(api.deleteAvatar).mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Expired'))
    render(
      <ProfileView
        player={{ ...basePlayer, avatarUrl: '/api/players/p1/avatar?v=1' }}
        onUpdated={vi.fn()}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Remove avatar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(2))
  })
})

describe('ProfileView — Settings', () => {
  it('switches between Dark and Light theme', () => {
    const onSetTheme = vi.fn()
    const { rerender } = render(
      <ProfileView
        player={basePlayer}
        theme="dark"
        onSetTheme={onSetTheme}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    openSection('Settings')
    const nav = screen.getByRole('navigation', { name: 'Profile sections' })
    expect(within(nav).getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByText('Saved in this browser only.')).not.toBeNull()
    expect(screen.queryByLabelText(/Receive email notifications/)).toBeNull()
    const toggle = screen.getByRole('switch', { name: 'Use light theme' })
    const darkButton = screen.getByRole('button', { name: 'Dark' })
    const lightButton = screen.getByRole('button', { name: 'Light' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(darkButton.getAttribute('aria-pressed')).toBe('true')
    expect(lightButton.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(lightButton)
    expect(onSetTheme).toHaveBeenLastCalledWith('light')
    fireEvent.click(toggle)
    expect(onSetTheme).toHaveBeenCalledWith('light')

    rerender(
      <ProfileView
        player={basePlayer}
        theme="light"
        onSetTheme={onSetTheme}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )
    expect(screen.getByRole('switch', { name: 'Use light theme' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Light' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))
    expect(onSetTheme).toHaveBeenLastCalledWith('dark')
    fireEvent.click(screen.getByRole('switch', { name: 'Use light theme' }))
    expect(onSetTheme).toHaveBeenLastCalledWith('dark')
  })

  it('controls Page width and Auto width, saves to localStorage, and updates --app-max-width', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1800 })
    try {
      render(
        <ProfileView
          player={basePlayer}
          onUpdated={vi.fn()}
          onUnauthorized={vi.fn()}
          onBack={vi.fn()}
        />,
      )

      openSection('Settings')
      const page = screen.getByLabelText('Page width') as HTMLInputElement
      const pageAuto = screen.getByRole('switch', { name: 'Auto width' }) as HTMLInputElement
      expect([page.min, page.max, page.step]).toEqual(['60', '100', '1'])
      expect(pageAuto.checked).toBe(true)
      expect(page.disabled).toBe(true)
      expect(page.getAttribute('aria-valuetext')).toBe('Auto')
      expect(page.value).toBe('94')

      fireEvent.click(pageAuto)
      expect(page.disabled).toBe(false)
      expect(parseDisplaySettings(localStorage.getItem(DISPLAY_SETTINGS_KEY))).toMatchObject({ pageWidth: 94 })

      fireEvent.change(page, { target: { value: '99' } })
      expect(page.getAttribute('aria-valuetext')).toBe('99 %')
      expect(parseDisplaySettings(localStorage.getItem(DISPLAY_SETTINGS_KEY))).toMatchObject({ pageWidth: 99 })
      expect(document.documentElement.style.getPropertyValue('--app-max-width')).toBe('max(1200px, 99vw)')

      fireEvent.click(pageAuto)
      expect(parseDisplaySettings(localStorage.getItem(DISPLAY_SETTINGS_KEY))).toMatchObject({ pageWidth: 'auto' })
      expect(document.documentElement.style.getPropertyValue('--app-max-width')).toBe('')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('disables Page width with an explanation on a window narrower than the page minimum', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width: 1200px') }))
    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    openSection('Settings')
    fireEvent.click(screen.getByRole('switch', { name: 'Auto width' }))
    const page = screen.getByLabelText('Page width') as HTMLInputElement
    expect(page.disabled).toBe(true)
    expect(page.getAttribute('aria-describedby')).toBe(screen.getByText(/always uses its full width/).id)
  })

  it('keeps what Auto width stands for current across window resizes, including past the 2200 px cap', () => {
    const innerWidth = window.innerWidth
    const resizeTo = (width: number): void => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
      fireEvent(window, new Event('resize'))
    }
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 2400 })
    try {
      render(
        <ProfileView
          player={basePlayer}
          onUpdated={vi.fn()}
          onUnauthorized={vi.fn()}
          onBack={vi.fn()}
        />,
      )

      openSection('Settings')
      const page = screen.getByLabelText('Page width') as HTMLInputElement
      expect(page.value).toBe('92')
      resizeTo(3000)
      expect(page.value).toBe('73')
      fireEvent.click(screen.getByRole('switch', { name: 'Auto width' }))
      expect(parseDisplaySettings(localStorage.getItem(DISPLAY_SETTINGS_KEY))).toMatchObject({ pageWidth: 73 })
      fireEvent.click(screen.getByRole('switch', { name: 'Auto width' }))
      resizeTo(1800)
      expect(page.value).toBe('94')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('Floating chat is off by default, saves, emits, and stays in sync with external updates', () => {
    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    openSection('Settings')
    const toggle = screen.getByRole('switch', { name: 'Floating chat' }) as HTMLInputElement
    expect(toggle.checked).toBe(false)
    expect(screen.getByText(/Keep Chat as a collapsible window/)).toBeTruthy()

    const heard = vi.fn()
    window.addEventListener('playciv:display-settings', heard)
    fireEvent.click(toggle)
    expect(parseDisplaySettings(localStorage.getItem(DISPLAY_SETTINGS_KEY))).toMatchObject({ floatingChat: true })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(toggle.checked).toBe(true)

    heard.mockClear()
    act(() => saveDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, floatingChat: false }))
    expect(toggle.checked).toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)

    heard.mockClear()
    localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_DISPLAY_SETTINGS, floatingChat: true }))
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: DISPLAY_SETTINGS_KEY })) })
    expect(toggle.checked).toBe(true)
    expect(heard).not.toHaveBeenCalled()
    window.removeEventListener('playciv:display-settings', heard)
  })

  it('reads a saved floatingChat setting and stays enabled on phones', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_DISPLAY_SETTINGS, floatingChat: true }))
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    openSection('Settings')
    const toggle = screen.getByRole('switch', { name: 'Floating chat' }) as HTMLInputElement
    expect(toggle.checked).toBe(true)
    expect(toggle.disabled).toBe(false)
    expect(screen.getByText(/Keep Chat as a collapsible window/)).toBeTruthy()
  })
})

describe('ProfileView — Notifications', () => {
  it('saves disableEmail: true, shows error banner on failure, and calls onUnauthorized on 401', async () => {
    const onUnauthorized = vi.fn()
    vi.mocked(api.updateProfile)
      .mockRejectedValueOnce(new Error('Could not save prefs'))
      .mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'Expired'))
      .mockResolvedValueOnce({ ...basePlayer, disableEmail: true, notifyNewGames: false })

    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
      />,
    )

    openSection('Notifications')
    const receiveBox = screen.getByLabelText(/Receive email notifications/) as HTMLInputElement
    fireEvent.click(receiveBox)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not save prefs')

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(api.updateProfile).toHaveBeenLastCalledWith({ disableEmail: true, notifyNewGames: false })
      expect(screen.getByRole('status').textContent).toBe('Notification settings saved.')
    })
  })

  it('saves email notification preferences and disables new-game alerts when emails are off or missing', async () => {
    const onUpdated = vi.fn()
    const updated: PlayerDto = { ...basePlayer, disableEmail: false, notifyNewGames: true }
    vi.mocked(api.updateProfile).mockResolvedValue(updated)

    const { rerender } = render(
      <ProfileView
        player={basePlayer}
        onUpdated={onUpdated}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )

    openSection('Notifications')
    const nav = screen.getByRole('navigation', { name: 'Profile sections' })
    expect(within(nav).getByRole('button', { name: 'Notifications' }).getAttribute('aria-current')).toBe('page')
    expect((screen.getByLabelText(/Receive email notifications/) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText(/Email me when a new public game is created/) as HTMLInputElement).checked).toBe(false)

    fireEvent.click(screen.getByLabelText(/Email me when a new public game is created/))
    openSection('Settings')
    openSection('Notifications')
    const receiveBox = screen.getByLabelText(/Receive email notifications/) as HTMLInputElement
    const newGamesBox = screen.getByLabelText(/Email me when a new public game is created/) as HTMLInputElement
    expect(newGamesBox.checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(api.updateProfile).toHaveBeenCalledWith({ disableEmail: false, notifyNewGames: true })
      expect(onUpdated).toHaveBeenCalledWith(updated)
      expect(screen.getByRole('status').textContent).toBe('Notification settings saved.')
    })

    fireEvent.click(receiveBox)
    expect(newGamesBox.disabled).toBe(true)

    rerender(
      <ProfileView
        player={{ ...basePlayer, email: null }}
        onUpdated={onUpdated}
        onUnauthorized={vi.fn()}
        onBack={vi.fn()}
      />,
    )
    expect(screen.getByText(/Your account has no email address set/)).not.toBeNull()
    expect(newGamesBox.disabled).toBe(true)
  })
})

describe('ProfileView — Credentials', () => {
  it('updates username and reports wrong password errors without signing out', async () => {
    const onUpdated = vi.fn()
    const onUnauthorized = vi.fn()
    const updated: PlayerDto = { ...basePlayer, username: 'newcash' }
    vi.mocked(api.updateUsername)
      .mockRejectedValueOnce(new ApiError(403, 'INVALID_PASSWORD', 'Current password is incorrect'))
      .mockResolvedValueOnce(updated)

    render(
      <ProfileView
        player={basePlayer}
        onUpdated={onUpdated}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
      />,
    )

    openSection('Credentials')
    const form = screen.getByRole('button', { name: 'Update username' }).closest('form') as HTMLFormElement
    fireEvent.change(within(form).getByLabelText('Username'), { target: { value: 'newcash' } })
    fireEvent.change(within(form).getByLabelText('Current password'), { target: { value: 'wrong' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update username' }))

    expect((await within(form).findByRole('alert')).textContent).toBe('Current password is incorrect')
    expect(onUnauthorized).not.toHaveBeenCalled()

    fireEvent.change(within(form).getByLabelText('Current password'), { target: { value: 'secret' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update username' }))

    await waitFor(() => {
      expect(api.updateUsername).toHaveBeenLastCalledWith('newcash', 'secret')
      expect(onUpdated).toHaveBeenCalledWith(updated)
      expect(within(form).getByRole('status').textContent).toBe('Username updated.')
      expect((within(form).getByLabelText('Current password') as HTMLInputElement).value).toBe('')
    })

    // Default name follows username rename when omitted from response.
    openSection('Public')
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('newcash')
  })

  it('preserves custom name on rename and handles 409 conflict and 401 on username update', async () => {
    const onUnauthorized = vi.fn()
    vi.mocked(api.updateUsername)
      .mockRejectedValueOnce(new ApiError(409, 'USERNAME_TAKEN', 'Username taken is already in use'))
      .mockResolvedValueOnce({ ...basePlayer, username: 'renamed', name: 'My Custom Name' })
      .mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'Expired'))

    const { rerender } = render(
      <ProfileView
        player={{ ...basePlayer, name: 'My Custom Name' }}
        onUpdated={vi.fn()}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
      />,
    )

    openSection('Credentials')
    const form = screen.getByRole('button', { name: 'Update username' }).closest('form') as HTMLFormElement
    fireEvent.change(within(form).getByLabelText('Username'), { target: { value: 'taken' } })
    fireEvent.change(within(form).getByLabelText('Current password'), { target: { value: 'secret' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update username' }))
    expect((await within(form).findByRole('alert')).textContent).toBe('Username taken is already in use')
    expect(onUnauthorized).not.toHaveBeenCalled()

    fireEvent.change(within(form).getByLabelText('Username'), { target: { value: 'renamed' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update username' }))
    await waitFor(() => expect(within(form).getByRole('status').textContent).toBe('Username updated.'))

    rerender(
      <ProfileView
        player={{ ...basePlayer, username: 'renamed', name: 'My Custom Name' }}
        onUpdated={vi.fn()}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
      />,
    )
    fireEvent.change(within(form).getByLabelText('Username'), { target: { value: 'another' } })
    fireEvent.change(within(form).getByLabelText('Current password'), { target: { value: 'secret' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update username' }))
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())

    openSection('Public')
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('My Custom Name')
  })

  it('updates and clears email, reflects !hasEmail in Notifications, and reports 403 and 401', async () => {
    const onUnauthorized = vi.fn()
    const cleared: PlayerDto = { ...basePlayer, email: null }
    vi.mocked(api.updateEmail)
      .mockRejectedValueOnce(new ApiError(403, 'INVALID_PASSWORD', 'Current password is incorrect'))
      .mockResolvedValueOnce(cleared)
      .mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'Expired'))

    const { rerender } = render(
      <ProfileView
        player={basePlayer}
        onUpdated={(next) => {
          rerender(
            <ProfileView
              player={next}
              onUpdated={vi.fn()}
              onUnauthorized={onUnauthorized}
              onBack={vi.fn()}
            />,
          )
        }}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
      />,
    )

    openSection('Credentials')
    const form = screen.getByRole('button', { name: 'Update email' }).closest('form') as HTMLFormElement
    expect(form.hasAttribute('novalidate')).toBe(true)
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: '' } })
    fireEvent.change(within(form).getByLabelText('Current password'), { target: { value: 'wrong' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update email' }))

    expect((await within(form).findByRole('alert')).textContent).toBe('Current password is incorrect')
    expect(onUnauthorized).not.toHaveBeenCalled()

    fireEvent.change(within(form).getByLabelText('Current password'), { target: { value: 'secret' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update email' }))

    await waitFor(() => {
      expect(api.updateEmail).toHaveBeenLastCalledWith('', 'secret')
      expect(within(form).getByRole('status').textContent).toBe('Email updated.')
      expect((within(form).getByLabelText('Current password') as HTMLInputElement).value).toBe('')
    })

    openSection('Notifications')
    expect(screen.getByText(/Your account has no email address set/)).not.toBeNull()
    expect(
      (screen.getByLabelText(/Email me when a new public game is created/) as HTMLInputElement).disabled,
    ).toBe(true)

    openSection('Credentials')
    const emailFormAfter = screen.getByRole('button', { name: 'Update email' }).closest('form') as HTMLFormElement
    fireEvent.change(within(emailFormAfter).getByLabelText('Email'), { target: { value: 'other@example.com' } })
    fireEvent.change(within(emailFormAfter).getByLabelText('Current password'), { target: { value: 'secret' } })
    fireEvent.click(within(emailFormAfter).getByRole('button', { name: 'Update email' }))
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())
  })

  it('validates short password and confirmation, clears fields on success, and reports 403 and 401', async () => {
    const onUnauthorized = vi.fn()
    vi.mocked(api.updatePassword)
      .mockRejectedValueOnce(new ApiError(403, 'INVALID_PASSWORD', 'Current password is incorrect'))
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'Expired'))

    render(
      <ProfileView
        player={basePlayer}
        onUpdated={vi.fn()}
        onUnauthorized={onUnauthorized}
        onBack={vi.fn()}
      />,
    )

    openSection('Credentials')
    const form = screen.getByRole('button', { name: 'Update password' }).closest('form') as HTMLFormElement
    expect(form.hasAttribute('novalidate')).toBe(true)

    fireEvent.change(within(form).getByLabelText('Current password'), { target: { value: 'oldpass' } })
    fireEvent.change(within(form).getByLabelText('New password'), { target: { value: 'abc' } })
    fireEvent.change(within(form).getByLabelText('Confirm new password'), { target: { value: 'abc' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update password' }))
    expect((await within(form).findByRole('alert')).textContent).toBe('Password must be at least 4 characters.')
    expect(api.updatePassword).not.toHaveBeenCalled()

    fireEvent.change(within(form).getByLabelText('New password'), { target: { value: 'newpass' } })
    fireEvent.change(within(form).getByLabelText('Confirm new password'), { target: { value: 'different' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update password' }))

    expect((await within(form).findByRole('alert')).textContent).toBe('New passwords do not match.')
    expect(api.updatePassword).not.toHaveBeenCalled()

    fireEvent.change(within(form).getByLabelText('Confirm new password'), { target: { value: 'newpass' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update password' }))
    expect((await within(form).findByRole('alert')).textContent).toBe('Current password is incorrect')
    expect(onUnauthorized).not.toHaveBeenCalled()

    fireEvent.click(within(form).getByRole('button', { name: 'Update password' }))
    await waitFor(() => {
      expect(api.updatePassword).toHaveBeenLastCalledWith('oldpass', 'newpass')
      expect(within(form).getByRole('status').textContent).toBe('Password updated. Your other devices are signed out.')
      expect((within(form).getByLabelText('Current password') as HTMLInputElement).value).toBe('')
      expect((within(form).getByLabelText('New password') as HTMLInputElement).value).toBe('')
      expect((within(form).getByLabelText('Confirm new password') as HTMLInputElement).value).toBe('')
    })

    fireEvent.change(within(form).getByLabelText('Current password'), { target: { value: 'newpass' } })
    fireEvent.change(within(form).getByLabelText('New password'), { target: { value: 'nextpass' } })
    fireEvent.change(within(form).getByLabelText('Confirm new password'), { target: { value: 'nextpass' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Update password' }))
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())
  })
})
