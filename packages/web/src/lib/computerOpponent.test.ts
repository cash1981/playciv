// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { COMPUTER_PAUSE_MS, useComputerOpponent } from './computerOpponent.js'
import type { ComputerView } from './computerOpponent.js'

const waiting: ComputerView = { rev: 5, active: true, vsComputer: true, you: {}, computerToMove: true }

function setUp(first: ComputerView | null, move = vi.fn(async (_quick: boolean) => 6), paused = false) {
  const reload = vi.fn(async () => undefined)
  const hook = renderHook(
    (props: { view: ComputerView | null; paused: boolean }) => useComputerOpponent(props.view, { paused: props.paused, move, reload }),
    { initialProps: { view: first, paused } },
  )
  return { ...hook, move, reload }
}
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

  it('gives up after three failures in a row and goes on when the player asks', async () => {
    const move = vi.fn(async (_quick: boolean): Promise<number> => { throw new Error('offline') })
    const { result } = setUp(waiting, move)
    for (let round = 0; round < 10; round++) await pass(COMPUTER_PAUSE_MS * 3)
    expect(move).toHaveBeenCalledTimes(3)
    // The last try asks for a simple move, in case the good one is too much work for the server
    expect(move.mock.calls).toEqual([[false], [false], [true]])
    expect(result.current).toMatchObject({ playing: false, stopped: true })
    move.mockImplementation(async () => 6)
    act(() => { result.current.retry() })
    await pass(COMPUTER_PAUSE_MS)
    expect(move).toHaveBeenCalledTimes(4)
  })

  it('does not ask for ever when the computer has nothing to do', async () => {
    const { result, move } = setUp(waiting, vi.fn(async (_quick: boolean) => 5))
    for (let round = 0; round < 10; round++) await pass(COMPUTER_PAUSE_MS * 3)
    expect(move).toHaveBeenCalledTimes(1)
    expect(result.current.stopped).toBe(true)
  })
})
