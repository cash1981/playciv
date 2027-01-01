// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlayerView } from '@civ/engine'

import { api } from './api.js'
import { TAKEOVER_WAIT_MS, useTakeover } from './takeover.js'

const view = (over: object): PlayerView =>
  ({ active: true, you: { username: 'anna' }, ...over }) as unknown as PlayerView
const ended = view({ active: false, continuedAs: 'next', forfeit: { reason: 'left', username: 'bo' } })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('going on after somebody left (issue #522)', () => {
  it('takes a player who saw the game end to the new one, once it is there', async () => {
    const look = vi.spyOn(api, 'gameRev').mockRejectedValueOnce(new Error('not yet')).mockResolvedValue({ rev: 0 } as never)
    const open = vi.fn()
    const { rerender } = renderHook(({ shown }) => useTakeover(shown, open), { initialProps: { shown: view({}) } })
    rerender({ shown: ended })
    await act(async () => { await vi.advanceTimersByTimeAsync(TAKEOVER_WAIT_MS) })
    expect(look).toHaveBeenCalledTimes(2)
    expect(open).toHaveBeenCalledWith('next')
  })

  it('leaves whoever opens the finished game later on it', async () => {
    const look = vi.spyOn(api, 'gameRev')
    const open = vi.fn()
    renderHook(() => useTakeover(ended, open))
    await act(async () => { await vi.advanceTimersByTimeAsync(TAKEOVER_WAIT_MS) })
    expect(look).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })
})
