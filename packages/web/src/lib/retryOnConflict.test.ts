import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from './api.js'
import { retryOnConflict } from './retryOnConflict.js'

const conflict = (): ApiError => new ApiError(409, 'CONFLICT', 'Game changed before the action.')

afterEach(() => {
  vi.useRealTimers()
})

describe('retryOnConflict', () => {
  const settle = async <T>(work: Promise<T>): Promise<PromiseSettledResult<T>> => {
    const settled = Promise.allSettled([work])
    await vi.advanceTimersByTimeAsync(10_000)
    return (await settled)[0]
  }

  it('gets through after losing the race more than once', async () => {
    vi.useFakeTimers()
    const action = vi.fn().mockRejectedValueOnce(conflict()).mockRejectedValueOnce(conflict()).mockResolvedValue('ready')
    expect(await settle(retryOnConflict(action))).toEqual({ status: 'fulfilled', value: 'ready' })
    expect(action).toHaveBeenCalledTimes(3)
  })

  it('gives up in the end, and at once on any other error', async () => {
    vi.useFakeTimers()
    const always = vi.fn().mockRejectedValue(conflict())
    expect((await settle(retryOnConflict(always))).status).toBe('rejected')
    expect(always).toHaveBeenCalledTimes(5)

    const refused = vi.fn().mockRejectedValue(new ApiError(409, 'LIVE_REFUSED', 'The proposal has changed.'))
    expect((await settle(retryOnConflict(refused))).status).toBe('rejected')
    expect(refused).toHaveBeenCalledTimes(1)
  })
})
