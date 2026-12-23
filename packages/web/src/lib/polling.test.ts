// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { followLiveGame, isUrgent, liveDelayMs } from './polling.js'

const setHidden = (hidden: boolean): void => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('liveDelayMs', () => {
  it('slows down while nothing happens', () => {
    expect(liveDelayMs(0, false, false)).toBe(3_000)
    expect(liveDelayMs(30_000, false, false)).toBe(5_000)
    expect(liveDelayMs(120_000, false, false)).toBe(10_000)
  })

  it('hardly asks while changes are announced', () => {
    expect(liveDelayMs(0, false, false, true)).toBe(60_000)
    expect(liveDelayMs(0, true, false, true)).toBe(60_000)
    expect(liveDelayMs(0, false, true, true)).toBe(10_000)
  })

  it('is slow on a hidden page, unless something is urgent', () => {
    expect(liveDelayMs(0, true, false)).toBe(15_000)
    expect(liveDelayMs(600_000, true, true)).toBe(3_000)
  })
})

describe('isUrgent', () => {
  const since = '2026-12-22T12:00:00.000Z'
  const at = (seconds: number): number => Date.parse(since) + seconds * 1000
  const view = (running: string) => ({
    you: { username: 'ann' },
    clock: { bankSeconds: 600, leftMs: { ann: 90_000, bob: 1_000 }, running, since },
  })

  it('follows a ready check and a kick closely', () => {
    expect(isUrgent({ you: null, readyCheck: {} }, at(0))).toBe(true)
    expect(isUrgent({ you: null, kick: {} }, at(0))).toBe(true)
  })

  it('follows the viewer whose own clock is running out, not somebody else’s', () => {
    expect(isUrgent(view('ann'), at(0))).toBe(false)
    expect(isUrgent(view('ann'), at(30))).toBe(true)
    // Ann had 90 seconds: run out, and still followed closely for a while
    expect(isUrgent(view('ann'), at(200))).toBe(true)
    // A table everybody left is not polled hard for ever
    expect(isUrgent(view('ann'), at(900))).toBe(false)
    expect(isUrgent(view('bob'), at(900))).toBe(false)
  })
})

describe('followLiveGame', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setHidden(false)
  })
  afterEach(() => {
    setHidden(false)
    vi.useRealTimers()
  })

  it('asks at once, and again soon, while behind an announced change', async () => {
    let behind = true
    const poll = vi.fn(async () => false)
    const stop = followLiveGame(poll, () => false, { connected: () => true, behind: () => behind, onNudge: () => undefined })

    expect(poll).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(poll).toHaveBeenCalledTimes(2)
    behind = false
    await vi.advanceTimersByTimeAsync(3_000)
    expect(poll).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(poll).toHaveBeenCalledTimes(3)
    stop()
  })

  it('slows down when what it is behind keeps failing, more when hidden', async () => {
    const poll = vi.fn(async () => false)
    const stop = followLiveGame(poll, () => false, { connected: () => true, behind: () => true, onNudge: () => undefined })
    const after = async (ms: number): Promise<number> => {
      poll.mockClear()
      await vi.advanceTimersByTimeAsync(ms)
      return poll.mock.calls.length
    }

    await after(180_000)
    expect(await after(60_000)).toBe(6)
    setHidden(true)
    await after(15_000)
    expect(await after(60_000)).toBe(4)
    stop()
  })

  it('asks at once when nudged, and once more when nudged while asking', async () => {
    let answer: (changed: boolean) => void = () => undefined
    const poll = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve }))
    let nudge: () => void = () => undefined
    const stop = followLiveGame(poll, () => false, { connected: () => true, behind: () => false, onNudge: (askNow) => { nudge = askNow } })

    nudge()
    expect(poll).toHaveBeenCalledTimes(1)
    nudge()
    nudge()
    expect(poll).toHaveBeenCalledTimes(1)
    answer(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(poll).toHaveBeenCalledTimes(2)
    answer(false)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(poll).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(poll).toHaveBeenCalledTimes(3)

    stop()
    answer(false)
    nudge()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(poll).toHaveBeenCalledTimes(3)
  })

  it('backs off, checks at once when the page is shown again, and stops', async () => {
    const poll = vi.fn(async () => false)
    const stop = followLiveGame(poll, () => false)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(poll).toHaveBeenCalledTimes(10)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(poll).toHaveBeenCalledTimes(11)

    setHidden(true)
    await vi.advanceTimersByTimeAsync(14_999)
    expect(poll).toHaveBeenCalledTimes(11)
    await vi.advanceTimersByTimeAsync(1)
    expect(poll).toHaveBeenCalledTimes(12)

    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(poll).toHaveBeenCalledTimes(13)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(poll).toHaveBeenCalledTimes(14)

    stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(poll).toHaveBeenCalledTimes(14)
  })

  it('stays fast while changes keep coming', async () => {
    const poll = vi.fn(async () => true)
    const stop = followLiveGame(poll, () => false)
    await vi.advanceTimersByTimeAsync(180_000)
    expect(poll).toHaveBeenCalledTimes(60)
    stop()
  })
})
