/**
 * The root component. Replaces the AngularJS app in old-civ-web.
 *
 * The small route state covers the landing page, admin, profile, game and highscore.
 * No router library — the state is small enough for a union to
 * carry it.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { useT } from './i18n/index.js'
import { ApiError, api, storeToken, storedToken } from './lib/api.js'
import type { PlayerDto } from './lib/api.js'
import { HighscoreView } from './views/HighscoreView.js'
import { HomeView } from './views/HomeView.js'
import { usePresence } from './lib/presence.js'
import { setLocalPlayer } from './lib/localGames.js'
import { rememberPlayer, rememberedPlayer } from './lib/rememberedPlayer.js'
import { LandingView } from './views/LandingView.js'
import { LoginView } from './views/LoginView.js'
import { AdminView, FaqView, GameView, LazyPage, NewsView } from './views/LazyPages.js'
import { ProfileView } from './views/ProfileView.js'
import { Navigation } from './views/Navigation.js'
import type { GameMenuActions } from './views/Navigation.js'
import { AboutView } from './views/AboutView.js'
import { Footer } from './views/Footer.js'
import { applyTheme, saveTheme, storedTheme, type Theme } from './theme.js'
import { confirmNavigation } from './lib/navigationGuard.js'

type Screen =
  | { readonly name: 'lobby' }
  | { readonly name: 'live' }
  | { readonly name: 'turn' }
  | { readonly name: 'admin' }
  | { readonly name: 'profile' }
  | { readonly name: 'highscore' }
  | { readonly name: 'faq' }
  | { readonly name: 'about' }
  | { readonly name: 'news' }
  | { readonly name: 'game'; readonly gameId: string }

function screenFromPath(pathname: string): Screen {
  if (pathname === '/admin' || pathname === '/admin/') return { name: 'admin' }
  if (/^\/profile\/?$/.test(pathname)) return { name: 'profile' }
  if (/^\/highscore\/?$/.test(pathname)) return { name: 'highscore' }
  if (/^\/faq\/?$/.test(pathname)) return { name: 'faq' }
  if (/^\/about\/?$/.test(pathname)) return { name: 'about' }
  if (/^\/news\/?$/.test(pathname)) return { name: 'news' }
  if (/^\/live\/?$/.test(pathname)) return { name: 'live' }
  if (/^\/turn-based\/?$/.test(pathname)) return { name: 'turn' }
  const match = /^\/game\/([^/]+)\/?$/.exec(pathname)
  if (match === null) return { name: 'lobby' }

  const encodedGameId = match[1]
  if (encodedGameId === undefined) return { name: 'lobby' }
  try {
    return { name: 'game', gameId: decodeURIComponent(encodedGameId) }
  } catch {
    return { name: 'lobby' }
  }
}

export function App(): React.JSX.Element {
  const t = useT()
  const [player, setPlayer] = useState<PlayerDto | null>(null)
  const [showLogin, setShowLogin] = useState(false)
  const [checking, setChecking] = useState(true)
  const [screen, setScreen] = useState<Screen>(() => screenFromPath(window.location.pathname))
  const [theme, setTheme] = useState<Theme>(() => storedTheme())
  const [gameActions, setGameActions] = useState<GameMenuActions | null>(null)
  const lastPathRef = useRef(window.location.pathname)
  usePresence(player?.id ?? null, screen.name === 'live')

  useEffect(() => {
    applyTheme(theme)
    saveTheme(theme)
  }, [theme])

  useEffect(() => {
    const onPopState = () => {
      if (!confirmNavigation()) {
        // The browser has already moved to the new entry by the time popstate
        // fires. Replacing the URL avoids guessing whether the user moved
        // backward or forward and does not trigger another popstate event.
        window.history.pushState(null, '', lastPathRef.current)
        return
      }
      lastPathRef.current = window.location.pathname
      setScreen(screenFromPath(window.location.pathname))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // A stored token may have expired, so it has to be tried against the server
  useEffect(() => {
    if (storedToken() === null) {
      setChecking(false)
      return
    }
    api
      .me()
      .then((me) => {
        setLocalPlayer(me)
        rememberPlayer(me)
        setPlayer(me)
      })
      .catch((caught: unknown) => {
        // Only a server that refuses the token ends the session. Without a server, as offline, the player is who they were
        if (caught instanceof ApiError && (caught.status === 401 || caught.status === 403)) {
          setLocalPlayer(null)
          rememberPlayer(null)
          return storeToken(null)
        }
        setPlayer(rememberedPlayer())
      })
      .finally(() => setChecking(false))
  }, [])

  // Sign in opens a dialog over the current page; nothing navigates, so the
  // visitor stays where they were and that page re-renders once `player` is set.
  const openSignIn = useCallback(() => {
    setShowLogin(true)
  }, [])

  const closeSignIn = useCallback(() => {
    setShowLogin(false)
  }, [])

  const signedIn = useCallback((signedInPlayer: PlayerDto) => {
    setLocalPlayer(signedInPlayer)
    rememberPlayer(signedInPlayer)
    setPlayer(signedInPlayer)
    setShowLogin(false)
  }, [])

  const signOut = useCallback(() => {
    if (!confirmNavigation()) return
    storeToken(null)
    setLocalPlayer(null)
    rememberPlayer(null)
    setPlayer(null)
    setShowLogin(false)
    // Every other page can be read signed out, so the visitor stays on it. Admin
    // and Profile cannot: leave them for the lobby rather than show it there.
    const currentScreen = screenFromPath(window.location.pathname)
    if (currentScreen.name === 'admin' || currentScreen.name === 'profile') {
      window.history.replaceState(null, '', '/')
      lastPathRef.current = '/'
      setScreen({ name: 'lobby' })
    }
  }, [])

  const openGame = useCallback((gameId: string) => {
    if (!confirmNavigation()) return
    window.history.pushState(null, '', `/game/${encodeURIComponent(gameId)}`)
    lastPathRef.current = window.location.pathname
    setScreen({ name: 'game', gameId })
  }, [])

  const openAdmin = useCallback(() => {
    if (!confirmNavigation()) return
    window.history.pushState(null, '', '/admin')
    lastPathRef.current = '/admin'
    setScreen({ name: 'admin' })
  }, [])

  const openProfile = useCallback(() => {
    if (!confirmNavigation()) return
    window.history.pushState(null, '', '/profile')
    lastPathRef.current = '/profile'
    setScreen({ name: 'profile' })
  }, [])

  const backToGames = useCallback(() => {
    if (!confirmNavigation()) return
    window.history.replaceState(null, '', '/')
    lastPathRef.current = '/'
    setScreen({ name: 'lobby' })
  }, [])

  const openHighscore = useCallback(() => {
    if (!confirmNavigation()) return
    window.history.pushState(null, '', '/highscore')
    lastPathRef.current = '/highscore'
    setScreen({ name: 'highscore' })
  }, [])

  const navigate = useCallback((path: string) => {
    if (path === '/') {
      backToGames()
    } else if (path === '/admin') {
      openAdmin()
    } else if (path === '/profile') {
      openProfile()
    } else if (path === '/highscore') {
      openHighscore()
    } else if (path === '/faq') {
      if (!confirmNavigation()) return
      window.history.pushState(null, '', '/faq')
      lastPathRef.current = '/faq'
      setScreen({ name: 'faq' })
    } else {
      if (!confirmNavigation()) return
      window.history.pushState(null, '', path)
      lastPathRef.current = window.location.pathname
      setScreen(screenFromPath(window.location.pathname))
    }
  }, [backToGames, openAdmin, openHighscore, openProfile])

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
  }, [])

  if (checking) {
    return (
      <div className="app">
        <div className="app-main">
          <p className="muted">{t('General.Status.Loading')}</p>
        </div>
        <Footer />
      </div>
    )
  }

  const loginDialog =
    showLogin && player === null ? <LoginView onSignedIn={signedIn} onClose={closeSignIn} /> : null

  // The FAQ is public: it renders whether or not anyone is signed in.
  if (screen.name === 'faq') {
    return (
      <div className="app">
        <Navigation player={player} screen={screen.name} theme={theme} onNavigate={navigate} onSignIn={openSignIn} onSignOut={signOut} onToggleTheme={toggleTheme} />
        <div className="app-main">
          <LazyPage key="faq">
            <FaqView />
          </LazyPage>
        </div>
        <Footer />
        {loginDialog}
      </div>
    )
  }

  // The About page is public: it renders whether or not anyone is signed in.
  if (screen.name === 'about') {
    return (
      <div className="app">
        <Navigation player={player} screen={screen.name} theme={theme} onNavigate={navigate} onSignIn={openSignIn} onSignOut={signOut} onToggleTheme={toggleTheme} />
        <div className="app-main">
          <AboutView />
        </div>
        <Footer />
        {loginDialog}
      </div>
    )
  }

  // The news is public: it renders whether or not anyone is signed in.
  if (screen.name === 'news') {
    return (
      <div className="app">
        <Navigation player={player} screen={screen.name} theme={theme} onNavigate={navigate} onSignIn={openSignIn} onSignOut={signOut} onToggleTheme={toggleTheme} />
        <div className="app-main">
          <LazyPage key="news">
            <NewsView />
          </LazyPage>
        </div>
        <Footer />
        {loginDialog}
      </div>
    )
  }

  // The highscore is public: it renders whether or not anyone is signed in.
  if (screen.name === 'highscore') {
    return (
      <div className="app">
        <Navigation player={player} screen={screen.name} theme={theme} onNavigate={navigate} onSignIn={openSignIn} onSignOut={signOut} onToggleTheme={toggleTheme} />
        <div className="app-main">
          <HighscoreView />
        </div>
        <Footer />
        {loginDialog}
      </div>
    )
  }

  // A game is public too: watching one needs no account (issue #81). Signed-in
  // members simply see more of it, via `PlayerView.you`.
  if (screen.name === 'game') {
    return (
      <div className="app">
        <Navigation
          player={player}
          screen={screen.name}
          theme={theme}
          onNavigate={navigate}
          onSignIn={openSignIn}
          onSignOut={signOut}
          onToggleTheme={toggleTheme}
          game={gameActions}
        />
        <div className="app-main">
          <LazyPage key={`${screen.gameId}:${player?.id ?? ''}`}>
            <GameView
              key={`${screen.gameId}:${player?.id ?? ''}`}
              gameId={screen.gameId}
              player={player}
              onUnauthorized={signOut}
              onSignIn={openSignIn}
              onDeleted={backToGames}
              onWithdrawn={backToGames}
              onEnded={backToGames}
              onOpenGame={openGame}
              onGameActions={setGameActions}
            />
          </LazyPage>
        </div>
        <Footer />
        {loginDialog}
      </div>
    )
  }

  const frontPage = (signIn: () => void): React.JSX.Element =>
    screen.name === 'live' || screen.name === 'turn' ? (
      // The key starts the page afresh when going between the two
      <LandingView key={screen.name} mode={screen.name} player={player} onOpenGame={openGame} onSignIn={signIn} />
    ) : (
      <HomeView player={player} onOpenGame={openGame} onNavigate={navigate} onSignIn={signIn} />
    )

  if (player === null) {
    return (
      <div className="app">
        <Navigation player={null} screen={screen.name} theme={theme} onNavigate={navigate} onSignIn={openSignIn} onSignOut={signOut} onToggleTheme={toggleTheme} />
        <div className="app-main">
          {frontPage(openSignIn)}
        </div>
        <Footer />
        {loginDialog}
      </div>
    )
  }

  return (
    <div className="app">
      <Navigation player={player} screen={screen.name} theme={theme} onNavigate={navigate} onSignIn={openSignIn} onSignOut={signOut} onToggleTheme={toggleTheme} />
      <div className="app-main">
        {screen.name === 'admin' && player.role === 'admin' ? (
          <LazyPage key="admin">
            <AdminView player={player} onUnauthorized={signOut} onBack={backToGames} />
          </LazyPage>
        ) : screen.name === 'profile' ? (
          <ProfileView
            key={player.id}
            player={player}
            theme={theme}
            onSetTheme={setTheme}
            onUpdated={(updated) => {
              setLocalPlayer(updated)
              rememberPlayer(updated)
              setPlayer(updated)
            }}
            onUnauthorized={signOut}
            onBack={backToGames}
          />
        ) : (
          frontPage(signOut)
        )}
      </div>
      <Footer />
    </div>
  )
}

/** Turns an error into something that can be shown. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return String(error)
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401
}
