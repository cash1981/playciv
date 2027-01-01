/** Which civilizations to play, asked of the person when a game against the computer starts, before any card is dealt. */

import { useState } from 'react'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'

interface Props {
  readonly gameId: string
  /** The civilizations in the game. */
  readonly civilizations: readonly string[]
  readonly busy: boolean
  readonly run: (action: () => Promise<PlayerView>) => Promise<unknown>
}

export function CivilizationQuestion({ gameId, civilizations, busy, run }: Props): React.JSX.Element {
  // The empty string is the usual way: dealt two, and one chosen
  const [computer, setComputer] = useState('')
  const [own, setOwn] = useState('')

  const choose = (): void => {
    void run(() => api.chooseCivilizations(gameId, {
      ...(own === '' ? {} : { own }),
      ...(computer === '' ? {} : { computer }),
    }))
  }

  const options = (taken: string): React.JSX.Element[] => civilizations.map((name) => (
    <option key={name} value={name} disabled={name === taken}>{name}</option>
  ))

  return (
    <CollapsiblePanel id="civilization-question" title="Choose the civilizations" defaultOpen>
      <p className="muted">The computer waits for your answer.</p>
      <div className="civilization-question">
        <label>
          The computer plays
          <select value={computer} onChange={(event) => setComputer(event.target.value)}>
            <option value="">A random one (it draws two and picks one)</option>
            {options(own)}
          </select>
        </label>
        <label>
          You play
          <select value={own} onChange={(event) => setOwn(event.target.value)}>
            <option value="">Draw two and pick one, as usual</option>
            {options(computer)}
          </select>
        </label>
        <button type="button" className="primary" disabled={busy} onClick={choose}>Continue</button>
      </div>
    </CollapsiblePanel>
  )
}
