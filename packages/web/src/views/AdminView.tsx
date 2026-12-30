import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { errorMessage, isUnauthorized } from '../App.js'
import { useT } from '../i18n/index.js'
import { api } from '../lib/api.js'
import type {
  ReputationEventDto,
  AdminUserDto,
  CleanupCandidateDto,
  CleanupPreviewDto,
  MailProviderName,
  MailSettingsDto,
  PlayerDto,
} from '../lib/api.js'
import { AdminEmailPanel } from './AdminEmail.js'
import { ChatTimestamp } from './ChatTimestamp.js'
import { HouseRulesAdminPanel } from './HouseRulesAdmin.js'
import { MarkdownEditor } from './MarkdownEditor.js'
import type { MarkdownEditorComponent } from './MarkdownEditor.js'
import { handleTabKeyDown } from './tabKeys.js'
import './AdminView.css'

interface Props {
  readonly player: PlayerDto
  readonly onUnauthorized: () => void
  readonly onBack: () => void
  /** Injectable so tests can swap the WYSIWYG editor for a plain textarea. */
  readonly editorComponent?: MarkdownEditorComponent | undefined
}

/** Users shown per page. The list is paged in the browser, not on the server. */
const PAGE_SIZE = 10

/** The page's tabs: one section is shown at a time (issue #484). */
const GROUPS = [
  { key: 'users', label: 'Users', sections: [{ key: 'accounts', label: 'Accounts' }, { key: 'reputation', label: 'Reputation' }] },
  { key: 'email', label: 'Email', sections: [{ key: 'write', label: 'Write' }, { key: 'provider', label: 'Mail provider' }] },
  { key: 'games', label: 'Games', sections: [{ key: 'rules', label: 'House rules' }, { key: 'cleanup', label: 'Clean up' }] },
] as const

type Group = (typeof GROUPS)[number]
type GroupKey = Group['key']
type SectionKey = Group['sections'][number]['key']

const FIRST_SECTIONS: Readonly<Record<GroupKey, SectionKey>> = { users: 'accounts', email: 'write', games: 'rules' }

function AdminTabs<T extends string>({ label, tabs, active, panelId, onSelect }: {
  readonly label: string
  readonly tabs: readonly { readonly key: T; readonly label: string }[]
  readonly active: T
  /** The panel a tab controls; only the active one is certain to exist. */
  readonly panelId: (key: T) => string
  readonly onSelect: (key: T) => void
}): React.JSX.Element {
  return (
    <div className="tabs admin-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab) => {
        const selected = tab.key === active
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`admin-tab-${tab.key}`}
            aria-selected={selected}
            aria-controls={selected ? panelId(tab.key) : undefined}
            tabIndex={selected ? 0 : -1}
            className={selected ? 'tab active' : 'tab'}
            onClick={() => onSelect(tab.key)}
            onKeyDown={handleTabKeyDown}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}

export function AdminView({
  player,
  onUnauthorized,
  onBack,
  editorComponent: EditorComponent = MarkdownEditor,
}: Props): React.JSX.Element {
  const t = useT()
  const [users, setUsers] = useState<readonly AdminUserDto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)

  const [groupKey, setGroupKey] = useState<GroupKey>('users')
  const [chosen, setChosen] = useState(FIRST_SECTIONS)
  // A section is mounted when first opened, so it loads then, and kept, so a draft survives a tab change
  const [opened, setOpened] = useState<ReadonlySet<SectionKey>>(new Set<SectionKey>(['accounts']))

  /** The user being edited, and the draft values for the free-text fields. */
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftUsername, setDraftUsername] = useState('')
  const [draftEmail, setDraftEmail] = useState('')

  const reload = useCallback(async () => {
    try {
      setUsers(await api.adminUsers())
      setError(null)
    } catch (caught) {
      if (isUnauthorized(caught)) return onUnauthorized()
      setError(errorMessage(caught))
    }
  }, [onUnauthorized])

  useEffect(() => {
    void reload()
  }, [reload])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '') return users
    return users.filter(
      (user) =>
        user.username.toLowerCase().includes(needle) ||
        (user.email ?? '').toLowerCase().includes(needle),
    )
  }, [users, query])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  // A shorter list (after a search or a delete) can leave the page out of range.
  const safePage = Math.min(page, pageCount - 1)
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

  function search(value: string): void {
    setQuery(value)
    setPage(0)
  }

  function startEdit(user: AdminUserDto): void {
    setEditingId(user.id)
    setDraftUsername(user.username)
    setDraftEmail(user.email ?? '')
    setError(null)
  }

  async function update(
    user: AdminUserDto,
    changes: Parameters<typeof api.updateAdminUser>[1],
  ): Promise<void> {
    setBusyId(user.id)
    setError(null)
    try {
      const updated = await api.updateAdminUser(user.id, changes)
      setUsers((current) =>
        current.map((candidate) => (candidate.id === updated.id ? updated : candidate)),
      )
    } catch (caught) {
      if (isUnauthorized(caught)) {
        onUnauthorized()
        return
      }
      setError(errorMessage(caught))
      throw caught
    } finally {
      setBusyId(null)
    }
  }

  // Turning mail back on overrides a choice the player may have made with the unsubscribe link, so it is asked first
  function setReceivesEmail(user: AdminUserDto, receives: boolean): void {
    if (receives && !window.confirm(
      `Send email to ${user.username} again? They may have unsubscribed, so only do this if they asked.`,
    )) return
    void update(user, { disableEmail: !receives }).catch(() => undefined)
  }

  async function saveEdit(user: AdminUserDto): Promise<void> {
    const username = draftUsername.trim()
    const email = draftEmail.trim()
    const changes: Parameters<typeof api.updateAdminUser>[1] = {
      ...(username !== user.username ? { username } : {}),
      ...(email !== (user.email ?? '') ? { email: email === '' ? null : email } : {}),
    }
    // Nothing actually changed — just leave edit mode.
    if (Object.keys(changes).length === 0) {
      setEditingId(null)
      return
    }
    try {
      await update(user, changes)
      setEditingId(null)
    } catch {
      // update() already surfaced the error; stay in edit mode to fix or retry.
    }
  }

  async function remove(user: AdminUserDto): Promise<void> {
    if (!window.confirm(`Delete ${user.username} permanently?`)) return
    setBusyId(user.id)
    setError(null)
    try {
      await api.deleteAdminUser(user.id)
      setUsers((current) => current.filter((candidate) => candidate.id !== user.id))
    } catch (caught) {
      if (isUnauthorized(caught)) return onUnauthorized()
      setError(errorMessage(caught))
    } finally {
      setBusyId(null)
    }
  }

  const group = GROUPS.find((candidate) => candidate.key === groupKey) ?? GROUPS[0]
  const section = chosen[group.key]

  function show(nextGroup: GroupKey, nextSection: SectionKey): void {
    setGroupKey(nextGroup)
    setChosen((current) => ({ ...current, [nextGroup]: nextSection }))
    setOpened((current) => new Set(current).add(nextSection))
  }

  function panel(key: SectionKey, content: React.ReactNode): React.JSX.Element | null {
    if (!opened.has(key)) return null
    return (
      <div id={`admin-panel-${key}`} role="tabpanel" aria-labelledby={`admin-tab-${key}`} hidden={key !== section}>
        {content}
      </div>
    )
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>Admin</h1>
        <button onClick={onBack}>Back to games</button>
      </div>
      {error !== null && <div className="error">{error}</div>}

      <AdminTabs
        label="Admin areas"
        tabs={GROUPS}
        active={group.key}
        panelId={(key) => `admin-panel-${chosen[key]}`}
        onSelect={(key) => show(key, chosen[key])}
      />
      <AdminTabs<SectionKey>
        label={`${group.label} sections`}
        tabs={group.sections.map((item) => ({
          key: item.key,
          label: item.key === 'rules' ? t('General.Term.HouseRules') : item.label,
        }))}
        active={section}
        panelId={(key) => `admin-panel-${key}`}
        onSelect={(key) => show(group.key, key)}
      />

      {panel('accounts', (
        <>
          <p className="muted">Manage roles and access. Passwords are never shown here.</p>
          <section className="panel">
            <div className="row" style={{ marginBottom: '0.75rem' }}>
              <input
                type="search"
                placeholder="Search username or email"
                value={query}
                onChange={(event) => search(event.target.value)}
                style={{ flex: 1, minWidth: '12rem' }}
              />
              <span className="muted" style={{ whiteSpace: 'nowrap' }}>
                {filtered.length} {filtered.length === 1 ? 'user' : 'users'}
              </span>
            </div>

            <ul className="list">
              {visible.map((user) => {
                const busy = busyId === user.id
                const isCurrent = user.id === player.id
                const editing = editingId === user.id

                return (
                  <li key={user.id}>
                    {editing ? (
                      <div className="admin-edit" style={{ minWidth: '16rem', flex: 1 }}>
                        <label className="inline-label">
                          Username
                          <input
                            value={draftUsername}
                            disabled={busy}
                            onChange={(event) => setDraftUsername(event.target.value)}
                          />
                        </label>
                        <label className="inline-label">
                          Email
                          <input
                            type="email"
                            placeholder="No email"
                            value={draftEmail}
                            disabled={busy}
                            onChange={(event) => setDraftEmail(event.target.value)}
                          />
                        </label>
                      </div>
                    ) : (
                      <div style={{ minWidth: '12rem' }}>
                        <strong>{user.username}</strong>
                        <div className="muted">{user.email ?? 'No email'}</div>
                      </div>
                    )}

                    <label className="inline-label">
                      Role
                      <select
                        value={user.role}
                        disabled={busy || isCurrent || editing}
                        onChange={(event) =>
                          void update(user, { role: event.target.value as 'user' | 'admin' })
                        }
                      >
                        <option value="user">user</option>
                        <option value="admin">admin</option>
                      </select>
                    </label>
                    <label className="inline-label">
                      <input
                        type="checkbox"
                        checked={!user.disabled}
                        disabled={busy || isCurrent || editing}
                        onChange={(event) => void update(user, { disabled: !event.target.checked })}
                      />
                      Enabled
                    </label>
                    <label className="inline-label">
                      <input
                        type="checkbox"
                        checked={user.disableEmail !== true}
                        disabled={busy || editing}
                        onChange={(event) => setReceivesEmail(user, event.target.checked)}
                      />
                      Receives email
                    </label>
                    <span className="spacer" style={{ flex: 1 }} />

                    {editing ? (
                      <>
                        <button
                          className="small primary"
                          disabled={busy || draftUsername.trim() === ''}
                          onClick={() => void saveEdit(user)}
                        >
                          {t('General.Button.Save')}
                        </button>
                        <button className="small" disabled={busy} onClick={() => setEditingId(null)}>
                          {t('General.Button.Cancel')}
                        </button>
                      </>
                    ) : (
                      <button
                        className="small"
                        disabled={busy || editingId !== null}
                        title="Edit username or email"
                        onClick={() => startEdit(user)}
                      >
                        {t('General.Button.Edit')}
                      </button>
                    )}
                    <button
                      className="danger small"
                      disabled={busy || isCurrent || editing}
                      onClick={() => void remove(user)}
                    >
                      {t('General.Button.Delete')}
                    </button>
                  </li>
                )
              })}
            </ul>
            {filtered.length === 0 && <p className="muted">No users found.</p>}

            {pageCount > 1 && (
              <div className="pager">
                <button className="small" disabled={safePage <= 0} onClick={() => setPage(safePage - 1)}>
                  ‹ Prev
                </button>
                <span className="muted">
                  Page {safePage + 1} / {pageCount}
                </span>
                <button
                  className="small"
                  disabled={safePage >= pageCount - 1}
                  onClick={() => setPage(safePage + 1)}
                >
                  Next ›
                </button>
              </div>
            )}
          </section>
        </>
      ))}
      {panel('reputation', (
        <ReputationAdminPanel usernames={users.map((user) => user.username)} onUnauthorized={onUnauthorized} />
      ))}
      {panel('write', (
        <AdminEmailPanel users={users} onUnauthorized={onUnauthorized} editorComponent={EditorComponent} />
      ))}
      {panel('provider', <MailProviderPanel onUnauthorized={onUnauthorized} />)}
      {panel('rules', <HouseRulesAdminPanel onUnauthorized={onUnauthorized} />)}
      {panel('cleanup', <FinishedGameCleanupPanel onUnauthorized={onUnauthorized} />)}
    </>
  )
}

const REPUTATION_WORDS: Readonly<Record<ReputationEventDto['kind'], string>> = {
  finished: 'Finished',
  overtime: 'Finished over time',
  missedReady: 'Missed the ready check',
  left: 'Left the game',
  kicked: 'Was kicked',
}

/** What a player's reputation is made of, so a mistake can be taken out (issue #473). */
function ReputationAdminPanel({ usernames, onUnauthorized }: {
  readonly usernames: readonly string[]
  readonly onUnauthorized: () => void
}): React.JSX.Element {
  const t = useT()
  const [username, setUsername] = useState('')
  const [events, setEvents] = useState<readonly ReputationEventDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A slow answer for the player chosen before must not be shown as the next one's
  const chosen = useRef('')

  const load = async (name: string): Promise<void> => {
    chosen.current = name
    setEvents(null)
    setError(null)
    if (name === '') return
    try {
      const found = await api.adminReputation(name)
      if (chosen.current === name) setEvents(found)
    } catch (caught) {
      if (isUnauthorized(caught)) return onUnauthorized()
      if (chosen.current === name) setError(errorMessage(caught))
    }
  }

  const remove = async (event: ReputationEventDto): Promise<void> => {
    if (!window.confirm(`Remove "${REPUTATION_WORDS[event.kind]}" in ${event.gameName} from ${username}?`)) return
    try {
      await api.adminRemoveReputation(event.id)
      // Another player may have been chosen while this was out: their list stays as it is
      if (chosen.current === username) await load(username)
    } catch (caught) {
      if (isUnauthorized(caught)) return onUnauthorized()
      if (chosen.current === username) setError(errorMessage(caught))
    }
  }

  return (
    <section className="panel">
      <h2>Reputation</h2>
      <p className="muted">Removing an entry works the player&rsquo;s percentage out again.</p>
      <label className="inline-label">
        Player
        <select
          aria-label="Reputation of player"
          value={username}
          onChange={(event) => {
            setUsername(event.target.value)
            void load(event.target.value)
          }}
        >
          <option value="">Choose a player</option>
          {usernames.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      {error !== null && <div className="error">{error}</div>}
      {events !== null && events.length === 0 && <p className="muted">Nothing recorded.</p>}
      {events !== null && events.length > 0 && (
        <ul>
          {[...events].reverse().map((event) => (
            <li key={event.id}>
              {REPUTATION_WORDS[event.kind]} · {event.gameName} · <ChatTimestamp createdAt={event.at} />{' '}
              <button type="button" className="small danger" onClick={() => void remove(event)}>{t('General.Button.Remove')}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The server accepts a daily limit of this range; the field is invalid outside it. */
const MAIL_LIMIT_MIN = 1
const MAIL_LIMIT_MAX = 10_000

/** A whole number in the server's range, or `'invalid'`. */
function parseMailLimit(text: string): number | 'invalid' {
  const trimmed = text.trim()
  return /^[0-9]+$/.test(trimmed) &&
    Number(trimmed) >= MAIL_LIMIT_MIN &&
    Number(trimmed) <= MAIL_LIMIT_MAX
    ? Number(trimmed)
    : 'invalid'
}

const PROVIDER_NAMES: Readonly<Record<MailProviderName, string>> = {
  resend: 'Resend',
  mailjet: 'Mailjet',
}
const PROVIDERS: readonly MailProviderName[] = ['resend', 'mailjet']

/** Phone-sized targets for the card's controls, without touching the shared stylesheet. */
const TOUCH_TARGET = { minHeight: '2.75rem' } as const

/**
 * "Mail provider" (issue #384): which provider sends mail first and how many a
 * UTC day, after which the other one takes over until the next UTC day. It sits
 * in a stack of full-width labels, so nothing needs sideways scrolling on a phone.
 */
function MailProviderPanel({
  onUnauthorized,
}: {
  readonly onUnauthorized: () => void
}): React.JSX.Element {
  const t = useT()
  const [settings, setSettings] = useState<MailSettingsDto | null>(null)
  const [provider, setProvider] = useState<MailProviderName>('resend')
  const [limitText, setLimitText] = useState('')
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  /** Shows what the server has, in the form fields as well. */
  const show = useCallback((loaded: MailSettingsDto): void => {
    setSettings(loaded)
    setProvider(loaded.defaultProvider)
    setLimitText(String(loaded.dailyLimit))
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const loaded = await api.mailSettings()
        if (!cancelled) show(loaded)
      } catch (caught) {
        if (cancelled) return
        if (isUnauthorized(caught)) return onUnauthorized()
        setError(errorMessage(caught))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [onUnauthorized, show])

  const limit = parseMailLimit(limitText)
  const changed =
    settings !== null && (provider !== settings.defaultProvider || limit !== settings.dailyLimit)

  async function save(): Promise<void> {
    if (working || settings === null || limit === 'invalid' || !changed) return
    setWorking(true)
    setError(null)
    setNotice(null)
    try {
      show(await api.saveMailSettings({ defaultProvider: provider, dailyLimit: limit }))
      setNotice('Saved. The next mail uses the new settings.')
    } catch (caught) {
      if (isUnauthorized(caught)) return onUnauthorized()
      setError(errorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  const other: MailProviderName = settings?.defaultProvider === 'resend' ? 'mailjet' : 'resend'
  const missing = settings === null ? [] : PROVIDERS.filter((name) => !settings.configured[name])

  return (
    <section className="panel">
      <h2>Mail provider</h2>
      <p className="muted">
        Mail goes to the default provider until it has sent the daily limit in a UTC day. The
        other provider sends the rest of that day, and the count starts again at 00:00 UTC.
      </p>
      {error !== null && <div className="error">{error}</div>}
      {notice !== null && <div className="notice">{notice}</div>}

      <label>
        Default provider
        <select
          value={provider}
          disabled={working || settings === null}
          style={TOUCH_TARGET}
          onChange={(event) => setProvider(event.target.value as MailProviderName)}
        >
          {PROVIDERS.map((name) => (
            <option key={name} value={name}>
              {PROVIDER_NAMES[name]}
              {settings !== null && !settings.configured[name] ? ' (not configured)' : ''}
            </option>
          ))}
        </select>
      </label>

      <label>
        Daily limit for the default provider
        <input
          type="number"
          inputMode="numeric"
          min={MAIL_LIMIT_MIN}
          max={MAIL_LIMIT_MAX}
          step={1}
          value={limitText}
          disabled={working || settings === null}
          style={TOUCH_TARGET}
          onChange={(event) => setLimitText(event.target.value)}
        />
      </label>
      {limit === 'invalid' && settings !== null && (
        <div className="error">
          The daily limit must be a whole number from {MAIL_LIMIT_MIN} to {MAIL_LIMIT_MAX}.
        </div>
      )}

      <div className="row">
        <button
          className="primary"
          style={{ ...TOUCH_TARGET, flex: '1 1 8rem' }}
          disabled={working || !changed || limit === 'invalid'}
          onClick={() => void save()}
        >
          {working ? t('General.Status.Saving') : t('General.Button.Save')}
        </button>
      </div>

      {settings !== null && (
        <>
          <h3 style={{ marginTop: '1rem' }}>Sent today (UTC {settings.day})</h3>
          <ul className="list">
            <li>
              <span>
                <strong>{PROVIDER_NAMES[settings.defaultProvider]}</strong> (default)
              </span>
              <span className="spacer" style={{ flex: 1 }} />
              <span>
                {settings.usage[settings.defaultProvider]} of {settings.dailyLimit}
              </span>
            </li>
            <li>
              <span>
                <strong>{PROVIDER_NAMES[other]}</strong> (takes over after the limit)
              </span>
              <span className="spacer" style={{ flex: 1 }} />
              <span>{settings.usage[other]}</span>
            </li>
          </ul>
          {missing.length > 0 && (
            <p className="muted">
              {missing.map((name) => PROVIDER_NAMES[name]).join(' and ')}{' '}
              {missing.length === 1 ? 'has' : 'have'} no keys on the server.{' '}
              {missing.length === PROVIDERS.length
                ? 'No mail is sent.'
                : 'Mail then always goes through the other provider, and the daily limit is not applied.'}
            </p>
          )}
        </>
      )}
    </section>
  )
}

/** Megabytes as the panel shows them; a sliver is "under 0.1 MB", not "0.0 MB". */
function formatMegabytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024)
  return bytes > 0 && megabytes < 0.05 ? 'under 0.1 MB' : `${megabytes.toFixed(1)} MB`
}

/** What each confirmation says, and what it keeps: the replay goes, the final state stays. */
const CLEANUP_LOSS =
  'The step by step replay of the game is lost. The final board, the log and the chat stay.'

/**
 * "Clean up finished games": shrinks games that have ended to their newest
 * revision. The dry run is read when the admin asks for it, and again after each
 * cleanup, never on a timer. A server cap per request means "Clean up all" may
 * need pressing more than once.
 */
function FinishedGameCleanupPanel({
  onUnauthorized,
}: {
  readonly onUnauthorized: () => void
}): React.JSX.Element {
  const t = useT()
  const [preview, setPreview] = useState<CleanupPreviewDto | null>(null)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  /** Runs one action, reporting a failure here and a lapsed session to the app. */
  async function act(action: () => Promise<void>): Promise<void> {
    setWorking(true)
    setError(null)
    try {
      await action()
    } catch (caught) {
      if (isUnauthorized(caught)) return onUnauthorized()
      setError(errorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function load(): Promise<void> {
    setNotice(null)
    await act(async () => {
      setPreview(await api.cleanupPreview())
    })
  }

  async function cleanOne(game: CleanupCandidateDto): Promise<void> {
    if (working) return
    if (
      !window.confirm(
        `Clean up ${game.name}? ${game.removableRevisions} of its ${game.revisions} saved ` +
          `states (about ${formatMegabytes(game.removableBytes)}) will be removed. ${CLEANUP_LOSS}`,
      )
    ) {
      return
    }
    await run(game.id)
  }

  async function cleanAll(): Promise<void> {
    if (working || preview === null || preview.games.length === 0) return
    if (
      !window.confirm(
        `Clean up ${preview.games.length} finished ${preview.games.length === 1 ? 'game' : 'games'}? ` +
          `${preview.totalRevisions} saved states (about ${formatMegabytes(preview.totalBytes)}) ` +
          `will be removed, the largest games first. Each press handles a limited number of games; press again if some remain. ${CLEANUP_LOSS}`,
      )
    ) {
      return
    }
    await run(undefined)
  }

  async function run(gameId: string | undefined): Promise<void> {
    setNotice(null)
    await act(async () => {
      const result = await api.cleanFinishedGames(gameId)
      setNotice(
        `Removed ${result.totalRevisions} saved states (about ${formatMegabytes(result.totalBytes)}) ` +
          `from ${result.games.length} ${result.games.length === 1 ? 'game' : 'games'}.` +
          (result.remaining > 0
            ? ` ${result.remaining} more ${result.remaining === 1 ? 'game is' : 'games are'} left; press "Clean up all" again.`
            : ''),
      )
      // Refresh from the server rather than subtracting here: it is the source of the numbers.
      setPreview(await api.cleanupPreview())
    })
  }

  return (
    <section className="panel">
      <h2>Clean up finished games</h2>
      <p className="muted">
        A finished game keeps a saved state after every move, only so it can be replayed step
        by step. Cleaning removes all of them except the last: the final board, the log and the
        chat stay, and so do the highscore and ratings. Games that are still running are never
        touched. The database may not report a smaller size at once, because D1 reuses the
        freed space. To undo a mistake, restore the database with D1 Time Travel (
        <code>wrangler d1 time-travel info playciv</code>).
      </p>
      {error !== null && <div className="error">{error}</div>}
      {notice !== null && <div className="notice">{notice}</div>}

      <div className="row">
        <button disabled={working} onClick={() => void load()}>
          {preview === null ? 'Show what can be cleaned' : t('General.Button.Refresh')}
        </button>
      </div>

      {preview !== null && preview.games.length === 0 && (
        <p className="muted">No finished game has anything to clean up.</p>
      )}
      {preview !== null && preview.games.length > 0 && (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Game</th>
                  <th>Saved states</th>
                  <th>Would free</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {preview.games.map((game) => (
                  <tr key={game.id}>
                    <td>{game.name}</td>
                    <td>
                      {game.removableRevisions} of {game.revisions}
                    </td>
                    <td>{formatMegabytes(game.removableBytes)}</td>
                    <td>
                      <button
                        className="small"
                        disabled={working}
                        aria-label={`Clean up ${game.name}`}
                        onClick={() => void cleanOne(game)}
                      >
                        Clean up
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total</td>
                  <td>{preview.totalRevisions}</td>
                  <td>{formatMegabytes(preview.totalBytes)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="row">
            <button className="danger" disabled={working} onClick={() => void cleanAll()}>
              Clean up all
            </button>
          </div>
        </>
      )}
    </section>
  )
}
