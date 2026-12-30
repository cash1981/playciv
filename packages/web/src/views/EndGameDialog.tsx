/**
 * Ends the game, optionally naming a winner. Opened from the site menu's Game
 * section. The player list is the usernames already in the projected view, so
 * nothing hidden is needed to fill the dropdown.
 */

import { useState } from 'react'
import type { RefObject } from 'react'

import { useT } from '../i18n/index.js'
import { ReferenceDialog } from './ReferenceDialog.js'

interface Props {
  /** Usernames of everyone in the game, in seat order. */
  readonly players: readonly string[]
  readonly busy: boolean
  /** `undefined` means "No winner". */
  readonly onConfirm: (winner: string | undefined) => void
  readonly onClose: () => void
  readonly returnFocusTo?: RefObject<HTMLElement | null>
  /** A started live game: this opens a vote, and every player has to agree (issue #473). */
  readonly vote?: boolean
}

/** The empty value of the first option; no username can be empty. */
const NO_WINNER = ''

export function EndGameDialog({
  players,
  busy,
  onConfirm,
  onClose,
  returnFocusTo,
  vote = false,
}: Props): React.JSX.Element {
  const t = useT()
  const [winner, setWinner] = useState(NO_WINNER)

  return (
    <ReferenceDialog
      titleId="end-game-title"
      title={vote ? 'Propose to end the game' : t('General.Button.EndGame')}
      className="end-game-dialog"
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
    >
      <div className="end-game-content">
        <p className="muted">
          {vote
            ? 'The game ends when every player agrees. Name the winner, or choose No winner.'
            : 'Ending the game closes it for everyone and cannot be undone. Pick the winner, or choose No winner.'}
        </p>
        <label htmlFor="end-game-winner">
          Winner
          <select
            id="end-game-winner"
            value={winner}
            onChange={(event) => setWinner(event.target.value)}
          >
            <option value={NO_WINNER}>No winner</option>
            {players.map((username) => (
              <option key={username} value={username}>
                {username}
              </option>
            ))}
          </select>
        </label>
        <div className="end-game-actions">
          <button type="button" onClick={onClose}>
            {t('General.Button.Cancel')}
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => onConfirm(winner === NO_WINNER ? undefined : winner)}
          >
            {vote ? 'Ask the others' : t('General.Button.EndGame')}
          </button>
        </div>
      </div>
    </ReferenceDialog>
  )
}
