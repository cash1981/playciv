/**
 * Mathematics, Ballistics and Animal Husbandry are used once: the player says here how many wounds each unit takes or gets
 * back, and what is not assigned is void (issue #455).
 */

import { useState } from 'react'

import { ChoiceDialog } from './ChoiceDialog.js'

export interface WoundUnit {
  readonly id: string
  readonly name: string
  readonly health: number
  /** The most this unit can take or get back. */
  readonly max: number
}

interface Props {
  readonly title: string
  readonly verb: 'deal' | 'heal'
  /** The wounds the ability gives. */
  readonly owed: number
  readonly units: readonly WoundUnit[]
  readonly disabled: boolean
  readonly onOk: (targets: { arenaUnitId: string; wounds: number }[]) => void
  readonly onCancel: () => void
}

export function WoundAssignDialog({ title, verb, owed, units, disabled, onOk, onCancel }: Props): React.JSX.Element {
  const [picks, setPicks] = useState<Readonly<Record<string, number>>>({})
  // Read again on every render: a unit's health or the wounds owed may have changed while the dialog was open
  let left = owed
  const rows = units.map((unit) => {
    const count = Math.max(0, Math.min(picks[unit.id] ?? 0, unit.max, left))
    left -= count
    return { ...unit, count }
  })
  const assigned = owed - left

  return (
    <ChoiceDialog
      title={title}
      okDisabled={disabled || assigned < 1}
      onOk={() => onOk(rows.filter((row) => row.count > 0).map((row) => ({ arenaUnitId: row.id, wounds: row.count })))}
      onCancel={onCancel}
    >
      {owed < 1 && <p role="status" className="assisted-warning">No wound is left to {verb}.</p>}
      {owed > 0 && rows.length === 0 && <p role="status" className="assisted-warning">No unit is left to {verb === 'deal' ? 'wound' : 'heal'}.</p>}
      {owed > 0 && rows.map((row) => (
        <label key={row.id} className="row">
          <span>
            {row.name}, {row.health} HP
            {verb === 'deal' && row.count > 0 && (row.count >= row.health ? ': killed' : `: ${row.health - row.count} HP left`)}
            {verb === 'heal' && row.count > 0 && `: ${row.health + row.count} HP after`}
          </span>
          <select
            aria-label={`Wounds to ${verb}: ${row.name}`}
            value={row.count}
            onChange={(event) => setPicks({ ...picks, [row.id]: Number(event.target.value) })}
          >
            {Array.from({ length: Math.min(row.max, row.count + left) + 1 }, (_, count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </label>
      ))}
      {owed > 0 && (
        <p className="choice-summary">
          {assigned} of {owed} assigned. You can only confirm once: what you do not assign is void.
        </p>
      )}
    </ChoiceDialog>
  )
}
