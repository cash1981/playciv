/**
 * The question a cancellation leaves for the player whose action it cancelled when play went on after that action
 * (human 2026-12-16): only the action is taken back; do they want everything played after it undone too?
 *
 * "Keep" and playing on without answering are the same: the engine lets the question lapse as soon as its owner plays, so
 * it can never rewind new work. Playing on asks first (`GameView`'s `run`), because that is an answer too. Only the owner's own
 * view carries the question (`view.cancellations.laterUndo`); the engine checks the answer again against the fresh state.
 */

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import type { Run } from './GameView.js'
import './ConquestPrompt.css'

interface Props {
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
}

/** What the warning says when the player acts before they have answered. */
export const LATER_UNDO_WARNING =
  'You have not answered whether to undo what was played after your cancelled action. ' +
  'If you carry on now, that counts as keeping it, and it can no longer be undone. Carry on?'

/** The question with its two answers. Nothing when no cancellation is waiting for the viewer. */
export function LaterUndoPrompt({ gameId, view, busy, readOnly, run }: Props): React.JSX.Element | null {
  const question = view.cancellations?.laterUndo ?? null
  if (question === null) return null
  const answer = (undo: boolean): void => {
    if (undo && !window.confirm('Undo everything that was played after the cancelled action? Only a counter of the cancellation can bring it back.')) return
    void run(() => api.cancellationAnswer(gameId, undo, view.rev, crypto.randomUUID()), { playsOn: false })
  }

  return (
    <section className="assisted-conquest" aria-label="Cancelled action">
      <div className="assisted-conquest-offer">
        <p className="assisted-conquest-text">
          {question.by} cancelled &ldquo;{question.action}&rdquo; with {question.card}. Only that action was taken back; what was
          played after it is still there. Do you want to undo everything played after it too?
        </p>
        <div className="assisted-action">
          <button type="button" className="small" disabled={busy || readOnly} onClick={() => answer(true)}>
            Undo everything after it
          </button>
          <button type="button" className="small" disabled={busy || readOnly} onClick={() => answer(false)}>
            Keep what was played
          </button>
        </div>
        <p className="assisted-conquest-stopped">Playing something else without answering counts as keeping it.</p>
      </div>
    </section>
  )
}
