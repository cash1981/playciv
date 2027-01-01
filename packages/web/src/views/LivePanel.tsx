/**
 * What only a live game has (issue #473): waiting for the table to fill, the ready check, the clocks and the kick, and the
 * vote to end.
 */

import { useEffect, useState } from 'react'

import type { PlayerView } from '@civ/engine'

import { useReputations } from '../lib/reputation.js'
import { useSavedTakeover } from '../lib/takeover.js'
import { ReputationBadge } from './ReputationBadge.js'
import { formatClock, timeControlLabel } from './timeControl.js'
import './LivePanel.css'

/** How often countdowns and clocks are redrawn. */
const TICK_MS = 500
/** How often an overdue ready check or kick is asked about again, until the server has acted on it. */
const EXPIRE_RETRY_MS = 3_000

interface Props {
  readonly view: PlayerView
  /**
   * The server's time minus the device's, measured when the view arrived. Not worked out here: the panel is taken down
   * during a replay, and the view it comes back to may be old.
   */
  readonly skewMs: number
  readonly signedIn: boolean
  readonly busy: boolean
  readonly onReady: () => void
  /** The host takes a seat back from this player, before the game starts. */
  readonly onRefuse: (username: string) => void
  readonly onExpired: () => void
  /** `winner` is the one the answered proposal names, so an answer cannot land on a proposal that replaced it. */
  readonly onAnswer: (agree: boolean, winner: string | null) => void
  readonly onKick: () => void
  readonly onKickExpired: () => void
  /** Opens the game the computer plays on in, after somebody left this one. */
  readonly onOpenGame?: (gameId: string) => void
}

/** The server's time, ticking, so a device clock that is off does not matter. */
function useServerTime(skewMs: number, ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!ticking) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [ticking])

  return now + skewMs
}

/** Calls `ask` while `overdue`: one lost request must not leave the table stuck. */
function useRetryWhile(overdue: boolean, ask: () => void): void {
  useEffect(() => {
    if (!overdue) return undefined
    ask()
    const timer = setInterval(ask, EXPIRE_RETRY_MS)
    return () => clearInterval(timer)
  }, [overdue, ask])
}

const secondsTo = (deadline: string, now: number): number =>
  Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000))

export function LivePanel({
  view, skewMs, signedIn, busy, onReady, onRefuse, onExpired, onAnswer, onKick, onKickExpired, onOpenGame,
}: Props): React.JSX.Element | null {
  const check = view.readyCheck ?? null
  const kick = view.kick ?? null
  const clock = view.clock ?? null
  const running = view.live === true && view.active && view.started === true
  const now = useServerTime(skewMs, running || check !== null)
  const readyLeft = check?.deadline == null ? null : secondsTo(check.deadline, now)
  const kickLeft = kick === null ? null : secondsTo(kick.deadline, now)

  useRetryWhile(signedIn && readyLeft === 0, onExpired)
  useRetryWhile(signedIn && running && kickLeft === 0, onKickExpired)

  // Reputation helps decide whom to play with, so it is shown until the game starts and not during play
  const seated = view.live === true && view.active && view.started !== true
    ? [...(view.you === null ? [] : [view.you.username]), ...view.opponents.map((other) => other.username)]
    : []
  const reputations = useReputations(seated)
  const next = useSavedTakeover(view)

  if (view.live !== true) return null

  if (!view.active) {
    const lost = view.forfeit
    if (lost === undefined) return null
    return (
      <section className="panel live-panel" aria-label="How the game ended">
        <p>
          {lost.reason === 'kick' ? `${lost.username} was kicked: the time ran out.` : `${lost.username} left the game.`}
          {' '}Everybody else won.
        </p>
        {next !== null && onOpenGame !== undefined && (
          <>
            <p>The computer has taken their seat in an unrated game that goes on from here.</p>
            <button type="button" onClick={() => onOpenGame(next)}>Play on</button>
          </>
        )}
      </section>
    )
  }

  const me = view.you?.username ?? null
  const names = [...(view.you === null ? [] : [view.you.username]), ...view.opponents.map((other) => other.username)]

  // The host may turn a player away until the game starts; pressing ready is how they accept
  const hosting = view.you?.gameCreator === true
  const refuseButton = (name: string): React.JSX.Element | null =>
    hosting && name !== me ? (
      <button
        type="button"
        className="small danger live-refuse"
        disabled={busy}
        onClick={() => {
          if (window.confirm(`Refuse ${name} a seat? They cannot join this table again.`)) onRefuse(name)
        }}
      >
        Refuse {name}
      </button>
    ) : null
  const refused = view.refusedYou === true && view.started !== true
    ? <p className="live-kick" role="alert">The host refused you a seat at this table.</p>
    : null

  if (check !== null) {
    return (
      <section className="panel live-panel" aria-label="Ready check">
        <h2>Everybody is here. Ready?</h2>
        {refused}
        <ul className="live-ready-list">
          {names.map((name) => (
            <li key={name}>
              <span aria-hidden="true">{check.ready.includes(name) ? '✓' : '…'}</span> {name}
              <span className="muted">{check.ready.includes(name) ? ' is ready' : ' has not answered'}</span>
              <ReputationBadge name={name} reputation={reputations[name]} />
              {refuseButton(name)}
            </li>
          ))}
        </ul>
        {readyLeft !== null && (
          <p className="muted" role="timer">
            {readyLeft === 0 ? 'Time is up.' : `${readyLeft} seconds left. A player who does not answer loses the seat.`}
          </p>
        )}
        {clock !== null && <p className="muted">Time per player: {timeControlLabel(clock)}.</p>}
        {me !== null && !check.ready.includes(me) && readyLeft !== 0 && (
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
        {refused}
        <p>
          {names.length} of {view.numOfPlayers} seats are taken. When the table is full, everybody is asked to confirm
          within a minute, so keep this page open.
        </p>
        <ul className="live-ready-list">
          {names.map((name) => (
            <li key={name}>
              {name}
              <ReputationBadge name={name} reputation={reputations[name]} />
              {refuseButton(name)}
            </li>
          ))}
        </ul>
        {view.minReputation !== undefined && (
          <p className="muted">This table asks for a reputation of {view.minReputation}% or more.</p>
        )}
        {clock !== null && <p className="muted">Time per player: {timeControlLabel(clock)}.</p>}
      </section>
    )
  }

  const vote = view.endVote ?? null
  const leftOf = (name: string): number => {
    if (clock === null) return 0
    const spent = clock.running === name && clock.since !== null ? Math.max(0, now - Date.parse(clock.since)) : 0
    return (clock.leftMs[name] ?? clock.bankSeconds * 1000) - spent
  }
  const late = clock?.running ?? null
  const mayKick = me !== null && late !== null && late !== me && kick === null && leftOf(late) <= 0

  return (
    <>
      {clock !== null && (
        <section className="panel live-panel" aria-label="Clocks">
          <ul className="live-clocks">
            {Object.keys(clock.leftMs).map((name) => (
              <li
                key={name}
                className={[clock.running === name ? 'running' : '', leftOf(name) <= 0 ? 'out' : ''].join(' ').trim()}
                aria-current={clock.running === name}
              >
                <span className="live-clock-name">{name}</span>
                <span className="live-clock-time">{formatClock(leftOf(name))}</span>
              </li>
            ))}
          </ul>
          <p className="muted live-clock-note">{timeControlLabel(clock)}</p>
          {kick !== null && kickLeft !== null && (
            // Only the first line is an alert: one whose text changed every second would be read out over and over
            <div className="live-kick">
              <p role="alert">
                {kick.target === me
                  ? `${kick.by} is kicking you. Finish your phase or battle turn before the time is up, or you lose.`
                  : `${kick.by} is kicking ${kick.target}.`}
              </p>
              <p role="timer">{kickLeft} seconds left.</p>
            </div>
          )}
          {mayKick && (
            <button
              type="button"
              className="danger live-big-button"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Start a kick against ${late}? Unless they finish within 30 seconds, they lose and the game ends.`)) {
                  onKick()
                }
              }}
            >
              Kick {late}
            </button>
          )}
        </section>
      )}
      {vote !== null && (
        <section className="panel live-panel" aria-label="Vote on ending the game">
          <h2>{vote.proposedBy} wants to end the game</h2>
          <p>{vote.winner === null ? 'No winner is named.' : `${vote.winner} is named as the winner.`}</p>
          <p className="muted">
            {vote.agreed.length} of {names.length} agree: {vote.agreed.join(', ')}. Everybody has to agree.
          </p>
          {me !== null && (
            <div className="row">
              {!vote.agreed.includes(me) && (
                <button type="button" className="danger live-big-button" disabled={busy} onClick={() => onAnswer(true, vote.winner)}>
                  Agree to end
                </button>
              )}
              <button type="button" className="live-big-button" disabled={busy} onClick={() => onAnswer(false, vote.winner)}>
                Keep playing
              </button>
            </div>
          )}
        </section>
      )}
    </>
  )
}
