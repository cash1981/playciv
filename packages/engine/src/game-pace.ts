/**
 * Expected game pace (issue #448): pure metadata chosen at creation time so
 * players can tell how quickly a table plans to play. No timers or clock logic.
 */

export const GAME_PACES = ['relaxed', 'moderate', 'fast', 'live'] as const

export type GamePace = (typeof GAME_PACES)[number]

export interface GamePaceInfo {
  readonly pace: GamePace
  readonly label: string
  readonly description: string
}

export const GAME_PACE_INFO: Readonly<Record<GamePace, GamePaceInfo>> = {
  relaxed: {
    pace: 'relaxed',
    label: 'Relaxed',
    description: '~1 phase per day or a few moves per week',
  },
  moderate: {
    pace: 'moderate',
    label: 'Moderate',
    description: '~1–2 rounds per day',
  },
  fast: {
    pace: 'fast',
    label: 'Fast',
    description: 'Multiple rounds per day (finish in a few days)',
  },
  live: {
    pace: 'live',
    label: 'Live',
    description: 'Real-time session (everyone online together)',
  },
}

export function isGamePace(value: unknown): value is GamePace {
  return typeof value === 'string' && (GAME_PACES as readonly string[]).includes(value)
}
