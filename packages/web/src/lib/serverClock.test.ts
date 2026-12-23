import { describe, expect, it } from 'vitest'

import { noteServerDate, serverNow } from './serverClock.js'

describe('serverClock', () => {
  it('follows the server when the device clock is off, and keeps it without a readable header', () => {
    const fast = Date.now() + 50 * 60_000
    noteServerDate(new Date(fast - 50 * 60_000).toUTCString(), fast)
    expect(Math.abs(serverNow() - (Date.now() - 50 * 60_000))).toBeLessThan(2_000)

    noteServerDate(null)
    noteServerDate('nonsense')
    expect(Math.abs(serverNow() - (Date.now() - 50 * 60_000))).toBeLessThan(2_000)

    noteServerDate(new Date().toUTCString())
  })
})
