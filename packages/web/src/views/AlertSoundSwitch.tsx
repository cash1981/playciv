import { playAlert, setSoundOn, SOUND_SWITCH_ATTRIBUTE, unlockSound, useSoundState } from '../lib/alertSound.js'

/**
 * The sound switch of a live game (issue #473). It also says when the browser has not let the page make sound yet, and
 * plays the "your turn" chime when sound is switched on, so the player hears what to listen for.
 */
export function AlertSoundSwitch(): React.JSX.Element | null {
  const state = useSoundState()
  if (state === 'unsupported') return null

  const toggle = (): void => {
    if (state === 'on') return setSoundOn(false)
    setSoundOn(true)
    void unlockSound().then(() => playAlert('turn'))
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={state === 'on'}
      className="small"
      {...{ [SOUND_SWITCH_ATTRIBUTE]: true }}
      onClick={toggle}
      title={
        state === 'on'
          ? 'Sounds when the table is ready, on your turn and if you are kicked. Turn off.'
          : 'No sound will be played. Turn on.'
      }
    >
      {state === 'on' ? '🔔 Sound on' : state === 'off' ? '🔕 Sound off' : '🔇 Tap to enable sound'}
    </button>
  )
}
