/**
 * The first thing in the Research tab (#414): a choice between learning a tech and
 * researching nothing this turn. "No research" ends the viewer's Research phase in
 * one press and logs that they retain their trade, so nobody has to press End turn
 * afterwards. It shows only while Research is the viewer's open phase and no tech has
 * been chosen in it; once a tech is chosen, End turn is the way to finish.
 */

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { askToReveal, revealPolicies } from '../lib/revealFirst.js'
import { canChooseNoResearch, endTurnState } from './EndTurn.js'
import type { Run } from './GameView.js'

interface Props {
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
}

export function NoResearch({ gameId, view, busy, readOnly, run }: Props): React.JSX.Element | null {
  const state = endTurnState(view)
  if (state === null || !canChooseNoResearch(view)) return null
  const trade = view.you?.stats?.trade ?? 0

  return (
    <div className="no-research" role="group" aria-label="Research or no research">
      <div className="no-research-option">
        <strong>Research a tech</strong>
        <span className="muted">Pick one in the tech tree below.</span>
      </div>
      <div className="no-research-option">
        <strong>No research</strong>
        <span className="muted">Keep your {trade} trade and end Research.</span>
        <button
          type="button"
          className="small"
          disabled={busy || readOnly}
          onClick={() => {
            const hidden = askToReveal(view, 'end your turn')
            if (hidden === null) return
            void run(async () => {
              await revealPolicies(gameId, hidden)
              return api.markDone(gameId, 'RESEARCH', state.turnNumber, true)
            })
          }}
        >
          No research, keep {trade} trade
        </button>
      </div>
    </div>
  )
}
