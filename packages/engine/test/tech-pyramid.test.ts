/** The room on the tech pyramid: 5, 4, 3, 2, 1 places, and a tech of level N sits on two techs of level N-1. */

import { describe, expect, it } from 'vitest'

import { pyramidNoRoomReason } from '../src/tech-pyramid.js'

const row = (level: number, count: number) => Array.from({ length: count }, () => ({ level }))

describe('pyramidNoRoomReason', () => {
  it('always lets a level I tech in', () => {
    expect(pyramidNoRoomReason([], 1)).toBeUndefined()
    expect(pyramidNoRoomReason(row(1, 5), 1)).toBeUndefined()
  })

  it('holds one tech fewer in each row than the row below: 3 level I, 2 level II, 1 level III', () => {
    expect(pyramidNoRoomReason(row(1, 1), 2)).toContain('no room')
    expect(pyramidNoRoomReason(row(1, 2), 2)).toBeUndefined()
    expect(pyramidNoRoomReason([...row(1, 3), ...row(2, 1)], 2)).toBeUndefined()
    expect(pyramidNoRoomReason([...row(1, 3), ...row(2, 2)], 2)).toContain('no room')
    expect(pyramidNoRoomReason([...row(1, 3), ...row(2, 2)], 3)).toBeUndefined()
    expect(pyramidNoRoomReason([...row(1, 3), ...row(2, 2), ...row(3, 1)], 3)).toContain('no room')
  })

  it('stops a row at its places: 4 level II, 3 level III, 2 level IV, 1 level V', () => {
    expect(pyramidNoRoomReason([...row(1, 5), ...row(2, 4)], 2)).toContain('full')
    expect(pyramidNoRoomReason([...row(2, 3), ...row(3, 3)], 3)).toContain('full')
    expect(pyramidNoRoomReason([...row(3, 3), ...row(4, 2)], 4)).toContain('full')
    expect(pyramidNoRoomReason([...row(4, 2), ...row(5, 1)], 5)).toContain('full')
    expect(pyramidNoRoomReason(row(4, 2), 5)).toBeUndefined()
  })

  it('reads a moved tech by the row it sits in', () => {
    expect(pyramidNoRoomReason([...row(1, 2), { level: 3, slot: 2 }], 2)).toContain('no room')
    expect(pyramidNoRoomReason([...row(1, 3), { level: 3, slot: 2 }], 2)).toBeUndefined()
  })
})
