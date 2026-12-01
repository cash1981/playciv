// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlayerView } from '../lib/api.js'
import { AUTO_OPEN_ATTRIBUTE, useAgricultureAutoOpen } from './useAgricultureAutoOpen.js'

const viewWith = (hidden: boolean | null): PlayerView =>
  ({
    you: { techsChosen: hidden === null ? [] : [{ name: 'Agriculture', hidden }] },
  }) as unknown as PlayerView

interface Props {
  readonly gameId: string
  readonly view: PlayerView | null
  readonly enabled: boolean
  readonly busy?: boolean
  readonly picking?: boolean
}

let clicks: number
let button: HTMLButtonElement | null

const addButton = (disabled = false): void => {
  button = document.createElement('button')
  button.setAttribute(AUTO_OPEN_ATTRIBUTE, 'agriculture')
  button.disabled = disabled
  button.addEventListener('click', () => {
    clicks += 1
  })
  document.body.append(button)
}

beforeEach(() => {
  clicks = 0
  button = null
})

afterEach(() => {
  cleanup()
  button?.remove()
  vi.useRealTimers()
})

const mount = (initial: Props) => renderHook((props: Props) => useAgricultureAutoOpen(props.gameId, props.view, { enabled: props.enabled, busy: props.busy ?? false, picking: props.picking ?? false }), { initialProps: initial })

describe('useAgricultureAutoOpen', () => {
  it('presses the Agriculture button when the tech is revealed in this session', () => {
    addButton()
    const { rerender } = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    expect(clicks).toBe(0)
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(1)
    // Later refreshes do not press it again
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(1)
  })

  it('opens nothing for a tech already revealed on load, or while the view is still loading', () => {
    addButton()
    const { rerender } = mount({ gameId: 'g', view: null, enabled: true })
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(0)
  })

  it('opens nothing when another game is shown, or for a revision being replayed', () => {
    addButton()
    const { rerender } = mount({ gameId: 'a', view: viewWith(true), enabled: true })
    rerender({ gameId: 'b', view: viewWith(false), enabled: true })
    expect(clicks).toBe(0)
    rerender({ gameId: 'b', view: viewWith(true), enabled: true })
    rerender({ gameId: 'b', view: viewWith(false), enabled: false })
    expect(clicks).toBe(0)
  })

  it('does not click a disabled button, and waits for a button that is not in the page yet', () => {
    addButton(true)
    const first = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    first.rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(0)
    first.unmount()
    button?.remove()

    const second = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    second.rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(0)
    addButton()
    second.rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(1)
  })

  it('waits while the page is busy with the reveal request, then presses once it is idle', () => {
    addButton(true)
    const { rerender } = mount({ gameId: 'g', view: viewWith(true), enabled: true, busy: true })
    // The reveal lands while the request is still busy: the button is disabled and nothing is pressed
    rerender({ gameId: 'g', view: viewWith(false), enabled: true, busy: true })
    expect(clicks).toBe(0)
    button!.disabled = false
    rerender({ gameId: 'g', view: viewWith(false), enabled: true, busy: false })
    expect(clicks).toBe(1)
  })

  it('does not count a long request against the wait', () => {
    vi.useFakeTimers()
    const { rerender } = mount({ gameId: 'g', view: viewWith(true), enabled: true, busy: true })
    rerender({ gameId: 'g', view: viewWith(false), enabled: true, busy: true })
    vi.advanceTimersByTime(30000)
    addButton()
    rerender({ gameId: 'g', view: viewWith(false), enabled: true, busy: false })
    expect(clicks).toBe(1)
  })

  it('opens nothing on the first view of a game opened straight from another game', () => {
    addButton()
    // GameView is not remounted for another game: the first render of it still holds the old game's view
    const { rerender } = mount({ gameId: 'a', view: viewWith(true), enabled: true })
    rerender({ gameId: 'b', view: viewWith(true), enabled: true })
    rerender({ gameId: 'b', view: null, enabled: true })
    rerender({ gameId: 'b', view: viewWith(false), enabled: true })
    expect(clicks).toBe(0)
  })

  it('drops the press while a map pick is open, so it does not cancel that pick', () => {
    addButton()
    const { rerender } = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    rerender({ gameId: 'g', view: viewWith(false), enabled: true, picking: true })
    rerender({ gameId: 'g', view: viewWith(false), enabled: true, picking: false })
    expect(clicks).toBe(0)
  })

  it('opens nothing for a reveal that arrives while a past revision is shown', () => {
    addButton()
    const { rerender } = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    rerender({ gameId: 'g', view: viewWith(false), enabled: false })
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(0)
  })

  it('opens nothing when the reveal arrives in the same render as the return to the live view', () => {
    addButton()
    const { rerender } = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    rerender({ gameId: 'g', view: viewWith(true), enabled: false })
    // The live view was refreshed while the past revision was shown: both change together
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(0)
  })

  it('looks again for a button that is not in the page yet, without another render of the page', () => {
    vi.useFakeTimers()
    const { rerender } = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    expect(clicks).toBe(0)
    // The phase tab with the button opens: only the tabs render, the page does not
    addButton()
    vi.advanceTimersByTime(300)
    expect(clicks).toBe(1)
    // Done: nothing is pressed again
    vi.advanceTimersByTime(10000)
    expect(clicks).toBe(1)
  })

  it('stops looking when the page renders again for another reason, or is gone', () => {
    vi.useFakeTimers()
    const first = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    first.rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    first.unmount()
    addButton()
    vi.advanceTimersByTime(1000)
    expect(clicks).toBe(0)

    // A render for another reason replaces the timer: one is left, not two
    button?.remove()
    const third = mount({ gameId: 'h', view: viewWith(true), enabled: true })
    third.rerender({ gameId: 'h', view: viewWith(false), enabled: true })
    expect(vi.getTimerCount()).toBe(1)
    third.rerender({ gameId: 'h', view: viewWith(false), enabled: true })
    expect(vi.getTimerCount()).toBe(1)
    third.unmount()
    expect(vi.getTimerCount()).toBe(0)

    // A pick that opens meanwhile drops the press (the button is not in the page when the reveal comes)
    button?.remove()
    const second = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    second.rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    second.rerender({ gameId: 'g', view: viewWith(false), enabled: true, picking: true })
    addButton()
    vi.advanceTimersByTime(1000)
    expect(clicks).toBe(0)
  })

  it('stops waiting after a few seconds', () => {
    // The fake timers also fake Date, which the wait is measured with
    vi.useFakeTimers()
    const { rerender } = mount({ gameId: 'g', view: viewWith(true), enabled: true })
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    vi.advanceTimersByTime(5000)
    // The button is there when the next refresh comes, but the wait is over
    addButton()
    rerender({ gameId: 'g', view: viewWith(false), enabled: true })
    vi.advanceTimersByTime(1000)
    expect(clicks).toBe(0)
  })
})
