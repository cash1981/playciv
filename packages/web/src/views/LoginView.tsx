/**
 * Signing in, registering and the forgot-password form. Java: `AuthResource`
 * and the AngularJS login page. Issue #37 added the third mode.
 *
 * Shown as a modal over whatever page the visitor is on, so signing in keeps
 * them where they were. Close, Escape and a backdrop click dismiss it.
 */

import { useEffect, useRef, useState } from 'react'

import { errorMessage } from '../App.js'
import { api, storeToken } from '../lib/api.js'
import type { PlayerDto } from '../lib/api.js'
import { ReferenceDialog } from './ReferenceDialog.js'

interface Props {
  readonly onSignedIn: (player: PlayerDto) => void
  readonly onClose: () => void
}

type Mode = 'login' | 'register' | 'forgot'

const TITLES: Readonly<Record<Mode, string>> = {
  login: 'Sign in',
  register: 'Create an account',
  forgot: 'Forgot password',
}

export function LoginView({ onSignedIn, onClose }: Props): React.JSX.Element {
  const [mode, setMode] = useState<Mode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [securityAnswer, setSecurityAnswer] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const usernameRef = useRef<HTMLInputElement | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)
  const didMountRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Switching modes unmounts the clicked mode button (and Username in forgot
  // mode); move focus to the first input so it never falls to `document.body`.
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true
      return
    }
    ;(mode === 'forgot' ? emailRef.current : usernameRef.current)?.focus({ preventScroll: true })
  }, [mode])

  function switchMode(next: Mode): void {
    setMode(next)
    setError(null)
    setNotice(null)
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      if (mode === 'forgot') {
        await api.forgotPassword(email, password)
        if (!mountedRef.current) return
        // The server answers 200 whether or not the address is registered, so
        // this message is intentionally the same either way.
        setNotice('Email verification is sent. Check your inbox and open the link.')
        setPassword('')
        return
      }

      // Issue #40. The old client refused a wrong answer before sending
      // anything (`RegisterController.js:37`); the server checks it again.
      if (mode === 'register' && securityAnswer.toUpperCase() !== 'WRITING') {
        setError('Wrong answer to the security question')
        return
      }

      const result =
        mode === 'login'
          ? await api.login(username, password)
          : await api.register(username, password, email, securityAnswer)
      if (!mountedRef.current) return
      storeToken(result.token)
      onSignedIn(result.player)
    } catch (caught) {
      if (!mountedRef.current) return
      setError(errorMessage(caught))
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  return (
    <ReferenceDialog
      titleId="login-dialog-title"
      title={TITLES[mode]}
      onClose={onClose}
      initialFocus={usernameRef}
      className="login-dialog"
    >
      {error !== null && <div className="error">{error}</div>}
      {notice !== null && <div className="notice">{notice}</div>}

      <form onSubmit={submit}>
        {mode === 'forgot' && (
          <p className="muted">
            Enter your email and your new password. An email will be sent with a verification
            link.
          </p>
        )}

        {mode !== 'forgot' && (
          <label>
            Username
            <input
              ref={usernameRef}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              required
            />
          </label>
        )}

        <label>
          {mode === 'forgot' ? 'New password' : 'Password'}
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
          />
        </label>

        {mode !== 'login' && (
          <label>
            Email
            <input
              ref={emailRef}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required={mode === 'forgot'}
            />
          </label>
        )}

        {mode === 'register' && (
          <label>
            Security Question: What is China&apos;s starting tech?
            <input
              value={securityAnswer}
              onChange={(event) => setSecurityAnswer(event.target.value)}
            />
          </label>
        )}

        <div className="row">
          <button className="primary" type="submit" disabled={busy}>
            {mode === 'login' ? 'Sign in' : mode === 'register' ? 'Register' : 'Send'}
          </button>
          {mode === 'login' ? (
            <>
              <button type="button" onClick={() => switchMode('register')}>
                Create an account
              </button>
              <button type="button" onClick={() => switchMode('forgot')}>
                Forgot password?
              </button>
            </>
          ) : (
            <button type="button" onClick={() => switchMode('login')}>
              I have an account
            </button>
          )}
        </div>
      </form>
    </ReferenceDialog>
  )
}
