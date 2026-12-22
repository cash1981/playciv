// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useIsBusy } from './activity.js'
import { api } from './api.js'
import { REPUTATION_REFRESH_MS, useReputations } from './reputation.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('requests a live page makes by itself (issue #473)', () => {
  it('does not show the player as busy when a timer asks to expire a check or finish a kick', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)))
    const busy = renderHook(() => useIsBusy())
    act(() => {
      void api.expireReady('g1')
      void api.completeKick('g1')
    })
    expect(busy.result.current).toBe(false)
  })

  it('asks for the reputations again while the page is open', async () => {
    vi.useFakeTimers()
    const reputation = (score: number) => ({ anna: { score, counts: {} } }) as unknown as Awaited<ReturnType<typeof api.reputation>>
    const ask = vi.spyOn(api, 'reputation').mockResolvedValueOnce(reputation(71)).mockResolvedValue(reputation(75))
    const { result } = renderHook(() => useReputations(['anna']))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(result.current['anna']?.score).toBe(71)
    await act(async () => { await vi.advanceTimersByTimeAsync(REPUTATION_REFRESH_MS) })
    expect(ask).toHaveBeenCalledTimes(2)
    expect(result.current['anna']?.score).toBe(75)
  })
})
