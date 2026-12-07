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
import type { CancellationCommand, DefectionTarget } from '@civ/engine'

import { stopCancelPick, useCancelPick } from '../lib/cancelPick.js'
import { stopDefectionPick, useDefectionPick } from '../lib/defectionPick.js'
import { api } from '../lib/api.js'
import type { GameRevisionView, LogEntryDto, PendingUndoDto, PlayerView } from '../lib/api.js'
import { formatTimestamp } from '../lib/formatTimestamp.js'
import { revealPanel } from '../lib/reveal.js'
import { showToast } from '../lib/toasts.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'

interface Props {
  readonly gameId: string
  readonly busy: boolean
  readonly run: (action: () => Promise<PlayerView | unknown>) => Promise<void>
  readonly reloadCount: number
  readonly historical?: GameRevisionView | null
  readonly readOnly?: boolean
  /** The viewer's projection; its cancellation data drives the cancel mode (a cancellation card, or King). */
  readonly view?: PlayerView
}

type Tab = 'public' | 'private'

const VOTES_ID = 'undo-votes'

export function LogPanel({ gameId, busy, run, reloadCount, historical = null, readOnly = false, view }: Props): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('public')
  const [publicLog, setPublicLog] = useState<readonly LogEntryDto[]>([])
  const [privateLog, setPrivateLog] = useState<readonly LogEntryDto[]>([])
  const [pending, setPending] = useState<readonly PendingUndoDto[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const requestEpoch = useRef(0)
  const reminded = useRef(false)
  // Only a player can vote; the load callback reads this instead of depending on the view
  const isPlayer = useRef(true)
  isPlayer.current = view?.you !== null
  const cancelPick = useCancelPick()
  // Cancel buttons are on the public tab only: starting a cancel brings the player there
  useEffect(() => {
    if (cancelPick !== null) setTab('public')
  }, [cancelPick])
  // One request id per intent, so a retry after a lost response is the same cancellation
  const intent = useRef<{ key: string; id: string } | null>(null)
  const submitCancellation = (command: CancellationCommand): void => {
    const key = `${command.logId}/${command.itemId ?? `${command.tech ?? ''}:${command.payment?.id ?? ''}`}`
    if (intent.current?.key !== key) intent.current = { key, id: crypto.randomUUID() }
    const id = intent.current.id
    void run(() => api.cancellation(gameId, command, view?.rev ?? 0, id))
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
    !choice.spies.includes(cancelPick.payment?.id ?? '')
  const modeOver = cancelPick !== null && (choice === undefined || staleSpy)
  useEffect(() => {
    if (modeOver) stopCancelPick()
  }, [modeOver])
  // Leaving the game ends the mode too
  useEffect(() => stopCancelPick, [])

  // Defection, Mass Defection, Wholesale Defection: the move to strike is a line of the log, and its square one of the route
  const defectionPick = useDefectionPick()
  const [openMove, setOpenMove] = useState<string | null>(null)
  // The figures of a group move to kill, when the card kills fewer than moved; null means the first ones
  const [chosenFigures, setChosenFigures] = useState<readonly string[] | null>(null)
  useEffect(() => setChosenFigures(null), [openMove, defectionPick?.itemId])
  const defectionCard = defectionPick === null ? undefined : view?.you?.playableCards?.find((card) => card.itemId === defectionPick.itemId)
  const defectionMoves = new Map((defectionCard?.defection?.moves ?? []).map((move) => [move.logId, move]))
  const defectionOver = defectionPick !== null && (defectionCard === undefined || defectionCard.status !== 'ready' || defectionMoves.size === 0)
  useEffect(() => {
    if (defectionOver) stopDefectionPick()
  }, [defectionOver])
  useEffect(() => {
    if (defectionPick === null) setOpenMove(null)
    else setTab('public')
  }, [defectionPick])
  useEffect(() => stopDefectionPick, [])
  const strike = (
    move: DefectionTarget,
    square: { readonly column: number; readonly row: number; readonly label: string },
  ): void => {
    if (defectionPick === null || defectionCard === undefined) return
    const owns = defectionCard.unitedNations?.includes(move.ownerId) === true
    const asked = owns
      ? `\n\n${move.ownerName} owns the United Nations: culture events cannot target them against their will. Press OK only if they agreed.`
      : ''
    const kills = defectionCard.defection?.kills ?? 1
    const picked = move.pieceIds.length > kills
      ? (chosenFigures ?? move.pieceIds.slice(0, kills)).filter((id) => move.pieceIds.includes(id))
      : move.pieceIds
    const names = picked.map((id) => move.figures[move.pieceIds.indexOf(id)] ?? 'figure').join(', ')
    if (!window.confirm(`Play ${defectionPick.name} on ${square.label} (the move ${move.squares.map((entry) => entry.label).join(' → ')})? ${move.ownerName}'s ${names} will be taken off the board. The card is discarded.${asked}`)) return
    stopDefectionPick()
    // The revision is part of the key: after an undo vote the same strike is a new request, a retry of a lost one is not
    const key = `defection/${view?.rev ?? 0}/${defectionPick.itemId}/${move.logId}/${square.column},${square.row}/${picked.join(',')}`
    if (intent.current?.key !== key) intent.current = { key, id: crypto.randomUUID() }
    const id = intent.current.id
    void run(() => api.actionWithArgs(gameId, 'playCard', id, view?.rev ?? 0, {
      itemId: defectionPick.itemId,
      targets: [move.ownerId],
      ...(owns ? { consents: [move.ownerId] } : {}),
      defection: { logId: move.logId, column: square.column, row: square.row, ...(move.pieceIds.length > kills ? { pieceIds: picked } : {}) },
    }))
  }

  const load = useCallback(async () => {
    const epoch = ++requestEpoch.current
    try {
      if (historical !== null) {
        setPublicLog(historical.publicLog)
        setPrivateLog(historical.privateLog)
        setPending([])
        setLoadError(null)
        return
      }
      const [pub, priv, undos] = await Promise.all([
        api.publicLog(gameId),
        api.privateLog(gameId),
        api.pendingUndos(gameId),
      ])
      if (epoch !== requestEpoch.current) return
      setPublicLog(pub)
      setPrivateLog(priv)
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
  }, [gameId, historical])

  useEffect(() => {
    void load()
  }, [load, reloadCount])

  const entries = tab === 'public' ? publicLog : privateLog

  return (
    <CollapsiblePanel id="log" title="Log" defaultOpen>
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
          Refresh
        </button>
      </div>

      {cancelPick !== null && !modeOver && (
        <div className="cancel-mode" role="status">
          <span>
            Cancel with {cancelPick.name}: choose the action to cancel below.
            {cancellable.size === 0 && ' No action in the log can be cancelled with it.'}
          </span>
          <button className="small" onClick={() => stopCancelPick()}>
            Stop
          </button>
        </div>
      )}

      {defectionPick !== null && !defectionOver && (
        <div className="cancel-mode" role="status">
          <span>
            {defectionPick.name}: choose a move of another player below, then the square it is struck on. The figures it kills leave the board.
            {defectionCard?.defection?.range != null && ` A square must be within ${defectionCard.defection.range} squares of one of your figures or cities (no diagonals).`}
          </span>
          <button className="small" onClick={() => stopDefectionPick()}>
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
                Cancel
              </button>
            )}
            {tab === 'public' && defectionPick !== null && !defectionOver && defectionMoves.has(entry.id) && (
              <button
                className="small danger"
                disabled={busy || readOnly}
                aria-expanded={openMove === entry.id}
                aria-label={`Strike: ${entry.message}`}
                onClick={() => setOpenMove(openMove === entry.id ? null : entry.id)}
              >
                Strike
              </button>
            )}
            {tab === 'public' && defectionPick !== null && !defectionOver && openMove === entry.id && (() => {
              const move = defectionMoves.get(entry.id)
              if (move === undefined) return null
              // A group move with every figure unticked has nothing to kill
              const noFigure = move.pieceIds.length > (defectionCard?.defection?.kills ?? 1) && chosenFigures !== null && chosenFigures.length === 0
              return (
                <div className="defection-squares" role="group" aria-label={`Squares of the move: ${entry.message}`}>
                  {move.pieceIds.length > (defectionCard?.defection?.kills ?? 1) && (() => {
                    const kills = defectionCard?.defection?.kills ?? 1
                    const picked = chosenFigures ?? move.pieceIds.slice(0, kills)
                    return (
                      <fieldset className="defection-figures">
                        <legend>{kills === 1 ? 'Which figure is killed?' : `Which figures are killed (up to ${kills})?`}</legend>
                        {move.pieceIds.map((id, index) => (
                          <label key={id}>
                            <input
                              type="checkbox"
                              checked={picked.includes(id)}
                              disabled={busy || readOnly}
                              onChange={() => setChosenFigures(
                                picked.includes(id)
                                  ? picked.filter((other) => other !== id)
                                  : kills === 1 ? [id] : [...picked, id].slice(-kills),
                              )}
                            />{' '}
                            {move.figures[index]}
                          </label>
                        ))}
                      </fieldset>
                    )
                  })()}
                  <span className="muted">Where is the figure when {defectionPick.name} strikes?</span>
                  {move.squares.map((square, index) => (
                    <button
                      key={`${square.column},${square.row}`}
                      className="small"
                      disabled={busy || readOnly || !square.inRange || noFigure}
                      aria-label={`Strike on ${square.label}${index === 0 ? ' (start)' : ''}`}
                      title={square.inRange
                        ? `${square.label}${square.distance === undefined ? '' : `, ${square.distance} squares from your nearest figure or city`}`
                        : `${square.label} is ${square.distance === undefined ? 'out of reach: you have no figure or city on the map' : `${square.distance} squares from your nearest figure or city`}`}
                      onClick={() => strike(move, square)}
                    >
                      {square.label}
                    </button>
                  ))}
                </div>
              )
            })()}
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
                onClick={() => void run(() => api.initiateUndo(gameId, entry.id))}
              >
                Ask for undo
              </button>
            )}
          </li>
        ))}
        {entries.length === 0 && <li className="muted">Nothing here yet.</li>}
      </ul>

      <h3 id={VOTES_ID} style={{ marginTop: '1rem' }}>Undo waiting for your vote</h3>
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
                onClick={() => void run(() => api.voteUndo(gameId, undo.id, true))}
              >
                Yes
              </button>
              <button
                className="small danger"
                disabled={busy || readOnly}
                onClick={() => void run(() => api.voteUndo(gameId, undo.id, false))}
              >
                No
              </button>
            </div>
          </li>
        ))}
        {pending.length === 0 && <li className="muted">None.</li>}
      </ul>
    </CollapsiblePanel>
  )
}
