/**
 * The question a move asks before it is sent, with three answers: the first (OK), a second way to go on, and Cancel, which
 * sends nothing, so the figure stays where it stands (the same as pressing Undo on a move that was never made). Escape and a click
 * on the backdrop cancel too.
 */

import { ChoiceDialog } from './ChoiceDialog.js'

export type MoveAnswer = 'ok' | 'other' | 'cancel'

export interface MoveQuestion {
  readonly title: string
  readonly text: string
  readonly okLabel: string
  readonly otherLabel: string
}

interface Props extends MoveQuestion {
  readonly onAnswer: (answer: MoveAnswer) => void
}

export function MoveChoiceDialog({ title, text, okLabel, otherLabel, onAnswer }: Props): React.JSX.Element {
  return (
    <ChoiceDialog title={title} okLabel={okLabel} onOk={() => onAnswer('ok')} onCancel={() => onAnswer('cancel')}>
      <p>{text}</p>
      <p>
        <button type="button" onClick={() => onAnswer('other')}>
          {otherLabel}
        </button>
      </p>
    </ChoiceDialog>
  )
}
