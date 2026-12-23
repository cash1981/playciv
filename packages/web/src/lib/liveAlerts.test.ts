// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlayerView } from '@civ/engine'

import { liveAlertsOf, useLiveAlerts } from './liveAlerts.js'

const sound = vi.hoisted(() => ({ playAlert: vi.fn(), unlockOnGesture: vi.fn(() => () => {}) }))
vi.mock('./alertSound.js', () => sound)

type View = Parameters<typeof liveAlertsOf>[0]

const view = (over: Partial<View> = {}): View => ({
  live: true,
  active: true,
  you: { username: 'ann' } as PlayerView['you'],
  readyCheck: null,
  kick: null,
  clock: { bankSeconds: 600, incrementSeconds: 0, leftMs: {}, running: 'bob', since: null },
  ...over,
})
const running = (name: string): View => view({ clock: { ...view().clock!, running: name } })
const ready = (names: string[] = []): View => view({ readyCheck: { deadline: 'soon', ready: names } })
const kicked = (target: string): View => view({ kick: { target, by: 'bob', deadline: 'now' } })

const mount = (first: View | null) =>
  renderHook(({ current }: { current: View | null }) => useLiveAlerts(current), { initialProps: { current: first } })

beforeEach(() => {
  vi.useFakeTimers()
  document.title = 'Civilization'
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('liveAlertsOf', () => {
  it('asks nothing of a spectator, a turn-based game or an ended one', () => {
    const nothing = { kick: null, ready: null, turn: false }
    expect(liveAlertsOf({ ...running('ann'), you: null })).toEqual(nothing)
    expect(liveAlertsOf({ ...running('ann'), live: false })).toEqual(nothing)
    expect(liveAlertsOf({ ...running('ann'), active: false })).toEqual(nothing)
  })

  it('only counts what is asked of the viewer', () => {
    expect(liveAlertsOf(ready(['ann'])).ready).toBeNull()
    expect(liveAlertsOf(ready(['bob'])).ready).toBe('soon')
    expect(liveAlertsOf(kicked('bob')).kick).toBeNull()
    expect(liveAlertsOf(kicked('ann')).kick).toBe('now')
    expect(liveAlertsOf(running('ann')).turn).toBe(true)
  })
})

describe('useLiveAlerts', () => {
  it('is quiet about what was already so, and sounds once when the turn comes', () => {
    const hook = mount(null)
    hook.rerender({ current: running('ann') })
    expect(sound.playAlert).not.toHaveBeenCalled()
    hook.rerender({ current: running('bob') })
    hook.rerender({ current: running('ann') })
    hook.rerender({ current: running('ann') })
    vi.advanceTimersByTime(60_000)
    expect(sound.playAlert.mock.calls).toEqual([['turn']])
  })

  it('repeats a ready check until the viewer has answered', () => {
    const hook = mount(view())
    hook.rerender({ current: ready() })
    vi.advanceTimersByTime(30_000)
    hook.rerender({ current: ready(['ann']) })
    vi.advanceTimersByTime(30_000)
    expect(sound.playAlert.mock.calls).toEqual([['ready'], ['ready'], ['ready']])
  })

  it('repeats a kick more often, and stops when it is called off', () => {
    const hook = mount(running('ann'))
    hook.rerender({ current: kicked('ann') })
    vi.advanceTimersByTime(10_000)
    hook.rerender({ current: view() })
    vi.advanceTimersByTime(10_000)
    expect(sound.playAlert.mock.calls).toEqual([['kick'], ['kick'], ['kick']])
  })

  // Both happen between two polls: only the new deadline tells them apart from the one before
  it('sounds again for a new deadline', () => {
    const hook = mount(running('ann'))
    hook.rerender({ current: kicked('ann') })
    hook.rerender({ current: view({ kick: { target: 'ann', by: 'bob', deadline: 'later' } }) })
    hook.rerender({ current: ready() })
    hook.rerender({ current: view({ readyCheck: { deadline: 'another', ready: [] } }) })
    expect(sound.playAlert.mock.calls).toEqual([['kick'], ['kick'], ['ready'], ['ready']])
  })

  it('sounds at once for whoever takes the last seat and has to confirm', () => {
    const hook = mount({ ...view(), you: null })
    hook.rerender({ current: ready() })
    expect(sound.playAlert.mock.calls).toEqual([['ready']])
  })

  it('marks the browser tab while something is asked, and puts the title back', () => {
    const hook = mount(running('ann'))
    expect(document.title).toBe('● Your turn · Civilization')
    hook.rerender({ current: kicked('ann') })
    expect(document.title).toBe('⚠ You are being kicked! · Civilization')
    hook.rerender({ current: ready() })
    expect(document.title).toBe('● Are you ready? · Civilization')
    hook.rerender({ current: view() })
    expect(document.title).toBe('Civilization')
    hook.rerender({ current: running('ann') })
    hook.unmount()
    expect(document.title).toBe('Civilization')
  })

  it('unlocks sound only for a player of a running live game', () => {
    mount({ ...view(), you: null })
    mount({ ...view(), live: false })
    expect(sound.unlockOnGesture).not.toHaveBeenCalled()
    mount(view())
    expect(sound.unlockOnGesture).toHaveBeenCalledTimes(1)
  })
})
