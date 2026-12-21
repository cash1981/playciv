import type { TimeControl } from '@civ/engine'

export const TIME_PRESETS: readonly TimeControl[] = [
  { bankSeconds: 3600, incrementSeconds: 60 },
  { bankSeconds: 1800, incrementSeconds: 30 },
  { bankSeconds: 7200, incrementSeconds: 120 },
]

const plural = (value: number, unit: string): string => `${value} ${unit}`

/** "60 min + 1 min per phase". */
export function timeControlLabel({ bankSeconds, incrementSeconds }: TimeControl): string {
  const bank = plural(Math.round(bankSeconds / 60), 'min')
  if (incrementSeconds === 0) return `${bank}, no extra time`
  const extra = incrementSeconds % 60 === 0 ? plural(incrementSeconds / 60, 'min') : plural(incrementSeconds, 's')
  return `${bank} + ${extra} per phase`
}

/** A clock face: `59:05`, `1:02:00`, and `-0:30` once the time is used up. */
export function formatClock(ms: number): string {
  // Zero is only shown when nothing is left, so a clock with half a second still reads 0:01
  const total = ms > 0 ? Math.ceil(ms / 1000) : Math.floor(-ms / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  const face = hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
  return ms < 0 && total > 0 ? `-${face}` : face
}
