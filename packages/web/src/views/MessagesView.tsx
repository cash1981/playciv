import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api, storedToken } from '../lib/api.js'
import type { ConversationDto, DirectMessageDto } from '../lib/api.js'
import { ChatTimestamp } from './ChatTimestamp.js'
import { InvitePicker } from './InvitePicker.js'
import './MessagesView.css'

const none: readonly string[] = []
const path = (thread: string): string => '/messages/' + thread

interface Props {
  readonly thread: string | null
  readonly onUnauthorized: () => void
  readonly onNavigate: (path: string) => void
}

export function MessagesView({ thread, onNavigate, onUnauthorized }: Props): React.JSX.Element {
  const [inbox, setInbox] = useState<readonly ConversationDto[]>()
  const [recipient, setRecipient] = useState<string>()
  const [failed, setFailed] = useState(false)
  const request = useRef(0)
  const refresh = useCallback(async () => {
    const turn = ++request.current
    try {
      const rows = await api.conversations()
      if (turn !== request.current) return
      setInbox(rows)
      setFailed(false)
    } catch (error) {
      if (turn !== request.current) return
      if (error instanceof ApiError && error.status === 401) onUnauthorized()
      else setFailed(true)
    }
  }, [onUnauthorized])

  // A sign-out or switch in another tab must also clear this page's private text and draft.
  useEffect(() => {
    const token = storedToken()
    const changed = (): void => { if (storedToken() !== token) window.location.reload() }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [])

  useEffect(() => {
    const update = (): void => { if (!document.hidden) void refresh() }
    update()
    const timer = setInterval(update, 12_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      request.current++
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [refresh, thread])

  const open = (id: string): void => {
    setRecipient(undefined)
    if (id !== thread) onNavigate(path(id))
  }
  const selected = inbox?.find((row) => row.thread === thread)
  const name = thread ? selected?.username : recipient

  return (
    <main className="dm">
      <section className="panel dm-inbox">
        <h1>Messages</h1>
        <InvitePicker selected={none} max={1} searchLabel="Search by username" onChange={([username]) => {
          const existing = inbox?.find((row) => row.username === username)
          if (existing) return open(existing.thread)
          setRecipient(username)
          if (thread) onNavigate('/messages')
        }} />
        {failed && <p role="alert">Could not refresh messages. <button onClick={refresh}>Retry</button></p>}
        {!inbox && !failed && <p className="muted">Loading …</p>}
        <nav aria-label="Conversations">
          {inbox?.map((row) => (
            <button key={row.thread} aria-current={row.thread === thread ? 'page' : undefined} onClick={() => open(row.thread)}>
              <strong>{row.username}</strong>
              {row.unread > 0 && <span className="dm-count" aria-label={row.unread + ' unread'}>{row.unread}</span>}
              <ChatTimestamp createdAt={row.sentAt} />
            </button>
          ))}
        </nav>
      </section>
      <section className="panel dm-chat">
        {name ? (
          <Conversation key={thread ? 'thread:' + thread : 'new:' + name} username={name}
            thread={thread} latest={selected?.latest} refresh={refresh} open={open} />
        ) : thread ? (
          <p className="muted">{inbox ? 'This conversation is unavailable for this account.' : 'Loading …'}</p>
        ) : (
          <div className="dm-empty">
            <h2>Arrange a game</h2>
            <p>Find a player by username or open a conversation to send a private message.</p>
            <p className="muted">Only the two of you can read it. Email alerts link here without quoting your message.</p>
          </div>
        )}
      </section>
    </main>
  )
}

interface ConversationProps {
  readonly username: string
  readonly thread: string | null
  readonly latest: number | undefined
  readonly refresh: () => Promise<void>
  readonly open: (thread: string) => void
}

function Conversation({ username, thread, latest, refresh, open }: ConversationProps): React.JSX.Element {
  const [rows, setRows] = useState<readonly DirectMessageDto[]>([])
  const [before, setBefore] = useState<number>()
  const [more, setMore] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const history = useRef<HTMLDivElement>(null)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!thread) return
    let stale = false
    const load = async (): Promise<void> => {
      try {
        const page = await api.directMessages(thread, before)
        if (stale) return
        setRows([...page.messages].reverse())
        setMore(page.more)
        setLoadError(false)
        const newest = page.messages[0]
        if (!before && newest && !document.hidden && page.messages.some((row) => row.unread)) {
          await api.readMessages(thread, newest.id)
          if (!stale) void refresh()
        }
      } catch {
        if (!stale) setLoadError(true)
      }
    }
    const visible = (): void => { if (!document.hidden) setRetry((n) => n + 1) }
    void load()
    document.addEventListener('visibilitychange', visible)
    return () => {
      stale = true
      document.removeEventListener('visibilitychange', visible)
    }
  }, [thread, latest, before, refresh, retry])

  useEffect(() => {
    const box = history.current
    if (box) box.scrollTop = box.scrollHeight
  }, [rows])

  const send = async (): Promise<void> => {
    if (busy || !draft.trim()) return
    setBusy(true)
    setError('')
    try {
      const result = await api.sendMessage(thread ? { thread } : { username }, draft.trim())
      if (!mounted.current) return
      setDraft('')
      setBefore(undefined)
      if (!thread) open(result.thread)
      else void refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Message could not be sent.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2>{username}</h2>
      <div className="dm-history" ref={history} role="log" aria-label="Private conversation">
        {more && <button className="small" onClick={() => setBefore(rows[0]?.id)}>Earlier messages</button>}
        {rows.map((row) => (
          <div key={row.id} className={row.mine ? 'dm-line mine' : 'dm-line'}>
            <strong>{row.mine ? 'You' : username}</strong> <ChatTimestamp createdAt={row.sentAt} />
            <p>{row.body}</p>
          </div>
        ))}
        {!thread && <p className="muted">Start a private conversation with {username}.</p>}
      </div>
      {before && <button onClick={() => setBefore(undefined)}>Latest messages</button>}
      {loadError && <p role="alert">Could not update the conversation. <button onClick={() => setRetry(retry + 1)}>Retry</button></p>}
      <form onSubmit={(event) => { event.preventDefault(); void send() }}>
        <textarea aria-label="Private message" placeholder={'Write to ' + username + ' …'} rows={3} maxLength={2000}
          value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
        <div className="row">
          <span className="muted">Private · {draft.length}/2000</span>
          <button className="primary" disabled={busy || !draft.trim()}>{busy ? 'Sending …' : 'Send'}</button>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
    </>
  )
}
