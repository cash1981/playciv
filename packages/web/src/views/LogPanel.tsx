/**
 * The log and undo voting.
 *
 * The public log comes from the server's `publicLog` field and never carries
 * the contents of a hidden card. The private log is filtered down to the
 * player's own entries on the server side. Chat lives in the chat and orders
 * timeline (`ChatOrdersPanel`).
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { errorMessage } from '../App.js'
import { trackActivity } from '../lib/activity.js'
import { KING_NAME } from '@civ/engine'
import type { CancellationCommand } from '@civ/engine'

import { stopCancelPick, useCancelPick } from '../lib/cancelPick.js'
import { KillCancelPrompt } from './KillCancelPrompt.js'
import { api } from '../lib/api.js'
import { useT } from '../i18n/index.js'
import type { GameRevisionView, LogEntryDto, PendingUndoDto, PlayerView } from '../lib/api.js'
import { formatTimestamp } from '../lib/formatTimestamp.js'
import { revealPanel } from '../lib/reveal.js'
import type { Run } from './GameView.js'
import { showToast } from '../lib/toasts.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { Pager } from './Pager.js'

interface Props {
  readonly gameId: string
  readonly busy: boolean
  readonly run: Run
  readonly reloadCount: number
  readonly historical?: GameRevisionView | null
  readonly readOnly?: boolean
  /** The viewer's projection; its cancellation data drives the cancel mode (a cancellation card, or King). */
  readonly view?: PlayerView
  /**
   * Back, Forward and Live, when the log stands above the board in their place, as in a game against the computer (#512). The
   * lines then scroll in a box of one height, so the board does not move down the page.
   */
  readonly controls?: React.ReactNode
}

type Tab = 'public' | 'private'

const VOTES_ID = 'undo-votes'
const KILLS_ID = 'kill-votes'
/** Log lines per page; the server sends one page at a time (#410). */
export const LOG_PAGE_SIZE = 30

export function LogPanel({ gameId, busy, run, reloadCount, historical = null, readOnly = false, view, controls }: Props): React.JSX.Element {
  const t = useT()
  const [tab, setTab] = useState<Tab>('public')
  const [publicLog, setPublicLog] = useState<readonly LogEntryDto[]>([])
  const [privateLog, setPrivateLog] = useState<readonly LogEntryDto[]>([])
  const [publicTotal, setPublicTotal] = useState(0)
  const [privateTotal, setPrivateTotal] = useState(0)
  const [publicPage, setPublicPage] = useState(1)
  const [privatePage, setPrivatePage] = useState(1)
  const [pending, setPending] = useState<readonly PendingUndoDto[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const requestEpoch = useRef(0)
  // Unmounting (e.g. on sign-out) invalidates any in-flight load so a pending
  // `pendingUndos` response cannot raise a player toast for the next viewer.
  useEffect(() => () => { requestEpoch.current += 1 }, [])
  const reminded = useRef(false)
  // Only a player can vote; the load callback reads this instead of depending on the view
  const isPlayer = useRef(true)
  isPlayer.current = view?.you !== null
  const cancelPick = useCancelPick()
  // Like an undo vote, a question only this player can answer is announced once, also when it arrives with a refresh
  const asked = (view?.pendingKills ?? []).filter((kill) => kill.yours).map((kill) => kill.recordId).join(' ')
  const announced = useRef('')
  useEffect(() => {
    if (historical !== null) return
    // Also when nothing is asked: a countered cancellation asks again with the same record, which is a new question
    const fresh = asked.split(' ').some((id) => !announced.current.split(' ').includes(id))
    announced.current = asked
    if (asked !== '' && fresh) {
      showToast('notice', 'A Great Person kill is waiting for your vote.', { label: 'Go to vote', onClick: () => revealPanel('log', KILLS_ID) })
    }
  }, [asked, historical])
  // Cancel buttons are on the public tab only: starting a cancel brings the player there
  useEffect(() => {
    if (cancelPick !== null) setTab('public')
  }, [cancelPick])
  // One request id per intent, so a retry after a lost response is the same cancellation
  const intent = useRef<{ key: string; id: string } | null>(null)
  const submitCancellation = (command: CancellationCommand): void => {
    const key = `${command.logId}/${command.itemId ?? `${command.tech ?? ''}:${command.payment?.id ?? ''}${command.payment?.second ?? ''}`}`
    if (intent.current?.key !== key) intent.current = { key, id: crypto.randomUUID() }
    const id = intent.current.id
    void run(() => api.cancellation(gameId, command, view?.rev ?? 0, id), { playsOn: false })
  }
  const commandFor = (logId: string, pick: NonNullable<typeof cancelPick>): CancellationCommand =>
    pick.tech !== undefined && pick.payment !== undefined
      ? { logId, tech: pick.tech, payment: pick.payment }
      : { logId, itemId: pick.itemId ?? '' }

  // The eligible log lines of the card or tech that started the cancel mode: only these can be picked
  const choice = cancelPick?.tech !== undefined
    ? view?.cancellations?.techCancels.find((entry) => entry.tech === cancelPick.tech)
    : view?.cancellations?.responseCards.find((card) => card.itemId === cancelPick?.itemId)
  const cancellable = new Set(choice?.targets.filter((target) => target.blocked === null).map((target) => target.logId))
  // King needs no mode: a cancellation of his holder's city action carries a Protect button of its own
  const kingFor = (logId: string) => view?.cancellations?.responseCards.find((card) =>
    card.name === KING_NAME && card.targets.some((target) => target.logId === logId && target.blocked === null))
  // The mode ends when the card is gone (played, discarded or blockaded)
  // A tech's pick also ends when the Spy it chose can no longer pay: Cancel would be refused
  const staleSpy = cancelPick?.tech !== undefined && choice !== undefined && 'spies' in choice &&
    !(cancelPick.payment?.kind === 'kremlin'
      ? choice.kremlins.some((pair) => pair.id === cancelPick.payment?.id && pair.second === cancelPick.payment.second)
      : choice.spies.includes(cancelPick.payment?.id ?? ''))
  const modeOver = cancelPick !== null && (choice === undefined || staleSpy)
  useEffect(() => {
    if (modeOver) stopCancelPick()
  }, [modeOver])
  // Leaving the game ends the mode too
  useEffect(() => stopCancelPick, [])

  const load = useCallback(async () => {
    const epoch = ++requestEpoch.current
    try {
      if (historical !== null) {
        const slice = (all: readonly LogEntryDto[], page: number) =>
          all.slice((page - 1) * LOG_PAGE_SIZE, page * LOG_PAGE_SIZE)
        setPublicLog(slice(historical.publicLog, publicPage))
        setPrivateLog(slice(historical.privateLog, privatePage))
        setPublicTotal(historical.publicLog.length)
        setPrivateTotal(historical.privateLog.length)
        setPending([])
        setLoadError(null)
        return
      }
      const [pub, priv, undos] = await Promise.all([
        api.publicLog(gameId, publicPage, LOG_PAGE_SIZE),
        api.privateLog(gameId, privatePage, LOG_PAGE_SIZE),
        api.pendingUndos(gameId),
      ])
      if (epoch !== requestEpoch.current) return
      setPublicLog(pub.entries)
      setPrivateLog(priv.entries)
      setPublicTotal(pub.total)
      setPrivateTotal(priv.total)
      setPending(undos)
      setLoadError(null)
      // Once per page load: a vote that waits for this player is easy to miss
      if (undos.length > 0 && !reminded.current && isPlayer.current) {
        reminded.current = true
        showToast(
          'notice',
          undos.length === 1 ? 'An undo is waiting for your vote.' : `${undos.length} undos are waiting for your vote.`,
          { label: 'Go to vote', onClick: () => revealPanel('log', VOTES_ID) },
        )
      }
    } catch (caught) {
      if (epoch !== requestEpoch.current) return
      setLoadError(errorMessage(caught))
    }
  }, [gameId, historical, publicPage, privatePage])

  useEffect(() => {
    void load()
  }, [load, reloadCount])

  const entries = tab === 'public' ? publicLog : privateLog
  const total = tab === 'public' ? publicTotal : privateTotal
  const pageCount = Math.max(1, Math.ceil(total / LOG_PAGE_SIZE))
  const page = tab === 'public' ? publicPage : privatePage
  // A revision or another game starts again at the newest lines
  useEffect(() => {
    setPublicPage(1)
    setPrivatePage(1)
  }, [gameId, historical])
  // The log can shrink under the pager (an undo, a compaction): never stay on an empty page
  useEffect(() => {
    if (page > pageCount) (tab === 'public' ? setPublicPage : setPrivatePage)(pageCount)
  }, [page, pageCount, tab])

  return (
    <CollapsiblePanel id="log" title={t('Game.Panel.Log')} defaultOpen {...(controls === undefined ? {} : { className: 'log-top' })}>
      {controls}
      {loadError !== null && <div className="error">{loadError}</div>}

      <div className="row">
        <button
          className="small"
          disabled={tab === 'public'}
          onClick={() => setTab('public')}
        >
          Public
        </button>
        <button
          className="small"
          disabled={tab === 'private'}
          onClick={() => setTab('private')}
        >
          Private
        </button>
        <span style={{ flex: 1 }} />
        <button className="small" onClick={() => void trackActivity(load())}>
          {t('General.Button.Refresh')}
        </button>
      </div>

      {cancelPick !== null && !modeOver && (
        <div className="cancel-mode" role="status">
          <span>
            Cancel with {cancelPick.name}: choose the action to cancel below.
            {cancellable.size === 0 && ' No action in the log can be cancelled with it.'}
            {cancellable.size > 0 && !entries.some((entry) => cancellable.has(entry.id)) && ' The action may be on another page of the log.'}
          </span>
          <button className="small" onClick={() => stopCancelPick()}>
            Stop
          </button>
        </div>
      )}

      <ul className="list log">
        {entries.map((entry) => (
          <li key={entry.id}>
            {formatTimestamp(entry.createdAt) !== '' && (
              <time className="log-time" dateTime={entry.createdAt ?? undefined}>
                {formatTimestamp(entry.createdAt)}
              </time>
            )}
            <span>{entry.message}</span>{' '}
            {entry.hasUndo && <span className="tag">undo pending</span>}
            {tab === 'public' && cancelPick !== null && !modeOver && cancellable.has(entry.id) && (
              <button
                className="small danger"
                disabled={busy || readOnly}
                aria-label={`Cancel: ${entry.message}`}
                onClick={() => {
                  if (!window.confirm(`Cancel with ${cancelPick.name}: "${entry.message}"? It takes effect at once.`)) return
                  stopCancelPick()
                  submitCancellation(commandFor(entry.id, cancelPick))
                }}
              >
                {t('Log.Button.CancelAction')}
              </button>
            )}
            {tab === 'public' && kingFor(entry.id) !== undefined && (
              <button
                className="small success"
                disabled={busy || readOnly}
                aria-label={`Protect with King: ${entry.message}`}
                onClick={() => {
                  const king = kingFor(entry.id)
                  if (king === undefined || !window.confirm(`Protect with ${king.name}: "${entry.message}"? It takes effect at once.`)) return
                  submitCancellation({ logId: entry.id, itemId: king.itemId })
                }}
              >
                Protect
              </button>
            )}
            {/* The server sets canUndo on the public log only for a line an assisted action wrote. */}
            {entry.canUndo === true && (
              <button
                className="small undo-ask"
                disabled={busy || readOnly}
                onClick={() => void run(() => api.initiateUndo(gameId, entry.id), { playsOn: false })}
              >
                Ask for undo
              </button>
            )}
          </li>
        ))}
        {entries.length === 0 && <li className="muted">Nothing here yet.</li>}
      </ul>
      <Pager page={page} pageCount={pageCount} onPage={tab === 'public' ? setPublicPage : setPrivatePage} />

      {view !== undefined && (view.pendingKills?.length ?? 0) > 0 && (
        <div id={KILLS_ID}>
          <h3 style={{ marginTop: '1rem' }}>Cancel a Great Person kill?</h3>
          <KillCancelPrompt gameId={gameId} view={view} busy={busy} readOnly={readOnly || historical !== null} run={run} />
        </div>
      )}
      {(controls === undefined || pending.length > 0) && <h3 id={VOTES_ID} style={{ marginTop: '1rem' }}>Undo waiting for your vote</h3>}
      <ul className={pending.length > 0 ? 'list vote-needed' : 'list'}>
        {pending.map((undo) => (
          <li key={undo.id} style={{ display: 'block' }}>
            <div className="vote-message">{undo.message}</div>
            <div className="row" style={{ marginTop: '0.25rem' }}>
              <span className="muted">
                {undo.votesCast}/{undo.votesRequired} votes
              </span>
              <span style={{ flex: 1 }} />
              <button
                className="small success"
                disabled={busy || readOnly}
                onClick={() => void run(() => api.voteUndo(gameId, undo.id, true), { playsOn: false })}
              >
                Yes
              </button>
              <button
                className="small danger"
                disabled={busy || readOnly}
                onClick={() => void run(() => api.voteUndo(gameId, undo.id, false), { playsOn: false })}
              >
                No
              </button>
            </div>
          </li>
        ))}
        {pending.length === 0 && controls === undefined && <li className="muted">None.</li>}
      </ul>
    </CollapsiblePanel>
  )
}
