/** How hard the computer plays (issue #195, step 5): how much it thinks about each move. */

import type { Effort } from './choose.js'

export const COMPUTER_LEVELS = ['easy', 'normal', 'hard'] as const
export type ComputerLevel = (typeof COMPUTER_LEVELS)[number]

export const isComputerLevel = (value: unknown): value is ComputerLevel => COMPUTER_LEVELS.some((level) => level === value)

/** What each level thinks, and then what it falls back on each time a move has failed. */
const EFFORTS: Readonly<Record<ComputerLevel, readonly [Effort, ...Effort[]]>> = {
  easy: ['easy', 'little', 'least'],
  normal: ['full', 'little', 'least'],
  hard: ['deep', 'full', 'little', 'least'],
}

/** The thought that goes into a move that has failed `failures` times before. A game without a level is normal. */
export function effortFor(level: ComputerLevel | undefined, failures: number): Effort {
  const efforts = EFFORTS[level ?? 'normal']
  return efforts[Math.min(Math.max(0, Math.floor(failures)), efforts.length - 1)] ?? 'least'
}
