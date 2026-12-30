// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

import { Navigation } from './Navigation.js'
import type { GameMenuActions } from './Navigation.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const user = { id: 'p1', username: 'cash1981', email: null, role: 'user' as const, disabled: false }
const admin = { id: 'a1', username: 'admin', email: null, role: 'admin' as const, disabled: false }

type Player = ((typeof user | typeof admin) & { readonly avatarUrl?: string | null }) | null

function menu(
  overrides: {
    player?: Player
    screen?: 'lobby' | 'admin' | 'profile' | 'highscore' | 'faq' | 'news' | 'about' | 'game'
    theme?: 'dark' | 'light'
    game?: GameMenuActions | null
    onNavigate?: (path: string) => void
    onSignIn?: () => void
    onSignOut?: () => void
    onToggleTheme?: () => void
  } = {},
): React.JSX.Element {
  return (
    <Navigation
      player={overrides.player === undefined ? null : overrides.player}
      screen={overrides.screen ?? 'lobby'}
      theme={overrides.theme ?? 'dark'}
      onNavigate={overrides.onNavigate ?? vi.fn()}
      onSignIn={overrides.onSignIn ?? vi.fn()}
      onSignOut={overrides.onSignOut ?? vi.fn()}
      onToggleTheme={overrides.onToggleTheme ?? vi.fn()}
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

/** Folds out a submenu of the open menu: 'Docs', 'Help' or 'Actions'. */
function openSubmenu(name: 'Docs' | 'Help' | 'Actions'): void {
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
  it('keeps the site links and account actions inside one menu that starts closed', () => {
    render(menu({ player: user }))

    expect(hamburger().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()

    openMenu()

    expect(hamburger().getAttribute('aria-expanded')).toBe('true')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).getByRole('link', { name: 'Highscore' })).not.toBeNull()
    expect(within(nav).getByRole('button', { name: 'Docs' })).not.toBeNull()
    expect(within(nav).getByRole('button', { name: 'Help' })).not.toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Great persons' })).toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Culture cards' })).toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Wonders' })).toBeNull()
    expect(within(nav).queryByRole('button', { name: 'Huts & villages' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign out' }).closest('.nav-footer')).not.toBeNull()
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

    fireEvent.pointerDown(screen.getByRole('link', { name: 'News' }))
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
    openSubmenu('Help')

    // jsdom does not follow links; the click is what the menu reacts to.
    fireEvent.click(screen.getByRole('link', { name: 'Base game' }))

    expect(isOpen()).toBe(false)
  })

  it('does not close the menu when a submenu is toggled', () => {
    render(menu())
    openMenu()
    const rules = screen.getByRole('button', { name: 'Help' })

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
  it('shows the theme toggle, the username and Sign out for a signed-in user, and no Admin', () => {
    const onToggleTheme = vi.fn()
    const onSignOut = vi.fn()
    render(menu({ player: user, theme: 'dark', onToggleTheme, onSignOut }))
    openMenu()

    const footer = document.querySelector('.nav-footer') as HTMLElement
    expect(within(footer).getByText('cash1981')).not.toBeNull()
    expect(within(footer).queryByRole('button', { name: 'Admin' })).toBeNull()

    fireEvent.click(within(footer).getByRole('button', { name: 'Switch to light theme' }))
    expect(onToggleTheme).toHaveBeenCalledOnce()
    expect(isOpen()).toBe(false)

    openMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(onSignOut).toHaveBeenCalledOnce()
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
  })

  it('says so when nobody is signed in, offers Sign in, and has no Sign out', () => {
    const onSignIn = vi.fn()
    render(menu({ player: null, theme: 'light', onSignIn }))
    openMenu()

    const footer = document.querySelector('.nav-footer') as HTMLElement
    expect(within(footer).getByText('Not signed in')).not.toBeNull()
    expect(within(footer).queryByRole('button', { name: 'Sign out' })).toBeNull()
    expect(within(footer).getByRole('button', { name: 'Switch to dark theme' }).textContent).toBe('Dark theme')

    fireEvent.click(within(footer).getByRole('button', { name: 'Sign in' }))
    expect(onSignIn).toHaveBeenCalledOnce()
    expect(isOpen()).toBe(false)
  })
})

describe('Navigation Help submenu', () => {
  it('is a disclosure button, closed at first, named Help', () => {
    render(menu())
    openMenu()

    const rules = screen.getByRole('button', { name: 'Help' })
    expect(rules.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('link', { name: 'Base game' })).toBeNull()
    expect(screen.queryByText('Rules and help')).toBeNull()
  })

  it('folds out inline, inside the navigation, with labelled groups', () => {
    render(menu())
    openMenu()
    openSubmenu('Help')

    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const submenu = within(nav).getByRole('group', { name: 'Help' })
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
      { label: 'Questions', links: ['Official FAQ 2.0', 'Unofficial rules summary'] },
      { label: 'Charts (F&F / W&W)', links: ['Overview', 'Tech overview'] },
      { label: 'This site', links: ['FAQ', 'About'] },
    ])
    expect(within(submenu).getByText('Rulebooks')).not.toBeNull()
  })

  it('keeps every link on the file it pointed at before, in a new tab', () => {
    render(menu())
    openMenu()
    openSubmenu('Help')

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

    openSubmenu('Help')
    expect(screen.getByRole('link', { name: 'Base game' })).not.toBeNull()

    openSubmenu('Actions')
    expect(screen.queryByRole('link', { name: 'Base game' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Help' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'Actions' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('starts folded again the next time the menu opens', () => {
    render(menu())
    openMenu()
    openSubmenu('Help')
    fireEvent.click(closeButton())

    openMenu()

    expect(screen.getByRole('button', { name: 'Help' }).getAttribute('aria-expanded')).toBe('false')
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
        theme="dark"
        onNavigate={vi.fn()}
        onSignIn={vi.fn()}
        onSignOut={vi.fn()}
        onToggleTheme={vi.fn()}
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
  it('is a disclosure button, closed at first, folding out Great persons, Culture cards, Wonders and Huts & villages inline', () => {
    render(menu())
    openMenu()

    const docs = screen.getByRole('button', { name: 'Docs' })
    expect(docs.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Great persons' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Culture cards' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Wonders' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Huts & villages' })).toBeNull()

    fireEvent.click(docs)

    expect(docs.getAttribute('aria-expanded')).toBe('true')
    expect(isOpen()).toBe(true)
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const submenu = within(nav).getByRole('group', { name: 'Docs' })
    expect(within(submenu).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Great persons',
      'Culture cards',
      'Wonders',
      'Huts & villages',
    ])
  })

  it('keeps only one submenu open across Docs, Rules and Actions', () => {
    render(menu({ player: user, screen: 'game', game: gameMenu() }))
    openMenu()

    openSubmenu('Docs')
    expect(screen.getByRole('button', { name: 'Culture cards' })).not.toBeNull()

    openSubmenu('Help')
    expect(screen.queryByRole('button', { name: 'Culture cards' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Docs' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'Help' }).getAttribute('aria-expanded')).toBe('true')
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
  ])('offers all four Docs items when %s', (_label, player) => {
    render(menu({ player }))
    openMenu()
    openSubmenu('Docs')
    expect(screen.getByRole('button', { name: 'Great persons' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Culture cards' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Wonders' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Huts & villages' })).not.toBeNull()
  })

  it.each([
    ['Great persons', 'Great persons'],
    ['Culture cards', 'Culture cards'],
    ['Wonders', 'Wonders'],
    ['Huts & villages', 'Huts & villages'],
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

describe('Navigation on a wide screen', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(min-width: 1000px)' }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('spreads the links across the bar, with no hamburger, and marks the open page', () => {
    render(menu({ screen: 'news' }))

    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull()
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).getAllByRole('link').map((link) => link.textContent))
      .toEqual(['Live', 'Turn-based', 'News', 'Highscore'])
    expect(within(nav).getByRole('link', { name: 'News' }).getAttribute('aria-current')).toBe('page')
    expect(within(nav).getByRole('button', { name: 'Sign in' })).not.toBeNull()
  })

  it('opens one drop-down at a time and closes it on Escape, returning the focus', () => {
    render(menu({ player: user }))
    const docs = screen.getByRole('button', { name: 'Docs' })
    fireEvent.click(docs)
    expect(screen.getByRole('button', { name: 'Wonders' })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help' }))
    expect(screen.queryByRole('button', { name: 'Wonders' })).toBeNull()
    expect(screen.getByRole('link', { name: 'FAQ' })).not.toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('link', { name: 'FAQ' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Help' }))
  })

  it('keeps Profile, Sign out and Admin under the username with an avatar fallback', () => {
    const onNavigate = vi.fn()
    render(menu({
      player: { ...user, role: 'admin', avatarUrl: '/api/players/p1/avatar?v=1' },
      screen: 'profile',
      onNavigate,
    }))
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
    const trigger = screen.getByRole('button', { name: user.username })
    const avatar = trigger.querySelector('img.topnav-avatar') as HTMLImageElement
    expect(avatar.getAttribute('src')).toBe('/api/players/p1/avatar?v=1')
    fireEvent.error(avatar)
    expect(avatar.getAttribute('src')).toBe('/items/Spy.png')

    fireEvent.click(trigger)
    const profileLink = screen.getByRole('link', { name: 'Profile' })
    expect(profileLink.getAttribute('href')).toBe('/profile')
    expect(profileLink.getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('button', { name: 'Admin' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Sign out' })).not.toBeNull()
    fireEvent.click(profileLink)
    expect(onNavigate).toHaveBeenCalledWith('/profile')
  })

  it('closes a drop-down when the focus moves out of it', () => {
    render(menu())
    const help = screen.getByRole('button', { name: 'Help' })
    help.focus()
    fireEvent.click(help)
    screen.getByRole('link', { name: 'About' }).focus()
    expect(screen.queryByRole('link', { name: 'About' })).not.toBeNull()
    fireEvent.blur(document.activeElement!, { relatedTarget: screen.getByRole('button', { name: 'Sign in' }) })
    expect(screen.queryByRole('link', { name: 'About' })).toBeNull()
  })

  it('returns the focus to the hamburger when the window narrowed with a dialog open', () => {
    let isWide = true
    vi.stubGlobal('matchMedia', () => ({ matches: isWide }))
    const { rerender } = render(menu())
    fireEvent.click(screen.getByRole('button', { name: 'Docs' }))
    fireEvent.click(screen.getByRole('button', { name: 'Wonders' }))
    isWide = false
    fireEvent(window, new Event('resize'))
    rerender(menu())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Menu' }))
  })
})

describe('Navigation mobile profile link and avatar', () => {
  it('shows the avatar with fallback and navigates to /profile from the hamburger footer', () => {
    const onNavigate = vi.fn()
    render(menu({
      player: { ...user, avatarUrl: '/api/players/p1/avatar?v=2' },
      screen: 'profile',
      onNavigate,
    }))
    openMenu()
    const footer = document.querySelector('.nav-footer') as HTMLElement
    const avatar = footer.querySelector('img.topnav-avatar') as HTMLImageElement
    expect(avatar.getAttribute('src')).toBe('/api/players/p1/avatar?v=2')
    fireEvent.error(avatar)
    expect(avatar.getAttribute('src')).toBe('/items/Spy.png')
    const profileLink = within(footer).getByRole('link', { name: 'Profile' })
    expect(profileLink.getAttribute('href')).toBe('/profile')
    expect(profileLink.getAttribute('aria-current')).toBe('page')
    fireEvent.click(profileLink)
    expect(onNavigate).toHaveBeenCalledWith('/profile')
  })
})
