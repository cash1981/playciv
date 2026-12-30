/**
 * The chat timeline (issue #215): chat and the log lines of the turn in one timeline.
 * Orders are no longer written here (#279): ending a phase is End turn in "Your
 * actions". Orders written earlier stay in the timeline, tagged with their turn and
 * phase.
 *
 * The timeline is public. The Private tab is the viewer's own `gamenote`, which
 * the view already carries for them alone.
 */

import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { TURN_PHASE_LABEL } from '@civ/engine'

import { errorMessage } from '../App.js'
import { api } from '../lib/api.js'
import { whenVisible } from '../lib/polling.js'
import type { ActiveTurnStatus, PlayerView, TimelineMessageDto } from '../lib/api.js'
import {
  DISPLAY_SETTINGS_EVENT,
  DISPLAY_SETTINGS_KEY,
  loadDisplaySettings,
  saveDisplaySettings,
} from '../lib/displaySettings.js'
import type { DisplaySettings } from '../lib/displaySettings.js'
import type { NavigationAttempt } from '../lib/navigationGuard.js'
import { AutoRefreshStatus } from './AutoRefresh.js'
import { ChatTimestamp } from './ChatTimestamp.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { useT } from '../i18n/index.js'
import { MarkdownEditor } from './MarkdownEditor.js'
import type { MarkdownEditorComponent, MarkdownEditorHandle } from './MarkdownEditor.js'
import { colorClass } from './playerColor.js'
import { PrivateLogWorkspace } from './PrivateLogWorkspace.js'
import type { SaveStatus } from './PrivateLogWorkspace.js'
import { handleTabKeyDown } from './tabKeys.js'
import { TradeDealsPanel } from './TradeDealsPanel.js'
import { PHASE_SHORT } from './tradeDeals.js'
import { focusPlayer } from './turnFocus.js'
import './ChatOrdersPanel.css'
import './FloatingChat.css'

const TIMELINE_REFRESH_MS = 10_000

/** Remembered open/closed state and corner for floating chat (#436). */
export const CHAT_FLOATING_OPEN_KEY = 'civ.chat-floating-open'
export const CHAT_FLOATING_CORNER_KEY = 'civ.chat-floating-corner'
export type FloatingCorner = 'right' | 'left'

function readFloatingOpen(): boolean {
  try {
    return localStorage.getItem(CHAT_FLOATING_OPEN_KEY) === '1'
  } catch {
    return false
  }
}

function writeFloatingOpen(open: boolean): void {
  try {
    localStorage.setItem(CHAT_FLOATING_OPEN_KEY, open ? '1' : '0')
  } catch {}
}

function readFloatingCorner(): FloatingCorner {
  try {
    return localStorage.getItem(CHAT_FLOATING_CORNER_KEY) === 'left' ? 'left' : 'right'
  } catch {
    return 'right'
  }
}

function writeFloatingCorner(corner: FloatingCorner): void {
  try {
    localStorage.setItem(CHAT_FLOATING_CORNER_KEY, corner)
  } catch {}
}

/** Whether the main pointer is a finger, so typing is on an on-screen keyboard. */
const isTouchPointer = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

function useFloatingChat(): {
  readonly floating: boolean
  readonly setFloating: (next: boolean) => void
} {
  const latestRef = useRef<DisplaySettings>(loadDisplaySettings())
  const [setting, setSetting] = useState<boolean>(() => latestRef.current.floatingChat)
  useEffect(() => {
    const onSettings = (event: Event): void => {
      const detail = (event as CustomEvent<Partial<DisplaySettings> | undefined>).detail
      const next = detail === undefined ? loadDisplaySettings() : { ...latestRef.current, ...detail }
      latestRef.current = next
      setSetting(next.floatingChat)
    }
    const onStorage = (event: StorageEvent): void => {
      if (event.key === null || event.key === DISPLAY_SETTINGS_KEY) {
        const next = loadDisplaySettings()
        latestRef.current = next
        setSetting(next.floatingChat)
      }
    }
    window.addEventListener(DISPLAY_SETTINGS_EVENT, onSettings)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(DISPLAY_SETTINGS_EVENT, onSettings)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  const setFloating = useCallback((next: boolean): void => {
    const updated: DisplaySettings = { ...latestRef.current, floatingChat: next }
    latestRef.current = updated
    setSetting(next)
    saveDisplaySettings(updated)
  }, [])
  return { floating: setting, setFloating }
}

function ChatBubbleIcon(): React.JSX.Element {
  return (
    <svg
      className="chat-floating-icon"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  )
}

/** Counts chat messages from other players that have not been seen yet. */
export function countUnreadChat(
  messages: readonly TimelineMessageDto[],
  seenIds: ReadonlySet<string>,
  viewerUsername: string | null,
): number {
  let count = 0
  for (const row of messages) {
    if (row.kind !== 'chat') continue
    if (seenIds.has(row.id)) continue
    if (viewerUsername !== null && row.username === viewerUsername) continue
    count += 1
  }
  return count
}

/** What the timeline shows next to a nickname; both are already public in the view. */
export interface ChatAuthor {
  readonly civilization: string | null
  readonly color: string | null
}

// react-markdown and its parser are a large part of the bundle, so they load on
// first use. The plain text shows
// until they have, and for as long as they fail to.
// A rejected import (a deploy replaced the chunk, a flaky connection) would otherwise
// reach the root and blank the page, as Suspense only catches suspending. So the
// import resolves to the plain text component instead.
function PlainMarkdown({ markdown }: { readonly markdown: string }): React.JSX.Element {
  return <div className="safe-markdown chat-orders-plain">{markdown}</div>
}

const SafeMarkdown = lazy(() =>
  import('./SafeMarkdown.js')
    .then((module) => ({ default: module.SafeMarkdown }))
    .catch(() => ({ default: PlainMarkdown })),
)

type Filter = 'all' | 'chat' | 'deals' | 'private'

const FILTERS: readonly { readonly filter: Filter; readonly label: string }[] = [
  { filter: 'all', label: 'All' },
  { filter: 'chat', label: 'Messages' },
  { filter: 'deals', label: 'Trade deals' },
  { filter: 'private', label: 'Private' },
]

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/**
 * Adds `incoming` (one server page, oldest first) to what is already loaded,
 * by id. A row already held is refreshed in place; an unknown row goes right
 * after the row before it in the page, or at the very start when nothing before
 * it is known. That puts an older page in front and new rows at the end without
 * trusting timestamps to sort, so the server's order is kept.
 *
 * This assumes a page either overlaps what is held or is the older page fetched
 * with `before`. A page that overlaps nothing goes to the front, which is right
 * for Load more and would be wrong for a newer page with a gap before it, such
 * as a refresh that arrives after the turn moved on by more than one. The server
 * always answers the whole current turn, so that gap cannot come up today.
 */
export function mergeTimeline(
  existing: readonly TimelineMessageDto[],
  incoming: readonly TimelineMessageDto[],
): readonly TimelineMessageDto[] {
  const merged = [...existing]
  let anchor = -1
  for (const row of incoming) {
    const at = merged.findIndex((held) => held.id === row.id)
    if (at === -1) {
      anchor += 1
      merged.splice(anchor, 0, row)
    } else {
      merged[at] = row
      anchor = at
    }
  }
  return merged
}

/**
 * The ids of orders a newer order from the same player, turn and phase has
 * replaced. The newest counts, and `history` on the server keeps every version.
 */
export function replacedOrderIds(messages: readonly TimelineMessageDto[]): ReadonlySet<string> {
  const newest = new Set<string>()
  const replaced = new Set<string>()
  for (const row of [...messages].reverse()) {
    if (row.kind !== 'order') continue
    const key = `${row.username}\u0000${row.turnNumber}\u0000${row.phase}`
    if (newest.has(key)) replaced.add(row.id)
    else newest.add(key)
  }
  return replaced
}

const isVisible = (row: TimelineMessageDto, filter: Filter): boolean => {
  if (filter === 'chat') return row.kind === 'chat'
  return true
}

/**
 * `Turn 4 · Alice's turn — city management phase` (`choosing civilization / setup` in the setup stage), or `Turn 4 · Your turn — ...`
 * when the player in focus (see `focusPlayer`) is the viewer, with that
 * player's own phase. The full list of who is missing what is the status strip
 * below the title.
 */
export function turnTitle(activeTurn: ActiveTurnStatus | null, viewerUsername?: string): string {
  if (activeTurn === null) return 'Waiting for players'
  const turn = `Turn ${activeTurn.turnNumber}`
  const focus = focusPlayer(activeTurn)
  if (focus === null) return `${turn} · everyone is done`
  const who = focus.username === viewerUsername ? 'Your turn' : `${focus.username}'s turn`
  // The setup stage (#374): the holder is choosing a civilization or doing setup, which is before any phase
  if (activeTurn.stage === 'setup' && focus.username === activeTurn.username) return `${turn} · ${who} — choosing civilization / setup`
  return `${turn} · ${who} — ${TURN_PHASE_LABEL[focus.phase]} phase`
}

/**
 * The system row the server writes when a turn starts. It is told apart by its
 * text: "Turn 5: Bob starts with the Start of turn phase", from the engine's log
 * line. The done rows read "Turn 5 - Bob marked ...", so they never match.
 */
export const isTurnDivider = (row: TimelineMessageDto): boolean =>
  row.kind === 'system' &&
  row.phase === 'SOT' &&
  row.turnNumber !== null &&
  /^Turn \d+: .+ starts with the Start of turn phase$/.test(row.message)

/** The question to ask before an out-of-turn draw, or `null` when the viewer may just draw. */
export function outOfTurnQuestion(view: PlayerView): string | null {
  if (view.you === null) return null
  if (view.activeTurn?.playerId === view.you.playerId) return null
  const up = view.activeTurn?.username
  return `It is not your turn. ${up === undefined ? 'Nobody is up' : `${up} is up`}. Draw anyway?`
}

// ---------------------------------------------------------------------------
// Header pieces
// ---------------------------------------------------------------------------

/** Every player with a colour dot and the phase they are on, or Done. */
export function TurnStatusStrip({ view }: { readonly view: PlayerView }): React.JSX.Element {
  const seats = [...(view.you === null ? [] : [view.you]), ...view.opponents].sort(
    (left, right) => left.playernumber - right.playernumber,
  )
  const waiting = view.activeTurn?.waitingFor ?? []
  return (
    <ul className="chat-orders-strip" aria-label="Turn progress">
      {seats.map((seat) => {
        const phase = waiting.find((entry) => entry.username === seat.username)?.phase
        return (
          <li key={seat.playerId}>
            <span className={`chat-orders-dot ${colorClass(seat.color) ?? 'muted'}`} aria-hidden="true" />
            <span>{seat.username}</span>
            <span className="muted">{phase === undefined ? 'Done' : PHASE_SHORT[phase]}</span>
          </li>
        )
      })}
    </ul>
  )
}

// ---------------------------------------------------------------------------
// One message
// ---------------------------------------------------------------------------

function TimelineRow({
  row,
  author,
  replaced,
}: {
  readonly row: TimelineMessageDto
  readonly author: ChatAuthor | undefined
  readonly replaced: boolean
}): React.JSX.Element {
  if (isTurnDivider(row)) {
    return (
      <li className="chat-orders-message chat-orders-divider" aria-label={row.message}>
        <span>{row.message}</span>
      </li>
    )
  }
  if (row.kind === 'system') {
    return (
      <li className="chat-orders-message chat-orders-system">
        <span>{row.message}</span> <ChatTimestamp createdAt={row.createdAt} />
      </li>
    )
  }
  const tone = colorClass(author?.color ?? null)
  return (
    <li className={`chat-orders-message ${tone ?? ''}`.trim()} data-kind={row.kind}>
      <div className="chat-orders-meta">
        {/* "Greeks - nickname": one box, so the civ never ends up alone at the end of a line */}
        <span className="chat-orders-author">
          {author?.civilization != null && <small className={tone}>{author.civilization} - </small>}
          <strong className={tone}>{row.username}</strong>
        </span>
        <ChatTimestamp createdAt={row.createdAt} />
        {row.kind === 'order' && row.turnNumber !== null && row.phase !== null && (
          <span className="tag turn">{`T${row.turnNumber} · ${PHASE_SHORT[row.phase]}`}</span>
        )}
        {replaced && <span className="tag">replaced</span>}
      </div>
      <div className={replaced ? 'chat-orders-body chat-orders-replaced' : 'chat-orders-body'}>
        <Suspense fallback={<PlainMarkdown markdown={row.message} />}>
          <SafeMarkdown markdown={row.message} />
        </Suspense>
      </div>
    </li>
  )
}

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

interface Props {
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  /** Replaying a revision or an ended game: read, but do not write. */
  readonly readOnly: boolean
  /** A revision is on screen. The private log is not part of the history. */
  readonly replaying?: boolean
  readonly run: (action: () => Promise<PlayerView | unknown>) => Promise<void>
  readonly reloadCount: number
  readonly autoRefresh: boolean
  /** How often it refreshes by itself; a live game with a socket is told of new lines and asks rarely. */
  readonly refreshMs?: number
  /** Changes when a new line has been announced. */
  readonly announced?: number
  /** An admin may post chat in any game, seated or not. */
  readonly isAdmin?: boolean
  readonly authors?: ReadonlyMap<string, ChatAuthor>
  readonly editorComponent?: MarkdownEditorComponent | undefined
}

export function ChatOrdersPanel({
  gameId,
  view,
  busy,
  readOnly,
  replaying = false,
  run,
  reloadCount,
  autoRefresh,
  refreshMs = TIMELINE_REFRESH_MS,
  announced = 0,
  isAdmin = false,
  authors,
  editorComponent: EditorComponent = MarkdownEditor,
}: Props): React.JSX.Element {
  const t = useT()
  const [messages, setMessages] = useState<readonly TimelineMessageDto[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [dealsTurn, setDealsTurn] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  const [privateNote, setPrivateNote] = useState(view.you?.gamenote ?? '')
  const [privateDirty, setPrivateDirty] = useState(false)
  const [privateStatus, setPrivateStatus] = useState<SaveStatus>('saved')
  const { floating, setFloating } = useFloatingChat()
  const [floatingOpen, setFloatingOpen] = useState<boolean>(readFloatingOpen)
  const [corner, setCorner] = useState<FloatingCorner>(readFloatingCorner)
  const [unreadCount, setUnreadCount] = useState(0)

  const requestEpoch = useRef(0)
  // Bumped when the game changes or the panel goes: an answer for the old game
  // must land nowhere, Load more included.
  const gameEpoch = useRef(0)
  const firstPageLoaded = useRef(false)
  const initializedSeenRef = useRef(false)
  const seenChatIdsRef = useRef<Set<string>>(new Set())
  const launcherRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const popOutRef = useRef<HTMLButtonElement>(null)
  const focusIntentRef = useRef<'drawer' | 'launcher' | 'popout' | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  // scrollHeight before older rows went in, so the view stays where it was
  const prependFrom = useRef<number | null>(null)
  // The last scrollTop seen while the box was shown: a hidden box (another panel tab) loses its position
  const shownScrollTop = useRef(0)
  const composerEditorRef = useRef<MarkdownEditorHandle | null>(null)
  const privateEditorRef = useRef<MarkdownEditorHandle | null>(null)
  const privateDirtyRef = useRef(false)
  const canWrite = (view.you !== null || isAdmin) && !readOnly
  const remoteNote = view.you?.gamenote ?? ''
  const viewerUsername = view.you?.username ?? null

  const load = useCallback(async () => {
    const epoch = ++requestEpoch.current
    try {
      const page = await api.chatPage(gameId)
      if (epoch !== requestEpoch.current) return
      // Seed seen ids on the first page for a game so initial history never triggers an unread badge.
      if (!initializedSeenRef.current) {
        initializedSeenRef.current = true
        for (const row of page.messages) seenChatIdsRef.current.add(row.id)
      }
      setMessages((held) => mergeTimeline(held, page.messages))
      // Later refreshes must not un-hide "Load more" after older turns were fetched
      if (!firstPageLoaded.current) {
        firstPageLoaded.current = true
        setHasMore(page.hasMore)
      }
      setLoadError(null)
    } catch (caught) {
      if (epoch !== requestEpoch.current) return
      setLoadError(errorMessage(caught))
    }
  }, [gameId])

  // Declared before the load effect so a new game starts empty, then loads.
  useEffect(() => {
    setMessages([])
    setHasMore(false)
    setLoadingMore(false)
    setLoadError(null)
    setUnreadCount(0)
    setDealsTurn(null)
    firstPageLoaded.current = false
    initializedSeenRef.current = false
    seenChatIdsRef.current.clear()
    requestEpoch.current += 1
    gameEpoch.current += 1
    return () => {
      requestEpoch.current += 1
      gameEpoch.current += 1
    }
  }, [gameId])

  // What a hidden page was told of and has not fetched: it is asked for when the page is shown
  const owed = useRef(false)
  const loadedWith = useRef<typeof load | null>(null)
  useEffect(() => {
    // Another game loads at once. A change to the board under a hidden page can wait
    if (loadedWith.current === load && document.visibilityState === 'hidden') {
      owed.current = true
      return
    }
    loadedWith.current = load
    void load()
  }, [load, reloadCount])

  const heard = useRef(announced)
  useEffect(() => {
    if (announced === heard.current) return
    heard.current = announced
    if (document.visibilityState === 'hidden') owed.current = true
    else void load()
  }, [announced, load])

  // Shown again: once, whether it is the refresh that catches up or something that waited (also after the game ended)
  useEffect(() => whenVisible(() => {
    if (!autoRefresh && !owed.current) return
    owed.current = false
    void load()
  }), [autoRefresh, load])

  // A load that failed is soon tried again, also where the panel otherwise asks rarely
  const every = loadError === null ? refreshMs : TIMELINE_REFRESH_MS
  useEffect(() => {
    if (!autoRefresh) return
    // A hidden page is not asked about
    const id = setInterval(() => {
      if (document.visibilityState !== 'hidden') void load()
    }, every)
    return () => clearInterval(id)
  }, [autoRefresh, load, every])

  const loadMore = async (): Promise<void> => {
    const oldest = messages[0]
    if (oldest === undefined || loadingMore) return
    const epoch = gameEpoch.current
    setLoadingMore(true)
    try {
      const page = await api.chatPage(gameId, oldest.id)
      if (epoch !== gameEpoch.current) return
      prependFrom.current = scrollRef.current?.scrollHeight ?? null
      // Older history loaded on request must never count as unread.
      for (const row of page.messages) seenChatIdsRef.current.add(row.id)
      setMessages((held) => mergeTimeline(held, page.messages))
      setHasMore(page.hasMore)
      setLoadError(null)
    } catch (caught) {
      if (epoch !== gameEpoch.current) return
      setLoadError(errorMessage(caught))
    } finally {
      if (epoch === gameEpoch.current) setLoadingMore(false)
    }
  }

  useEffect(() => {
    if (!initializedSeenRef.current) return
    if (!floating || floatingOpen) {
      for (const row of messages) seenChatIdsRef.current.add(row.id)
      setUnreadCount(0)
      return
    }
    setUnreadCount(countUnreadChat(messages, seenChatIdsRef.current, viewerUsername))
  }, [messages, floating, floatingOpen, viewerUsername])

  // Escape collapses the floating drawer unless another handler, modal dialog or site menu owns it.
  useEffect(() => {
    if (!floating || !floatingOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('[aria-modal="true"], .nav-sheet, .board-focus') !== null) return
      event.preventDefault()
      focusIntentRef.current = 'launcher'
      setFloatingOpen(false)
      writeFloatingOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [floating, floatingOpen])

  useEffect(() => {
    const intent = focusIntentRef.current
    if (intent === null) return
    if (intent === 'drawer' && floating && floatingOpen) {
      focusIntentRef.current = null
      drawerRef.current?.focus()
    } else if (intent === 'launcher' && floating && !floatingOpen) {
      focusIntentRef.current = null
      launcherRef.current?.focus()
    } else if (intent === 'popout' && !floating) {
      let cancelled = false
      const focusTarget = (): void => {
        if (cancelled || focusIntentRef.current !== 'popout') return
        focusIntentRef.current = null
        const button = popOutRef.current
        if (button !== null && button.closest('[hidden]') === null) {
          button.focus()
          return
        }
        const tab = document.getElementById('chat-orders-tab')
        if (tab !== null) {
          tab.focus()
          return
        }
        const toggle = document.querySelector<HTMLElement>('[aria-controls="chat-orders-content"]')
        if (toggle !== null && toggle.closest('[hidden]') === null) toggle.focus()
      }
      const button = popOutRef.current
      if (button !== null && button.closest('[hidden]') === null) {
        focusTarget()
        return
      }
      // PanelStack re-renders CollapsiblePanel (not ChatOrdersPanel) after register's useLayoutEffect;
      // defer one microtask so the active tabpanel is unhidden before choosing the focus target.
      queueMicrotask(focusTarget)
      return () => { cancelled = true }
    }
  }, [floating, floatingOpen])

  const replaced = useMemo(() => replacedOrderIds(messages), [messages])
  const visible = useMemo(
    () => messages.filter((row) => isVisible(row, filter)),
    [messages, filter],
  )

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (element === null) return
    if (prependFrom.current !== null) {
      element.scrollTop += element.scrollHeight - prependFrom.current
      prependFrom.current = null
    } else if (stickToBottom.current) {
      element.scrollTop = element.scrollHeight
    } else if (element.scrollTop === 0 && shownScrollTop.current > 0) {
      element.scrollTop = shownScrollTop.current
    }
  }, [visible, floating])

  // The timeline changes height with the screen (dvh) and when messages fill it
  // up to its cap. Keep the newest message in view when it was in view.
  useEffect(() => {
    const element = scrollRef.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (element.clientHeight === 0) return
      if (stickToBottom.current) element.scrollTop = element.scrollHeight
      // Shown again after being hidden, and the reader was not at the bottom: back to where they were
      else if (element.scrollTop === 0 && shownScrollTop.current > 0) element.scrollTop = shownScrollTop.current
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [filter, floating])

  // A note someone else saved from another tab arrives with the view, unless
  // the one being typed here would be lost.
  useEffect(() => {
    if (!privateDirtyRef.current) setPrivateNote(remoteNote)
  }, [remoteNote])

  useEffect(() => {
    const warnNavigation = (event: Event): void => {
      if (!privateDirtyRef.current) return
      const detail = (event as CustomEvent<NavigationAttempt>).detail
      if (!window.confirm('You have an unsaved private log. Leave without saving?')) {
        detail.allowed = false
      }
    }
    window.addEventListener('civ:navigation-attempt', warnNavigation)
    return () => window.removeEventListener('civ:navigation-attempt', warnNavigation)
  }, [])

  const authorOf = (username: string): ChatAuthor | undefined => authors?.get(username)

  // Sending makes the box read-only, which drops its focus. After a send from the keyboard it goes back, so the next
  // message can be typed at once. Not after the Send button: on a phone that would reopen the keyboard.
  const composerRef = useRef<HTMLFormElement>(null)
  const refocusComposer = useRef(false)
  useEffect(() => {
    if (busy || !refocusComposer.current) return
    refocusComposer.current = false
    // Only focus that was lost: the player may have moved on while the message was on its way
    if (document.activeElement !== null && document.activeElement !== document.body) return
    composerRef.current?.querySelector<HTMLElement>('textarea, [contenteditable="true"]')?.focus()
  }, [busy])

  const send = (fromKeyboard = false): void => {
    const markdown = composerEditorRef.current?.getMarkdown() ?? draft
    const text = markdown.trim()
    if (text === '') return
    refocusComposer.current = fromKeyboard
    // The editor reports typing late. Without this, a quick Enter would leave the draft as it was, and clearing it
    // below would not clear the box.
    setDraft(markdown)
    void run(async () => {
      await api.sendChat(gameId, text)
      setDraft('')
      stickToBottom.current = true
      await load()
    })
  }

  const savePrivate = (): void => {
    const text = privateEditorRef.current?.getMarkdown() ?? privateNote
    setPrivateStatus('saving')
    void run(async () => {
      try {
        await api.saveNote(gameId, text)
      } catch (caught) {
        setPrivateStatus('failed')
        throw caught
      }
      privateDirtyRef.current = false
      setPrivateDirty(false)
      setPrivateNote(text)
      setPrivateStatus('saved')
    })
  }

  const syncDraftsFromEditors = (): void => {
    const latestDraft = composerEditorRef.current?.getMarkdown()
    if (latestDraft !== undefined) setDraft(latestDraft)
    const latestPrivate = privateEditorRef.current?.getMarkdown()
    if (latestPrivate !== undefined) setPrivateNote(latestPrivate)
  }

  const popOut = (): void => {
    syncDraftsFromEditors()
    focusIntentRef.current = 'drawer'
    setFloatingOpen(true)
    writeFloatingOpen(true)
    setFloating(true)
  }

  const dock = (): void => {
    syncDraftsFromEditors()
    focusIntentRef.current = 'popout'
    setFloating(false)
  }

  const collapseFloating = (): void => {
    focusIntentRef.current = 'launcher'
    setFloatingOpen(false)
    writeFloatingOpen(false)
  }

  const expandFloating = (): void => {
    focusIntentRef.current = 'drawer'
    setFloatingOpen(true)
    writeFloatingOpen(true)
    stickToBottom.current = true
  }

  const flipCorner = (): void => {
    const next: FloatingCorner = corner === 'right' ? 'left' : 'right'
    setCorner(next)
    writeFloatingCorner(next)
  }

  const showFilters = FILTERS.filter(({ filter: name }) => name !== 'private' || view.you !== null)

  const body = (
    <>
      {loadError !== null && <div className="error">{loadError}</div>}

      <div className="chat-orders-head">
        <div className="chat-orders-filters" role="tablist" aria-label="Show">
          {showFilters.map(({ filter: name, label }) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`chat-orders-filter-${name}`}
              className="chat-orders-chip"
              aria-selected={filter === name}
              aria-controls={name === 'private' ? 'chat-orders-private-panel' : name === 'deals' ? 'chat-orders-deals-panel' : 'chat-orders-timeline-panel'}
              tabIndex={filter === name ? 0 : -1}
              onKeyDown={handleTabKeyDown}
              onClick={() => {
                setFilter(name)
                if (name !== filter) setDealsTurn(null)
                stickToBottom.current = true
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {!floating && (
          <div className="chat-orders-head-meta">
            <AutoRefreshStatus on={autoRefresh} />
            <button ref={popOutRef} type="button" className="small chat-orders-popout" onClick={popOut}>
              Pop out
            </button>
          </div>
        )}
      </div>

      {filter === 'private' && view.you !== null && replaying ? (
        <div role="tabpanel" id="chat-orders-private-panel" aria-labelledby="chat-orders-filter-private">
          <p className="muted">Your private log is not part of the history.</p>
        </div>
      ) : filter === 'private' && view.you !== null ? (
        <>
          <PrivateLogWorkspace
            note={privateNote}
            dirty={privateDirty}
            onChange={(markdown) => {
              const dirty = markdown !== remoteNote
              privateDirtyRef.current = dirty
              setPrivateDirty(dirty)
              setPrivateNote(markdown)
              setPrivateStatus(dirty ? 'unsaved' : 'saved')
            }}
            onDirty={() => {
              privateDirtyRef.current = true
              setPrivateDirty(true)
              setPrivateStatus('unsaved')
            }}
            saveStatus={privateStatus}
            editorRef={privateEditorRef}
            tabPanelId="chat-orders-private-panel"
            labelledBy="chat-orders-filter-private"
            editorComponent={EditorComponent}
            readOnly={busy || readOnly}
          />
          <button
            type="button"
            className="primary chat-orders-save"
            disabled={busy || readOnly || !privateDirty}
            onClick={savePrivate}
          >
            Save private log
          </button>
        </>
      ) : filter === 'deals' ? (
        <TradeDealsPanel
          view={view}
          tabPanelId="chat-orders-deals-panel"
          labelledBy="chat-orders-filter-deals"
          pick={dealsTurn}
          onPick={setDealsTurn}
        />
      ) : (
        <div
          role="tabpanel"
          id="chat-orders-timeline-panel"
          aria-labelledby={`chat-orders-filter-${filter}`}
          className="chat-orders-thread"
        >
          <div
            className="chat-orders-scroll"
            ref={scrollRef}
            role="log"
            aria-label="Timeline"
            onScroll={(event) => {
              const element = event.currentTarget
              if (element.clientHeight > 0) shownScrollTop.current = element.scrollTop
              stickToBottom.current =
                element.scrollHeight - element.scrollTop - element.clientHeight < 80
            }}
          >
            {hasMore && (
              <button
                type="button"
                className="chat-orders-more"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {t('General.Button.LoadMore')}
              </button>
            )}
            <ul className="chat-orders-list">
              {visible.map((row) => (
                <TimelineRow
                  key={row.id}
                  row={row}
                  author={authorOf(row.username)}
                  replaced={replaced.has(row.id)}
                />
              ))}
              {visible.length === 0 && <li className="muted">Quiet in here.</li>}
            </ul>
          </div>

          {canWrite && (
            <form
              ref={composerRef}
              className="chat-orders-composer"
              onSubmit={(event) => {
                event.preventDefault()
                send()
              }}
              onKeyDownCapture={(event) => {
                // In the popup Enter sends and Shift+Enter is a new line. Captured, so the editor does not break the
                // line first. Only from the text itself: Enter on a button keeps pressing the button.
                if (!floating || event.key !== 'Enter' || event.shiftKey) return
                // A touch keyboard has no Shift+Enter, so Return stays a new line there and the Send button sends.
                // Ctrl/Cmd+Enter from a keyboard attached to it still sends, through `onKeyDown`.
                if (isTouchPointer()) return
                // Enter that picks an input method's word is not a send. Safari reports it only as key code 229.
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                if ((event.target as Element).closest('textarea, [contenteditable="true"]') === null) return
                event.preventDefault()
                event.stopPropagation()
                if (!busy) send(true)
              }}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && !busy) {
                  event.preventDefault()
                  send(true)
                }
              }}
            >
              <EditorComponent
                key="composer"
                ref={composerEditorRef}
                value={draft}
                onChange={setDraft}
                readOnly={busy}
                ariaLabel="Chat message"
                toolbar="simple"
                placeholder="Write a message …"
              />
              <div className="chat-orders-actions">
                <button type="submit" className="primary" disabled={busy || draft.trim() === ''}>
                  {t('General.Button.Send')}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </>
  )

  if (!floating) {
    return (
      <CollapsiblePanel id="chat-orders" title={t('Game.Panel.Chat')} defaultOpen className="chat-orders">
        {body}
      </CollapsiblePanel>
    )
  }

  return (
    <div className={`chat-floating chat-floating-${corner}`}>
      <section
        ref={drawerRef}
        id="chat-floating-drawer"
        className="panel chat-floating-drawer chat-orders"
        aria-label={t('Game.Panel.Chat')}
        tabIndex={-1}
        hidden={!floatingOpen}
      >
        <header className="chat-floating-header">
          <div className="chat-floating-title">
            <ChatBubbleIcon />
            <strong>{t('Game.Panel.Chat')}</strong>
            <AutoRefreshStatus on={autoRefresh} />
          </div>
          <div className="chat-floating-controls">
            <button
              type="button"
              className="chat-floating-ctrl"
              aria-label={corner === 'right' ? 'Move chat to left corner' : 'Move chat to right corner'}
              title={corner === 'right' ? 'Move to left corner' : 'Move to right corner'}
              onClick={flipCorner}
            >
              {corner === 'right' ? '◧' : '◨'}
            </button>
            <button
              type="button"
              className="chat-floating-ctrl"
              title="Dock back into panels"
              onClick={dock}
            >
              Dock
            </button>
            <button
              type="button"
              className="chat-floating-ctrl"
              aria-label="Collapse chat"
              title="Collapse (Esc)"
              onClick={collapseFloating}
            >
              —
            </button>
          </div>
        </header>
        <div className="chat-floating-body">{body}</div>
      </section>

      <button
        ref={launcherRef}
        type="button"
        className="chat-floating-launcher"
        hidden={floatingOpen}
        aria-expanded={floatingOpen}
        aria-controls="chat-floating-drawer"
        aria-label={unreadCount > 0 ? `Open chat (${unreadCount} unread)` : 'Open chat'}
        onClick={expandFloating}
      >
        <ChatBubbleIcon />
        <span>{t('Game.Panel.Chat')}</span>
        {unreadCount > 0 && <span className="chat-floating-badge">{unreadCount}</span>}
      </button>
    </div>
  )
}
