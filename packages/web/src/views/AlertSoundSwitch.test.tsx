// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Like a browser: no sound until `allowed`, which stands for the page having been clicked. */
const audio = { allowed: false, tones: 0 }

class FakeAudioContext extends EventTarget {
  state = 'suspended'
  currentTime = 0
  destination = {}
  async resume(): Promise<void> {
    if (audio.allowed) this.state = 'running'
  }
  createOscillator() {
    return { type: '', frequency: { value: 0 }, connect: () => {}, start: () => { audio.tones += 1 }, stop: () => {} }
  }
  createGain() {
    return { gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {} }, connect: () => {} }
  }
}

// The module remembers the browser's audio and the choice, so each test loads it anew
const load = async () => ({
  ...(await import('../lib/alertSound.js')),
  ...(await import('./AlertSoundSwitch.js')),
})
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('switch', { name })) })

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  audio.allowed = false
  audio.tones = 0
  vi.stubGlobal('AudioContext', FakeAudioContext)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('alert sound', () => {
  it('says so while the browser holds sound back, and plays nothing', async () => {
    const { AlertSoundSwitch, playAlert, unlockOnGesture } = await load()
    render(<AlertSoundSwitch />)
    const stop = unlockOnGesture()
    await act(async () => {})
    playAlert('turn')
    expect(audio.tones).toBe(0)
    expect(screen.getByRole('switch', { name: '🔇 Tap to enable sound' })).toBeTruthy()
    stop()
  })

  it('unlocks on a click elsewhere on the page', async () => {
    const { AlertSoundSwitch, playAlert, unlockOnGesture } = await load()
    render(<AlertSoundSwitch />)
    const stop = unlockOnGesture()
    await act(async () => {})
    audio.allowed = true
    await act(async () => { fireEvent.click(document.body) })
    playAlert('kick')
    expect(audio.tones).toBe(3)
    expect(screen.getByRole('switch', { name: '🔔 Sound on' })).toBeTruthy()
    stop()
  })

  it('unlocks on a tap that the browser sends no click for, as on an iPhone', async () => {
    const { playAlert, unlockOnGesture } = await load()
    const stop = unlockOnGesture()
    await act(async () => {})
    audio.allowed = true
    await act(async () => { fireEvent.touchEnd(document.body) })
    playAlert('turn')
    expect(audio.tones).toBe(2)
    stop()
  })

  it('can be switched off, which is remembered, and on again with a sample', async () => {
    const { AlertSoundSwitch, playAlert, unlockOnGesture } = await load()
    audio.allowed = true
    render(<AlertSoundSwitch />)
    const stop = unlockOnGesture()
    await act(async () => {})
    await press('🔔 Sound on')
    playAlert('ready')
    expect(audio.tones).toBe(0)
    expect(localStorage.getItem('civ.alertSound')).toBe('false')
    await press('🔕 Sound off')
    expect(audio.tones).toBe(2)
    expect(localStorage.getItem('civ.alertSound')).toBe('true')
    stop()
  })

  it('starts switched off where it was switched off before', async () => {
    localStorage.setItem('civ.alertSound', 'false')
    const { AlertSoundSwitch } = await load()
    render(<AlertSoundSwitch />)
    expect(screen.getByRole('switch', { name: '🔕 Sound off' })).toBeTruthy()
  })

  it('shows no switch in a browser without audio', async () => {
    vi.stubGlobal('AudioContext', undefined)
    const { AlertSoundSwitch } = await load()
    render(<AlertSoundSwitch />)
    expect(screen.queryByRole('switch')).toBeNull()
  })
})
