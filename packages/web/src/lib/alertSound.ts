/**
 * The sounds of a live game (issue #473): short tones made in the browser, so there are no audio files. A browser only
 * lets a page make sound once somebody has clicked or pressed a key on it, so sound has to be unlocked, and the switch
 * says when it has not been. Whether sound is wanted is remembered per browser.
 */

import { useSyncExternalStore } from 'react'

export type AlertKind = 'turn' | 'ready' | 'kick'
/** `locked`: wanted, but the browser is not letting the page make sound yet. */
export type SoundState = 'on' | 'off' | 'locked' | 'unsupported'

const STORAGE_KEY = 'civ.alertSound'
/** What a browser counts as the player using the page. iOS sends no `click` for a tap on a plain part of it. */
const GESTURES = ['click', 'keydown', 'pointerup', 'touchend'] as const
/** Put on the sound switch, so that its own click is not taken for the gesture that unlocks sound. */
export const SOUND_SWITCH_ATTRIBUTE = 'data-alert-sound'

interface Sound {
  readonly wave: OscillatorType
  readonly volume: number
  /** Pitch, when it starts and how long it lasts, in seconds. */
  readonly notes: readonly (readonly [hz: number, at: number, seconds: number])[]
}

const SOUNDS: Readonly<Record<AlertKind, Sound>> = {
  // A soft two-note chime
  turn: { wave: 'sine', volume: 0.2, notes: [[660, 0, 0.18], [880, 0.18, 0.3]] },
  // Three rising notes
  ready: { wave: 'triangle', volume: 0.25, notes: [[523, 0, 0.16], [659, 0.17, 0.16], [784, 0.34, 0.35]] },
  // Three sharp beeps
  kick: { wave: 'square', volume: 0.12, notes: [[988, 0, 0.15], [988, 0.25, 0.15], [988, 0.5, 0.15]] },
}

const listeners = new Set<() => void>()
const notify = (): void => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

let context: AudioContext | null = null
/** The choice made on this page, which counts even where storage is not to be had. */
let choice: boolean | null = null

const supported = (): boolean => typeof window.AudioContext === 'function'

function wanted(): boolean {
  if (choice !== null) return choice
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function soundState(): SoundState {
  if (!supported()) return 'unsupported'
  if (!wanted()) return 'off'
  return context?.state === 'running' ? 'on' : 'locked'
}

/** Asks the browser for sound. It is granted during a click or key press, or once the page has had one. */
export async function unlockSound(): Promise<void> {
  if (!supported() || !wanted()) return
  try {
    if (context === null) {
      context = new window.AudioContext()
      context.addEventListener('statechange', notify)
    }
    if (context.state !== 'running') await context.resume()
  } catch {
    // No sound then; the tab title still changes
  }
  notify()
}

/** Unlocks sound now if the browser allows it, else on the next tap, click or key press. Returns the unsubscribe. */
export function unlockOnGesture(): () => void {
  const onGesture = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest(`[${SOUND_SWITCH_ATTRIBUTE}]`) !== null) return
    void unlockSound()
  }
  void unlockSound()
  for (const gesture of GESTURES) document.addEventListener(gesture, onGesture, true)
  return () => {
    for (const gesture of GESTURES) document.removeEventListener(gesture, onGesture, true)
  }
}

export function setSoundOn(on: boolean): void {
  choice = on
  try {
    localStorage.setItem(STORAGE_KEY, String(on))
  } catch {
    // Remembered for this page only
  }
  notify()
}

export function playAlert(kind: AlertKind): void {
  // Never queued while locked: the tones would all sound at once when the page is unlocked
  if (context === null || soundState() !== 'on') return
  const { wave, volume, notes } = SOUNDS[kind]
  for (const [hz, at, seconds] of notes) {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    const start = context.currentTime + at
    oscillator.type = wave
    oscillator.frequency.value = hz
    // Ramped up and down, so a tone does not click
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(volume, start + 0.02)
    gain.gain.linearRampToValueAtTime(0, start + seconds)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(start)
    oscillator.stop(start + seconds)
  }
}

export const useSoundState = (): SoundState => useSyncExternalStore(subscribe, soundState, () => 'unsupported')
