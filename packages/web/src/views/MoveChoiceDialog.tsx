/**
 * The question a move asks before it is sent: the primary answer (OK), optionally a second way to go on, and Cancel, which
 * sends nothing, so the figure stays where it stands. Escape and a click on the backdrop cancel too. The primary answer has the focus.
 */

import { ChoiceDialog } from './ChoiceDialog.js'

export type MoveAnswer = 'ok' | 'other' | 'cancel'

export interface MoveQuestion {
  readonly title: string
  readonly text: string
  readonly okLabel: string
  /** The second answer, when there is one (a scout has none: it cannot attack). */
  readonly otherLabel?: string
}

interface Props extends MoveQuestion {
  readonly onAnswer: (answer: MoveAnswer) => void
}

export function MoveChoiceDialog({ title, text, okLabel, otherLabel, onAnswer }: Props): React.JSX.Element {
  return (
    <ChoiceDialog
      title={title}
      okLabel={okLabel}
      onOk={() => onAnswer('ok')}
      onCancel={() => onAnswer('cancel')}
      extraActions={
        otherLabel === undefined ? undefined : (
          <button type="button" onClick={() => onAnswer('other')}>
            {otherLabel}
          </button>
        )
      }
    >
      <p>{text}</p>
    </ChoiceDialog>
  )
}
