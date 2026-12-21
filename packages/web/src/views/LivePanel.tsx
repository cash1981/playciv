/**
 * What only a live game has (issue #473): waiting for the table to fill, the ready check, and the vote to end.
 */

import { useEffect, useMemo, useState } from 'react'

import type { PlayerView } from '@civ/engine'

import './LivePanel.css'

/** How often the countdown is redrawn. */
const TICK_MS = 500
/** How often an overdue ready check is asked to expire again, until the server has done it. */
const EXPIRE_RETRY_MS = 3_000

interface Props {
  readonly view: PlayerView & { readonly serverNow?: string }
  readonly signedIn: boolean
  readonly busy: boolean
  readonly onReady: () => void
  readonly onExpired: () => void
  readonly onAnswer: (agree: boolean) => void
}

/** Whole seconds to the deadline by the server's clock, so a device clock that is off does not matter. */
function useSecondsLeft(deadline: string | null, serverNow: string | undefined): number | null {
  // Measured when the server's time arrives
  const skew = useMemo(() => (serverNow === undefined ? 0 : Date.parse(serverNow) - Date.now()), [serverNow])
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (deadline === null) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [deadline])

  if (deadline === null) return null
  return Math.max(0, Math.ceil((Date.parse(deadline) - now - skew) / 1000))
}

export function LivePanel({ view, signedIn, busy, onReady, onExpired, onAnswer }: Props): React.JSX.Element | null {
  const check = view.readyCheck ?? null
  const secondsLeft = useSecondsLeft(check?.deadline ?? null, view.serverNow)
  const overdue = secondsLeft === 0 && signedIn && check?.deadline != null

  // Asked again until the check is gone: one lost request must not leave the table stuck at "Time is up"
  useEffect(() => {
    if (!overdue) return undefined
    onExpired()
    const timer = setInterval(onExpired, EXPIRE_RETRY_MS)
    return () => clearInterval(timer)
  }, [overdue, onExpired])

  if (view.live !== true || !view.active) return null

  const me = view.you?.username ?? null
  const names = [...(view.you === null ? [] : [view.you.username]), ...view.opponents.map((other) => other.username)]

  if (check !== null) {
    return (
      <section className="panel live-panel" aria-label="Ready check">
        <h2>Everybody is here. Ready?</h2>
        <ul className="live-ready-list">
          {names.map((name) => (
            <li key={name}>
              <span aria-hidden="true">{check.ready.includes(name) ? '✓' : '…'}</span> {name}
              <span className="muted">{check.ready.includes(name) ? ' is ready' : ' has not answered'}</span>
            </li>
          ))}
        </ul>
        {secondsLeft !== null && (
          <p className="muted" role="timer">
            {secondsLeft === 0 ? 'Time is up.' : `${secondsLeft} seconds left. A player who does not answer loses the seat.`}
          </p>
        )}
        {me !== null && !check.ready.includes(me) && secondsLeft !== 0 && (
          <button type="button" className="primary live-big-button" disabled={busy} onClick={onReady}>
            I am ready
          </button>
        )}
      </section>
    )
  }

  if (view.started !== true) {
    return (
      <section className="panel live-panel" aria-label="Waiting for players">
        <h2>Waiting for players</h2>
        <p>
          {names.length} of {view.numOfPlayers} seats are taken. When the table is full, everybody is asked to confirm
          within a minute, so keep this page open.
        </p>
      </section>
    )
  }

  const vote = view.endVote ?? null
  if (vote === null) return null
  return (
    <section className="panel live-panel" aria-label="Vote on ending the game">
      <h2>{vote.proposedBy} wants to end the game</h2>
      <p>{vote.winner === null ? 'No winner is named.' : `${vote.winner} is named as the winner.`}</p>
      <p className="muted">
        {vote.agreed.length} of {names.length} agree: {vote.agreed.join(', ')}. Everybody has to agree.
      </p>
      {me !== null && (
        <div className="row">
          {!vote.agreed.includes(me) && (
            <button type="button" className="danger live-big-button" disabled={busy} onClick={() => onAnswer(true)}>
              Agree to end
            </button>
          )}
          <button type="button" className="live-big-button" disabled={busy} onClick={() => onAnswer(false)}>
            Keep playing
          </button>
        </div>
      )}
    </section>
  )
}
