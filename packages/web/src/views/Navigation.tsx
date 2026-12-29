import { Fragment, useEffect, useRef, useState } from 'react'

import { api } from '../lib/api.js'
import type { PlayerDto } from '../lib/api.js'
import { DEFAULT_AVATAR_URL, fallbackToDefaultAvatar } from '../lib/avatar.js'
import type { Theme } from '../theme.js'
import { useMatchMedia } from './DisplaySettings.js'
import { CultureCardsDialog } from './CultureCardsDialog.js'
import { EndGameDialog } from './EndGameDialog.js'
import { GreatPersonsDialog } from './GreatPersonsDialog.js'
import { WondersDialog } from './WondersDialog.js'
import './Navigation.css'

/** From this width the links are spread across the top bar; below it they are in the hamburger menu. */
export const WIDE_QUERY = '(min-width: 1000px)'

/**
 * The Help submenu (issue #209). Same files as the old flat "Rules and help"
 * list, now grouped; only the labels changed.
 */
const ruleGroups = [
  {
    label: 'Rulebooks',
    links: [
      { href: '/help/civilization-rules.pdf', label: 'Base game' },
      { href: '/help/civ-fame-and-fortune-rules.pdf', label: 'Fame and Fortune' },
      { href: '/help/CI03_WW_Rulebook.pdf', label: 'Wisdom and Warfare' },
    ],
  },
  {
    label: 'Questions',
    links: [
      { href: '/help/Civilization FAQ_v2.0.pdf', label: 'Official FAQ 2.0' },
      { href: 'https://boardgamegeek.com/thread/1111649/civilization-summary-official-and-unofficial-rules', label: 'Unofficial rules summary' },
    ],
  },
  {
    label: 'Charts (F&F / W&W)',
    links: [
      { href: '/help/Civ_Tech_FF-WW.-1.jpg', label: 'Overview' },
      { href: '/help/Civ_Tech_FF-WW.-2.jpg', label: 'Tech overview' },
    ],
  },
] as const

type Submenu = 'docs' | 'help' | 'actions' | 'account'
type ReferenceDialogKind = 'great-persons' | 'culture-cards' | 'wonders'

/**
 * The game-scoped menu actions `GameView` exposes to this menu (issue #177):
 * Withdraw and Delete game move out of the game page's own button row and
 * into the site menu's "Actions" submenu — the same navbar old-civ-web's
 * `nav.html` used for its "Game options"/"Admin settings" dropdowns. `null`
 * (or the prop left out) means no game page is showing, so the submenu is
 * not rendered. Confirmation dialogs stay at the click site, in this
 * component; `onWithdraw`/`onDelete` are the already-confirmed actions.
 *
 * End game opens a dialog with a winner picker instead of a plain confirm, so
 * `onEnd` receives the chosen username, or `undefined` for "No winner".
 */
export interface GameMenuActions {
  /** `false` for an admin viewing a game they never joined — see `canDelete`. */
  readonly canWithdraw: boolean
  readonly withdrawDisabled: boolean
  readonly onWithdraw: () => void
  readonly canDelete: boolean
  readonly deleteDisabled: boolean
  readonly onDelete: () => void
  /** Creator or admin, and the game has not ended yet. */
  readonly canEnd: boolean
  readonly endDisabled: boolean
  /** Usernames offered as winner, from the projected view. */
  readonly endPlayers: readonly string[]
  readonly onEnd: (winner: string | undefined) => void
  /** A started live game is ended by a vote, which `onEnd` then opens (issue #473). */
  readonly endByVote?: boolean
  /** Withdraw is leaving a running live game, which loses it (issue #473). */
  readonly leaves?: boolean
}

interface NavigationProps {
  readonly player: PlayerDto | null
  readonly screen: 'lobby' | 'live' | 'turn' | 'admin' | 'messages' | 'profile' | 'highscore' | 'faq' | 'about' | 'news' | 'game'
  readonly theme: Theme
  readonly onNavigate: (path: string) => void
  readonly onSignIn: () => void
  readonly onSignOut: () => void
  readonly onToggleTheme: () => void
  /** Set only while a game page is showing — see `GameMenuActions`. */
  readonly game?: GameMenuActions | null
}

export function Navigation({
  player,
  screen,
  theme,
  onNavigate,
  onSignIn,
  onSignOut,
  onToggleTheme,
  game = null,
}: NavigationProps): React.JSX.Element {
  const [count, setCount] = useState(0)
  const playerId = player?.id
  useEffect(() => {
    setCount(0)
    if (!playerId || screen === 'messages') return
    let stale = false
    const refresh = async (): Promise<void> => {
      if (document.hidden) return
      try {
        const unread = await api.unreadMessages()
        if (!stale) setCount(unread)
      } catch {
        // A background badge must never interrupt a game.
      }
    }
    void refresh()
    const timer = setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      stale = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [playerId, screen === 'messages'])
  const messageLabel = count > 0 ? 'Messages (' + count + ')' : 'Messages'
  const nextTheme = theme === 'dark' ? 'light' : 'dark'
  const [open, setOpen] = useState(false)
  // One submenu open at a time keeps the sheet short on a phone.
  const [submenu, setSubmenu] = useState<Submenu | null>(null)
  // The dialogs live outside the menu so they survive it closing.
  const [referenceDialog, setReferenceDialog] = useState<ReferenceDialogKind | null>(null)
  const [showEndGame, setShowEndGame] = useState(false)
  // Focus returns to the hamburger: the opener sits in the menu, which is
  // unmounted (and cannot take focus) by the time a dialog closes.
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  // The top bar's own drop-down buttons, which take the focus back there
  const wide = useMatchMedia(WIDE_QUERY)
  const barRef = useRef<HTMLElement>(null)
  const docsRef = useRef<HTMLButtonElement>(null)
  const actionsRef = useRef<HTMLButtonElement>(null)
  // Where a dialog hands the focus back. Read when it closes, as the layout may have changed since it opened:
  // only one of the two openers is mounted at a time.
  const [docsOpener] = useState(() => ({ get current() { return docsRef.current ?? menuButtonRef.current } }))
  const [actionsOpener] = useState(() => ({ get current() { return actionsRef.current ?? menuButtonRef.current } }))

  // Going between the two layouts (a rotated tablet) starts them closed
  useEffect(() => {
    setOpen(false)
    setSubmenu(null)
  }, [wide])

  // A drop-down of the top bar closes on Escape and on a press outside the bar
  useEffect(() => {
    if (!wide || submenu === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      barRef.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus()
      setSubmenu(null)
    }
    const onPointerDown = (event: Event): void => {
      if (event.target instanceof Node && barRef.current?.contains(event.target)) return
      setSubmenu(null)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [wide, submenu])

  const closeMenu = (): void => {
    setOpen(false)
    setSubmenu(null)
    menuButtonRef.current?.focus()
  }

  // Escape closes the menu, and so does a press outside it (only reachable on
  // desktop, where the menu is a dropdown; on a phone the sheet covers the page).
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      setSubmenu(null)
      menuButtonRef.current?.focus()
    }
    const onPointerDown = (event: Event): void => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      setOpen(false)
      setSubmenu(null)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  // Land on the close button so a keyboard or screen reader user starts inside
  // the sheet. Programmatic focus after a tap shows no focus ring.
  useEffect(() => {
    if (open) closeButtonRef.current?.focus()
  }, [open])

  // Choosing a link or action closes the menu; a submenu toggle (it carries
  // `aria-expanded`) only folds itself open or shut.
  const closeMenuAfterAction = (event: React.MouseEvent<HTMLDivElement>): void => {
    const control = (event.target as HTMLElement).closest('a, button')
    if (control !== null && !control.hasAttribute('aria-expanded')) closeMenu()
  }

  // Actions vanishes when the game page goes away; it must not come back folded out.
  useEffect(() => {
    if (game === null) setSubmenu((current) => (current === 'actions' ? null : current))
  }, [game])

  const toggleSubmenu = (name: Submenu): void => setSubmenu((current) => (current === name ? null : name))

  const current = (name: NavigationProps['screen']): 'page' | undefined => (screen === name ? 'page' : undefined)

  const link = (className: string, path: string, name: NavigationProps['screen'], label: string): React.JSX.Element => (
    <a className={className} href={path} aria-current={current(name)} onClick={(event) => navigate(event, path, onNavigate)}>
      {label}
    </a>
  )

  const docsRows = (
    <>
      <button type="button" className="nav-sub-row" onClick={() => setReferenceDialog('great-persons')}>
        Great persons
      </button>
      <button type="button" className="nav-sub-row" onClick={() => setReferenceDialog('culture-cards')}>
        Culture cards
      </button>
      <button type="button" className="nav-sub-row" onClick={() => setReferenceDialog('wonders')}>
        Wonders
      </button>
    </>
  )

  const helpRows = (
    <>
      {ruleGroups.map((group) => (
        <div key={group.label} className="nav-group" role="group" aria-label={group.label}>
          <div className="nav-group-label" aria-hidden="true">{group.label}</div>
          {group.links.map((entry) => (
            <a key={entry.href} className="nav-sub-row" href={entry.href} target="_blank" rel="noopener noreferrer">
              <span>{entry.label}</span>
              <ExternalIcon />
            </a>
          ))}
        </div>
      ))}
      <div className="nav-group" role="group" aria-label="This site">
        <div className="nav-group-label" aria-hidden="true">This site</div>
        <a className="nav-sub-row" href="/faq" aria-current={current('faq')}>FAQ</a>
        <a className="nav-sub-row" href="/about" aria-current={current('about')}>About</a>
      </div>
    </>
  )

  const actionRows = game === null ? null : (
    <>
      {game.canWithdraw && (
        <button
          type="button"
          className="nav-sub-row nav-danger"
          disabled={game.withdrawDisabled}
          onClick={() => {
            const question = game.leaves === true
              ? 'Leave this live game? You lose, all the others win, and the game ends.'
              : 'Withdraw from this game?'
            if (window.confirm(question)) game.onWithdraw()
          }}
        >
          {game.leaves === true ? 'Leave game' : 'Withdraw'}
        </button>
      )}
      {game.canEnd && (
        <button
          type="button"
          className="nav-sub-row nav-danger"
          disabled={game.endDisabled}
          onClick={() => setShowEndGame(true)}
        >
          End game
        </button>
      )}
      {game.canDelete && (
        <button
          type="button"
          className="nav-sub-row nav-danger"
          disabled={game.deleteDisabled}
          onClick={() => {
            if (window.confirm('Delete this game permanently?')) game.onDelete()
          }}
        >
          Delete game
        </button>
      )}
    </>
  )

  const themeLabel = `Switch to ${nextTheme} theme`
  const showAdmin = player !== null && player.role === 'admin' && screen !== 'admin'

  const dropdown = (
    name: Submenu,
    label: string,
    rows: React.ReactNode,
    ref?: React.RefObject<HTMLButtonElement | null>,
    trigger?: React.ReactNode,
  ): React.JSX.Element => (
    <div
      className="topnav-item"
      onBlur={(event) => {
        // No new target (a press that focuses nothing, as in Safari) is left to the outside-press handler
        const next = event.relatedTarget
        if (next instanceof Node && !event.currentTarget.contains(next)) {
          setSubmenu((open) => (open === name ? null : open))
        }
      }}
    >
      <button
        type="button"
        ref={ref}
        className="topnav-link nav-toggle"
        aria-label={trigger === undefined ? undefined : label}
        aria-expanded={submenu === name}
        onClick={() => toggleSubmenu(name)}
      >
        {trigger ?? <span>{label}</span>}
        <Chevron />
      </button>
      {submenu === name && (
        <div className="topnav-menu" role="group" aria-label={label}>
          {rows}
        </div>
      )}
    </div>
  )

  return (
    <header className="topbar">
      <a className="brand" href="/" onClick={(event) => navigate(event, '/', onNavigate)}>
        <img className="brand-icon" src="/favicon.ico" alt="" />
        <strong>Civilization</strong>
        <span className="muted">playciv</span>
      </a>
      {!wide && player !== null && <span className="muted brand-user">Logged in as {player.username}</span>}
      {wide ? (
        <nav
          className="topnav"
          aria-label="Main navigation"
          ref={barRef}
          onClick={(event) => {
            const control = (event.target as HTMLElement).closest('a, button')
            if (control !== null && !control.hasAttribute('aria-expanded')) setSubmenu(null)
          }}
        >
          {link('topnav-link', '/live', 'live', 'Live')}
          {link('topnav-link', '/turn-based', 'turn', 'Turn-based')}
          {link('topnav-link', '/news', 'news', 'News')}
          {link('topnav-link', '/highscore', 'highscore', 'Highscore')}
          {dropdown('docs', 'Docs', docsRows, docsRef)}
          {dropdown('help', 'Help', helpRows)}
          {game !== null && dropdown('actions', 'Actions', actionRows, actionsRef)}
          <span className="brand-spacer" />
          {player && link('topnav-link', '/messages', 'messages', messageLabel)}
          <button type="button" className="nav-pill" onClick={onToggleTheme} aria-label={themeLabel} title={themeLabel}>
            {theme === 'dark' ? '\u2600\uFE0E' : '\u263E\uFE0E'}
          </button>
          {player === null ? (
            <button type="button" className="nav-pill" onClick={onSignIn}>
              Sign in
            </button>
          ) : dropdown('account', player.username, (
            <>
              <a
                className="nav-sub-row"
                href="/profile"
                aria-current={current('profile')}
                onClick={(event) => navigate(event, '/profile', onNavigate)}
              >
                Profile
              </a>
              {showAdmin && (
                <button type="button" className="nav-sub-row" onClick={() => onNavigate('/admin')}>
                  Admin
                </button>
              )}
              <button type="button" className="nav-sub-row" onClick={onSignOut}>
                Sign out
              </button>
            </>
          ), undefined, (
            <>
              <img
                className="topnav-avatar"
                src={player.avatarUrl ?? DEFAULT_AVATAR_URL}
                alt=""
                onError={fallbackToDefaultAvatar}
              />
              <span>{player.username}</span>
            </>
          ))}
        </nav>
      ) : (
      <>
      <span className="brand-spacer" />
      {player && count > 0 && link('nav-pill', '/messages', 'messages', messageLabel)}
      <div className="main-menu" ref={menuRef}>
        <button
          type="button"
          className="nav-trigger"
          ref={menuButtonRef}
          aria-label="Menu"
          aria-expanded={open}
          onClick={() => {
            if (open) closeMenu()
            else setOpen(true)
          }}
        >
          <span className="hamburger-icon" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </button>
        {open && (
          <div className="nav-sheet" id="main-menu-sheet">
            <div className="nav-sheet-header">
              <span className="nav-sheet-title">Menu</span>
              <button
                type="button"
                className="nav-close"
                ref={closeButtonRef}
                aria-label="Close menu"
                onClick={closeMenu}
              >
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
                  <path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            <div className="nav-sheet-body" onClick={closeMenuAfterAction}>
              <nav className="site-navigation" aria-label="Main navigation">
                <div className="nav-section" aria-hidden="true">Play</div>
                {link('nav-row', '/live', 'live', 'Live games')}
                {link('nav-row', '/turn-based', 'turn', 'Turn-based games')}
                {link('nav-row', '/highscore', 'highscore', 'Highscore')}
                <div className="nav-section" aria-hidden="true">Read</div>
                {player && link('nav-row', '/messages', 'messages', messageLabel)}
                {link('nav-row', '/news', 'news', 'News')}
                {(['docs', 'help'] as const).map((name) => {
                  const label = name === 'docs' ? 'Docs' : 'Help'
                  return (
                    <Fragment key={name}>
                      <button
                        type="button"
                        className="nav-row nav-toggle"
                        aria-expanded={submenu === name}
                        onClick={() => toggleSubmenu(name)}
                      >
                        <span>{label}</span>
                        <Chevron />
                      </button>
                      {submenu === name && (
                        <div className="nav-submenu" id={`nav-submenu-${name}`} role="group" aria-label={label}>
                          {name === 'docs' ? docsRows : helpRows}
                        </div>
                      )}
                    </Fragment>
                  )
                })}
              </nav>

              {game !== null && (
                <div className="nav-actions">
                  <button
                    type="button"
                    className="nav-row nav-toggle"
                    aria-expanded={submenu === 'actions'}
                    onClick={() => toggleSubmenu('actions')}
                  >
                    <span>Actions</span>
                    <Chevron />
                  </button>
                  {submenu === 'actions' && (
                    <div className="nav-submenu" id="nav-submenu-actions" role="group" aria-label="Actions">
                      {actionRows}
                    </div>
                  )}
                </div>
              )}

              <div className="nav-section" aria-hidden="true">Account</div>
              <div className="nav-footer">
                <button type="button" className="nav-pill" onClick={onToggleTheme} aria-label={`Switch to ${nextTheme} theme`}>
                  {theme === 'dark' ? 'Light theme' : 'Dark theme'}
                </button>
                {player !== null && (
                  <a
                    className="nav-pill"
                    href="/profile"
                    aria-current={current('profile')}
                    onClick={(event) => navigate(event, '/profile', onNavigate)}
                  >
                    Profile
                  </a>
                )}
                {player !== null && player.role === 'admin' && screen !== 'admin' && (
                  <button type="button" className="nav-pill" onClick={() => onNavigate('/admin')}>
                    Admin
                  </button>
                )}
                {player === null ? (
                  <>
                    <span className="nav-user muted">Not signed in</span>
                    <button type="button" className="nav-pill" onClick={onSignIn}>
                      Sign in
                    </button>
                  </>
                ) : (
                  <>
                    <span className="nav-user muted">
                      <img
                        className="topnav-avatar"
                        src={player.avatarUrl ?? DEFAULT_AVATAR_URL}
                        alt=""
                        onError={fallbackToDefaultAvatar}
                      />
                      <span>{player.username}</span>
                    </span>
                    <button type="button" className="nav-pill" onClick={onSignOut}>
                      Sign out
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      </>
      )}
      {referenceDialog === 'great-persons' && (
        <GreatPersonsDialog
          returnFocusTo={docsOpener}
          onClose={() => setReferenceDialog(null)}
        />
      )}
      {referenceDialog === 'culture-cards' && (
        <CultureCardsDialog
          returnFocusTo={docsOpener}
          onClose={() => setReferenceDialog(null)}
        />
      )}
      {referenceDialog === 'wonders' && (
        <WondersDialog
          returnFocusTo={docsOpener}
          onClose={() => setReferenceDialog(null)}
        />
      )}
      {showEndGame && game !== null && game.canEnd && (
        <EndGameDialog
          players={game.endPlayers}
          vote={game.endByVote === true}
          busy={game.endDisabled}
          returnFocusTo={actionsOpener}
          onClose={() => setShowEndGame(false)}
          onConfirm={(winner) => {
            setShowEndGame(false)
            game.onEnd(winner)
          }}
        />
      )}
    </header>
  )
}

function navigate(
  event: React.MouseEvent<HTMLAnchorElement>,
  path: string,
  onNavigate: (path: string) => void,
): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  onNavigate(path)
}

/** Small chevron; the stylesheet turns it over while its submenu is open. */
function Chevron(): React.JSX.Element {
  return (
    <svg className="nav-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
      <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Marks the Rules entries as opening in a new tab. */
function ExternalIcon(): React.JSX.Element {
  return (
    <svg className="nav-external" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
      <path d="M5 2.5H2.5v7h7V7M7 2.5h2.5V5M9.5 2.5L5.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
