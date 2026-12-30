/**
 * Color-picker dialog for taking a seat in a game, shared between the lobby
 * (`GameList`) and the in-game header (`GameView`).
 */

import type { RefObject } from 'react'

import { useT } from '../i18n/index.js'
import type { GamePace, HouseRule } from '../lib/api.js'
import { HouseRulesView } from './HouseRulesView.js'
import { PaceBadge } from './PaceBadge.js'
import { ReferenceDialog } from './ReferenceDialog.js'

interface Props {
  readonly gameName: string
  readonly houseRules?: readonly HouseRule[]
  readonly pace?: GamePace | null
  readonly unrated?: boolean
  readonly availableColors: readonly string[]
  readonly selectedColor: string
  readonly busy: boolean
  readonly returnFocusTo?: RefObject<HTMLElement | null>
  readonly onSelectColor: (color: string) => void
  readonly onClose: () => void
  readonly onConfirm: () => void
}

export function JoinGameDialog({
  gameName,
  houseRules = [],
  pace = null,
  unrated = false,
  availableColors,
  selectedColor,
  busy,
  returnFocusTo,
  onSelectColor,
  onClose,
  onConfirm,
}: Props): React.JSX.Element {
  const t = useT()
  return (
    <ReferenceDialog
      titleId="join-color-title"
      title={`Join ${gameName}`}
      className="join-color-dialog"
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
    >
      <div className="join-color-content">
        {pace !== null && (
          <div className="join-game-pace">
            <PaceBadge pace={pace} showDescription />
          </div>
        )}
        {unrated && <p><strong>Unrated:</strong> this game does not count in the highscore or the rating.</p>}
        {houseRules.length > 0 && (
          <section className="join-house-rules" aria-label="House rules of this game">
            <h3>{t('General.Term.HouseRules')}</h3>
            <HouseRulesView rules={houseRules} headingLevel={4} scrollable />
            <p className="accept-rules">By joining you accept these rules.</p>
          </section>
        )}
        <p className="muted">Choose your color for this game.</p>
        <fieldset className="join-color-fieldset">
          <legend>Available colors</legend>
          <div className="join-color-options">
            {availableColors.map((color) => (
              <label key={color} className={`join-color-option${selectedColor === color ? ' selected' : ''}`}>
                <input
                  type="radio"
                  name="join-player-color"
                  value={color}
                  checked={selectedColor === color}
                  onChange={() => onSelectColor(color)}
                />
                <span
                  className={`join-color-swatch join-color-swatch-${color.toLowerCase()}`}
                  aria-hidden="true"
                />
                <span>{color}</span>
                {selectedColor === color && <span className="join-color-selected">Selected</span>}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="join-color-actions">
          <button type="button" onClick={onClose}>{t('General.Button.Cancel')}</button>
          <button
            type="button"
            className="success"
            disabled={busy || !availableColors.includes(selectedColor)}
            onClick={onConfirm}
          >
            Join game
          </button>
        </div>
      </div>
    </ReferenceDialog>
  )
}

