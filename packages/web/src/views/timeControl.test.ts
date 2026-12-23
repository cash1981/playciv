import { describe, expect, it } from 'vitest'

import { formatClock, timeControlLabel } from './timeControl.js'

describe('clock texts (issue #473)', () => {
  it('reads like a clock face, also below zero', () => {
    expect(formatClock(3_600_000)).toBe('1:00:00')
    expect(formatClock(59_001)).toBe('1:00')
    expect(formatClock(500)).toBe('0:01')
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(-500)).toBe('0:00')
    expect(formatClock(-65_000)).toBe('-1:05')
  })

  it('names a time control', () => {
    expect(timeControlLabel({ bankSeconds: 3600, incrementSeconds: 60 })).toBe('60 min + 1 min per phase')
    expect(timeControlLabel({ bankSeconds: 1800, incrementSeconds: 30 })).toBe('30 min + 30 s per phase')
    expect(timeControlLabel({ bankSeconds: 600, incrementSeconds: 0 })).toBe('10 min, no extra time')
  })
})
