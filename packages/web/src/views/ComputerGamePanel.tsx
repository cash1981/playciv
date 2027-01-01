/** Starts a game against the computer (issue #195). It runs in the browser and is saved only there (issue #506). */

import { useRef, useState } from 'react'

import { COMPUTER_LEVELS, PLAYER_COLORS, isComputerLevel } from '@civ/engine'
import type { ComputerLevel } from '@civ/engine'

import { api } from '../lib/api.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { HouseRulesDialog, NO_HOUSE_RULES, houseRuleCount, houseRulesSummary, toHouseRuleInputs } from './HouseRulesDialog.js'
import type { HouseRulesSelection } from './HouseRulesDialog.js'

interface Props {
  readonly busy: boolean
  /** The lobby's own way of doing something: busy meanwhile, and its error shown. */
  readonly run: (action: () => Promise<unknown>) => Promise<void>
  readonly onOpenGame: (gameId: string) => void
}

export function ComputerGamePanel({ busy, run, onOpenGame }: Props): React.JSX.Element {
  const [color, setColor] = useState('Green')
  const [level, setLevel] = useState<ComputerLevel>('normal')
  const [houseRules, setHouseRules] = useState<HouseRulesSelection>(NO_HOUSE_RULES)
  const [rulesOpen, setRulesOpen] = useState(false)
  const rulesButtonRef = useRef<HTMLButtonElement | null>(null)

  const start = (): void => {
    void run(async () => {
      const rules = houseRuleCount(houseRules) > 0 ? toHouseRuleInputs(houseRules) : undefined
      const created = await api.createLocalGame('', color, rules, level)
      setHouseRules(NO_HOUSE_RULES)
      onOpenGame(created.id)
    }).catch(() => undefined)
  }

  return (
    <CollapsiblePanel id="computer-game" title="Play against the computer" defaultOpen>
      <p className="muted">
        The game starts at once, asks which civilizations to play, and does not count in the highscore. It is saved only on
        this device, in this browser: clearing the site data removes it.
      </p>
      <div className="row play-computer">
        <select aria-label="Your color against the computer" value={color} onChange={(event) => setColor(event.target.value)}>
          {PLAYER_COLORS.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
        </select>
        <label className="inline-label">
          Difficulty
          <select
            aria-label="Difficulty of the computer"
            value={level}
            onChange={(event) => { if (isComputerLevel(event.target.value)) setLevel(event.target.value) }}
          >
            {COMPUTER_LEVELS.map((choice) => (
              <option key={choice} value={choice}>{choice[0]!.toUpperCase() + choice.slice(1)}</option>
            ))}
          </select>
        </label>
        <button ref={rulesButtonRef} type="button" className="house-rules-button" onClick={() => setRulesOpen(true)}>
          Computer house rules: <strong>{houseRulesSummary(houseRules)}</strong>
        </button>
        <button type="button" className="primary" disabled={busy} onClick={start}>Start game</button>
      </div>
      {rulesOpen && (
        <HouseRulesDialog
          live={false}
          value={houseRules}
          returnFocusTo={rulesButtonRef}
          onCancel={() => setRulesOpen(false)}
          onDone={(selection) => {
            setHouseRules(selection)
            setRulesOpen(false)
          }}
        />
      )}
    </CollapsiblePanel>
  )
}
