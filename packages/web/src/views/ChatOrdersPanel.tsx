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
import type { ActiveTurnStatus, PlayerView, TimelineMessageDto } from '../lib/api.js'
import type { NavigationAttempt } from '../lib/navigationGuard.js'
import { AutoRefreshStatus } from './AutoRefresh.js'
import { ChatTimestamp } from './ChatTimestamp.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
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

const TIMELINE_REFRESH_MS = 10_000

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
  isAdmin = false,
  authors,
  editorComponent: EditorComponent = MarkdownEditor,
}: Props): React.JSX.Element {
  const [messages, setMessages] = useState<readonly TimelineMessageDto[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [draft, setDraft] = useState('')
  const [privateNote, setPrivateNote] = useState(view.you?.gamenote ?? '')
  const [privateDirty, setPrivateDirty] = useState(false)
  const [privateStatus, setPrivateStatus] = useState<SaveStatus>('saved')

  const requestEpoch = useRef(0)
  // Bumped when the game changes or the panel goes: an answer for the old game
  // must land nowhere, Load more included.
  const gameEpoch = useRef(0)
  const firstPageLoaded = useRef(false)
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

  const load = useCallback(async () => {
    const epoch = ++requestEpoch.current
    try {
      const page = await api.chatPage(gameId)
      if (epoch !== requestEpoch.current) return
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
    firstPageLoaded.current = false
    requestEpoch.current += 1
    gameEpoch.current += 1
    return () => {
      requestEpoch.current += 1
      gameEpoch.current += 1
    }
  }, [gameId])

  useEffect(() => {
    void load()
  }, [load, reloadCount])

  useEffect(() => {
    if (!autoRefresh) return
    const id = setInterval(() => { void load() }, TIMELINE_REFRESH_MS)
    return () => clearInterval(id)
  }, [autoRefresh, load])

  const loadMore = async (): Promise<void> => {
    const oldest = messages[0]
    if (oldest === undefined || loadingMore) return
    const epoch = gameEpoch.current
    setLoadingMore(true)
    try {
      const page = await api.chatPage(gameId, oldest.id)
      if (epoch !== gameEpoch.current) return
      prependFrom.current = scrollRef.current?.scrollHeight ?? null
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
    }
  }, [visible])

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
  }, [filter])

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

  const send = (): void => {
    const text = (composerEditorRef.current?.getMarkdown() ?? draft).trim()
    if (text === '') return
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

  const showFilters = FILTERS.filter(({ filter: name }) => name !== 'private' || view.you !== null)

  return (
    <CollapsiblePanel id="chat-orders" title="Chat" defaultOpen className="chat-orders">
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
                stickToBottom.current = true
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <AutoRefreshStatus on={autoRefresh} />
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
        <TradeDealsPanel view={view} tabPanelId="chat-orders-deals-panel" labelledBy="chat-orders-filter-deals" />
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
                Load more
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
              className="chat-orders-composer"
              onSubmit={(event) => {
                event.preventDefault()
                send()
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
                  Send
                </button>
              </div>
            </form>
          )}
        </div>
      )}

    </CollapsiblePanel>
  )
}
