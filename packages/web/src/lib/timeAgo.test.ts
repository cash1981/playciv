import { describe, expect, it } from 'vitest'

import { timeAgo } from './timeAgo.js'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const before = (ms: number): string => new Date(NOW - ms).toISOString()

describe('timeAgo', () => {
  it.each([
    [30_000, 'just now'],
    [2 * 60_000, '2 min ago'],
    [59 * 60_000, '59 min ago'],
    [3 * 3_600_000, '3 h ago'],
    [24 * 3_600_000, '1 day ago'],
    [49 * 3_600_000, '2 days ago'],
    [-60_000, 'just now'],
  ])('%i ms ago reads %s', (ms, text) => {
    expect(timeAgo(before(ms), NOW)).toBe(text)
  })

  it('is empty without a time', () => {
    expect(timeAgo(null, NOW)).toBe('')
    expect(timeAgo('nonsense', NOW)).toBe('')
  })
})
