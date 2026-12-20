/**
 * Expected game pace medallion icon and badge (issue #448).
 *
 * Colors and rank emblems mirror the unit card central rings:
 * - Relaxed: 1 upward chevron, Artillery green
 * - Moderate: 2 upward chevrons, Mounted blue
 * - Fast: 3 upward chevrons, Infantry red
 * - Live: 5-pointed star, Aircraft purple
 */

import { useId } from 'react'

import { GAME_PACE_INFO } from '@civ/engine'
import type { GamePace, GamePaceInfo } from '@civ/engine'
import './PaceBadge.css'

interface RingPalette {
  readonly hi: string
  readonly mid: string
  readonly lo: string
}

const RING_PALETTES: Readonly<Record<GamePace, RingPalette>> = {
  relaxed: { hi: '#5f7c46', mid: '#476033', lo: '#324521' },
  moderate: { hi: '#495d88', mid: '#314262', lo: '#1d2a45' },
  fast: { hi: '#c84d33', mid: '#aa3826', lo: '#7d2217' },
  live: { hi: '#964c72', mid: '#7a3558', lo: '#571d3c' },
}

const GLYPH_COLOR = '#f2eee4'

const CHEVRON_PEAKS: Readonly<Record<Exclude<GamePace, 'live'>, readonly number[]>> = {
  relaxed: [10.2],
  moderate: [8.45, 11.95],
  fast: [6.7, 10.2, 13.7],
}

function paceTooltip(info: GamePaceInfo): string {
  return `Expected pace: ${info.label} — ${info.description}`
}

function paceGlyph(pace: GamePace): React.JSX.Element {
  if (pace === 'live') {
    return (
      <polygon
        points="12,5.6 13.85,9.5 18.1,10.05 14.95,12.95 15.75,17.2 12,15.1 8.25,17.2 9.05,12.95 5.9,10.05 10.15,9.5"
        fill={GLYPH_COLOR}
      />
    )
  }
  const peaks = CHEVRON_PEAKS[pace]
  return (
    <>
      {peaks.map((peak) => (
        <path
          key={peak}
          d={`M7.8 ${peak + 3.6} L12 ${peak} L16.2 ${peak + 3.6}`}
          fill="none"
          stroke={GLYPH_COLOR}
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </>
  )
}

export function PaceIcon({
  pace,
  size = 22,
  decorative = false,
}: {
  readonly pace: GamePace
  readonly size?: number
  readonly decorative?: boolean
}): React.JSX.Element {
  const gradientId = useId()
  const palette = RING_PALETTES[pace]
  const info = GAME_PACE_INFO[pace]
  const tooltip = paceTooltip(info)

  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={gradientId} cx="38%" cy="32%" r="70%">
          <stop offset="0%" stopColor={palette.hi} />
          <stop offset="60%" stopColor={palette.mid} />
          <stop offset="100%" stopColor={palette.lo} />
        </radialGradient>
      </defs>
      <circle cx="12" cy="12" r="10.5" fill={`url(#${gradientId})`} stroke="#b9bec8" strokeWidth="1.5" />
      <circle cx="12" cy="12" r="9.3" fill="none" stroke="rgba(0,0,0,0.35)" strokeWidth="0.7" />
      {paceGlyph(pace)}
    </svg>
  )

  if (decorative) {
    return (
      <span className="pace-icon" aria-hidden="true">
        {svg}
      </span>
    )
  }

  return (
    <span className="pace-icon" role="img" aria-label={tooltip} title={tooltip}>
      {svg}
    </span>
  )
}

export function PaceBadge({
  pace,
  showDescription = false,
}: {
  readonly pace: GamePace
  readonly showDescription?: boolean
}): React.JSX.Element {
  const info = GAME_PACE_INFO[pace]
  const tooltip = paceTooltip(info)

  return (
    <span className={showDescription ? 'pace-badge pace-badge-detailed' : 'pace-badge'} title={tooltip}>
      {showDescription && <span className="muted">Expected pace:</span>}
      <PaceIcon pace={pace} size={18} decorative />
      <strong>{info.label}</strong>
      {showDescription && <span className="muted"> — {info.description}</span>}
    </span>
  )
}
