import { useMemo, useState } from 'react'

import type { PlayTime } from '../lib/api.js'
import { serverNow } from '../lib/serverClock.js'

const STEP = 15 * 60_000
const DAY = 24 * 60 * 60_000

export function makeClock(timeZone: string) {
  const date = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', month: 'short', day: 'numeric' })
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' })
  const offset = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' })
  const day = (at: number) => date.format(at)
  const time = (at: number) => hour.format(at)
  const zone = (at: number) => offset.formatToParts(at).find((part) => part.type === 'timeZoneName')?.value
  const range = ({ start, end }: PlayTime) => {
    const crossing = zone(start) !== zone(end)
    return time(start) + (crossing ? ' ' + zone(start) : '') + '–' +
      (day(start) === day(end) ? '' : day(end) + ' ') + time(end) + (crossing ? ' ' + zone(end) : '')
  }
  return { day, time, range, zone }
}

export function duration({ start, end }: PlayTime): string {
  const minutes = (end - start) / 60_000
  return [minutes >= 60 && Math.floor(minutes / 60) + 'h', minutes % 60 && minutes % 60 + 'm'].filter(Boolean).join(' ')
}

interface Props {
  readonly clock: ReturnType<typeof makeClock>
  readonly window?: PlayTime
  readonly onSubmit: (time: PlayTime) => void
  readonly onCancel: () => void
}

export function PlayTimePicker({ clock, window: slot, onSubmit, onCancel }: Props): React.JSX.Element {
  // Walk real instants. This skips nonexistent wall times and keeps both occurrences of a repeated hour.
  const [now] = useState(serverNow)
  const times = useMemo(() => {
    const first = Math.max(slot?.start ?? 0, (Math.floor(now / STEP) + 1) * STEP)
    const last = slot?.end ?? now + 7 * DAY
    const result: number[] = []
    for (let at = first; at <= last; at += STEP) result.push(at)
    return result
  }, [now, slot?.start, slot?.end])
  const starts = times.slice(0, -2)
  const days = [...new Set(starts.map(clock.day))]
  const [from, setFrom] = useState(() => (!slot && starts.find((at) =>
    clock.day(at) === days[1] && clock.time(at) === '12:00')) || starts[0] || 0)
  const [until, setUntil] = useState(() => slot?.end ?? Math.min(from + 4 * 60 * 60_000, times.at(-1) ?? 0))
  if (starts.length === 0) return <button onClick={onCancel}>Time expired · Close</button>
  const ends = times.filter((at) => at >= from + 2 * STEP && at <= from + DAY)
  const chooseStart = (at: number) => {
    setFrom(at)
    setUntil(Math.min(at + (until - from), times.at(-1) ?? until))
  }
  const option = (at: number) => (
    <option key={at} value={at}>
      {clock.day(at) !== clock.day(from) && clock.day(at) + ' '}
      {clock.time(at)}
      {clock.zone(at - DAY) !== clock.zone(at + DAY) && ' ' + clock.zone(at)}
    </option>
  )
  return (
    <form className="plan-picker" onSubmit={(e) => { e.preventDefault(); onSubmit({ start: from, end: until }) }}>
      <div className="row">
        <label>Date
          <select value={clock.day(from)} onChange={(e) => {
            const sameDay = starts.filter((at) => clock.day(at) === e.target.value)
            chooseStart(sameDay.find((at) => clock.time(at) === clock.time(from)) ?? sameDay[0] ?? from)
          }}>
            {days.map((day) => <option key={day}>{day}</option>)}
          </select>
        </label>
        <label>From
          <select value={from} onChange={(e) => chooseStart(Number(e.target.value))}>
            {starts.filter((at) => clock.day(at) === clock.day(from)).map(option)}
          </select>
        </label>
        <label>Until
          <select value={until} onChange={(e) => setUntil(Number(e.target.value))}>{ends.map(option)}</select>
        </label>
      </div>
      <p className="muted">{duration({ start: from, end: until })} · {slot
        ? 'Only the host sees your reply. Wait for confirmation.'
        : 'Visible to signed-in players until booked or expired.'}</p>
      <div className="row">
        <button type="submit" className="primary">{slot ? 'Send reply' : 'Post time'}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}
