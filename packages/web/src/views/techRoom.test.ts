import { describe, expect, it } from 'vitest'

import type { TechItem } from '@civ/engine'

import type { PlayerView } from '../lib/api.js'
import { noRoomQuestion, techRoomWarning } from './techRoom.js'

const tech = (name: string, level: 1 | 2 | 3 | 4 | 5, hidden = false, slot?: 1 | 2 | 3 | 4 | 5): TechItem =>
  ({ id: name, name, level, hidden, ...(slot === undefined ? {} : { slot }), kind: 'tech' }) as unknown as TechItem

const you = (techsChosen: readonly TechItem[], slots: readonly number[] = []): PlayerView['you'] =>
  ({ techsChosen, pyramidPlacements: slots.map((slot) => ({ slot })) }) as unknown as PlayerView['you']

describe('the warning for a tech the pyramid has no room for', () => {
  it('says nothing without a pyramid to read, or for a level I tech', () => {
    expect(techRoomWarning(null, 2)).toBeUndefined()
    expect(techRoomWarning(you([]), 1)).toBeUndefined()
  })

  it('counts hidden techs: a face-down card is in the pyramid and supports the row above', () => {
    expect(techRoomWarning(you([tech('A', 1, true), tech('B', 1, true)]), 2)).toBeUndefined()
    expect(techRoomWarning(you([tech('A', 1, true)]), 2)).toContain('no room')
  })

  it('counts blank occupants by their row, and a moved tech by the row it sits in', () => {
    expect(techRoomWarning(you([tech('A', 1)], [1]), 2)).toBeUndefined()
    expect(techRoomWarning(you([tech('A', 1), tech('B', 3, false, 1)]), 2)).toBeUndefined()
    expect(techRoomWarning(you([tech('A', 1), tech('B', 3, false, 2)]), 2)).toContain('no room')
  })

  it('asks the question with the tech named, or nothing when there is room', () => {
    expect(noRoomQuestion(you([]), { name: 'Banking', level: 3 })).toContain('Add Banking to your techs anyway?')
    expect(noRoomQuestion(you([tech('A', 1), tech('B', 1)]), { name: 'Mathematics', level: 2 })).toBeUndefined()
  })
})
