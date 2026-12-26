// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from './api.js'
import { COMPUTER_PAUSE_MS, useComputerOpponent } from './computerOpponent.js'
import type { ComputerView } from './computerOpponent.js'

const waiting: ComputerView = { rev: 5, active: true, vsComputer: true, you: {}, computerToMove: true }

function setUp(first: ComputerView | null, move = vi.fn(async (_tooMuch: number) => 6), paused = false) {
  const reload = vi.fn(async () => true)
  const hook = renderHook(
    (props: { view: ComputerView | null; paused: boolean }) => useComputerOpponent(props.view, { paused: props.paused, move, reload }),
    { initialProps: { view: first, paused } },
  )
  return { ...hook, move, reload }
}
/** Long enough for any number of tries, a step at a time so the page can react to each. */
const passSlowly = async () => { for (let round = 0; round < 10; round++) await pass(COMPUTER_PAUSE_MS * 3) }
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useComputerOpponent', () => {
  it('asks for one move at a time for as long as the game waits for the computer', async () => {
    const { result, rerender, move, reload } = setUp(waiting)
    expect(result.current.playing).toBe(true)
    await pass(COMPUTER_PAUSE_MS)
    expect(move).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledTimes(1)
    await pass(COMPUTER_PAUSE_MS * 5)
    expect(move).toHaveBeenCalledTimes(1)
    rerender({ view: { ...waiting, rev: 6 }, paused: false })
    await pass(COMPUTER_PAUSE_MS)
    expect(move).toHaveBeenCalledTimes(2)
    rerender({ view: { ...waiting, rev: 7, computerToMove: false }, paused: false })
    await pass(COMPUTER_PAUSE_MS * 5)
    expect(move).toHaveBeenCalledTimes(2)
    expect(result.current.playing).toBe(false)
  })

  it.each([
    ['nothing is loaded', null],
    ['the game is between people', { ...waiting, vsComputer: undefined }],
    ['the viewer only watches', { ...waiting, you: null }],
    ['the game is over', { ...waiting, active: false }],
  ])('leaves it alone when %s', async (_name, view) => {
    const { move } = setUp(view as ComputerView | null)
    await pass(COMPUTER_PAUSE_MS * 5)
    expect(move).not.toHaveBeenCalled()
  })

  it('waits for the action the player has on its way', async () => {
    const { rerender, move } = setUp(waiting, undefined, true)
    await pass(COMPUTER_PAUSE_MS * 3)
    expect(move).not.toHaveBeenCalled()
    rerender({ view: waiting, paused: false })
    await pass(COMPUTER_PAUSE_MS)
    expect(move).toHaveBeenCalledTimes(1)
  })

  it('gives up after four failures in a row and goes on when the player asks', async () => {
    const move = vi.fn(async (_tooMuch: number): Promise<number> => { throw new TypeError('offline') })
    const { result } = setUp(waiting, move)
    await passSlowly()
    // Being offline is no reason to think less
    expect(move.mock.calls).toEqual([[0], [0], [0], [0]])
    expect(result.current).toMatchObject({ playing: false, stopped: true })
    act(() => { result.current.retry() })
    await pass(COMPUTER_PAUSE_MS)
    expect(move).toHaveBeenCalledTimes(5)
  })

  it('asks for less thought each time the server gives up on the move, and still does when the player asks again', async () => {
    const move = vi.fn(async (_tooMuch: number): Promise<number> => { throw new ApiError(503, 'HTTP_503', 'Exceeded resource limits') })
    const { result, rerender } = setUp(waiting, move)
    await passSlowly()
    expect(move.mock.calls).toEqual([[0], [1], [2], [3]])
    act(() => { result.current.retry() })
    await pass(COMPUTER_PAUSE_MS)
    expect(move.mock.calls[4]).toEqual([4])
    // The next move is another one, with all the thought it can get
    rerender({ view: { ...waiting, rev: 6 }, paused: false })
    await pass(COMPUTER_PAUSE_MS)
    expect(move.mock.calls[5]).toEqual([0])
  })

  it('does not ask for ever when the computer makes no move', async () => {
    const { result, move } = setUp(waiting, vi.fn(async (_tooMuch: number) => 5))
    await passSlowly()
    expect(move.mock.calls).toEqual([[0], [1], [2], [3]])
    expect(result.current.stopped).toBe(true)
  })

  it('tries again when the move was made but the page could not load it', async () => {
    const { reload, move, rerender, result } = setUp(waiting)
    reload.mockResolvedValueOnce(false)
    await pass(COMPUTER_PAUSE_MS)
    expect(move).toHaveBeenCalledTimes(1)
    await pass(COMPUTER_PAUSE_MS * 2)
    expect(move.mock.calls).toEqual([[0], [0]])
    rerender({ view: { ...waiting, rev: 7, computerToMove: false }, paused: false })
    expect(result.current).toMatchObject({ playing: false, stopped: false })
  })

  it('goes on by itself when a page that slept is shown again', async () => {
    const move = vi.fn(async (_tooMuch: number): Promise<number> => { throw new TypeError('offline') })
    const { result } = setUp(waiting, move)
    await passSlowly()
    expect(result.current.stopped).toBe(true)
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await pass(COMPUTER_PAUSE_MS)
    expect(move).toHaveBeenCalledTimes(5)
  })
})
