import { useEffect, useRef, useState } from 'react'

import { errorMessage, isUnauthorized } from '../App.js'
import { useT } from '../i18n/index.js'
import { api } from '../lib/api.js'
import type { PlayerDto } from '../lib/api.js'
import {
  AVATAR_ACCEPT,
  DEFAULT_AVATAR_URL,
  fallbackToDefaultAvatar,
  prepareAvatarFile,
} from '../lib/avatar.js'
import type { Theme } from '../theme.js'
import { ProfileDisplaySettings } from './DisplaySettings.js'
import './ProfileView.css'

const NAME_MAX = 80
const BIO_MAX = 500

type ProfileSection = 'public' | 'settings' | 'notifications' | 'credentials'
type AvatarDraft = 'unchanged' | 'removed' | { readonly dataUrl: string }

interface Props {
  readonly player: PlayerDto
  readonly theme?: Theme
  readonly onSetTheme?: (theme: Theme) => void
  readonly onUpdated: (player: PlayerDto) => void
  readonly onUnauthorized: () => void
  readonly onBack: () => void
  /** Injectable for tests running without a real canvas encoder. */
  readonly prepareAvatar?: (file: File) => Promise<string>
}

const SECTIONS: readonly { readonly id: ProfileSection; readonly label: string }[] = [
  { id: 'public', label: 'Public' },
  { id: 'settings', label: 'Settings' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'credentials', label: 'Credentials' },
]

function FormFeedback({
  error,
  saved,
  savedMessage,
}: {
  readonly error: string | null
  readonly saved: boolean
  readonly savedMessage: string
}) {
  return (
    <>
      {error !== null && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="profile-saved" role="status">
          {savedMessage}
        </p>
      )}
    </>
  )
}

export function ProfileView({
  player,
  theme = 'dark',
  onSetTheme,
  onUpdated,
  onUnauthorized,
  onBack,
  prepareAvatar = prepareAvatarFile,
}: Props): React.JSX.Element {
  const t = useT()
  const savedName = player.name ?? player.username
  const savedBio = player.bio ?? ''
  const savedEmail = player.email ?? ''
  const savedAvatarUrl = player.avatarUrl ?? null
  const savedDisableEmail = player.disableEmail === true
  const savedNotifyNewGames = player.notifyNewGames === true
  const hasEmail = savedEmail.trim() !== ''

  const [section, setSection] = useState<ProfileSection>('public')
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // --- Public section state (avatar, name, bio) ---
  const [name, setName] = useState(savedName)
  const [bio, setBio] = useState(savedBio)
  const [avatarDraft, setAvatarDraft] = useState<AvatarDraft>('unchanged')
  const [preparingAvatar, setPreparingAvatar] = useState(false)
  const [publicBusy, setPublicBusy] = useState(false)
  const [publicError, setPublicError] = useState<string | null>(null)
  const [publicSaved, setPublicSaved] = useState(false)

  // --- Notifications section state ---
  const [disableEmail, setDisableEmail] = useState(savedDisableEmail)
  const [notifyNewGames, setNotifyNewGames] = useState(savedNotifyNewGames)
  const [notifBusy, setNotifBusy] = useState(false)
  const [notifError, setNotifError] = useState<string | null>(null)
  const [notifSaved, setNotifSaved] = useState(false)

  // --- Credentials section state (username, email, password) ---
  const [usernameDraft, setUsernameDraft] = useState(player.username)
  const [usernamePassword, setUsernamePassword] = useState('')
  const [usernameBusy, setUsernameBusy] = useState(false)
  const [usernameError, setUsernameError] = useState<string | null>(null)
  const [usernameSaved, setUsernameSaved] = useState(false)

  const [emailDraft, setEmailDraft] = useState(savedEmail)
  const [emailPassword, setEmailPassword] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [emailSaved, setEmailSaved] = useState(false)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordSaved, setPasswordSaved] = useState(false)

  const previewAvatarUrl =
    avatarDraft === 'unchanged'
      ? savedAvatarUrl
      : avatarDraft === 'removed'
        ? null
        : avatarDraft.dataUrl

  const textDirty = name !== savedName || bio !== savedBio
  const avatarDirty =
    avatarDraft === 'removed' ? savedAvatarUrl !== null : avatarDraft !== 'unchanged'
  const publicDirty = textDirty || avatarDirty
  const notifDirty = disableEmail !== savedDisableEmail || notifyNewGames !== savedNotifyNewGames

  async function onAvatarFileChange(event: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file === undefined) return
    setPublicError(null)
    setPublicSaved(false)
    setPreparingAvatar(true)
    try {
      const dataUrl = await prepareAvatar(file)
      if (!mountedRef.current) return
      setAvatarDraft({ dataUrl })
    } catch (caught) {
      if (!mountedRef.current) return
      setPublicError(errorMessage(caught))
    } finally {
      if (mountedRef.current) setPreparingAvatar(false)
    }
  }

  async function submitPublic(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (publicBusy || preparingAvatar || !publicDirty) return
    setPublicError(null)
    setPublicSaved(false)
    setPublicBusy(true)
    let savedText = false
    try {
      let latest = player
      if (textDirty) {
        const changes: { name?: string; bio?: string } = {}
        if (name !== savedName) changes.name = name
        if (bio !== savedBio) changes.bio = bio
        latest = await api.updateProfile(changes)
        if (!mountedRef.current) return
        savedText = true
        setName(latest.name ?? latest.username)
        setBio(latest.bio ?? '')
        onUpdated(latest)
      }
      if (avatarDirty) {
        if (avatarDraft === 'removed') {
          latest = await api.deleteAvatar()
        } else if (avatarDraft !== 'unchanged') {
          latest = await api.uploadAvatar(avatarDraft.dataUrl)
        }
        if (!mountedRef.current) return
        setAvatarDraft('unchanged')
        onUpdated(latest)
      }
      setPublicSaved(true)
    } catch (caught) {
      if (!mountedRef.current) return
      if (isUnauthorized(caught)) {
        onUnauthorized()
        return
      }
      setPublicError(
        savedText
          ? `Your profile details were saved, but updating the avatar failed: ${errorMessage(caught)}`
          : errorMessage(caught),
      )
    } finally {
      if (mountedRef.current) setPublicBusy(false)
    }
  }

  async function submitNotifications(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (notifBusy || !notifDirty) return
    setNotifError(null)
    setNotifSaved(false)
    setNotifBusy(true)
    try {
      const latest = await api.updateProfile({ disableEmail, notifyNewGames })
      if (!mountedRef.current) return
      setDisableEmail(latest.disableEmail === true)
      setNotifyNewGames(latest.notifyNewGames === true)
      onUpdated(latest)
      setNotifSaved(true)
    } catch (caught) {
      if (!mountedRef.current) return
      if (isUnauthorized(caught)) {
        onUnauthorized()
        return
      }
      setNotifError(errorMessage(caught))
    } finally {
      if (mountedRef.current) setNotifBusy(false)
    }
  }

  async function submitUsername(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const trimmed = usernameDraft.trim()
    if (usernameBusy || trimmed === '' || trimmed === player.username || usernamePassword === '') {
      return
    }
    setUsernameError(null)
    setUsernameSaved(false)
    setUsernameBusy(true)
    try {
      const latest = await api.updateUsername(trimmed, usernamePassword)
      if (!mountedRef.current) return
      setUsernameDraft(latest.username)
      setUsernamePassword('')
      if (name === player.username) {
        setName(latest.name ?? latest.username)
      }
      onUpdated(latest)
      setUsernameSaved(true)
    } catch (caught) {
      if (!mountedRef.current) return
      if (isUnauthorized(caught)) {
        onUnauthorized()
        return
      }
      setUsernameError(errorMessage(caught))
    } finally {
      if (mountedRef.current) setUsernameBusy(false)
    }
  }

  async function submitEmail(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const trimmed = emailDraft.trim()
    if (emailBusy || trimmed === savedEmail || emailPassword === '') {
      return
    }
    setEmailError(null)
    setEmailSaved(false)
    setEmailBusy(true)
    try {
      const latest = await api.updateEmail(trimmed, emailPassword)
      if (!mountedRef.current) return
      setEmailDraft(latest.email ?? '')
      setEmailPassword('')
      onUpdated(latest)
      setEmailSaved(true)
    } catch (caught) {
      if (!mountedRef.current) return
      if (isUnauthorized(caught)) {
        onUnauthorized()
        return
      }
      setEmailError(errorMessage(caught))
    } finally {
      if (mountedRef.current) setEmailBusy(false)
    }
  }

  async function submitPassword(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (passwordBusy) return
    setPasswordError(null)
    setPasswordSaved(false)
    if (currentPassword === '') {
      setPasswordError('Current password is required.')
      return
    }
    if (newPassword.length < 4) {
      setPasswordError('Password must be at least 4 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.')
      return
    }
    setPasswordBusy(true)
    try {
      await api.updatePassword(currentPassword, newPassword)
      if (!mountedRef.current) return
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPasswordSaved(true)
    } catch (caught) {
      if (!mountedRef.current) return
      if (isUnauthorized(caught)) {
        onUnauthorized()
        return
      }
      setPasswordError(errorMessage(caught))
    } finally {
      if (mountedRef.current) setPasswordBusy(false)
    }
  }

  const trimmedUsername = usernameDraft.trim()
  const usernameDirty = trimmedUsername !== '' && trimmedUsername !== player.username
  const trimmedEmail = emailDraft.trim()
  const emailDirty = trimmedEmail !== savedEmail

  return (
    <main className="profile-page">
      <div className="profile-header">
        <h1>Profile</h1>
        <button type="button" className="nav-pill" onClick={onBack}>
          Back to games
        </button>
      </div>

      <div className="profile-layout">
        <nav className="panel profile-nav" aria-label="Profile sections">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`profile-nav-item${section === item.id ? ' active' : ''}`}
              aria-current={section === item.id ? 'page' : undefined}
              onClick={() => setSection(item.id)}
            >
              {item.id === 'notifications' ? t('General.Term.Notifications') : item.label}
            </button>
          ))}
        </nav>

        <div className="profile-content">
          {section === 'public' && (
            <section className="panel" aria-labelledby="profile-public-heading">
              <h2 id="profile-public-heading" className="profile-section-title">
                Public
              </h2>
              <form className="profile-form" onSubmit={submitPublic}>
                <div className="profile-avatar-field">
                  <div className="profile-avatar-preview">
                    <img
                      className="profile-avatar-img"
                      src={previewAvatarUrl ?? DEFAULT_AVATAR_URL}
                      alt=""
                      onError={fallbackToDefaultAvatar}
                    />
                  </div>
                  <div className="profile-avatar-controls">
                    <div className="profile-avatar-buttons">
                      <span className="profile-avatar-picker">
                        <input
                          id="profile-avatar-input"
                          className="profile-avatar-input"
                          type="file"
                          accept={AVATAR_ACCEPT}
                          disabled={publicBusy || preparingAvatar}
                          onChange={onAvatarFileChange}
                        />
                        <label
                          htmlFor="profile-avatar-input"
                          className="nav-pill profile-avatar-choose"
                        >
                          {preparingAvatar
                            ? 'Preparing …'
                            : previewAvatarUrl !== null
                              ? 'Change avatar'
                              : 'Upload avatar'}
                        </label>
                      </span>
                      {previewAvatarUrl !== null && (
                        <button
                          type="button"
                          className="nav-pill"
                          disabled={publicBusy || preparingAvatar}
                          onClick={() => {
                            setAvatarDraft(savedAvatarUrl === null ? 'unchanged' : 'removed')
                            setPublicSaved(false)
                            setPublicError(null)
                          }}
                        >
                          Remove avatar
                        </button>
                      )}
                    </div>
                    <p className="muted profile-hint">
                      PNG, JPEG or WebP; cropped square up to 256×256.
                    </p>
                  </div>
                </div>

                <label>
                  Name
                  <input
                    type="text"
                    value={name}
                    maxLength={NAME_MAX}
                    placeholder={player.username}
                    disabled={publicBusy}
                    onChange={(event) => {
                      setName(event.target.value)
                      setPublicSaved(false)
                      setPublicError(null)
                    }}
                  />
                </label>
                <p className="muted profile-hint">Defaults to your username if left blank.</p>

                <label>
                  Bio
                  <textarea
                    rows={4}
                    value={bio}
                    maxLength={BIO_MAX}
                    placeholder="Tell other players a little about yourself"
                    disabled={publicBusy}
                    onChange={(event) => {
                      setBio(event.target.value)
                      setPublicSaved(false)
                      setPublicError(null)
                    }}
                  />
                </label>
                <p className="muted profile-counter">
                  {bio.length} / {BIO_MAX}
                </p>

                <FormFeedback
                  error={publicError}
                  saved={publicSaved}
                  savedMessage="Public profile saved."
                />

                <div className="profile-actions">
                  <button type="submit" disabled={publicBusy || preparingAvatar || !publicDirty}>
                    {publicBusy ? t('General.Status.Saving') : t('General.Button.Save')}
                  </button>
                </div>
              </form>
            </section>
          )}

          {section === 'settings' && (
            <section className="panel" aria-labelledby="profile-settings-heading">
              <h2 id="profile-settings-heading" className="profile-section-title">
                Settings
              </h2>
              <p className="muted profile-section-note">Saved in this browser only.</p>

              <fieldset className="profile-fieldset">
                <legend>Theme</legend>
                <div className="profile-theme-switch">
                  <button
                    type="button"
                    aria-pressed={theme === 'dark'}
                    className={`profile-theme-label${theme === 'dark' ? ' active' : ''}`}
                    onClick={() => onSetTheme?.('dark')}
                  >
                    Dark
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={theme === 'light'}
                    aria-label="Use light theme"
                    className={`profile-switch-track${theme === 'light' ? ' checked' : ''}`}
                    onClick={() => onSetTheme?.(theme === 'dark' ? 'light' : 'dark')}
                  >
                    <span className="profile-switch-thumb" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={theme === 'light'}
                    className={`profile-theme-label${theme === 'light' ? ' active' : ''}`}
                    onClick={() => onSetTheme?.('light')}
                  >
                    Light
                  </button>
                </div>
              </fieldset>

              <ProfileDisplaySettings />
            </section>
          )}

          {section === 'notifications' && (
            <section className="panel" aria-labelledby="profile-notifications-heading">
              <h2 id="profile-notifications-heading" className="profile-section-title">
                {t('General.Term.Notifications')}
              </h2>
              <form className="profile-form" onSubmit={submitNotifications}>
                <div className="profile-notifications">
                  {!hasEmail && (
                    <p className="muted profile-hint">
                      Your account has no email address set, so email notifications cannot be sent.
                    </p>
                  )}
                  <label className="profile-checkbox">
                    <input
                      type="checkbox"
                      checked={!disableEmail}
                      disabled={notifBusy}
                      onChange={(event) => {
                        setDisableEmail(!event.target.checked)
                        setNotifSaved(false)
                        setNotifError(null)
                      }}
                    />
                    <span className="profile-checkbox-text">
                      <span>Receive email notifications</span>
                      <span className="muted profile-checkbox-hint">
                        Turn off to stop game, chat, turn reminder and new-game emails.
                      </span>
                    </span>
                  </label>
                  <label className="profile-checkbox">
                    <input
                      type="checkbox"
                      checked={notifyNewGames}
                      disabled={notifBusy || disableEmail || !hasEmail}
                      onChange={(event) => {
                        setNotifyNewGames(event.target.checked)
                        setNotifSaved(false)
                        setNotifError(null)
                      }}
                    />
                    <span className="profile-checkbox-text">
                      <span>Email me when a new public game is created</span>
                      <span className="muted profile-checkbox-hint">
                        Off by default. Private invite-only games are not included.
                      </span>
                    </span>
                  </label>
                </div>

                <FormFeedback
                  error={notifError}
                  saved={notifSaved}
                  savedMessage="Notification settings saved."
                />

                <div className="profile-actions">
                  <button type="submit" disabled={notifBusy || !notifDirty}>
                    {notifBusy ? t('General.Status.Saving') : t('General.Button.Save')}
                  </button>
                </div>
              </form>
            </section>
          )}

          {section === 'credentials' && (
            <div className="profile-panels">
              <section className="panel" aria-labelledby="profile-username-heading">
                <h2 id="profile-username-heading" className="profile-section-title">
                  Change username
                </h2>
                <form className="profile-form" onSubmit={submitUsername}>
                  <label>
                    Username
                    <input
                      type="text"
                      value={usernameDraft}
                      maxLength={NAME_MAX}
                      autoComplete="username"
                      disabled={usernameBusy}
                      onChange={(event) => {
                        setUsernameDraft(event.target.value)
                        setUsernameSaved(false)
                        setUsernameError(null)
                      }}
                    />
                  </label>
                  <p className="muted profile-hint">Used to sign in and in new games.</p>
                  <label>
                    Current password
                    <input
                      type="password"
                      value={usernamePassword}
                      autoComplete="current-password"
                      disabled={usernameBusy}
                      onChange={(event) => {
                        setUsernamePassword(event.target.value)
                        setUsernameSaved(false)
                        setUsernameError(null)
                      }}
                    />
                  </label>
                  <FormFeedback
                    error={usernameError}
                    saved={usernameSaved}
                    savedMessage="Username updated."
                  />
                  <div className="profile-actions">
                    <button
                      type="submit"
                      disabled={usernameBusy || !usernameDirty || usernamePassword === ''}
                    >
                      {usernameBusy ? 'Updating …' : 'Update username'}
                    </button>
                  </div>
                </form>
              </section>

              <section className="panel" aria-labelledby="profile-email-heading">
                <h2 id="profile-email-heading" className="profile-section-title">
                  Change email
                </h2>
                <form className="profile-form" onSubmit={submitEmail} noValidate>
                  <label>
                    Email
                    <input
                      type="email"
                      value={emailDraft}
                      placeholder="you@example.com"
                      autoComplete="email"
                      disabled={emailBusy}
                      onChange={(event) => {
                        setEmailDraft(event.target.value)
                        setEmailSaved(false)
                        setEmailError(null)
                      }}
                    />
                  </label>
                  <p className="muted profile-hint">Leave blank to clear your email address.</p>
                  <label>
                    Current password
                    <input
                      type="password"
                      value={emailPassword}
                      autoComplete="current-password"
                      disabled={emailBusy}
                      onChange={(event) => {
                        setEmailPassword(event.target.value)
                        setEmailSaved(false)
                        setEmailError(null)
                      }}
                    />
                  </label>
                  <FormFeedback
                    error={emailError}
                    saved={emailSaved}
                    savedMessage="Email updated."
                  />
                  <div className="profile-actions">
                    <button
                      type="submit"
                      disabled={emailBusy || !emailDirty || emailPassword === ''}
                    >
                      {emailBusy ? 'Updating …' : 'Update email'}
                    </button>
                  </div>
                </form>
              </section>

              <section className="panel" aria-labelledby="profile-password-heading">
                <h2 id="profile-password-heading" className="profile-section-title">
                  Change password
                </h2>
                <form className="profile-form" onSubmit={submitPassword} noValidate>
                  <label>
                    Current password
                    <input
                      type="password"
                      value={currentPassword}
                      autoComplete="current-password"
                      disabled={passwordBusy}
                      onChange={(event) => {
                        setCurrentPassword(event.target.value)
                        setPasswordSaved(false)
                        setPasswordError(null)
                      }}
                    />
                  </label>
                  <label>
                    New password
                    <input
                      type="password"
                      value={newPassword}
                      minLength={4}
                      autoComplete="new-password"
                      disabled={passwordBusy}
                      onChange={(event) => {
                        setNewPassword(event.target.value)
                        setPasswordSaved(false)
                        setPasswordError(null)
                      }}
                    />
                  </label>
                  <label>
                    Confirm new password
                    <input
                      type="password"
                      value={confirmPassword}
                      minLength={4}
                      autoComplete="new-password"
                      disabled={passwordBusy}
                      onChange={(event) => {
                        setConfirmPassword(event.target.value)
                        setPasswordSaved(false)
                        setPasswordError(null)
                      }}
                    />
                  </label>
                  <FormFeedback
                    error={passwordError}
                    saved={passwordSaved}
                    savedMessage="Password updated. Your other devices are signed out."
                  />
                  <div className="profile-actions">
                    <button
                      type="submit"
                      disabled={
                        passwordBusy ||
                        currentPassword === '' ||
                        newPassword === '' ||
                        confirmPassword === ''
                      }
                    >
                      {passwordBusy ? 'Updating …' : 'Update password'}
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </div>
      </div>
    </main>
  )
}
