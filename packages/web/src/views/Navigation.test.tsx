// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Navigation } from './Navigation.js'
import type { GameMenuActions } from './Navigation.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const user = { id: 'p1', username: 'cash1981', email: null, role: 'user' as const, disabled: false }
const admin = { id: 'a1', username: 'admin', email: null, role: 'admin' as const, disabled: false }

type Player = (typeof user | typeof admin) & { readonly avatarUrl?: string | null } | null

function menu(
  overrides: {
    player?: Player
    screen?: 'lobby' | 'admin' | 'profile' | 'highscore' | 'faq' | 'about' | 'game'
    game?: GameMenuActions | null
    onNavigate?: (path: string) => void
    onSignIn?: () => void
    onSignOut?: () => void
  } = {},
): React.JSX.Element {
  return (
    <Navigation
      player={overrides.player === undefined ? null : overrides.player}
      screen={overrides.screen ?? 'lobby'}
      onNavigate={overrides.onNavigate ?? vi.fn()}
      onSignIn={overrides.onSignIn ?? vi.fn()}
      onSignOut={overrides.onSignOut ?? vi.fn()}
      game={overrides.game ?? null}
    />
  )
}

const hamburger = (): HTMLElement => screen.getByRole('button', { name: 'Menu' })
const closeButton = (): HTMLElement => screen.getByRole('button', { name: 'Close menu' })
const isOpen = (): boolean => document.querySelector('.nav-sheet') !== null

/** Opens the menu the way a user does, with the hamburger. */
function openMenu(): void {
  fireEvent.click(hamburger())
}

/** Folds out a submenu of the open menu: 'Docs', 'Rules' or 'Actions'. */
function openSubmenu(name: 'Docs' | 'Rules' | 'Actions'): void {
  fireEvent.click(screen.getByRole('button', { name }))
}

/** The End game fields, for tests that are not about it. */
const noEnd = {
  canEnd: false,
  endDisabled: false,
  endPlayers: [] as readonly string[],
  onEnd: vi.fn(),
}

const gameMenu = (overrides: Partial<GameMenuActions> = {}): GameMenuActions => ({
  canWithdraw: true,
  withdrawDisabled: false,
  onWithdraw: vi.fn(),
  canDelete: true,
  deleteDisabled: false,
  onDelete: vi.fn(),
  canEnd: true,
  endDisabled: false,
  endPlayers: ['cash1981', 's3s3', 'ola'],
  onEnd: vi.fn(),
  ...overrides,
})

describe('Navigation hamburger menu', () => {
  it('keeps the site links inside one menu that starts closed, with an avatar account menu in the header', () => {
    const onNavigate = vi.fn()
    const onSignOut = vi.fn()
    render(menu({ player: user, onNavigate, onSignOut }))

    expect(hamburger().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('navigation')).toBeNull()
    const headerAccount = document.querySelector('.topbar-account') as HTMLElement
    const avatarButton = within(headerAccount).getByRole('button', { name: 'cash1981' })
    expect(avatarButton.getAttribute('aria-expanded')).toBe('false')
    expect(avatarButton.querySelector('img.topbar-avatar')?.getAttribute('src')).toBe('/items/Spy.png')
    expect(within(headerAccount).queryByRole('link', { name: 'cash1981' })).toBeNull()
    expect(within(headerAccount).queryByRole('button', { name: 'Sign out' })).toBeNull()

    fireEvent.click(avatarButton)
    expect(avatarButton.getAttribute('aria-expanded')).toBe('true')
    const accountMenu = within(headerAccount).getByRole('group', { name: 'Account' })
    expect(accountMenu.querySelector('.account-menu-header')?.textContent).toBe('cash1981')
    expect(within(accountMenu).queryByRole('link', { name: 'cash1981' })).toBeNull()
    const profileLink = within(accountMenu).getByRole('link', { name: 'Profile' })
    expect(profileLink.getAttribute('href')).toBe('/profile')
    fireEvent.click(profileLink)
    expect(onNavigate).toHaveBeenCalledWith('/profile')
    expect(within(headerAccount).queryByRole('group', { name: 'Account' })).toBeNull()

    fireEvent.click(avatarButton)
    fireEvent.click(within(headerAccount).getByRole('button', { name: 'Sign out' }))
    expect(onSignOut).toHaveBeenCalledOnce()
    expect(within(headerAccount).queryByRole('group', { name: 'Account' })).toBeNull()

    openMenu()

    expect(hamburger().getAttribute('aria-expanded')).toBe('true')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).getByRole('link', { name: 'FAQ' })).not.toBeNull()
    expect(within(nav).getByRole('link', { name: 'About' })).not.toBeNull()
    expect(within(nav).getByRole('link', { name: 'Highscore' })).not.toBeNull()
    expect(within(nav).getByRole('button', { name: 'Docs' })).not.toBeNull()
    expect(within(nav).getByRole('button', { name: 'Rules' })).not.toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Great persons' })).toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Culture cards' })).toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Wonders' })).toBeNull()
    const sheet = document.querySelector('#main-menu-sheet') as HTMLElement
    expect(document.querySelector('.nav-footer')).toBeNull()
    expect(within(sheet).queryByText('cash1981')).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Sign out' })).toBeNull()
  })

  it('opens and closes with the hamburger', () => {
    render(menu())

    openMenu()
    expect(isOpen()).toBe(true)
    fireEvent.click(hamburger())
    expect(isOpen()).toBe(false)
  })

  it('has a header with a close button that sits outside the scrolling list', () => {
    render(menu())
    openMenu()

    const sheet = document.querySelector('.nav-sheet') as HTMLElement
    const header = sheet.querySelector('.nav-sheet-header') as HTMLElement
    const body = sheet.querySelector('.nav-sheet-body') as HTMLElement
    // The header is a sibling of the scrolling body, not inside it, so it stays
    // in view however far the list is scrolled.
    expect(header.parentElement).toBe(sheet)
    expect(body.parentElement).toBe(sheet)
    expect(header.contains(closeButton())).toBe(true)
    expect(body.contains(closeButton())).toBe(false)
    expect(within(header).getByText('Menu')).not.toBeNull()
  })

  it('the close button closes the menu and returns focus to the hamburger', () => {
    render(menu())
    openMenu()

    fireEvent.click(closeButton())

    expect(isOpen()).toBe(false)
    expect(hamburger().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(hamburger())
  })

  it('moves focus to the close button when the menu opens', () => {
    render(menu())
    openMenu()
    expect(document.activeElement).toBe(closeButton())
  })

  it('Escape closes the menu and returns focus to the hamburger', () => {
    render(menu())
    openMenu()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(hamburger())
  })

  it('closes when the page outside the menu is pressed, but not on a press inside it', () => {
    render(menu())
    openMenu()

    fireEvent.pointerDown(screen.getByRole('link', { name: 'FAQ' }))
    expect(isOpen()).toBe(true)

    fireEvent.pointerDown(document.body)
    expect(isOpen()).toBe(false)
  })

  it('closes the menu after a link inside it is used', () => {
    const onNavigate = vi.fn()
    render(menu({ onNavigate }))
    openMenu()

    fireEvent.click(screen.getByRole('link', { name: 'Highscore' }))

    expect(onNavigate).toHaveBeenCalledWith('/highscore')
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(hamburger())
  })

  it('closes the menu after a rules link is chosen', () => {
    render(menu())
    openMenu()
    openSubmenu('Rules')

    // jsdom does not follow links; the click is what the menu reacts to.
    fireEvent.click(screen.getByRole('link', { name: 'Base game' }))

    expect(isOpen()).toBe(false)
  })

  it('does not close the menu when a submenu is toggled', () => {
    render(menu())
    openMenu()
    const rules = screen.getByRole('button', { name: 'Rules' })

    fireEvent.click(rules)
    expect(rules.getAttribute('aria-expanded')).toBe('true')
    expect(isOpen()).toBe(true)

    fireEvent.click(rules)
    expect(rules.getAttribute('aria-expanded')).toBe('false')
    expect(isOpen()).toBe(true)
  })

  it('has no "Back to games" button, since the brand link already goes home', () => {
    render(menu({ player: user, screen: 'game' }))
    openMenu()

    expect(screen.queryByRole('button', { name: 'Back to games' })).toBeNull()
  })
})

describe('Navigation footer', () => {
  it('omits the menu footer and theme toggle for a regular user', () => {
    render(menu({ player: user }))
    openMenu()

    const sheet = document.querySelector('#main-menu-sheet') as HTMLElement
    expect(document.querySelector('.nav-footer')).toBeNull()
    expect(within(sheet).queryByText('cash1981')).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Sign out' })).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Admin' })).toBeNull()
    expect(within(sheet).queryByRole('button', { name: /theme/i })).toBeNull()
  })

  it('offers Admin to an admin, except on the admin page itself', () => {
    const onNavigate = vi.fn()
    const { unmount } = render(menu({ player: admin, onNavigate }))
    openMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Admin' }))
    expect(onNavigate).toHaveBeenCalledWith('/admin')
    unmount()

    render(menu({ player: admin, screen: 'admin' }))
    openMenu()
    expect(screen.queryByRole('button', { name: 'Admin' })).toBeNull()
    expect(document.querySelector('.nav-footer')).toBeNull()
  })

  it('shows Sign in in the header when nobody is signed in, and keeps it and theme out of the menu', () => {
    const onSignIn = vi.fn()
    render(menu({ player: null, onSignIn }))

    const headerAccount = document.querySelector('.topbar-account') as HTMLElement
    expect(within(headerAccount).queryByRole('button', { name: 'Sign out' })).toBeNull()
    fireEvent.click(within(headerAccount).getByRole('button', { name: 'Sign in' }))
    expect(onSignIn).toHaveBeenCalledOnce()

    openMenu()
    const sheet = document.querySelector('#main-menu-sheet') as HTMLElement
    expect(document.querySelector('.nav-footer')).toBeNull()
    expect(within(sheet).queryByText('Not signed in')).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Sign in' })).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Sign out' })).toBeNull()
    expect(within(sheet).queryByRole('button', { name: /theme/i })).toBeNull()
  })

  it('shows the player avatar when set, marks the profile link current, and closes on Escape or outside press', () => {
    render(menu({ player: { ...user, avatarUrl: '/api/players/p1/avatar?v=1' }, screen: 'profile' }))
    const headerAccount = document.querySelector('.topbar-account') as HTMLElement
    const avatarButton = within(headerAccount).getByRole('button', { name: 'cash1981' })
    const avatarImg = avatarButton.querySelector('img.topbar-avatar') as HTMLImageElement
    expect(avatarImg.getAttribute('src')).toBe('/api/players/p1/avatar?v=1')
    expect(avatarButton.getAttribute('aria-controls')).toBe('account-menu-sheet')
    fireEvent.error(avatarImg)
    expect(avatarImg.getAttribute('src')).toBe('/items/Spy.png')

    avatarButton.focus()
    fireEvent.click(avatarButton)
    expect(within(headerAccount).getByRole('link', { name: 'Profile' }).getAttribute('aria-current')).toBe('page')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(within(headerAccount).queryByRole('group', { name: 'Account' })).toBeNull()
    expect(document.activeElement).toBe(avatarButton)

    fireEvent.click(avatarButton)
    const sheet = within(headerAccount).getByRole('group', { name: 'Account' })
    expect(sheet).not.toBeNull()
    fireEvent.pointerDown(sheet)
    expect(within(headerAccount).getByRole('group', { name: 'Account' })).not.toBeNull()
    fireEvent.pointerDown(document.body)
    expect(within(headerAccount).queryByRole('group', { name: 'Account' })).toBeNull()
  })

  it('closes the account menu when the hamburger menu opens and vice versa', () => {
    render(menu({ player: user }))
    const headerAccount = document.querySelector('.topbar-account') as HTMLElement
    const avatarButton = within(headerAccount).getByRole('button', { name: 'cash1981' })

    fireEvent.click(avatarButton)
    expect(within(headerAccount).getByRole('group', { name: 'Account' })).not.toBeNull()

    openMenu()
    expect(isOpen()).toBe(true)
    expect(within(headerAccount).queryByRole('group', { name: 'Account' })).toBeNull()

    fireEvent.click(avatarButton)
    expect(isOpen()).toBe(false)
    expect(within(headerAccount).getByRole('group', { name: 'Account' })).not.toBeNull()
  })
})

describe('Navigation Rules submenu', () => {
  it('is a disclosure button, closed at first, named Rules', () => {
    render(menu())
    openMenu()

    const rules = screen.getByRole('button', { name: 'Rules' })
    expect(rules.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('link', { name: 'Base game' })).toBeNull()
    expect(screen.queryByText('Rules and help')).toBeNull()
  })

  it('folds out inline, inside the navigation, with three labelled groups', () => {
    render(menu())
    openMenu()
    openSubmenu('Rules')

    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const submenu = within(nav).getByRole('group', { name: 'Rules' })
    const groups = within(submenu)
      .getAllByRole('group')
      .map((group) => ({
        label: group.getAttribute('aria-label'),
        links: within(group)
          .getAllByRole('link')
          .map((link) => link.textContent),
      }))

    expect(groups).toEqual([
      { label: 'Rulebooks', links: ['Base game', 'Fame and Fortune', 'Wisdom and Warfare'] },
      { label: 'Help', links: ['Official FAQ 2.0', 'Unofficial rules summary'] },
      { label: 'Charts (F&F / W&W)', links: ['Overview', 'Tech overview'] },
    ])
    expect(within(submenu).getByText('Rulebooks')).not.toBeNull()
  })

  it('keeps every link on the file it pointed at before, in a new tab', () => {
    render(menu())
    openMenu()
    openSubmenu('Rules')

    const hrefs: Record<string, string> = {
      'Base game': '/help/civilization-rules.pdf',
      'Fame and Fortune': '/help/civ-fame-and-fortune-rules.pdf',
      'Wisdom and Warfare': '/help/CI03_WW_Rulebook.pdf',
      'Official FAQ 2.0': '/help/Civilization FAQ_v2.0.pdf',
      'Unofficial rules summary':
        'https://boardgamegeek.com/thread/1111649/civilization-summary-official-and-unofficial-rules',
      Overview: '/help/Civ_Tech_FF-WW.-1.jpg',
      'Tech overview': '/help/Civ_Tech_FF-WW.-2.jpg',
    }
    for (const [name, href] of Object.entries(hrefs)) {
      const link = screen.getByRole('link', { name })
      expect(link.getAttribute('href')).toBe(href)
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
      expect(link.querySelector('svg.nav-external')).not.toBeNull()
    }
  })

  it('keeps only one submenu open at a time', () => {
    render(menu({ player: user, screen: 'game', game: gameMenu() }))
    openMenu()

    openSubmenu('Rules')
    expect(screen.getByRole('link', { name: 'Base game' })).not.toBeNull()

    openSubmenu('Actions')
    expect(screen.queryByRole('link', { name: 'Base game' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Rules' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'Actions' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('starts folded again the next time the menu opens', () => {
    render(menu())
    openMenu()
    openSubmenu('Rules')
    fireEvent.click(closeButton())

    openMenu()

    expect(screen.getByRole('button', { name: 'Rules' }).getAttribute('aria-expanded')).toBe('false')
  })
})

describe('Navigation Actions submenu', () => {
  it('does not come back folded out after the game page went away and returned', () => {
    const game = gameMenu()
    const { rerender } = render(menu({ player: user, screen: 'game', game }))
    openMenu()
    openSubmenu('Actions')
    expect(screen.getByRole('button', { name: 'End game' })).toBeTruthy()

    rerender(menu({ player: user, screen: 'lobby', game: null }))
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull()

    rerender(menu({ player: user, screen: 'game', game }))
    expect(screen.getByRole('button', { name: 'Actions' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'End game' })).toBeNull()
  })

  it('is absent when no game page is showing', () => {
    render(menu({ player: user }))
    openMenu()

    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete game' })).toBeNull()
    expect(screen.queryByText('Game')).toBeNull()
  })

  it('folds out Withdraw, End game and Delete game inline when the creator opens it', () => {
    render(menu({ player: user, screen: 'game', game: gameMenu() }))
    openMenu()

    const toggle = screen.getByRole('button', { name: 'Actions' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull()

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(isOpen()).toBe(true)
    const submenu = screen.getByRole('group', { name: 'Actions' })
    expect(within(submenu).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Withdraw',
      'End game',
      'Delete game',
    ])
  })

  it('offers Withdraw, confirmed before it fires, but not Delete for a non-owner', () => {
    const onWithdraw = vi.fn()
    const onDelete = vi.fn()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(
      menu({
        player: user,
        screen: 'game',
        game: { canWithdraw: true, withdrawDisabled: false, onWithdraw, canDelete: false, deleteDisabled: false, onDelete, ...noEnd },
      }),
    )
    openMenu()
    openSubmenu('Actions')

    expect(screen.queryByRole('button', { name: 'Delete game' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'End game' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }))
    expect(window.confirm).toHaveBeenCalledWith('Withdraw from this game?')
    expect(onWithdraw).toHaveBeenCalledOnce()
    expect(isOpen()).toBe(false)
  })

  it('skips the action when the confirmation is declined', () => {
    const onDelete = vi.fn()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      menu({
        player: admin,
        screen: 'game',
        game: { canWithdraw: true, withdrawDisabled: false, onWithdraw: vi.fn(), canDelete: true, deleteDisabled: false, onDelete, ...noEnd },
      }),
    )
    openMenu()
    openSubmenu('Actions')

    fireEvent.click(screen.getByRole('button', { name: 'Delete game' }))

    expect(window.confirm).toHaveBeenCalledWith('Delete this game permanently?')
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('confirms Delete game before it fires', () => {
    const onDelete = vi.fn()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(menu({ player: admin, screen: 'game', game: gameMenu({ onDelete }) }))
    openMenu()
    openSubmenu('Actions')

    fireEvent.click(screen.getByRole('button', { name: 'Delete game' }))

    expect(onDelete).toHaveBeenCalledOnce()
  })

  it('disables Withdraw/Delete exactly as `withdrawDisabled`/`deleteDisabled` say', () => {
    render(
      menu({
        player: admin,
        screen: 'game',
        game: { canWithdraw: true, withdrawDisabled: true, onWithdraw: vi.fn(), canDelete: true, deleteDisabled: false, onDelete: vi.fn(), ...noEnd },
      }),
    )
    openMenu()
    openSubmenu('Actions')

    expect((screen.getByRole('button', { name: 'Withdraw' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Delete game' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('offers Delete but not Withdraw to an admin who never joined the game', () => {
    render(
      menu({
        player: admin,
        screen: 'game',
        game: { canWithdraw: false, withdrawDisabled: true, onWithdraw: vi.fn(), canDelete: true, deleteDisabled: false, onDelete: vi.fn(), ...noEnd },
      }),
    )
    openMenu()
    openSubmenu('Actions')

    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete game' })).not.toBeNull()
  })
})

describe('Navigation brand', () => {
  it('shows the coin icon beside the wordmark, both linking home', () => {
    render(
      <Navigation
        player={null}
        screen="lobby"
        onNavigate={vi.fn()}
        onSignIn={vi.fn()}
        onSignOut={vi.fn()}
      />,
    )

    const brand = screen.getByRole('link', { name: /Civilization playciv/i })
    expect(brand.getAttribute('href')).toBe('/')

    const icon = brand.querySelector('img.brand-icon')
    expect(icon?.getAttribute('src')).toBe('/favicon.ico')
    expect(icon?.getAttribute('alt')).toBe('')
  })
})

describe('Navigation Docs submenu', () => {
  it('is a disclosure button, closed at first, folding out Great persons, Culture cards and Wonders inline', () => {
    render(menu())
    openMenu()

    const docs = screen.getByRole('button', { name: 'Docs' })
    expect(docs.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Great persons' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Culture cards' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Wonders' })).toBeNull()

    fireEvent.click(docs)

    expect(docs.getAttribute('aria-expanded')).toBe('true')
    expect(isOpen()).toBe(true)
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const submenu = within(nav).getByRole('group', { name: 'Docs' })
    expect(within(submenu).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Great persons',
      'Culture cards',
      'Wonders',
    ])
  })

  it('keeps only one submenu open across Docs, Rules and Actions', () => {
    render(menu({ player: user, screen: 'game', game: gameMenu() }))
    openMenu()

    openSubmenu('Docs')
    expect(screen.getByRole('button', { name: 'Culture cards' })).not.toBeNull()

    openSubmenu('Rules')
    expect(screen.queryByRole('button', { name: 'Culture cards' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Docs' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'Rules' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('starts folded again the next time the menu opens', () => {
    render(menu())
    openMenu()
    openSubmenu('Docs')
    fireEvent.click(closeButton())

    openMenu()

    expect(screen.getByRole('button', { name: 'Docs' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Great persons' })).toBeNull()
  })

  it.each([
    ['signed out', null],
    ['signed in', user],
  ])('offers all three Docs items when %s', (_label, player) => {
    render(menu({ player }))
    openMenu()
    openSubmenu('Docs')
    expect(screen.getByRole('button', { name: 'Great persons' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Culture cards' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Wonders' })).not.toBeNull()
  })

  it.each([
    ['Great persons', 'Great persons'],
    ['Culture cards', 'Culture cards'],
    ['Wonders', 'Wonders'],
  ])('opens %s dialog outside the closed menu and returns focus to the hamburger on Escape', (buttonName, dialogTitle) => {
    render(menu())
    openMenu()
    openSubmenu('Docs')

    fireEvent.click(screen.getByRole('button', { name: buttonName }))

    expect(isOpen()).toBe(false)
    const dialog = screen.getByRole('dialog', { name: dialogTitle })
    expect(dialog.closest('.nav-sheet')).toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    // The opener is in the closed menu, so focus goes to the hamburger.
    expect(document.activeElement).toBe(hamburger())
  })
})

describe('Navigation end game dialog', () => {
  const menuElement = (game: GameMenuActions): React.JSX.Element =>
    menu({ player: user, screen: 'game', game })

  /** Opens the menu and its Actions submenu, then clicks End game. */
  const openDialog = (): HTMLElement => {
    openMenu()
    openSubmenu('Actions')
    fireEvent.click(screen.getByRole('button', { name: 'End game' }))
    return screen.getByRole('dialog', { name: 'End game' })
  }

  it('has no End game button when `canEnd` is false', () => {
    render(menuElement(gameMenu({ canEnd: false })))
    openMenu()
    openSubmenu('Actions')
    expect(screen.queryByRole('button', { name: 'End game' })).toBeNull()
  })

  it('opens a dialog listing No winner first, then every player', () => {
    render(menuElement(gameMenu()))

    const dialog = openDialog()

    // The dialog lives outside the closed menu, so it stays visible.
    expect(isOpen()).toBe(false)
    expect(dialog.closest('.nav-sheet')).toBeNull()
    const options = within(dialog).getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['No winner', 'cash1981', 's3s3', 'ola'])
    expect((within(dialog).getByRole('combobox', { name: 'Winner' }) as HTMLSelectElement).value).toBe('')
  })

  it('ends the game with the chosen winner and closes the dialog', () => {
    const onEnd = vi.fn()
    render(menuElement(gameMenu({ onEnd })))
    const dialog = openDialog()

    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Winner' }), { target: { value: 's3s3' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'End game' }))

    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd).toHaveBeenCalledWith('s3s3')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ends the game with no winner when No winner is kept', () => {
    const onEnd = vi.fn()
    render(menuElement(gameMenu({ onEnd })))
    const dialog = openDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'End game' }))

    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd).toHaveBeenCalledWith(undefined)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Cancel closes the dialog without ending the game', () => {
    const onEnd = vi.fn()
    render(menuElement(gameMenu({ onEnd })))
    const dialog = openDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(onEnd).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(hamburger())
  })

  it('Escape closes the dialog without ending the game', () => {
    const onEnd = vi.fn()
    render(menuElement(gameMenu({ onEnd })))
    openDialog()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onEnd).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('disables the menu button while busy', () => {
    render(menuElement(gameMenu({ endDisabled: true })))
    openMenu()
    openSubmenu('Actions')
    expect((screen.getByRole('button', { name: 'End game' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('disables the confirm button if a busy state starts while the dialog is open', () => {
    const { rerender } = render(menuElement(gameMenu()))
    openDialog()

    rerender(menuElement(gameMenu({ endDisabled: true })))

    const dialog = screen.getByRole('dialog', { name: 'End game' })
    expect((within(dialog).getByRole('button', { name: 'End game' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('closes the dialog when the game can no longer be ended', () => {
    const { rerender } = render(menuElement(gameMenu()))
    openDialog()

    rerender(menuElement(gameMenu({ canEnd: false })))

    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
