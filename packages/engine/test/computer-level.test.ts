/** How hard the computer plays (issue #195, step 5). */
import { describe, expect, it } from 'vitest'

import { COMPUTER_LEVELS, effortFor, isComputerLevel } from '../src/computer/level.js'
import { createGame } from '../src/create-game.js'

describe('the levels of the computer', () => {
  it('think less each time the same move has failed, and end at no thought', () => {
    const after = (level: (typeof COMPUTER_LEVELS)[number]): readonly string[] => [0, 1, 2, 3, 9].map((failures) => effortFor(level, failures))
    expect(after('easy')).toEqual(['easy', 'little', 'least', 'least', 'least'])
    expect(after('normal')).toEqual(['full', 'little', 'least', 'least', 'least'])
    expect(after('hard')).toEqual(['deep', 'full', 'little', 'least', 'least'])
    expect(effortFor(undefined, 0)).toBe('full')
    expect(effortFor('hard', -1)).toBe('deep')
  })

  it('are three, and nothing else is one', () => {
    expect(COMPUTER_LEVELS.every(isComputerLevel)).toBe(true)
    expect(isComputerLevel('brutal')).toBe(false)
    expect(isComputerLevel(undefined)).toBe(false)
  })

  it('are kept by a game against the computer only, and the normal one is not written', () => {
    const made = (options: { readonly vsComputer?: boolean; readonly computerLevel?: (typeof COMPUTER_LEVELS)[number] }) =>
      createGame({ name: 'level', numOfPlayers: 2, seed: 'level', players: [], ...options }).computerLevel
    expect(made({ vsComputer: true, computerLevel: 'easy' })).toBe('easy')
    expect(made({ vsComputer: true, computerLevel: 'normal' })).toBeUndefined()
    expect(made({ vsComputer: true })).toBeUndefined()
    expect(made({ computerLevel: 'hard' })).toBeUndefined()
  })
})
