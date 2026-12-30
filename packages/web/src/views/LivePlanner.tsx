import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { errorMessage } from '../App.js'
import { api, ApiError } from '../lib/api.js'
import type { LivePlan, PlanAction, PlayTime } from '../lib/api.js'
import { whenVisible } from '../lib/polling.js'
import { serverNow } from '../lib/serverClock.js'
import { duration, makeClock, PlayTimePicker } from './PlayTimePicker.js'
import './LivePlanner.css'

interface Props {
  readonly onInvite: ((username: string) => void) | undefined
  readonly onUnauthorized?: (() => void) | undefined
  readonly onShowTables: () => void
}

type Editor = { readonly kind: 'add' } | { readonly kind: 'reply'; readonly id: string }
  | { readonly kind: 'confirm'; readonly id: string; readonly replyId: string }

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const zones = [...new Set([localZone, 'Europe/Moscow', 'UTC'])]

export function LivePlanner({ onInvite, onShowTables, onUnauthorized }: Props): React.JSX.Element {
  const [zone, setZone] = useState(localZone)
  const clock = useMemo(() => makeClock(zone), [zone])
  const [plans, setPlans] = useState<readonly LivePlan[] | null>(null)
  const [editor, edit] = useState<Editor | null>(null)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const mounted = useRef(false)
  const lostAccess = useCallback((e: unknown) => {
    if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 403)) return false
    generation.current++
    edit(null)
    setPlans(null)
    setLoadError(errorMessage(e))
    onUnauthorized?.()
    return true
  }, [onUnauthorized])

  const refresh = useCallback(async () => {
    const request = ++generation.current
    try {
      const rows = await api.livePlans()
      if (request !== generation.current) return
      setPlans(rows)
      setLoadError('')
    } catch (e) {
      if (request === generation.current && !lostAccess(e)) setLoadError(errorMessage(e))
    }
  }, [lostAccess])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') void refresh()
    }, 15_000)
    const unsubscribe = whenVisible(() => void refresh())
    return () => {
      mounted.current = false
      generation.current++
      clearInterval(timer)
      unsubscribe()
    }
  }, [refresh])

  async function save(write: () => Promise<unknown>): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await write()
      edit(null)
    } catch (e) {
      if (!mounted.current || lostAccess(e)) {
        setBusy(false)
        return
      }
      setError(errorMessage(e))
    }
    if (mounted.current) await refresh()
    setBusy(false)
  }

  const close = () => { edit(null); setError('') }
  const now = serverNow()
  function row(plan: LivePlan): React.JSX.Element {
    const { id, mine, booking, replies } = plan
    const time = booking ?? plan
    const replyTime = (r: PlayTime) =>
      (clock.day(r.start) !== clock.day(plan.start) ? clock.day(r.start) + ' ' : '') + clock.range(r)
    const myReply = replies[0]
    const opponent = booking && (mine ? booking.username : plan.host)
    const soon = time.start - now <= 15 * 60_000
    const change = (action: PlanAction) => void save(() => api.changeLivePlan(id, action))
    const chosen = editor?.kind === 'confirm' && editor.id === id
      ? replies.find((r) => r.id === editor.replyId) : undefined
    return (
      <article key={id} className="live-plan">
        <div className="row plan-heading">
          <div>
            <h2>{clock.day(time.start)}</h2>
            <strong>{opponent ? 'You & ' + opponent : mine ? 'You' : plan.host}</strong>
            {' · '}{clock.range(time)} · {duration(time)} · 1 vs 1
          </div>
          {booking ? <strong className="plan-booked">✓ Confirmed</strong> : mine ? (
            <button className="small" onClick={() => {
              if (!replies.length || window.confirm('Remove this time and all replies?')) change({ action: 'remove' })
            }}>Remove</button>
          ) : !myReply && (
            <button className="primary" onClick={() => edit({ kind: 'reply', id })}>I can play</button>
          )}
        </div>
        {booking ? (
          <>
            <p className={soon ? 'plan-booked' : 'muted'}>
              {soon ? (time.start <= now ? 'Time to play.' : 'Starting in ' + Math.ceil((time.start - now) / 60_000) + ' min.')
                : 'Meet here 15 minutes before the start. Email reminders follow your profile settings.'}
            </p>
            <div className="row">
              {soon && (mine && onInvite
                ? <button className="primary" onClick={() => onInvite(booking.username)}>Set up private table</button>
                : <button className="primary" onClick={onShowTables}>Find table</button>)}
              {mine && plan.start > now && <button className="small" onClick={() => {
                if (window.confirm('Cancel this duel and offer the original time again?')) {
                  change({ action: 'reopen', replyId: booking.id })
                }
              }}>Reopen</button>}
              <button className="small" onClick={() => {
                if (window.confirm('Cancel the meeting for both players?')) change({ action: 'cancel', replyId: booking.id })
              }}>Cancel meeting</button>
            </div>
          </>
        ) : mine ? (
          <>
            {replies.length === 0 ? <p className="muted">Waiting for replies</p> : (
              <div className="plan-reply plan-scale muted">
                <span>{replies.length} {replies.length === 1 ? 'reply' : 'replies'}</span>
                <span><span>{clock.time(plan.start)}</span><span>{clock.time(plan.end)}</span></span>
              </div>
            )}
            {replies.map((r) => (
              <div key={r.id} className="plan-reply">
                <strong>{r.username}</strong>
                <div className="plan-track" aria-hidden="true">
                  <div style={{
                    marginLeft: 100 * (r.start - plan.start) / (plan.end - plan.start) + '%',
                    width: 100 * (r.end - r.start) / (plan.end - plan.start) + '%',
                  }} />
                </div>
                <span>{replyTime(r)}</span>
                <button className="small" onClick={() => edit({ kind: 'confirm', id, replyId: r.id })}>Choose</button>
              </div>
            ))}
            {chosen && (
              <div className="row plan-picker">
                <strong>{chosen.username} · {replyTime(chosen)} · {duration(chosen)}</strong>
                <button className="primary" onClick={() => change({ action: 'confirm', replyId: chosen.id })}>
                  Confirm game
                </button>
                <button onClick={close}>Back</button>
              </div>
            )}
          </>
        ) : myReply ? (
          <div className="row plan-picker">
            <span>Your reply · {replyTime(myReply)} · Pending</span>
            <button onClick={() => change({ action: 'withdraw', replyId: myReply.id })}>Withdraw</button>
          </div>
        ) : editor?.kind === 'reply' && editor.id === id && (
          <PlayTimePicker clock={clock} window={plan} onCancel={close}
            onSubmit={(time) => change({ action: 'reply', ...time })} />
        )}
      </article>
    )
  }

  return (
    <fieldset className="live-planner" disabled={busy} aria-label="Plan a Live duel">
      <div className="row plan-heading">
        <label>Time zone
          <select value={zone} onChange={(e) => { close(); setZone(e.target.value) }}>
            {zones.map((z) => <option key={z} value={z}>
              {z === 'Europe/Moscow' ? 'MSK (UTC+3)' : z.replaceAll('_', ' ')}
            </option>)}
          </select>
        </label>
        <button className="primary" onClick={() => edit({ kind: 'add' })}>+ Add my time</button>
      </div>
      {editor?.kind === 'add' && (
        <PlayTimePicker clock={clock} onCancel={close} onSubmit={(time) => void save(() => api.addLivePlan(time))} />
      )}
      {(error || loadError) && <div role="alert" className="error">{error || loadError}</div>}
      {!plans && !loadError && <p className="muted">Loading …</p>}
      {plans?.length === 0 && !editor && <p className="muted">No times posted yet. When can you play this week?</p>}
      {plans?.map(row)}
    </fieldset>
  )
}
